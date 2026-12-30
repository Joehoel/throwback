# Lokale index (Room) als bron van waarheid, gevuld via Graph delta, met Coil-cache

De bibliotheek telt tienduizenden foto's in een diepe mappenboom. Eisen: snel kunnen starten zonder eerst alles te laden, nieuwe foto's vanzelf oppikken, cachen binnen een opslag-budget, en haperingsvrij vooruit/terug.

Gekozen architectuur (volgt Google's aanbevolen "netwerk → database → UI"-patroon):

- **Room (SQLite)** is de lokale index en bron van waarheid; de Fotoshow speelt uitsluitend uit de index.
- **Microsoft Graph** (delegated, scope `Files.Read`) vult de index. De eerste crawl streamt pagina's binnen — afspelen begint zodra de eerste pagina er is. Daarna haalt `delta` op de gekozen Hoofdmap elke 10 minuten alleen wijzigingen op, vanaf de bewaarde `@odata.deltaLink`. Geen webhooks (bestaan niet voor consumenten-OneDrive).
- **Coil** decodeert de beelden. `SlideWindow` houdt ze in een begrensde geheugencache. We laden TV-formaat thumbnails (~1920px) i.p.v. volle resolutie. Thumbnail-/download-URL's zijn kortlevend en worden niet opgeslagen — vlak vóór weergave ververs je ze per `id`.
- **Afspeellijst** in geheugen, met een prefetch-venster rond de huidige positie. Zie update 4 en 5 voor de volgorde.

## Considered Options

- **Paging 3 met RemoteMediator** — het canonieke netwerk→DB→UI-patroon. We lenen het *principe* (Room als bron van waarheid), maar niet de Paging-UI-laag: die is voor scrollende lijsten, niet voor een slideshow met shuffle en handmatig vooruit/terug. In plaats daarvan een eigen lichte sequencer.
- **Elke start volledig opnieuw scannen** — verworpen: minuten wachten bij de aantallen hier.

## Consequences

- Referentie-implementatie om uit te leren: AerialViews (Android TV-screensaver in Kotlin met remote-media + caching).
- Vroege verificatie nodig dat het `description`-veld via Graph terugkomt (zie ADR-0002).

## Update (2026-05-29) — delta geeft géén `description`

In de [proef met één map](https://github.com/Joehoel/throwback/blob/4d35c001ae78291e1e753e1d0964bf1ecd300204/scripts/probe_delta_description.py) en de [vergelijking over de hele drive](https://github.com/Joehoel/throwback/blob/4d35c001ae78291e1e753e1d0964bf1ecd300204/scripts/check_delta.py) ontbrak `description` in de delta-respons van OneDrive Personal, ook met `$select`. Via `children` en `GET` kwam het veld wel terug.

Gevolgen voor het ontwerp:
- **Initiële index gaat via een recursieve `children`-crawl** in plaats van delta. `children` levert per foto de `description`, en tijdens het aflopen kennen we per map al de gebeurtenis + jaar (uit het pad). Streamt map-voor-map, dus afspelen kan vroeg starten.

## Update 2 (2026-05-29) — hybride delta-verversing, ingebedde EXIF-bijschriften, geocoden bij indexeren

Empirisch onderzocht op de echte familie-bibliotheek (read-only via het toestel-token):

- **Bijschrift staat soms alleen in de ingebedde fotometadata.** OneDrive's nieuwe persoonlijke
  opslag-backend (item-id's met `!s…`, uploads vanaf ~april 2025) geeft het bijschrift níét meer terug
  als `driveItem.description` — ook niet via `GET`, listItem-velden of een extra scope. Het stáát wel in
  het bestand: Windows' "Details"-tabblad (Titel/Onderwerp/Opmerkingen) schrijft naar EXIF
  `ImageDescription` + XMP `dc:description`/`dc:title`. Oudere foto's hadden dat nog wél in
  `driveItem.description` (OneDrive extraheerde het toen). **Gevolg:** als `driveItem.description` leeg is,
  lezen we het bijschrift uit de ingebedde metadata. EXIF/XMP zit vooraan in de JPEG (meestal binnen ~16 KB), dus
  een begrensde Range-`GET` van 128 KB, zo nodig tot 1 MB, volstaat — geen volledige download. Zie `ExifCaption` /
  `readMetadataHeader`. Geen extra Graph-scope nodig (`Files.Read` mag content lezen).
- **Hybride verversing.** De eerste keer een volledige `children`-crawl; daarna haalt een periodieke
  (10 min) delta alleen wijzigingen op. Delta levert geen `description`, dus per gewijzigd item halen
  we het volledige item op. Verwijderingen vallen uit de lopende afspeellijst.
- **Locatie wordt bij het indexeren gegeocodet** naar een plaats-label (kolom `place`) i.p.v. per
  weergave. Zie `PlaceResolver` / `PlaceLabel`.

## Update 3 (2026-05-30) — Room, geocoden ontkoppeld + geclusterd

- **Handgeschreven Room-migraties**, met de geëxporteerde schema's in `app/schemas` als controle.
  De index is een herbouwbare cache (OneDrive is bron van waarheid, ADR-0001). Ontbreekt een migratie,
  dan volgt `fallbackToDestructiveMigration` met één re-crawl.
- **Eén model.** `PhotoRow` is tegelijk domeinmodel én Room-`@Entity` — geen aparte entity + mapper +
  doorgeef-wrapper (die voegde niets toe). De `@Dao` ís de persistentie-interface; de engines praten er
  rechtstreeks tegenaan via suspend-functies (Room dispatcht zelf, dus de `withContext(Dispatchers.IO)`
  wrappers vervielen).
- **Geocoden ontkoppeld van de crawl.** Voorheen blokkeerde de seriële geocode-stap (80 ms/foto +
  synchrone `Geocoder`) elke crawl-batch. Nu schrijft de crawl alleen rijen weg (afspelen start direct)
  en draait het reverse-geocoden als aparte, **parallelle** pass (per zes tegelijk; async
  `Geocoder`-listener-API op API 33+, sync-fallback daaronder).
- **Clusteren per gebeurtenis** (`GeoCluster`): foto's van dezelfde gebeurtenis binnen één grove cel
  (~111 m) delen één opzoeking — O(gebeurtenissen) i.p.v. O(foto's). De gebeurtenis in de clustersleutel
  voorkomt dat verschillende gebeurtenissen op één plaats-label worden geveegd.

## Update 4 (2026-05-30) — shuffle als *bag* i.p.v. vaste geschudde lijst

De afspeellijst was een vooraf-geschudde lijst + `currentIndex` (zie de oorspronkelijke beslissing
hierboven). Dat botste met het incrementeel opbouwen van de index: de crawl levert één map-batch per
stap, en latere batches konden alleen worden áángeplakt. Gevolg: de show speelde map-voor-map af
(elke map intern geschud, maar de mappen netjes na elkaar) — de globale shuffle was weg.

- **`ShufflePlaylist` is nu een shuffle-bag.** Foto's worden één voor één willekeurig getrokken uit een
  pool van nog-niet-getoonde ids. Is de pool leeg, dan begint een nieuwe ronde (de hele collectie schudt
  opnieuw), dus de loop herhaalt nooit dezelfde volgorde, en de eerste foto van een nieuwe ronde is nooit
  de net getoonde (geen directe herhaling op de naad).
- **Groei is triviaal.** `append` laat nieuwe ids gewoon in de pool van de huidige ronde vallen, waar ze
  meteen even waarschijnlijk getrokken worden als al het andere — de shuffle blijft globaal terwijl de
  bibliotheek binnenstroomt. Geen interleave-truc meer nodig.
- **Prefetch klopt nu exact.** Een kleine vooruit-getrokken buffer (`upcoming`) voedt het prefetch-venster
  én bepaalt wat `next()` daarna teruggeeft, in precies die volgorde — we warmen dus de échte volgende
  foto's, niet een voorspelling.
- **`previous()` loopt terug door een `history`** (geclamped aan het sessiebegin; er is niets vóór de
  start). De history is begrensd (`MAX_HISTORY`) zodat een dagenlange show 'm niet onbeperkt laat groeien.
- **`ordered` (chronologisch, shuffle uit) blijft een lineaire lijst met wrap-around** — ongewijzigd.

## Update 5 (2026-12-23) — afwisseling tussen gebeurtenissen en één scan per hoofdmap

De Fotoshow groepeert de resterende foto’s per volledig mappad. De kans om een map
te trekken hangt af van het aantal resterende foto’s. Recent getoonde mappen slaan
een of meer beurten over zolang er genoeg keuze is. Heeft één map de meerderheid,
dan verdelen de overige foto’s de grootste map zo gelijkmatig mogelijk over de ronde.
Vooruitladen stopt bij de rondegrens. Nieuwe foto’s en verplaatste foto’s kunnen de
vooruitgekozen volgorde wijzigen. De huidige foto en de terugbladergeschiedenis blijven staan.

De index bewaart een foto per combinatie van hoofdmap en OneDrive-id. Zo blijft de
index van een bovenliggende map compleet na een bezoek aan een submap. De eerste
scan verwerkt iedere pagina direct, zonder aparte telronde. Alleen een voltooide
scan mag ontbrekende foto’s opruimen en de nieuwe deltalink vastleggen. De app
leest ontbrekende beschrijvingen bij het tonen van de foto volgens
[ADR-0019](0019-bestandsmetadata-als-bron-van-waarheid.md).

## Update 6 — toegang, opslag en herstel

De TV bewaart één geverifieerde persoonlijke drive per installatie. Een nieuwe koppeling
mag de oude index alleen hergebruiken als de drive en de bekende eigenaar overeenkomen.
De index bewaart per Hoofdmap en item-id een rij. De sleutel voor het refresh-token blijft in
Android Keystore. Android-back-ups en apparaatoverdracht sluiten de koppeling en de index uit.

Vraag vóór de recursieve scan een checkpoint voor de Hoofdmap. Verwerk daarna de wijzigingen
sinds dat moment. Bewaar het volgende checkpoint pas na de indexwijzigingen. Een verlopen
checkpoint, mapwijziging of onbekende verwijdering leidt tot een nieuwe scan van de gekozen tak.
Als [delta op een specifieke map](../research/graph-delta-scope.md) ontbreekt, blijft de scan
bruikbaar en probeert de TV het later opnieuw. Bij gelijktijdige wijzigingen kan in die situatie
een volgende scan nodig zijn. De TV vraagt nooit stilzwijgend een feed voor de hele drive aan.

Controleer de actuele ouderketen bij indexeren, vooruitladen en tonen. Toon alleen een
geslaagd gedecodeerde foto met het bijbehorende onderschrift. De app en de screensaver delen
een begrensde geheugencache en [één fotolaag](0032-fotoshow-op-de-schermklok.md). Er is geen permanente beeldcache of externe foutregistratie.

## Update 7 (2026-12-30) — sneller naar de eerste foto

Op een KPN-tv met 20.130 foto's duurde een koude start met een releasebuild 6,3 tot
6,7 seconden vanaf het openen van de app tot de eerste foto. Met de aanpassingen hieronder
is dat 3,2 tot 3,9 seconden (drie metingen per versie).

- **De eerste foto wacht niet op de afspeellijst.** Het inlezen van alle rijen kost de TV
  anderhalve seconde. Bij shuffle loot één query de eerste foto uit de foto's met de meeste
  zichtbare informatie. Die downloadt terwijl de lijst laadt en is daarna het begin van de
  shuffle. Bij chronologisch afspelen en bij meerdere bronnen bepaalt de volledige lijst
  nog steeds de eerste foto.
- **Bekende oudermappen worden gelijktijdig gecontroleerd.** De app onthoudt in het geheugen
  welke map onder welke hangt en vraagt die mappen in één keer op. Elke controle leest nog
  steeds elke map opnieuw en vergelijkt iedere ouderrelatie. Een verouderde gok kost alleen
  een extra verzoek.
- **De app vernieuwt de aanmelding meteen**, terwijl Room opent.
- **Een nieuwe scan herstart de eerste download niet.** Die foto krijgt vlak voor weergave
  al een eigen toegangscontrole.

Een debugbuild draait op deze TV ongecompileerd en deed er 15 seconden over. Meet laadtijden
daarom met een releasebuild. Volledig vooraf compileren maakte de releasebuild niet sneller.

## Vervolgontwerp

[ADR-0030](0030-fotoshow-met-verwisselbare-bronnen.md) legt vast welke taken bij de
fotobron horen en hoe meerdere verzamelingen de index delen.
[ADR-0031](0031-opnamedatum-uit-exif.md) herziet de keuze voor het jaar uit het pad.
De [OneDrive-proeven](../research/onedrive-performance.md) beschrijven hoe we de
netwerkkosten kunnen verlagen met behoud van de toegangscontroles.
