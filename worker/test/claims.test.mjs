import test from 'node:test';
import assert from 'node:assert/strict';
import '../../claims.js';

const { Archief, beoordeel, claim, deadline, leesReizen, leesTransacties, lijktTrein, maand, maandCsv, normStation, vergoeding, wand } = globalThis.OVClaims;

const KOP = '"Datum";"Check-in";"Vertrek";"Check-uit";"Bestemming";"Bedrag";"Transactie";"Klasse";"Product";"Opmerkingen";"Naam";"Kaartnummer"';
const STUDENT = 'Student Week Vrij (2e klas)';
const inuit = (datum, i, van, u, naar, bedrag = '', product = STUDENT, datumUit = datum) => [
  `"${datum}";"${i}";"${van}";;;;"Check-in";;"${product}";;"Test Persoon";"0000 0000"`,
  `"${datumUit}";;"${van}";"${u}";"${naar}";"${bedrag}";"Check-uit";;"${product}";;"Test Persoon";"0000 0000"`,
];
const csv = (...r) => [KOP, ...r.flat()].join('\r\n');

const AKOP = 'Service:RDT-ID,Service:Date,Service:Type,Service:Company,Service:Train number,Service:Completely cancelled,Service:Partly cancelled,Service:Maximum delay,Stop:RDT-ID,Stop:Station code,Stop:Station name,Stop:Arrival time,Stop:Arrival delay,Stop:Arrival cancelled,Stop:Departure time,Stop:Departure delay,Stop:Departure cancelled,Stop:Platform change,Stop:Planned platform,Stop:Actual platform';
let volgnr = 0;
// stops: [naam, aankomst, vertrek, vertraging, uitgevallen]
function trein(nr, datum, stops, { bedrijf = 'NS', weg = false } = {}) {
  const t = (u) => (u ? `${datum}T${u}:00+01:00` : '');
  const id = ++volgnr;
  return stops.map(([naam, a, v, d = 0, x = false]) => [id, datum, 'Intercity', bedrijf, nr, weg, false, 0, 1, 'X', naam,
    t(a), a ? d : '', a ? x || weg : '', t(v), v ? d : '', v ? x || weg : '', false, 1, 1].join(','));
}
function toets(ritten, ...treinen) {
  const a = new Archief(ritten);
  const tekst = [AKOP, ...treinen.flat()].join('\n');
  for (let i = 0; i < tekst.length; i += 97) a.tekst(tekst.slice(i, i + 97)); // stukken breken midden in regels
  a.klaar();
  return beoordeel(ritten, a).get(ritten[0].id);
}
const D = '2026-11-03';
const rit = (i = '08:00', u = '09:30') => leesReizen(csv(inuit('03-11-2026', i, 'Tilburg', u, 'Breda')));

