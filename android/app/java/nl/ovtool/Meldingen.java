package nl.ovtool;

import android.Manifest;
import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.PowerManager;

/** Toont meldingen en zet de wekker voor de volgende controle op de achtergrond. */
final class Meldingen {
    static final String CONTROLE = "io.github.svgbml.ovtool.app.CONTROLE";
    private static final long MIN = 60000L;

    private Meldingen() {}

    static SharedPreferences stand(Context c) { return c.getSharedPreferences("meldingen", Context.MODE_PRIVATE); }
    /** Zijn er controles op de achtergrond nodig? De webapp bepaalt dat. */
    static boolean aan(Context c) { return stand(c).getBoolean("aan", false); }

    /** Mag de app meldingen tonen? */
    static boolean mag(Context c) {
        if (Build.VERSION.SDK_INT >= 33 && c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return false;
        return beheer(c).areNotificationsEnabled();
    }
    /** Mag de app ook op de achtergrond het netwerk op als de telefoon stilligt? */
    static boolean accuVrij(Context c) {
        PowerManager p = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
        return p != null && p.isIgnoringBatteryOptimizations(c.getPackageName());
    }
    private static NotificationManager beheer(Context c) { return (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE); }

    /** soort: heen of terug (vertrektijd), let-heen of let-terug (vertraging en uitval), rooster, reizen of test. Een nieuwe melding vervangt de vorige van die soort. */
    static void toon(Context c, String soort, String titel, String tekst) {
        if (!mag(c)) return;
        String kanaal = soort.startsWith("let-") ? "vertraging" : soort.equals("rooster") || soort.equals("reizen") ? "rooster" : "vertrek";
        kanalen(c);
        Intent open = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        Notification.Builder b = new Notification.Builder(c, kanaal)
                .setSmallIcon(c.getResources().getIdentifier("melding", "drawable", c.getPackageName()))
                .setColor(0xFF1D3A8A)
                .setContentTitle(titel).setContentText(tekst)
                .setStyle(new Notification.BigTextStyle().bigText(tekst))
                .setContentIntent(PendingIntent.getActivity(c, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE))
                .setAutoCancel(true);
        if (!kanaal.equals("rooster")) b.setTimeoutAfter(180 * MIN);
        beheer(c).notify(soort, 1, b.build());
    }
    private static void kanalen(Context c) {
        NotificationManager n = beheer(c);
        n.createNotificationChannel(new NotificationChannel("vertrek", "Vertrektijd", NotificationManager.IMPORTANCE_HIGH));
        n.createNotificationChannel(new NotificationChannel("vertraging", "Vertraging en uitval", NotificationManager.IMPORTANCE_HIGH));
        n.createNotificationChannel(new NotificationChannel("rooster", "Rooster en reisgeschiedenis", NotificationManager.IMPORTANCE_DEFAULT));
    }

    static void zetAan(Context c, boolean aan) {
        stand(c).edit().putBoolean("aan", aan).apply();
        if (aan) wek(c, System.currentTimeMillis() + 2000);
        else { wekkers(c).cancel(wekker(c)); stand(c).edit().remove("volgende").apply(); }
    }

    /** Zet de wekker voor de volgende controle; er staat er altijd hooguit één. */
    static void wek(Context c, long wanneer) {
        if (!aan(c)) return;
        long nu = System.currentTimeMillis();
        long t = begrens(wanneer, nu);
        stand(c).edit().putLong("volgende", t).apply();
        AlarmManager a = wekkers(c);
        if (Build.VERSION.SDK_INT >= 31 && !a.canScheduleExactAlarms()) a.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, t, wekker(c));
        else a.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, t, wekker(c));
    }
    /** Nooit in het verleden en nooit langer dan een dag vooruit, zodat een fout de controles niet stopt. */
    static long begrens(long wanneer, long nu) { return Math.max(nu + 1000, Math.min(wanneer, nu + 24 * 60 * MIN)); }

    private static AlarmManager wekkers(Context c) { return (AlarmManager) c.getSystemService(Context.ALARM_SERVICE); }
    private static PendingIntent wekker(Context c) {
        return PendingIntent.getBroadcast(c, 0, new Intent(c, Wekker.class).setAction(CONTROLE), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
