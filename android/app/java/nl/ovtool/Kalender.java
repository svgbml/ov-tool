package nl.ovtool;

import android.Manifest;
import android.content.ContentUris;
import android.content.Context;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.provider.CalendarContract;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Leest de agenda's die op de telefoon staan, zoals die van Google Agenda. Alleen lezen, en niets verlaat het apparaat. */
final class Kalender {
    private static final long DAG = 86400000L;

    private Kalender() {}

    static boolean mag(Context c) { return c.checkSelfPermission(Manifest.permission.READ_CALENDAR) == PackageManager.PERMISSION_GRANTED; }

    /** [{ id, naam, account }] of leeg als het niet mag of niet lukt. */
    static String lijst(Context c) {
        if (!mag(c)) return "";
        String[] velden = {CalendarContract.Calendars._ID, CalendarContract.Calendars.CALENDAR_DISPLAY_NAME, CalendarContract.Calendars.ACCOUNT_NAME};
        try (Cursor r = c.getContentResolver().query(CalendarContract.Calendars.CONTENT_URI, velden, null, null, CalendarContract.Calendars.CALENDAR_DISPLAY_NAME)) {
            if (r == null) return "";
            JSONArray uit = new JSONArray();
            while (r.moveToNext()) uit.put(new JSONObject().put("id", String.valueOf(r.getLong(0))).put("naam", tekst(r, 1)).put("account", tekst(r, 2)));
            return uit.toString();
        } catch (JSONException | RuntimeException e) { return ""; }
    }

    /** [{ start, eind, naam }] met tijden in milliseconden, van een week terug tot driehonderd dagen vooruit. Android werkt herhalingen zelf uit. */
    static String items(Context c, String id) {
        if (!mag(c) || !id.matches("\\d{1,18}")) return "";
        long nu = System.currentTimeMillis();
        Uri.Builder u = CalendarContract.Instances.CONTENT_URI.buildUpon();
        ContentUris.appendId(u, nu - 7 * DAG);
        ContentUris.appendId(u, nu + 300 * DAG);
        String[] velden = {CalendarContract.Instances.BEGIN, CalendarContract.Instances.END, CalendarContract.Instances.TITLE,
                CalendarContract.Instances.STATUS, CalendarContract.Instances.SELF_ATTENDEE_STATUS};
        String keus = CalendarContract.Instances.CALENDAR_ID + "=? AND " + CalendarContract.Instances.ALL_DAY + "=0";
        try (Cursor r = c.getContentResolver().query(u.build(), velden, keus, new String[] {id}, null)) {
            if (r == null) return "";
            JSONArray uit = new JSONArray();
            while (r.moveToNext()) {
                boolean weg = !r.isNull(3) && r.getInt(3) == CalendarContract.Events.STATUS_CANCELED
                        || r.getInt(4) == CalendarContract.Attendees.ATTENDEE_STATUS_DECLINED;
                if (!weg) uit.put(new JSONObject().put("start", r.getLong(0)).put("eind", r.getLong(1)).put("naam", tekst(r, 2)));
            }
            return uit.toString();
        } catch (JSONException | RuntimeException e) { return ""; }
    }

    private static String tekst(Cursor r, int i) { String s = r.getString(i); return s == null ? "" : s; }
}
