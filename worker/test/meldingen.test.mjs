import test from 'node:test';
import assert from 'node:assert/strict';
import '../../planning.js';
import '../../agenda.js';
import '../../meldingen.js';

const P = globalThis.OVPlanning;
const M = globalThis.OVMeldingen;
const MIN = 6e4;
const om = (t) => { const [h, m] = t.split(':').map(Number); return new Date(2027, 0, 11, h, m); };
const uur = (t) => { const d = new Date(t); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const trein = (ver, aan, vertraging = 0, sev = vertraging >= 5 ? 'vertraging' : 'ok') => ({
  key: ver, pDep: om(ver).toISOString(), pArr: om(aan).toISOString(), delay: vertraging, sev, aTrack: '3',
  aDep: new Date(+om(ver) + vertraging * MIN).toISOString(), aArr: new Date(+om(aan) + vertraging * MIN).toISOString(),
});
const HEEN = [['07:50', '08:08'], ['08:07', '08:21'], ['08:20', '08:38'], ['08:37', '08:51']];
const TERUG = [['15:22', '15:40'], ['15:39', '15:53'], ['15:52', '16:10']];
const r = P.schoon({ dagen: { 1: { start: '09:00', eind: '15:15' } }, huis: 10, naarLes: 15, naarStation: 15, marge: 5 });
const les = P.lesOp(r, om('12:00'));
const alles = { vertrek: true, vertraging: true };

/** Speelt een hele dag na: elke controle bepaalt zelf het tijdstip van de volgende. stoor(tijd) geeft vertragingen, of null zonder verbinding. */
function dag({ stoor = () => ({}), keuzes = alles, verwacht = null, begin = '00:30', zuinig = false } = {}) {
  const log = []; const controles = [];
  let g = {}; let onthoud = null; let terug = null; // zoals planHeen en planTerug in vandaag.js
  for (let t = +om(begin), n = 0; n < 100; n++) {
    const nu = new Date(t);
    controles.push(uur(t));
    const s = stoor(uur(t));
    let plan = null;
    const wat = M.nodig({ nu, les, verwacht, r });
    if (s && wat) {
      const maak = (l) => l.map(([a, b]) => trein(a, b, ...[s[a] ?? 0].flat()));
      const weg = onthoud && +new Date(onthoud.aDep) <= t;
      const h = P.kiesHeen(maak(HEEN), les, r, nu);
      if (!weg && t < +les.start) onthoud = h.keus;
      const naarHuis = terug && +new Date(terug.aDep) <= t && t >= +les.eind;
      const k = P.kiesTerug(maak(TERUG), les, r, nu);
      if (!naarHuis) terug = k.keus;
      plan = { heen: t >= +les.start ? null : weg ? { keus: onthoud, weg: true } : h, terug: naarHuis ? { keus: terug, weg: true } : k };
      plan = { [wat]: plan[wat] };
      if (plan[wat]?.keus) verwacht = { ...verwacht, [wat]: plan[wat].keus };
    }
    const u = M.beslis({ nu, les, plan, verwacht, g, r, keuzes, zuinig, reden: (x) => (x ? `Reden ${x.key}.` : '') });
    g = u.geheugen;
    for (const b of u.stuur) log.push(`${uur(t)} ${b.soort}: ${b.titel}`);
    if (u.volgende === null) return { log, controles };
    assert.ok(u.volgende > t, `volgende controle ligt niet na ${uur(t)}`);
    t = u.volgende;
  }
  throw new Error('stopt niet');
}

test('gewone dag: vertrek tien minuten van tevoren en de terugreis aan het einde van de les', () => {
  const { log, controles } = dag();
  assert.deepEqual(log, ['08:00 heen: Vertrek om 08:10 van huis', '15:15 terug: Terug met de 15:39 van spoor 3']);
  assert.deepEqual(controles, ['00:30', '07:15', '07:40', '08:00', '08:15', '14:45', '15:15', '15:30']);
  const min = controles.map((c) => om(c) / MIN);
  assert.ok(min.every((m, i) => !i || m - min[i - 1] >= 9), `te dicht op elkaar: ${controles}`); // grens van Android in rust
});
test('uitval: één melding met de andere trein, en het vertrek schuift mee', () => {
  const { log } = dag({ stoor: (t) => (t >= '07:10' ? { '08:20': [0, 'uitval'] } : {}) });
  assert.deepEqual(log.slice(0, 2), ['07:15 let-heen: Neem de 08:07 in plaats van de 08:20', '07:47 heen: Vertrek om 07:57 van huis']);
  assert.equal(log.length, 3);
});
test('vertraging die weer verdwijnt', () => {
  const { log } = dag({ stoor: (t) => (t >= '07:10' && t < '07:40' ? { '08:20': 2, '08:07': 30, '07:50': 30 } : {}) });
  assert.deepEqual(log.filter((x) => x.includes('let-')), []); // 2 minuten is onder de drempel
  const { log: b } = dag({ stoor: (t) => (t >= '14:40' ? { '15:39': 8 } : {}) });
  assert.deepEqual(b.slice(1), ['14:45 let-terug: De 15:39 heeft 8 minuten vertraging', '15:15 terug: Terug met de 15:39 van spoor 3']);
});
test('te laat komen staat in de titel', () => {
  const { log } = dag({ stoor: () => ({ '07:50': [0, 'uitval'], '08:07': [0, 'uitval'], '08:20': [0, 'uitval'] }) });
  assert.match(log[0], /let-heen: Je komt 6 minuten te laat in de les/);
});
test('zonder verbinding: de trein van gisteravond, met de mededeling dat er niet gecontroleerd is', () => {
  const verwacht = { heen: trein('08:20', '08:38'), terug: trein('15:39', '15:53') };
  assert.deepEqual(dag({ stoor: () => null, verwacht }).log, ['08:00 heen: Vertrek om 08:10 van huis', '15:15 terug: Terug met de 15:39 van spoor 3']);
  const u = M.beslis({ nu: om('08:00'), les, plan: null, verwacht, g: {}, r, keuzes: alles });
  assert.match(u.stuur[0].tekst, /niet gecontroleerd/);
  const { log } = dag({ stoor: () => null });
  assert.equal(log.length, 1);
  assert.match(log[0], /treinen onbekend/);
});
test('uitgezette soorten blijven stil', () => {
  const stoor = () => ({ '08:20': [0, 'uitval'] });
  assert.ok(dag({ stoor, keuzes: { vertrek: true, vertraging: false } }).log.every((x) => !x.includes('let-')));
  assert.ok(dag({ stoor, keuzes: { vertrek: false, vertraging: true } }).log.every((x) => x.includes('let-')));
});
test('alleen vertrekmeldingen, of batterijbesparing: de telefoon wordt twee keer gewekt', () => {
  const verwacht = { heen: trein('08:20', '08:38'), terug: trein('15:39', '15:53') };
  for (const o of [{ keuzes: { vertrek: true, vertraging: false } }, { zuinig: true }]) {
    const { controles, log } = dag({ ...o, verwacht });
    assert.deepEqual(controles.slice(1), ['08:00', '15:15']);
    assert.equal(log.length, 2);
  }
});
test('eerste controle van een latere dag: vlak voor vertrek als de trein bekend is', () => {
  const t = trein('08:20', '08:38');
  assert.deepEqual([M.eersteControle(les, r, null, alles), M.eersteControle(les, r, t, alles), M.eersteControle(les, r, t, { vertrek: true })].map(uur), ['04:40', '07:15', '08:00']);
});
test('ophalen alleen als het nodig is', () => {
  const verwacht = { heen: trein('08:20', '08:38'), terug: trein('15:39', '15:53') };
  const wat = (t, v = verwacht) => M.nodig({ nu: om(t), les, verwacht: v, r });
  assert.deepEqual(['06:00', '07:15', '08:10', '08:30', '12:00', '14:45', '19:00'].map((t) => wat(t)), [null, 'heen', 'heen', null, null, 'terug', null]);
  assert.equal(wat('06:00', null), 'heen');
});
test('geen les vandaag: niets te doen', () => {
  assert.deepEqual(M.beslis({ nu: om('08:00'), les: null, plan: null, g: {}, r, keuzes: alles }), { stuur: [], geheugen: { dag: '2027-01-11' }, volgende: null });
});

const metAgenda = (...items) => P.schoon({ agenda: { van: '2027-01-04', tot: '2027-01-15', items: items.map(([dag, start, eind]) => ({ dag, start, eind, naam: 'Les' })) } });
test('roosterwijzigingen: later, vervallen en toegevoegd, maar geen dagen buiten de oude agenda', () => {
  const oud = metAgenda(['2027-01-12', '09:00', '15:00'], ['2027-01-13', '09:00', '12:00'], ['2027-01-11', '08:00', '10:00']);
  const nieuw = P.schoon({ agenda: { van: '2027-01-04', tot: '2027-01-20', items: [['2027-01-12', '10:30', '15:00'], ['2027-01-14', '13:00', '14:00'], ['2027-01-18', '09:00', '10:00']].map(([dag, start, eind]) => ({ dag, start, eind, naam: 'Les' })) } });
  const w = P.wijzigingen(oud, nieuw, om('12:00')); // de les van vandaag is al voorbij
  assert.deepEqual(w.map((x) => [P.isoDag(x.dag), x.was?.start, x.wordt?.start]), [['2027-01-12', '09:00', '10:30'], ['2027-01-13', '09:00', undefined], ['2027-01-14', undefined, '13:00']]);
  const m = M.roosterMelding(w);
  assert.equal(m.titel, 'Je lesrooster is op 3 dagen gewijzigd');
  assert.match(m.tekst, /dinsdag 12 januari: 10:30 tot 15:00 \(was 09:00 tot 15:00\)\nwoensdag 13 januari: geen les \(was 09:00 tot 12:00\)/);
  assert.equal(M.roosterMelding(P.wijzigingen(oud, oud, om('07:00'))), null);
});

test('agenda op de telefoon: milliseconden worden Nederlandse lestijden', () => {
  const nu = new Date('2027-01-08T12:00:00Z');
  const a = OVAgenda.uitToestel([
    { start: Date.UTC(2027, 0, 11, 8), eind: Date.UTC(2027, 0, 11, 10), naam: 'Lab' }, { start: Date.UTC(2027, 5, 1, 7), eind: Date.UTC(2027, 5, 1, 9), naam: '' },
    { start: Date.UTC(2027, 0, 12, 22), eind: Date.UTC(2027, 0, 13, 1), naam: 'Nacht' }], nu);
  assert.deepEqual(a.items, [{ dag: '2027-01-11', start: '09:00', eind: '11:00', naam: 'Lab' }, { dag: '2027-06-01', start: '09:00', eind: '11:00', naam: 'Zonder naam' }]);
  assert.throws(() => OVAgenda.uitToestel([], nu), /geen afspraken/);
  const s = P.schoon({ agenda: { ...a, toestel: { id: '12', naam: 'Rooster' } } });
  assert.deepEqual(s.agenda.toestel, { id: '12', naam: 'Rooster' });
  assert.equal(P.schoon({ agenda: { ...a, toestel: { id: '1;x' } } }).agenda.toestel, null);
});
