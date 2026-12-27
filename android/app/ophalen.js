/* Draait in de pagina "Mijn OV-reishistorie" van ov-chipkaart.nl, in het venster dat de app daarvoor opent.
 * Vraagt met de eigen, ingelogde sessie de transacties van de laatste drie maanden op, net als die pagina zelf.
 * Het inlogbewijs blijft in deze pagina: de app krijgt alleen de transacties, zonder kaartnummer.
 * Geeft steeds de stand terug: { stand: 'bezig' | 'inloggen' | 'klaar' | 'fout', transacties? } */
(() => {
  const nu = window.__ovtool;
  if (nu && (nu.stand !== 'inloggen' || nu.loopt)) return JSON.stringify(nu);
  const mijn = window.__ovtool = { stand: nu ? 'inloggen' : 'bezig', loopt: true };
  const DAG = 864e5;
  const iso = (t) => new Date(t).toISOString().slice(0, 10);
  (async () => {
    const s = await fetch('/api/auth/session').then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (!s?.id_token) { mijn.stand = 'inloggen'; return; }
    mijn.stand = 'bezig';
    const vraag = async (pad, body) => {
      const r = await fetch(`/backend/moc/${pad}`, {
        method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'Accept-Language': 'nl-NL', Authorization: `Bearer ${s.id_token}` },
      });
      if (!r.ok) throw new Error(String(r.status));
      return r.json();
    };
    const { cards } = await vraag('cards/retrieve');
    const transacties = [];
    let gelukt = 0;
    for (const [nr, kaart] of cards.entries()) {
      let k;
      // Een verlopen kaart geeft hier een fout en wordt overgeslagen.
      try { k = await vraag(`cards/retrievedetails?hashedMediumId=${encodeURIComponent(kaart.hashedMediumId)}`); } catch { continue; }
      // De site geeft hooguit 31 dagen per keer; drie maanden is de indientermijn van NS.
      for (let eind = Date.now(), n = 0; n < 3; n++, eind -= 31 * DAG) {
        const { cardTransactionSummaries: lijst } = await vraag('cardtravelhistory/cardtransactions', {
          mediumId: k.mediumId, expiryDate: k.cardStatus.expiryDate.slice(0, 10),
          dateFilter: { start: iso(eind - 30 * DAG), end: iso(eind) }, transactionKindFilter: null,
        });
        for (const t of lijst || []) {
          transacties.push({ kaart: nr, soort: t.transactionName, tijd: t.transactionDateTime, plek: t.transactionInfo, van: t.checkInInfo, product: t.productInfo, bedrag: t.fare });
        }
      }
      gelukt++;
    }
    if (!gelukt) throw new Error('geen kaart');
    Object.assign(mijn, { stand: 'klaar', transacties });
  })().catch(() => { mijn.stand = 'fout'; }).finally(() => { mijn.loopt = false; });
  return JSON.stringify(mijn);
})();
