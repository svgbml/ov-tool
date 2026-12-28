'use strict';

/* OV-tool – wat de widget op het startscherm laat zien. Geen DOM en geen netwerk, zodat dit los te testen is.
 * De uitkomst is een reeks beelden met een begintijd: Android wisselt daartussen zonder iets op te halen. */

globalThis.OVWidget = (() => {
  const P = globalThis.OVPlanning;
  const ms = (x) => new Date(x).getTime();
  const pad = (n) => String(n).padStart(2, '0');
  const tijd = (x) => { const d = new Date(x); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const hoofd = (t) => t.slice(0, 1).toUpperCase() + t.slice(1);
  const samen = (...delen) => hoofd(delen.filter(Boolean).join(', '));
  const DRUK = ['', 'rustig', 'gemiddeld druk', 'druk'];

  /** Melding zonder trein, bijvoorbeeld als er nog iets ingevuld moet worden. */
  const los = (nu, kop, regel) => [{ vanaf: +nu, soort: 'leeg', kop, tijd: '', erbij: '', regel, extra: '', let: false }];

  function trein(vanaf, soort, kop, t, regel, telaat) {
    const extra = telaat ? `${telaat} min te laat in de les` : t.sev === 'storing' ? 'Storing op je traject' : '';
    return {
      vanaf, soort, kop, tijd: tijd(t.pDep), erbij: t.delay > 0 ? `+${t.delay}` : '',
      regel: samen(t.aTrack && `spoor ${t.aTrack}`, regel),
      extra: samen(extra, t.druk && `${DRUK[t.druk]} verwacht`), let: !!extra,
    };
  }

  /** dagen: [{ dag, les, heen, terug, om }] op volgorde, met de treinen voor zover bekend en wanneer die zijn opgehaald; naar: { heen, terug } met de stationsnamen. */
  function beelden({ nu, dagen, r, naar }) {
    const uit = [];
    let vanaf = +nu;
    for (const { dag, les, heen, terug, om } of dagen) {
      const erbij = (beeld, tot) => { if (tot > vanaf) { uit.push({ ...beeld, om: om || 0 }); vanaf = tot; } };
      const wanneer = P.isoDag(dag) === P.isoDag(nu) ? '' : dag.toLocaleDateString('nl-NL', { weekday: 'long' });
      const kop = (naam) => hoofd(`${wanneer} naar ${naam}`.trim());
      const leeg = (t, regel) => ({ ...los(vanaf, hoofd(wanneer || 'vandaag'), regel)[0], tijd: t });
      if (heen) {
        const { over } = P.binnenkomst(heen, les, r);
        erbij(trein(vanaf, 'heen', kop(naar.heen), heen, r.huis ? `van huis ${tijd(ms(heen.pDep) - r.huis * 60000)}` : `les om ${tijd(les.start)}`, over < 0 ? -over : 0), ms(heen.aDep));
      } else erbij(leeg(tijd(les.start), 'Begin van je les, trein nog niet bekend'), +les.start);
      if (terug) erbij(trein(vanaf, 'terug', kop(naar.terug), terug, `les tot ${tijd(les.eind)}`), ms(terug.aDep));
      else erbij(leeg(tijd(les.eind), 'Einde van je les, trein nog niet bekend'), +les.eind);
    }
    return [...uit, ...los(vanaf, dagen.length ? 'Je volgende trein' : 'Geen les gepland', dagen.length ? 'Tik op het pijltje om bij te werken' : 'Er staat geen les in je rooster')];
  }

  return { beelden, los };
})();
