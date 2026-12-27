'use strict';

/* OV-tool – dagplanning: welke trein past bij je les?
 * Rekent met de reistijd tussen station en school, plus speling. Geen DOM en geen netwerk, zodat dit los te testen is.
 * Een trein is hier de uitkomst van analyseTrip(): { pDep, aDep, pArr, aArr, delay, sev, ... }. */

globalThis.OVPlanning = (() => {
  const MIN = 60000;
  const STANDAARD = { dagen: {}, uitzonderingen: {}, heen: '', naarLes: 15, naarStation: 15, marge: 5 };

  const pad = (n) => String(n).padStart(2, '0');
  const isoDag = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const op = (dag, hhmm) => { const [h, m] = hhmm.split(':').map(Number); const d = new Date(dag); d.setHours(h, m, 0, 0); return d; };
  const plusDagen = (d, n) => { const r = new Date(d); r.setDate(r.getDate() + n); return r; };
  const ms = (x) => new Date(x).getTime();
  const minuten = (van, tot) => Math.round((ms(tot) - ms(van)) / MIN);

  const geldig = (l) => /^\d{2}:\d{2}$/.test(l?.start) && /^\d{2}:\d{2}$/.test(l?.eind) && l.start < l.eind;
  const getal = (v, std) => (v !== '' && v !== null && Number.isFinite(Number(v)) ? Math.min(120, Math.max(0, Math.round(Number(v)))) : std);

  /** Maakt van opgeslagen of geïmporteerde gegevens een volledig, geldig rooster. */
  function schoon(r) {
    const uit = { ...STANDAARD, dagen: {}, uitzonderingen: {} };
    for (const d of [0, 1, 2, 3, 4, 5, 6]) if (geldig(r?.dagen?.[d])) uit.dagen[d] = { start: r.dagen[d].start, eind: r.dagen[d].eind };
    for (const [dag, l] of Object.entries(r?.uitzonderingen || {})) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dag)) continue;
      if (l === 'vrij') uit.uitzonderingen[dag] = 'vrij';
      else if (geldig(l)) uit.uitzonderingen[dag] = { start: l.start, eind: l.eind };
    }
    uit.heen = typeof r?.heen === 'string' ? r.heen : '';
    for (const k of ['naarLes', 'naarStation', 'marge']) uit[k] = getal(r?.[k], STANDAARD[k]);
    return uit;
  }
  const ingevuld = (r) => Object.keys(r.dagen).length > 0 || Object.values(r.uitzonderingen).some((l) => l !== 'vrij');

  /** Les op een datum: een uitzondering voor die datum gaat voor het weekrooster. */
  function lesOp(r, dag) {
    const l = r.uitzonderingen[isoDag(dag)] ?? r.dagen[dag.getDay()];
    return l && l !== 'vrij' ? { start: op(dag, l.start), eind: op(dag, l.eind) } : null;
  }
  function volgendeLes(r, vanaf, dagen = 14) {
    for (let i = 0; i < dagen; i++) {
      const dag = plusDagen(vanaf, i);
      const les = lesOp(r, dag);
      if (les) return { dag, les };
    }
    return null;
  }
  const maandagVan = (d) => { const r = plusDagen(d, -((d.getDay() + 6) % 7)); r.setHours(0, 0, 0, 0); return r; };

  const rijdt = (t) => t.sev !== 'uitval';
  const opVertrek = (a, b) => ms(a.aDep) - ms(b.aDep) || ms(b.aArr) - ms(a.aArr);
  const opAankomst = (a, b) => ms(a.aArr) - ms(b.aArr) || ms(b.aDep) - ms(a.aDep);
  // Treinen met een storing (vervangend vervoer, gedeeltelijke uitval) alleen als er niets beters is.
  const liefst = (lijst) => { const goed = lijst.filter((t) => t.sev !== 'storing'); return goed.length ? goed : lijst; };

  /** Uiterste aankomst op het station om met speling op tijd in de les te zijn. */
  const uiterlijkeAankomst = (les, r) => new Date(ms(les.start) - (r.naarLes + r.marge) * MIN);
  /** Vroegste moment waarop je na de les op het station bent. */
  const vroegsteVertrek = (les, r) => new Date(ms(les.eind) + r.naarStation * MIN);

  /** Heenreis: de laatste trein waarmee je met reistijd en speling op tijd bent; anders de trein die het eerst aankomt. */
  function kiesHeen(treinen, les, r, nu) {
    const uiterlijk = uiterlijkeAankomst(les, r);
    const gepland = treinen.filter((t) => ms(t.pArr) <= +uiterlijk).sort((a, b) => ms(a.pDep) - ms(b.pDep)).at(-1) || null;
    const kan = treinen.filter((t) => rijdt(t) && ms(t.aDep) >= +nu);
    const optijd = liefst(kan.filter((t) => ms(t.aArr) <= +uiterlijk)).sort(opVertrek);
    const keus = optijd.at(-1) || [...kan].sort(opAankomst)[0] || null;
    return { keus, gepland, ...(keus && binnenkomst(keus, les, r)) };
  }
  function binnenkomst(trein, les, r) {
    const binnen = new Date(ms(trein.aArr) + r.naarLes * MIN);
    return { binnen, over: minuten(binnen, les.start) }; // over < 0: te laat in de les
  }

  /** Terugreis: na de les en de weg naar het station, de trein die het eerst aankomt. */
  function kiesTerug(treinen, les, r, nu) {
    const vanaf = vroegsteVertrek(les, r);
    const gepland = treinen.filter((t) => ms(t.pDep) >= +vanaf).sort((a, b) => ms(a.pArr) - ms(b.pArr) || ms(b.pDep) - ms(a.pDep))[0] || null;
    const kan = treinen.filter((t) => rijdt(t) && ms(t.aDep) >= Math.max(+vanaf, +nu));
    return { keus: liefst(kan).sort(opAankomst)[0] || null, gepland, opStation: vanaf };
  }

  /** Is er iets mis met deze reis? Dan is de keuze anders dan gepland, vertraagd, of ben je te laat. */
  const letOp = (k) => !!k && (!k.keus || k.keus.sev !== 'ok' || (!!k.gepland && k.gepland.key !== k.keus.key) || k.over < 0);

  return { STANDAARD, schoon, ingevuld, lesOp, volgendeLes, maandagVan, plusDagen, isoDag, uiterlijkeAankomst, vroegsteVertrek, kiesHeen, kiesTerug, binnenkomst, letOp, minuten };
})();
