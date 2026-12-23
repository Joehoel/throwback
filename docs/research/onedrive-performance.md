# OneDrive Personal sneller uitlezen op Android TV

**Onderzoek van 23 december 2026** bij het [ontwerp van de Fotoshow](../design/fotoshow.md).
De appcode is bekeken op [`aba866a`](https://github.com/Joehoel/throwback/tree/aba866ad8f5493d8c8e74bc1859449f82049d54d).
De nulmetingen hieronder gebruiken synthetische gegevens. De besparingen zijn berekende
doelen voor proeven. Er is geen live OneDrive-account gebruikt en de wachttijd op een
echte TV is nog onbekend.

## Wat al is getest

De [test met twintig jaarmappen](../../android/app/src/test/java/fyi/kuijper/throwback/engine/LibrarySyncTest.kt)
vindt de eerste Foto in zes verzoeken, inclusief de controles van de oudermappen.
De [test met twaalf wijzigingen](../../android/app/src/test/java/fyi/kuijper/throwback/onedrive/GraphSyncTest.kt)
kost 300 ms virtuele tijd met vier gelijktijdige verzoeken van 100 ms. Beide tests
gebruiken een gesimuleerde Graph-verbinding. De controles via de ouderketen blijven
van kracht. De proef met één padverzoek hieronder staat nog open.

## Onderzoeksplan bij de nulmeting

**Begin bij de toegangscontrole.** Die zit ook bij een volledig vooruitgeladen Foto
tussen een druk op de afstandsbediening en het volgende beeld. Test daarna hoe snel
de eerste Foto verschijnt en hoeveel werk een kleine wijziging veroorzaakt.

## 1. Eén pad opzoeken per toegangscontrole

Neem de Foto `Familie/1998/Texel/foto.jpg` met `Familie` als Hoofdmap.
[GraphAccess](https://github.com/Joehoel/throwback/blob/aba866ad8f5493d8c8e74bc1859449f82049d54d/android/app/src/main/java/fyi/kuijper/throwback/onedrive/LibraryRoot.kt#L26)
vraagt achtereenvolgens de Foto, Texel en 1998 op.
[GraphMedia](https://github.com/Joehoel/throwback/blob/aba866ad8f5493d8c8e74bc1859449f82049d54d/android/app/src/main/java/fyi/kuijper/throwback/onedrive/GraphMedia.kt#L32)
doet dit vóór het ophalen van de miniatuur.
[SlideshowEngine](https://github.com/Joehoel/throwback/blob/aba866ad8f5493d8c8e74bc1859449f82049d54d/android/app/src/main/java/fyi/kuijper/throwback/engine/SlideshowEngine.kt#L125)
herhaalt de controle vlak voor de weergave.

| Graph-verzoeken voor deze Foto | Huidige code | Doel bij een geldig pad |
| --- | ---: | ---: |
| Toegang controleren voor de download | 3 | 1 |
| URL voor de TV-miniatuur ophalen | 1 | 1 |
| Toegang controleren voor de weergave | 3 | 1 |
| **Eerste weergave** | **7** | **3** |
| **Opnieuw tonen vanuit het geheugen** | **3** | **1** |

Met `d` tussenliggende mappen kost de eerste weergave nu `2 × (d + 1) + 1`
Graph-verzoeken. Direct onder de Hoofdmap zijn dat er al drie. De telling laat het
zoeken naar de Foto, aanmelden, de beelddownload zelf, EXIF en nieuwe pogingen buiten
beschouwing. Een lager aantal verzoeken levert pas winst op als de TV ook eerder beeld geeft.

### Proef met een relatief pad

Microsoft ondersteunt [paden vanaf een gekozen map-ID](https://learn.microsoft.com/en-us/graph/api/resources/onedrive?view=graph-rest-1.0).
Ook [rclone gebruikt deze aanpak op OneDrive Personal](https://github.com/rclone/rclone/blob/master/backend/onedrive/onedrive.go#L934-L1013).
Probeer voor elk van de twee controles een vers verzoek met alleen de benodigde velden.

```http
GET /v1.0/me/drive/items/{hoofdmap-id}:/1998/Texel/foto.jpg?$select=id,parentReference,file,photo,remoteItem,deleted,cTag,eTag
```

1. Stel het pad samen uit bekende namen onder de Hoofdmap. [Codeer elk segment](https://learn.microsoft.com/en-us/graph/onedrive-addressing-driveitems)
   afzonderlijk. Weiger absolute paden en dubbelzinnige segmenten.
2. Controleer sessie, drive, verwachte bestand-ID, oudermap, bestandstype en versie.
   Weiger verwijderde items en [verwijzingen naar andere drives](https://learn.microsoft.com/en-us/graph/api/resources/remoteitem?view=graph-rest-1.0).
   Een nieuw bestand met dezelfde naam mag nooit de plaats van de oude Foto innemen.
3. Controleer bij een verouderd pad de oorspronkelijke ID en de actuele ouderketen.
   Herstel het pad bij een verhuizing binnen de Hoofdmap. Gooi bij een nieuwe versie
   het oude beeld weg. Stop bij geweigerde toegang of een onduidelijke herkomst.
4. Vergelijk met de [bestaande controle](../adr/0004-lokale-index-met-graph-delta-en-coil-cache.md)
   bij een verplaatste bovenliggende map, een snelkoppeling halverwege het pad, een
   hernoemde Hoofdmap, gelijknamige vervanging, Unicode, `%`, `#` en een wijziging
   tijdens het decoderen. Controleer ook opnieuw vóór elke herhaalde download.

**Afwijzen bij twijfel.** Het antwoord op één padverzoek toont niet alle tussenliggende
mappen. Als de proef de begrenzing niet kan aantonen, blijft de expliciete ID-controle
nodig. Een pad uit de cache of een overeenkomende inhoudsversie bewijst geen toegang.

**Alternatief.** Vraag de verwachte ID’s van de Foto en haar ouders tegelijk op in een
[Graph-batch](https://learn.microsoft.com/en-us/graph/json-batching) van maximaal twintig
deelverzoeken. Koppel elk antwoord via de verzoek-ID en controleer elke ouderrelatie
tot aan de Hoofdmap. Zo besparen we netwerkritten. De deelverzoeken tellen afzonderlijk
mee voor de limieten en kunnen op verschillende momenten zijn verwerkt. Een HTTP 200
voor de batch kan [afzonderlijke 429’s](https://learn.microsoft.com/en-us/graph/throttling#throttling-and-batching)
bevatten. Vraag pas na een geslaagde controle een miniatuur op.

## 2. De eerste Foto vinden

De [huidige scan](https://github.com/Joehoel/throwback/blob/aba866ad8f5493d8c8e74bc1859449f82049d54d/android/app/src/main/java/fyi/kuijper/throwback/onedrive/GraphSync.kt#L18)
bezoekt alle jaarmappen voordat de eerste Gebeurtenis aan de beurt komt. In een
synthetische boom met twintig jaarmappen, elk met één Gebeurtenis en daarin één Foto,
kostte dat **44 verzoeken** tot de eerste fotorij. Eén voor de Hoofdmap, tweemaal
twintig voor de jaarmappen en drie voor de eerste Gebeurtenis. Door eerst één tak
te volgen is het doel **6 verzoeken** met dezelfde oudercontroles. De telling begint
na het eventuele eerste hervatpunt en eindigt vóór de beelddownload.

- **Lege index.** Vraag waar mogelijk eerst een hervatpunt voor de Hoofdmap. Verwerk
  iedere pagina direct. Daal af naar een kansrijk album. Wissel na een begrensd aantal
  verzoeken van tak als de eerste tak leeg of uitzonderlijk diep is. Verdeel het werk
  na de eerste speelbare Foto over de overige jaren voor afwisseling in de Fotoshow.
- **Bestaande index.** Maak zoals nu de afspeelvolgorde lokaal en ververs op de
  achtergrond. Meet de opbouw van de afspeellijst apart. Blijf de toegang tot de
  gekozen Foto vlak voor de weergave controleren.
- **Beeldformaat.** Behoud eerst de bestaande `c1920x1920`-miniatuur op aanvraag.
  Graph beschrijft [aangepaste maten en het meeleveren van miniaturen](https://learn.microsoft.com/en-us/graph/api/driveitem-list-thumbnails?view=graph-rest-1.0)
  afzonderlijk. De combinatie vereist een proef. Voor alle kinderen miniaturen opvragen
  kost ook bandbreedte voor Foto’s die niemand bekijkt. Begrens de decodeermaat lokaal
  omdat de teruggegeven afbeelding groter kan zijn dan gevraagd.

### Voorrang en geheugen

[SlideWindow](https://github.com/Joehoel/throwback/blob/aba866ad8f5493d8c8e74bc1859449f82049d54d/android/app/src/main/java/fyi/kuijper/throwback/engine/SlideWindow.kt#L15)
deelt al lopende aanvragen. Het start wel de buren voordat de laatste controle van
de zichtbare Foto klaar is. Reserveer ruimte voor die controle en annuleer achterhaalde
aanvragen bij snel bladeren. Probeer deze beginwaarden en meet ook met kleinere vensters.

```kotlin
OneDrivePolicy(
    concurrentMetadataRequests = 4,
    concurrentImageDownloads = 2,
    prefetchAhead = 2,
    retainBehind = 1,
    decodedImageBudget = 48.mebibytes,
)
```

Dit zijn proefwaarden. Vier vierkante beelden van 1920 pixels in
[`ARGB_8888`](https://developer.android.com/reference/android/graphics/Bitmap.Config#ARGB_8888)
vragen samen al 56,25 MiB. Overgangen en vervaagde achtergronden vragen extra ruimte.
Meet de [werkelijke geheugentoewijzing](https://developer.android.com/reference/android/graphics/Bitmap#getAllocationByteCount())
en verklein eerst het vooruitlaadvenster. Bewaar geen permanente beeldcache.

## 3. Een kleine wijziging lokaal houden

[GraphSync](https://github.com/Joehoel/throwback/blob/aba866ad8f5493d8c8e74bc1859449f82049d54d/android/app/src/main/java/fyi/kuijper/throwback/onedrive/GraphSync.kt#L64)
vraagt een volledige scan zodra de wijzigingenfeed een andere map dan de Hoofdmap
bevat. [SyncEngine](https://github.com/Joehoel/throwback/blob/aba866ad8f5493d8c8e74bc1859449f82049d54d/android/app/src/main/java/fyi/kuijper/throwback/engine/SyncEngine.kt#L73)
wist dan ook het beeldvenster. Eén gewijzigde Beschrijving kan daardoor veel werk
veroorzaken wanneer Graph de bovenliggende mappen meestuurt.

1. Test de [header `deltaExcludeParent`](https://learn.microsoft.com/en-us/graph/api/driveitem-delta?view=graph-rest-1.0#request-headers)
   op iedere pagina. Bewaar map-ID, ouder-ID en naam. Vergelijk structuur en actuele
   toegang. Bij een verplaatsing kunnen alle onderliggende Foto’s geraakt zijn zonder
   dat ze in de feed staan. Controleer de getroffen tak opnieuw.
2. Bewaar over alle pagina’s alleen de laatste actie per ID. Vraag ontbrekende details
   pas daarna op. Controleer onbekende verwijderingen in groepen in de lokale index.
   Een tekstwijziging kan het Onderschrift bijwerken zonder alle beelden te wissen.
   Een nieuwe bestandsversie of gewijzigde weergaveoriëntatie maakt het betrokken beeld ongeldig.
3. Vergelijk twee en vier gelijktijdige detailverzoeken met kleine batches. Twaalf
   seriële verzoeken van elk 100 ms kostten in de synthetische proef 1.200 ms virtuele
   tijd. Met vier tegelijk is 300 ms het theoretische minimum onder die aannames.
   Vertraag de achtergrondtaken van hetzelfde account bij 429 of 503. Respecteer
   `Retry-After` en herhaal alleen mislukte deelverzoeken.
4. Volg de ontvangen paginalinks. Leg de volledige wijzigingen en het nieuwe hervatpunt
   samen vast. Bij een afgebroken pagina of mislukte detailaanvraag blijft de vorige
   geldige stand behouden. Start bij een verlopen cursor (410) opnieuw binnen de Hoofdmap.
5. Gebruik bij een lege update de bestaande tellingen. Vraag alleen ontbrekende
   plaatsnamen op als er nog werk ligt. De huidige verversing leest tweemaal de
   statistieken en controleert ook bij een ongewijzigde index alle openstaande locaties.

### Als delta op de Hoofdmap ontbreekt

De [HTTP-referentie voor delta](https://learn.microsoft.com/en-us/graph/api/driveitem-delta?view=graph-rest-1.0)
vermeldt alleen routes vanaf de drive-root. Ook [rclone meldt verschillen tussen drives](https://rclone.org/onedrive/#fast-list).
Houd delta voor een specifieke map optioneel. Breid het bereik nooit ongemerkt uit
naar de hele drive. Zie ook het [eerdere onderzoek naar de reikwijdte](graph-delta-scope.md).

Als een volledige delta vanaf de gekozen map werkt, vergelijk die voor de achtergrondindex
met `children` na de eerste speelbare pagina. Controleer ontbrekende velden zoals de
[eerder onderzochte Beschrijving](../adr/0004-lokale-index-met-graph-delta-en-coil-cache.md).
Graph waarschuwt dat een gepagineerde lijst tijdens gelijktijdige wijzigingen Foto’s
kan overslaan. Een vooraf verkregen hervatpunt met daarna een scan geeft dus geen
garantie op een volledige momentopname.

Zonder bruikbare feed blijven periodieke controles binnen de Hoofdmap nodig. Test
[voorwaardelijk opvragen](https://learn.microsoft.com/en-us/graph/api/driveitem-list-children?view=graph-rest-1.0#request-headers)
alleen voor volledig bekende mappen. Een 304 behoudt de bekende lijst. De `eTag` van
een map dekt de inhoud van onderliggende mappen niet af. De
[documentatie over `cTag` voor mappen](https://learn.microsoft.com/en-us/graph/api/resources/driveitem?view=graph-rest-1.0#properties)
is tegenstrijdig. Controleer de boom daarom ook periodiek onafhankelijk van die tags.
Een gewone herscan van ongewijzigde Foto’s moet het opnieuw gecontroleerde beeld kunnen
behouden zonder de speler te laten herstarten.

## 4. EXIF één keer per bestandsversie lezen

De [parser](https://github.com/Joehoel/throwback/blob/aba866ad8f5493d8c8e74bc1859449f82049d54d/android/app/src/main/java/fyi/kuijper/throwback/onedrive/PhotoParser.kt#L32)
kiest nu eerst het mapjaar. De [chronologische volgorde](https://github.com/Joehoel/throwback/blob/aba866ad8f5493d8c8e74bc1859449f82049d54d/android/app/src/main/java/fyi/kuijper/throwback/player/PhotoOrder.kt#L56)
gebruikt dat jaar, terwijl het [Onderschrift](https://github.com/Joehoel/throwback/blob/aba866ad8f5493d8c8e74bc1859449f82049d54d/android/app/src/main/java/fyi/kuijper/throwback/ui/screens/SlideshowCanvas.kt#L132)
de aangeleverde datum voorrang geeft. Een scan kan dus bij 1998 staan en 2024 tonen.
[ADR-0031](../adr/0031-opnamedatum-uit-exif.md) geeft beide dezelfde Opnamedatum.

De [Graph-fotogegevens](https://learn.microsoft.com/en-us/graph/api/resources/photo?view=graph-rest-1.0)
bevatten `takenDateTime`. Microsoft garandeert geen exacte overeenkomst met
[EXIF `DateTimeOriginal`](https://developer.android.com/reference/androidx/exifinterface/media/ExifInterface#TAG_DATETIME_ORIGINAL).
Gebruik de Graph-datum om waarschijnlijke treffers eerst te controleren. Blijf ook
andere kandidaten onderzoeken. Een datumfilter mag geen treffers missen door een
verkeerde Graph-datum.

Bij [19.967 Foto’s](gps-coverage.md) zou alleen al 128 KiB per bestand ongeveer
**2,44 GiB** aan gegevens kosten. Lees op aanvraag en deel één begrensde leespoging
voor Opnamedatum, ingesloten Beschrijving, Locatie en Oriëntatie. Behoud de afzonderlijke
[voorrangsregels voor de Beschrijving](../adr/0019-bestandsmetadata-als-bron-van-waarheid.md).

- Bewaar per veld de gevonden waarde of de bevestigde afwezigheid. Nu kan een Foto
  zonder tekst iedere Ronde een nieuwe aanvraag veroorzaken. Een time-out, onvolledige
  lezing of onbekend formaat laat de uitkomst open. Een mislukte tekstlezing hoeft een
  geldige Opnamedatum niet ongedaan te maken.
- Koppel de resultaten aan account, drive, item-ID, [inhoudsversie `cTag`](https://learn.microsoft.com/en-us/graph/api/resources/driveitem?view=graph-rest-1.0#properties)
  en versie van de parser. Gebruik eventueel `eTag` als terugval. Zonder betrouwbare versie
  vervalt blijvend hergebruik. Bereken het eventuele mapjaar opnieuw bij verplaatsing.
- De app stuurt `Range` nu naar `/content`. Microsoft schrijft voor om
  [het bytebereik op de tijdelijke download-URL](https://learn.microsoft.com/en-us/graph/api/driveitem-get-content?view=graph-rest-1.0#partial-range-downloads)
  op te vragen. Vraag die URL zo nodig mee bij een verse toegangscontrole. Gebruik
  hem direct na goedkeuring via HTTPS zonder het Graph-token. Bewaar of log de URL
  nergens. Controleer de versie voordat een resultaat in de index komt.
- De [huidige lezer](https://github.com/Joehoel/throwback/blob/aba866ad8f5493d8c8e74bc1859449f82049d54d/android/app/src/main/java/fyi/kuijper/throwback/onedrive/DescriptionResolver.kt#L30)
  kan 128 + 256 + 512 + 1.024 KiB lezen voor de eerste MiB. Vergelijk dit met één
  begrensde JPEG-stroom die stopt bij de eerste beeldgegevens. Controleer bij 206 het
  ontvangen bereik. Sluit bij 200 de stroom zodra de grens bereikt is. Voeg aparte
  bereiken alleen samen met [dezelfde sterke HTTP-validator](https://datatracker.ietf.org/doc/html/rfc9110#section-15.3.7.3).
  Bij HEIF kunnen de [gegevens elders in het bestand staan](https://fossies.org/dox/heif-4.0.0/itemlocationbox_8hpp_source.html).

## Meetplan en besliscriteria

Gebruik voor een latere [TV-proef](../tv-testing.md) synthetische bestanden en voor
live metingen een apart OneDrive Personal-testaccount. Houd toestel, netwerk, inhoud
en afmetingen gelijk. Meet per scenario de mediaan en het 95e percentiel van mapkeuze
tot eerste beeld en van toetsdruk tot beeld. Meet ook de tijd tot een volledig opgeslagen
index, het aantal Graph-verzoeken, de ontvangen bytes, het geheugengebruik en de 429’s.
Log geen namen, ID’s, URL’s, tokens of beeldgegevens.

| Proef | Criterium om door te gaan |
| --- | --- |
| Album verplaatst, toegang ingetrokken of versie veranderd tijdens laden | Geen nieuwe inhoudsaanvraag na een mislukte controle. Geen verouderd beeld met een verkeerd Onderschrift. Bij twijfel blijft de ID-controle gelden. |
| Twintig jaren met elk één Gebeurtenis | Hoogstens zes zoekverzoeken tot de eerste fotorij. De eerste Foto verschijnt terwijl een latere pagina nog wacht. Test daarnaast een diepe lege eerste tak. |
| Twee tussenmappen | Drie Graph-verzoeken voor een nieuw beeld en één bij hergebruik. Het 95e percentiel van de wachttijd moet dalen. |
| Eén tekstwijziging, daarna een lege update | Geen mappen opnieuw uitlezen, geen andere beelden wissen. Bij de lege update geen fotowijzigingen, hoogstens één telling en geen locatiequery als alles is verwerkt. |
| Onderbroken scan, geweigerd deelverzoek of verlopen cursor | Behoud de laatste volledige stand en blijf binnen de Hoofdmap. Een onvolledige scan mag geen ontbrekende Foto’s opruimen. |
| Dezelfde geverifieerde JPEG opnieuw tonen | Nul bytes uit het origineel. Controleer ook een nieuwe versie, een jaarwisseling, een afgebroken JPEG en EXIF achter in een HEIF-bestand. |
