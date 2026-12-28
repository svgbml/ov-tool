'use strict';

/* OV-tool – vaste treintrajecten bewaken via de NS-API.
 * Alles draait in de browser; trajecten en API-sleutel staan in localStorage. */

// In de Android-app (android/app) geeft de app zelf verzoeken door; dan is er geen server nodig.
const ANDROID = !!window.OVAndroid;
// De Android-app laadt deze pagina ook onzichtbaar, om te controleren terwijl de app dicht is (Controle.java).
const ACHTER = ANDROID && location.search === '?achtergrond';
const API_BASE = ANDROID ? `${location.origin}/ns` : 'https://gateway.apiportal.ns.nl';
const STORE_KEY = 'ovtool.v1';
// Cloudflare Worker die op de achtergrond controleert en pushmeldingen stuurt.
const WORKER_ORIGIN = 'https://ov-tool.__CF_SUBDOMAIN__.workers.dev';
const WORKER_API = ANDROID || /\.workers\.dev$|^localhost$|^127\./.test(location.hostname) ? location.origin : WORKER_ORIGIN;
const DAGEN = ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'];
const DAG_VOLGORDE = [1, 2, 3, 4, 5, 6, 0];
const DAG_LANG = ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'];
const P = globalThis.OVPlanning;

/* ---------- helpers ---------- */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const uid = () => Math.random().toString(36).slice(2, 10);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const hhmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const toMin = (s) => { const [h, m] = String(s).split(':').map(Number); return h * 60 + (m || 0); };
const minOfDay = (d) => d.getHours() * 60 + d.getMinutes();
const parseDate = (s) => (s ? new Date(s) : null);
const diffMin = (a, b) => (a && b ? Math.round((parseDate(b) - parseDate(a)) / 60000) : 0);

function toNsDateTime(d) {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const oh = pad(Math.floor(Math.abs(off) / 60));
  const om = pad(Math.abs(off) % 60);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00${sign}${oh}:${om}`;
}


/* ---------- state ---------- */
function defaultTrajecten() {
  const basis = { dagen: [1, 2, 3, 4, 5], start: '07:30', eind: '19:00', drempel: 5, actief: true };
  return [
    { id: uid(), naam: 'Tilburg → Breda', van: { code: 'TB', naam: 'Tilburg' }, naar: { code: 'BD', naam: 'Breda' }, ...basis },
    { id: uid(), naam: 'Breda → Tilburg', van: { code: 'BD', naam: 'Breda' }, naar: { code: 'TB', naam: 'Tilburg' }, ...basis },
  ];
}
function defaultState() {
  return { apiKey: '', deviceId: newDeviceId(), push: { enabled: false, synced: '' }, settings: { refreshSec: 120, aantal: 4, notify: false, meldingen: { aan: false, vertrek: true, vertraging: true, rooster: true }, ophalen: 1, theme: 'daglijn', mode: 'auto', ui: 2 }, rooster: P.schoon(), trajecten: defaultTrajecten() };
}

function newDeviceId() {
  return (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`);
}
let memoryFallback = null;
function loadState() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return defaultState();
    const s = JSON.parse(raw);
    const d = defaultState();
    const settings = { ...d.settings, ...(s.settings || {}), meldingen: { ...d.settings.meldingen, ...(s.settings?.meldingen || {}) } };
    // Sinds het nieuwe ontwerp is Daglijn de standaard; wie op de oude standaard stond gaat één keer mee.
    if (!s.settings?.ui && settings.theme === 'minimal') settings.theme = 'daglijn';
    return { ...d, ...s, rooster: P.schoon(s.rooster), push: { ...d.push, ...(s.push || {}) }, settings, trajecten: Array.isArray(s.trajecten) ? s.trajecten : d.trajecten };
  } catch {
    return memoryFallback || defaultState();
  }
}
function saveState() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
  catch { memoryFallback = structuredClone(state); }
  if (typeof schedulePushSync === 'function') schedulePushSync();
  if (typeof zetAchtergrond === 'function') zetAchtergrond();
}
let state = loadState();
// De controle op de achtergrond kan intussen een nieuw rooster of nieuwe reizen hebben opgeslagen.
document.addEventListener('visibilitychange', () => { if (ANDROID && !document.hidden) herlaad(); });
function herlaad() { state = loadState(); laadDag(); laadTerug(); }

/* ---------- NS API ---------- */
class ApiError extends Error {
  constructor(msg, code) { super(msg); this.code = code; }
}
async function api(path, params = {}) {
  if (!state.apiKey) throw new ApiError('Geen API-sleutel ingesteld', 'nokey');
  const url = new URL(API_BASE + path);
  Object.entries(params).forEach(([k, v]) => v !== undefined && url.searchParams.set(k, v));
  let res;
  try {
    res = await fetch(url, { headers: { 'Ocp-Apim-Subscription-Key': state.apiKey } });
  } catch {
    throw new ApiError('Geen verbinding met de NS-API', 'network');
  }
  if (res.status === 401 || res.status === 403) throw new ApiError(`API-sleutel ongeldig of geen toegang (${res.status})`, 'auth');
  if (res.status === 429) throw new ApiError('Te veel verzoeken (429), probeer het zo opnieuw', 'rate');
  if (!res.ok) throw new ApiError(`NS-API gaf fout ${res.status}`, 'http');
  return res.json();
}

