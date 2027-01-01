package ir.pasargad.nativebridge;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothManager;
import android.location.LocationManager;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import android.util.Base64;
import androidx.annotation.NonNull;
import androidx.biometric.BiometricPrompt;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.core.location.LocationManagerCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.firebase.messaging.FirebaseMessaging;
import com.google.android.gms.common.ConnectionResult;
import com.google.android.gms.common.GoogleApiAvailability;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.nearby.Nearby;
import com.google.android.gms.nearby.connection.AdvertisingOptions;
import com.google.android.gms.nearby.connection.ConnectionLifecycleCallback;
import com.google.android.gms.nearby.connection.ConnectionInfo;
import com.google.android.gms.nearby.connection.ConnectionResolution;
import com.google.android.gms.nearby.connection.ConnectionsClient;
import com.google.android.gms.nearby.connection.ConnectionsStatusCodes;
import com.google.android.gms.nearby.connection.DiscoveredEndpointInfo;
import com.google.android.gms.nearby.connection.DiscoveryOptions;
import com.google.android.gms.nearby.connection.Payload;
import com.google.android.gms.nearby.connection.PayloadCallback;
import com.google.android.gms.nearby.connection.PayloadTransferUpdate;
import com.google.android.gms.nearby.connection.Strategy;
import com.google.android.gms.tasks.Tasks;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Iterator;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executor;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(
    name = "PasargadNative",
    permissions = {
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }),
        @Permission(alias = "nearbyBluetooth", strings = {
            Manifest.permission.BLUETOOTH_SCAN,
            Manifest.permission.BLUETOOTH_CONNECT,
            Manifest.permission.BLUETOOTH_ADVERTISE
        }),
        @Permission(alias = "nearbyWifi", strings = { Manifest.permission.NEARBY_WIFI_DEVICES }),
        @Permission(alias = "nearbyLegacy", strings = {
            Manifest.permission.ACCESS_COARSE_LOCATION,
            Manifest.permission.ACCESS_FINE_LOCATION
        })
    }
)
public class PasargadNativePlugin extends Plugin {
    private static final String MESSAGE_CHANNEL = "pasargad_messages";
    private static final String NATIVE_MESH_SERVICE = "ir.pasargad.mesh.v1";
    private static final int MAX_NATIVE_MESH_PEERS = 4;
    private static final int MAX_NATIVE_MESH_CANDIDATES = 32;
    private static final int MAX_NATIVE_MESH_SEEN_FRAMES = 512;
    private static final int MAX_NATIVE_MESH_FRAME_BYTES = 2 * 1024 * 1024;
    private final Set<String> nativeMeshEndpoints = ConcurrentHashMap.newKeySet();
    private final Set<String> nativeMeshConnecting = ConcurrentHashMap.newKeySet();
    private final Set<String> nativeMeshCandidates = ConcurrentHashMap.newKeySet();
    private final ConcurrentHashMap<String, String> nativeMeshCandidateNames = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, Long> nativeMeshRetryAfter = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, Long> nativeMeshConnectionStartedAt = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, PeerQuality> nativeMeshPeerQuality = new ConcurrentHashMap<>();
    private final Handler nativeMeshHandler = new Handler(Looper.getMainLooper());
    private ConnectionLifecycleCallback nativeMeshLifecycle;
    private final Runnable nativeMeshSelectRunnable = this::connectBestNativeMeshCandidates;
    private final ConcurrentHashMap<String, Long> nativeMeshForwarded = new ConcurrentHashMap<>();
    private final java.security.SecureRandom nativeMeshRandom = new java.security.SecureRandom();
    private volatile String nativeMeshEndpointName = "PG-00000000";
    private ConnectionsClient nativeMeshClient;
    private BroadcastReceiver tickReceiver;
    private volatile boolean appVisible = true;
    private volatile boolean nativeMeshRunning = false;
    private volatile boolean nativeMeshStarting = false;
    private volatile boolean lastMeshRadioReady = false;
    private int nativeMeshGeneration = 0;
    private BroadcastReceiver meshRadioReceiver;
    /** Reads incoming STREAM payloads (frames above Nearby's 32 KB BYTES limit) off the main thread. */
    private final ExecutorService nativeMeshStreamReader = Executors.newSingleThreadExecutor();

    private String nextNativeMeshEndpointName() {
        byte[] bytes = new byte[4];
        nativeMeshRandom.nextBytes(bytes);
        StringBuilder sb = new StringBuilder("PG-");
        for (byte b : bytes) sb.append(String.format(java.util.Locale.US, "%02x", b & 0xff));
        return sb.toString();
    }

    /** Nearby BYTES payloads are capped at 32 KB; larger frames must travel as a STREAM. */
    private static Payload nativeMeshPayload(byte[] data) {
        return data.length <= ConnectionsClient.MAX_BYTES_DATA_SIZE
            ? Payload.fromBytes(data)
            : Payload.fromStream(new ByteArrayInputStream(data));
    }

    /** Handshake frames are for the radio neighbour only and must never be relayed further. */
    private static boolean isNativeMeshHandshake(byte[] data) {
        if (data.length > 16 * 1024) return false;
        String text = new String(data, java.nio.charset.StandardCharsets.UTF_8);
        // Mesh-sync inventory/want frames describe what THIS neighbour holds, so they stay link-local too.
        return text.contains("\"kind\":\"mesh-auth-challenge\"") || text.contains("\"kind\":\"mesh-auth-ack\"")
            || text.contains("\"kind\":\"mesh-sync-inv\"") || text.contains("\"kind\":\"mesh-sync-want\"");
    }

    private static final class PeerQuality {
        volatile int successes;
        volatile int failures;
        volatile long averageConnectMs;
    }

    private PeerQuality nativeMeshQualityFor(String endpointId) {
        if (nativeMeshPeerQuality.size() >= 64 && !nativeMeshPeerQuality.containsKey(endpointId)) {
            String oldest = nativeMeshPeerQuality.keySet().stream().findFirst().orElse(null);
            if (oldest != null) nativeMeshPeerQuality.remove(oldest);
        }
        return nativeMeshPeerQuality.computeIfAbsent(endpointId, key -> new PeerQuality());
    }

