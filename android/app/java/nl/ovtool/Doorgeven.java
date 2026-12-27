package nl.ovtool;

import java.io.UnsupportedEncodingException;
import java.net.URLDecoder;

/** Bepaalt welk adres op internet bij een verzoek van de webapp hoort. Al het andere komt uit de app zelf. */
final class Doorgeven {
    static final String NS = "https://gateway.apiportal.ns.nl";
    static final String ARCHIEF = "https://opendata.rijdendetreinen.nl/public/services/services-";

    private Doorgeven() {}

    static String doel(String pad, String vraag) {
        String q = vraag == null || vraag.isEmpty() ? "" : "?" + vraag;
        if (pad.startsWith("/ns/") && !pad.contains("..")) return NS + pad.substring(3) + q;
        if (pad.matches("/api/archief/20\\d{2}-(0[1-9]|1[0-2])")) return ARCHIEF + pad.substring(13) + ".csv.gz";
        if (pad.equals("/update")) return Uitgave.MAP + "versie.json";
        if (pad.equals("/agenda") && vraag != null) {
            // De agendalink die de gebruiker zelf heeft ingevuld; alleen versleuteld.
            try { String u = URLDecoder.decode(vraag, "UTF-8"); return u.startsWith("https://") ? u : null; }
            catch (UnsupportedEncodingException | IllegalArgumentException e) { return null; }
        }
        return null;
    }

    /** Pad van een bestand in de app, of null als dat niet mag. */
    static String bestand(String pad) {
        if (pad.contains("..")) return null;
        return "web" + (pad.equals("/") ? "/index.html" : pad);
    }

    static String soort(String naam) {
        String e = naam.substring(naam.lastIndexOf('.') + 1);
        switch (e) {
            case "html": return "text/html";
            case "js": return "text/javascript";
            case "css": return "text/css";
            case "svg": return "image/svg+xml";
            case "png": return "image/png";
            case "woff2": return "font/woff2";
            case "webmanifest": return "application/manifest+json";
            default: return "application/octet-stream";
        }
    }
}
