package in.konark.apartment;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.provider.Settings;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import java.io.File;

/** Shows the Konark Apartment app and gives it the phone's camera, sharing, printing and gate alerts. */
public class MainActivity extends Activity {
    static volatile boolean visible = false;
    static final String HOME = BuildConfig.APP_URL + "/";
    private static final int PICK_PHOTO = 1, ASK_NOTIFY = 2;

    private WebView web;
    private ValueCallback<Uri[]> photoCallback;
    private Uri cameraPhoto;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.stone));
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setTextZoom(100);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);

        web.addJavascriptInterface(new Phone(), "KonarkApp");
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());
        if (state == null || web.restoreState(state) == null) web.loadUrl(HOME);
        if (Prefs.alerts(this)) AlertService.start(this);
    }

    @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); web.loadUrl(HOME); }
    @Override protected void onSaveInstanceState(Bundle out) { super.onSaveInstanceState(out); web.saveState(out); }
    @Override protected void onResume() { super.onResume(); visible = true; web.onResume(); }
    @Override protected void onPause() { super.onPause(); visible = false; web.onPause(); CookieManager.getInstance().flush(); }
    @Override protected void onDestroy() { web.destroy(); super.onDestroy(); }

    @SuppressWarnings("deprecation")
    @Override public void onBackPressed() {
        web.evaluateJavascript("!!(window.konarkBack && window.konarkBack())", handled -> {
            if ("true".equals(handled)) return;
            if (web.canGoBack()) web.goBack(); else moveTaskToBack(true);
        });
    }

    private static boolean ours(Uri u) {
        Uri home = Uri.parse(HOME);
        return "https".equals(u.getScheme()) && home.getAuthority() != null && home.getAuthority().equalsIgnoreCase(u.getAuthority());
    }

    private final class Client extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            if (ours(u)) return false;
            if ("konark".equals(u.getScheme())) { v.loadUrl(HOME); return true; }
            String scheme = String.valueOf(u.getScheme());
            if (!scheme.equals("https") && !scheme.equals("upi") && !scheme.equals("tel")) return true;
            try { startActivity(new Intent(scheme.equals("tel") ? Intent.ACTION_DIAL : Intent.ACTION_VIEW, u)); }
            catch (ActivityNotFoundException e) { say(scheme.equals("upi") ? "No UPI app was found on this phone." : "No app can open this."); }
            return true;
        }
        @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
            if (r.isForMainFrame()) v.loadUrl("file:///android_asset/offline.html");
        }
    }

    private final class Chrome extends WebChromeClient {
        @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
            if (photoCallback != null) photoCallback.onReceiveValue(null);
            photoCallback = cb;
            Intent gallery = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*");
            Intent camera = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            try {
                File dir = new File(getCacheDir(), "photos");
                File[] old = dir.listFiles();
                if (old != null) for (File f : old) f.delete();
                dir.mkdirs();
                cameraPhoto = FileProvider.getUriForFile(MainActivity.this, getPackageName() + ".photos", new File(dir, System.currentTimeMillis() + ".jpg"));
                camera.putExtra(MediaStore.EXTRA_OUTPUT, cameraPhoto).addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                camera.setClipData(android.content.ClipData.newRawUri("", cameraPhoto));
                Intent ask;
                if (p.isCaptureEnabled() && camera.resolveActivity(getPackageManager()) != null) ask = camera;
                else ask = Intent.createChooser(gallery, "Add a photo").putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[]{camera});
                startActivityForResult(ask, PICK_PHOTO);
            } catch (ActivityNotFoundException | IllegalArgumentException e) {
                photoCallback = null; cb.onReceiveValue(null); say("The camera could not be opened.");
            }
            return true;
        }
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code != PICK_PHOTO || photoCallback == null) return;
        Uri picked = data != null && data.getData() != null ? data.getData() : cameraPhoto;
        photoCallback.onReceiveValue(result == RESULT_OK && picked != null ? new Uri[]{picked} : null);
        photoCallback = null;
    }

    private void say(String text) { Toast.makeText(this, text, Toast.LENGTH_LONG).show(); }

    private void turnOnAlerts() {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, ASK_NOTIFY);
            return;
        }
        Prefs.setAlerts(this, true);
        AlertService.start(this);
        // Without this, many phones put the app to sleep and gate alerts arrive late.
        PowerManager pm = getSystemService(PowerManager.class);
        if (!pm.isIgnoringBatteryOptimizations(getPackageName())) {
            try { startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName()))); }
            catch (ActivityNotFoundException ignored) { /* this phone has no such screen */ }
        }
    }

    @Override public void onRequestPermissionsResult(int code, String[] names, int[] grants) {
        super.onRequestPermissionsResult(code, names, grants);
        if (code != ASK_NOTIFY) return;
        if (grants.length > 0 && grants[0] == PackageManager.PERMISSION_GRANTED) turnOnAlerts();
        else say("Alerts are off. You can turn them on later in More.");
    }

    /** What the page may ask the phone to do. Only our own pages are ever loaded here. */
    private final class Phone {
        @JavascriptInterface public boolean alertsOn() {
            boolean allowed = Build.VERSION.SDK_INT < 33 || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
            return allowed && Prefs.alerts(MainActivity.this);
        }
        @JavascriptInterface public void startAlerts() { runOnUiThread(MainActivity.this::turnOnAlerts); }
        @JavascriptInterface public void stopAlerts() { Prefs.setAlerts(MainActivity.this, false); AlertService.stop(MainActivity.this); }
        /** Alerts are on by default the first time someone signs in on this phone. */
        @JavascriptInterface public void signedIn() {
            CookieManager.getInstance().flush();
            if (!Prefs.of(MainActivity.this).getBoolean("asked", false)) {
                Prefs.of(MainActivity.this).edit().putBoolean("asked", true).apply();
                startAlerts();
            } else if (Prefs.alerts(MainActivity.this)) AlertService.start(MainActivity.this);
        }
        @JavascriptInterface public void signedOut() { AlertService.stop(MainActivity.this); Prefs.of(MainActivity.this).edit().clear().apply(); }
        @JavascriptInterface public void share(String text) {
            runOnUiThread(() -> startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), "Share")));
        }
        @JavascriptInterface public void print() {
            runOnUiThread(() -> getSystemService(PrintManager.class).print("Konark Apartment accounts", web.createPrintDocumentAdapter("Konark Apartment accounts"), new PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build()));
        }
    }
}