test('chipkaart-csv: koppelt in- en uitcheck en bewaart geen naam of kaartnummer', () => {
  const r = leesReizen(csv(inuit('03-11-2026', '08:00', 'Tilburg', '08:20', 'Breda'), inuit('03-11-2026', '17:00', 'Breda', '17:20', 'Tilburg', '7,50', 'Reizen op Saldo')));
  assert.equal(r.length, 2);
  assert.equal(r[0].uit - r[0].in, 20);
  assert.equal(r[1].bedrag, 750);
  assert.doesNotMatch(JSON.stringify(r), /Persoon|0000 0000/);
});
test('chipkaart-csv: nieuwste eerst, ontbrekende uitcheck en reis over middernacht', () => {
  const a = inuit('03-11-2026', '08:00', 'Tilburg', '08:20', 'Breda');
  const los = inuit('02-11-2026', '08:00', 'Breda', '08:20', 'Tilburg')[0];
  assert.equal(leesReizen(csv([a[1], a[0]], [los])).length, 1);
  for (const datumUit of ['03-11-2026', '04-11-2026']) {
    const [n] = leesReizen(csv(inuit('03-11-2026', '23:50', 'Tilburg', '00:15', 'Breda', '', STUDENT, datumUit)));
    assert.equal(n.uit - n.in, 25);
    assert.equal(n.datum, D);
  }
});
test('verkeerd bestand geeft een duidelijke fout', () => {
  assert.throws(() => leesReizen('a;b\n1;2'), /geen transactieoverzicht/);
  assert.throws(() => { const a = new Archief([]); a.tekst('x,y\n1,2\n'); }, /geen treinarchief/);
});
test('OVpay-json: rekent om naar Nederlandse tijd', () => {
  const [r] = leesReizen(JSON.stringify({ items: [{ trip: { checkInLocation: 'Tilburg', checkOutLocation: 'Breda', checkInTimestamp: '2026-11-03T07:00:00Z', checkOutTimestamp: '2026-11-03T08:20:00+01:00', fare: -510 } }] }));
  assert.equal(r.in, wand(D, '08:00'));
  assert.equal(r.uit, wand(D, '08:20'));
  assert.equal(r.bedrag, 510);
});
test('bushalte is geen treinreis', () => {
  assert.equal(lijktTrein({ van: 'Breda, Centraal Station', naar: 'Breda, Hogeschool' }), false);
  assert.equal(normStation("'s-Hertogenbosch"), normStation('Den Bosch'));
  assert.equal(normStation('Den Haag Laan van NOI'), normStation('Den Haag Laan v NOI'));
});

test('trein op tijd: laat uitchecken telt niet als vertraging', () => {
  const u = toets(rit('08:00', '09:30'), trein(1, D, [['Tilburg', '', '08:05'], ['Breda', '08:19', '']]));
  assert.equal(u.vertraging, 0);
  assert.equal(u.langGebleven, true);
});
test('trein 35 min te laat', () => {
  const u = toets(rit('08:00', '08:56'), trein(1, D, [['Tilburg', '', '08:05', 35], ['Breda', '08:19', '', 35]]));
  assert.equal(u.vertraging, 35);
  assert.equal(u.langGebleven, false);
});
test('snellere andere trein beperkt de vertraging', () => {
  const u = toets(rit('08:00', '08:56'),
    trein(1, D, [['Tilburg', '', '08:05', 35], ['Breda', '08:19', '', 35]]),
    trein(2, D, [['Tilburg', '', '08:20'], ['Breda', '08:34', '']]));
  assert.equal(u.vertraging, 15);
});
test('snellere toeslagtrein telt niet als geplande reis', () => {
  const snel = trein(2, D, [['Tilburg', '', '08:03'], ['Breda', '08:10', '']], { weg: true }).map((x) => x.replace('Intercity', 'EuroCity'));
  assert.equal(toets(rit('08:00', '08:56'), snel, trein(1, D, [['Tilburg', '', '08:05', 5], ['Breda', '08:19', '', 5]])).vertraging, 5);
});
test('uitgevallen trein: volgende telt; eerder uitchecken begrenst', () => {
  const t = [trein(1, D, [['Tilburg', '', '08:05'], ['Breda', '08:19', '']], { weg: true }), trein(2, D, [['Tilburg', '', '08:35'], ['Breda', '08:49', '']])];
  assert.equal(toets(rit('08:00', '08:51'), ...t).vertraging, 30);
  assert.equal(toets(rit('08:00', '08:40'), ...t).vertraging, 21);
});
test('halte vervalt onderweg: trein stopt er niet', () => {
  const u = toets(rit('08:00', '08:51'),
    trein(1, D, [['Tilburg', '', '08:05'], ['Breda', '08:19', '08:20', 0, true], ['Roosendaal', '08:40', '']]),
    trein(2, D, [['Tilburg', '', '08:35'], ['Breda', '08:49', '']]));
  assert.equal(u.vertraging, 30);
});
test('gemiste overstap telt mee op de eindbestemming; andere vervoerder wordt gemeld', () => {
  const r = leesReizen(csv(inuit('03-11-2026', '08:00', 'Tilburg', '09:52', 'Dordrecht')));
  const u = toets(r,
    trein(1, D, [['Tilburg', '', '08:05', 10], ['Breda', '08:19', '', 10]]),
    trein(2, D, [['Breda', '', '08:25'], ['Dordrecht', '08:50', '']], { bedrijf: 'Arriva' }),
    trein(3, D, [['Breda', '', '09:25'], ['Dordrecht', '09:50', '']], { bedrijf: 'Arriva' }));
  assert.equal(u.vertraging, 60);
  assert.equal(u.delen.length, 2);
  assert.deepEqual(u.andereVervoerder, ['Arriva']);
});
test('dag niet in archief geeft geen uitslag, onbekend station wel een melding', () => {
  assert.equal(toets(rit(), trein(1, '2026-11-04', [['Tilburg', '', '08:05'], ['Breda', '08:19', '']])), undefined);
  assert.equal(toets(rit(), trein(1, D, [['Zwolle', '', '08:05'], ['Breda', '08:19', '']])).status, 'onbekend-station');
});
test('reis na middernacht gebruikt de dienst van de vorige dag', () => {
  const r = leesReizen(csv(inuit('04-11-2026', '00:10', 'Tilburg', '01:05', 'Breda')));
  const nacht = trein(1, D, [['Tilburg', '', '00:15', 32], ['Breda', '00:29', '', 32]]).map((x) => x.replaceAll(`${D}T`, '2026-11-04T'));
  const u = toets(r, nacht, trein(2, '2026-11-04', [['Tilburg', '', '08:05'], ['Breda', '08:19', '']]));
  assert.equal(u.vertraging, 32);
});

