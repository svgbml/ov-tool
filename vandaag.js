'use strict';

/* OV-tool – hoofdscherm: je dag (dagbalk en daglijn) en je week, plus het lesrooster waar dat op rekent. */

const DAG_KEY = 'ovtool.dag.v1';
const UUR = 3600e3;
const TELWOORD = ['Geen', 'Eén', 'Twee', 'Drie', 'Vier', 'Vijf', 'Zes', 'Zeven'];

// De laatst geadviseerde treinen van vandaag: na vertrek geeft NS ze niet meer als advies terug.
let onthoud = {};
function laadDag() { try { onthoud = JSON.parse(localStorage.getItem(DAG_KEY) || '{}') || {}; } catch { /* leeg beginnen */ } }
laadDag();
function onthoudTrein(iso, soort, trein) {
  if (onthoud.dag !== iso) onthoud = { dag: iso };
  onthoud[soort] = trein;
  try { localStorage.setItem(DAG_KEY, JSON.stringify(onthoud)); } catch { /* dan alleen zolang de app open is */ }
}

const weergave = { soort: 'dag', dag: null, week: 0 }; // dag: zelf gekozen datum, week: aantal weken vooruit
const cache = new Map();
let ronde = 0;
let ververst = 0; // laatste keer dat de treinen zijn opgehaald
let laatste = null; // laatst getekende dag, om de minuten bij te werken zonder nieuw verzoek

