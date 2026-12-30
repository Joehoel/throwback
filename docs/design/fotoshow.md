# De Fotoshow met verwisselbare fotobronnen

**TV-engine, 23 december 2026.** De app en de screensaver delen één gekozen map in
OneDrive Personal. [De speler](../../android/app/src/main/java/fyi/kuijper/throwback/engine/SlideshowEngine.kt)
kan ook samengestelde selecties afspelen. Datumfilters en combinaties van bronnen
zijn beschikbaar in Kotlin. De TV heeft hiervoor nog geen keuzescherm. Google Drive
en iCloud zijn mogelijke uitbreidingen.

## Van map naar Fotoshow

```kotlin
val family = source.photos
val years = family.between(1990, 2010)
val memories = years.onThisDay()

engine.play(memories)
engine.next()
engine.previous()
engine.setPaused(true)
engine.setPaused(false)
```

Alle drie de waarden zijn `Photos`. Een map, een album en het resultaat van een filter
beschrijven elk een [Verzameling](../CONTEXT.md#verzameling). De adapter bewaart de stabiele
referentie naar de gekozen Hoofdmap. De [selecties](../../android/app/src/main/java/fyi/kuijper/throwback/engine/Photos.kt)
kunnen diezelfde Bron in verschillende combinaties gebruiken.

Een Verzameling samenstellen kost geen netwerkverzoeken en kopieert geen fotolijst.
De lokale catalogus voert de selectie uit zodra de Fotoshow haar nodig heeft. Nieuwe
treffers kunnen tijdens de lopende Ronde aansluiten. De Fotoshow beheert de volgorde,
de pauzestand en de geschiedenis. Met Terug zie je de Foto’s die je werkelijk zag.

```kotlin
val texel = family.folder("1998/Texel")
val together = photosOf(family, texel)  // Elke Foto uit Texel telt één keer
val elsewhere = family - texel
val overlap = years intersect texel
```

Dezelfde Foto kan via meerdere mappen of albums bereikbaar zijn. Als de eigenaar
haar uit één album haalt, blijft ze via het andere album beschikbaar. Een kopie is
een andere Foto, ook bij identieke naam en opnamedatum.

## Eén module per provider

De [OneDrive-module](../../android/app/src/main/java/fyi/kuijper/throwback/onedrive/OneDrive.kt) verzorgt zowel de aanmelding als de synchronisatie.
De app vraagt de gebruiker één keer om een map te koppelen. Daarna kan de Fotoshow
meteen de lokale index gebruiken, ook als OneDrive nog wijzigingen aan het ophalen is.

```kotlin
// De gebruiker kiest 'Familiefoto’s' op de TV.
val family = oneDrive.connect(tv) ?: return
engine.play(family.photos.onThisDay())
```

De module levert een koppeling (`PhotoSource`) voor één gekozen Hoofdmap of album
binnen een geverifieerd account. Een album hoeft geen mappenstructuur te hebben.
De belangrijkste aanroepen staan hieronder. De [volledige interface](../../android/app/src/main/java/fyi/kuijper/throwback/engine/PhotoProvider.kt)
bevat ook de mapkeuze, identiteit en status.

```kotlin
interface PhotoProvider {
    val account: StateFlow<Account>
    val sources: StateFlow<List<PhotoSource>>
    suspend fun connect(ui: ConnectionUi): PhotoSource?
    suspend fun disconnect()
}

interface PhotoSource {
    val photos: Photos
    val status: StateFlow<SourceStatus>

    suspend fun refresh()
    suspend fun prepare(photo: PhotoRow): PreparedPhoto
    suspend fun metadata(photo: PhotoRow): EmbeddedMetadata?
}
```

`PhotoProvider` en de koppelingen die hij uitgeeft horen bij dezelfde module.
De app kan zo alleen synchroniseren met het account dat toegang gaf tot de gekozen
map. Bij het opstarten herstelt de module de opgeslagen koppelingen in `sources`.
De app en de screensaver delen diezelfde koppelingen.

- **Koppelen.** Via `ConnectionUi` toont de TV de benodigde instructies en keuzes.
  OneDrive regelt de [apparaatcode](../adr/0005-device-code-via-directe-http.md),
  het wachten op toestemming en de verificatie van het account. Bij annuleren geeft
  `connect` alleen `null` terug en blijven eerdere koppelingen intact.
- **Verversen.** De engine vraagt op de achtergrond een verversing aan bij het openen
  van een Verzameling en periodiek tijdens gebruik. Ook ‘Opnieuw’ gebruikt
  `refresh()`. Gelijktijdige aanroepen voor dezelfde koppeling wachten op dezelfde
  taak. De speler kan intussen de eerste beschikbare Foto’s tonen.
- **Opnieuw aanmelden.** De module vernieuwt de aanmelding zo mogelijk stilzwijgend.
  Als opnieuw toestemming nodig is, meldt `account` de toestand `Account.Expired`.
  ‘Opnieuw’ in de app start dan `connect(tv)`. De screensaver opent geen
  aanmeldscherm. Hetzelfde geverifieerde account hervat de koppeling. Een ander
  account wist de oude index en kiest opnieuw een map.
- **Storingen.** Bij een time-out meldt de module een fout via `status` en probeert ze
  het later opnieuw. Bij ingetrokken toegang tot de gekozen map meldt ze
  `rootMissing` en stopt ze de synchronisatie voor die map.
- **Ontkoppelen.** `disconnect()` op de provider trekt de toegang direct in,
  stopt lopend werk en verwijdert de bijbehorende lokale gegevens. Koppelingen van
  andere providers behouden hun toegang.

### Verdeling van het werk

| Module | Verantwoordelijkheid |
| --- | --- |
| Provider | Aanmelding, keuze van map of album, toegangscontrole, synchronisatie, hervatpunten, herstel bij fouten en ophalen van beelden. |
| Catalogus | Gedeelde lokale index in Room, transacties, lidmaatschap van mappen en albums en de uitvoering van `Photos`-selecties. |
| Speler | Volgorde, geschiedenis, vooruitladen en het vrijgeven van beelden die buiten het afspeelvenster vallen. |
| Weergave | Het gedecodeerde beeld met het bijbehorende Onderschrift tonen in de app en de screensaver. |

### Binnen de OneDrive-module

De module kan intern `Session`, `GraphSync` en `GraphMedia` apart houden. Ze gebruiken
dezelfde geverifieerde sessie per account. Als een synchronisatie en een beeldaanvraag
tegelijk een verlopen token aantreffen, wachten beide op dezelfde vernieuwing.
De engine krijgt geen tokens, Graph-fouten, pagina’s of cursors te verwerken.

De provider kiest tussen een volledige scan en het ophalen van wijzigingen. Hij levert
de resultaten aan de gedeelde catalogus. Voor alle providers gelden dezelfde afspraken.

- **Identiteit.** `SourceId` duidt de Bron aan, bijvoorbeeld één drive bij een provider.
  Samen met de stabiele item-ID vormt die de `PhotoId`. Twee mappen op dezelfde
  drive delen de foto-identiteit. De catalogus bewaart per Foto via welke koppelingen
  zij bereikbaar is.
- **Voortgang.** Per provider, geverifieerd account, Bron en gekozen map of album
  is er één schrijver. De catalogus legt een volledige reeks wijzigingen en het
  bijbehorende hervatpunt in één transactie vast. Alleen de provider interpreteert
  het hervatpunt en herstelt bij verloop binnen dezelfde gekozen map of hetzelfde album.
- **Volledige scan.** Een provider kan zonder wijzigingenfeed werken. De eerste
  vastgelegde pagina met treffers kan de Fotoshow al starten. Pas na een geslaagde
  scan mag de catalogus ongeziene Foto’s uit die map of dat album verwijderen.
- **Toegang.** Bij een tijdelijke storing blijft de index bewaard. Bij geweigerde
  toegang of een verdwenen Hoofdmap worden de getroffen beelden direct onbeschikbaar.
  Na een accountwissel of ontkoppeling mag een oude taak geen beelden, metadata
  of hervatpunten meer publiceren.

### Afspelen

```kotlin
val prepared = source.prepare(photo)
val frame = prepared.forDisplay()
```

`prepare` controleert de toegang voordat de adapter beeldgegevens ophaalt. De speler
deelt één lopende aanvraag voor dezelfde Foto en versie binnen de geldige
sessie en Hoofdmap. `forDisplay` controleert vlak voor vertoning opnieuw de identiteit,
toegang en versie, ook bij terugbladeren. Een album kan na het vooruitladen verplaatst
zijn. Bij een gewijzigde versie vervalt het voorbereide beeld. Een time-out geeft geen
toestemming om een nieuw beeld te tonen.

Bij shuffle begint de download van de eerste Foto al terwijl de index de afspeellijst
inleest ([ADR-0004](../adr/0004-lokale-index-met-graph-delta-en-coil-cache.md)). Duurt het
laden langer dan een seconde, dan valt er een stapel polaroids in beeld die zich ontwikkelen.

De huidige Foto krijgt voorrang. Het vooruitladen van de volgende Foto’s begint zodra zij
in beeld is. De indexering en het opzoeken van plaatsnamen lopen los daarvan op de achtergrond. Bij snel doorbladeren vervalt
achterhaald werk. Zolang de Foto van een stap nog laadt, tellen extra stappen in dezelfde
richting niet mee, zodat de download niet telkens opnieuw begint. Na tien seconden kan de
kijker een vastgelopen Foto wel overslaan. Van richting wisselen werkt altijd meteen. De app en de screensaver delen een begrensde beeldcache in
het geheugen en gebruiken [dezelfde weergavemodule](../adr/0032-fotoshow-op-de-schermklok.md).
De adapter mag een tijdelijke URL, een geautoriseerde download of een lokaal bestand
gebruiken. De speler krijgt geen toegangstokens of downloadlinks.

### Shuffle tijdens synchronisatie

De speler geeft tijdens de synchronisatie voorrang aan Foto’s met de meeste
zichtbare informatie. Een Beschrijving en een volledige Opnamedatum tellen elk
voor twee punten. Alleen een bevestigd jaar telt voor één punt. Bij gelijke
score wisselt de speler tussen gebeurtenissen zoals gewoonlijk. De index levert
voor de selectie alleen een aanduiding of er tekst is. De speler haalt geen
extra bestanden op om de volgorde te bepalen.

Zodra de laatste actieve Bron klaar is, loot de speler opnieuw uit alle nog
niet getoonde Foto’s van die ronde. De huidige Foto en de geschiedenis blijven
staan. Chronologisch afspelen blijft onafhankelijk van deze voorkeur.

## Opnamedatum

[ADR-0031](../adr/0031-opnamedatum-uit-exif.md) geldt voor het Onderschrift, de
chronologische volgorde én de filters. Gebruik de kalenderdag van de camera, ook als
omrekening naar de tijdzone van de TV een andere dag zou opleveren.

| Foto in `1998/Texel` | Opnamedatum | Gevolg voor de selectie |
| --- | --- | --- |
| EXIF vermeldt 15 juni 2024 | 15 juni 2024 | Valt in 2024 en op 15 juni onder `onThisDay()`. |
| Alle opnamedatums in het bestand ontbreken aantoonbaar of zijn ongeldig | Alleen 1998 | Valt in 1998. De dag is onbekend. |
| De metadata zijn nog niet volledig gelezen | Nog te bepalen | Houd de Foto in onderzoek, ook als de Bron een ander jaar suggereert. |

De OneDrive-module leest een begrensd deel van het origineel via een tijdelijke
downloadlink. Sommige persoonlijke OneDrives laten `@microsoft.graph.downloadUrl`
weg, ook als de app erom vraagt. Dan haalt de app de link op via de
[omleiding van `/content`](https://learn.microsoft.com/en-us/graph/api/driveitem-get-content?view=graph-rest-1.0).
Alleen het verzoek aan Graph krijgt het toegangstoken. Het verzoek aan de
downloadlink krijgt de `Range`-header.

De catalogus bewaart de uitkomst per bestandsversie. Alleen een
volledig gelezen JPEG-kop zonder parseerfouten bevestigt dat de datum ontbreekt.
Een gevonden datum in een ander formaat is bruikbaar. Onvolledige gegevens, zoals
een HEIF-bestand met EXIF achterin, laten de datum onbeslist.

Als Onderschriften aanstaan, bereidt de speler het beeld en de ontbrekende
fotogegevens tegelijk voor, ook voor de volgende twee Foto’s. Na de laatste
toegangscontrole verschijnen beeld, tekst en kleurverloop samen en begint de
vertoningstijd. De speler geeft de fotogegevens vanaf het begin van de aanvraag
maximaal vijf seconden. Bij een storing toont de TV de beschikbare gegevens en
probeert de speler het bij een volgende vertoning opnieuw. Na vijf mislukte
leespogingen op rij meldt **Instellingen** dat het lezen niet lukt. Zonder tekst blijft
het kleurverloop weg. Bij uitgeschakelde Onderschriften kan het beeld meteen
verschijnen en wordt de datum op de achtergrond verwerkt.

Een datumfilter kan bevestigde treffers al tonen. Zolang er onbesliste kandidaten zijn, kan de TV nog
geen lege Verzameling melden. Ook een chronologische volgorde is dan voorlopig.

## Een volgende Bron aansluiten

```kotlin
// Voorbeeld voor later, met drie afzonderlijk toegestane verzamelingen
val all = photosOf(oneDriveSource.photos, googleDriveSource.photos, iCloudSource.photos)
engine.play(all.onThisDay())
```

Elke Bron regelt haar eigen aanmelding, toegangscontrole en eventueel hervatpunt.
Als de toegang tot één album vervalt, kan de Fotoshow doorgaan met Foto’s uit de
overige toegestane verzamelingen. De speler en de filters blijven gelijk.

| Bron | Eerste vraag voor de adapter |
| --- | --- |
| OneDrive Personal | Hoe beperken we de wachttijd en het dataverkeer met behoud van de controles op de Hoofdmap? Zie de [prestatieproeven](../research/onedrive-performance.md). |
| Google Drive | Hoe geeft de eigenaar toegang tot bestaande bestanden in een gekozen map? De [Google-aanmelding voor TV’s](https://developers.google.com/identity/protocols/oauth2/limited-input-device#allowedscopes) biedt voor Drive alleen `drive.file` en `drive.appdata`. Onderzoek de toestemming en de begrenzing van [wijzigingen](https://developers.google.com/workspace/drive/api/guides/manage-changes) afzonderlijk. |
| iCloud | Gaat het om mappen in iCloud Drive of albums in iCloud-foto’s? Voor fotoalbums documenteert Apple [PhotoKit](https://developer.apple.com/documentation/photokit) op Apple-platformen. Rechtstreekse toegang vanaf Android TV is nog onbewezen. Onderzoek zo nodig een koppeling via een Apple-apparaat. |

## Proeven met de module

[SyncEngineTest](../../android/app/src/test/java/fyi/kuijper/throwback/onedrive/SyncEngineTest.kt),
[PhotosTest](../../android/app/src/test/java/fyi/kuijper/throwback/engine/PhotosTest.kt),
[SlideshowTest](../../android/app/src/androidTest/java/fyi/kuijper/throwback/SlideshowTest.kt) en
[TvLibraryTest](../../android/app/src/androidTest/java/fyi/kuijper/throwback/TvLibraryTest.kt)
controleren afgebroken scans, overlappende selecties, ingetrokken albums en een verlopen aanmelding.

Deze scenario’s hebben nog geen test:

- Een synchronisatie en een beeldaanvraag delen één vernieuwing van de aanmelding.
- Na ontkoppelen tijdens die vernieuwing brengt een laat antwoord geen Foto of hervatpunt terug.
- Onderschriften en cursors blijven gescheiden bij dezelfde map- en foto-ID’s onder een
  andere provider.

De proef slaagt als dezelfde speler dit gedrag vertoont zonder providerspecifieke
keuzes in de catalogus, filters of weergave. Zie ook
[ADR-0030](../adr/0030-fotoshow-met-verwisselbare-bronnen.md).
