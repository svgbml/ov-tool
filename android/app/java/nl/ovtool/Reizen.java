package nl.ovtool;

import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

/**
 * Haalt de reishistorie op in een eigen venster met ov-chipkaart.nl. De reiziger logt daar zelf in;
 * de app leest geen wachtwoord en heeft in dat venster geen brug naar de rest van de app.
 */
final class Reizen {
    interface Melder { void meld(String standAlsJson); }

    private static final String HOST = "www.ov-chipkaart.nl";
    private static final String BEGIN = "https://" + HOST + "/nl/mijn-ov-chip/mijn-ov-reishistorie";
    private static final long GEDULD = 60000;
    private static final long GEDULD_ACHTER = 35000;
    // Zo lang krijgt de inlogsite om een nog geldige inlog zelf door te geven, voordat de app het opgeeft.
    private static final long DOORSTUREN = 12000;

    private final Context app;
    private final FrameLayout bak; // null: op de achtergrond, zonder scherm
    private final Melder melder;
    private final Handler klok = new Handler(Looper.getMainLooper());
    private LinearLayout venster;
    private WebView web;
    private String script;
    private boolean metInloggen;
    private long tot;
    private long inlogTot;

    Reizen(Context app, FrameLayout bak, Melder melder) { this.app = app; this.bak = bak; this.melder = melder; }

    /** Hoort dit adres bij de ingelogde pagina's van de site? Alleen daar draait het script. */
    static boolean magLezen(String scheme, String host, String pad) {
        return "https".equals(scheme) && HOST.equals(host) && pad != null && (pad.startsWith("/nl/mijn-ov-chip") || pad.startsWith("/mijn-ov-chip"));
    }

    /** @param metInloggen toon het venster als inloggen nodig is; anders stopt het ophalen stil. */
    void begin(boolean metInloggen) {
        if (venster != null) return;
        try { script = lees(); } catch (IOException e) { klaar("{\"stand\":\"fout\"}"); return; }
        this.metInloggen = metInloggen && bak != null;
        inlogTot = 0;
        venster = new LinearLayout(app);
        venster.setOrientation(LinearLayout.VERTICAL);
        venster.setBackgroundColor(0xFFFFFFFF);
        if (bak != null) sluitknop();
        web = new WebView(app);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setLoadsImagesAutomatically(this.metInloggen); // zonder scherm zijn plaatjes verspilling
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return !"https".equals(r.getUrl().getScheme()); }
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { klaar("{\"stand\":\"fout\"}"); return true; }
        });
        venster.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        venster.setVisibility(View.INVISIBLE);
        if (bak != null) bak.addView(venster, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        tot = SystemClock.elapsedRealtime() + (bak == null ? GEDULD_ACHTER : GEDULD);
        web.loadUrl(BEGIN);
        klok.postDelayed(kijk, 1500);
    }

    private void sluitknop() {
        Button dicht = new Button(app);
        dicht.setText("Sluiten en terug naar OV-tool");
        dicht.setAllCaps(false);
        dicht.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { sluit(); } });
        venster.addView(dicht, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
    }

    /** Terugknop: sluit het inlogvenster als dat open is. */
    boolean terug() {
        if (venster == null || venster.getVisibility() != View.VISIBLE) return false;
        sluit();
        return true;
    }

    void sluit() { if (venster != null) klaar("{\"stand\":\"dicht\"}"); }

    /** Vergeet de inlog bij ov-chipkaart.nl. De webapp zelf gebruikt geen cookies. */
    void vergeet() {
        opruimen();
        CookieManager.getInstance().removeAllCookies(null);
        CookieManager.getInstance().flush();
    }

    private final Runnable kijk = new Runnable() {
        @Override
        public void run() {
            if (web == null) return;
            if (venster.getVisibility() != View.VISIBLE && SystemClock.elapsedRealtime() > tot) { klaar("{\"stand\":\"fout\"}"); return; }
            Uri u = web.getUrl() == null ? Uri.EMPTY : Uri.parse(web.getUrl());
            if (magLezen(u.getScheme(), u.getHost(), u.getPath())) {
                final WebView deze = web;
                web.evaluateJavascript(script, new ValueCallback<String>() {
                    @Override public void onReceiveValue(String antwoord) { if (deze == web) verwerk(antwoord); }
                });
            } else if (u.getHost() != null && !HOST.equals(u.getHost())) inloggen(); // de inlogpagina
            if (web != null) klok.postDelayed(this, 1000);
        }
    };

    private void verwerk(String antwoord) {
        String stand;
        try { stand = new JSONObject((String) new JSONTokener(antwoord).nextValue()).optString("stand"); }
        catch (JSONException | ClassCastException e) { return; } // pagina is nog aan het laden
        if (stand.equals("inloggen")) inloggen();
        else if (stand.equals("klaar") || stand.equals("fout")) {
            CookieManager.getInstance().flush();
            opruimen();
            melder.meld(antwoord);
        } else if (stand.equals("bezig") && venster.getVisibility() == View.VISIBLE) {
            venster.setVisibility(View.INVISIBLE); // ingelogd: de rest gaat vanzelf
            tot = SystemClock.elapsedRealtime() + GEDULD;
        }
    }

    private void inloggen() {
        if (!metInloggen) {
            long nu = SystemClock.elapsedRealtime();
            if (inlogTot == 0) inlogTot = nu + DOORSTUREN;
            else if (nu > inlogTot) klaar("{\"stand\":\"inloggen\"}");
        } else if (venster.getVisibility() != View.VISIBLE) { venster.setVisibility(View.VISIBLE); web.requestFocus(); }
    }

    private void klaar(String json) { opruimen(); melder.meld(JSONObject.quote(json)); }

    void opruimen() {
        klok.removeCallbacks(kijk);
        if (venster == null) return;
        if (bak != null) bak.removeView(venster);
        web.destroy();
        web = null;
        venster = null;
    }

    private String lees() throws IOException {
        try (InputStream in = app.getAssets().open("ophalen.js")) {
            ByteArrayOutputStream uit = new ByteArrayOutputStream();
            byte[] deel = new byte[4096];
            for (int n; (n = in.read(deel)) > 0; ) uit.write(deel, 0, n);
            return uit.toString("UTF-8");
        }
    }
}
