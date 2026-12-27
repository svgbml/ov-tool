# OV-tool – storingen & vertragingen

Webapp (installeerbaar als app/PWA) die je vaste treintrajecten bewaakt via de NS-API:
actuele vertrektijden, vertraging, uitval, storingen/werkzaamheden en een **alternatief** (de eerstvolgende goede trein).

**Live:** https://svgbml.github.io/ov-tool/

## Functies
- **Trajecten** invoeren: van/naar-station, dagen, tijdvenster en meldingsdrempel (min vertraging).
  Standaard: Tilburg ⇄ Breda, ma–vr 07:30–19:00, melden vanaf 5 min.
- **Live**: per traject de volgende treinen binnen het venster; buiten het venster de eerste treinen van het volgende venster.
- **Storingen** op het traject (Disruptions API), overige meldingen rond de stations ingeklapt.
- **Browsermeldingen** bij vertraging ≥ drempel, uitval of storing (zolang de app open staat), inclusief alternatief.
- **Geld terug bij vertraging**: leest je reishistorie, zoekt de vertraging van elke treinreis op en zet claims klaar (zie hieronder).
- **Export/import** van trajecten als JSON.
- **Uiterlijk**: 5 thema's (Minimal (standaard), Spoor, Oceaan, Vertrekbord, Bloesem), elk in licht en donker, of automatisch volgens het systeem.
- Trajecten en reizen staan lokaal in de browser (localStorage).

## Geld terug bij vertraging
1. Download je transactieoverzicht als csv op [ov-chipkaart.nl](https://www.ov-chipkaart.nl/) en lees het in bij *Geld terug*. Naam en kaartnummer worden niet bewaard.
2. Zoek de vertragingen op. Die komen uit het [treinarchief van Rijden de Treinen](https://www.rijdendetreinen.nl/en/open-data/train-archive) (CC BY 4.0), dat per maand verschijnt, begin volgende maand. Met de Worker gaat dat met één knop; zonder Worker download je het maandbestand zelf en lees je het in.
3. Controleer de claim en dien hem in via Mijn NS. De app dient zelf niets in en vraagt niet om je inloggegevens.

**Berekening.** Vanaf je check-in zoekt de app de vroegst mogelijke aankomst volgens de dienstregeling en de vroegst mogelijke werkelijke aankomst, met overstappen. Het verschil is de vertraging. Checkte je eerder uit, dan telt die tijd. Lang op het station blijven telt dus niet mee.

**Regels.** [NS](https://www.ns.nl/en/service-and-contact/refund/compensation-money-back-in-case-of-delay) betaalt vanaf 30 minuten 50% en vanaf 60 minuten 100% van de ritprijs; bij het studentenreisproduct € 2,32 en € 4,64 (stand 10 december 2025). [Indienen kan tot drie maanden na de reis, en minder dan € 2,30 wordt niet uitbetaald](https://www.ns.nl/en/service-and-contact/refund/refunds-for-delays-on-a-domestic-route).

**OV-pas.** OVpay heeft geen openbare API. De app leest wel json met ritten zoals de onofficiële client [ovpay.py](https://github.com/Soheab/ovpay.py) die ophaalt. Dat is niet met een echte OV-pas getest. De sessiecookie die ovpay.py nodig heeft geeft toegang tot je hele account: bewaar die alleen op je eigen apparaat en zet hem nooit in deze repository.

**Beperkingen.** Alleen treinreizen; de afwijkende regeling voor Intercity direct (vanaf 15 minuten) en die van andere vervoerders zitten er niet in.

Testen: `cd worker && npm test`.

## Installeren
1. Vraag een sleutel aan op [apiportal.ns.nl](https://apiportal.ns.nl/) → product **Ns-App** (bevat de Reisinformatie API) → kopieer de primary key.
2. Open de app → *Instellingen* → plak de sleutel → *Sleutel testen* → *Opslaan*.
3. Telefoon/pc: via het browsermenu "Installeren" / "Toevoegen aan beginscherm".

## Gebruikte endpoints
- `GET /reisinformatie-api/api/v3/trips` – reisadviezen (vertraging, uitval, alternatief)
- `GET /disruptions/v3/station/{code}` – storingen en werkzaamheden per station
- `GET /nsapp-stations/v3` – stationssuggesties

## Gepland
- Achtergrond-checker (GitHub Actions cron) met push via ntfy/Telegram, zodat meldingen ook komen als de app dicht is.
- Koppeling met Google Agenda: alleen checken op dagen met les/dienst.
- Bus/tram via OVapi.

Data: NS. Deze app is niet van of door NS.
