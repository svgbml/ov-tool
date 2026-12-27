'use strict';

/* OV-tool – beslist welke meldingen nu nodig zijn en wanneer de volgende controle moet zijn.
 * Geen DOM en geen netwerk, zodat dit los te testen is. De Android-app voert het uit terwijl de app dicht is. */

globalThis.OVMeldingen = (() => {
  const P = globalThis.OVPlanning;
  const MIN = 60000;
  const LOOD = 10;       // zoveel minuten voor vertrek van huis komt de melding
  const VOORAF = 60;     // zolang voor die melding begint het letten op vertraging
  const EERSTE = 240;    // eerste controle, in minuten voor het moment waarop je op het station moet aankomen
  const NA_LES = 30;     // begint zoveel minuten voor het einde van de les met letten op de terugreis
  const STAP = 15;       // tussen twee controles; Android laat er in rust hooguit één per negen minuten toe

  const pad = (n) => String(n).padStart(2, '0');
  const tijd = (x) => { const d = new Date(x); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const min = (n) => `${n} ${n === 1 ? 'minuut' : 'minuten'}`;
  const ms = (x) => new Date(x).getTime();
  const spoor = (t) => (t.aTrack ? ` van spoor ${t.aTrack}` : '');

  /** Volgend controlemoment op weg naar `doel`, zonder vlak ervoor nog een extra controle. */
  const stap = (nu, doel) => (doel <= nu || doel - (nu + STAP * MIN) >= 10 * MIN ? nu + STAP * MIN : doel);
  /** Na de vertrekmelding: blijven controleren tot de trein weg is. */
  const naVertrek = (k, nu) => Math.max(nu + 9 * MIN, Math.min(ms(k.aDep) + 2 * MIN, nu + STAP * MIN));
  /** Vertrek van huis: gerekend met de geplande tijd, want een vertraging kan kleiner worden. */
  const vanHuis = (t, huis) => ms(t.pDep) - huis * MIN;

  function verslag(t, zeker) {
    if (!zeker) return 'Vertraging en uitval zijn niet gecontroleerd: er was geen verbinding.';
    return t.delay > 0 ? `De trein heeft ${min(t.delay)} vertraging.` : t.sev === 'ok' ? 'De trein rijdt op tijd.' : '';
  }
  const school = (k) => (k.over === undefined ? '' : k.over >= 0 ? `Je bent ${min(k.over)} voor je les op school.` : `Je komt ${min(-k.over)} te laat in de les.`);
  const zin = (...delen) => delen.filter(Boolean).join(' ');

  /** Kenmerk van een probleem: verandert dat, dan volgt een nieuwe melding. Leeg: alles volgens plan. */
  function kenmerk(k) {
    if (!P.letOp(k)) return '';
    return [k.gepland?.key, k.keus?.key, k.keus?.sev, Math.floor((k.keus?.delay || 0) / 5), k.over < 0].join('|');
  }

  /**
   * nu: Date; les: { start, eind } van vandaag of null; plan: { heen, terug } van nu, of null als ophalen niet lukte;
   * verwacht: laatst bekende { heen, terug }; g: geheugen van vandaag; r: rooster; keuzes: { vertrek, vertraging };
   * reden(trein): uitleg bij een vertraagde of vervallen trein.
   * Geeft { stuur: [{ soort, titel, tekst }], geheugen, volgende } met volgende in ms, of null als er vandaag niets meer komt.
   */
  function beslis({ nu, les, plan, verwacht, g, r, keuzes, reden = () => '' }) {
    const dag = P.isoDag(nu);
    const geheugen = g?.dag === dag ? { ...g } : { dag };
    const stuur = [];
    if (!les) return { stuur, geheugen, volgende: null };
    const t = +nu;
    const zeker = !!plan;
    const letten = (soort, k, extra) => {
      if (!keuzes.vertraging || !zeker) return;
      const nieuw = kenmerk(k);
      const oud = geheugen[`let-${soort}`] || '';
      if (nieuw === oud) return;
      geheugen[`let-${soort}`] = nieuw;
      if (!nieuw) stuur.push({ soort: `let-${soort}`, titel: `De ${tijd(k.keus.pDep)} rijdt weer volgens plan`, tekst: extra });
      else {
        const anders = k.keus && k.gepland && k.gepland.key !== k.keus.key;
        const titel = !k.keus ? (soort === 'heen' ? 'Geen trein gevonden voor je les' : 'Geen trein terug gevonden')
          : k.over < 0 ? `Je komt ${min(-k.over)} te laat in de les`
          : anders ? `Neem de ${tijd(k.keus.pDep)} in plaats van de ${tijd(k.gepland.pDep)}`
          : k.keus.delay > 0 ? `De ${tijd(k.keus.pDep)} heeft ${min(k.keus.delay)} vertraging` : `Let op bij de ${tijd(k.keus.pDep)}`;
        const uitleg = reden(anders || !k.keus ? k.gepland : k.keus);
        stuur.push({ soort: `let-${soort}`, titel, tekst: zin(uitleg === `${titel}.` ? '' : uitleg, k.keus ? extra : 'Kijk in de NS-app.') });
      }
    };

    /* heenreis */
    const heen = zeker ? plan.heen : verwacht?.heen ? { keus: verwacht.heen, ...P.binnenkomst(verwacht.heen, les, r) } : null;
    if (t < +les.start && !heen?.weg) {
      const opStation = +P.uiterlijkeAankomst(les, r);
      const eerste = opStation - EERSTE * MIN;
      if (!heen?.keus) {
        const nood = opStation - (r.huis + VOORAF + 15) * MIN;
        if (t < eerste) return { stuur, geheugen, volgende: eerste };
        if (t >= nood && zeker) letten('heen', { keus: null, gepland: heen?.gepland }, '');
        else if (t >= nood && !geheugen.fout) {
          geheugen.fout = true;
          stuur.push({ soort: 'let-heen', titel: `Les om ${tijd(les.start)}, treinen onbekend`, tekst: 'De reisinformatie is niet op te halen. Kijk in de NS-app.' });
        }
        return { stuur, geheugen, volgende: Math.min(+les.start, t + STAP * MIN) };
      }
      const k = heen.keus;
      const weg = vanHuis(k, r.huis);
      const meld = weg - LOOD * MIN;
      const let0 = meld - VOORAF * MIN;
      if (t < ms(k.aDep)) {
        const vertrek = r.huis ? `Vertrek om ${tijd(weg)} van huis.` : '';
        if (t >= let0) letten('heen', heen, zin(vertrek, school(heen)));
        if (t >= meld - MIN / 2 && !geheugen.heen) {
          geheugen.heen = true;
          if (keuzes.vertrek) stuur.push({ soort: 'heen', titel: r.huis ? `Vertrek om ${tijd(weg)} van huis` : `Je trein gaat om ${tijd(k.pDep)}`, tekst: zin(`Trein van ${tijd(k.pDep)}${spoor(k)}.`, verslag(k, zeker), school(heen)) });
        }
        const volgende = t < eerste ? eerste : t < let0 ? let0 : t < meld - MIN / 2 ? stap(t, meld) : naVertrek(k, t);
        return { stuur, geheugen, volgende };
      }
    }

    /* terugreis */
    const terug = zeker ? plan.terug : verwacht?.terug ? { keus: verwacht.terug } : null;
    const begin = +les.eind - NA_LES * MIN;
    if (t < begin) return { stuur, geheugen, volgende: begin };
    if (terug?.weg || t > +les.eind + 180 * MIN) return { stuur, geheugen, volgende: null };
    const k = terug?.keus;
    if (!k) { if (zeker) letten('terug', { keus: null, gepland: terug?.gepland }, ''); return { stuur, geheugen, volgende: t + STAP * MIN }; }
    if (t >= ms(k.aDep) + MIN) return { stuur, geheugen, volgende: null };
    letten('terug', terug, `Trein van ${tijd(k.pDep)}${spoor(k)}, aankomst ${tijd(k.aArr)}.`);
    if (t >= +les.eind - MIN / 2 && !geheugen.terug) {
      geheugen.terug = true;
      if (keuzes.vertrek) stuur.push({ soort: 'terug', titel: `Terug met de ${tijd(k.pDep)}${spoor(k)}`, tekst: zin(verslag(k, zeker), `Aankomst om ${tijd(k.aArr)}.`) });
    }
    return { stuur, geheugen, volgende: t < +les.eind - MIN / 2 ? stap(t, +les.eind) : naVertrek(k, t) };
  }

  /** Eerste controle voor een les op een latere dag. */
  const eersteControle = (les, r) => +P.uiterlijkeAankomst(les, r) - EERSTE * MIN;

  /** Melding over lestijden die door een nieuwe versie van de agenda veranderd zijn, of null. */
  function roosterMelding(wijzigingen) {
    if (!wijzigingen.length) return null;
    const les = (l) => (l ? `${l.start} tot ${l.eind}` : 'geen les');
    const regel = (w) => `${w.dag.toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long' })}: ${les(w.wordt)} (was ${les(w.was)})`;
    const meer = wijzigingen.length - 4;
    return {
      soort: 'rooster', titel: wijzigingen.length === 1 ? 'Je lesrooster is gewijzigd' : `Je lesrooster is op ${wijzigingen.length} dagen gewijzigd`,
      tekst: [...wijzigingen.slice(0, 4).map(regel), ...(meer > 0 ? [`En nog ${meer} ${meer === 1 ? 'dag' : 'dagen'}.`] : [])].join('\n'),
    };
  }

  return { beslis, eersteControle, roosterMelding };
})();