// aankomst: true → 'when' is de gewenste aankomsttijd in plaats van de vertrektijd
const getTrips = (t, when, aankomst) =>
  api('/reisinformatie-api/api/v3/trips', {
    fromStation: t.van.code, toStation: t.naar.code, dateTime: toNsDateTime(when), lang: 'nl', searchForArrival: aankomst ? 'true' : undefined,
  }).then((r) => r.trips || []);

async function getStationDisruptions(code) {
  const r = await api(`/disruptions/v3/station/${encodeURIComponent(code)}`);
  return Array.isArray(r) ? r : (r.payload || r.disruptions || []);
}

async function searchStations(q) {
  const r = await api('/nsapp-stations/v3', { q, limit: 8 });
  const list = Array.isArray(r) ? r : (r.payload || []);
  return list.map((s) => ({
    code: s.id?.code || s.code || s.stationCode || '',
    naam: s.names?.long || s.names?.medium || s.namen?.lang || s.name || '',
  })).filter((s) => s.code && s.naam);
}

/* ---------- analyse ---------- */
const STATUS_LABEL = {
  NORMAL: 'Op tijd',
  CANCELLED: 'Rijdt niet',
  CHANGE_NOT_POSSIBLE: 'Overstap niet mogelijk',
  CHANGE_COULD_BE_POSSIBLE: 'Overstap misschien mogelijk',
  ALTERNATIVE_TRANSPORT: 'Vervangend vervoer',
  DISRUPTION: 'Storing',
  MAINTENANCE: 'Werkzaamheden',
  UNCERTAIN: 'Onzeker',
  REPLACEMENT: 'Vervangende trein',
  ADDITIONAL: 'Extra trein',
  SPECIAL: 'Bijzonderheid',
  NOT_OPTIMAL: 'Niet optimaal',
};

function analyseTrip(trip, drempel) {
  const legs = (trip.legs || []).filter((l) => l.travelType !== 'WALK');
  const first = legs[0] || {};
  const last = legs[legs.length - 1] || {};
  const pDep = first.origin?.plannedDateTime;
  const aDep = first.origin?.actualDateTime || pDep;
  const pArr = last.destination?.plannedDateTime;
  const aArr = last.destination?.actualDateTime || pArr;
  const depDelay = diffMin(pDep, aDep);
  const arrDelay = diffMin(pArr, aArr);
  const delay = Math.max(depDelay, arrDelay, 0);
  const status = trip.status || 'NORMAL';
  const cancelled = status === 'CANCELLED' || legs.some((l) => l.cancelled);
  const partCancelled = legs.some((l) => l.partCancelled);

  const msgs = new Set();
  const add = (m) => { const t = typeof m === 'string' ? m : (m?.text || m?.title || m?.message?.text); if (t) msgs.add(t.trim()); };
  add(trip.primaryMessage?.message);
  add(trip.primaryMessage?.title);
  (trip.messages || []).forEach(add);
  legs.forEach((l) => (l.messages || []).forEach(add));

  let sev = 'ok';
  if (cancelled || status === 'CHANGE_NOT_POSSIBLE') sev = 'uitval';
  else if (partCancelled || ['DISRUPTION', 'ALTERNATIVE_TRANSPORT', 'REPLACEMENT'].includes(status)) sev = 'storing';
  else if (delay >= drempel) sev = 'vertraging';

  const products = legs.map((l) => l.product?.shortCategoryName || l.product?.displayName || l.name).filter(Boolean);
  const transfers = trip.transfers ?? Math.max(legs.length - 1, 0);
  const pTrack = first.origin?.plannedTrack;
  const aTrack = first.origin?.actualTrack || pTrack;

  return {
    key: trip.ctxRecon || trip.uid || `${pDep}-${products.join('/')}`,
    pDep, aDep, pArr, aArr, depDelay, arrDelay, delay, status, sev, cancelled,
    msgs: [...msgs], products, transfers, pTrack, aTrack, druk: P.drukte({ ...trip, legs }),
    duur: trip.actualDurationInMinutes ?? trip.plannedDurationInMinutes,
    direction: first.direction,
    legs: legs.map((l) => ({
      product: [l.product?.shortCategoryName || l.product?.displayName, l.product?.number].filter(Boolean).join(' '),
      direction: l.direction,
      cancelled: !!l.cancelled, druk: P.drukte({ legs: [l] }),
      from: { naam: l.origin?.name || '', p: l.origin?.plannedDateTime, a: l.origin?.actualDateTime, track: l.origin?.actualTrack || l.origin?.plannedTrack },
      to: { naam: l.destination?.name || '', p: l.destination?.plannedDateTime, a: l.destination?.actualDateTime, track: l.destination?.actualTrack || l.destination?.plannedTrack },
    })),
  };
}

const DRUKTE = ['', 'rustig', 'gemiddeld druk', 'druk'];
const SEV_ORDER = { ok: 0, vertraging: 1, storing: 2, uitval: 3 };
const worst = (a, b) => (SEV_ORDER[a] >= SEV_ORDER[b] ? a : b);

function disruptionStations(d) {
  const codes = new Set();
  (d.publicationSections || []).forEach((p) => (p.section?.stations || []).forEach((s) => s.stationCode && codes.add(s.stationCode.toUpperCase())));
  return codes;
}
function disruptionOnRoute(d, t) {
  const codes = disruptionStations(d);
  if (!codes.size) return true; // onbekend: tonen
  return codes.has(t.van.code.toUpperCase()) && codes.has(t.naar.code.toUpperCase());
}
function disruptionInfo(d) {
  const ts = (d.timespans || [])[0] || {};
  return {
    id: d.id,
    type: d.type,
    title: d.title || d.titel || 'Melding',
    detail: [ts.situation?.label, ts.cause?.label && `Oorzaak: ${ts.cause.label}`].filter(Boolean).join('. ') || d.description || '',
    duur: d.expectedDuration?.description || '',
    extra: d.summaryAdditionalTravelTime?.label || '',
  };
}