test('bedragen en grenzen', () => {
  const s = { product: STUDENT, bedrag: 0 }, vol = { product: 'Reizen op Saldo', bedrag: 750 };
  assert.equal(vergoeding(s, 29), null);
  assert.equal(vergoeding(s, 30).cent, 232);
  assert.equal(vergoeding(s, 60).cent, 464);
  assert.equal(vergoeding(vol, 59).cent, 375);
  assert.equal(vergoeding(vol, 60).cent, 750);
  assert.equal(vergoeding({ product: 'x', bedrag: 450 }, 30).onderMinimum, true);
  assert.equal(vergoeding({ product: 'Altijd Vrij', bedrag: 0 }, 30).cent, null);
});
test('uiterste datum en verlopen claim', () => {
  assert.equal(deadline('2026-11-03'), '2027-02-03');
  assert.equal(deadline('2026-11-30'), '2027-02-28');
  const c = (dag) => claim({ datum: D, product: STUDENT, bedrag: 0 }, { status: 'ok', vertraging: 40 }, dag).verlopen;
  assert.equal(c('2027-02-03'), false);
  assert.equal(c('2027-02-04'), true);
});
test('Worker geeft alleen geldige archiefmaanden door', async () => {
  const { default: worker } = await import('../src/index.js');
  const echt = globalThis.fetch;
  const gevraagd = [];
  globalThis.fetch = async (u) => { gevraagd.push(String(u)); return new Response('data', { status: String(u).includes('2026-12') ? 404 : 200 }); };
  try {
    const vraag = (p) => worker.fetch(new Request(`https://x.workers.dev/api/archief/${p}`), {}, {});
    const ok = await vraag('2026-11');
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('Access-Control-Allow-Origin'), '*');
    assert.equal((await vraag('2026-12')).status, 404);
    assert.equal((await vraag('2026-13')).status, 404);
    assert.equal((await vraag('..%2Fandere')).status, 404);
    assert.deepEqual(gevraagd.map((u) => u.split('/').pop()), ['services-2026-11.csv.gz', 'services-2026-12.csv.gz']);
  } finally { globalThis.fetch = echt; }
});
test('transacties van ov-chipkaart.nl geven dezelfde ritten als de csv', () => {
  const t = (soort, tijd, plek, van, extra = {}) => ({ kaart: 0, soort, tijd, plek, van, product: STUDENT, bedrag: null, ...extra });
  const ritten = leesTransacties([ // nieuwste eerst, zoals de site ze geeft
    t('Check-uit', '2026-11-04T00:20:10', 'Breda', 'Tilburg'),
    t('Check-in', '2026-11-03T23:50:59', 'Tilburg'),
    t('Check-uit', '2026-11-03T09:30:45', 'Breda', 'Tilburg', { bedrag: 4.1 }),
    t('Check-in', '2026-11-03T09:00:00', 'Tilburg', undefined, { kaart: 1 }), // andere kaart
    t('Check-in', '2026-11-03T08:00:32', 'Tilburg'),
    t('Opladen', '2026-11-03T07:00:00', 'Tilburg'),
    t('Check-in', 'onzin', 'Tilburg'),
  ]);
  assert.deepEqual(ritten.map((r) => r.id), ['2026-11-03|08:00|Tilburg|Breda', '2026-11-03|23:50|Tilburg|Breda']);
  assert.equal(ritten[0].id, rit()[0].id); // een eerder ingelezen csv geeft geen dubbele reis
  assert.equal(ritten[0].bedrag, 410);
  assert.equal(ritten[1].uit - ritten[1].in, 30);
});

