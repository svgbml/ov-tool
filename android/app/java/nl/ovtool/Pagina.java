package nl.ovtool;

import android.content.Context;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.net.Uri;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

/** Levert de meegeleverde webapp uit en geeft verzoeken aan NS, treinarchief en agendalink door. */
final class Pagina {
    // Door Google gereserveerd voor bestanden in apps: bestaat niet op internet.
    static final String HOST = "appassets.androidplatform.net";

    private Pagina() {}

    static WebResourceResponse antwoord(Context c, WebResourceRequest r) {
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
            return new WebResourceResponse(soort, tekst ? "utf-8" : null, c.getAssets().open(bestand));
        } catch (IOException e) { return fout(404); }
    }

    static boolean opmaak(WebResourceRequest r) {
        String pad = r.getUrl().getPath();
        return HOST.equals(r.getUrl().getHost()) && pad != null && pad.matches(".*\\.(css|woff2|svg|png)");
    }
    static WebResourceResponse leeg() { return new WebResourceResponse("text/css", "utf-8", new ByteArrayInputStream(new byte[0])); }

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
}