const zelfdeDag = (a, b) => P.isoDag(a) === P.isoDag(b);
const zelfdeRoute = (a, b) => a && b && a.van.code === b.van.code && a.naar.code === b.naar.code;
const tijd = (x) => hhmm(new Date(x));
const datumLang = (d) => { const t = d.toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long' }); return t[0].toUpperCase() + t.slice(1); };
const min = (n) => `${n} ${n === 1 ? 'minuut' : 'minuten'}`;
const duur = (n) => (n < 60 ? min(n) : `${Math.floor(n / 60)} uur${n % 60 ? ` en ${n % 60} min` : ''}`);

/** Het traject naar je les en terug. Bestaat het retourtraject niet, dan wordt het afgeleid. */
function lesRoutes() {
  const heen = state.trajecten.find((t) => t.id === state.rooster.heen) || state.trajecten.find((t) => t.actief) || state.trajecten[0];
  if (!heen) return null;
  const om = { van: heen.naar, naar: heen.van };
  const terug = state.trajecten.find((t) => zelfdeRoute(t, om)) || { ...heen, ...om, id: `${heen.id}-terug`, naam: `${om.van.naam} → ${om.naar.naam}` };
  return { heen, terug };
}
function richting(t) {
  const r = P.ingevuld(state.rooster) && lesRoutes();
  return !r ? '' : zelfdeRoute(t, r.heen) ? ' heen' : zelfdeRoute(t, r.terug) ? ' terug' : '';
}

/* ---------- planning ophalen ---------- */
async function haalTreinen(t, when, aankomst) {
  return (await getTrips(t, when, aankomst)).map((x) => analyseTrip(x, t.drempel)).filter((a) => a.pDep && a.pArr && a.aArr);
}
const samen = (a, b) => [...new Map([...a, ...b].map((t) => [t.key, t])).values()].sort((x, y) => parseDate(x.pDep) - parseDate(y.pDep));
const vers = (oud, lijst) => lijst.find((t) => t.key === oud.key || (t.pDep === oud.pDep && t.pArr === oud.pArr)) || oud;

async function planHeen(t, les, nu, vandaag) {
  const r = state.rooster;
  const bewaard = vandaag && onthoud.dag === P.isoDag(nu) ? onthoud.heen : null;
  const weg = bewaard && parseDate(bewaard.aDep) <= nu;
  if (vandaag && nu >= les.start) return bewaard ? { keus: bewaard, treinen: [], weg: true, ...P.binnenkomst(bewaard, les, r) } : null;
  const uiterlijk = P.uiterlijkeAankomst(les, r);
  let treinen = await haalTreinen(t, uiterlijk, true);
  let k = P.kiesHeen(treinen, les, r, nu);
  // Niets op tijd of iets mis: haal ook de treinen eromheen op, zodat er een alternatief is.
  if (!k.keus || k.over < r.marge || P.letOp(k)) {
    treinen = samen(treinen, await haalTreinen(t, new Date(Math.max(+nu, uiterlijk - 1.25 * UUR))));
    k = P.kiesHeen(treinen, les, r, nu);
  }
  if (weg) { const keus = vers(bewaard, treinen); return { keus, treinen, weg: true, ...P.binnenkomst(keus, les, r) }; }
  if (vandaag && k.keus) onthoudTrein(P.isoDag(nu), 'heen', k.keus);
  return { ...k, treinen };
}
async function planTerug(t, les, nu, vandaag) {
  const r = state.rooster;
  const bewaard = vandaag && onthoud.dag === P.isoDag(nu) ? onthoud.terug : null;
  // Een vertraagde trein die nog niet weg is, moet in de lijst blijven, ook als zijn geplande tijd voorbij is.
  const wacht = bewaard && parseDate(bewaard.aDep) > nu ? +parseDate(bewaard.pDep) : Infinity;
  const treinen = await haalTreinen(t, new Date(Math.min(wacht, Math.max(+nu, +P.vroegsteVertrek(les, r)))));
  if (bewaard && parseDate(bewaard.aDep) <= nu && nu >= les.eind) return { keus: vers(bewaard, treinen), treinen, weg: true, opStation: P.vroegsteVertrek(les, r) };
  const k = P.kiesTerug(treinen, les, r, nu);
  if (vandaag && k.keus) onthoudTrein(P.isoDag(nu), 'terug', k.keus);
  return { ...k, treinen };
}

async function planDag(dag, les, nu, maxOud = 0) {
  const routes = lesRoutes();
  const sleutel = JSON.stringify([P.isoDag(dag), les, routes?.heen.van, routes?.heen.naar, state.rooster]);
  const oud = cache.get(sleutel);
  if (oud && nu - oud.ts < maxOud) return oud.plan;
  const vandaag = zelfdeDag(dag, nu);
  const [heen, terug] = await Promise.all([planHeen(routes.heen, les, nu, vandaag), planTerug(routes.terug, les, nu, vandaag)]);
  const plan = { dag, les, routes, vandaag, heen, terug };
  cache.set(sleutel, { ts: +nu, plan });
  return plan;
}

/* ---------- dagbalk ---------- */
const vloer = (m) => Math.floor(m / 60) * 60;
function bereik(plannen) {
  const punten = plannen.flatMap(({ les, heen, terug }) => [les.start, les.eind, heen?.keus?.aDep, terug?.keus?.aArr].filter(Boolean).map((x) => minOfDay(new Date(x))));
  return punten.length ? [vloer(Math.min(...punten)), Math.min(1440, vloer(Math.max(...punten) + 59))] : [480, 1080];
}
function balk({ les, heen, terug }, [a, z], nu) {
  const x = (d) => Math.min(100, Math.max(0, ((minOfDay(new Date(d)) - a) / (z - a)) * 100));
  const deel = (soort, van, tot, tekst = '') => { const l = x(van); const b = x(tot) - l; return b > 0 ? `<i class="${soort}" style="left:${l.toFixed(2)}%;width:${b.toFixed(2)}%">${tekst}</i>` : ''; };
  const h = heen?.keus; const t = terug?.keus;
  const reis = [
    h && deel('reis', h.aArr, new Date(Math.min(+heen.binnen, +les.start))),
    t && deel('reis', les.eind, new Date(Math.min(+terug.opStation, +parseDate(t.aDep)))),
    h && deel('heen', h.aDep, h.aArr), t && deel('terug', t.aDep, t.aArr),
  ];
  const tekst = `${h ? `trein heen ${tijd(h.aDep)} tot ${tijd(h.aArr)}, ` : ''}les ${tijd(les.start)} tot ${tijd(les.eind)}${t ? `, trein terug ${tijd(t.aDep)} tot ${tijd(t.aArr)}` : ''}`;
  const lijn = nu && minOfDay(nu) >= a && minOfDay(nu) <= z ? `<span class="nu" style="left:${x(nu).toFixed(2)}%"></span>` : '';
  return `<div class="balk" role="img" aria-label="${tekst}"><div class="balk-in">${reis.filter(Boolean).join('')}${deel('les', les.start, les.eind, '<span>Les</span>')}</div>${lijn}</div>`;
}
function as([a, z]) {
  const uren = (z - a) / 60;
  const stap = Math.max(1, Math.ceil(uren / (smal.matches ? 2 : 6)));
  const punten = [];
  for (let u = 0; u < uren; u += stap) if (!u || uren - u >= stap * 0.75) punten.push(u);
  return `<div class="as" aria-hidden="true">${[...punten, uren].map((u) => `<span class="${u === 0 ? 'begin' : u === uren ? 'eind' : ''}" style="left:${(u / uren) * 100}%">${pad(a / 60 + u)}:00</span>`).join('')}</div>`;
}

/* ---------- tekst ---------- */
const deTrein = (t) => `de ${tijd(t.pDep)}`;
function watIsEr(t) {
  if (t.sev === 'uitval') return `De ${tijd(t.pDep)} ${t.cancelled ? 'rijdt niet' : 'is niet te halen'}`;
  if (t.delay > 0) return `De ${tijd(t.pDep)} heeft ${min(t.delay)} vertraging`;
  if (t.sev === 'storing') return `Op de ${tijd(t.pDep)} is een storing`;
  return '';
}
const reden = (t, storing) => { const m = watIsEr(t); const uitleg = t.msgs?.[0] || storing; return m ? `${m}${uitleg ? `: ${uitleg.replace(/[.\s]+$/, '')}` : ''}.` : ''; };
const spoor = (t) => (t.aTrack ? ` van spoor ${t.aTrack}` : '');

/** Kop en uitleg boven de dag. fase: heen, onderweg, terug of thuis. */
function verhaal({ les, heen, terug, vandaag }, nu, storing) {
  const over = (t) => `Vertrek over ${duur(Math.max(0, P.minuten(nu, t.aDep)))}${spoor(t)}.`;
  const school = (k) => `Je bent om ${tijd(k.binnen)} op school, ${k.over >= 0 ? `${min(k.over)} voor je les` : `${min(-k.over)} te laat`}.`;
  const naarHuis = !vandaag ? false : nu >= les.start || !heen;
  if (!naarHuis) {
    const k = heen;
    if (!k?.keus) return ['Geen trein gevonden voor je les', 'Kijk in de NS-app of vertrek eerder.'];
    if (k.weg) return [k.over >= 0 ? 'Je bent op tijd voor je les' : `Je komt ${min(-k.over)} te laat`, `${k.keus.delay > 0 ? reden(k.keus, storing) : `Je trein is ${tijd(k.keus.aDep)} vertrokken.`} ${school(k)}`];
    const anders = k.gepland && k.gepland.key !== k.keus.key ? reden(k.gepland, storing) : '';
    const zelf = k.keus.sev !== 'ok' ? reden(k.keus, storing) : '';
    const slot = `${vandaag ? `${over(k.keus)} ` : ''}${school(k)}`;
    if (k.over < 0) return [`Je komt ${min(-k.over)} te laat`, `Neem ${deTrein(k.keus)}. ${anders || zelf} ${slot}`];
    if (anders || zelf) return [`Je haalt je les, met ${deTrein(k.keus)}`, `${anders || zelf} ${slot}`];
    return [`Neem ${deTrein(k.keus)} naar je les`, `${vandaag ? 'Alles rijdt op tijd. ' : ''}${slot}`];
  }
  const t = terug?.keus;
  if (!t) return ['Geen trein terug gevonden', 'Kijk in de NS-app voor een andere route.'];
  if (terug.weg) return ['Je bent onderweg naar huis', `Aankomst ${tijd(t.aArr)}.`];
  const mis = terug.gepland && terug.gepland.key !== t.key ? reden(terug.gepland, storing) : t.sev !== 'ok' ? reden(t, storing) : '';
  return [`Terug met ${deTrein(t)}`, `${mis || 'Alles rijdt op tijd.'} ${over(t)}`];
}

/* ---------- daglijn ---------- */
function stap(uur, titel, sub, { lijn = '', kleur = '', punt = true, hoog = '' } = {}) {
  return `<li class="stap ${kleur} ${hoog}"><time>${uur}</time><span class="rail ${lijn}">${punt ? '<i></i>' : ''}</span><div><b>${titel}</b>${sub ? `<p>${sub}</p>` : ''}</div></li>`;
}
const metVertraging = (p, a) => `${tijd(p)}${delayTag(diffMin(p, a))}`;
function treinInfo(t) {
  const soort = t.products.map((p) => ({ IC: 'Intercity', SPR: 'Sprinter' }[p] || p)).join(' en ') || 'Trein';
  return `${esc(soort)}, ${t.duur || P.minuten(t.aDep, t.aArr)} min${t.transfers ? `, ${t.transfers}× overstappen` : ''}`;
}
/** Drukteverwachting van NS bij de gekozen trein, met een rustiger trein als die er is. */
function drukInfo(k, les) {
  if (!k.keus.druk) return '';
  const beter = P.rustiger(k, les, state.rooster, new Date());
  return `, <span class="drukte d${k.keus.druk}">${DRUKTE[k.keus.druk]} verwacht</span>${beter ? `. De ${tijd(beter.pDep)} is rustiger` : ''}`;
}
const perron = (naam, t) => `${esc(naam)}${t.aTrack ? `, <span class="${t.pTrack && t.aTrack !== t.pTrack ? 'gewijzigd' : ''}">spoor ${esc(t.aTrack)}</span>` : ''}`;

function daglijn({ les, heen, terug, routes }) {
  const r = state.rooster;
  const rijen = [];
  const h = heen?.keus; const t = terug?.keus;
  if (h) {
    rijen.push(stap(metVertraging(h.pDep, h.aDep), perron(routes.heen.van.naam, h), treinInfo(h) + drukInfo(heen, les), { lijn: 'trein', kleur: 'heen' }));
    rijen.push(stap(metVertraging(h.pArr, h.aArr), esc(routes.heen.naar.naam), r.naarLes ? `Nog ${r.naarLes} min naar school` : '', { lijn: 'lopen', kleur: 'heen' }));
    if (r.naarLes) rijen.push(stap(tijd(heen.binnen), 'Op school', heen.over >= 0 ? `${duur(heen.over)} tot je les` : `<span class="telaat">${min(-heen.over)} te laat</span>`, { lijn: 'lopen', kleur: 'school' }));
  }
  rijen.push(stap(tijd(les.start), 'Les', `Tot ${tijd(les.eind)} <button type="button" class="tekstknop" data-lestijd>Wijzig</button>`, { lijn: 'les', punt: false, hoog: 'hoog' }));
  if (t) {
    const wacht = P.minuten(terug.opStation, t.aDep);
    if (r.naarStation) rijen.push(stap(tijd(terug.opStation), 'Op het station', wacht > 0 ? `${duur(wacht)} tot je trein` : '', { lijn: 'lopen', kleur: 'school' }));
    rijen.push(stap(metVertraging(t.pDep, t.aDep), perron(routes.terug.van.naam, t), treinInfo(t) + drukInfo(terug, les), { lijn: 'trein', kleur: 'terug' }));
    rijen.push(stap(metVertraging(t.pArr, t.aArr), esc(routes.terug.naar.naam), '', { kleur: 'terug' }));
  }
  return `<ol class="daglijn">${rijen.join('')}</ol>`;
}

/** Treinen rond de gekozen trein, met wat elke trein betekent voor je les. */
function andereTreinen(kop, k, nu, les) {
  if (!k?.treinen?.length) return '';
  const n = Number(state.settings.aantal) || 4;
  const lijst = k.treinen.filter((t) => t.key !== k.keus?.key && (parseDate(t.aDep) >= nu || t.key === k.gepland?.key));
  const i = lijst.findIndex((t) => k.keus && parseDate(t.pDep) > parseDate(k.keus.pDep));
  const begin = Math.max(0, (i < 0 ? lijst.length : i) - Math.floor(n / 2));
  const deel = lijst.slice(Math.min(begin, Math.max(0, lijst.length - n))).slice(0, n);
  if (!deel.length) return '';
  const gevolg = (t) => {
    if (!les || t.sev === 'uitval') return '';
    const { over } = P.binnenkomst(t, les, state.rooster);
    return `<span class="chip sm ${over < 0 ? 'bad' : over < state.rooster.marge ? 'warn' : 'neutral'}">${over < 0 ? `${-over} min te laat` : `${over} min over`}</span>`;
  };
  return `<section><h2>${kop}</h2><ul class="trips">${deel.map((t) => tripRow(t, false, gevolg(t))).join('')}</ul></section>`;
}

/* ---------- dag tekenen ---------- */
function zetKop(datum, titel, tekst, balkHtml) {
  $('#dag-datum').textContent = datum;
  $('#dag-titel').textContent = titel;
  $('#dag-tekst').textContent = tekst.replace(/\s+/g, ' ').trim();
  $('#dag-balk').innerHTML = balkHtml;
}
function tekenDag() {
  if (!laatste) return;
  const { plan, storingen } = laatste;
  const nu = new Date();
  const b = bereik([plan]);
  const eigen = storingen.route.find((d) => d.type !== 'MAINTENANCE');
  zetKop(datumLang(plan.dag), ...verhaal(plan, nu, plan.vandaag ? eigen?.title : ''), balk(plan, b, plan.vandaag && nu) + as(b));
  $('#dag-lijn').innerHTML = daglijn(plan);
}

async function haalStoringen(routes) {
  const codes = [...new Set(routes.flatMap((t) => [t.van.code, t.naar.code]))];
  const gezien = new Set();
  const alle = (await Promise.all(codes.map((c) => getStationDisruptions(c).catch(() => [])))).flat()
    .filter((d) => d && d.isActive !== false && !gezien.has(d.id) && gezien.add(d.id));
  const op = (d) => routes.some((t) => disruptionOnRoute(d, t));
  return { route: alle.filter(op).map(disruptionInfo), overig: alle.filter((d) => !op(d)).map(disruptionInfo) };
}

/** Kaarten met de eerstvolgende treinen, voor trajecten die niet in de daglijn staan. */
async function trajectKaarten(lijst) {
  const stations = new Map();
  const storing = (code) => { if (!stations.has(code)) stations.set(code, getStationDisruptions(code).catch(() => [])); return stations.get(code); };
  return (await Promise.all(lijst.map((t) => renderTrajectCard(t, storing)
    .catch((e) => cardShell(t, ['bad', 'Fout'], `<p class="error">${esc(e.message)}</p>`))))).join('');
}

async function refreshLive() {
  ververst = Date.now();
  const mijn = ++ronde;
  const isWeek = weergave.soort === 'week';
  $$('#dag-week button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.soort === weergave.soort)));
  $('#week-nav').classList.toggle('hidden', !isWeek);
  $('#tab-live').classList.toggle('is-week', isWeek);
  $('#nokey-banner').classList.toggle('hidden', !!state.apiKey);
  const rb = $('#btn-refresh');
  rb.classList.add('spin');
  try {
    if (isWeek) await toonWeek(mijn); else await toonDag(mijn);
  } finally {
    if (mijn === ronde) {
      rb.classList.remove('spin');
      if (state.apiKey) $('#last-update').textContent = `Bijgewerkt om ${hhmm(new Date())}`;
    }
  }
}

function leeg(datum, titel, tekst, knop = '') {
  laatste = null;
  zetKop(datum, titel, tekst, '');
  $('#dag-lijn').innerHTML = knop;
}
const roosterKnop = '<button type="button" class="btn primary" data-goto="trajecten">Lesrooster invullen</button>';

async function toonDag(mijn) {
  const nu = new Date();
  const actief = state.trajecten.filter((t) => t.actief);
  const zij = $('#dag-zij');
  const routes = lesRoutes();
  const geenLes = async (titel, tekst, knop, datum = datumLang(nu)) => {
    leeg(datum, titel, tekst, knop);
    if (!state.apiKey || !actief.length) { zij.innerHTML = ''; return; }
    if (!zij.querySelector('.tcard')) zij.innerHTML = `<div class="stack">${actief.map((t) => cardShell(t, ['neutral', 'Laden…'], skeleton())).join('')}</div>`;
    const html = await trajectKaarten(actief);
    if (mijn === ronde) zij.innerHTML = `<div class="stack">${html}</div>`;
  };
  if (!routes) return geenLes('Voeg eerst een traject toe', 'Dan weet de app welke treinen bij je horen.', '<button type="button" class="btn primary" data-goto="trajecten">Naar trajecten</button>');
  if (!P.ingevuld(state.rooster)) return geenLes('Vul je lesrooster in', 'Dan kiest de app per dag je trein, met tijd om van het station naar school te komen.', roosterKnop);

  let keuze;
  if (weergave.dag) keuze = { dag: weergave.dag, les: P.lesOp(state.rooster, weergave.dag) };
  else {
    keuze = P.volgendeLes(state.rooster, nu);
    const thuis = onthoud.dag === P.isoDag(nu) && onthoud.terug && nu >= parseDate(onthoud.terug.aArr);
    if (keuze && zelfdeDag(keuze.dag, nu) && nu > keuze.les.eind && (thuis || nu - keuze.les.eind > 3 * UUR)) keuze = P.volgendeLes(state.rooster, P.plusDagen(nu, 1));
  }
  if (!keuze) return geenLes('Geen les gevonden', 'De komende tien weken staat er geen les in je rooster.', roosterKnop);
  if (!keuze.les) return geenLes('Geen les', 'Voor deze dag staat er niets in je rooster.', '<button type="button" class="btn secondary" data-lestijd>Lestijd toevoegen</button>', datumLang(keuze.dag));
  if (!state.apiKey) {
    leeg(datumLang(keuze.dag), `Les van ${tijd(keuze.les.start)} tot ${tijd(keuze.les.eind)}`, 'Je treinen verschijnen zodra je een NS API-sleutel hebt ingevuld.');
    zij.innerHTML = '';
    return;
  }

  if (!laatste || !zelfdeDag(laatste.plan.dag, keuze.dag)) {
    leeg(datumLang(keuze.dag), 'Je treinen opzoeken', '');
    $('#dag-lijn').innerHTML = skeleton(); zij.innerHTML = '';
  }
  const vandaag = zelfdeDag(keuze.dag, nu);
  let plan; let storingen = { route: [], overig: [] };
  try {
    [plan, storingen] = await Promise.all([planDag(keuze.dag, keuze.les, nu), vandaag ? haalStoringen([routes.heen, routes.terug]) : storingen]);
  } catch (e) {
    if (mijn !== ronde) return;
    leeg(datumLang(keuze.dag), 'Je treinen zijn niet op te halen', e.message);
    zij.innerHTML = '';
    return;
  }
  if (mijn !== ronde) return;
  laatste = { plan, storingen };
  tekenDag();
  if (vandaag || !weergave.dag) zetWidget(nu, { [P.isoDag(plan.dag)]: { heen: plan.heen?.keus, terug: plan.terug?.keus, om: +nu } });
  const terugEerst = vandaag && (nu >= keuze.les.start || !plan.heen);
  const heenLijst = terugEerst ? '' : andereTreinen(`Andere treinen naar ${esc(routes.heen.naar.naam)}`, plan.heen, nu, keuze.les);
  const terugLijst = andereTreinen(`Andere treinen naar ${esc(routes.terug.naar.naam)}`, plan.terug, nu);
  const vast = storingen.route.map(disruptionRow).join('');
  const meer = storingen.overig.length ? `<details class="other"><summary>${storingen.overig.length} andere melding${storingen.overig.length > 1 ? 'en' : ''} rond je stations</summary>${storingen.overig.map(disruptionRow).join('')}</details>` : '';
  const open = new Set($$('.trip details[open]').map((d) => d.closest('.trip').dataset.key));
  zij.innerHTML = `${vast}${heenLijst}${terugLijst}${meer}<div id="dag-rest"></div>`;
  $$('.trip', zij).forEach((li) => { if (open.has(li.dataset.key)) li.querySelector('details').open = true; });

  if (vandaag) {
    for (const [t, k] of [[routes.heen, terugEerst ? null : plan.heen], [routes.terug, plan.terug]]) {
      if (k && t.actief && inWindow(t, nu)) maybeNotify(t, samen(k.treinen, k.keus ? [k.keus] : []), storingen.route, k.keus?.key);
    }
  }
  // Op een andere dag dan vandaag staan alle trajecten eronder, want dan toont de daglijn geen treinen van nu.
  const rest = vandaag ? actief.filter((t) => !zelfdeRoute(t, routes.heen) && !zelfdeRoute(t, routes.terug)) : weergave.dag ? [] : actief;
  if (rest.length) {
    const html = await trajectKaarten(rest);
    if (mijn === ronde && $('#dag-rest')) $('#dag-rest').innerHTML = `<h2>${vandaag ? 'Andere trajecten' : 'Treinen van nu'}</h2><div class="stack">${html}</div>`;
  }
}

/* ---------- week ---------- */
async function toonWeek(mijn) {
  laatste = null;
  const nu = new Date();
  const r = state.rooster;
  const start = P.plusDagen(P.maandagVan(nu), 7 * (weergave.week + (nu.getDay() % 6 === 0 ? 1 : 0)));
  const dagen = [0, 1, 2, 3, 4, 5, 6].map((i) => P.plusDagen(start, i)).filter((d, i) => i < 5 || P.lesOp(r, d));
  const kort = (d) => d.toLocaleDateString('nl-NL', { day: 'numeric', month: 'long' });
  const datum = `${kort(start)} t/m ${kort(dagen.at(-1))}`;
  if (!P.ingevuld(r) || !lesRoutes()) { leeg(datum, 'Vul je lesrooster in', 'Dan zie je hier per dag je les en je treinen.', roosterKnop); $('#dag-zij').innerHTML = ''; return; }

  const teken = (rijen, titel, tekst) => {
    const b = bereik(rijen.filter((x) => x.les));
    zetKop(datum, titel, tekst, '');
    $('#dag-zij').innerHTML = '';
    $('#dag-lijn').innerHTML = `${as(b)}<ul class="week">${rijen.map((x) => `<li><button type="button" data-dag="${P.isoDag(x.dag)}">
      <b>${x.dag.toLocaleDateString('nl-NL', { weekday: 'short' })} ${x.dag.getDate()}</b><span class="week-tekst${x.let ? ' let' : ''}">${esc(x.tekst)}</span>
      ${x.les ? balk(x, b, zelfdeDag(x.dag, nu) && nu) : '<div class="balk"><div class="balk-in"></div></div>'}</button></li>`).join('')}</ul>`;
  };
  const basis = dagen.map((dag) => { const les = P.lesOp(r, dag); return { dag, les, tekst: les ? `Les ${tijd(les.start)} tot ${tijd(les.eind)}` : 'Geen les' }; });
  const lesdagen = basis.filter((x) => x.les).length;
  if (!state.apiKey || !lesdagen) { teken(basis, lesdagen ? 'Je lesweek' : 'Geen les deze week', ''); return; }
  teken(basis, 'Je week opzoeken', '');

  let fouten = 0;
  const rijen = await Promise.all(basis.map(async (x) => {
    const voorbij = x.les && x.les.eind < nu;
    if (!x.les || voorbij) return x;
    try {
      const plan = await planDag(x.dag, x.les, nu, zelfdeDag(x.dag, nu) ? 60e3 : 10 * 60e3);
      const { heen, terug } = plan;
      const mis = P.letOp(heen) ? heen : P.letOp(terug) ? terug : null;
      const wat = mis && (mis.gepland && watIsEr(mis.gepland)) || (mis?.keus && watIsEr(mis.keus));
      const neem = mis?.keus && mis.gepland?.key !== mis.keus.key ? `, neem ${deTrein(mis.keus)}` : '';
      const tekst = heen?.over < 0 ? `${min(-heen.over)} te laat, met ${deTrein(heen.keus)}`
        : mis && !mis.keus ? 'Geen trein gevonden'
        : wat ? `${wat}${neem}`
        : [heen?.keus && `${tijd(heen.keus.pDep)} heen`, terug?.keus && `${tijd(terug.keus.pDep)} terug`].filter(Boolean).join(', ');
      return { ...plan, tekst, let: !!(wat || heen?.over < 0 || (mis && !mis.keus)) };
    } catch { fouten++; return { ...x, tekst: 'Treinen niet op te halen' }; }
  }));
  if (mijn !== ronde) return;
  const n = rijen.filter((x) => x.let).length;
  teken(rijen, n ? `${TELWOORD[n]} dag${n > 1 ? 'en' : ''} om op te letten` : fouten ? 'Je lesweek' : 'Je week loopt volgens plan', '');
}

$('#dag-week').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  Object.assign(weergave, { soort: b.dataset.soort, dag: null, week: 0 });
  laatste = null;
  refreshLive();
});
$('#week-nav').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  weergave.week = Math.max(0, weergave.week + Number(b.dataset.stap));
  refreshLive();
});
$('#dag-lijn').addEventListener('click', (e) => {
  const d = e.target.closest('[data-dag]');
  if (d) {
    const [j, m, dd] = d.dataset.dag.split('-').map(Number);
    const dag = new Date(j, m - 1, dd);
    Object.assign(weergave, { soort: 'dag', dag: zelfdeDag(dag, new Date()) ? null : dag });
    window.scrollTo({ top: 0 });
    refreshLive();
  }
  if (e.target.closest('[data-lestijd]')) openLes(laatste?.plan.dag || weergave.dag || new Date(), true);
});

