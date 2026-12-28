'use strict';

/* OV-tool – rekenkern voor "Geld terug bij vertraging". Geen DOM en geen netwerk, zodat alles te testen is.
 *
 * Tijden zijn "wandkloktijd in minuten": Nederlandse kloktijd gelezen alsof het UTC is. Reishistorie en
 * treinarchief gebruiken allebei Nederlandse tijd, dus de tijdzone van het apparaat speelt geen rol. */
(() => {
  // Bron bedragen: ns.nl/en/service-and-contact/refund/compensation-money-back-in-case-of-delay (10-12-2025)
  const REGELS = {
    drempel: 30, vol: 60,
    student: { half: 232, vol: 464 }, // eurocent
    minimum: 230, // NS keert minder dan € 2,30 niet uit
    maanden: 3, // indienen tot drie maanden na de reisdatum
  };
  // Bewust voorzichtig: een gemiste mogelijkheid is minder erg dan een onterechte claim.
  const INSTAP = 2; // min. tussen inchecken en vertrek
  const OVERSTAP_PLAN = 4; // geplande reis: ruim, zodat de geplande aankomst niet te vroeg uitvalt
  const OVERSTAP_ECHT = 2; // werkelijke reis: krap, zodat de werkelijke aankomst niet te laat uitvalt
  // Treinen met toeslag of reservering: niet meetellen als geplande reis, want niet iedereen mag erin.
  const TOESLAG = /^(eurostar|ice|eurocity|nightjet|european sleeper|govolta)\b/i;
  const LANG_NABLIJVEN = 20; // min. tussen eerst mogelijke aankomst en uitchecken

  const pad = (n) => String(n).padStart(2, '0');

  /* ---------- tijd ---------- */
  function wand(datum, tijd) { // 'jjjj-mm-dd', 'uu:mm'
    const [j, m, d] = datum.split('-').map(Number);
    const [u, min] = tijd.split(':').map(Number);
    return Date.UTC(j, m - 1, d, u, min) / 60000;
  }
  function wandIso(s) { // '2026-11-03T08:05:00+01:00' → kloktijd, offset genegeerd
    return s && s.length >= 16 ? wand(s.slice(0, 10), s.slice(11, 16)) : null;
  }
  const datumVan = (w) => new Date(w * 60000).toISOString().slice(0, 10);
  const tijdVan = (w) => new Date(w * 60000).toISOString().slice(11, 16);
  const nlDatum = (iso) => iso.split('-').reverse().join('-');
  function deadline(datum) {
    const [j, m, d] = datum.split('-').map(Number);
    const laatste = new Date(Date.UTC(j, m - 1 + REGELS.maanden + 1, 0)).getUTCDate();
    return new Date(Date.UTC(j, m - 1 + REGELS.maanden, Math.min(d, laatste))).toISOString().slice(0, 10);
  }

  /* ---------- csv ---------- */
  function csvRegel(regel, sep) {
    if (!regel.includes('"')) return regel.split(sep);
    const uit = [];
    let veld = '', q = false;
    for (let i = 0; i < regel.length; i++) {
      const c = regel[i];
      if (q) {
        if (c !== '"') veld += c;
        else if (regel[i + 1] === '"') { veld += '"'; i++; } else q = false;
      } else if (c === '"') q = true;
      else if (c === sep) { uit.push(veld); veld = ''; } else veld += c;
    }
    uit.push(veld);
    return uit;
  }

  /* ---------- reishistorie ---------- */
  function maakRit(r) {
    const datum = datumVan(r.in);
    return {
      id: [datum, tijdVan(r.in), r.van, r.naar].join('|'),
      datum, in: r.in, uit: r.uit, van: r.van, naar: r.naar,
      bedrag: r.bedrag || 0, product: r.product || '',
    };
  }

  // Transactie-export (csv) van ov-chipkaart.nl. Naam en kaartnummer worden niet overgenomen.
  function leesChipkaartCsv(tekst) {
    const regels = tekst.replace(/^\uFEFF/, '').split(/\r?\n/).filter((r) => r.trim());
    const kop = csvRegel(regels[0] || '', ';').map((k) => k.trim().toLowerCase());
    const kol = Object.fromEntries(['datum', 'check-in', 'vertrek', 'check-uit', 'bestemming', 'bedrag', 'product', 'kaartnummer'].map((k) => [k, kop.indexOf(k)]));
    if (['datum', 'check-in', 'vertrek', 'check-uit', 'bestemming'].some((k) => kol[k] < 0)) throw new Error('Dit is geen transactieoverzicht van ov-chipkaart.nl');

    const ins = [], uits = [];
    for (const regel of regels.slice(1)) {
      const v = csvRegel(regel, ';');
      const g = (k) => (v[kol[k]] || '').trim();
      const dm = g('datum').match(/^(\d{2})-(\d{2})-(\d{4})$/);
      if (!dm) continue;
      const datum = `${dm[3]}-${dm[2]}-${dm[1]}`;
      const tijd = (k) => (/^\d{2}:\d{2}/.test(g(k)) ? wand(datum, g(k).slice(0, 5)) : null);
      const basis = {
        in: tijd('check-in'), uit: tijd('check-uit'), van: g('vertrek'), naar: g('bestemming'), kaart: g('kaartnummer'),
        product: g('product'), bedrag: Math.round(Math.abs(parseFloat(g('bedrag').replace(/\./g, '').replace(',', '.')) || 0) * 100),
      };
      if (basis.uit !== null && basis.naar) uits.push(basis);
      else if (basis.in !== null) ins.push(basis);
    }

    return koppel(ins, uits);
  }

  // Zoekt bij elke uitcheck de check-in die erbij hoort.
  function koppel(ins, uits) {
    const ritten = [];
    const gebruikt = new Set();
    for (const u of uits.sort((a, b) => a.uit - b.uit)) {
      if (u.in !== null) { // in- en uitcheck op één regel
        if (u.uit < u.in) u.uit += 1440;
        ritten.push(maakRit(u));
        continue;
      }
      // Laatste passende check-in; na middernacht kan bij de uitcheck nog de datum van vertrek staan.
      const zoek = (t) => ins.filter((i) => !gebruikt.has(i) && i.van === u.van && i.kaart === u.kaart && i.in <= t && t - i.in <= 480)
        .sort((a, b) => b.in - a.in)[0];
      let i = zoek(u.uit);
      if (!i) { i = zoek(u.uit + 1440); if (i) u.uit += 1440; }
      if (!i) continue;
      gebruikt.add(i);
      ritten.push(maakRit({ ...u, in: i.in, product: u.product || i.product }));
    }
    return ritten;
  }

  // Transacties zoals android/app/ophalen.js ze van ov-chipkaart.nl haalt.
  function leesTransacties(lijst) {
    const ins = [], uits = [];
    for (const t of lijst) {
      const moment = wandIso(t.tijd);
      if (moment === null || !Number.isFinite(moment) || !t.plek) continue;
      const basis = { in: null, uit: null, van: '', naar: '', kaart: t.kaart, product: String(t.product || ''), bedrag: Math.round(Math.abs(Number(t.bedrag) || 0) * 100) };
      if (t.soort === 'Check-in') ins.push({ ...basis, in: moment, van: String(t.plek) });
      else if (t.soort === 'Check-uit' && t.van) uits.push({ ...basis, uit: moment, van: String(t.van), naar: String(t.plek) });
    }
    return koppel(ins, uits);
  }

  // Ritten van een OV-pas of betaalpas zoals de OVpay-website ze ophaalt, of zoals ovpay.py ze bewaart.
  function leesOvpayJson(tekst) {
    const data = JSON.parse(tekst);
    const paginas = Array.isArray(data) ? data : [data];
    const items = paginas.flatMap((p) => p.items || [p]);
    const ritten = [];
    for (const item of items) {
      const t = item.trip || item;
      const plek = (v) => (typeof v === 'string' ? v : v?.name) || '';
      const van = plek(t.checkInLocation ?? t.check_in_location);
      const naar = plek(t.checkOutLocation ?? t.check_out_location);
      const i = wandNl(t.checkInTimestamp ?? t.check_in_timestamp);
      const u = wandNl(t.checkOutTimestamp ?? t.check_out_timestamp);
      if (!van || !naar || i === null || u === null) continue;
      ritten.push(maakRit({ in: i, uit: u, van, naar, bedrag: Math.abs(t.fare || 0), product: (t.salesProductCommercialName ?? t.sales_product_commercial_name) || 'Reizen op saldo' }));
    }
    if (!ritten.length) throw new Error('Geen ritten gevonden in dit bestand');
    return ritten;
  }
  function wandNl(s) { // tijdstip met offset → Nederlandse kloktijd
    if (!s) return null;
    if (!/(Z|[+-]\d{2}:?\d{2})$/.test(s)) return wandIso(s.replace(' ', 'T'));
    const d = new Date(s);
    if (Number.isNaN(+d)) return null;
    return wandIso(d.toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }).replace(' ', 'T'));
  }

  const leesReizen = (tekst) => (/^\s*[[{]/.test(tekst) ? leesOvpayJson(tekst) : leesChipkaartCsv(tekst));

  // Haltes van bus, tram en metro staan als "Plaats, Halte" in de reishistorie; stations zonder komma.
  const lijktTrein = (rit) => !rit.van.includes(',') && !rit.naar.includes(',') && rit.van !== rit.naar;

  /* ---------- stations ---------- */
  const ALIAS = { 'den bosch': 's hertogenbosch', 'den haag hollands spoor': 'den haag hs', 'amsterdam cs': 'amsterdam centraal', 'utrecht cs': 'utrecht centraal' };
  function normStation(s) {
    const n = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/^station /, '').replace(/[^a-z0-9]+/g, ' ').replace(/\bvan\b/g, 'v').trim();
    return ALIAS[n] || n;
  }

  /* ---------- treinarchief (Rijden de Treinen, CC BY 4.0) ---------- */
  const KOLOM = {
    svc: 'Service:RDT-ID', datum: 'Service:Date', type: 'Service:Type', bedrijf: 'Service:Company', nr: 'Service:Train number', weg: 'Service:Completely cancelled',
    station: 'Stop:Station name', aan: 'Stop:Arrival time', aanV: 'Stop:Arrival delay', aanX: 'Stop:Arrival cancelled',
    ver: 'Stop:Departure time', verV: 'Stop:Departure delay', verX: 'Stop:Departure cancelled',
  };

  const dienstdagen = (rit) => {
    const uur = Math.floor((rit.in % 1440) / 60);
    return uur < 4 ? [datumVan(rit.in - 1440), rit.datum] : [rit.datum];
  };

  // Leest het archief regel voor regel en bewaart alleen haltes rond de tijden waarop gereisd is;
  // een maand telt miljoenen regels, dat past niet allemaal in het geheugen van een telefoon.
  class Archief {
    constructor(ritten) {
      this.vensters = new Map(); // datum → [[van, tot]]
      for (const rit of ritten) {
        for (const d of dienstdagen(rit)) {
          if (!this.vensters.has(d)) this.vensters.set(d, []);
          this.vensters.get(d).push([rit.in, rit.uit + 30]);
        }
      }
      this.stations = new Map(); // naam → genormaliseerde naam
      this.dagen = new Map(); // datum → Map(ritnummer → dienst)
      this.kol = null;
      this.rest = '';
    }

    tekst(stuk) {
      const regels = (this.rest + stuk).split('\n');
      this.rest = regels.pop();
      for (const r of regels) this.regel(r);
    }

    klaar() { if (this.rest) this.regel(this.rest); this.rest = ''; }

    regel(r) {
      if (r.endsWith('\r')) r = r.slice(0, -1);
      if (!r) return;
      if (!this.kol) {
        const kop = csvRegel(r.replace(/^\uFEFF/, ''), ',');
        this.kol = Object.fromEntries(Object.entries(KOLOM).map(([k, naam]) => [k, kop.indexOf(naam)]));
        if (Object.values(this.kol).some((i) => i < 0)) throw new Error('Dit is geen treinarchief van Rijden de Treinen');
        return;
      }
      const k = this.kol;
      const v = csvRegel(r, ',');
      const datum = v[k.datum];
      const vensters = this.vensters.get(datum);
      if (!vensters) return;
      if (!this.dagen.has(datum)) this.dagen.set(datum, new Map());
      const dag = this.dagen.get(datum);
      const naam = v[k.station];
      if (!this.stations.has(naam)) this.stations.set(naam, normStation(naam));
      const aan = wandIso(v[k.aan]), ver = wandIso(v[k.ver]);
      const aanE = aan === null ? null : aan + (Number(v[k.aanV]) || 0);
      const verE = ver === null ? null : ver + (Number(v[k.verV]) || 0);
      if (![aan, ver, aanE, verE].some((t) => t !== null && vensters.some(([a, b]) => t >= a && t <= b))) return;
      let s = dag.get(v[k.svc]);
      if (!s) dag.set(v[k.svc], s = { trein: `${v[k.type]} ${v[k.nr]}`.trim(), bedrijf: v[k.bedrijf], weg: v[k.weg] === 'true', stops: [] });
      s.stops.push({ st: this.stations.get(naam), naam, aan, aanE, aanX: v[k.aanX] === 'true', ver, verE, verX: v[k.verX] === 'true' });
    }
  }

  function verbindingen(diensten) {
    const plan = [], echt = [];
    for (const s of diensten) {
      const voegToe = (lijst, stops, verK, aanK, mag) => {
        let klok = -Infinity;
        for (let i = 0; i + 1 < stops.length; i++) {
          const a = stops[i], b = stops[i + 1];
          if (a[verK] === null || b[aanK] === null || !mag(a, b)) continue;
          const dep = Math.max(klok, a[verK]);
          const arr = klok = Math.max(dep, b[aanK]);
          lijst.push({ s, a, b, dep, arr });
        }
      };
      if (!TOESLAG.test(s.trein)) voegToe(plan, s.stops, 'ver', 'aan', () => true);
      if (!s.weg) voegToe(echt, s.stops.filter((x) => !((x.aanX || x.aan === null) && (x.verX || x.ver === null))), 'verE', 'aanE', (a, b) => !a.verX && !b.aanX);
    }
    const opTijd = (x, y) => x.dep - y.dep; // stabiel: volgorde binnen een trein blijft staan
    return { plan: plan.sort(opTijd), echt: echt.sort(opTijd) };
  }

  // Connection Scan: vroegst mogelijke aankomst, met overstappen.
  function vroegste(lijst, van, naar, start, overstap) {
    const bereikt = new Map([[van, { t: start }]]);
    const aanBoord = new Map();
    for (const c of lijst) {
      if (c.dep < start) continue;
      const doel = bereikt.get(naar);
      if (doel && c.dep >= doel.t) break;
      let instap = aanBoord.get(c.s);
      if (!instap) {
        const p = bereikt.get(c.a.st);
        if (p && c.dep >= p.t + (c.a.st === van ? 0 : overstap)) aanBoord.set(c.s, instap = c);
      }
      if (instap && c.arr < (bereikt.get(c.b.st)?.t ?? Infinity)) bereikt.set(c.b.st, { t: c.arr, in: instap, uit: c });
    }
    const doel = bereikt.get(naar);
    if (!doel) return null;
    const delen = [];
    for (let p = doel; p?.in && delen.length < 12; p = bereikt.get(p.in.a.st)) {
      delen.unshift({ trein: p.in.s.trein, bedrijf: p.in.s.bedrijf, van: p.in.a.naam, naar: p.uit.b.naam, ver: p.in.dep, aan: p.uit.arr });
      if (p.in.a.st === van) break;
    }
    return { aankomst: doel.t, delen };
  }

  // Geeft per rit een uitslag, of niets als de dag niet in het archief zat.
  function beoordeel(ritten, archief) {
    const cache = new Map();
    const uit = new Map();
    const bekend = new Set(archief.stations.values());
    for (const rit of ritten) {
      if (!archief.dagen.has(rit.datum)) continue;
      const dagen = dienstdagen(rit);
      const sleutel = dagen.join();
      if (!cache.has(sleutel)) {
        cache.clear(); // één dag tegelijk in het geheugen
        cache.set(sleutel, verbindingen(dagen.flatMap((d) => [...(archief.dagen.get(d)?.values() || [])])));
      }
      uit.set(rit.id, bekend.has(normStation(rit.van)) && bekend.has(normStation(rit.naar)) ? beoordeelRit(rit, cache.get(sleutel)) : { status: 'onbekend-station' });
    }
    return uit;
  }

  function beoordeelRit(rit, v) {
    const van = normStation(rit.van), naar = normStation(rit.naar);
    const start = rit.in + INSTAP;
    const plan = vroegste(v.plan, van, naar, start, OVERSTAP_PLAN);
    if (!plan) return { status: 'geen-route' };
    const echt = vroegste(v.echt, van, naar, start, OVERSTAP_ECHT);
    // Wie eerder uitcheckte dan volgens het archief kon, was er echt eerder: neem dan de uitchecktijd.
    const aankomst = Math.min(echt ? echt.aankomst : Infinity, rit.uit);
    return {
      status: 'ok', gepland: plan.aankomst, aankomst, vertraging: Math.max(0, aankomst - plan.aankomst), delen: plan.delen,
      andereVervoerder: [...new Set(plan.delen.map((d) => d.bedrijf).filter((b) => b && !/\bNS\b/i.test(b)))],
      langGebleven: rit.uit - aankomst > LANG_NABLIJVEN,
    };
  }

  /* ---------- vergoeding ---------- */
  function vergoeding(rit, vertraging) {
    if (vertraging < REGELS.drempel) return null;
    const vol = vertraging >= REGELS.vol;
    if (/student/i.test(rit.product)) return { cent: vol ? REGELS.student.vol : REGELS.student.half, soort: 'student', zeker: !rit.bedrag };
    if (!rit.bedrag) return { cent: null, soort: 'abonnement', zeker: false };
    const cent = vol ? rit.bedrag : Math.round(rit.bedrag / 2);
    return { cent, soort: 'ritprijs', zeker: true, onderMinimum: cent < REGELS.minimum };
  }

  function claim(rit, uitslag, vandaag) {
    if (uitslag?.status !== 'ok') return null;
    const v = vergoeding(rit, uitslag.vertraging);
    if (!v || v.onderMinimum) return null;
    const uiterlijk = deadline(rit.datum);
    return { ...v, uiterlijk, verlopen: vandaag > uiterlijk };
  }

  /** Overzicht van één maand ('jjjj-mm'): treinreizen, vertraging en geld terug. Reizen die de reiziger afkeurde tellen niet mee. */
  function maand(ritten, m, vandaag) {
    const alle = ritten.filter((r) => r.datum.startsWith(m) && lijktTrein(r));
    const goed = alle.filter((r) => r.uitslag?.status === 'ok' && r.stand !== 'overgeslagen');
    const uit = {
      reizen: alle.length, gecontroleerd: goed.length, afgekeurd: alle.filter((r) => r.stand === 'overgeslagen').length,
      nietGevonden: alle.filter((r) => r.uitslag && r.uitslag.status !== 'ok').length, open: alle.filter((r) => !r.uitslag).length,
      minuten: 0, vanaf5: 0, vanaf30: 0, langst: null, trajecten: [], bedragOnbekend: 0,
      geld: { open: 0, ingediend: 0, betaald: 0, verlopen: 0 }, claims: { open: 0, ingediend: 0, betaald: 0, verlopen: 0 },
    };
    const trajecten = new Map();
    for (const r of goed) {
      const v = r.uitslag.vertraging;
      uit.minuten += v;
      if (v >= 5) uit.vanaf5++;
      if (v >= REGELS.drempel) uit.vanaf30++;
      if (v > (uit.langst?.uitslag.vertraging || 0)) uit.langst = r;
      const naam = `${r.van} → ${r.naar}`;
      const t = trajecten.get(naam) || { naam, reizen: 0, minuten: 0 };
      t.reizen++; t.minuten += v;
      trajecten.set(naam, t);
      const c = claim(r, r.uitslag, vandaag);
      if (!c) continue;
      const soort = r.stand || (c.verlopen ? 'verlopen' : 'open');
      uit.claims[soort]++;
      if (c.cent === null) uit.bedragOnbekend++; else uit.geld[soort] += c.cent;
    }
    uit.trajecten = [...trajecten.values()].sort((a, b) => b.minuten - a.minuten || b.reizen - a.reizen);
    return uit;
  }

  /** Alle treinreizen van een maand als csv met puntkomma's, zoals Excel met Nederlandse instellingen die verwacht. */
  function maandCsv(ritten, m, vandaag) {
    const veld = (x) => { const s = String(x ?? ''); return `"${(/^[=+\-@\t]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };
    const stand = { ingediend: 'ingediend', betaald: 'ontvangen', overgeslagen: 'klopt niet' };
    const regels = ritten.filter((r) => r.datum.startsWith(m) && lijktTrein(r)).sort((a, b) => a.in - b.in).map((r) => {
      const u = r.uitslag?.status === 'ok' ? r.uitslag : null;
      const c = claim(r, r.uitslag, vandaag);
      return [nlDatum(r.datum), r.van, r.naar, tijdVan(r.in), tijdVan(r.uit), u && tijdVan(u.gepland), u && tijdVan(u.aankomst), u?.vertraging,
        c && c.cent !== null ? (c.cent / 100).toFixed(2).replace('.', ',') : '',
        stand[r.stand] || (c ? (c.verlopen ? 'termijn voorbij' : 'aan te vragen') : u ? '' : r.uitslag ? 'niet gevonden' : 'niet gecontroleerd')];
    });
    return `\uFEFF${[['Datum', 'Van', 'Naar', 'Ingecheckt', 'Uitgecheckt', 'Geplande aankomst', 'Werkelijke aankomst', 'Vertraging (min)', 'Vergoeding (euro)', 'Stand'], ...regels].map((r) => r.map(veld).join(';')).join('\r\n')}\r\n`;
  }

  const ARCHIEF_URL = (maand) => `https://opendata.rijdendetreinen.nl/public/services/services-${maand}.csv.gz`;

  globalThis.OVClaims = {
    REGELS, ARCHIEF_URL, Archief, beoordeel, claim, deadline, leesReizen, leesTransacties, lijktTrein, maand, maandCsv, nlDatum, normStation, tijdVan, vergoeding, wand,
  };
})();
