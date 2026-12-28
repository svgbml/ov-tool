'use strict';

/* OV-tool – tabblad "Geld terug": reizen inlezen, vertragingen opzoeken en claims klaarzetten.
 * Indienen doet de reiziger zelf bij NS; de app verstuurt niets. */

const TERUG_KEY = 'ovtool.terug.v1';
const NS_HISTORIE = 'https://www.ns.nl/mijnns#/reishistorie/geld-terug-bij-vertraging';
const NS_FORMULIER = 'https://gtbv-formulier.ns.nl/ns/klantenservice-geld-terug-bij-vertraging';
const C = globalThis.OVClaims;

// ritten: id → { ...rit, uitslag?, stand?: 'ingediend' | 'betaald' | 'overgeslagen' }
let terug = { ritten: {} };
const KAART_KEY = 'ovtool.kaart.v1'; // { gekoppeld, laatst, poging, gecontroleerd, inloggen, herinnerd }
let kaart = {};
let bezig = false;
function laadTerug() {
  if (!bezig) try { terug = { ritten: {}, ...JSON.parse(localStorage.getItem(TERUG_KEY) || '{}') }; } catch { /* leeg beginnen */ }
  try { kaart = JSON.parse(localStorage.getItem(KAART_KEY)) || {}; } catch { /* leeg beginnen */ }
}
laadTerug();
function bewaarTerug() {
  try { localStorage.setItem(TERUG_KEY, JSON.stringify(terug)); }
  catch { toast('Opslaan lukt niet: de browseropslag is vol of uitgeschakeld'); }
}

const euro = (cent) => (cent / 100).toLocaleString('nl-NL', { style: 'currency', currency: 'EUR' });
const vandaagIso = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const maandNaam = (m) => new Date(`${m}-15T12:00`).toLocaleDateString('nl-NL', { month: 'long', year: 'numeric' });
const datumNaam = (iso) => new Date(`${iso}T12:00`).toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'long' });
const meervoud = (n, een, meer) => `${n} ${n === 1 ? een : meer}`;

const alleRitten = () => Object.values(terug.ritten).sort((a, b) => b.in - a.in);
// Nog op te zoeken: treinreizen zonder uitslag die nog binnen de indientermijn vallen.
const openRitten = () => alleRitten().filter((r) => !r.uitslag && C.lijktTrein(r) && C.deadline(r.datum) >= vandaagIso());

const nieuweRitten = () => openRitten().filter((r) => !r.gezocht);

/* ---------- weergave ---------- */
const mislukt = new Set(); // maanden die niet automatisch op te halen zijn
// Een maand verschijnt pas na afloop in het archief, rond de vierde van de volgende maand.
const gepubliceerd = (m) => m < vandaagIso().slice(0, 7);
const zelfOphalen = (m) => (!ANDROID && !pushConfigured()) || mislukt.has(m); // zonder Worker of Android-app moet de gebruiker zelf downloaden

const openClaims = () => alleRitten().map((r) => ({ r, c: C.claim(r, r.uitslag, vandaagIso()) })).filter(({ r, c }) => c && !r.stand && !c.verlopen);
function renderBadge() {
  const n = openClaims().length;
  $$('.nav-badge').forEach((b) => { b.textContent = n; b.classList.toggle('hidden', !n); b.setAttribute('aria-label', meervoud(n, 'openstaande claim', 'openstaande claims')); });
}