/* ---------- lesrooster ---------- */
function renderRooster() {
  const r = state.rooster;
  const routes = lesRoutes();
  const dagen = DAG_VOLGORDE.filter((d) => (d > 0 && d < 6) || r.dagen[d]);
  const b = bereik(Object.values(r.dagen).map((l) => ({ les: { start: new Date(`2027-01-11T${l.start}`), eind: new Date(`2027-01-11T${l.eind}`) } })));
  $('#rooster-lijst').innerHTML = dagen.map((d) => {
    const l = r.dagen[d];
    const strook = l ? `<i class="les" style="left:${((toMin(l.start) - b[0]) / (b[1] - b[0])) * 100}%;width:${((toMin(l.eind) - toMin(l.start)) / (b[1] - b[0])) * 100}%"></i>` : '';
    return `<button type="button" class="rooster-rij" data-weekdag="${d}" aria-label="${DAG_LANG[d]}, ${l ? `les ${l.start} tot ${l.eind}` : 'geen les'}, wijzigen"><b>${DAGEN[d]}</b><span class="balk"><span class="balk-in">${strook}</span></span><span>${l ? `${l.start} – ${l.eind}` : 'geen les'}</span>${icon('chevron')}</button>`;
  }).join('');
  renderAgenda();
  const f = $('#rooster-form');
  f.heen.innerHTML = state.trajecten.map((t) => `<option value="${esc(t.id)}">${esc(t.van.naam)} naar ${esc(t.naar.naam)}</option>`).join('');
  f.heen.value = routes?.heen.id || '';
  for (const k of ['huis', 'naarLes', 'naarStation', 'marge']) f[k].value = r[k];
  const vandaag = P.isoDag(new Date());
  const los = Object.entries(r.uitzonderingen).filter(([d]) => d >= vandaag).sort();
  $('#rooster-los').innerHTML = los.length ? `<h3>Afwijkende dagen</h3>${los.map(([d, l]) => `<div class="los-rij"><span><b>${esc(datumLang(new Date(`${d}T12:00`)))}</b><br>${l === 'vrij' ? 'Geen les' : `${l.start} – ${l.eind}`}</span><button type="button" class="btn ghost" data-los="${d}">Herstellen</button></div>`).join('')}` : '';
}
function bewaarRooster(wijziging) {
  const vandaag = P.isoDag(new Date());
  const r = { ...state.rooster, ...wijziging };
  // oude uitzonderingen opruimen
  r.uitzonderingen = Object.fromEntries(Object.entries(r.uitzonderingen).filter(([d]) => d >= vandaag));
  state.rooster = P.schoon(r);
  saveState();
  renderRooster();
}
$('#rooster-form').addEventListener('submit', (e) => e.preventDefault());
$('#rooster-form').addEventListener('change', (e) => {
  bewaarRooster({ [e.target.name]: e.target.value });
  renderTrajecten();
  toast('Opgeslagen');
});
$('#rooster-lijst').addEventListener('click', (e) => {
  const b = e.target.closest('[data-weekdag]');
  if (!b) return;
  const d = Number(b.dataset.weekdag);
  openLes(P.plusDagen(new Date(), (d - new Date().getDay() + 7) % 7), false);
});
$('#rooster-los').addEventListener('click', (e) => {
  const b = e.target.closest('[data-los]');
  if (!b) return;
  const uitzonderingen = { ...state.rooster.uitzonderingen };
  delete uitzonderingen[b.dataset.los];
  bewaarRooster({ uitzonderingen });
});

