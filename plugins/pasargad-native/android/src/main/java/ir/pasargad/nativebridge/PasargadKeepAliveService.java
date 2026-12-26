package ir.pasargad.nativebridge;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import androidx.core.app.NotificationCompat;

public class PasargadKeepAliveService extends Service {
    static final String ACTION_TICK = "ir.pasargad.nativebridge.KEEP_ALIVE_TICK";
    static final String CHANNEL_ID = "pasargad_background";
    static final int NOTIFICATION_ID = 7401;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable ticker = new Runnable() {
        @Override public void run() {
            Intent tick = new Intent(ACTION_TICK);
            tick.setPackage(getPackageName());
            sendBroadcast(tick);
            handler.postDelayed(this, 30_000L);
        }
    };

    @Override public void onCreate() {
        super.onCreate();
        createChannel();
        startForeground(NOTIFICATION_ID, buildNotification());
        handler.postDelayed(ticker, 5_000L);
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager.getNotificationChannel(CHANNEL_ID) == null) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID, "فعال‌بودن پاسارگاد در پس‌زمینه", NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("برای دریافت پیام‌ها هنگام اجرای پس‌زمینه");
            channel.setShowBadge(false);
            manager.createNotificationChannel(channel);
        }
    }

    private Notification buildNotification() {
        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_notify_chat)
            .setContentTitle("پاسارگاد فعال است")
            .setContentText("برای دریافت پیام‌های جدید در پس‌زمینه")
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .build();
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        return START_STICKY;
    }

    @Override public void onDestroy() {
        handler.removeCallbacks(ticker);
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}