/* ---------- vensters ---------- */
function inWindow(t, d = new Date()) {
  return t.dagen.includes(d.getDay()) && minOfDay(d) >= toMin(t.start) && minOfDay(d) <= toMin(t.eind);
}
function nextWindowStart(t, from = new Date()) {
  for (let i = 0; i < 8; i++) {
    const d = new Date(from);
    d.setDate(d.getDate() + i);
    const [h, m] = t.start.split(':').map(Number);
    d.setHours(h, m, 0, 0);
    if (!t.dagen.includes(d.getDay())) continue;
    if (i === 0 && minOfDay(from) >= toMin(t.start)) continue;
    return d;
  }
  return null;
}
function windowEndFor(t, day) {
  const d = new Date(day);
  const [h, m] = t.eind.split(':').map(Number);
  d.setHours(h, m, 59, 0);
  return d;
}
function dagenTekst(dagen) {
  const s = [...dagen].sort((a, b) => DAG_VOLGORDE.indexOf(a) - DAG_VOLGORDE.indexOf(b));
  const key = s.join(',');
  if (key === '1,2,3,4,5') return 'ma–vr';
  if (key === '1,2,3,4,5,6,0') return 'elke dag';
  if (key === '6,0') return 'weekend';
  return s.map((d) => DAGEN[d]).join(', ') || 'geen dagen';
}
function fmtDay(d) {
  const now = new Date();
  const tomorrow = new Date(now); tomorrow.setDate(now.getDate() + 1);
  if (d.toDateString() === now.toDateString()) return 'vandaag';
  if (d.toDateString() === tomorrow.toDateString()) return 'morgen';
  return d.toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'short' });
}

/* ---------- UI helpers ---------- */
const icon = (id) => `<svg viewBox="0 0 24 24"><use href="#i-${id}"/></svg>`;
const fmtDur = (m) => (m || m === 0 ? `${Math.floor(m / 60)}:${pad(m % 60)}` : '');
const delayTag = (n) => (n > 0 ? `<span class="delay">+${n}</span>` : '');
const defaultNaam = (t) => `${t.van.naam} → ${t.naar.naam}`;

function toast(msg, action, ms = 3200) {
  const el = $('#toast');
  $('#toast-text').textContent = msg;
  const btn = $('#toast-action');
  btn.classList.toggle('hidden', !action);
  btn.onclick = null;
  if (action) {
    btn.textContent = action.label;
    btn.onclick = () => { action.fn(); el.classList.add('hidden'); };
    ms = 6000;
  }
  el.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hidden'), ms);
}

