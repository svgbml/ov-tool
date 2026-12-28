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
    static final String ONDERHOUD = "io.github.svgbml.ovtool.app.ONDERHOUD";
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
        else { wek(c, 0); wekkers(c).cancel(wekker(c, ONDERHOUD)); }
    }

    /** Wekt de telefoon op dit tijdstip voor een controle, of niet meer bij 0. Er staat altijd hooguit één zo'n wekker. */
    static void wek(Context c, long wanneer) {
        AlarmManager a = wekkers(c);
        if (wanneer <= 0) { a.cancel(wekker(c, CONTROLE)); stand(c).edit().remove("volgende").apply(); return; }
        if (!aan(c)) return;
        long t = Math.max(System.currentTimeMillis() + 1000, wanneer);
        stand(c).edit().putLong("volgende", t).apply();
        if (Build.VERSION.SDK_INT >= 31 && !a.canScheduleExactAlarms()) a.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, t, wekker(c, CONTROLE));
        else a.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, t, wekker(c, CONTROLE));
    }
    /** Onderhoud vanaf dit tijdstip, hooguit een dag vooruit. Dit wekt de telefoon niet: Android wacht tot die toch al wakker is. */
    static void onderhoud(Context c, long vanaf) {
        if (!aan(c)) return;
        long nu = System.currentTimeMillis();
        // Met een venster, want anders mag Android dit uren uitstellen, ook als de telefoon in gebruik is.
        wekkers(c).setWindow(AlarmManager.RTC, Math.max(nu + 1000, Math.min(vanaf, nu + 24 * 60 * MIN)), 10 * MIN, wekker(c, ONDERHOUD));
    }
    /** Wachttijd na een mislukte controle: tien minuten, en telkens dubbel zo lang tot ruim vijf uur. */
    static long opnieuw(int mislukt) { return (10 * MIN) << Math.min(Math.max(mislukt, 0), 5); }
    /** Staat de batterijbesparing van de telefoon aan? */
    static boolean zuinig(Context c) {
        PowerManager p = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
        return p != null && p.isPowerSaveMode();
    }

    private static AlarmManager wekkers(Context c) { return (AlarmManager) c.getSystemService(Context.ALARM_SERVICE); }
    private static PendingIntent wekker(Context c, String soort) {
        return PendingIntent.getBroadcast(c, 0, new Intent(c, Wekker.class).setAction(soort), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
