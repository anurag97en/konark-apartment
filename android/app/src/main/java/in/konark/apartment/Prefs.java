package in.konark.apartment;

import android.content.Context;
import android.content.SharedPreferences;

final class Prefs {
    private Prefs() {}
    static SharedPreferences of(Context c) { return c.getSharedPreferences("konark", Context.MODE_PRIVATE); }
    static boolean alerts(Context c) { return of(c).getBoolean("alerts", false); }
    static void setAlerts(Context c, boolean on) { of(c).edit().putBoolean("alerts", on).apply(); }
}