/* ---------- tabs ---------- */
function showTab(name) {
  $$('.nav-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === name);
    if (b.dataset.tab === name) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  $$('.panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${name}`));
  window.scrollTo({ top: 0 });
  if (name === 'live') refreshLive();
  if (name === 'trajecten') renderTrajecten();
  if (name === 'instellingen') { fillSettings(); renderMeldingen(); }
  if (name === 'terug') renderTerug();
}
$$('.nav-btn').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
document.addEventListener('click', (e) => {
  const a = e.target.closest('[data-goto]');
  if (a) { e.preventDefault(); showTab(a.dataset.goto); }
});

/* ---------- REIZEN ---------- */
const notified = new Set();

const STATUS_CHIP = {
  ok: ['ok', 'Rijdt volgens plan'],
  vertraging: ['warn', 'Vertraging'],
  storing: ['bad', 'Storing'],
  uitval: ['bad', 'Uitval'],
};

function cardShell(t, chip, body, notices = '') {
  return `<article class="tcard" data-tid="${esc(t.id)}">
    <div class="tcard-top">
      <div class="tcard-head">
        <div class="route"><span>${esc(t.van.naam)}</span>${icon('arrow')}<span>${esc(t.naar.naam)}</span></div>
        <span class="chip ${chip[0]}">${esc(chip[1])}</span>
      </div>
      <div class="tcard-meta">${t.naam && t.naam !== defaultNaam(t) ? `${esc(t.naam)}, ` : ''}${esc(dagenTekst(t.dagen))} ${esc(t.start)} – ${esc(t.eind)}</div>
    </div>
    ${notices}
    <div class="tcard-body">${body}</div>
  </article>`;
}
const skeleton = () => '<div class="skel"><span></span><span></span></div>'.repeat(3);

async function renderTrajectCard(t, disruptionsFor) {
  const now = new Date();
  const actiefNu = inWindow(t, now);
  const vanaf = actiefNu ? now : nextWindowStart(t, now);
  if (!vanaf) return cardShell(t, ['neutral', 'Geen dagen'], '<p class="empty">Er zijn geen dagen geselecteerd voor dit traject.</p>');
  const eind = windowEndFor(t, vanaf);

  const [trips, dVan, dNaar] = await Promise.all([getTrips(t, vanaf), disruptionsFor(t.van.code), disruptionsFor(t.naar.code)]);

  const analysed = trips
    .map((tr) => analyseTrip(tr, t.drempel))
    .filter((a) => a.pDep && parseDate(a.pDep) <= eind && parseDate(a.aDep) >= new Date(now.getTime() - 60000))
    .slice(0, Number(state.settings.aantal) || 4);

  const seen = new Set();
  const all = [...dVan, ...dNaar].filter((d) => d && d.isActive !== false && !seen.has(d.id) && seen.add(d.id));
  const onRoute = all.filter((d) => disruptionOnRoute(d, t)).map(disruptionInfo);
  const other = all.filter((d) => !disruptionOnRoute(d, t)).map(disruptionInfo);

  let sev = analysed[0]?.sev || 'ok';
  if (onRoute.some((d) => d.type !== 'MAINTENANCE')) sev = worst(sev, 'storing');

  let altKey = null;
  if (analysed[0] && analysed[0].sev !== 'ok') {
    const alt = analysed.slice(1).find((a) => a.sev === 'ok' || (a.sev === 'vertraging' && a.delay < analysed[0].delay));
    if (alt) altKey = alt.key;
  }

  if (actiefNu) maybeNotify(t, analysed, onRoute, altKey);

  const chip = actiefNu ? STATUS_CHIP[sev] : ['neutral', `${fmtDay(vanaf)} ${hhmm(vanaf)}`];
  const intro = actiefNu ? '' : `<p class="tcard-intro">Buiten je tijdvenster, eerste treinen ${esc(fmtDay(vanaf))} vanaf ${esc(t.start)}</p>`;
  const tripsHtml = analysed.length
    ? `<ul class="trips">${analysed.map((a) => tripRow(a, a.key === altKey)).join('')}</ul>`
    : '<p class="empty">Geen treinen meer binnen het venster.</p>';
  const otherHtml = other.length
    ? `<details class="other"><summary>${other.length} andere melding${other.length > 1 ? 'en' : ''} rond ${esc(t.van.naam)} / ${esc(t.naar.naam)}</summary>${other.map(disruptionRow).join('')}</details>`
    : '';

  return cardShell(t, chip, intro + tripsHtml + otherHtml, onRoute.map(disruptionRow).join(''));
}

function legTime(p, a) {
  if (!p) return '';
  return `${hhmm(parseDate(p))}${delayTag(diffMin(p, a))}`;
}

function tripRow(a, isAlt, extra = '') {
  const dep = parseDate(a.pDep);
  const arr = a.pArr ? parseDate(a.pArr) : null;
  const chips = [];
  if (isAlt) chips.push('<span class="chip ok sm">Alternatief</span>');
  if (a.cancelled) chips.push('<span class="chip bad sm">Rijdt niet</span>');
  else if (a.sev === 'uitval' || a.sev === 'storing') chips.push(`<span class="chip bad sm">${esc(STATUS_LABEL[a.status] || 'Storing')}</span>`);

  const trackChanged = a.pTrack && a.aTrack && a.aTrack !== a.pTrack;
  const trackCls = a.aTrack ? (trackChanged ? ' changed' : '') : ' none';
  const msg = a.msgs.length && a.sev !== 'ok'
    ? `<div class="trip-msg">${icon('warn')}<span>${esc(a.msgs.slice(0, 2).join(' · '))}</span></div>` : '';

  const timeline = a.legs.map((l) => `
    <div class="leg${l.cancelled ? ' cancelled' : ''}">
      <div class="stop"><span class="st-time">${legTime(l.from.p, l.from.a)}</span><span class="st-dot"></span><span class="st-name">${esc(l.from.naam)}</span><span class="st-track">${l.from.track ? `spoor ${esc(l.from.track)}` : ''}</span></div>
      <div class="ride"><span></span><span class="st-line"></span><span class="ride-info">${esc(l.product || 'Trein')}${l.direction ? ` richting ${esc(l.direction)}` : ''}${l.cancelled ? ' · rijdt niet' : l.druk && a.legs.length > 1 ? `, ${DRUKTE[l.druk]} verwacht` : ''}</span></div>
      <div class="stop"><span class="st-time">${legTime(l.to.p, l.to.a)}</span><span class="st-dot"></span><span class="st-name">${esc(l.to.naam)}</span><span class="st-track">${l.to.track ? `spoor ${esc(l.to.track)}` : ''}</span></div>
    </div>`).join('<div class="transfer-gap">Overstappen</div>');

  return `<li class="trip sev-${a.sev}${isAlt ? ' alt' : ''}" data-key="${esc(a.key)}">
    <details>
      <summary>
        <div>
          <div class="times${a.cancelled ? ' cancelled' : ''}">
            <span class="t">${hhmm(dep)}</span>${a.cancelled ? '' : delayTag(a.depDelay)}
            <span class="arrow">→</span>
            <span class="t">${arr ? hhmm(arr) : ''}</span>${a.cancelled ? '' : delayTag(a.arrDelay)}
          </div>
          <div class="trip-sub">
            ${icon('clock')}<span>${fmtDur(a.duur)}</span><span class="sep"></span>
            ${icon('transfer')}<span>${a.transfers ? `${a.transfers}×` : 'direct'}</span><span class="sep"></span>
            <span class="product">${esc(a.products.join(', ') || 'Trein')}</span>
            ${a.druk && !a.cancelled ? `<span class="drukte d${a.druk}">${DRUKTE[a.druk]}</span>` : ''}
            ${chips.join('')}${extra}
          </div>
        </div>
        <div class="track${trackCls}"><small>Spoor</small><b>${esc(a.aTrack || '–')}</b></div>
        <svg class="chev" viewBox="0 0 24 24"><use href="#i-chevron"/></svg>
      </summary>
      ${a.legs.length ? `<div class="timeline">${timeline}</div>` : ''}
    </details>
    ${msg}
  </li>`;
}

function disruptionRow(d) {
  const maint = d.type === 'MAINTENANCE';
  const label = maint ? 'Werkzaamheden' : d.type === 'CALAMITY' ? 'Calamiteit' : 'Storing';
  const meta = [d.duur, d.extra].filter(Boolean).join(' · ');
  return `<div class="notice ${maint ? 'warn' : 'bad'}">${icon(maint ? 'tools' : 'warn')}<div>
    <strong>${label}: ${esc(d.title)}</strong>
    ${d.detail ? `<p>${esc(d.detail)}</p>` : ''}
    ${meta ? `<p class="meta">${esc(meta)}</p>` : ''}
  </div></div>`;
}

/* ---------- meldingen ---------- */
async function maybeNotify(t, analysed, onRoute, altKey) {
  if (state.push.enabled || !state.settings.notify || !('Notification' in window) || Notification.permission !== 'granted') return;
  const binnenUur = analysed.filter((a) => parseDate(a.aDep) - Date.now() < 60 * 60000);
  const alt = analysed.find((a) => a.key === altKey);
  for (const a of binnenUur) {
    if (a.sev === 'ok') continue;
    const id = `${t.id}|${a.key}|${a.sev}|${a.delay}`;
    if (notified.has(id)) continue;
    notified.add(id);
    const what = a.cancelled ? 'rijdt niet' : a.sev === 'vertraging' ? `+${a.delay} min vertraging` : (STATUS_LABEL[a.status] || 'storing').toLowerCase();
    let body = `Trein van ${hhmm(parseDate(a.pDep))} ${what}.`;
    if (a.msgs[0]) body += ` ${a.msgs[0]}`;
    if (alt) body += `\nAlternatief: ${hhmm(parseDate(alt.aDep))} (${alt.products.join(' + ')}), aankomst ${hhmm(parseDate(alt.aArr))}.`;
    notify(`${t.naam}: ${what}`, body, id);
  }
  for (const d of onRoute) {
    if (d.type === 'MAINTENANCE') continue;
    const id = `${t.id}|dis|${d.id}`;
    if (notified.has(id)) continue;
    notified.add(id);
    notify(`${t.naam}: ${d.title}`, [d.detail, d.duur].filter(Boolean).join('\n'), id);
  }
}
async function notify(title, body, tag) {
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) return reg.showNotification(title, { body, tag, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png' });
    new Notification(title, { body, tag, icon: 'icons/icon-192.png' });
  } catch { /* meldingen niet beschikbaar */ }
}

/* ---------- TRAJECTEN ---------- */
function renderTrajecten() {
  renderRooster();
  const el = $('#traject-list');
  if (!state.trajecten.length) {
    el.innerHTML = `<div class="notice info">${icon('info')}<div><strong>Nog geen trajecten</strong><p>Maak er een aan met "Nieuw traject".</p></div></div>`;
    return;
  }
  el.innerHTML = state.trajecten.map((t) => `
    <article class="titem${t.actief ? '' : ' off'}${richting(t)}">
      <div class="titem-route">
        <span class="mini-line" aria-hidden="true"></span>
        <div class="titem-stations">
          <b>${esc(t.van.naam)}</b>
          <span class="titem-info">${t.naam && t.naam !== defaultNaam(t) ? `${esc(t.naam)}, ` : ''}${esc(dagenTekst(t.dagen))} ${esc(t.start)} – ${esc(t.eind)}, meld vanaf ${esc(t.drempel)} min</span>
          <b>${esc(t.naar.naam)}</b>
        </div>
      </div>
      <input type="checkbox" class="switch" data-act="toggle" data-id="${esc(t.id)}" ${t.actief ? 'checked' : ''} aria-label="${esc(defaultNaam(t))} bewaken">
      <div class="titem-actions">
        <button class="btn ghost" data-act="edit" data-id="${esc(t.id)}">Bewerken</button>
        <button class="btn ghost" data-act="reverse" data-id="${esc(t.id)}">Retour maken</button>
        <button class="btn ghost danger" data-act="delete" data-id="${esc(t.id)}">Verwijderen</button>
      </div>
    </article>`).join('');
}

$('#traject-list').addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const idx = state.trajecten.findIndex((x) => x.id === b.dataset.id);
  const t = state.trajecten[idx];
  if (!t) return;
  if (b.dataset.act === 'toggle') { t.actief = b.checked; saveState(); renderTrajecten(); }
  if (b.dataset.act === 'edit') openForm(t);
  if (b.dataset.act === 'reverse') openForm({ ...t, id: '', naam: '', van: t.naar, naar: t.van });
  if (b.dataset.act === 'delete') {
    state.trajecten.splice(idx, 1);
    saveState(); renderTrajecten();
    toast(`${t.naam} verwijderd`, { label: 'Ongedaan maken', fn: () => { state.trajecten.splice(idx, 0, t); saveState(); renderTrajecten(); } });
  }
});

