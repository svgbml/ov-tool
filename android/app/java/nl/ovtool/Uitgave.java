package nl.ovtool;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/** De nieuwste uitgave staat in de map android/uitgave op de hoofdtak van de openbare repository. */
final class Uitgave {
    static final String MAP = "https://raw.githubusercontent.com/svgbml/ov-tool/main/android/uitgave/";
    private static final int GRENS = 50 * 1024 * 1024;

    private Uitgave() {}

    /** Haalt een bestand op en geeft het alleen terug als de controlesom klopt. */
    static byte[] haal(String adres, String sha256) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(adres).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        c.setUseCaches(false);
        try {
            if (c.getResponseCode() != 200) throw new IOException("fout " + c.getResponseCode());
            ByteArrayOutputStream uit = new ByteArrayOutputStream();
            try (InputStream in = c.getInputStream()) {
                byte[] deel = new byte[16384];
                for (int n; (n = in.read(deel)) > 0; ) {
                    uit.write(deel, 0, n);
                    if (uit.size() > GRENS) throw new IOException("te groot");
                }
            }
            byte[] alles = uit.toByteArray();
            if (!som(alles).equalsIgnoreCase(sha256)) throw new IOException("controlesom klopt niet");
            return alles;
        } finally { c.disconnect(); }
    }

    static String som(byte[] b) {
        try {
            StringBuilder s = new StringBuilder();
            for (byte x : MessageDigest.getInstance("SHA-256").digest(b)) s.append(String.format("%02x", x));
            return s.toString();
        } catch (NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }
}