function renderTerug() {
  renderBadge();
  const claims = alleRitten().map((r) => ({ r, c: C.claim(r, r.uitslag, vandaagIso()) })).filter((x) => x.c);
  const open = claims.filter(({ r, c }) => !r.stand && !c.verlopen).sort((a, b) => a.c.uiterlijk.localeCompare(b.c.uiterlijk));
  const klaar = claims.filter(({ r }) => r.stand);
  const som = (lijst) => euro(lijst.reduce((n, { c }) => n + (c.cent || 0), 0));

  const totaal = $('#terug-totaal');
  totaal.classList.toggle('hidden', !claims.length);
  totaal.innerHTML = [
    ['Nog aan te vragen', som(open)],
    ['Ingediend', som(klaar.filter(({ r }) => r.stand === 'ingediend'))],
    ['Ontvangen', som(klaar.filter(({ r }) => r.stand === 'betaald'))],
  ].map(([k, v]) => `<div><small>${k}</small><b>${v}</b></div>`).join('');

  const ritten = alleRitten();
  const gecontroleerd = ritten.filter((r) => r.uitslag?.status === 'ok').length;
  const leeg = !ritten.length ? ['Nog geen reizen', 'Lees hieronder eerst je reishistorie in.']
    : gecontroleerd ? ['Geen openstaande claims', `${meervoud(gecontroleerd, 'treinreis', 'treinreizen')} gecontroleerd.`]
    : ['Nog niet gecontroleerd', 'Zoek hieronder de treinvertragingen bij je reizen op.'];
  const zeker = open.reduce((n, { c }) => n + (c.cent || 0), 0);
  $('#terug-titel').textContent = !open.length ? leeg[0] : zeker ? `Je kunt ${euro(zeker)} terugvragen` : `Je kunt ${meervoud(open.length, 'reis', 'reizen')} indienen`;
  $('#terug-uitleg').textContent = open.length ? `${meervoud(open.length, 'reis', 'reizen')} van de ${gecontroleerd} die gecontroleerd zijn, ${open.length === 1 ? 'kwam' : 'kwamen'} minstens ${C.REGELS.drempel} minuten te laat aan.` : leeg[1];
  $('#terug-lijst').innerHTML = open.map(claimKaart).join('')
    + (klaar.length ? `<details class="other"><summary>${meervoud(klaar.length, 'afgehandelde reis', 'afgehandelde reizen')}</summary>${klaar.map(klaarRij).join('')}</details>` : '');

  const trein = ritten.filter(C.lijktTrein).length;
  $('#terug-reizen').textContent = ritten.length
    ? `${meervoud(trein, 'treinreis', 'treinreizen')} ingelezen, ${ritten.length - trein} met bus, tram of metro. Nog een bestand toevoegen kan.`
    : 'Csv van je OV-chipkaart of json van je OV-pas';
  renderMaanden();
  renderOverzicht();
}