const reis = (id, datum, vertraging, x = {}) => ({
  id, datum, in: wand(datum, '08:00'), uit: wand(datum, '09:00'), van: 'Tilburg', naar: 'Breda', product: STUDENT, bedrag: 0,
  uitslag: vertraging === null ? undefined : { status: 'ok', gepland: wand(datum, '08:30'), aankomst: wand(datum, '08:30') + vertraging, vertraging, delen: [], andereVervoerder: [] }, ...x,
});
test('maandoverzicht: telt reizen, vertraging en geld per stand', () => {
  const ritten = [
    reis('a', '2026-11-02', 0), reis('b', '2026-11-03', 6, { van: 'Breda', naar: 'Tilburg' }), reis('c', '2026-11-04', 35), reis('d', '2026-11-05', 61, { stand: 'ingediend' }),
    reis('e', '2026-11-06', 40, { stand: 'betaald' }), reis('f', '2026-11-09', 90, { stand: 'overgeslagen' }), reis('g', '2026-11-10', null),
    reis('h', '2026-11-11', null, { uitslag: { status: 'geen-route' } }), reis('i', '2026-11-12', 45, { product: 'Dal Vrij' }), reis('j', '2026-10-30', 50),
  ];
  const m = maand(ritten, '2026-11', '2026-12-28');
  assert.deepEqual([m.reizen, m.gecontroleerd, m.afgekeurd, m.nietGevonden, m.open], [9, 6, 1, 1, 1]);
  assert.deepEqual([m.minuten, m.vanaf5, m.vanaf30, m.langst.id, m.bedragOnbekend], [187, 5, 4, 'd', 1]);
  assert.deepEqual(m.geld, { open: 232, ingediend: 464, betaald: 232, verlopen: 0 });
  assert.deepEqual(m.claims, { open: 2, ingediend: 1, betaald: 1, verlopen: 0 });
  assert.deepEqual(m.trajecten.map((t) => [t.naam, t.reizen, t.minuten]), [['Tilburg → Breda', 5, 181], ['Breda → Tilburg', 1, 6]]);
  assert.deepEqual(maand(ritten, '2026-10', '2027-02-01').geld, { open: 0, ingediend: 0, betaald: 0, verlopen: 232 });
});
test('maand als csv: op volgorde, met puntkomma en zonder formules', () => {
  const t = maandCsv([reis('b', '2026-11-04', 35), reis('a', '2026-11-02', null, { van: '=1+1' })], '2026-11', '2026-12-28').split('\r\n');
  assert.equal(t[1], `"02-11-2026";"'=1+1";"Breda";"08:00";"09:00";"";"";"";"";"niet gecontroleerd"`);
  assert.equal(t[2], '"04-11-2026";"Tilburg";"Breda";"08:00";"09:00";"08:30";"09:05";"35";"2,32";"aan te vragen"');
});
