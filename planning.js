'use strict';

/* OV-tool – dagplanning: welke trein past bij je les?
 * Rekent met de reistijd tussen station en school, plus speling. Geen DOM en geen netwerk, zodat dit los te testen is.
 * Een trein is hier de uitkomst van analyseTrip(): { pDep, aDep, pArr, aArr, delay, sev, ... }. */

globalThis.OVPlanning = (() => {
  const MIN = 60000;
  const STANDAARD = { dagen: {}, uitzonderingen: {}, agenda: null, heen: '', huis: 15, naarLes: 15, naarStation: 15, marge: 5 };

  const pad = (n) => String(n).padStart(2, '0');
  const isoDag = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const op = (dag, hhmm) => { const [h, m] = hhmm.split(':').map(Number); const d = new Date(dag); d.setHours(h, m, 0, 0); return d; };
  const plusDagen = (d, n) => { const r = new Date(d); r.setDate(r.getDate() + n); return r; };
  const ms = (x) => new Date(x).getTime();
  const minuten = (van, tot) => Math.round((ms(tot) - ms(van)) / MIN);

  const geldig = (l) => /^\d{2}:\d{2}$/.test(l?.start) && /^\d{2}:\d{2}$/.test(l?.eind) && l.start < l.eind;
  const getal = (v, std) => (v !== '' && v !== null && Number.isFinite(Number(v)) ? Math.min(120, Math.max(0, Math.round(Number(v)))) : std);

  /** Ingelezen agenda: afspraken per datum, de periode die het bestand beslaat en de namen die niet meetellen. */
  function schoneAgenda(a) {
    const datum = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d);
    if (!a || !datum(a.van) || !datum(a.tot) || !Array.isArray(a.items)) return null;
    const items = a.items.filter((i) => datum(i?.dag) && geldig(i)).map((i) => ({ dag: i.dag, start: i.start, eind: i.eind, naam: String(i.naam || '') }));
    if (!items.length) return null;
    return {
      van: a.van, tot: a.tot, items, uit: Array.isArray(a.uit) ? a.uit.map(String) : [], bron: String(a.bron || ''),
      link: /^https:\/\//.test(a.link) ? a.link : '',
      toestel: /^\d+$/.test(a.toestel?.id) ? { id: String(a.toestel.id), naam: String(a.toestel.naam || '') } : null,
      gelezen: Number(a.gelezen) || 0, fout: !!a.fout,
    };
  }

  /** Maakt van opgeslagen of geïmporteerde gegevens een volledig, geldig rooster. */
  function schoon(r) {
    const uit = { ...STANDAARD, dagen: {}, uitzonderingen: {} };
    for (const d of [0, 1, 2, 3, 4, 5, 6]) if (geldig(r?.dagen?.[d])) uit.dagen[d] = { start: r.dagen[d].start, eind: r.dagen[d].eind };
    for (const [dag, l] of Object.entries(r?.uitzonderingen || {})) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dag)) continue;
      if (l === 'vrij') uit.uitzonderingen[dag] = 'vrij';
      else if (geldig(l)) uit.uitzonderingen[dag] = { start: l.start, eind: l.eind };
    }
    uit.agenda = schoneAgenda(r?.agenda);
    uit.heen = typeof r?.heen === 'string' ? r.heen : '';
    for (const k of ['huis', 'naarLes', 'naarStation', 'marge']) uit[k] = getal(r?.[k], STANDAARD[k]);
    return uit;
  }
  const ingevuld = (r) => !!r.agenda || Object.keys(r.dagen).length > 0 || Object.values(r.uitzonderingen).some((l) => l !== 'vrij');

  /** Beslaat de ingelezen agenda deze datum? Dan is een dag zonder afspraak een vrije dag. */
  const inAgenda = (r, dag) => { const d = isoDag(dag); return !!r.agenda && d >= r.agenda.van && d <= r.agenda.tot; };
  /** Lestijd op een datum: eerst een eigen wijziging, dan de agenda (begin eerste tot einde laatste les), dan het weekrooster. */
  function lestijd(r, dag) {
    const d = isoDag(dag);
    const eigen = r.uitzonderingen[d];
    if (eigen) return eigen === 'vrij' ? null : eigen;
    if (!inAgenda(r, dag)) return r.dagen[dag.getDay()] || null;
    const l = r.agenda.items.filter((i) => i.dag === d && !r.agenda.uit.includes(i.naam));
    return l.length ? { start: l.map((i) => i.start).sort()[0], eind: l.map((i) => i.eind).sort().at(-1) } : null;
  }
  function lesOp(r, dag) {
    const l = lestijd(r, dag);
    return l ? { start: op(dag, l.start), eind: op(dag, l.eind) } : null;
  }
  function volgendeLes(r, vanaf, dagen = 70) {
    for (let i = 0; i < dagen; i++) {
      const dag = plusDagen(vanaf, i);
      const les = lesOp(r, dag);
      if (les) return { dag, les };
    }
    return null;
  }
  /** Dagen waarvan de lestijd verschilt tussen twee versies van het rooster. Dagen buiten de oude agenda zijn nieuw, geen wijziging. */
  function wijzigingen(oud, nieuw, vanaf, dagen = 14) {
    const uit = [];
    for (let i = 0; i < dagen; i++) {
      const dag = plusDagen(vanaf, i);
      if (!inAgenda(oud, dag)) continue;
      const [was, wordt] = [lestijd(oud, dag), lestijd(nieuw, dag)];
      if (was?.start === wordt?.start && was?.eind === wordt?.eind) continue;
      const laatste = [was?.eind, wordt?.eind].filter(Boolean).sort().at(-1);
      if (op(dag, laatste) > vanaf) uit.push({ dag, was, wordt });
    }
    return uit;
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

  const DRUK = { LOW: 1, MEDIUM: 2, HIGH: 3 };
  /** Drukteverwachting van NS voor een reis: 1 rustig, 2 gemiddeld, 3 druk, 0 onbekend. Het drukste deel van de reis telt. */
  function drukte(trip) {
    const delen = (trip.legs || []).map((l) => DRUK[l.crowdForecast] || 0);
    return Math.max(0, ...delen) || DRUK[trip.crowdForecast] || 0;
  }
  /** Een rustiger trein die ook past, als het in de gekozen trein druk wordt: heen eerder, terug later, hooguit drie kwartier verschil. */
  function rustiger(k, les, r, nu) {
    if (k?.keus?.druk !== 3 || k.weg) return null;
    const verschil = (t) => (ms(k.keus.pDep) - ms(t.pDep)) * (k.opStation ? -1 : 1);
    const past = (t) => t.sev === 'ok' && t.druk > 0 && t.druk < 3 && ms(t.aDep) >= +nu && verschil(t) > 0 && verschil(t) <= 45 * MIN;
    return (k.treinen || []).filter((t) => past(t) && (k.opStation || binnenkomst(t, les, r).over >= r.marge)).sort((a, b) => verschil(a) - verschil(b))[0] || null;
  }

  return { drukte, rustiger, STANDAARD, schoon, ingevuld, inAgenda, lestijd, lesOp, volgendeLes, wijzigingen, maandagVan, plusDagen, isoDag, uiterlijkeAankomst, vroegsteVertrek, kiesHeen, kiesTerug, binnenkomst, letOp, minuten };
})();
