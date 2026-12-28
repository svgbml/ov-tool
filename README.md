# OV-tool – storingen & vertragingen

Webapp (installeerbaar als app/PWA) die je vaste treintrajecten bewaakt via de NS-API:
actuele vertrektijden, vertraging, uitval, storingen/werkzaamheden en een **alternatief** (de eerstvolgende goede trein).

**Live:** https://svgbml.github.io/ov-tool/

## Functies
- **Trajecten** invoeren: van/naar-station, dagen, tijdvenster en meldingsdrempel (min vertraging).
  Standaard: Tilburg ⇄ Breda, ma–vr 07:30–19:00, melden vanaf 5 min.
- **Vandaag**: welke trein je neemt om op tijd in de les te zijn, met een dagbalk en een daglijn, en welke trein je daarna terug neemt. Zonder lesrooster zie je per traject de volgende treinen.
- **Week**: dezelfde balk voor elke lesdag. Een afwijkende dag pas je los aan.
- **Rooster inlezen**: een agendabestand (.ics) bepaalt per datum je lestijd, van de eerste tot en met de laatste les. Je kiest zelf welke afspraken meetellen. In de Android-app kun je ook een agenda op je telefoon kiezen, zoals Google Agenda (alleen lezen, zonder aparte inlog), of een agendalink volgen. De link en de naam van de agenda blijven op je apparaat en gaan niet mee in de export; de ingelezen lestijden wel.
- **Reistijd rond je les**: tussen aankomst en les rekent de app de reis van station naar school mee, plus een marge. Standaard 15 minuten heen, 15 minuten terug en 5 minuten marge, aan te passen bij *Trajecten*.
- **Drukteverwachting** van NS bij elke trein: rustig, gemiddeld druk of druk. Wordt je trein druk, dan noemt de app een rustiger trein die ook past, hooguit drie kwartier eerder (heen) of later (terug).
- **Storingen** op het traject (Disruptions API), overige meldingen rond de stations ingeklapt.
- **Browsermeldingen** bij vertraging ≥ drempel, uitval of storing (zolang de app open staat), inclusief alternatief.
- **Geld terug bij vertraging**: leest je reishistorie, zoekt de vertraging van elke treinreis op en zet claims klaar (zie hieronder).
- **Maandoverzicht**: per maand je treinreizen, vertraging in totaal en per traject, en wat je terug kunt vragen, hebt ingediend of ontvangen. Op te slaan als csv. De cijfers van een maand zijn er zodra het treinarchief die maand heeft, begin volgende maand.
- **Export/import** van trajecten en rooster als JSON.
- **Uiterlijk**: 6 thema's (Daglijn (standaard), Minimal, Spoor, Oceaan, Vertrekbord, Bloesem), elk in licht en donker, of automatisch volgens het systeem.
- Trajecten, rooster en reizen staan lokaal op het apparaat (localStorage).

