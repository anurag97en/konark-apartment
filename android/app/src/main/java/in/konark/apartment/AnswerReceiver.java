package in.konark.apartment;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.webkit.CookieManager;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Scanner;

/** Sends Allow or Deny when it is tapped on the notification itself. */
public class AnswerReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context c, Intent i) {
        int visitor = i.getIntExtra("visitor", 0);
        boolean allow = i.getBooleanExtra("allow", false);
        PendingResult done = goAsync();
        String cookie = CookieManager.getInstance().getCookie(BuildConfig.APP_URL);
        new Thread(() -> {
            String say = null;
            try {
                HttpURLConnection h = (HttpURLConnection) new URL(BuildConfig.APP_URL + "/api/visitors/" + visitor + "/decision").openConnection();
                h.setConnectTimeout(8000); h.setReadTimeout(8000);
                h.setRequestMethod("POST"); h.setDoOutput(true);
                h.setRequestProperty("Content-Type", "application/json");
                if (cookie != null) h.setRequestProperty("Cookie", cookie);
                try (OutputStream o = h.getOutputStream()) { o.write(("{\"allow\":" + allow + "}").getBytes(StandardCharsets.UTF_8)); }
                int code = h.getResponseCode();
                if (code == 200) say = allow ? "Allowed. The guard has been told." : "Denied. The guard has been told.";
                else {
                    InputStream e = h.getErrorStream();
                    if (e != null) try (Scanner s = new Scanner(e, "UTF-8").useDelimiter("\\A")) { say = new JSONObject(s.hasNext() ? s.next() : "{}").optString("error", null); }
                }
                if (code == 200 || code == 409) c.getSystemService(NotificationManager.class).cancel(AlertService.GATE_BASE + visitor);
                h.disconnect();
            } catch (Exception e) { say = null; }
            String text = say != null ? say : "Your answer was not sent. Check your internet and open the app.";
            new Handler(Looper.getMainLooper()).post(() -> Toast.makeText(c.getApplicationContext(), text, Toast.LENGTH_LONG).show());
            done.finish();
        }).start();
    }
}
