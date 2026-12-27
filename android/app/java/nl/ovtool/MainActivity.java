package nl.ovtool;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.ConnectivityManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.View;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

/**
 * OV-tool als losse Android-app. De webapp zit in de app (assets/web) en draait zonder eigen server.
 * Verzoeken aan NS en aan het treinarchief geeft de app door; andere adressen openen in de browser.
 */
public class MainActivity extends Activity {
    // Door Google gereserveerd voor bestanden in apps: bestaat niet op internet.
    private static final String HOST = "appassets.androidplatform.net";
    private static final int KIES = 1;
    private static final int BEWAAR = 2;
    private static final String INSTALLATIE = "io.github.svgbml.ovtool.app.INSTALLATIE";

    private WebView web;
    private Reizen reizen;
    private ValueCallback<Uri[]> kiezer;
    private String teBewaren;
    private volatile boolean werktBij;

    /** Android meldt hier hoe het installeren van een update verloopt. */
    private final BroadcastReceiver installatie = new BroadcastReceiver() {
        @Override
        public void onReceive(Context c, Intent i) {
            int stand = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
            if (stand == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                Intent vraag = i.getParcelableExtra(Intent.EXTRA_INTENT);
                if (vraag != null) startActivity(vraag);
                return;
            }
            werktBij = false;
            if (stand == PackageInstaller.STATUS_FAILURE_ABORTED) meldUpdate("afgebroken");
            else if (stand == PackageInstaller.STATUS_FAILURE_CONFLICT || stand == PackageInstaller.STATUS_FAILURE_INCOMPATIBLE) meldUpdate("past-niet");
            else if (stand != PackageInstaller.STATUS_SUCCESS) meldUpdate("mislukt");
        }
    };