    private double nativeMeshPeerScore(String endpointId) {
        PeerQuality quality = nativeMeshPeerQuality.get(endpointId);
        if (quality == null) return 0.0;
        return (quality.successes * 10.0) - (quality.failures * 15.0) - (quality.averageConnectMs / 1000.0);
    }

    private void scheduleNativeMeshConnect(long delayMs) {
        nativeMeshHandler.removeCallbacks(nativeMeshSelectRunnable);
        nativeMeshHandler.postDelayed(nativeMeshSelectRunnable, Math.max(0L, delayMs));
    }

    private long nativeMeshRetryBackoffMs(String endpointId) {
        PeerQuality quality = nativeMeshPeerQuality.get(endpointId);
        int failures = quality == null ? 1 : Math.max(1, Math.min(quality.failures, 5));
        return Math.min(15_000L, 1_500L * (1L << (failures - 1)));
    }

    private void connectBestNativeMeshCandidates() {
        if (nativeMeshClient == null || nativeMeshLifecycle == null || !appVisible) return;
        int available = MAX_NATIVE_MESH_PEERS - nativeMeshEndpoints.size() - nativeMeshConnecting.size();
        if (available <= 0) return;
        long now = System.currentTimeMillis();
        long nextWakeMs = Long.MAX_VALUE;
        List<String> candidates = new ArrayList<>(nativeMeshCandidates);
        candidates.removeAll(nativeMeshEndpoints);
        candidates.removeAll(nativeMeshConnecting);
        candidates.sort(Comparator.comparingDouble((String peerId) -> nativeMeshPeerScore(peerId)).reversed());
        for (String endpointId : candidates) {
            if (available <= 0) break;
            Long retryAfter = nativeMeshRetryAfter.get(endpointId);
            if (retryAfter != null && retryAfter > now) {
                nextWakeMs = Math.min(nextWakeMs, retryAfter - now);
                continue;
            }
            if (!nativeMeshConnecting.add(endpointId)) continue;
            available -= 1;
            nativeMeshConnectionStartedAt.put(endpointId, now);
            nativeMeshClient.requestConnection(nativeMeshEndpointName, endpointId, nativeMeshLifecycle)
                .addOnFailureListener(error -> {
                    nativeMeshConnecting.remove(endpointId);
                    nativeMeshConnectionStartedAt.remove(endpointId);
                    if (error instanceof ApiException &&
                        ((ApiException) error).getStatusCode() == ConnectionsStatusCodes.STATUS_ALREADY_CONNECTED_TO_ENDPOINT) {
                        nativeMeshEndpoints.add(endpointId);
                        nativeMeshCandidates.remove(endpointId);
                        nativeMeshCandidateNames.remove(endpointId);
                        nativeMeshRetryAfter.remove(endpointId);
                        JSObject event = new JSObject(); event.put("connected", nativeMeshEndpoints.size());
                        notifyListeners("nativeMeshPeer", event);
                        return;
                    }
                    PeerQuality quality = nativeMeshQualityFor(endpointId);
                    quality.failures += 1;
                    long backoff = nativeMeshRetryBackoffMs(endpointId);
                    nativeMeshRetryAfter.put(endpointId, System.currentTimeMillis() + backoff);
                    emitMeshDiagnostic("connection_failed", "failed", nearbyFailureReason(error), "nearby", 0);
                    scheduleNativeMeshConnect(backoff);
                });
        }
        if (nextWakeMs < Long.MAX_VALUE) {
            scheduleNativeMeshConnect(nextWakeMs);
        }
    }

    private void emitMeshDiagnostic(String event, String result, String reason, String medium, long bytes) {
        JSObject data = new JSObject();
        data.put("event", event);
        data.put("result", result);
        data.put("reason", reason);
        data.put("medium", medium);
        if (bytes > 0) data.put("bytes", bytes);
        notifyListeners("nativeMeshState", data);
    }

    private boolean hasRuntimePermission(String permission) {
        return Build.VERSION.SDK_INT < 23 || ContextCompat.checkSelfPermission(getContext(), permission) == PackageManager.PERMISSION_GRANTED;
    }

    /** Nearby Connections lives in Google Play services; phones without it need the LAN/hotspot route. */
    private boolean nearbyServicesAvailable() {
        try {
            return GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(getContext()) == ConnectionResult.SUCCESS;
        } catch (Exception ignored) {
            return false;
        }
    }

    /**
     * Nearby needs fine location up to Android 12L (API 32), plus the Bluetooth runtime
     * permissions from API 31 and NEARBY_WIFI_DEVICES from API 33.
     */
    private boolean meshPermissionsGranted() {
        boolean granted = true;
        if (Build.VERSION.SDK_INT >= 31) {
            granted = hasRuntimePermission(Manifest.permission.BLUETOOTH_SCAN)
                && hasRuntimePermission(Manifest.permission.BLUETOOTH_CONNECT)
                && hasRuntimePermission(Manifest.permission.BLUETOOTH_ADVERTISE);
        }
        if (Build.VERSION.SDK_INT <= 32) granted = granted && hasRuntimePermission(Manifest.permission.ACCESS_FINE_LOCATION);
        if (Build.VERSION.SDK_INT >= 33) granted = granted && hasRuntimePermission(Manifest.permission.NEARBY_WIFI_DEVICES);
        return granted;
    }

