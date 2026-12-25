package ir.pasargad.files;

import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

@CapacitorPlugin(name = "PasargadFiles")
public class PasargadFilesPlugin extends Plugin {
    @PluginMethod
    public void saveFile(PluginCall call) {
        try {
            String name = safeName(call.getString("fileName", "pasargad-file"));
            String mime = call.getString("mimeType", "application/octet-stream");
            byte[] data = android.util.Base64.decode(call.getString("base64", ""), android.util.Base64.DEFAULT);
            JSObject result = writeBytes(name, mime, data);
            if (call.getBoolean("open", false)) openUri(result.getString("uri"), mime);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("save_failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void downloadFile(PluginCall call) {
        String name = safeName(call.getString("fileName", "pasargad-file"));
        String mime = call.getString("mimeType", "application/octet-stream");
        JSArray requests = call.getArray("requests");
        if (requests == null || requests.length() == 0) {
            call.reject("download_failed: no_sources");
            return;
        }
        Exception last = null;
        for (int i = 0; i < requests.length(); i++) {
            HttpURLConnection connection = null;
            Uri pendingUri = null;
            File pendingFile = null;
            try {
                JSONObject request = requests.getJSONObject(i);
                URL sourceUrl = new URL(request.getString("url"));
                if (!"https".equalsIgnoreCase(sourceUrl.getProtocol())) throw new Exception("https_required");
                connection = (HttpURLConnection) sourceUrl.openConnection();
                connection.setConnectTimeout(20000);
                connection.setReadTimeout(120000);
                connection.setInstanceFollowRedirects(true);
                String method = request.optString("method", "GET");
                connection.setRequestMethod(method);
                JSONObject headers = request.optJSONObject("headers");
                if (headers != null) {
                    java.util.Iterator<String> keys = headers.keys();
                    while (keys.hasNext()) {
                        String key = keys.next();
                        connection.setRequestProperty(key, headers.getString(key));
                    }
                }
                if (request.has("body") && ("POST".equalsIgnoreCase(method) || "PUT".equalsIgnoreCase(method))) {
                    connection.setDoOutput(true);
                    byte[] body = request.getString("body").getBytes(StandardCharsets.UTF_8);
                    try (OutputStream out = connection.getOutputStream()) { out.write(body); }
                }
                int status = connection.getResponseCode();
                if (status < 200 || status >= 300) throw new Exception("http_" + status);
                String responseMime = connection.getContentType();
                if (responseMime != null && !responseMime.isEmpty()) mime = responseMime.split(";")[0];
                Target target = createTarget(name, mime);
                pendingUri = target.uri;
                pendingFile = target.file;
                try (InputStream in = connection.getInputStream(); OutputStream out = target.output) {
                    byte[] buffer = new byte[128 * 1024];
                    int count;
                    while ((count = in.read(buffer)) != -1) out.write(buffer, 0, count);
                }
                JSObject result = finishTarget(name, mime, pendingUri, pendingFile);
                call.resolve(result);
                return;
            } catch (Exception e) {
                last = e;
                if (pendingUri != null && Build.VERSION.SDK_INT >= 29) getContext().getContentResolver().delete(pendingUri, null, null);
                if (pendingFile != null) pendingFile.delete();
            } finally {
                if (connection != null) connection.disconnect();
            }
        }
        call.reject("download_failed: " + (last == null ? "unknown" : last.getMessage()));
    }

    @PluginMethod
    public void openFile(PluginCall call) {
        try {
            openUri(call.getString("uri", ""), call.getString("mimeType", "application/octet-stream"));
            call.resolve();
        } catch (Exception e) {
            call.reject("open_failed: " + e.getMessage());
        }
    }

    private static String safeName(String value) {
        String clean = value == null ? "pasargad-file" : value.replaceAll("[\\\\/:*?\"<>|\\x00-\\x1f]", "_").trim();
        if (clean.isEmpty()) return "pasargad-file";
        return clean.substring(Math.max(0, clean.length() - 120));
    }

    private static class Target {
        Uri uri;
        File file;
        OutputStream output;
        Target(Uri uri, File file, OutputStream output) {
            this.uri = uri; this.file = file; this.output = output;
        }
    }

    private Target createTarget(String name, String mime) throws Exception {
        if (Build.VERSION.SDK_INT >= 29) {
            ContentValues values = new ContentValues();
            values.put(MediaStore.Downloads.DISPLAY_NAME, name);
            values.put(MediaStore.Downloads.MIME_TYPE, mime);
            values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Pasargad");
            values.put(MediaStore.Downloads.IS_PENDING, 1);
            Uri uri = getContext().getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (uri == null) throw new Exception("media_store_insert_failed");
            return new Target(uri, null, getContext().getContentResolver().openOutputStream(uri));
        }
        File dir = new File(getContext().getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "Pasargad");
        if (!dir.exists() && !dir.mkdirs()) throw new Exception("mkdir_failed");
        File file = new File(dir, name);
        return new Target(null, file, new FileOutputStream(file));
    }

    private JSObject writeBytes(String name, String mime, byte[] bytes) throws Exception {
        Target target = createTarget(name, mime);
        try (OutputStream out = target.output) { out.write(bytes); }
        return finishTarget(name, mime, target.uri, target.file);
    }

    private JSObject finishTarget(String name, String mime, Uri uri, File file) throws Exception {
        Uri outputUri;
        String path;
        if (uri != null) {
            ContentValues values = new ContentValues();
            values.put(MediaStore.Downloads.IS_PENDING, 0);
            getContext().getContentResolver().update(uri, values, null, null);
            outputUri = uri;
            path = "Download/Pasargad/" + name;
        } else {
            outputUri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".pasargad.files", file);
            path = file.getAbsolutePath();
        }
        JSObject result = new JSObject();
        result.put("path", path);
        result.put("uri", outputUri.toString());
        result.put("mimeType", mime);
        return result;
    }

    private void openUri(String rawUri, String mime) throws Exception {
        Uri uri = Uri.parse(rawUri);
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, mime);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(Intent.createChooser(intent, "باز کردن فایل با"));
    }
}