/* ---------- maandoverzicht ---------- */
let gekozenMaand = null;
const uurMin = (n) => (n < 60 ? meervoud(n, 'minuut', 'minuten') : `${Math.floor(n / 60)} uur${n % 60 ? ` en ${n % 60} min` : ''}`);
function overzicht() {
  const ritten = alleRitten();
  const maanden = [...new Set(ritten.filter(C.lijktTrein).map((r) => r.datum.slice(0, 7)))].sort().slice(-12).map((m) => ({ m, ...C.maand(ritten, m, vandaagIso()) }));
  // Zonder eigen keuze: de laatste maand met uitslagen, want de vertragingen van een maand verschijnen pas na afloop.
  return { maanden, nu: maanden.find((x) => x.m === gekozenMaand) || maanden.filter((x) => x.gecontroleerd).at(-1) || maanden.at(-1) };
}
function renderOverzicht() {
  const { maanden, nu } = overzicht();
  $('#maand').classList.toggle('hidden', !nu);
  if (!nu) return;
  const hoogst = Math.max(1, ...maanden.map((x) => x.minuten));
  const kort = (m) => new Date(`${m}-15T12:00`).toLocaleDateString('nl-NL', { month: 'short' }).replace('.', '');
  const lang = (x) => (x.gecontroleerd ? `${maandNaam(x.m)}: ${uurMin(x.minuten)} vertraging` : `${maandNaam(x.m)}: nog niet gecontroleerd`);
  $('#maand-staven').innerHTML = maanden.map((x) => `<button type="button" data-maand="${x.m}" aria-pressed="${x === nu}" aria-label="${esc(lang(x))}" title="${esc(lang(x))}">
    <span class="staaf"><em>${x === nu && x.gecontroleerd ? x.minuten : ''}</em><i style="height:${x.minuten ? Math.max(4, (x.minuten / hoogst) * 100).toFixed(1) : 0}%"></i></span><small>${kort(x.m)}</small></button>`).join('');
  $('#maand-naam').textContent = maandNaam(nu.m)[0].toUpperCase() + maandNaam(nu.m).slice(1);
  const rest = [
    nu.open && `${meervoud(nu.open, 'reis is', 'reizen zijn')} niet gecontroleerd${gepubliceerd(nu.m) ? '' : '. De vertragingen van deze maand verschijnen begin volgende maand'}`,
    nu.nietGevonden && `${meervoud(nu.nietGevonden, 'reis', 'reizen')} niet gevonden in het archief`,
    nu.afgekeurd && `${meervoud(nu.afgekeurd, 'reis telt', 'reizen tellen')} niet mee omdat je Klopt niet koos`,
  ].filter(Boolean).map((t) => `${t}.`).join(' ');
  const rij = (naam, waarde, uitleg = '') => `<div class="row-item flat"><span><b>${naam}</b>${uitleg ? `<small>${uitleg}</small>` : ''}</span><b>${waarde}</b></div>`;
  const vak = (naam, waarde) => `<div><small>${naam}</small><b>${waarde}</b></div>`;
  const geld = [['open', 'Nog aan te vragen'], ['ingediend', 'Ingediend'], ['betaald', 'Ontvangen'], ['verlopen', 'Niet aangevraagd, termijn voorbij']].filter(([k]) => nu.claims[k]);
  const l = nu.langst;
  $('#maand-inhoud').innerHTML = `${nu.gecontroleerd ? `<div class="totalen">${vak('Treinreizen', nu.reizen)}${vak('Vertraging', nu.minuten < 60 ? `${nu.minuten} min` : `${Math.floor(nu.minuten / 60)} u ${nu.minuten % 60} min`)}${vak('Gemiddeld', `${(nu.minuten / nu.gecontroleerd).toLocaleString('nl-NL', { maximumFractionDigits: 1 })} min`)}</div>
    ${rij('Minstens 5 minuten te laat', `${nu.vanaf5} van ${nu.gecontroleerd}`)}
    ${rij(`Minstens ${C.REGELS.drempel} minuten te laat`, `${nu.vanaf30} van ${nu.gecontroleerd}`)}
    ${l ? rij('Grootste vertraging', `${l.uitslag.vertraging} min`, `${esc(l.van)} naar ${esc(l.naar)}, ${esc(datumNaam(l.datum))}`) : ''}
    <h3>Geld terug</h3>
    ${geld.map(([k, naam]) => rij(naam, euro(nu.geld[k]), meervoud(nu.claims[k], 'reis', 'reizen'))).join('') || '<p class="hint">Geen reizen waarvoor je geld terug kunt vragen.</p>'}
    ${nu.bedragOnbekend ? `<p class="hint">Bij ${meervoud(nu.bedragOnbekend, 'reis', 'reizen')} hangt het bedrag van je abonnement af. Dat telt hier niet mee.</p>` : ''}
    <h3>Per traject</h3>
    ${nu.trajecten.slice(0, 5).map((t) => rij(esc(t.naam), uurMin(t.minuten), meervoud(t.reizen, 'reis', 'reizen'))).join('')}` : `<p>${meervoud(nu.reizen, 'treinreis', 'treinreizen')}.</p>`}
    ${rest ? `<p class="hint">${rest}</p>` : ''}
    <button type="button" class="row-item action" id="maand-csv"><span><b>Maand opslaan als csv</b><small>Alle treinreizen met tijden, vertraging en vergoeding, voor Excel</small></span>${icon('chevron')}</button>`;
}
$('#maand').addEventListener('click', (e) => {
  const b = e.target.closest('[data-maand]');
  if (b) { gekozenMaand = b.dataset.maand; renderOverzicht(); $(`[data-maand="${gekozenMaand}"]`).focus(); return; }
  if (!e.target.closest('#maand-csv')) return;
  const { nu } = overzicht();
  bewaarBestand(`ov-maandoverzicht-${nu.m}.csv`, C.maandCsv(alleRitten(), nu.m, vandaagIso()), 'text/csv');
});