    private JSObject meshReadiness() {
        boolean permissions = meshPermissionsGranted();
        boolean nearbyAvailable = nearbyServicesAvailable();
        BluetoothManager bluetoothManager = (BluetoothManager) getContext().getSystemService(Context.BLUETOOTH_SERVICE);
        BluetoothAdapter adapter = bluetoothManager == null ? null : bluetoothManager.getAdapter();
        boolean bluetoothEnabled = false;
        try { bluetoothEnabled = adapter != null && adapter.isEnabled(); } catch (SecurityException ignored) { bluetoothEnabled = false; }
        WifiManager wifiManager = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        boolean wifiEnabled = false;
        try { wifiEnabled = wifiManager != null && wifiManager.isWifiEnabled(); } catch (SecurityException ignored) { wifiEnabled = false; }
        // Location services must be switched on for Bluetooth discovery up to Android 12L.
        boolean locationEnabled = true;
        if (Build.VERSION.SDK_INT <= 32) {
            try {
                LocationManager location = (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
                locationEnabled = location != null && LocationManagerCompat.isLocationEnabled(location);
            } catch (Exception ignored) { locationEnabled = false; }
        }
        // Nearby discovery runs over Bluetooth/BLE; Wi-Fi alone is only a bandwidth upgrade.
        boolean ready = nearbyAvailable && permissions && locationEnabled && bluetoothEnabled;
        String blockedReason = ready ? "none"
            : !nearbyAvailable ? "gms_missing"
            : !permissions ? "permission"
            : !locationEnabled ? "location_off"
            : "bluetooth_off";
        JSObject value = new JSObject();
        value.put("permissionsGranted", permissions);
        value.put("bluetoothEnabled", bluetoothEnabled);
        value.put("wifiEnabled", wifiEnabled);
        value.put("locationEnabled", locationEnabled);
        value.put("nearbyAvailable", nearbyAvailable);
        value.put("blockedReason", blockedReason);
        value.put("ready", ready);
        return value;
    }

    /** Coarse, privacy-safe reason for a Nearby status code (no text or identifiers leave the device). */
    private String nearbyFailureReason(int code) {
        if (code == ConnectionsStatusCodes.STATUS_ALREADY_ADVERTISING
            || code == ConnectionsStatusCodes.STATUS_ALREADY_DISCOVERING) return "already_active";
        if (code == ConnectionsStatusCodes.STATUS_BLUETOOTH_ERROR) return "bluetooth_error";
        if (code == ConnectionsStatusCodes.STATUS_RADIO_ERROR) return "radio_error";
        String name = ConnectionsStatusCodes.getStatusCodeString(code);
        if (name != null && name.contains("MISSING_PERMISSION")) return "permission";
        if (code == ConnectionResult.SERVICE_MISSING || code == ConnectionResult.SERVICE_VERSION_UPDATE_REQUIRED
            || code == ConnectionResult.SERVICE_DISABLED || code == ConnectionResult.API_UNAVAILABLE) return "gms_missing";
        // Unmapped: report the bare numeric status code (no text, no identifiers) so the log shows the cause.
        return "nearby_" + code;
    }

    /** Coarse, privacy-safe reason for a Nearby failure (no exception text leaves the device). */
    private String nearbyFailureReason(Exception error) {
        if (error instanceof SecurityException) return "permission";
        if (!(error instanceof ApiException)) return "exception";
        return nearbyFailureReason(((ApiException) error).getStatusCode());
    }

    private void stopNativeMeshInternal() {
        if (nativeMeshClient != null) {
            try { nativeMeshClient.stopAdvertising(); } catch (Exception ignored) { }
            try { nativeMeshClient.stopDiscovery(); } catch (Exception ignored) { }
            try { nativeMeshClient.stopAllEndpoints(); } catch (Exception ignored) { }
        }
        nativeMeshHandler.removeCallbacks(nativeMeshSelectRunnable);
        nativeMeshEndpoints.clear();
        nativeMeshConnecting.clear();
        nativeMeshCandidates.clear();
        nativeMeshCandidateNames.clear();
        nativeMeshRetryAfter.clear();
        nativeMeshConnectionStartedAt.clear();
        nativeMeshPeerQuality.clear();
        nativeMeshLifecycle = null;
        nativeMeshGeneration += 1;
        boolean wasRunning = nativeMeshRunning || nativeMeshStarting;
        nativeMeshRunning = false;
        nativeMeshStarting = false;
        if (wasRunning) emitMeshDiagnostic("discovery_stopped", "info", appVisible ? "none" : "app_background", "nearby", 0);
    }

    @Override public void handleOnPause() {
        super.handleOnPause();
        appVisible = false;
        JSObject state = new JSObject(); state.put("active", false);
        notifyListeners("appState", state);
        emitMeshDiagnostic("app_paused", "info", "app_background", "nearby", 0);
        stopNativeMeshInternal();
    }

    @Override
    public void load() {
        super.load();
        createMessageChannel();
        tickReceiver = new BroadcastReceiver() {
            @Override public void onReceive(Context context, Intent intent) {
                if (PasargadKeepAliveService.ACTION_TICK.equals(intent.getAction())) {
                    notifyListeners("tick", new JSObject());
                }
            }
        };
        IntentFilter filter = new IntentFilter(PasargadKeepAliveService.ACTION_TICK);
        ContextCompat.registerReceiver(getContext(), tickReceiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED);
        meshRadioReceiver = new BroadcastReceiver() {
            @Override public void onReceive(Context context, Intent intent) {
                JSObject readiness = meshReadiness();
                boolean ready = Boolean.TRUE.equals(readiness.getBool("ready"));
                if (!ready) {
                    lastMeshRadioReady = false;
                    emitMeshDiagnostic("radio_blocked", "blocked", readiness.getString("blockedReason", "unknown"), "nearby", 0);
                    stopNativeMeshInternal();
                } else if (!lastMeshRadioReady) {
                    lastMeshRadioReady = true;
                    emitMeshDiagnostic("radio_ready", "ok", "none", "nearby", 0);
                }
            }
        };
        IntentFilter radioFilter = new IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED);
        radioFilter.addAction(WifiManager.WIFI_STATE_CHANGED_ACTION);
        radioFilter.addAction(LocationManager.PROVIDERS_CHANGED_ACTION);
        ContextCompat.registerReceiver(getContext(), meshRadioReceiver, radioFilter, ContextCompat.RECEIVER_NOT_EXPORTED);
    }

