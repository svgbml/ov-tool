'use strict';

/* OV-tool – leest lestijden uit een agendabestand (iCalendar, .ics). Geen DOM en geen netwerk, zodat dit los te testen is.
 * Ondersteunt gewone afspraken, dagelijkse en wekelijkse herhaling, uitzonderingen en verplaatste lessen.
 * Alle tijden worden Nederlandse tijd, want dat is de tijd van je les en je trein. */

globalThis.OVAgenda = (() => {
  const ZONE = 'Europe/Amsterdam';
  const DAG = 86400000;
  const WEEKDAG = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
  const formaten = new Map();

  // "Wandklok"-tijd: een UTC-getal waarvan de UTC-velden de Nederlandse kloktijd zijn. Zo telt zomertijd niet mee in herhalingen.
  function klokIn(zone, ms) {
    if (!formaten.has(zone)) formaten.set(zone, new Intl.DateTimeFormat('en-GB', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }));
    const d = Object.fromEntries(formaten.get(zone).formatToParts(ms).map((p) => [p.type, Number(p.value)]));
    return Date.UTC(d.year, d.month - 1, d.day, d.hour, d.minute, d.second);
  }
  function vanZone(klok, zone) {
    let ms = klok;
    for (let i = 0; i < 2; i++) ms = klok - (klokIn(zone, ms) - ms);
    return ms;
  }
  function moment(waarde, tzid) {
    const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z?))?$/.exec(waarde || '');
    if (!m) return null;
    const klok = Date.UTC(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
    if (!m[4]) return { klok, heleDag: true };
    if (m[7]) return { klok: klokIn(ZONE, klok) };
    if (tzid && tzid !== ZONE) {
      // Onbekende zonenamen, zoals "W. Europe Standard Time" van Outlook, gelden als Nederlandse tijd.
      try { return { klok: klokIn(ZONE, vanZone(klok, tzid)) }; } catch { /* zie boven */ }
    }
    return { klok };
  }
  function duur(s) {
    const m = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?)?$/.exec(s || '');
    return m ? ((+m[1] || 0) * 10080 + (+m[2] || 0) * 1440 + (+m[3] || 0) * 60 + (+m[4] || 0)) * 60000 : 0;
  }

  function regels(tekst) {
    return tekst.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n').map((r) => {
      const m = /^([A-Za-z0-9-]+)((?:;[^=:;]+=(?:"[^"]*"|[^":;]*))*):(.*)$/.exec(r);
      if (!m) return null;
      const par = {};
      for (const p of m[2].matchAll(/;([^=]+)=("[^"]*"|[^;]*)/g)) par[p[1].toUpperCase()] = p[2].replace(/^"|"$/g, '');
      return { naam: m[1].toUpperCase(), par, waarde: m[3].trim() };
    }).filter(Boolean);
  }
  const leesbaar = (s) => s.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').replace(/\s+/g, ' ').trim();

  /** Alle begintijden van een afspraak tot en met de horizon. */
  function herhaal(start, rrule, horizon) {
    if (!rrule) return [start];
    const r = Object.fromEntries(rrule.split(';').map((x) => x.split('=')));
    if (r.FREQ !== 'WEEKLY' && r.FREQ !== 'DAILY') return [start];
    const stap = Math.max(1, parseInt(r.INTERVAL, 10) || 1);
    const max = parseInt(r.COUNT, 10) || Infinity;
    const u = r.UNTIL && moment(r.UNTIL);
    const tot = Math.min(horizon, u ? u.klok + (u.heleDag ? DAG - 1 : 0) : Infinity);
    const dag = new Date(start).getUTCDay();
    const dagen = (r.BYDAY || '').split(',').map((d) => WEEKDAG[d.slice(-2)]).filter((d) => d !== undefined);
    const uit = [];
    if (r.FREQ === 'DAILY') {
      for (let t = start, n = 0; t <= tot && n < max; t += stap * DAG) if (!dagen.length || dagen.includes(new Date(t).getUTCDay())) { uit.push(t); n++; }
      return uit;
    }
    const maandag = start - ((dag + 6) % 7) * DAG;
    const plek = (dagen.length ? dagen : [dag]).map((d) => (d + 6) % 7).sort((a, b) => a - b);
    for (let w = maandag, n = 0; w <= tot && n < max; w += stap * 7 * DAG) {
      for (const p of plek) {
        const t = w + p * DAG;
        if (t < start || t > tot || n >= max) continue;
        uit.push(t); n++;
      }
    }
    return uit;
  }

  /** Leest een .ics-tekst. Geeft { van, tot, items: [{ dag, start, eind, naam }] } met alleen afspraken vanaf een week voor `nu`. */
  function lees(tekst, nu = new Date()) {
    if (!/BEGIN:VCALENDAR/i.test(tekst)) throw new Error('Dit is geen agendabestand (.ics).');
    const vandaag = klokIn(ZONE, +nu);
    const horizon = vandaag + 300 * DAG;
    const afspraken = [];
    let a = null, diep = 0;
    for (const { naam, par, waarde } of regels(tekst)) {
      if (naam === 'BEGIN') { if (a) diep++; else if (waarde.toUpperCase() === 'VEVENT') a = { uit: [] }; continue; }
      if (!a) continue;
      if (naam === 'END') { if (diep) diep--; else { afspraken.push(a); a = null; } continue; }
      if (diep) continue; // herinneringen in een afspraak
      if (naam === 'DTSTART') a.start = moment(waarde, par.TZID);
      else if (naam === 'DTEND') a.eind = moment(waarde, par.TZID);
      else if (naam === 'DURATION') a.duur = duur(waarde);
      else if (naam === 'RRULE') a.rrule = waarde.toUpperCase();
      else if (naam === 'EXDATE') a.uit.push(...waarde.split(',').map((w) => moment(w, par.TZID)?.klok));
      else if (naam === 'RECURRENCE-ID') a.vervangt = moment(waarde, par.TZID)?.klok;
      else if (naam === 'UID') a.uid = waarde;
      else if (naam === 'STATUS') a.weg = waarde.toUpperCase() === 'CANCELLED';
      else if (naam === 'SUMMARY') a.naam = leesbaar(waarde).slice(0, 80);
    }
    const vervangen = new Set(afspraken.filter((x) => x.vervangt != null).map((x) => `${x.uid}|${x.vervangt}`));
    const items = [];
    for (const x of afspraken) {
      if (!x.start || x.start.heleDag || x.weg) continue;
      const lengte = x.eind ? x.eind.klok - x.start.klok : x.duur || 0;
      if (lengte <= 0 || lengte >= DAG) continue;
      for (const t of x.vervangt != null ? [x.start.klok] : herhaal(x.start.klok, x.rrule, horizon)) {
        if (t > horizon || (x.vervangt == null && (x.uit.includes(t) || vervangen.has(`${x.uid}|${t}`)))) continue;
        items.push([t, t + lengte, x.naam]);
      }
    }
    return rond(items, vandaag, 'dit bestand');
  }

  /** Afspraken uit een agenda op de telefoon: [{ start, eind, naam }] in milliseconden, herhalingen al uitgewerkt. */
  function uitToestel(lijst, nu = new Date()) {
    return rond(lijst.map((x) => [klokIn(ZONE, x.start), klokIn(ZONE, x.eind), leesbaar(String(x.naam || '')).slice(0, 80)]), klokIn(ZONE, +nu), 'deze agenda');
  }

  /** Maakt van [begin, eind, naam] in kloktijd de periode en de afspraken per dag. */
  function rond(lijst, vandaag, wat) {
    const iso = (t) => new Date(t).toISOString();
    const items = new Map();
    for (const [t, tot, naam] of lijst) {
      const dag = iso(t).slice(0, 10);
      if (tot <= t || iso(tot).slice(0, 10) !== dag) continue; // over middernacht
      const item = { dag, start: iso(t).slice(11, 16), eind: iso(tot).slice(11, 16), naam: naam || 'Zonder naam' };
      items.set(Object.values(item).join('|'), item);
    }
    const alle = [...items.values()].sort((p, q) => (p.dag + p.start < q.dag + q.start ? -1 : 1));
    const grens = iso(vandaag - 7 * DAG).slice(0, 10);
    const recent = alle.filter((i) => i.dag >= grens);
    if (!alle.length) throw new Error(`Er staan geen afspraken met een tijd in ${wat}.`);
    if (alle.at(-1).dag < iso(vandaag).slice(0, 10)) throw new Error(`Alle afspraken in ${wat} zijn al voorbij.`);
    return { van: alle[0].dag, tot: alle.at(-1).dag, items: recent };
  }

  return { lees, uitToestel };
})();