function renderMaanden() {
  const open = openRitten();
  const maanden = [...new Set(open.map((r) => r.datum.slice(0, 7)))].sort();
  const rijen = maanden.map((m) => {
    const n = open.filter((r) => r.datum.startsWith(m)).length;
    const uitleg = `${meervoud(n, 'reis', 'reizen')} te controleren`;
    if (!gepubliceerd(m)) return `<div class="row-item"><span><b>${esc(maandNaam(m))}</b><small>${uitleg}. De vertragingen van deze maand verschijnen begin volgende maand.</small></span></div>`;
    return zelfOphalen(m)
      ? `<a class="row-item action" href="${C.ARCHIEF_URL(m)}" target="_blank" rel="noopener"><span><b>${esc(maandNaam(m))} downloaden</b><small>${uitleg}. Bestand van ongeveer 35 MB; lees het daarna hieronder in.</small></span>${icon('chevron')}</a>`
      : `<div class="row-item"><span><b>${esc(maandNaam(m))}</b><small>${uitleg}</small></span></div>`;
  });
  const onbekend = alleRitten().filter((r) => ['onbekend-station', 'geen-route'].includes(r.uitslag?.status));
  if (onbekend.length) rijen.push(`<div class="row-item"><span><b>${meervoud(onbekend.length, 'reis', 'reizen')} niet gevonden</b><small>Geen treinverbinding in het archief: ${esc([...new Set(onbekend.map((r) => `${r.van} → ${r.naar}`))].slice(0, 5).join('; '))}</small></span></div>`);
  if (!maanden.length) rijen.unshift('<div class="row-item"><span><b>Niets te controleren</b><small>Er zijn geen nieuwe treinreizen van de afgelopen drie maanden</small></span></div>');
  $('#terug-maanden').innerHTML = `${rijen.join('')}
    ${maanden.some((m) => gepubliceerd(m) && !zelfOphalen(m)) ? `<button class="row-item action" id="terug-haal" ${bezig ? 'disabled' : ''}><span><b>Vertragingen opzoeken</b><small>Haalt ongeveer 35 MB per maand op; gebruik liever wifi</small></span>${icon('refresh')}</button>` : ''}
    ${maanden.some(gepubliceerd) ? `<label class="row-item action"><span><b>Archiefbestand inlezen</b><small>services-jjjj-mm.csv.gz van Rijden de Treinen</small></span>${icon('plus')}<input type="file" id="terug-archief" accept=".gz,.csv" multiple hidden ${bezig ? 'disabled' : ''}></label>` : ''}`;
}

const STAND = { ingediend: 'Ingediend', betaald: 'Ontvangen', overgeslagen: 'Overgeslagen' };
const bedragTekst = (c) => (c.cent === null ? 'Bedrag volgens je abonnement' : `${c.zeker ? '' : 'circa '}${euro(c.cent)}`);

function claimKaart({ r, c }) {
  const u = r.uitslag;
  const let_op = [
    u.andereVervoerder.length && `Op deze route reed ook ${u.andereVervoerder.join(', ')}. NS betaalt niet als die vervoerder de vertraging veroorzaakte.`,
    u.langGebleven && 'Je checkte pas veel later uit dan nodig was. Controleer of je deze vertraging echt had.',
    u.delen.some((d) => d.trein.startsWith('Intercity direct')) && 'De geplande reis gaat met Intercity direct. Tussen Rotterdam en Schiphol geldt een toeslag; reisde je anders, controleer dan je eigen geplande aankomst.',
    !c.zeker && c.cent !== null && 'Je betaalde zelf een deel van de rit. NS bepaalt het precieze bedrag.',
  ].filter(Boolean);
  const dagen = Math.round((Date.parse(c.uiterlijk) - Date.parse(vandaagIso())) / 864e5);
  const lang = u.aankomst - r.in;
  const strook = (label, tot, extra = '') => `<div class="claim-strook"><span>${label}</span><span class="spoor"><i style="width:${Math.max(30, (tot / lang) * 100).toFixed(1)}%">${extra}<b>aan ${C.tijdVan(r.in + tot)}</b></i></span></div>`;
  const plan = u.gepland - r.in;
  return `<article class="claim" data-rit="${esc(r.id)}">
    <div class="claim-kop"><h2>${esc(r.van)} naar ${esc(r.naar)}</h2><b>${esc(bedragTekst(c))}</b></div>
    <p class="claim-datum">${esc(datumNaam(r.datum))}, ingecheckt ${C.tijdVan(r.in)}, uitgecheckt ${C.tijdVan(r.uit)}</p>
    ${strook('Gepland', plan)}
    ${strook('Werkelijk', lang, `<em style="left:${((plan / lang) * 100).toFixed(1)}%"></em>`)}
    <p class="claim-laat">${u.vertraging} minuten te laat</p>
    <div class="claim-body">
      <p>Eerste geplande reis na je check-in: ${u.delen.map((d) => `${esc(d.trein)} van ${C.tijdVan(d.ver)} uit ${esc(d.van)}`).join(', daarna ')}. <span class="${dagen <= 14 ? 'dringend' : ''}">Indienen kan tot en met ${esc(datumNaam(c.uiterlijk))}.</span></p>
      ${let_op.map((t) => `<p class="claim-letop">${icon('warn')}<span>${esc(t)}</span></p>`).join('')}
      <div class="claim-acties">
        <a class="btn primary" href="${NS_HISTORIE}" target="_blank" rel="noopener">Aanvragen in Mijn NS</a>
        <button class="btn secondary" data-claim="kopieer">Gegevens kopiëren</button>
        <button class="btn ghost" data-claim="ingediend">Ik heb ingediend</button>
        <button class="btn ghost" data-claim="overgeslagen">Klopt niet</button>
      </div>
      <p class="claim-alt">Geen Mijn NS? Gebruik het <a href="${NS_FORMULIER}" target="_blank" rel="noopener">losse formulier</a>.</p>
    </div>
  </article>`;
}

