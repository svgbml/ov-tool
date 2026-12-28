package nl.ovtool;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Gaat af op het tijdstip van een controle. Na een herstart, een update of een andere klok wordt de wekker opnieuw gezet. */
public class Wekker extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        boolean onderhoud = Meldingen.ONDERHOUD.equals(i.getAction());
        if (!onderhoud && !Meldingen.CONTROLE.equals(i.getAction())) Widget.teken(c, false);
        if (!Meldingen.aan(c)) return;
        if (onderhoud || Meldingen.CONTROLE.equals(i.getAction())) Controle.begin(c.getApplicationContext(), goAsync(), onderhoud, false);
        else Meldingen.wek(c, System.currentTimeMillis() + 60000);
    }
}