/* ---------- lesrooster uit een agenda ---------- */
const kortDag = (d) => new Date(`${d}T12:00`).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long' });
function renderAgenda() {
  const a = state.rooster.agenda;
  $('#agenda-link-rij').classList.toggle('hidden', !ANDROID);
  $('#agenda-toestel').classList.toggle('hidden', !ANDROID);
  $('#agenda-toestel small').textContent = a?.toestel ? `Je volgt ${a.toestel.naam}` : 'Een agenda op je telefoon, met alleen leesrecht';
  $('#agenda-link').value = a?.link || '';
  $('#agenda-uitleg').textContent = a ? `Je agenda geldt van ${kortDag(a.van)} t/m ${kortDag(a.tot)}. Voor andere dagen geldt het weekrooster hieronder.` : 'Lees je lesrooster in, of vul hieronder per weekdag je lestijd in.';
  if (!a) { $('#agenda-stand').innerHTML = ''; return; }
  const namen = new Map();
  for (const i of a.items) namen.set(i.naam, (namen.get(i.naam) || 0) + 1);
  const open = $('#agenda-stand details')?.open ? ' open' : '';
  $('#agenda-stand').innerHTML = `<p class="hint${a.fout ? ' let' : ''}">${a.fout ? 'Bijwerken is niet gelukt. Dit is de versie' : 'Ingelezen'} van ${new Date(a.gelezen).toLocaleString('nl-NL', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}.</p>
    <details class="agenda-namen"${open}><summary>Welke afspraken tellen mee (${namen.size - a.uit.filter((n) => namen.has(n)).length} van ${namen.size})</summary>
    ${[...namen].map(([n, x]) => `<label><input type="checkbox" value="${esc(n)}"${a.uit.includes(n) ? '' : ' checked'}><span>${esc(n)}</span><small>${x}×</small></label>`).join('')}</details>
    <button type="button" class="btn ghost" id="agenda-weg">Agenda verwijderen</button>`;
}
/** Slaat een gelezen agenda op. Is het een nieuwe versie van dezelfde agenda, dan volgt een melding over gewijzigde lestijden. */
function neemAgenda(gelezen, bron, { link = '', toestel = null } = {}) {
  const vorige = state.rooster;
  const uit = vorige.agenda?.uit || [];
  bewaarRooster({ agenda: { ...gelezen, uit, bron, link, toestel, gelezen: Date.now() } });
  renderTrajecten();
  const zelfde = vorige.agenda && (link ? vorige.agenda.link === link : toestel && vorige.agenda.toestel?.id === toestel.id);
  const m = state.settings.meldingen;
  const bericht = zelfde && ANDROID && m.aan && m.rooster && OVMeldingen.roosterMelding(P.wijzigingen(vorige, state.rooster, new Date()));
  if (bericht) window.OVAndroid.meld(bericht.soort, bericht.titel, bericht.tekst);
}
$('#agenda-bestand').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    neemAgenda(OVAgenda.lees(await f.text()), f.name);
    toast('Lesrooster ingelezen');
  } catch (err) { toast(err.message); }
});
// Alleen in de Android-app: een webpagina mag een agenda op een andere site niet ophalen.
async function haalAgenda(link) {
  const res = await fetch(`/agenda?${encodeURIComponent(link)}`);
  if (!res.ok) throw new Error('De agendalink is niet op te halen.');
  neemAgenda(OVAgenda.lees(await res.text()), 'link', { link });
}
// Google Agenda en andere agenda's die op de telefoon staan. De app leest ze via Android; daar is geen Google-inlog voor nodig.
function haalToestel(toestel) {
  const lijst = window.OVAndroid.agendaItems(toestel.id);
  if (!lijst) throw new Error('De agenda op je telefoon is niet te lezen.');
  neemAgenda(OVAgenda.uitToestel(JSON.parse(lijst)), 'toestel', { toestel });
}
$('#agenda-toestel').addEventListener('click', () => window.OVAndroid.vraagAgenda());
function toonAgendas() {
  let lijst = [];
  try { lijst = JSON.parse(window.OVAndroid.agendas()); } catch { /* leeg */ }
  const el = $('#agenda-keuze');
  el.classList.remove('hidden');
  el.innerHTML = lijst.length
    ? `<p class="hint">Welke agenda bevat je lessen?</p>${lijst.map((a) => `<button type="button" class="row-item action" data-agenda="${esc(a.id)}" data-naam="${esc(a.naam)}"><span><b>${esc(a.naam || 'Zonder naam')}</b>${a.account && a.account !== a.naam ? `<small>${esc(a.account)}</small>` : ''}</span>${icon('chevron')}</button>`).join('')}`
    : '<p class="hint">Er staan geen agenda\'s op je telefoon. Voeg je Google-account toe bij de instellingen van Android, of volg de agendalink hieronder.</p>';
}
$('#agenda-keuze').addEventListener('click', (e) => {
  const b = e.target.closest('[data-agenda]');
  if (!b) return;
  try {
    haalToestel({ id: b.dataset.agenda, naam: b.dataset.naam });
    $('#agenda-keuze').classList.add('hidden');
    toast('Lesrooster ingelezen');
  } catch (err) { toast(`${err.message} Staat synchroniseren voor deze agenda aan?`, null, 6000); }
});
$('#agenda-link-rij').addEventListener('submit', async (e) => {
  e.preventDefault();
  const link = $('#agenda-link').value.trim().replace(/^webcals?:\/\//i, 'https://');
  if (!/^https:\/\/[^/\s]+\/\S*$/.test(link)) { toast('Plak een agendalink die begint met https:// of webcal://'); return; }
  const knop = $('#agenda-link-rij button');
  knop.disabled = true;
  try { await haalAgenda(link); toast('Lesrooster ingelezen'); } catch (err) { toast(err.message); }
  knop.disabled = false;
});
async function werkAgendaBij(naUren = 6) {
  const a = state.rooster.agenda;
  if (!ANDROID || !(a?.link || a?.toestel) || Date.now() - a.gelezen < (a.link ? naUren : 0.1) * UUR) return;
  try { if (a.link) await haalAgenda(a.link); else haalToestel(a.toestel); } catch {
    if (state.rooster.agenda) bewaarRooster({ agenda: { ...state.rooster.agenda, fout: true } });
    return;
  }
  if (!ACHTER && $('#tab-live').classList.contains('active')) refreshLive();
}
$('#agenda-stand').addEventListener('change', (e) => {
  const uit = $$('input:not(:checked)', $('#agenda-stand')).map((i) => i.value);
  bewaarRooster({ agenda: { ...state.rooster.agenda, uit } });
});
$('#agenda-stand').addEventListener('click', (e) => {
  if (e.target.id !== 'agenda-weg') return;
  const { agenda } = state.rooster;
  bewaarRooster({ agenda: null });
  toast('Agenda verwijderd', { label: 'Ongedaan maken', fn: () => bewaarRooster({ agenda }) });
});

const lesBlad = $('#les-blad');
const lesForm = $('#les-form');
let lesDag = null;
function openLes(dag, perDatum) {
  lesDag = dag;
  const r = state.rooster;
  const l = perDatum ? P.lestijd(r, dag) : r.dagen[dag.getDay()];
  const nieuw = !l;
  $('#les-kop').textContent = perDatum ? datumLang(dag) : `Elke ${DAG_LANG[dag.getDay()]}`;
  $('#les-bereik').classList.toggle('hidden', !perDatum || P.inAgenda(r, dag)); // de agenda gaat voor het weekrooster
  $('#les-elke').textContent = `Elke ${DAG_LANG[dag.getDay()]}`;
  lesForm.bereik.value = perDatum ? 'dag' : 'week';
  lesForm.les.checked = perDatum ? !nieuw : true;
  lesForm.start.value = nieuw ? '09:00' : l.start;
  lesForm.eind.value = nieuw ? '15:00' : l.eind;
  lesVelden();
  lesBlad.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  setTimeout(() => lesForm.les.focus(), 50);
}
const lesVelden = () => $('#les-tijden').classList.toggle('hidden', !lesForm.les.checked);
function sluitLes() { lesBlad.classList.add('hidden'); document.body.style.overflow = ''; }
lesForm.les.addEventListener('change', lesVelden);
$$('[data-sluit]', lesBlad).forEach((b) => b.addEventListener('click', sluitLes));
lesBlad.addEventListener('click', (e) => { if (e.target === lesBlad) sluitLes(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !lesBlad.classList.contains('hidden')) sluitLes(); });
lesForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const les = lesForm.les.checked ? { start: lesForm.start.value, eind: lesForm.eind.value } : null;
  if (les && !(les.start < les.eind)) { toast('Het einde moet later zijn dan het begin'); return; }
  const iso = P.isoDag(lesDag);
  const r = state.rooster;
  const uitzonderingen = { ...r.uitzonderingen };
  const dagen = { ...r.dagen };
  if (lesForm.bereik.value === 'dag') uitzonderingen[iso] = les || 'vrij';
  else {
    if (les) dagen[lesDag.getDay()] = les; else delete dagen[lesDag.getDay()];
    if (!$('#les-bereik').classList.contains('hidden')) delete uitzonderingen[iso];
  }
  bewaarRooster({ dagen, uitzonderingen });
  sluitLes();
  toast('Rooster opgeslagen');
  if ($('#tab-live').classList.contains('active')) refreshLive(); else renderTrajecten();
});