const klaarRij = ({ r, c }) => `<div class="row-item klaar" data-rit="${esc(r.id)}"><span><b>${esc(r.van)} naar ${esc(r.naar)}</b><small>${esc(datumNaam(r.datum))}, ${r.uitslag.vertraging} min te laat, ${esc(bedragTekst(c))}. ${STAND[r.stand]}</small></span>
  <span class="klaar-acties">${r.stand === 'ingediend' ? '<button class="btn ghost" data-claim="betaald">Ontvangen</button>' : ''}<button class="btn ghost" data-claim="">Terugzetten</button></span></div>`;

const claimTekst = (r) => [
  `Datum: ${C.nlDatum(r.datum)}`, `Van: ${r.van}`, `Naar: ${r.naar}`,
  `Ingecheckt: ${C.tijdVan(r.in)}`, `Uitgecheckt: ${C.tijdVan(r.uit)}`,
  `Geplande vertrektijd: ${C.tijdVan(r.uitslag.delen[0].ver)}`, `Geplande aankomst: ${C.tijdVan(r.uitslag.gepland)}`,
  `Werkelijke aankomst: ${C.tijdVan(r.uitslag.aankomst)}`, `Vertraging: ${r.uitslag.vertraging} minuten`,
].join('\n');

$('#terug-lijst').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-claim]');
  const r = b && terug.ritten[b.closest('[data-rit]').dataset.rit];
  if (!r) return;
  if (b.dataset.claim === 'kopieer') {
    try { if (ANDROID) window.OVAndroid.kopieer(claimTekst(r)); else await navigator.clipboard.writeText(claimTekst(r)); toast('Gegevens gekopieerd'); }
    catch { toast('Kopiëren is niet toegestaan door de browser'); }
    return;
  }
  const oud = r.stand;
  const zet = (s) => { if (s) r.stand = s; else delete r.stand; bewaarTerug(); renderTerug(); };
  zet(b.dataset.claim);
  toast(b.dataset.claim ? `Gemarkeerd als ${STAND[b.dataset.claim].toLowerCase()}` : 'Teruggezet', { label: 'Ongedaan maken', fn: () => zet(oud) });
});

/* ---------- inlezen ---------- */
$('#terug-csv').addEventListener('change', async (e) => {
  let nieuw = 0;
  const fouten = [];
  for (const f of e.target.files) {
    try {
      for (const r of C.leesReizen(await f.text())) if (!terug.ritten[r.id]) { terug.ritten[r.id] = r; nieuw++; }
    } catch (err) { fouten.push(`${f.name}: ${err instanceof SyntaxError ? 'geen geldig json-bestand' : err.message}`); }
  }
  e.target.value = '';
  bewaarTerug(); renderTerug();
  toast(fouten[0] || (nieuw ? `${meervoud(nieuw, 'nieuwe reis', 'nieuwe reizen')} ingelezen` : 'Geen nieuwe reizen in dit bestand'));
});

const terugStatus = (t) => { $('#terug-status').textContent = t; };

async function verwerkArchief(stroom, naam) {
  const ritten = openRitten();
  const archief = new C.Archief(ritten);
  // Zelf kijken of het gzip is: sommige browsers pakken een download al uit.
  const [kop, rest] = stroom.tee();
  const lezer = kop.getReader();
  const { value } = await lezer.read();
  lezer.cancel();
  const gz = value?.[0] === 0x1f && value?.[1] === 0x8b;
  const tekst = (gz ? rest.pipeThrough(new DecompressionStream('gzip')) : rest).pipeThrough(new TextDecoderStream()).getReader();
  let n = 0;
  for (let vorige = performance.now(); ;) {
    const { done, value: stuk } = await tekst.read();
    if (done) break;
    n += stuk.length;
    archief.tekst(stuk);
    if (performance.now() - vorige > 100) { // scherm bijwerken
      terugStatus(`${naam}: ${Math.round(n / 1e6)} MB doorzocht…`);
      await new Promise((ok) => setTimeout(ok));
      vorige = performance.now();
    }
  }
  archief.klaar();
  const uitslagen = C.beoordeel(ritten, archief);
  for (const [id, u] of uitslagen) if (terug.ritten[id]) terug.ritten[id].uitslag = u;
  bewaarTerug();
  return uitslagen.size;
}