const sheet = $('#sheet');
const form = $('#traject-form');
$('#day-boxes').innerHTML = DAG_VOLGORDE.map((d) => `<label class="day"><input type="checkbox" name="dag" value="${d}"><span>${DAGEN[d]}</span></label>`).join('');

function stationLabel(s) { return s?.code ? `${s.naam} (${s.code})` : ''; }
function parseStation(v) {
  const s = String(v).trim();
  const m = s.match(/^(.*)\(([A-Za-z0-9]{1,6})\)\s*$/);
  if (m) return { naam: m[1].trim() || m[2].toUpperCase(), code: m[2].toUpperCase() };
  const known = stationOptions.find((o) => o.naam.toLowerCase() === s.toLowerCase());
  if (known) return known;
  if (/^[A-Za-z]{2,5}$/.test(s)) return { naam: s.toUpperCase(), code: s.toUpperCase() };
  return null;
}

function openForm(t) {
  const isNew = !t || !t.id;
  const v = t || { naam: '', van: null, naar: null, dagen: [1, 2, 3, 4, 5], start: '07:30', eind: '19:00', drempel: 5, actief: true };
  $('#form-title').textContent = isNew ? 'Nieuw traject' : 'Traject bewerken';
  form.id.value = isNew ? '' : v.id;
  form.naam.value = v.naam && v.van && v.naam !== defaultNaam(v) ? v.naam : '';
  form.van.value = stationLabel(v.van);
  form.naar.value = stationLabel(v.naar);
  $$('input[name=dag]', form).forEach((c) => { c.checked = v.dagen.includes(Number(c.value)); });
  form.start.value = v.start;
  form.eind.value = v.eind;
  form.drempel.value = v.drempel;
  form.actief.checked = v.actief;
  sheet.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  setTimeout(() => (isNew ? form.van : form.naam).focus(), 50);
}
function closeForm() {
  sheet.classList.add('hidden');
  document.body.style.overflow = '';
}
$('#btn-new').addEventListener('click', () => openForm(null));
$$('[data-close]', sheet).forEach((b) => b.addEventListener('click', closeForm));
sheet.addEventListener('click', (e) => { if (e.target === sheet) closeForm(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !sheet.classList.contains('hidden')) closeForm(); });
$('#btn-swap').addEventListener('click', () => { [form.van.value, form.naar.value] = [form.naar.value, form.van.value]; });

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const van = parseStation(form.van.value);
  const naar = parseStation(form.naar.value);
  if (!van || !naar) { toast('Station niet herkend: kies een suggestie of vul de NS-code in (bijv. TB)'); return; }
  if (van.code === naar.code) { toast('Van en naar zijn hetzelfde station'); return; }
  const dagen = $$('input[name=dag]:checked', form).map((c) => Number(c.value));
  if (!dagen.length) { toast('Kies minstens één dag'); return; }
  if (toMin(form.eind.value) <= toMin(form.start.value)) { toast('"Tot" moet later zijn dan "Vanaf"'); return; }
  const data = {
    naam: form.naam.value.trim() || `${van.naam} → ${naar.naam}`,
    van, naar, dagen,
    start: form.start.value, eind: form.eind.value,
    drempel: Math.max(1, Number(form.drempel.value) || 5),
    actief: form.actief.checked,
  };
  if (form.id.value) Object.assign(state.trajecten.find((x) => x.id === form.id.value), data);
  else state.trajecten.push({ id: uid(), ...data });
  saveState();
  closeForm();
  renderTrajecten();
  toast('Traject opgeslagen');
});

