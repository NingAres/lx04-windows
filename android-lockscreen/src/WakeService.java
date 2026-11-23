package local.lx04.statusscreen;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.IBinder;

public final class WakeService extends Service {
    public static final class BootReceiver extends BroadcastReceiver {
        @Override
        public void onReceive(Context context, Intent intent) {
            context.startForegroundService(new Intent(context, WakeService.class));
        }
    }

    private final BroadcastReceiver screenOn = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            showStatus(context);
        }
    };

    static void showStatus(Context context) {
        HostConnection.start(context);
        if (HostConnection.url() == null) return;
        context.startActivity(new Intent(context, StatusActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }

    @Override
    public void onCreate() {
        super.onCreate();
        HostConnection.start(this);
        NotificationManager notifications = getSystemService(NotificationManager.class);
        notifications.createNotificationChannel(new NotificationChannel(
                "wake", "LX04 状态屏", NotificationManager.IMPORTANCE_MIN));
        startForeground(1, new Notification.Builder(this, "wake")
                .setSmallIcon(android.R.drawable.ic_menu_view)
                .setContentTitle("LX04 状态屏")
                .build());
        registerReceiver(screenOn, new IntentFilter(Intent.ACTION_SCREEN_ON));
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        DeviceVoiceStartup.check();
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        unregisterReceiver(screenOn);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