    private void createMessageChannel() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager manager = getContext().getSystemService(NotificationManager.class);
        if (manager.getNotificationChannel(MESSAGE_CHANNEL) == null) {
            NotificationChannel channel = new NotificationChannel(
                MESSAGE_CHANNEL, "پیام‌های پاسارگاد", NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription("اعلان پیام‌ها و فعالیت‌های جدید پاسارگاد");
            channel.enableVibration(true);
            channel.setVibrationPattern(new long[] { 0, 180, 90, 180 });
            manager.createNotificationChannel(channel);
        }
    }

    /**
     * Wakes the user-facing app with a generic notification after an opaque
     * native-mesh frame arrives. The existing app pipeline still verifies and
     * decrypts the frame; no message text or peer metadata is copied here.
     */
    private void showNativeMeshWakeNotification() {
        if (appVisible) return;
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) return;
        Intent launch = getContext().getPackageManager().getLaunchIntentForPackage(getContext().getPackageName());
        if (launch == null) return;
        launch.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pending = PendingIntent.getActivity(
            getContext(), 7403, launch,
            PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0)
        );
        NotificationCompat.Builder notification = new NotificationCompat.Builder(getContext(), MESSAGE_CHANNEL)
            .setSmallIcon(android.R.drawable.stat_notify_chat)
            .setContentTitle("پاسارگاد")
            .setContentText("پیام جدید دریافت شد")
            .setContentIntent(pending)
            .setAutoCancel(true)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setDefaults(NotificationCompat.DEFAULT_SOUND | NotificationCompat.DEFAULT_VIBRATE);
        NotificationManagerCompat.from(getContext()).notify("pasargad:mesh", 7403, notification.build());
    }

    @PluginMethod
    public void requestNativeMeshPermissions(PluginCall call) {
        JSObject readiness = meshReadiness();
        if (Boolean.TRUE.equals(readiness.getBool("permissionsGranted"))) { call.resolve(readiness); return; }
        emitMeshDiagnostic("permission_check", "blocked", "permission", "nearby", 0);
        if (Build.VERSION.SDK_INT < 31) {
            requestPermissionForAlias("nearbyLegacy", call, "nativeMeshLegacyPermissionCallback");
        } else {
            requestPermissionForAlias("nearbyBluetooth", call, "nativeMeshBluetoothPermissionCallback");
        }
    }

    /** Android 12/12L: Nearby still needs fine location after the Bluetooth permissions. */
    private boolean needsLocationAfterBluetooth() {
        return Build.VERSION.SDK_INT >= 31 && Build.VERSION.SDK_INT <= 32
            && getPermissionState("nearbyLegacy") != PermissionState.GRANTED;
    }

    @PermissionCallback
    private void nativeMeshBluetoothPermissionCallback(PluginCall call) {
        if (getPermissionState("nearbyBluetooth") != PermissionState.GRANTED) {
            resolveMeshPermissionCall(call);
            return;
        }
        if (needsLocationAfterBluetooth()) {
            requestPermissionForAlias("nearbyLegacy", call, "nativeMeshLegacyPermissionCallback");
            return;
        }
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("nearbyWifi") != PermissionState.GRANTED) {
            requestPermissionForAlias("nearbyWifi", call, "nativeMeshWifiPermissionCallback");
            return;
        }
        resolveMeshPermissionCall(call);
    }

    @PermissionCallback
    private void nativeMeshWifiPermissionCallback(PluginCall call) { resolveMeshPermissionCall(call); }

    @PermissionCallback
    private void nativeMeshLegacyPermissionCallback(PluginCall call) { resolveMeshPermissionCall(call); }

    private void resolveMeshPermissionCall(PluginCall call) {
        JSObject readiness = meshReadiness();
        boolean granted = Boolean.TRUE.equals(readiness.getBool("permissionsGranted"));
        emitMeshDiagnostic(granted ? "permission_check" : "permission_blocked", granted ? "ok" : "blocked",
            granted ? "none" : "permission", "nearby", 0);
        call.resolve(readiness);
    }

    @PluginMethod
    public void getNativeMeshReadiness(PluginCall call) {
        JSObject readiness = meshReadiness();
        boolean permissions = Boolean.TRUE.equals(readiness.getBool("permissionsGranted"));
        emitMeshDiagnostic("permission_check", permissions ? "ok" : "blocked", permissions ? "none" : "permission", "nearby", 0);
        if (!Boolean.TRUE.equals(readiness.getBool("ready")) && permissions)
            emitMeshDiagnostic("radio_blocked", "blocked", readiness.getString("blockedReason", "unknown"), "nearby", 0);
        call.resolve(readiness);
    }

    @PluginMethod
    public void startNativeMesh(PluginCall call) {
        try {
            JSObject readiness = meshReadiness();
            if (!appVisible) {
                emitMeshDiagnostic("discovery_failed", "blocked", "app_background", "nearby", 0);
                call.reject("native_mesh_app_not_visible"); return;
            }
            if (!Boolean.TRUE.equals(readiness.getBool("permissionsGranted"))) {
                emitMeshDiagnostic("discovery_failed", "blocked", "permission", "nearby", 0);
                call.reject("native_mesh_permission_missing"); return;
            }
            if (!Boolean.TRUE.equals(readiness.getBool("ready"))) {
                String reason = readiness.getString("blockedReason", "unknown");
                emitMeshDiagnostic("radio_blocked", "blocked", reason, "nearby", 0);
                call.reject("gms_missing".equals(reason) ? "native_mesh_gms_missing" : "native_mesh_radio_unavailable"); return;
            }
            if (nativeMeshRunning) {
                JSObject current = new JSObject(); current.put("running", true);
                current.put("connected", nativeMeshEndpoints.size()); call.resolve(current); return;
            }
            if (nativeMeshStarting) { call.reject("native_mesh_start_in_progress"); return; }
            final int generation = ++nativeMeshGeneration;
            nativeMeshStarting = true;
            lastMeshRadioReady = true;
            nativeMeshClient = Nearby.getConnectionsClient(getContext());
            // A previous session may still hold the radios (fast restart); clear it so
            // startAdvertising/startDiscovery don't fail with ALREADY_ADVERTISING/DISCOVERING.
            try { nativeMeshClient.stopAdvertising(); } catch (Exception ignored) { }
            try { nativeMeshClient.stopDiscovery(); } catch (Exception ignored) { }
            nativeMeshEndpointName = nextNativeMeshEndpointName();
            nativeMeshLifecycle = new ConnectionLifecycleCallback() {
                @Override public void onConnectionInitiated(@NonNull String endpointId, ConnectionInfo info) {
                    if (!nativeMeshEndpoints.contains(endpointId) && !nativeMeshConnecting.contains(endpointId)
                        && nativeMeshEndpoints.size() + nativeMeshConnecting.size() >= MAX_NATIVE_MESH_PEERS) {
                        nativeMeshClient.rejectConnection(endpointId);
                        emitMeshDiagnostic("connection_failed", "blocked", "capacity", "nearby", 0);
                        return;
                    }
                    nativeMeshConnecting.add(endpointId);
                    nativeMeshRetryAfter.remove(endpointId);
                    nativeMeshConnectionStartedAt.putIfAbsent(endpointId, System.currentTimeMillis());
                    emitMeshDiagnostic("connection_requested", "info", "none", "nearby", 0);
                    nativeMeshClient.acceptConnection(endpointId, nativeMeshPayloadCallback)
                        .addOnFailureListener(error -> {
                            nativeMeshConnecting.remove(endpointId);
                            nativeMeshConnectionStartedAt.remove(endpointId);
                            nativeMeshQualityFor(endpointId).failures += 1;
                            emitMeshDiagnostic("connection_failed", "failed", nearbyFailureReason(error), "nearby", 0);
                        });
                }
                @Override public void onConnectionResult(@NonNull String endpointId, ConnectionResolution resolution) {
                    nativeMeshConnecting.remove(endpointId);
                    Long startedAt = nativeMeshConnectionStartedAt.remove(endpointId);
                    PeerQuality quality = nativeMeshQualityFor(endpointId);
                    int statusCode = resolution.getStatus().getStatusCode();
                    if (statusCode == ConnectionsStatusCodes.STATUS_OK
                        || statusCode == ConnectionsStatusCodes.STATUS_ALREADY_CONNECTED_TO_ENDPOINT) {
                        nativeMeshEndpoints.add(endpointId);
                        long elapsed = startedAt == null ? 0 : Math.max(0, System.currentTimeMillis() - startedAt);
                        quality.successes += 1;
                        quality.averageConnectMs = quality.averageConnectMs == 0 ? elapsed
                            : ((quality.averageConnectMs * 3) + elapsed) / 4;
                        nativeMeshCandidates.remove(endpointId);
                        nativeMeshCandidateNames.remove(endpointId);
                        nativeMeshRetryAfter.remove(endpointId);
                        emitMeshDiagnostic("connection_connected", "ok", "none", "nearby", 0);
                    } else {
                        quality.failures += 1;
                        long backoff = nativeMeshRetryBackoffMs(endpointId);
                        nativeMeshRetryAfter.put(endpointId, System.currentTimeMillis() + backoff);
                        emitMeshDiagnostic("connection_failed", "failed", nearbyFailureReason(statusCode), "nearby", 0);
                        scheduleNativeMeshConnect(backoff);
                    }
                    JSObject event = new JSObject(); event.put("connected", nativeMeshEndpoints.size());
                    notifyListeners("nativeMeshPeer", event);
                }
                @Override public void onDisconnected(@NonNull String endpointId) {
                    nativeMeshConnecting.remove(endpointId);
                    nativeMeshEndpoints.remove(endpointId);
                    nativeMeshConnectionStartedAt.remove(endpointId);
                    nativeMeshRetryAfter.remove(endpointId);
                    emitMeshDiagnostic("peer_lost", "info", "none", "nearby", 0);
                    JSObject event = new JSObject(); event.put("connected", nativeMeshEndpoints.size());
                    notifyListeners("nativeMeshPeer", event);
                    scheduleNativeMeshConnect(500L);
                }
            };
            String serviceId = call.getString("serviceId", NATIVE_MESH_SERVICE);
            AdvertisingOptions advertising = new AdvertisingOptions.Builder().setStrategy(Strategy.P2P_CLUSTER).build();
            DiscoveryOptions discovery = new DiscoveryOptions.Builder().setStrategy(Strategy.P2P_CLUSTER).build();
            com.google.android.gms.tasks.Task<Void> advertiseTask =
                nativeMeshClient.startAdvertising(nativeMeshEndpointName, serviceId, nativeMeshLifecycle, advertising);
            com.google.android.gms.tasks.Task<Void> discoverTask = nativeMeshClient.startDiscovery(serviceId,
                new com.google.android.gms.nearby.connection.EndpointDiscoveryCallback() {
                    @Override public void onEndpointFound(@NonNull String endpointId, DiscoveredEndpointInfo info) {
                        if (nativeMeshEndpoints.contains(endpointId)) return;
                        if (nativeMeshCandidates.size() < MAX_NATIVE_MESH_CANDIDATES && nativeMeshCandidates.add(endpointId)) {
                            String remoteName = info.getEndpointName() == null ? "" : info.getEndpointName();
                            nativeMeshCandidateNames.put(endpointId, remoteName);
                            emitMeshDiagnostic("peer_discovered", "ok", "none", "nearby", 0);
                            // Deterministic tie-breaker for symmetric P2P_CLUSTER discovery:
                            // lower ephemeral name initiates promptly; higher waits as fallback to avoid collisions.
                            boolean shouldInitiateFirst = remoteName.isEmpty() || nativeMeshEndpointName.compareTo(remoteName) < 0;
                            long initialDelay = shouldInitiateFirst ? 400L : 4_500L;
                            nativeMeshRetryAfter.put(endpointId, System.currentTimeMillis() + initialDelay);
                            scheduleNativeMeshConnect(initialDelay);
                        }
                    }
                    @Override public void onEndpointLost(@NonNull String endpointId) {
                        // Only drop from discovery candidates; Nearby can report onEndpointLost after
                        // connecting or during bandwidth upgrade. Real disconnects come via onDisconnected.
                        nativeMeshCandidates.remove(endpointId);
                        nativeMeshCandidateNames.remove(endpointId);
                        nativeMeshRetryAfter.remove(endpointId);
                    }
                }, discovery);
            Tasks.whenAll(advertiseTask, discoverTask)
                .addOnSuccessListener(unused -> {
                    if (generation != nativeMeshGeneration || !nativeMeshStarting || !appVisible) {
                        call.reject("native_mesh_start_cancelled"); return;
                    }
                    nativeMeshStarting = false;
                    nativeMeshRunning = true;
                    emitMeshDiagnostic("discovery_started", "ok", "none", "nearby", 0);
                    JSObject result = new JSObject(); result.put("running", true);
                    result.put("connected", nativeMeshEndpoints.size()); call.resolve(result);
                })
                .addOnFailureListener(error -> {
                    if (generation != nativeMeshGeneration) { call.reject("native_mesh_start_cancelled"); return; }
                    nativeMeshStarting = false;
                    stopNativeMeshInternal();
                    emitMeshDiagnostic("discovery_failed", "failed", nearbyFailureReason(error), "nearby", 0);
                    call.reject("native_mesh_discovery_failed", error);
                });
        } catch (Exception error) {
            nativeMeshStarting = false;
            emitMeshDiagnostic("discovery_failed", "failed", nearbyFailureReason(error), "nearby", 0);
            call.reject("native_mesh_start_failed", error);
        }
    }

    private final PayloadCallback nativeMeshPayloadCallback = new PayloadCallback() {
        @Override public void onPayloadReceived(@NonNull String endpointId, @NonNull Payload payload) {
            if (payload.getType() == Payload.Type.BYTES && payload.asBytes() != null) {
                handleNativeMeshFrame(endpointId, payload.asBytes());
                return;
            }
            if (payload.getType() == Payload.Type.STREAM && payload.asStream() != null) {
                final InputStream stream = payload.asStream().asInputStream();
                nativeMeshStreamReader.execute(() -> {
                    try (InputStream in = stream; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                        byte[] buffer = new byte[16 * 1024];
                        int read;
                        while ((read = in.read(buffer)) != -1) {
                            if (out.size() + read > MAX_NATIVE_MESH_FRAME_BYTES) {
                                emitMeshDiagnostic("frame_rejected", "blocked", "capacity", "nearby", out.size() + read);
                                return;
                            }
                            out.write(buffer, 0, read);
                        }
                        final byte[] bytes = out.toByteArray();
                        nativeMeshHandler.post(() -> handleNativeMeshFrame(endpointId, bytes));
                    } catch (Exception error) {
                        emitMeshDiagnostic("payload_failed", "failed", "native_error", "nearby", 0);
                    }
                });
            }
        }
        @Override public void onPayloadTransferUpdate(@NonNull String endpointId, @NonNull PayloadTransferUpdate update) { }
    };

    private void handleNativeMeshFrame(String endpointId, byte[] bytes) {
        if (bytes.length == 0 || bytes.length > MAX_NATIVE_MESH_FRAME_BYTES) {
            emitMeshDiagnostic("frame_rejected", "blocked", "capacity", "nearby", bytes.length);
            return;
        }
        String digest;
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(bytes);
            digest = Base64.encodeToString(hash, Base64.NO_WRAP);
        } catch (Exception error) { return; }
        long now = System.currentTimeMillis();
        nativeMeshForwarded.entrySet().removeIf(item -> now - item.getValue() > 10 * 60 * 1000L);
        if (nativeMeshForwarded.size() >= MAX_NATIVE_MESH_SEEN_FRAMES) {
            String oldestKey = null; long oldestAt = Long.MAX_VALUE;
            for (Map.Entry<String, Long> item : nativeMeshForwarded.entrySet()) {
                if (item.getValue() < oldestAt) { oldestAt = item.getValue(); oldestKey = item.getKey(); }
            }
            if (oldestKey != null) nativeMeshForwarded.remove(oldestKey);
        }
        if (nativeMeshForwarded.putIfAbsent(digest, now) != null) { emitMeshDiagnostic("duplicate_frame", "info", "none", "nearby", bytes.length); return; }
        emitMeshDiagnostic("payload_received", "ok", "none", "nearby", bytes.length);
        showNativeMeshWakeNotification();
        JSObject event = new JSObject();
        event.put("payload", Base64.encodeToString(bytes, Base64.NO_WRAP));
        notifyListeners("nativeMeshFrame", event);
        // Multi-hop: pass opaque frames on to the best other neighbours. The SHA-256 digest
        // above stops loops; handshakes stay between direct neighbours.
        if (nativeMeshClient != null && !isNativeMeshHandshake(bytes)) {
            List<String> peers = new ArrayList<>(nativeMeshEndpoints);
            peers.remove(endpointId);
            peers.sort(Comparator.comparingDouble((String peerId) -> nativeMeshPeerScore(peerId)).reversed());
            for (String peer : peers.subList(0, Math.min(2, peers.size()))) {
                nativeMeshClient.sendPayload(peer, nativeMeshPayload(bytes))
                    .addOnSuccessListener(unused -> emitMeshDiagnostic("payload_sent", "ok", "none", "nearby", bytes.length))
                    .addOnFailureListener(error -> emitMeshDiagnostic("payload_failed", "failed", nearbyFailureReason(error), "nearby", bytes.length));
            }
        }
    }

    @PluginMethod
    public void sendNativeMesh(PluginCall call) {
        try {
            String encoded = call.getString("payload", "");
            byte[] data = Base64.decode(encoded, Base64.NO_WRAP);
            if (nativeMeshClient == null || nativeMeshEndpoints.isEmpty()) {
                call.reject("native_mesh_no_peer");
                return;
            }
            if (data.length == 0 || data.length > MAX_NATIVE_MESH_FRAME_BYTES) {
                call.reject("native_mesh_frame_too_large");
                return;
            }
            // Remember our own frame so an echo from a neighbour is not delivered or relayed again.
            try {
                byte[] hash = MessageDigest.getInstance("SHA-256").digest(data);
                nativeMeshForwarded.put(Base64.encodeToString(hash, Base64.NO_WRAP), System.currentTimeMillis());
            } catch (Exception ignored) { }
            List<String> candidates = new ArrayList<>(nativeMeshEndpoints);
            candidates.sort(Comparator.comparingDouble((String peerId) -> nativeMeshPeerScore(peerId)).reversed());
            List<String> selected = candidates.subList(0, Math.min(MAX_NATIVE_MESH_PEERS, candidates.size()));
            for (String endpointId : selected) nativeMeshClient.sendPayload(endpointId, nativeMeshPayload(data))
                .addOnSuccessListener(unused -> emitMeshDiagnostic("payload_sent", "ok", "none", "nearby", data.length))
                .addOnFailureListener(error -> emitMeshDiagnostic("payload_failed", "failed", nearbyFailureReason(error), "nearby", data.length));
            JSObject result = new JSObject();
            result.put("peers", selected.size());
            result.put("stored", 0);
            call.resolve(result);
        } catch (Exception error) { call.reject("native_mesh_send_failed", error); }
    }

    @PluginMethod
    public void stopNativeMesh(PluginCall call) {
        stopNativeMeshInternal();
        call.resolve();
    }

        @PluginMethod
    public void authenticateOwnerAction(PluginCall call) {
        Activity activity = getActivity();
        if (!(activity instanceof androidx.fragment.app.FragmentActivity)) {
            call.reject("احراز هویت امن دستگاه در دسترس نیست.");
            return;
        }
        try {
            Executor executor = ContextCompat.getMainExecutor(getContext());
            BiometricPrompt prompt = new BiometricPrompt(
                (androidx.fragment.app.FragmentActivity) activity,
                executor,
                new BiometricPrompt.AuthenticationCallback() {
                    @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                        JSObject response = new JSObject();
                        response.put("authenticated", true);
                        call.resolve(response);
                    }
                    @Override public void onAuthenticationError(int code, CharSequence message) {
                        call.reject("احراز هویت لغو شد یا انجام نشد: " + message);
                    }
                }
            );
            BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
                .setTitle("تأیید مالک پاسارگاد")
                .setSubtitle("برای ساخت پشتیبان هویت مالک، قفل گوشی را تأیید کنید")
                .setAllowedAuthenticators(
                    androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
                    | androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL
                )
                .build();
            prompt.authenticate(info);
        } catch (Exception error) {
            call.reject("احراز هویت امن دستگاه در دسترس نیست.", error);
        }
    }

    @PluginMethod
    public void getInfo(PluginCall call) {
        try {
            PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            JSObject result = new JSObject();
            result.put("versionCode", Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode);
            result.put("versionName", info.versionName == null ? "" : info.versionName);
            result.put("packageName", getContext().getPackageName());
            result.put("sdk", Build.VERSION.SDK_INT);
            call.resolve(result);
        } catch (Exception error) { call.reject("get_info_failed", error); }
    }

    @PluginMethod
    public void getFcmToken(PluginCall call) {
        FirebaseMessaging.getInstance().getToken()
            .addOnSuccessListener(token -> {
                JSObject result = new JSObject();
                result.put("token", token == null ? "" : token);
                call.resolve(result);
            })
            .addOnFailureListener(error -> call.reject("fcm_token_unavailable", error));
    }

    @PluginMethod
    public void checkNotificationPermission(PluginCall call) {
        call.resolve(permissionResult());
    }

    private JSObject permissionResult() {
        boolean granted = Build.VERSION.SDK_INT < 33 ||
            ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
        JSObject result = new JSObject();
        result.put("granted", granted);
        return result;
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33 || getPermissionState("notifications") == PermissionState.GRANTED) {
            call.resolve(permissionResult());
            return;
        }
        requestPermissionForAlias("notifications", call, "notificationPermissionCallback");
    }

    @PermissionCallback
    private void notificationPermissionCallback(PluginCall call) {
        call.resolve(permissionResult());
    }

    @PluginMethod
    public void showNotification(PluginCall call) {
        if (!Boolean.TRUE.equals(permissionResult().getBool("granted"))) {
            JSObject result = new JSObject(); result.put("shown", false); call.resolve(result); return;
        }
        String title = call.getString("title", "پاسارگاد");
        String body = call.getString("body", "پیام جدید دریافت شد");
        String chatId = call.getString("chatId", "");
        Intent launch = getContext().getPackageManager().getLaunchIntentForPackage(getContext().getPackageName());
        if (launch == null) {
            JSObject result = new JSObject(); result.put("shown", false); call.resolve(result); return;
        }
        launch.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        launch.putExtra("pasargad_notification_chat_id", chatId);
        int requestCode = chatId.isEmpty() ? 7402 : chatId.hashCode();
        PendingIntent pending = PendingIntent.getActivity(
            getContext(), requestCode, launch,
            PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0)
        );
        NotificationCompat.Builder builder = new NotificationCompat.Builder(getContext(), MESSAGE_CHANNEL)
            .setSmallIcon(android.R.drawable.stat_notify_chat)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setContentIntent(pending)
            .setAutoCancel(true)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setDefaults(NotificationCompat.DEFAULT_SOUND | NotificationCompat.DEFAULT_VIBRATE);
        NotificationManagerCompat.from(getContext()).notify("pasargad:" + chatId, requestCode, builder.build());
        JSObject result = new JSObject(); result.put("shown", true); call.resolve(result);
    }

    @PluginMethod
    public void clearNotifications(PluginCall call) {
        String chatId = call.getString("chatId", "");
        NotificationManagerCompat.from(getContext()).cancel("pasargad:" + chatId, chatId.isEmpty() ? 7402 : chatId.hashCode());
        call.resolve();
    }

    @PluginMethod
    public void startKeepAlive(PluginCall call) {
        try {
            Intent service = new Intent(getContext(), PasargadKeepAliveService.class);
            ContextCompat.startForegroundService(getContext(), service);
            JSObject result = new JSObject(); result.put("running", true); call.resolve(result);
        } catch (Exception error) { call.reject("keep_alive_start_failed", error); }
    }

    @PluginMethod
    public void stopKeepAlive(PluginCall call) {
        boolean stopped = getContext().stopService(new Intent(getContext(), PasargadKeepAliveService.class));
        JSObject result = new JSObject(); result.put("running", false); call.resolve(result);
    }

    @PluginMethod
    public void requestBatteryExemption(PluginCall call) {
        try {
            PowerManager power = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
            boolean ignoring = Build.VERSION.SDK_INT < 23 || power.isIgnoringBatteryOptimizations(getContext().getPackageName());
            if (!ignoring && Build.VERSION.SDK_INT >= 23) {
                Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                intent.setData(Uri.parse("package:" + getContext().getPackageName()));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
            }
            JSObject result = new JSObject(); result.put("ignoring", ignoring); call.resolve(result);
        } catch (Exception error) { call.reject("battery_exemption_failed", error); }
    }

    @PluginMethod
    public void moveToBackground(PluginCall call) {
        Activity activity = getActivity();
        if (activity != null) activity.moveTaskToBack(true);
        call.resolve();
    }

    @PluginMethod
    public void request(PluginCall call) {
        HttpURLConnection connection = null;
        try {
            URL url = new URL(call.getString("url"));
            connection = (HttpURLConnection) url.openConnection();
            connection.setRequestMethod(call.getString("method", "GET"));
            connection.setConnectTimeout(call.getInt("timeoutMs", 15000));
            connection.setReadTimeout(call.getInt("timeoutMs", 15000));
            connection.setInstanceFollowRedirects(call.getBoolean("followRedirects", true));
            JSObject headers = call.getObject("headers");
            if (headers != null) {
                Iterator<String> keys = headers.keys();
                while (keys.hasNext()) { String key = keys.next(); connection.setRequestProperty(key, headers.getString(key)); }
            }
            JSArray multipart = call.getArray("multipart");
            String body = call.getString("body");
            if (multipart != null && multipart.length() > 0) {
                String boundary = "PasargadBoundary" + Long.toHexString(System.currentTimeMillis());
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);
                try (OutputStream out = connection.getOutputStream()) {
                    for (int i = 0; i < multipart.length(); i++) {
                        JSObject part = JSObject.fromJSONObject(multipart.getJSONObject(i));
                        String name = part.getString("name", "file").replace("\"", "");
                        out.write(("--" + boundary + "\r\n").getBytes("UTF-8"));
                        if (part.has("base64")) {
                            String filename = part.getString("fileName", "upload.bin").replace("\"", "");
                            String mime = part.getString("mimeType", "application/octet-stream");
                            out.write(("Content-Disposition: form-data; name=\"" + name + "\"; filename=\"" + filename + "\"\r\n").getBytes("UTF-8"));
                            out.write(("Content-Type: " + mime + "\r\n\r\n").getBytes("UTF-8"));
                            out.write(Base64.decode(part.getString("base64"), Base64.DEFAULT));
                            out.write("\r\n".getBytes("UTF-8"));
                        } else {
                            String value = part.getString("value", "");
                            out.write(("Content-Disposition: form-data; name=\"" + name + "\"\r\n\r\n" + value + "\r\n").getBytes("UTF-8"));
                        }
                    }
                    out.write(("--" + boundary + "--\r\n").getBytes("UTF-8"));
                }
            } else if (body != null) {
                connection.setDoOutput(true);
                try (OutputStream out = connection.getOutputStream()) { out.write(body.getBytes("UTF-8")); }
            }
            int status = connection.getResponseCode();
            InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            if (stream != null) {
                try (InputStream in = stream) { byte[] buffer = new byte[16384]; int count; while ((count = in.read(buffer)) != -1) bytes.write(buffer, 0, count); }
            }
            byte[] data = bytes.toByteArray();
            JSObject responseHeaders = new JSObject();
            String contentType = connection.getContentType();
            if (contentType != null) responseHeaders.put("content-type", contentType);
            JSObject result = new JSObject();
            result.put("status", status);
            result.put("headers", responseHeaders);
            result.put("data", "base64".equals(call.getString("responseType")) ? Base64.encodeToString(data, Base64.NO_WRAP) : new String(data, "UTF-8"));
            call.resolve(result);
        } catch (Exception error) { call.reject("native_request_failed", error); }
        finally { if (connection != null) connection.disconnect(); }
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        appVisible = true;
        JSObject data = new JSObject(); data.put("active", true);
        notifyListeners("appState", data);
        emitMeshDiagnostic("app_resumed", "info", "none", "nearby", 0);
    }

    @Override
    protected void handleOnStop() {
        super.handleOnStop();
        appVisible = false;
        JSObject data = new JSObject(); data.put("active", false);
        notifyListeners("appState", data);
    }

    @Override
    public void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (intent == null) return;
        String chatId = intent.getStringExtra("pasargad_notification_chat_id");
        if (chatId != null && !chatId.isEmpty()) {
            JSObject data = new JSObject(); data.put("chatId", chatId);
            notifyListeners("notificationTap", data, true);
            intent.removeExtra("pasargad_notification_chat_id");
        }
    }

    @Override
    protected void handleOnDestroy() {
        if (tickReceiver != null) {
            try { getContext().unregisterReceiver(tickReceiver); } catch (Exception ignored) {}
            tickReceiver = null;
        }
        if (meshRadioReceiver != null) {
            try { getContext().unregisterReceiver(meshRadioReceiver); } catch (Exception ignored) {}
            meshRadioReceiver = null;
        }
        stopNativeMeshInternal();
        nativeMeshStreamReader.shutdownNow();
        super.handleOnDestroy();
    }
}
