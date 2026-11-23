package local.lx04.statusscreen;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;

public final class HomeSwitchActivity extends Activity {
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        StatusActivity status = StatusActivity.visible;
        if ((status != null && !status.isFinishing()) || HostConnection.url() == null) {
            openXiaomiHome(this);
        } else {
            WakeService.showStatus(this);
        }
        finish();
    }

    static void openXiaomiHome(Context context) {
        context.startActivity(new Intent(Intent.ACTION_MAIN)
                .setClassName("com.xiaomi.micolauncher", "com.xiaomi.micolauncher.Launcher")
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }
}