/* ---------- updates van de Android-app ---------- */
const [appCode, appNaam] = ANDROID ? window.OVAndroid.versie().split('|') : [];
let nieuweVersie = null;
const UPDATE_TEKST = {
  toestemming: 'Zet "Toestaan van deze bron" aan, ga terug en kies opnieuw Bijwerken.',
  ophalen: 'Nieuwe versie ophalen',
  bevestigen: 'Bevestig de update in het venster van Android. Open de app daarna opnieuw.',
  afgebroken: 'De update is niet geïnstalleerd.',
  'past-niet': 'Android weigert deze update. Je hebt een app met een andere handtekening.',
  mislukt: 'Bijwerken is niet gelukt. Probeer het later opnieuw.',
};
window.ovUpdate = (stand) => {
  $('#versie-uitleg').textContent = UPDATE_TEKST[stand] || '';
  $('#btn-update').disabled = stand === 'ophalen';
  if (stand !== 'ophalen') toast(UPDATE_TEKST[stand], null, 6000);
};
const werkAppBij = () => window.OVAndroid.werkBij(nieuweVersie.sha256);
async function zoekUpdate(zelf) {
  if (!ANDROID) return;
  let vorige = 0;
  try { vorige = Number(localStorage.getItem('ovtool.update')) || 0; } catch { /* geen opslag */ }
  if (!zelf && Date.now() - vorige < 24 * UUR) return;
  try {
    const res = await fetch('/update');
    if (!res.ok && res.status !== 404) throw new Error();
    const v = res.ok ? await res.json() : { code: 0 };
    try { localStorage.setItem('ovtool.update', Date.now()); } catch { /* geen opslag */ }
    nieuweVersie = Number(v.code) > Number(appCode) && /^[0-9a-f]{64}$/.test(v.sha256) ? v : null;
  } catch {
    if (zelf) $('#versie-uitleg').textContent = 'Zoeken is niet gelukt. Controleer je internetverbinding.';
    return;
  }
  $('#btn-update').textContent = nieuweVersie ? 'Bijwerken' : 'Zoeken';
  $('#btn-update').className = `btn ${nieuweVersie ? 'primary' : 'secondary'}`;
  $('#versie-uitleg').textContent = nieuweVersie ? `Versie ${nieuweVersie.versie} is beschikbaar. ${nieuweVersie.nieuw || ''}` : 'Dit is de nieuwste versie';
  if (nieuweVersie && !zelf) toast(`Versie ${nieuweVersie.versie} is beschikbaar`, { label: 'Bijwerken', fn: werkAppBij });
}
if (ANDROID) {
  $('#app-versie').classList.remove('hidden');
  $('#versie-nu').textContent = `Versie ${appNaam}`;
  $('#btn-update').addEventListener('click', () => (nieuweVersie ? werkAppBij() : zoekUpdate(true)));
}

