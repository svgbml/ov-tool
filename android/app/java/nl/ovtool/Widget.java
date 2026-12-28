package nl.ovtool;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.widget.RemoteViews;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Widget met de volgende trein. De webapp (widget.js) levert een reeks beelden met een begintijd; hier wordt het beeld van nu getekend.
 * Wisselen gebeurt met een wekker die de telefoon niet wekt: is het scherm uit, dan is er ook niets te zien.
 */
public class Widget extends AppWidgetProvider {
    static final String WISSEL = "io.github.svgbml.ovtool.app.WISSEL";
    static final String VERS = "io.github.svgbml.ovtool.app.VERS";
    private static final long DAG = 24 * 3600000L;

    @Override
    public void onReceive(Context c, Intent i) {
        if (WISSEL.equals(i.getAction())) teken(c, false);
        else if (VERS.equals(i.getAction())) Controle.begin(c.getApplicationContext(), goAsync(), true, true);
        else super.onReceive(c, i);
    }
    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) { teken(c, false); }
    @Override
    public void onAppWidgetOptionsChanged(Context c, AppWidgetManager m, int id, Bundle b) { teken(c, false); }
    /** Eerste widget geplaatst: haal meteen de treinen op. */
    @Override
    public void onEnabled(Context c) { Meldingen.zetAan(c, true); }
    @Override
    public void onDisabled(Context c) { wekkers(c).cancel(intent(c, WISSEL)); }

    private static AppWidgetManager beheer(Context c) { return AppWidgetManager.getInstance(c); }
    private static AlarmManager wekkers(Context c) { return (AlarmManager) c.getSystemService(Context.ALARM_SERVICE); }
    private static int[] ids(Context c) {
        AppWidgetManager m = beheer(c);
        return m == null ? new int[0] : m.getAppWidgetIds(new ComponentName(c, Widget.class));
    }
    /** Staat er een widget op het startscherm? */
    static boolean staat(Context c) { return ids(c).length > 0; }
    static boolean kan(Context c) { AppWidgetManager m = beheer(c); return m != null && m.isRequestPinAppWidgetSupported(); }
    /** Laat Android vragen of de widget op het startscherm mag. */
    static void vraag(Context c) { if (kan(c)) beheer(c).requestPinAppWidget(new ComponentName(c, Widget.class), null, null); }

    static void bewaar(Context c, String json) { Meldingen.stand(c).edit().putString("widget", json).apply(); }

    /** Plaats van het laatste beeld dat al begonnen is, of -1. */
    static int nu(JSONArray beelden, long tijd) {
        int uit = -1;
        for (int i = 0; i < beelden.length(); i++) if (beelden.optJSONObject(i).optLong("vanaf") <= tijd) uit = i;
        return uit;
    }

    static void teken(Context c, boolean bezig) {
        int[] ids = ids(c);
        if (ids.length == 0) return;
        long nu = System.currentTimeMillis();
        JSONObject alles;
        try { alles = new JSONObject(Meldingen.stand(c).getString("widget", "{}")); } catch (JSONException e) { alles = new JSONObject(); }
        JSONArray beelden = alles.optJSONArray("beelden");
        int plek = beelden == null ? -1 : nu(beelden, nu);
        JSONObject b = plek < 0 ? new JSONObject() : beelden.optJSONObject(plek);
        for (int id : ids) {
            int hoog = beheer(c).getAppWidgetOptions(id).getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 110);
            beheer(c).updateAppWidget(id, beeld(c, b, stand(b.optLong("om"), nu, bezig, alles.optBoolean("mislukt")), hoog));
        }
        if (beelden != null && plek + 1 < beelden.length()) wissel(c, beelden.optJSONObject(plek + 1).optLong("vanaf"));
    }

    static String stand(long om, long nu, boolean bezig, boolean mislukt) {
        if (bezig) return "Bijwerken";
        String t = om <= 0 ? "" : new SimpleDateFormat(nu - om < DAG / 2 ? "HH:mm" : "d MMM HH:mm", new Locale("nl")).format(new Date(om));
        if (mislukt) return t.isEmpty() ? "Bijwerken mislukt" : "Mislukt, stand van " + t;
        return t.isEmpty() ? "" : "Stand van " + t;
    }

    private static RemoteViews beeld(Context c, JSONObject b, String stand, int hoog) {
        RemoteViews v = new RemoteViews(c.getPackageName(), id(c, "layout", "widget"));
        String soort = b.optString("soort", "leeg");
        zichtbaar(c, v, "w_heen", soort.equals("heen"));
        zichtbaar(c, v, "w_terug", soort.equals("terug"));
        tekst(c, v, "w_tijd", b.optString("tijd"));
        tekst(c, v, "w_erbij", b.optString("erbij"));
        boolean let = b.optBoolean("let");
        boolean ruim = hoog >= 100; // lager passen er alleen een tijd en een regel in
        tekst(c, v, "w_kop", ruim || b.optString("tijd").isEmpty() ? b.optString("kop", "Je volgende trein") : "");
        tekst(c, v, "w_regel", !ruim && let ? "" : b.optString("regel", "Treinen opzoeken"));
        tekst(c, v, "w_extra", ruim && !let ? b.optString("extra") : "");
        tekst(c, v, "w_let", let ? b.optString("extra") : "");
        tekst(c, v, "w_stand", hoog >= 120 ? stand : "");
        v.setOnClickPendingIntent(id(c, "id", "widget"), PendingIntent.getActivity(c, 0,
                new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        v.setOnClickPendingIntent(id(c, "id", "w_vers"), intent(c, VERS));
        return v;
    }
    private static int id(Context c, String soort, String naam) { return c.getResources().getIdentifier(naam, soort, c.getPackageName()); }
    private static void zichtbaar(Context c, RemoteViews v, String naam, boolean ja) { v.setViewVisibility(id(c, "id", naam), ja ? View.VISIBLE : View.GONE); }
    private static void tekst(Context c, RemoteViews v, String naam, String t) {
        v.setTextViewText(id(c, "id", naam), t);
        zichtbaar(c, v, naam, !t.isEmpty());
    }

    private static void wissel(Context c, long t) {
        AlarmManager a = wekkers(c);
        if (Build.VERSION.SDK_INT >= 31 && !a.canScheduleExactAlarms()) a.setWindow(AlarmManager.RTC, t, 600000L, intent(c, WISSEL));
        else a.setExact(AlarmManager.RTC, t, intent(c, WISSEL));
    }
    private static PendingIntent intent(Context c, String actie) {
        return PendingIntent.getBroadcast(c, 0, new Intent(c, Widget.class).setAction(actie), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