async function metSlot(werk) {
  if (bezig) return;
  bezig = true; renderMaanden();
  try { await werk(); } finally { bezig = false; renderTerug(); }
}

$('#terug-maanden').addEventListener('click', (e) => {
  if (e.target.closest('#terug-haal')) zoekVertragingen();
});
// vanzelf: alleen maanden met reizen die nog niet eerder in het archief zijn gezocht, want een maand is ongeveer 35 MB.
function zoekVertragingen(vanzelf) {
  return metSlot(async () => {
    let n = 0;
    for (const m of [...new Set((vanzelf ? nieuweRitten() : openRitten()).map((r) => r.datum.slice(0, 7)))].sort()) {
      if (!gepubliceerd(m) || zelfOphalen(m)) continue;
      terugStatus(`${maandNaam(m)} ophalen…`);
      try {
        const res = await fetch(`${WORKER_API}/api/archief/${m}`);
        if (!res.ok) throw new Error(`fout ${res.status}`);
        n += await verwerkArchief(res.body, maandNaam(m));
        for (const r of openRitten()) if (r.datum.startsWith(m)) r.gezocht = true;
        bewaarTerug();
      } catch { mislukt.add(m); }
    }
    terugStatus(`${meervoud(n, 'reis', 'reizen')} gecontroleerd.${mislukt.size ? ` Niet automatisch op te halen: ${[...mislukt].map(maandNaam).join(', ')}. Download die maand en lees het bestand in.` : ''}`);
  });
}