## Geld terug bij vertraging
1. Download je transactieoverzicht als csv op [ov-chipkaart.nl](https://www.ov-chipkaart.nl/) en lees het in bij *Geld terug*. Naam en kaartnummer worden niet bewaard.
2. Zoek de vertragingen op. Die komen uit het [treinarchief van Rijden de Treinen](https://www.rijdendetreinen.nl/en/open-data/train-archive) (CC BY 4.0), dat per maand verschijnt, begin volgende maand. Met de Worker gaat dat met één knop; zonder Worker download je het maandbestand zelf en lees je het in.
   In de Android-app hoeven stap 1 en 2 niet met de hand: na *OV-chipkaart koppelen* log je in op ov-chipkaart.nl en haalt de app je reizen op, daarna elke dag, week of maand vanzelf zolang je inlog geldig is. De app leest je wachtwoord niet en bewaart geen kaartnummer. Vertragingen zoekt hij vanzelf op bij een verbinding zonder datalimiet. Dit gebruikt de interne adressen van de site en kan stoppen als ov-chipkaart.nl verandert.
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

## Android-app
**[Download de nieuwste APK](https://github.com/svgbml/ov-tool/releases/latest/download/OV-tool.apk)** (alle versies staan bij [Releases](https://github.com/svgbml/ov-tool/releases)).

`android/app` bevat een losse Android-app (Android 8 of nieuwer) met de webapp erin. Die heeft geen eigen server nodig: de app haalt de gegevens van NS en van het treinarchief zelf op. Bouwen: zie `android/app/build.sh`.

**Meldingen.** Aan te zetten bij *Instellingen → Meldingen*, ook als de app dicht is:
- *Vertrektijd*: 10 minuten voordat je van huis moet, en aan het einde van je les met de trein terug.
- *Vertraging en uitval*: vanaf drie kwartier voor de vertrekmelding, en vanaf een half uur voor het einde van je les. Alleen als er iets verandert.
- *Roosterwijzigingen*: als een lestijd in de komende twee weken verandert.

De app zet hiervoor een wekker en laadt de webapp dan kort zonder scherm (`Controle.java`). Er is geen server bij nodig. Android houdt in rust het netwerk tegen; zet daarom *Accubeperking uitzetten* aan.

**Batterij.** Op een lesdag wekt de app je telefoon ongeveer zeven keer, op andere dagen niet of een enkele keer. Rooster en reizen bijwerken gebeurt pas als je telefoon toch al wakker is. De treinen van morgen worden vooraf opgezocht, zodat er 's nachts geen controle nodig is. Met batterijbesparing aan blijven alleen de controles op het moment van vertrek over en worden er geen reizen opgehaald. Mislukt een controle vaker, dan wordt de wachttijd steeds langer.

Zonder verbinding krijg je de trein die eerder is opgezocht, met de mededeling dat vertraging niet gecontroleerd is. Na *Gedwongen stoppen* komen er geen meldingen tot je de app weer opent.

**Widget.** Zet hem op je startscherm via *Instellingen → Widget op je startscherm zetten*, of via de widgetlijst van Android. Hij toont je volgende trein met spoor, vertraging en drukte: eerst de trein naar je les, na vertrek de trein terug, daarna die van je volgende lesdag. De widget wekt je telefoon niet; hij wordt bijgewerkt als die al wakker is. *Stand van* geeft aan hoe oud de gegevens zijn, en met het pijltje werk je hem zelf bij. Tekenen gebeurt in `Widget.java`, wat er staat bepaalt `widget.js`.

**Reizen vanzelf ophalen.** Na het koppelen van je OV-chipkaart haalt de app je reizen elke dag, week of maand op, ook als de app dicht is. Dat werkt zolang je inlog bij ov-chipkaart.nl geldig is. Is die verlopen, dan vraagt de app hooguit eens per week om opnieuw in te loggen.

**Updates.** De app zoekt één keer per dag, of via *Instellingen → App-versie*, in `android/uitgave` op de hoofdtak van deze repository. Is de versie daar hoger, dan haalt de app die op, controleert de controlesom en laat Android om bevestiging vragen. Android weigert een update met een andere handtekening. Een nieuwe uitgave maak je met een hoger `APP_CODE`; na samenvoegen met `main` krijgen gebruikers hem aangeboden. De workflow *Release* zet hem dan ook bij Releases.

 Bewaar de sleutel waarmee je ondertekent buiten deze repository; een update installeert alleen met dezelfde sleutel.

De oudere variant in `android/build-apk.sh` opent de website en werkt alleen als de Worker online staat.

## Gebruikte endpoints
- `GET /reisinformatie-api/api/v3/trips` – reisadviezen (vertraging, uitval, alternatief)
- `GET /disruptions/v3/station/{code}` – storingen en werkzaamheden per station
- `GET /nsapp-stations/v3` – stationssuggesties

## Gepland
- Bus/tram via OVapi.

Data: NS. Deze app is niet van of door NS.