feedback($('#feedback'), { id: 'ov-tool', version: ANDROID ? `Android ${appNaam}` : '', heading: 'h2' });

/* ---------- meldingen en controles van de Android-app ---------- */
/** Laat Android controleren zolang er iets te controleren is: treinen en rooster, of je reisgeschiedenis. */
let gemeldeStand = '';
function zetAchtergrond() {
  if (!ANDROID || ACHTER) return;
  const { gelezen, ...agenda } = state.rooster.agenda || {};
  // Alleen als hierin iets verandert, moet Android de wekkers opnieuw bepalen.
  const stand = JSON.stringify([state.apiKey, state.trajecten, { ...state.rooster, agenda }, state.settings.meldingen, state.settings.ophalen, !!kaart.gekoppeld, !!kaart.inloggen]);
  const anders = !!gemeldeStand && stand !== gemeldeStand;
  gemeldeStand = stand;
  window.OVAndroid.achtergrond(state.settings.meldingen.aan || kaartWanneer() !== null || window.OVAndroid.widgets(), anders);
}
function renderMeldingen() {
  $('#app-meldingen').classList.toggle('hidden', !ANDROID);
  if (!ANDROID) return;
  $('#widget-zet').classList.toggle('hidden', !window.OVAndroid.kanWidget() || window.OVAndroid.widgets());
  const m = state.settings.meldingen;
  const [mag, accu, laatst, volgende] = window.OVAndroid.meldStand().split('|');
  const uur = (t) => new Date(Number(t)).toLocaleString('nl-NL', { weekday: 'long', hour: '2-digit', minute: '2-digit' });
  for (const k of ['aan', 'vertrek', 'vertraging', 'rooster']) $(`#meld-${k}`).checked = !!m[k];
  $('#meld-soorten').classList.toggle('hidden', !m.aan);
  $('#meld-accu').classList.toggle('hidden', !m.aan || accu === 'true');
  $('#meld-uitleg').textContent = m.aan && mag !== 'true' ? 'Android houdt meldingen van OV-tool tegen. Zet ze aan bij de instellingen van je telefoon.'
    : m.aan && !P.ingevuld(state.rooster) ? 'Vul eerst je lesrooster in bij Trajecten. Zonder lestijden weet de app niet wanneer je weg moet.'
    : m.aan && !state.apiKey ? 'Vul eerst je NS API-sleutel in.'
    : m.aan && Number(volgende) ? `${Number(laatst) ? `Laatste controle ${uur(laatst)}. ` : ''}Volgende controle ${uur(volgende)}.`
    : 'Ook als de app dicht is';
}
$('#app-meldingen').addEventListener('change', (e) => {
  const k = e.target.id.replace('meld-', '');
  if (k === 'aan' && e.target.checked) { window.OVAndroid.vraagMeldingen(); return; }
  state.settings.meldingen[k] = e.target.checked;
  saveState(); zetAchtergrond(); renderMeldingen();
});
$('#widget-zet').addEventListener('click', () => window.OVAndroid.zetWidget());
$('#meld-accu').addEventListener('click', () => window.OVAndroid.vraagAccu());
$('#meld-test').addEventListener('click', () => window.OVAndroid.meld('test', 'Testmelding van OV-tool', 'Zo ziet een melding eruit.'));
// Android heeft antwoord op een vraag om toestemming.
window.ovRecht = (wat, ja) => {
  const zelf = { label: 'Instellingen', fn: () => window.OVAndroid.appInstellingen() };
  if (wat === 'agenda') { if (ja) toonAgendas(); else toast('OV-tool mag je agenda niet lezen.', zelf); return; }
  state.settings.meldingen.aan = ja;
  saveState(); zetAchtergrond(); renderMeldingen();
  if (!ja) toast('OV-tool mag geen meldingen tonen.', zelf);
};

