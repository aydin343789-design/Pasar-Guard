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
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.util.Base64;
import androidx.biometric.BiometricPrompt;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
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
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Iterator;
import java.util.concurrent.Executor;

@CapacitorPlugin(
    name = "PasargadNative",
    permissions = {
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
    }
)
public class PasargadNativePlugin extends Plugin {
    private static final String MESSAGE_CHANNEL = "pasargad_messages";
    private BroadcastReceiver tickReceiver;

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
        JSObject data = new JSObject(); data.put("active", true);
        notifyListeners("appState", data);
    }

    @Override
    protected void handleOnStop() {
        super.handleOnStop();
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
        super.handleOnDestroy();
    }
}
