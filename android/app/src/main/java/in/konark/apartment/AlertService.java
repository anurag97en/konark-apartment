package in.konark.apartment;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.util.Log;
import android.webkit.CookieManager;

import androidx.core.app.NotificationCompat;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** Holds one quiet connection to the app's server and rings the phone when someone is at the gate. */
public class AlertService extends Service {
    private static final String TAG = "KonarkAlerts", QUIET = "connection", GATE = "gate", ANSWER = "answer", NEWS = "news";
    private static final int RUNNING_ID = 1;
    static final int GATE_BASE = 1_000_000;

    private volatile boolean stopped = false;
    private volatile HttpURLConnection open;
    private Thread worker;
    private final Object nap = new Object();
    private ConnectivityManager.NetworkCallback network;

    static void start(Context c) {
        Intent i = new Intent(c, AlertService.class);
        try { if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i); else c.startService(i); }
        catch (RuntimeException e) { Log.w(TAG, "Android did not allow the alerts to start now", e); }
    }
    static void stop(Context c) { c.stopService(new Intent(c, AlertService.class)); }

    @Override public IBinder onBind(Intent i) { return null; }

    @Override public void onCreate() {
        super.onCreate();
        channels();
        CookieManager.getInstance();   // prepare the saved sign-in on the main thread before the worker reads it
        network = new ConnectivityManager.NetworkCallback() {
            @Override public void onAvailable(Network n) { synchronized (nap) { nap.notifyAll(); } }
        };
        getSystemService(ConnectivityManager.class).registerDefaultNetworkCallback(network);
    }

    @Override public int onStartCommand(Intent i, int flags, int id) {
        Notification n = new NotificationCompat.Builder(this, QUIET).setSmallIcon(R.drawable.ic_stat).setColor(getColor(R.color.stone))
            .setContentTitle("Gate alerts are on").setContentIntent(openApp(0)).setOngoing(true).setPriority(NotificationCompat.PRIORITY_MIN).build();
        if (Build.VERSION.SDK_INT >= 34) startForeground(RUNNING_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else startForeground(RUNNING_ID, n);
        if (worker == null) { worker = new Thread(this::run, "konark-alerts"); worker.start(); }
        return START_STICKY;
    }

    @Override public void onDestroy() {
        stopped = true;
        getSystemService(ConnectivityManager.class).unregisterNetworkCallback(network);
        HttpURLConnection c = open;
        if (c != null) new Thread(c::disconnect).start();
        if (worker != null) worker.interrupt();
        super.onDestroy();
    }

    private void run() {
        long wait = 3000;
        while (!stopped) {
            long began = System.currentTimeMillis();
            try {
                if (!listen()) { stopSelf(); return; }
            } catch (IOException | RuntimeException e) { Log.i(TAG, "Connection lost: " + e.getMessage()); }
            wait = System.currentTimeMillis() - began > 60000 ? 3000 : Math.min(wait * 2, 60000);
            synchronized (nap) { try { nap.wait(wait); } catch (InterruptedException e) { return; } }
        }
    }

    /** Reads the live stream until it drops. Returns false when nobody is signed in on this phone. */
    private boolean listen() throws IOException {
        String cookie = CookieManager.getInstance().getCookie(BuildConfig.APP_URL);
        if (cookie == null || !cookie.contains("konark_session=")) return false;
        HttpURLConnection c = (HttpURLConnection) new URL(BuildConfig.APP_URL + "/api/stream").openConnection();
        open = c;
        c.setConnectTimeout(20000);
        c.setReadTimeout(70000);   // the server sends a keep-alive every 25 seconds
        c.setRequestProperty("Cookie", cookie);
        c.setRequestProperty("Accept", "text/event-stream");
        String last = Prefs.of(this).getString("last", null);
        if (last != null) c.setRequestProperty("Last-Event-ID", last);
        try {
            int code = c.getResponseCode();
            if (code == 401) return false;
            if (code != 200) throw new IOException("Server answered " + code);
            BufferedReader in = new BufferedReader(new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8));
            String event = "", id = null, line;
            StringBuilder data = new StringBuilder();
            while (!stopped && (line = in.readLine()) != null) {
                if (line.isEmpty()) {
                    if (data.length() > 0) received(event, id, data.toString());
                    event = ""; id = null; data.setLength(0);
                } else if (line.startsWith("event: ")) event = line.substring(7);
                else if (line.startsWith("id: ")) id = line.substring(4);
                else if (line.startsWith("data: ")) data.append(line.substring(6));
            }
        } finally { c.disconnect(); open = null; }
        return true;
    }

    private void received(String event, String id, String data) {
        PowerManager.WakeLock awake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "konark:alert");
        awake.acquire(10000);
        try {
            if (id != null) Prefs.of(this).edit().putString("last", id).apply();
            JSONObject o = new JSONObject(data);
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (event.equals("visitor") && !o.optString("status").equals("waiting")) nm.cancel(GATE_BASE + o.getInt("id"));
            if (event.equals("notification")) show(nm, o);
        } catch (JSONException e) { Log.w(TAG, "Unreadable alert", e); }
        finally { if (awake.isHeld()) awake.release(); }
    }

    private void show(NotificationManager nm, JSONObject o) throws JSONException {
        String type = o.optString("type");
        boolean gate = type.equals("visitor"), answer = type.equals("decision");
        if (MainActivity.visible && !gate && !answer) return;   // already shown on screen
        JSONObject extra = o.optJSONObject("data");
        int visitor = extra == null ? 0 : extra.optInt("visitorId");
        int nid = gate ? GATE_BASE + visitor : o.getInt("id") + 10;
        NotificationCompat.Builder b = new NotificationCompat.Builder(this, gate ? GATE : answer ? ANSWER : NEWS)
            .setSmallIcon(R.drawable.ic_stat).setColor(getColor(R.color.stone)).setAutoCancel(true)
            .setContentTitle(o.optString("title")).setContentText(o.optString("body"))
            .setStyle(new NotificationCompat.BigTextStyle().bigText(o.optString("body")))
            .setContentIntent(openApp(nid)).setPriority(gate || answer ? NotificationCompat.PRIORITY_MAX : NotificationCompat.PRIORITY_DEFAULT);
        if (gate) {
            b.setCategory(NotificationCompat.CATEGORY_CALL).setTimeoutAfter(15 * 60 * 1000).setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .addAction(0, "Deny", reply(visitor, false)).addAction(0, "Allow", reply(visitor, true))
                .setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)).setVibrate(RING);
        }
        nm.notify(nid, b.build());
    }

    private static final long[] RING = {0, 700, 300, 700, 300, 700};

    private PendingIntent openApp(int code) {
        return PendingIntent.getActivity(this, code, new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }
    private PendingIntent reply(int visitor, boolean allow) {
        Intent i = new Intent(this, AnswerReceiver.class).putExtra("visitor", visitor).putExtra("allow", allow);
        return PendingIntent.getBroadcast(this, visitor * 2 + (allow ? 1 : 0), i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private void channels() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        NotificationChannel quiet = new NotificationChannel(QUIET, "Connection", NotificationManager.IMPORTANCE_MIN);
        quiet.setShowBadge(false);
        NotificationChannel gate = new NotificationChannel(GATE, "Someone is at the gate", NotificationManager.IMPORTANCE_HIGH);
        gate.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE), new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
        gate.enableVibration(true); gate.setVibrationPattern(RING); gate.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        NotificationChannel answer = new NotificationChannel(ANSWER, "Answers from flats", NotificationManager.IMPORTANCE_HIGH);
        NotificationChannel news = new NotificationChannel(NEWS, "Payments and notices", NotificationManager.IMPORTANCE_DEFAULT);
        nm.createNotificationChannel(quiet); nm.createNotificationChannel(gate); nm.createNotificationChannel(answer); nm.createNotificationChannel(news);
    }
}