/* ---------- reizen vanzelf ophalen (Android-app) ---------- */
let kaartBezig = false;
function zetKaart(wijziging) {
  kaart = wijziging ? { ...kaart, ...wijziging } : {};
  try { localStorage.setItem(KAART_KEY, JSON.stringify(kaart)); } catch { /* geen opslag */ }
  renderKaart();
}
function renderKaart() {
  $('#kaart').classList.toggle('hidden', !ANDROID);
  $('#kaart-weg').classList.toggle('hidden', !kaart.gekoppeld);
  $('#kaart-vaak').classList.toggle('hidden', !kaart.gekoppeld);
  $('#kaart-vaak select').value = String(state.settings.ophalen);
  $('#kaart-haal').disabled = kaartBezig;
  $('#kaart-haal b').textContent = kaartBezig ? 'Reizen ophalen…' : kaart.inloggen ? 'Opnieuw inloggen' : kaart.gekoppeld ? 'Nu ophalen' : 'OV-chipkaart koppelen';
  $('#kaart-uitleg').textContent = kaart.inloggen ? 'Je inlog bij ov-chipkaart.nl is verlopen. Log in om nieuwe reizen op te halen.'
    : kaart.laatst ? `Laatst opgehaald: ${new Date(kaart.laatst).toLocaleString('nl-NL', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}`
    : 'Je logt in op ov-chipkaart.nl; daarna haalt de app je reizen van de laatste drie maanden op.';
}
function haalKaart(metInloggen) {
  if (kaartBezig) return;
  kaartBezig = true;
  zetKaart({ poging: Date.now() });
  window.OVAndroid.haalReizen(metInloggen);
}
// Wordt door de app aangeroepen met de stand van android/app/ophalen.js.
window.ovReizen = (tekst) => {
  kaartBezig = false;
  let uit = {};
  try { uit = JSON.parse(tekst); } catch { /* behandeld als fout */ }
  if (uit.stand !== 'klaar' || !Array.isArray(uit.transacties)) {
    if (uit.stand === 'inloggen') { zetKaart({ inloggen: true }); if (ACHTER) herinnerInloggen(); }
    else {
      renderKaart();
      if (uit.stand !== 'dicht') $('#kaart-uitleg').textContent = 'Ophalen is niet gelukt. Probeer het later opnieuw, of lees een csv in.';
    }
    if (ACHTER) achterKlaar(); else controleerVanzelf();
    return;
  }
  let nieuw = 0;
  for (const r of C.leesTransacties(uit.transacties)) if (!terug.ritten[r.id]) { terug.ritten[r.id] = r; nieuw++; }
  bewaarTerug();
  zetKaart({ gekoppeld: true, inloggen: false, laatst: Date.now() });
  renderTerug();
  if (ACHTER) { achterKlaar(); return; }
  zetAchtergrond();
  if (nieuw) toast(`${meervoud(nieuw, 'nieuwe reis', 'nieuwe reizen')} opgehaald`);
  controleerVanzelf(nieuw > 0);
};
// Vertragingen opzoeken kost ongeveer 35 MB per maand: vanzelf alleen zonder datalimiet en hooguit één keer per dag.
async function controleerVanzelf(nu) {
  if (!ANDROID || bezig || !window.OVAndroid.onbeperkt() || (!nu && Date.now() - (kaart.gecontroleerd || 0) < 864e5)) return;
  if (window.OVAndroid.zuinig() || !nieuweRitten().some((r) => gepubliceerd(r.datum.slice(0, 7)))) return;
  const eerst = new Set(openClaims().map(({ r }) => r.id));
  zetKaart({ gecontroleerd: Date.now() });
  await zoekVertragingen(true);
  const erbij = openClaims().filter(({ r }) => !eerst.has(r.id)).length;
  if (erbij) toast(`${meervoud(erbij, 'reis', 'reizen')} waarvoor je geld terug kunt vragen`, { label: 'Bekijken', fn: () => showTab('terug') });
}
/** Wanneer moeten de reizen weer opgehaald worden? Na een mislukte poging pas na zes uur opnieuw. Null: niet vanzelf. */
function kaartWanneer() {
  const dagen = Number(state.settings.ophalen);
  if (!kaart.gekoppeld || kaart.inloggen || !dagen) return null;
  return Math.max((kaart.laatst || 0) + dagen * 864e5, (kaart.poging || 0) + 6 * 36e5);
}
// Is de inlog verlopen, dan kan alleen de reiziger verder. Hooguit eens per week, en niet vaker dan het ophalen zelf.
function herinnerInloggen() {
  const om = Math.max(7, Number(state.settings.ophalen)) * 864e5;
  if (Date.now() - (kaart.herinnerd || 0) < om) return;
  zetKaart({ herinnerd: Date.now() });
  window.OVAndroid.meld('reizen', 'Log opnieuw in bij ov-chipkaart.nl', 'Je inlog is verlopen, dus nieuwe reizen worden niet opgehaald. Open OV-tool en kies bij Geld terug voor Opnieuw inloggen.');
}
$('#kaart-vaak select').addEventListener('change', (e) => { state.settings.ophalen = Number(e.target.value); saveState(); zetAchtergrond(); toast('Opgeslagen'); });
function kaartVanzelf() {
  if (!ANDROID) return;
  const wanneer = kaartWanneer();
  if (wanneer !== null && Date.now() >= wanneer) haalKaart(false);
  else if (!kaartBezig) controleerVanzelf();
}
$('#kaart-haal').addEventListener('click', () => haalKaart(true));
$('#kaart-weg').addEventListener('click', () => {
  window.OVAndroid.vergeetKaart();
  kaartBezig = false;
  zetKaart(null);
  zetAchtergrond();
  toast('OV-chipkaart ontkoppeld. Je opgehaalde reizen blijven staan.');
});
renderKaart();

$('#terug-maanden').addEventListener('change', (e) => {
  if (e.target.id !== 'terug-archief') return;
  const bestanden = [...e.target.files];
  metSlot(async () => {
    let n = 0;
    try {
      for (const f of bestanden) n += await verwerkArchief(f.stream(), f.name);
      terugStatus(n ? `${meervoud(n, 'reis', 'reizen')} gecontroleerd.` : 'Dit bestand bevat geen dagen waarop je nog te controleren reizen hebt.');
    } catch (err) { terugStatus(`Inlezen mislukt: ${err.message}`); }
  });
});

$('#terug-wis').addEventListener('click', () => {
  const oud = terug;
  terug = { ritten: {} };
  bewaarTerug(); terugStatus(''); renderTerug();
  toast('Reizen en claims gewist', { label: 'Ongedaan maken', fn: () => { terug = oud; bewaarTerug(); renderTerug(); } });
});