const MELD_KEY = 'ovtool.meld.v1'; // { dag, heen, terug, let-heen, let-terug, fout, verwacht: { dag, heen, terug } }
const binnen = (belofte, sec) => Promise.race([belofte, new Promise((_, nee) => setTimeout(() => nee(new Error('te laat')), sec * 1000))]);

// Bekende treinen gelden alleen voor dezelfde dag, lestijd, route en reistijden.
const pastBij = (dag, les) => JSON.stringify([P.isoDag(dag), les, Object.values(lesRoutes() || {}).map((t) => [t.van.code, t.naar.code]), ['huis', 'naarLes', 'naarStation', 'marge'].map((k) => state.rooster[k])]);
const meldGeheugen = () => { try { return JSON.parse(localStorage.getItem(MELD_KEY)) || {}; } catch { return {}; } };

/** Geeft de widget op het startscherm de komende treinen. treinen: { datum: { heen, terug, om } } met wat nu bekend is. */
function zetWidget(nu, treinen, mislukt = false) {
  if (!ANDROID || !window.OVAndroid.widgets()) return;
  const routes = lesRoutes();
  let beelden;
  if (!state.apiKey) beelden = OVWidget.los(nu, 'Je volgende trein', 'Vul in de app eerst je NS API-sleutel in');
  else if (!routes || !P.ingevuld(state.rooster)) beelden = OVWidget.los(nu, 'Je volgende trein', 'Vul in de app eerst je lesrooster in');
  else {
    const { verwacht } = meldGeheugen();
    const vandaag = P.lesOp(state.rooster, nu);
    const dagen = [vandaag && { dag: nu, les: vandaag }, P.volgendeLes(state.rooster, P.plusDagen(nu, 1))].filter(Boolean)
      .map(({ dag, les }) => ({ dag, les, ...(verwacht?.past === pastBij(dag, les) ? { heen: verwacht.heen, terug: verwacht.terug, om: verwacht.om } : {}), ...treinen[P.isoDag(dag)] }));
    beelden = OVWidget.beelden({ nu, dagen, r: state.rooster, naar: { heen: routes.heen.naar.naam, terug: routes.terug.naar.naam } });
  }
  window.OVAndroid.widget(JSON.stringify({ mislukt, beelden }));
}

