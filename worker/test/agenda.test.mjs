import test from 'node:test';
import assert from 'node:assert/strict';
import '../../planning.js';
import '../../agenda.js';

const { lees } = globalThis.OVAgenda;
const P = globalThis.OVPlanning;
const NU = new Date('2027-01-08T12:00:00Z');
const ics = (...afspraken) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...afspraken.map((a) => `BEGIN:VEVENT\r\n${a.join('\r\n')}\r\nEND:VEVENT`), 'END:VCALENDAR'].join('\r\n');
const kort = (r) => r.items.map((i) => `${i.dag} ${i.start}-${i.eind} ${i.naam}`);

test('UTC wordt Nederlandse tijd, in winter en zomer', () => {
  const r = lees(ics(['DTSTART:20270111T080000Z', 'DTEND:20270111T094500Z', 'SUMMARY:Moleculaire biologie\\, groep A'], ['DTSTART:20270601T080000Z', 'DTEND:20270601T090000Z', 'SUMMARY:B']), NU);
  assert.deepEqual(kort(r), ['2027-01-11 09:00-10:45 Moleculaire biologie, groep A', '2027-06-01 10:00-11:00 B']);
  assert.deepEqual([r.van, r.tot], ['2027-01-11', '2027-06-01']);
});
test('tijdzones: Amsterdam, andere zone, Outlook-naam en zonder zone', () => {
  const r = lees(ics(
    ['DTSTART;TZID=Europe/Amsterdam:20270111T090000', 'DTEND;TZID=Europe/Amsterdam:20270111T100000', 'SUMMARY:A'],
    ['DTSTART;TZID=Europe/London:20270112T090000', 'DTEND;TZID=Europe/London:20270112T100000', 'SUMMARY:B'],
    ['DTSTART;TZID="W. Europe Standard Time":20270113T090000', 'DURATION:PT1H30M', 'SUMMARY:C'],
    ['DTSTART:20270114T090000', 'DTEND:20270114T100000', 'SUMMARY:D']), NU);
  assert.deepEqual(kort(r), ['2027-01-11 09:00-10:00 A', '2027-01-12 10:00-11:00 B', '2027-01-13 09:00-10:30 C', '2027-01-14 09:00-10:00 D']);
});
test('wekelijkse herhaling met uitzondering, verplaatste les en zomertijd', () => {
  const r = lees(ics(
    ['UID:x', 'DTSTART;TZID=Europe/Amsterdam:20270315T090000', 'DTEND;TZID=Europe/Amsterdam:20270315T110000', 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20270407T215959Z', 'EXDATE;TZID=Europe/Amsterdam:20270317T090000', 'SUMMARY:Lab'],
    ['UID:x', 'RECURRENCE-ID;TZID=Europe/Amsterdam:20270322T090000', 'DTSTART;TZID=Europe/Amsterdam:20270323T130000', 'DTEND;TZID=Europe/Amsterdam:20270323T150000', 'SUMMARY:Lab']), NU);
  assert.deepEqual(kort(r).map((x) => x.slice(5, 16)), ['03-15 09:00', '03-23 13:00', '03-24 09:00', '03-29 09:00', '03-31 09:00', '04-05 09:00', '04-07 09:00']);
});
test('om de week en een vast aantal keer', () => {
  const r = lees(ics(['DTSTART:20270111T090000', 'DTEND:20270111T100000', 'RRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=3', 'SUMMARY:A']), NU);
  assert.deepEqual(r.items.map((i) => i.dag), ['2027-01-11', '2027-01-25', '2027-02-08']);
});
test('hele dagen, afgezegde lessen en herinneringen tellen niet mee', () => {
  const r = lees(ics(
    ['DTSTART;VALUE=DATE:20270111', 'SUMMARY:Vakantie'],
    ['DTSTART:20270112T090000', 'DTEND:20270112T100000', 'STATUS:CANCELLED', 'SUMMARY:Weg'],
    ['DTSTART:20270113T090000', 'DTEND:20270113T100000', 'SUMMARY:Lang', ' e naam', 'BEGIN:VALARM', 'DURATION:PT5M', 'SUMMARY:Alarm', 'END:VALARM']), NU);
  assert.deepEqual(kort(r), ['2027-01-13 09:00-10:00 Lange naam']);
});
test('verkeerd, leeg of oud bestand geeft een duidelijke fout', () => {
  assert.throws(() => lees('a;b;c', NU), /geen agendabestand/);
  assert.throws(() => lees(ics(), NU), /geen afspraken/);
  assert.throws(() => lees(ics(['DTSTART:20260111T090000', 'DTEND:20260111T100000', 'SUMMARY:A']), NU), /voorbij/);
});
test('planning: eerste tot laatste les, vrije dag, weggelaten afspraak, eigen wijziging en weekrooster erna', () => {
  const agenda = lees(ics(
    ['DTSTART:20270111T093000', 'DTEND:20270111T110000', 'SUMMARY:Hoorcollege'], ['DTSTART:20270111T130000', 'DTEND:20270111T153000', 'SUMMARY:Lab'],
    ['DTSTART:20270111T190000', 'DTEND:20270111T200000', 'SUMMARY:Sport'], ['DTSTART:20270114T100000', 'DTEND:20270114T120000', 'SUMMARY:Lab']), NU);
  const r = P.schoon(JSON.parse(JSON.stringify(P.schoon({ dagen: { 1: { start: '08:00', eind: '09:00' }, 2: { start: '08:00', eind: '09:00' } }, uitzonderingen: { '2027-01-14': 'vrij' }, agenda: { ...agenda, uit: ['Sport'] } }))));
  assert.deepEqual(P.lestijd(r, new Date(2027, 0, 11)), { start: '09:30', eind: '15:30' });
  assert.equal(P.lestijd(r, new Date(2027, 0, 12)), null); // het bestand beslaat deze dag, er is geen les
  assert.equal(P.lestijd(r, new Date(2027, 0, 14)), null); // zelf vrij gemaakt
  assert.deepEqual(P.lestijd(r, new Date(2027, 0, 18)), { start: '08:00', eind: '09:00' }); // na het bestand
});