// stationssuggesties
let stationOptions = [{ code: 'TB', naam: 'Tilburg' }, { code: 'BD', naam: 'Breda' }];
function fillDatalist() {
  $('#stations').innerHTML = stationOptions.map((s) => `<option value="${esc(stationLabel(s))}"></option>`).join('');
}
fillDatalist();
let searchT;
['van', 'naar'].forEach((n) => form[n].addEventListener('input', (e) => {
  const q = e.target.value.trim();
  clearTimeout(searchT);
  if (!state.apiKey || q.length < 2 || /\)$/.test(q)) return;
  searchT = setTimeout(async () => {
    try {
      const res = await searchStations(q);
      const map = new Map([...res, ...stationOptions].map((s) => [s.code, s]));
      stationOptions = [...map.values()].slice(0, 40);
      fillDatalist();
    } catch { /* stil */ }
  }, 300);
}));

// export / import
$('#btn-export').addEventListener('click', () => {
  // Een agendalink is persoonlijk: wie hem heeft, kan de agenda lezen. Die gaat dus niet mee.
  const agenda = state.rooster.agenda && { ...state.rooster.agenda, link: '', toestel: null };
  const inhoud = JSON.stringify({ versie: 2, trajecten: state.trajecten, rooster: { ...state.rooster, agenda } }, null, 2);
  bewaarBestand('ov-trajecten.json', inhoud, 'application/json');
});
function bewaarBestand(naam, inhoud, soort) {
  if (ANDROID) { window.OVAndroid.bewaar(naam, inhoud); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([inhoud], { type: soort }));
  a.download = naam;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
$('#file-import').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    const list = Array.isArray(data) ? data : data.trajecten;
    if (!Array.isArray(list) || !list.every((t) => t.van?.code && t.naar?.code && Array.isArray(t.dagen))) throw new Error();
    state.trajecten = list.map((t) => ({ id: t.id || uid(), naam: t.naam || `${t.van.naam} → ${t.naar.naam}`, start: '07:30', eind: '19:00', drempel: 5, actief: true, ...t }));
    if (data.rooster) state.rooster = P.schoon(data.rooster);
    saveState(); renderTrajecten();
    toast(`${list.length} traject(en)${data.rooster ? ' en je rooster' : ''} geïmporteerd`);
  } catch {
    toast('Ongeldig bestand');
  }
  e.target.value = '';
});
$('#btn-reset').addEventListener('click', () => {
  const prev = state.trajecten;
  state.trajecten = defaultTrajecten();
  saveState(); renderTrajecten();
  toast('Standaardtrajecten hersteld', { label: 'Ongedaan maken', fn: () => { state.trajecten = prev; saveState(); renderTrajecten(); } });
});

