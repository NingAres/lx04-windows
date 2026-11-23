package local.lx04.statusscreen;

import android.accessibilityservice.AccessibilityService;
import android.view.accessibility.AccessibilityEvent;

public final class LauncherLockService extends AccessibilityService {
    private static final String NATIVE_LOCK =
            "com.xiaomi.micolauncher.module.lockscreen.LockScreenActivity";

    @Override
    protected void onServiceConnected() {
        HostConnection.start(this);
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event.getEventType() != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED
                || event.getClassName() == null) return;
        boolean locked = NATIVE_LOCK.contentEquals(event.getClassName());
        HostConnection.windowChanged(this, locked);
        if (!locked && "com.xiaomi.micolauncher".equals(String.valueOf(event.getPackageName()))
                && StatusActivity.visible != null) {
            StatusActivity.visible.onUserInteraction();
        }
    }

    @Override
    public void onInterrupt() {
    }
}