/** Eén controle terwijl de app dicht is. Geeft { stipt, soepel }: wanneer de telefoon gewekt moet worden (of 0), en vanaf
 *  wanneer het onderhoud mag gebeuren. Dat laatste wekt de telefoon niet, maar wacht tot die toch al wakker is. */
async function controleer(nu = new Date()) {
  const m = state.settings.meldingen;
  const onderhoud = window.OVAndroid.onderhoud();
  const zuinig = window.OVAndroid.zuinig();
  const soepel = [+nu + 24 * UUR];
  let stipt = 0;
  let vandaagTreinen = {};
  let mislukt = false;
  const widget = window.OVAndroid.widgets();
  const dwing = window.OVAndroid.vers(); // zelf op bijwerken getikt in de widget
  if (m.aan || widget) {
    // Alleen een widget: dezelfde momenten, maar zonder meldingen en zonder de telefoon te wekken.
    const keuzes = m.aan ? m : { vertrek: false, vertraging: true };
    const { verwacht: bekend, ...geheugen } = meldGeheugen();
    const past = pastBij;
    const van = (dag, les) => (les && bekend?.past === past(dag, les) ? bekend : null);
    const fase = () => { const les = P.lesOp(state.rooster, nu); return { les, wat: OVMeldingen.nodig({ nu, les, verwacht: van(nu, les), r: state.rooster, dwing }) }; };
    if ((onderhoud || fase().wat === 'heen') && !window.OVAndroid.opVoorgrond()) await binnen(werkAgendaBij(onderhoud ? 6 : 2), 12).catch(() => {});
    if (state.rooster.agenda?.link || state.rooster.agenda?.toestel) soepel.push(Math.max(+nu + UUR, state.rooster.agenda.gelezen + 6 * UUR));
    const routes = lesRoutes();
    if (routes && state.apiKey) {
      const { les, wat } = fase();
      let verwacht = van(nu, les);
      let plan = null;
      if (wat) {
        plan = await binnen(wat === 'heen' ? planHeen(routes.heen, les, nu, true) : planTerug(routes.terug, les, nu, true), 18).then((p) => ({ [wat]: p })).catch(() => null);
      }
      // De widget toont na vertrek meteen de terugreis. Die is meestal de avond ervoor al opgezocht.
      if (widget && les && +nu < +les.eind && !verwacht?.terug && !plan?.terug) {
        const terug = await binnen(planTerug(routes.terug, les, nu, true), 12).catch(() => null);
        if (terug?.keus) verwacht = { ...verwacht, terug: terug.keus };
      }
      // De storingen op het traject zijn alleen nodig om een afwijking uit te leggen.
      const storing = plan && m.aan && m.vertraging && P.letOp(plan[wat]) ? (await binnen(haalStoringen([routes[wat]]), 6).catch(() => ({ route: [] }))).route.find((d) => d.type !== 'MAINTENANCE')?.title : '';
      const uit = OVMeldingen.beslis({ nu, les, plan, verwacht, g: geheugen, r: state.rooster, keuzes, zuinig, reden: (t) => (t ? reden(t, storing) : '') });
      if (m.aan) for (const b of uit.stuur) window.OVAndroid.meld(b.soort, b.titel, b.tekst);
      stipt = uit.volgende || 0;
      let nieuw = les && (verwacht || plan) ? { ...verwacht, past: past(nu, les), ...(plan && { om: +nu }), ...(plan?.[wat]?.keus ? { [wat]: plan[wat].keus } : {}) } : null;
      const later = !stipt && P.volgendeLes(state.rooster, P.plusDagen(nu, 1));
      if (later) {
        // Alvast de treinen van morgen opzoeken scheelt vroege controles, en zonder verbinding komt de melding toch op tijd.
        nieuw = van(later.dag, later.les);
        if ((dwing || !nieuw?.heen) && later.les.start - nu < 36 * UUR) {
          const p = await binnen(planDag(later.dag, later.les, nu), 12).catch(() => null);
          if (p?.heen) nieuw = { past: past(later.dag, later.les), om: +nu, heen: p.heen?.keus, terug: p.terug?.keus };
        }
        stipt = OVMeldingen.eersteControle(later.les, state.rooster, nieuw?.heen, keuzes, zuinig);
        if (!nieuw?.heen) soepel.push(Math.max(+nu + UUR, later.les.start - 30 * UUR));
      }
      try { localStorage.setItem(MELD_KEY, JSON.stringify({ ...(m.aan ? uit.geheugen : geheugen), verwacht: nieuw })); } catch { /* geen opslag */ }
      // Na de laatste controle van vandaag bewaart `nieuw` de treinen van de volgende lesdag; die van vandaag zijn dan alleen hier nog bekend.
      if (les) vandaagTreinen = { [P.isoDag(nu)]: { heen: plan?.heen?.keus || verwacht?.heen, terug: plan?.terug?.keus || verwacht?.terug, om: plan ? +nu : verwacht?.om } };
      mislukt = dwing && !!wat && !plan;
    }
    if (!m.aan) { if (stipt) soepel.push(Math.max(stipt, +nu + 10 * 6e4)); stipt = 0; }
    zetWidget(nu, vandaagTreinen, mislukt);
  }
  const reizen = kaartWanneer();
  if (reizen !== null) soepel.push(Math.max(reizen, +nu + (zuinig ? 2 * UUR : 5 * 6e4)));
  return { stipt: stipt ? Math.max(stipt, +nu + 6e4) : 0, soepel: Math.min(...soepel) };
}
const achterKlaar = () => window.OVAndroid.klaar();
async function achtergrondRonde() {
  const reizen = kaartWanneer();
  const ophalen = reizen !== null && Date.now() >= reizen && window.OVAndroid.onderhoud() && !window.OVAndroid.opVoorgrond() && !window.OVAndroid.zuinig();
  const { stipt, soepel } = await controleer();
  window.OVAndroid.volgende(String(stipt), String(soepel));
  if (ophalen) haalKaart(false); else achterKlaar(); // ophalen eindigt in ovReizen()
}

/* ---------- terugknop van de Android-app ---------- */
window.ovTerug = () => {
  if (!lesBlad.classList.contains('hidden')) { sluitLes(); return true; }
  if (!sheet.classList.contains('hidden')) { closeForm(); return true; }
  if (!$('#tab-live').classList.contains('active') || weergave.soort !== 'dag' || weergave.dag) {
    Object.assign(weergave, { soort: 'dag', dag: null, week: 0 });
    showTab('live');
    return true;
  }
  return false;
};

/* ---------- start ---------- */
if (ACHTER) achtergrondRonde();
else {
  // Alleen zolang het scherm te zien is; op de achtergrond loopt er geen klok.
  let tekenaar;
  const klok = () => { clearInterval(tekenaar); if (!document.hidden) tekenaar = setInterval(() => { if (liveVisible()) tekenDag(); }, 30e3); };
  document.addEventListener('visibilitychange', () => { klok(); scheduleRefresh(); });
  klok();
  smal.addEventListener?.('change', () => { if (liveVisible()) refreshLive(); });
  renderBadge();
  scheduleRefresh();
  showTab(state.apiKey ? 'live' : 'instellingen');
  const bijOpenen = () => { werkAgendaBij(); zoekUpdate(); kaartVanzelf(); zetAchtergrond(); renderMeldingen(); };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) bijOpenen(); });
  bijOpenen();
}