/* ---------- INSTELLINGEN ---------- */
const sform = $('#settings-form');
function setTestMsg(text, cls = '') {
  const m = $('#settings-msg');
  m.textContent = text;
  m.className = `test-msg ${cls}`;
}
function fillSettings() {
  sform.apiKey.value = state.apiKey;
  sform.refreshSec.value = String(state.settings.refreshSec);
  sform.aantal.value = String(state.settings.aantal);
  sform.notify.checked = !!state.settings.notify;
  setTestMsg('');
}
$('#btn-showkey').addEventListener('click', (e) => {
  const show = sform.apiKey.type === 'password';
  sform.apiKey.type = show ? 'text' : 'password';
  e.currentTarget.textContent = show ? 'Verberg' : 'Toon';
});
sform.addEventListener('submit', (e) => e.preventDefault());
sform.addEventListener('change', async () => {
  state.apiKey = sform.apiKey.value.trim();
  state.settings.refreshSec = Number(sform.refreshSec.value);
  state.settings.aantal = Number(sform.aantal.value);
  state.settings.notify = sform.notify.checked;
  if (state.settings.notify && 'Notification' in window && Notification.permission === 'default') {
    const p = await Notification.requestPermission();
    if (p !== 'granted') { state.settings.notify = false; sform.notify.checked = false; toast('Meldingen niet toegestaan door de browser'); }
  }
  saveState();
  scheduleRefresh();
  toast('Opgeslagen');
});
$('#btn-test').addEventListener('click', async () => {
  const prev = state.apiKey;
  state.apiKey = sform.apiKey.value.trim();
  setTestMsg('Testen…');
  try {
    const r = await searchStations('Tilburg');
    setTestMsg(r.length ? '✓ Sleutel werkt' : '✓ Verbinding werkt', 'ok');
  } catch (err) {
    setTestMsg(`✗ ${err.message}`, 'bad');
  } finally {
    state.apiKey = prev;
  }
});



