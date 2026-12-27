import test from 'node:test';
import assert from 'node:assert/strict';
import '../../planning.js';

const P = globalThis.OVPlanning;
const MA = new Date(2027, 0, 11); // maandag
const om = (t) => { const [h, m] = t.split(':').map(Number); return new Date(2027, 0, 11, h, m); };
const trein = (ver, aan, { vertraging = 0, sev = vertraging ? 'vertraging' : 'ok' } = {}) => ({
  key: ver, pDep: om(ver).toISOString(), pArr: om(aan).toISOString(), delay: vertraging, sev,
  aDep: new Date(+om(ver) + vertraging * 6e4).toISOString(), aArr: new Date(+om(aan) + vertraging * 6e4).toISOString(),
});
const r = P.schoon({ dagen: { 1: { start: '09:30', eind: '15:15' } }, naarLes: 15, naarStation: 15, marge: 5 });
const les = P.lesOp(r, MA);
const heen = (extra = {}) => [['08:07', '08:21'], ['08:20', '08:38'], ['08:37', '08:51'], ['08:50', '09:08'], ['09:07', '09:21']].map(([a, b]) => trein(a, b, extra[a]));

test('heen: laatste trein die reistijd en speling overlaat', () => {
  const k = P.kiesHeen(heen(), les, r, om('07:30'));
  assert.equal(k.keus.key, '08:50'); // 09:08 + 15 = 09:23, 7 min over; de 09:07 zou pas 09:36 binnen zijn
  assert.equal(k.over, 7);
  assert.equal(P.letOp(k), false);
});
test('heen: zonder reistijd zou een latere trein ook passen, met langere reistijd een eerdere', () => {
  assert.equal(P.kiesHeen(heen(), les, { ...r, naarLes: 0, marge: 0 }, om('07:30')).keus.key, '09:07');
  assert.equal(P.kiesHeen(heen(), les, { ...r, naarLes: 40 }, om('07:30')).keus.key, '08:20');
});
test('heen: precies op de grens telt nog mee', () => {
  assert.equal(P.kiesHeen(heen(), les, { ...r, naarLes: 17 }, om('07:30')).keus.key, '08:50');
  assert.equal(P.kiesHeen(heen(), les, { ...r, naarLes: 18 }, om('07:30')).keus.key, '08:37');
});
test('heen: bij uitval een eerdere trein, en dat is een aandachtspunt', () => {
  const k = P.kiesHeen(heen({ '08:50': { sev: 'uitval' } }), les, r, om('08:00'));
  assert.deepEqual([k.gepland.key, k.keus.key, P.letOp(k)], ['08:50', '08:37', true]);
});
test('heen: vertraging boven de speling geeft een eerdere trein', () => {
  assert.equal(P.kiesHeen(heen({ '08:50': { vertraging: 3 } }), les, r, om('08:00')).keus.key, '08:37');
  assert.equal(P.kiesHeen(heen({ '08:50': { vertraging: 2 } }), les, r, om('08:00')).keus.key, '08:50');
});
test('heen: eerdere treinen al weg, dan de eerst aankomende met minuten te laat', () => {
  const k = P.kiesHeen(heen({ '08:50': { sev: 'uitval' } }), les, r, om('08:45'));
  assert.deepEqual([k.keus.key, k.over], ['09:07', -6]);
});
test('heen: storing alleen als er niets beters is', () => {
  assert.equal(P.kiesHeen(heen({ '08:50': { sev: 'storing' } }), les, r, om('08:00')).keus.key, '08:37');
  assert.equal(P.kiesHeen([trein('08:50', '09:08', { sev: 'storing' })], les, r, om('08:00')).keus.key, '08:50');
  assert.equal(P.kiesHeen([], les, r, om('08:00')).keus, null);
});
test('terug: pas na de weg naar het station', () => {
  const t = [['15:20', '15:38'], ['15:39', '15:53'], ['15:50', '16:08']].map(([a, b]) => trein(a, b));
  assert.equal(P.kiesTerug(t, les, r, om('08:00')).keus.key, '15:39');
  assert.equal(P.kiesTerug(t, les, { ...r, naarStation: 5 }, om('08:00')).keus.key, '15:20');
  assert.equal(P.kiesTerug(t, les, r, om('15:45')).keus.key, '15:50');
});
test('rooster: uitzondering per datum gaat voor, vrije dag en volgende les', () => {
  const x = P.schoon({ dagen: { 1: { start: '09:30', eind: '15:15' } }, uitzonderingen: { '2027-01-11': 'vrij', '2027-01-13': { start: '10:00', eind: '12:00' } } });
  assert.equal(P.lesOp(x, MA), null);
  assert.equal(P.volgendeLes(x, MA).les.start.getDate(), 13);
  assert.equal(P.maandagVan(new Date(2027, 0, 17, 23)).getDate(), 11); // zondag hoort bij de week ervoor
});
test('rooster: ongeldige gegevens vallen weg', () => {
  const x = P.schoon({ dagen: { 1: { start: '15:00', eind: '09:00' }, 2: 'x', 9: { start: '09:00', eind: '10:00' } }, uitzonderingen: { gek: 'vrij' }, naarLes: '', marge: -4, naarStation: 'abc' });
  assert.deepEqual(x, { ...P.STANDAARD, marge: 0 });
  assert.equal(P.ingevuld(x), false);
});