    @Override
    protected void onCreate(Bundle staat) {
        super.onCreate(staat);
        IntentFilter filter = new IntentFilter(INSTALLATIE);
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(installatie, filter, Context.RECEIVER_NOT_EXPORTED);
        else registerReceiver(installatie, filter);
        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#F1F6F7"));
        FrameLayout bak = new FrameLayout(this);
        bak.addView(web);
        setContentView(bak);
        reizen = new Reizen(this, bak, new Reizen.Melder() {
            @Override public void meld(String stand) { web.evaluateJavascript("window.ovReizen && ovReizen(" + stand + ")", null); }
        });
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        web.addJavascriptInterface(new Brug(), "OVAndroid");
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());
        if (staat == null || web.restoreState(staat) == null) web.loadUrl("https://" + HOST + "/");
    }

    @Override
    protected void onSaveInstanceState(Bundle uit) {
        super.onSaveInstanceState(uit);
        web.saveState(uit);
    }

    @Override
    protected void onPause() { web.onPause(); super.onPause(); }

    @Override
    protected void onResume() { super.onResume(); web.onResume(); }

    @Override
    protected void onDestroy() { unregisterReceiver(installatie); reizen.opruimen(); web.destroy(); super.onDestroy(); }

    /** Terug sluit eerst een open venster of gaat naar Vandaag, en verlaat daarna de app. */
    @Override
    public void onBackPressed() {
        if (reizen.terug()) return;
        web.evaluateJavascript("window.ovTerug ? ovTerug() : false", new ValueCallback<String>() {
            @Override public void onReceiveValue(String r) { if (!"true".equals(r)) moveTaskToBack(true); }
        });
    }

    private final class Client extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            if (HOST.equals(u.getHost())) return false;
            if ("https".equals(u.getScheme())) {
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); }
                catch (ActivityNotFoundException e) { melding("Geen browser gevonden"); }
            }
            return true;
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            if (!HOST.equals(u.getHost())) return null;
            String pad = u.getPath() == null ? "/" : u.getPath();
            String doel = Doorgeven.doel(u.getEncodedPath() == null ? "/" : u.getEncodedPath(), u.getEncodedQuery());
            if (doel != null) return "GET".equals(r.getMethod()) ? haal(doel, r.getRequestHeaders()) : fout(405);
            String bestand = Doorgeven.bestand(pad);
            if (bestand == null) return fout(404);
            try {
                String soort = Doorgeven.soort(bestand);
                boolean tekst = soort.startsWith("text/") || soort.endsWith("xml") || soort.endsWith("json");
                return new WebResourceResponse(soort, tekst ? "utf-8" : null, getAssets().open(bestand));
            } catch (IOException e) { return fout(404); }
        }
    }

    private static WebResourceResponse fout(int code) {
        return new WebResourceResponse("application/json", "utf-8", code, "Fout", new HashMap<String, String>(), new ByteArrayInputStream("{}".getBytes(StandardCharsets.UTF_8)));
    }

    /** Wordt door WebView buiten de hoofdthread aangeroepen, dus netwerkverkeer mag hier. */
    private static WebResourceResponse haal(String doel, Map<String, String> koppen) {
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(doel).openConnection();
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            if (doel.startsWith(Doorgeven.NS)) {
                for (Map.Entry<String, String> k : koppen.entrySet()) {
                    if (k.getKey().equalsIgnoreCase("Ocp-Apim-Subscription-Key")) c.setRequestProperty(k.getKey(), k.getValue());
                }
            }
            int code = c.getResponseCode();
            if (code >= 300 && code < 400) return fout(502);
            InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
            Map<String, String> uit = new HashMap<>();
            uit.put("Cache-Control", "no-store");
            boolean ns = doel.startsWith(Doorgeven.NS);
            return new WebResourceResponse(ns ? "application/json" : "application/octet-stream", ns ? "utf-8" : null, code,
                    code < 400 ? "OK" : "Fout", uit, in == null ? new ByteArrayInputStream(new byte[0]) : in);
        } catch (IOException e) { return fout(504); }
    }

    private final class Chrome extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> terug, FileChooserParams p) {
            if (kiezer != null) kiezer.onReceiveValue(null);
            kiezer = terug;
            // Alle bestanden: Android kent csv en csv.gz vaak onder verschillende typen.
            Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                    .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
            try { startActivityForResult(i, KIES); return true; }
            catch (ActivityNotFoundException e) { kiezer = null; return false; }
        }
    }

    @Override
    protected void onActivityResult(int vraag, int uitslag, Intent data) {
        if (vraag == KIES && kiezer != null) {
            Uri[] gekozen = null;
            if (uitslag == RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    gekozen = new Uri[data.getClipData().getItemCount()];
                    for (int i = 0; i < gekozen.length; i++) gekozen[i] = data.getClipData().getItemAt(i).getUri();
                } else if (data.getData() != null) gekozen = new Uri[] {data.getData()};
            }
            kiezer.onReceiveValue(gekozen);
            kiezer = null;
        } else if (vraag == BEWAAR) {
            if (uitslag == RESULT_OK && data != null && data.getData() != null && teBewaren != null) {
                try (OutputStream o = getContentResolver().openOutputStream(data.getData(), "wt")) {
                    o.write(teBewaren.getBytes(StandardCharsets.UTF_8));
                    melding("Opgeslagen");
                } catch (IOException | RuntimeException e) { melding("Opslaan is niet gelukt"); }
            }
            teBewaren = null;
        } else super.onActivityResult(vraag, uitslag, data);
    }

    /** Vertelt de webapp hoe de update verloopt. */
    private void meldUpdate(final String stand) {
        runOnUiThread(new Runnable() { @Override public void run() {
            web.evaluateJavascript("window.ovUpdate && ovUpdate('" + stand + "')", null);
        } });
    }

    /** Biedt de opgehaalde app aan Android aan. Android vraagt om toestemming en weigert een app met een andere handtekening. */
    private void installeer(byte[] apk) throws IOException {
        PackageInstaller in = getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams p = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        p.setAppPackageName(getPackageName());
        int nummer = in.createSession(p);
        try (PackageInstaller.Session s = in.openSession(nummer)) {
            try (OutputStream o = s.openWrite("ov-tool", 0, apk.length)) { o.write(apk); s.fsync(o); }
            int vlaggen = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
            Intent terug = new Intent(INSTALLATIE).setPackage(getPackageName());
            s.commit(PendingIntent.getBroadcast(this, nummer, terug, vlaggen).getIntentSender());
        }
    }

    private void melding(String t) { Toast.makeText(this, t, Toast.LENGTH_SHORT).show(); }

    /** Wat de webapp aan de app kan vragen. Alleen de meegeleverde pagina wordt hier geladen. */
    private final class Brug {
        /** Haalt de reishistorie van ov-chipkaart.nl op; het antwoord komt binnen bij ovReizen(). */
        @JavascriptInterface
        public void haalReizen(final boolean metInloggen) {
            runOnUiThread(new Runnable() { @Override public void run() { reizen.begin(metInloggen); } });
        }

        @JavascriptInterface
        public void vergeetKaart() {
            runOnUiThread(new Runnable() { @Override public void run() { reizen.vergeet(); } });
        }

        /** Is de verbinding zonder datalimiet? Alleen dan zoekt de app vertragingen vanzelf op. */
        @JavascriptInterface
        public boolean onbeperkt() {
            ConnectivityManager c = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
            return c != null && c.getActiveNetworkInfo() != null && !c.isActiveNetworkMetered();
        }

        @JavascriptInterface
        public String versie() {
            try {
                PackageInfo p = getPackageManager().getPackageInfo(getPackageName(), 0);
                return p.versionCode + "|" + p.versionName;
            } catch (PackageManager.NameNotFoundException e) { return "0|"; }
        }

        /** Haalt de nieuwste uitgave op en laat Android die installeren. */
        @JavascriptInterface
        public void werkBij(final String sha256) {
            if (werktBij) return;
            if (!getPackageManager().canRequestPackageInstalls()) {
                meldUpdate("toestemming");
                try { startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName()))); }
                catch (ActivityNotFoundException e) { meldUpdate("mislukt"); }
                return;
            }
            werktBij = true;
            meldUpdate("ophalen");
            new Thread(new Runnable() { @Override public void run() {
                try { installeer(Uitgave.haal(Uitgave.MAP + "OV-tool.apk", sha256)); meldUpdate("bevestigen"); }
                catch (IOException | RuntimeException e) { werktBij = false; meldUpdate("mislukt"); }
            } }).start();
        }

        @JavascriptInterface
        public void kopieer(final String tekst) {
            runOnUiThread(new Runnable() { @Override public void run() {
                ((ClipboardManager) getSystemService(CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("OV-tool", tekst));
            } });
        }

        @JavascriptInterface
        public void bewaar(final String naam, final String inhoud) {
            runOnUiThread(new Runnable() { @Override public void run() {
                teBewaren = inhoud;
                Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("application/json").putExtra(Intent.EXTRA_TITLE, naam);
                try { startActivityForResult(i, BEWAAR); }
                catch (ActivityNotFoundException e) { melding("Opslaan is niet mogelijk op dit apparaat"); }
            } });
        }

        @JavascriptInterface
        public void kleuren(final String boven, final String onder, final boolean donker) {
            runOnUiThread(new Runnable() { @Override public void run() {
                try {
                    Window w = getWindow();
                    int b = Color.parseColor(lang(boven));
                    w.setStatusBarColor(b);
                    w.setNavigationBarColor(Color.parseColor(lang(onder)));
                    web.setBackgroundColor(b);
                    w.getDecorView().setSystemUiVisibility(donker ? 0 : View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
                } catch (IllegalArgumentException e) { /* onbekende kleur: laat staan */ }
            } });
        }
    }

    /** #abc wordt #aabbcc, want Android kent de korte vorm niet. */
    static String lang(String k) {
        return k.length() == 4 ? "#" + k.charAt(1) + k.charAt(1) + k.charAt(2) + k.charAt(2) + k.charAt(3) + k.charAt(3) : k;
    }
}