/* ---------- PUSHMELDINGEN (via Worker) ---------- */
const pushConfigured = () => !ANDROID && !WORKER_API.includes('__');
const pushSupported = () => pushConfigured() && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
function b64ToU8(b64) {
  const s = b64.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
async function apiCall(path, body) {
  const res = await fetch(`${WORKER_API}/api${path}`, body
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
    : {});
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Server gaf fout ${res.status}`);
  return data;
}
const pushFingerprint = () => JSON.stringify([state.apiKey, state.trajecten]);
async function registerPush() {
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    const { publicKey } = await apiCall('/vapid');
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(publicKey) });
  }
  const r = await apiCall('/register', { id: state.deviceId, subscription: sub.toJSON(), apiKey: state.apiKey, trajecten: state.trajecten });
  state.push.synced = pushFingerprint();
  return r;
}
let pushSyncT;
function schedulePushSync() {
  if (!state.push?.enabled) return;
  clearTimeout(pushSyncT);
  pushSyncT = setTimeout(async () => {
    if (state.push.synced === pushFingerprint()) return;
    try { await registerPush(); localStorage.setItem(STORE_KEY, JSON.stringify(state)); renderPush(); }
    catch (e) { renderPush(e.message); }
  }, 1500);
}
function renderPush(error) {
  $('#push-vak').classList.toggle('hidden', ANDROID);
  const on = !!state.push.enabled;
  const dot = $('#push-dot');
  dot.className = `push-dot${error ? ' err' : on ? ' on' : ''}`;
  const actief = state.trajecten.filter((t) => t.actief).length;
  $('#push-title').textContent = error ? 'Pushmeldingen: probleem' : on ? 'Pushmeldingen staan aan' : 'Pushmeldingen staan uit';
  $('#push-sub').textContent = error ? error
    : !pushConfigured() ? 'De meldingsserver wordt nog ingericht.'
    : !pushSupported() ? 'Deze browser ondersteunt geen pushmeldingen. Gebruik de Android-app of Chrome.'
    : on ? `Elke minuut wordt gecontroleerd voor ${actief} actief traject${actief === 1 ? '' : 'en'}, ook als de app dicht is.`
    : 'Krijg een melding bij vertraging, uitval of storing, ook als de app dicht is. Er wordt elke minuut gecontroleerd binnen je tijdvensters.';
  $('#btn-push-on').disabled = !pushSupported();
  $('#btn-push-test').classList.toggle('hidden', !on);
  $('#btn-push-off').classList.toggle('hidden', !on);
  $('#btn-push-on').classList.toggle('hidden', on || ANDROID);
  $('#row-local-notify').classList.toggle('hidden', on || ANDROID);
}
$('#btn-push-on').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  if (!state.apiKey) { toast('Vul en bewaar eerst je NS API-sleutel'); return; }
  btn.disabled = true;
  try {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error('Meldingen zijn niet toegestaan. Sta ze toe in de instellingen van je telefoon.');
    await registerPush();
    state.push.enabled = true;
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
    renderPush();
    await apiCall('/test', { id: state.deviceId }).catch(() => {});
    toast('Pushmeldingen staan aan');
  } catch (err) {
    renderPush(err.name === 'NotAllowedError' || /permission/i.test(err.message)
      ? 'Meldingen zijn geblokkeerd. Sta meldingen voor OV-tool toe in de instellingen van je telefoon en probeer opnieuw.'
      : err.name === 'TypeError' ? 'Kan de meldingsserver niet bereiken. Controleer je internetverbinding.' : err.message);
  } finally { btn.disabled = false; }
});
$('#btn-push-test').addEventListener('click', async () => {
  try { await apiCall('/test', { id: state.deviceId }); toast('Testmelding verstuurd'); }
  catch (err) { renderPush(err.message); }
});
$('#btn-push-off').addEventListener('click', async () => {
  try {
    await apiCall('/unregister', { id: state.deviceId }).catch(() => {});
    const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    await sub?.unsubscribe();
  } finally {
    state.push = { enabled: false, synced: '' };
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
    renderPush();
    toast('Pushmeldingen uitgezet');
  }
});
renderPush();

/* ---------- UITERLIJK ---------- */
const THEMES = [
  { id: 'daglijn', naam: 'Daglijn', desc: 'Oranje, petrol en groen (standaard)' },
  { id: 'minimal', naam: 'Minimal', desc: 'Strak zwart-wit' },
  { id: 'spoor', naam: 'Spoor', desc: 'Geel & blauw' },
  { id: 'oceaan', naam: 'Oceaan', desc: 'Teal verloop' },
  { id: 'vertrekbord', naam: 'Vertrekbord', desc: 'Stationsbord' },
  { id: 'bloesem', naam: 'Bloesem', desc: 'Zacht & rond' },
];
const smal = matchMedia('(max-width: 760px)');
smal.addEventListener?.('change', () => applyTheme());
const darkMq = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : null;
const resolvedMode = () => (state.settings.mode === 'auto' ? (darkMq?.matches ? 'dark' : 'light') : state.settings.mode);
function applyTheme() {
  const root = document.documentElement;
  root.dataset.theme = THEMES.some((t) => t.id === state.settings.theme) ? state.settings.theme : 'daglijn';
  root.dataset.mode = resolvedMode();
  const bar = getComputedStyle(root).getPropertyValue(smal.matches ? '--bg' : '--appbar-bg').trim();
  const solid = (bar.match(/#[0-9a-f]{3,8}/i) || [bar])[0];
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', solid);
  window.OVAndroid?.kleuren(solid, getComputedStyle(root).getPropertyValue('--surface').trim(), root.dataset.mode === 'dark');
  renderThemePicker();
}
function renderThemePicker() {
  const mode = resolvedMode();
  $$('[data-mode-opt]').forEach((b) => {
    const on = b.dataset.modeOpt === state.settings.mode;
    b.classList.toggle('active', on);
    b.setAttribute('aria-checked', on);
  });
  $('#theme-picker').innerHTML = THEMES.map((t) => `
    <button type="button" class="theme-opt${t.id === state.settings.theme ? ' active' : ''}" data-theme-opt="${t.id}" role="radio" aria-checked="${t.id === state.settings.theme}">
      <div class="theme-prev" data-theme="${t.id}" data-mode="${mode}">
        <div class="tp-bar"><i></i><i></i></div>
        <div class="tp-card"><span class="tp-time">08:10<em>+3</em></span><span class="tp-track">5</span></div>
        <div class="tp-btn"></div>
      </div>
      <span class="theme-name">${t.naam}<small>${t.desc}</small></span>
    </button>`).join('');
}
$('#mode-picker').addEventListener('click', (e) => {
  const b = e.target.closest('[data-mode-opt]');
  if (!b) return;
  state.settings.mode = b.dataset.modeOpt;
  saveState(); applyTheme();
});
$('#theme-picker').addEventListener('click', (e) => {
  const b = e.target.closest('[data-theme-opt]');
  if (!b) return;
  state.settings.theme = b.dataset.themeOpt;
  saveState(); applyTheme();
});
darkMq?.addEventListener?.('change', () => { if (state.settings.mode === 'auto') applyTheme(); });
applyTheme();

/* ---------- auto-refresh ---------- */
let timer;
/** Vertrekt je volgende trein pas over meer dan anderhalf uur, dan volstaat vernieuwen om de tien minuten. */
function rustig(nu = Date.now()) {
  if (nu - ververst > 10 * 60e3 || !laatste) return false;
  const { heen, terug } = laatste.plan;
  const volgende = [heen, terug].filter((k) => k?.keus && !k.weg).map((k) => +parseDate(k.keus.aDep)).filter((t) => t > nu);
  return volgende.length > 0 && Math.min(...volgende) - nu > 90 * 60e3;
}
const liveVisible = () => document.visibilityState === 'visible' && $('#tab-live').classList.contains('active');
function scheduleRefresh() {
  clearInterval(timer);
  const s = Number(state.settings.refreshSec);
  if (s > 0 && !document.hidden) timer = setInterval(() => { if (liveVisible() && !rustig()) refreshLive(); }, s * 1000);
}
document.addEventListener('visibilitychange', () => { if (liveVisible()) refreshLive(); });
$('#btn-refresh').addEventListener('click', () => refreshLive());

/* ---------- start ---------- */
if (!ANDROID && 'serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
