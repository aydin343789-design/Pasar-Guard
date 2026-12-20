package ir.pasargad.messenger;

import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;\nimport java.io.File;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import mobile.Mobile;
import mobile.Server;

@CapacitorPlugin(name = "TheFeedNative")
public class TheFeedNativePlugin extends Plugin {
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final Object lock = new Object();
    private volatile Server server;

    @PluginMethod
    public void start(PluginCall call) {
        io.execute(() -> {
            try {
                Server active;
                synchronized (lock) {
                    active = server;
                    if (active == null) {
                        active = Mobile.newAndroidServer(
                            new File(getContext().getFilesDir(), "thefeed-messenger").getAbsolutePath(), 0);
                        server = active;
                    }
                }
                call.resolve(new JSObject().put("ready", true).put("port", active.port()));
            } catch (Throwable e) {
                call.reject("TheFeed engine failed to start", e);
            }
        });
    }

    @PluginMethod
    public void request(PluginCall call) {
        String path = call.getString("path");
        String method = call.getString("method", "GET");
        String body = call.getString("body", "{}");
        if (path == null || !path.matches("^/api/chat/[A-Za-z0-9_/?=&.%+-]*$") ||
            (!"GET".equals(method) && !"POST".equals(method))) {
            call.reject("Unsupported TheFeed API request");
            return;
        }
        io.execute(() -> {
            HttpURLConnection c = null;
            try {
                Server active = server;
                if (active == null) throw new IllegalStateException("TheFeed engine is not started");
                c = (HttpURLConnection) new URL("http://127.0.0.1:" + active.getPort() + path).openConnection();
                c.setRequestMethod(method);
                c.setConnectTimeout(12000);
                c.setReadTimeout(25000);
                String raw = "thefeed:" + active.password();
                c.setRequestProperty("Authorization", "Basic " +
                    Base64.encodeToString(raw.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP));
                c.setRequestProperty("Accept", "application/json");
                if ("POST".equals(method)) {
                    c.setDoOutput(true);
                    c.setRequestProperty("Content-Type", "application/json");
                    c.getOutputStream().use(out -> out.write(body.getBytes(StandardCharsets.UTF_8)));
                }
                int status = c.getResponseCode();
                InputStream in = status >= 200 && status < 300 ? c.getInputStream() : c.getErrorStream();
                ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                if (in != null) {
                    byte[] buffer = new byte[8192];
                    int n;
                    while ((n = in.read(buffer)) != -1) {
                        if (bytes.size() + n > 2 * 1024 * 1024) throw new IllegalStateException("Response too large");
                        bytes.write(buffer, 0, n);
                    }
                    in.close();
                }
                call.resolve(new JSObject().put("status", status)
                    .put("json", bytes.toString(StandardCharsets.UTF_8.name())));
            } catch (Throwable e) {
                call.reject("TheFeed request failed", e);
            } finally {
                if (c != null) c.disconnect();
            }
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        io.execute(() -> {
            synchronized (lock) {
                if (server != null) {
                    server.stop();
                    server = null;
                }
            }
            call.resolve(new JSObject().put("stopped", true));
        });
    }

    @Override
    protected void handleOnDestroy() {
        synchronized (lock) {
            if (server != null) {
                server.stop();
                server = null;
            }
        }
        io.shutdown();
        super.handleOnDestroy();
    }
}
