import test from 'node:test';
import assert from 'node:assert/strict';
import '../../planning.js';
import '../../widget.js';

const P = globalThis.OVPlanning;
const W = globalThis.OVWidget;
const op = (d, t) => { const [h, m] = t.split(':').map(Number); return new Date(2027, 0, d, h, m); };
const trein = (d, ver, aan, { delay = 0, sev = 'ok', druk = 0, spoor = '3' } = {}) => ({
  key: ver, pDep: +op(d, ver), aDep: +op(d, ver) + delay * 6e4, pArr: +op(d, aan), aArr: +op(d, aan) + delay * 6e4, delay, sev, druk, aTrack: spoor,
});
const r = P.schoon({ dagen: { 1: { start: '09:00', eind: '15:15' }, 2: { start: '08:45', eind: '12:30' } }, huis: 10, naarLes: 15, naarStation: 15, marge: 5 });
const naar = { heen: 'Breda', terug: 'Tilburg' };
const maandag = (x) => ({ dag: op(11, '00:00'), les: P.lesOp(r, op(11, '12:00')), om: 5, ...x });
const dinsdag = (x) => ({ dag: op(12, '00:00'), les: P.lesOp(r, op(12, '12:00')), ...x });
const kort = (b) => `${new Date(b.vanaf).getDate()} ${new Date(b.vanaf).toTimeString().slice(0, 5)} ${b.soort}: ${[b.kop, b.tijd + b.erbij, b.regel, b.extra].filter(Boolean).join(' | ')}`;
const beelden = (nu, dagen) => W.beelden({ nu, dagen, r, naar }).map(kort);

test('de hele dag, met vertraging: het beeld wisselt als de trein echt weg is', () => {
  const dagen = [maandag({ heen: trein(11, '08:20', '08:38', { delay: 4, druk: 3 }), terug: trein(11, '15:39', '15:53', { druk: 1, spoor: '7' }) }), dinsdag({ heen: trein(12, '08:07', '08:21') })];
  assert.deepEqual(beelden(op(11, '07:00'), dagen), [
    '11 07:00 heen: Naar Breda | 08:20+4 | Spoor 3, van huis 08:10 | Druk verwacht',
    '11 08:24 terug: Naar Tilburg | 15:39 | Spoor 7, les tot 15:15 | Rustig verwacht',
    '11 15:39 heen: Dinsdag naar Breda | 08:07 | Spoor 3, van huis 07:57',
    '12 08:07 leeg: Dinsdag | 12:30 | Einde van je les, trein nog niet bekend',
    '12 12:30 leeg: Je volgende trein | Tik op het pijltje om bij te werken',
  ]);
  assert.deepEqual(W.beelden({ nu: op(11, '07:00'), dagen, r, naar }).map((b) => b.om || 0), [5, 5, 0, 0, 0]);
});
test('na vertrek begint het beeld bij de terugreis, daarna bij de volgende lesdag', () => {
  const dagen = [maandag({ heen: trein(11, '08:20', '08:38'), terug: trein(11, '15:39', '15:53') }), dinsdag()];
  assert.match(beelden(op(11, '12:00'), dagen)[0], /^11 12:00 terug/);
  assert.equal(beelden(op(11, '16:00'), dagen)[0], '11 16:00 leeg: Dinsdag | 08:45 | Begin van je les, trein nog niet bekend');
});
test('te laat of storing staat erbij als waarschuwing', () => {
  const [a] = W.beelden({ nu: op(11, '07:00'), dagen: [maandag({ heen: trein(11, '08:37', '08:51', { druk: 2 }) })], r, naar });
  assert.deepEqual([a.extra, a.let], ['6 min te laat in de les, gemiddeld druk verwacht', true]);
  const [b] = W.beelden({ nu: op(11, '12:00'), dagen: [maandag({ terug: trein(11, '15:39', '15:53', { sev: 'storing' }) })], r, naar });
  assert.deepEqual([b.extra, b.let], ['Storing op je traject', true]);
});
test('zonder lessen', () => assert.deepEqual(beelden(op(11, '07:00'), []), ['11 07:00 leeg: Geen les gepland | Er staat geen les in je rooster']));

test('drukte: het drukste deel telt, en onbekend blijft onbekend', () => {
  const d = (...x) => P.drukte({ legs: x.map((crowdForecast) => ({ crowdForecast })) });
  assert.deepEqual([d('LOW', 'HIGH'), d('MEDIUM'), d('UNKNOWN'), d(undefined, 'LOW'), P.drukte({}), P.drukte({ legs: [{}], crowdForecast: 'HIGH' })], [3, 2, 0, 1, 0, 3]);
});
test('rustiger trein: heen eerder en op tijd, terug later, alleen als het druk is', () => {
  const les = P.lesOp(r, op(11, '12:00')); const nu = op(11, '07:00');
  const vroeg = trein(11, '07:50', '08:08', { druk: 1 }); const net = trein(11, '08:07', '08:21', { druk: 2 }); const druk = trein(11, '08:20', '08:38', { druk: 3 });
  const laat = trein(11, '08:37', '08:51', { druk: 1 });
  const heen = (treinen, keus = druk) => P.rustiger({ keus, treinen }, les, r, nu)?.key;
  assert.deepEqual([heen([vroeg, net, druk, laat]), heen([vroeg, druk]), heen([druk, laat]), heen([vroeg, net], net)], ['08:07', '07:50', undefined, undefined]);
  assert.equal(P.rustiger({ keus: druk, treinen: [vroeg, net, druk, laat], opStation: op(11, '08:15') }, les, r, nu)?.key, '08:37');
  assert.equal(heen([{ ...vroeg, druk: 0 }, { ...net, sev: 'vertraging' }]), undefined);
});
