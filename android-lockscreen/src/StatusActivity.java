package local.lx04.statusscreen;

import android.animation.ValueAnimator;
import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.provider.Settings;
import android.view.WindowManager;

public final class StatusActivity extends Activity {
    private static final long IDLE_MS = 120_000;
    private static final float DIM_BRIGHTNESS = 0.15f;
    static StatusActivity visible;
    private StatusView status;
    private final Handler lights = new Handler();
    private final Runnable dim = this::dimScreen;
    private ValueAnimator fade;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        startForegroundService(new Intent(this, WakeService.class));
        if (HostConnection.url() == null) {
            finish();
            return;
        }
        status = new StatusView(this);
        setContentView(status);
        showHost(HostConnection.url());
    }

    void showHost(String url) {
        if (status != null) status.openStatus(url);
    }

    void returnToNative() {
        HomeSwitchActivity.openXiaomiHome(this);
    }

    @Override
    public void onUserInteraction() {
        super.onUserInteraction();
        restartIdleTimer(hasWindowFocus());
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        restartIdleTimer(hasFocus);
    }

    private void restartIdleTimer(boolean focused) {
        lights.removeCallbacks(dim);
        if (fade != null) {
            fade.cancel();
            fade = null;
        }
        setBrightness(WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE);
        if (focused) lights.postDelayed(dim, IDLE_MS);
    }

    private void dimScreen() {
        if (!hasWindowFocus()) return;
        float current = Settings.System.getInt(getContentResolver(),
                Settings.System.SCREEN_BRIGHTNESS, 102) / 255f;
        if (current <= DIM_BRIGHTNESS) return;
        fade = ValueAnimator.ofFloat(current, DIM_BRIGHTNESS);
        fade.setDuration(1800);
        fade.addUpdateListener(animation -> setBrightness((Float) animation.getAnimatedValue()));
        fade.start();
    }

    private void setBrightness(float value) {
        WindowManager.LayoutParams window = getWindow().getAttributes();
        if (window.screenBrightness != value) {
            window.screenBrightness = value;
            getWindow().setAttributes(window);
        }
    }

    @Override
    protected void onStart() {
        super.onStart();
        visible = this;
    }

    @Override
    protected void onStop() {
        restartIdleTimer(false);
        if (visible == this) {
            visible = null;
        }
        super.onStop();
    }

    @Override
    protected void onDestroy() {
        if (status != null) {
            setContentView(new android.widget.FrameLayout(this));
            status.destroy();
        }
        super.onDestroy();
    }
}
