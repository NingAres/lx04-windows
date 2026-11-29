package local.lx04.statusscreen;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;
import java.net.HttpURLConnection;
import java.net.Proxy;
import java.net.URL;
import java.util.concurrent.Executors;
import java.util.concurrent.Executor;
import java.util.Objects;

final class HostConnection {
    static final String USB_URL = "http://127.0.0.1:8477/";
    static final String LAN_URL = StatusLanConfig.HOST.isEmpty() ? null
            : "http://" + StatusLanConfig.HOST + ":8477/";
    private static final Handler main = new Handler(Looper.getMainLooper());
    private static final Executor network = Executors.newSingleThreadExecutor();
    private static final ConnectionStability stability = new ConnectionStability();
    private static Context app;
    private static boolean checking;
    private static boolean nativeLockVisible;
    private static boolean selectedReachable;
    private static String availableUrl;
    private static String failedPage;
    private static final Runnable nextCheck = HostConnection::check;

    static void start(Context context) {
        if (app != null) return;
        app = context.getApplicationContext();
        check();
    }

    static String url() {
        return selectedReachable ? availableUrl : null;
    }

    static void windowChanged(Context context, boolean locked) {
        start(context);
        nativeLockVisible = locked;
        if (locked) {
            showOnLock();
            check();
        }
    }

    static void pageFailed(String url) {
        failedPage = url;
        check();
    }

    private static void check() {
        if (checking || app == null) return;
        main.removeCallbacks(nextCheck);
        checking = true;
        String exclude = failedPage;
        failedPage = null;
        network.execute(() -> {
            String found = accepts(USB_URL, exclude) ? USB_URL
                    : accepts(LAN_URL, exclude) ? LAN_URL : null;
            main.post(() -> {
                checking = false;
                String selected = stability.observe(found);
                if (!Objects.equals(availableUrl, selected)) {
                    Log.i("LX04Connection", "Display source: " + (selected == null ? "native lock"
                            : USB_URL.equals(selected) ? "USB" : "LAN"));
                }
                availableUrl = selected;
                selectedReachable = selected != null && selected.equals(found);
                StatusActivity status = StatusActivity.visible;
                if (status != null) {
                    if (selected == null) status.returnToNative();
                    else if (selectedReachable) status.showHost(selected);
                } else {
                    showOnLock();
                }
                if (failedPage != null) check();
                else main.postDelayed(nextCheck, 4000);
            });
        });
    }

    private static void showOnLock() {
        if (nativeLockVisible && url() != null
                && app.getSystemService(PowerManager.class).isInteractive()) {
            nativeLockVisible = false;
            WakeService.showStatus(app);
        }
    }

    private static boolean accepts(String base, String excluded) {
        if (base == null || base.equals(excluded)) return false;
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(base + "index.html").openConnection(Proxy.NO_PROXY);
            connection.setRequestMethod("HEAD");
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setConnectTimeout(1200);
            connection.setReadTimeout(1200);
            if (base.equals(LAN_URL)) {
                connection.setRequestProperty("Cookie", "lx04_pair=" + StatusLanConfig.TOKEN);
            }
            return connection.getResponseCode() == 200
                    && connection.getContentType() != null
                    && connection.getContentType().startsWith("text/html");
        } catch (java.io.IOException ignored) {
            return false;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }
}
