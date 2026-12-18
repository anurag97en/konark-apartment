package in.konark.apartment;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Turns gate alerts back on after the phone restarts or the app is updated. */
public class StartReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context c, Intent i) {
        String a = i.getAction();
        if ((Intent.ACTION_BOOT_COMPLETED.equals(a) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)) && Prefs.alerts(c)) AlertService.start(c);
    }
}
