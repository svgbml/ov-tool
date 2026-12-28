package nl.ovtool;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/**
 * Eén controle terwijl de app dicht is. Laadt de webapp onzichtbaar, met dezelfde opslag en dezelfde berekening als op het scherm.
 * De pagina (vandaag.js) stuurt meldingen en zegt wanneer de volgende controle moet zijn.
 */
final class Controle {
    private static final long MAX = 45000; // Android geeft een ontvanger op de achtergrond een minuut
    private static boolean bezig;

    private final Context c;
    private final BroadcastReceiver.PendingResult klaar;
    private final boolean onderhoud;
    private final boolean vers;
    private final Handler hoofd = new Handler(Looper.getMainLooper());
    private PowerManager.WakeLock wakker;
    private WebView web;
    private boolean af;
    private Reizen reizen;

    private Controle(Context c, BroadcastReceiver.PendingResult klaar, boolean onderhoud, boolean vers) { this.c = c; this.klaar = klaar; this.onderhoud = onderhoud; this.vers = vers; }

    /** Op de hoofdthread aanroepen. onderhoud: rooster en reizen bijwerken, zonder dat de telefoon ervoor gewekt is; vers: op bijwerken getikt in de widget. */
    static void begin(Context c, BroadcastReceiver.PendingResult klaar, boolean onderhoud, boolean vers) {
        if (bezig) { klaar.finish(); return; }
        bezig = true;
        // Eerst alvast een nieuwe poging, voor het geval Android dit proces halverwege stopt. Mislukt het vaker, dan steeds later.
        int mislukt = Meldingen.stand(c).getInt("mislukt", 0);
        Meldingen.stand(c).edit().putInt("mislukt", mislukt + 1).apply();
        long opnieuw = System.currentTimeMillis() + Meldingen.opnieuw(mislukt);
        if (onderhoud) Meldingen.onderhoud(c, opnieuw); else Meldingen.wek(c, opnieuw);
        if (vers) Widget.teken(c, true);
        new Controle(c, klaar, onderhoud, vers).start();
    }

    private void start() {
        PowerManager p = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
        wakker = p.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ovtool:controle");
        wakker.acquire(MAX + 5000);
        hoofd.postDelayed(new Runnable() { @Override public void run() { stop(); } }, MAX);
        try {
            web = new WebView(c);
            WebSettings s = web.getSettings();
            s.setJavaScriptEnabled(true);
            s.setDomStorageEnabled(true);
            s.setAllowFileAccess(false);
            s.setAllowContentAccess(false);
            web.addJavascriptInterface(new Brug(), "OVAndroid");
            web.setWebViewClient(new WebViewClient() {
                @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return true; }
                @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                    // Er is geen scherm, dus opmaak, lettertypen en plaatjes hoeven niet verwerkt te worden.
                    return Pagina.opmaak(r) ? Pagina.leeg() : Pagina.antwoord(c, r);
                }
                @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { stop(); return true; }
            });
            web.loadUrl("https://" + Pagina.HOST + "/?achtergrond");
        } catch (RuntimeException e) { stop(); } // bijvoorbeeld terwijl Android WebView bijwerkt
    }

    private void stop() {
        if (af) return;
        af = true;
        bezig = false;
        hoofd.removeCallbacksAndMessages(null);
        if (reizen != null) reizen.opruimen();
        if (web != null) web.destroy();
        Widget.teken(c, false);
        if (wakker.isHeld()) wakker.release();
        klaar.finish();
    }

    /** Wat de onzichtbare pagina kan vragen. */
    private final class Brug {
        /** De controle is gelukt. stipt: dan de telefoon wekken, of 0; soepel: onderhoud vanaf dan. Zonder deze aanroep volgt een nieuwe poging. */
        @JavascriptInterface
        public void volgende(final String stipt, final String soepel) {
            hoofd.post(new Runnable() { @Override public void run() {
                if (af) return;
                try {
                    Meldingen.wek(c, Long.parseLong(stipt));
                    Meldingen.onderhoud(c, Long.parseLong(soepel));
                } catch (NumberFormatException e) { return; }
                Meldingen.stand(c).edit().putInt("mislukt", 0).putLong("laatste", System.currentTimeMillis()).apply();
            } });
        }
        @JavascriptInterface
        public void klaar() { hoofd.post(new Runnable() { @Override public void run() { stop(); } }); }

        /** Haalt de reisgeschiedenis op zonder scherm; het antwoord komt binnen bij ovReizen(). Is inloggen nodig, dan stopt het. */
        @JavascriptInterface
        public void haalReizen(boolean metInloggen) {
            hoofd.post(new Runnable() { @Override public void run() {
                if (af || reizen != null) return;
                reizen = new Reizen(c, null, new Reizen.Melder() {
                    @Override public void meld(String stand) { if (!af) web.evaluateJavascript("ovReizen(" + stand + ")", null); }
                });
                reizen.begin(false);
            } });
        }
        @JavascriptInterface
        public void meld(String soort, String titel, String tekst) { Meldingen.toon(c, soort, titel, tekst); }
        @JavascriptInterface
        public String agendaItems(String id) { return Kalender.items(c, id); }
        @JavascriptInterface
        public boolean onderhoud() { return onderhoud; }
        @JavascriptInterface
        public boolean vers() { return vers; }
        @JavascriptInterface
        public boolean widgets() { return Widget.staat(c); }
        @JavascriptInterface
        public void widget(String json) { Widget.bewaar(c, json); }
        @JavascriptInterface
        public boolean zuinig() { return Meldingen.zuinig(c); }
        @JavascriptInterface
        public boolean opVoorgrond() { return MainActivity.zichtbaar; }
        @JavascriptInterface
        public String versie() { return "0|"; }
        @JavascriptInterface
        public void kleuren(String boven, String onder, boolean donker) { /* geen scherm */ }
    }
}
