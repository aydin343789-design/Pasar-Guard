package ir.pasargad.messenger

import android.util.Base64
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import mobile.Mobile
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

@CapacitorPlugin(name = "TheFeedNative")
class TheFeedNativePlugin : Plugin() {
    @Volatile private var server: mobile.Server? = null
    private val lock = Any()
    private val io = Executors.newSingleThreadExecutor()

    @PluginMethod
    fun start(call: PluginCall) {
        io.execute {
            try {
                val current = synchronized(lock) {
                    server ?: Mobile.newAndroidServer(context.filesDir.resolve("thefeed-messenger").absolutePath, 0)
                        .also { server = it }
                }
                call.resolve(JSObject().put("ready", true).put("port", current.port().toInt()))
            } catch (e: Throwable) {
                call.reject("TheFeed engine failed to start: ${e.message}")
            }
        }
    }

    @PluginMethod
    fun request(call: PluginCall) {
        val path = call.getString("path") ?: return call.reject("path is required")
        val method = call.getString("method", "GET") ?: "GET"
        val body = call.getString("body")
        if (!path.startsWith("/api/chat/") || path.startsWith("//") ||
            (method != "GET" && method != "POST")) {
            call.reject("Unsupported TheFeed API request")
            return
        }
        io.execute {
            try {
                val active = server ?: throw IllegalStateException("TheFeed engine is not started")
                val connection = (URL("http://127.0.0.1:${active.port()}$path").openConnection() as HttpURLConnection)
                connection.requestMethod = method
                connection.connectTimeout = 12_000
                connection.readTimeout = 25_000
                val credential = Base64.encodeToString("thefeed:${active.password()}".toByteArray(), Base64.NO_WRAP)
                connection.setRequestProperty("Authorization", "Basic $credential")
                connection.setRequestProperty("Accept", "application/json")
                if (method == "POST") {
                    connection.doOutput = true
                    connection.setRequestProperty("Content-Type", "application/json")
                    connection.outputStream.use { it.write((body ?: "{}").toByteArray(Charsets.UTF_8)) }
                }
                val status = connection.responseCode
                val stream = if (status in 200..299) connection.inputStream else connection.errorStream
                val raw = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: "{}"
                connection.disconnect()
                if (raw.toByteArray(Charsets.UTF_8).size > 2 * 1024 * 1024) {
                    throw IllegalStateException("TheFeed response exceeds 2 MiB")
                }
                call.resolve(JSObject().put("status", status).put("json", raw))
            } catch (e: Throwable) {
                call.reject("TheFeed request failed: ${e.message}")
            }
        }
    }

    @PluginMethod
    fun stop(call: PluginCall) {
        io.execute {
            synchronized(lock) { server?.stop(); server = null }
            call.resolve(JSObject().put("stopped", true))
        }
    }

    override fun handleOnDestroy() {
        synchronized(lock) { server?.stop(); server = null }
        io.shutdown()
        super.handleOnDestroy()
    }
}
