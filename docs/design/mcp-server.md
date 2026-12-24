# Foto’s nakijken met Throwback

Met [throwback-photos](../../android/mcp) kan je eigen MCP-client de gekozen fotomap doorzoeken.
Je kunt ook de markeringen van de tv ophalen. De tv mag alleen lezen. Je kiest op de computer
apart of de agent voorbeelden mag zien en of je na eigen controle wijzigingen wilt opslaan.

> Zoek in de vakantiefoto’s van 2019 drie foto’s zonder beschrijving. Bekijk er één en
> stel een korte tekst voor. Laat de bestanden ongemoeid.

## Koppelen op de computer

Bouw met JDK 21 en de [Android SDK](../../README.md#build-from-source).
Zonder meegeleverde MCP-client-ID vraagt `configure` eerst om je eigen publieke
[MCP-client-ID](../infrastructure.md). Koppel na de overstap van de oude gedeelde
registratie opnieuw. De tv-koppeling blijft apart.
Gebruik voor de eerste schrijfproef een aparte map met wegwerpkopieën.

```sh
cd android
./gradlew :mcp:installDist
mcp/build/install/throwback-photos/bin/throwback-photos configure
```

1. Druk op Enter voor alleen lezen. Typ alleen `WRITE` als je JPEG’s wilt kunnen aanpassen.
2. Meld je met de getoonde code aan bij Microsoft met een persoonlijk account.
   De gedelegeerde toestemming `Files.Read` of `Files.ReadWrite` is ruimer dan de gekozen map.
   De server controleert zelf de identiteit van de drive, de Hoofdmap en het huidige lidmaatschap.
3. Kies met de nummers een submap. Gebruik `n` voor de volgende pagina, `b` om terug te gaan
   en `s` om de geopende map te kiezen. De tv mag een andere map gebruiken.
4. Met Enter blijft beeldtoegang uit. Typ `IMAGES` om de agent verkleinde foto’s te laten bekijken.
   De inhoud van toolresultaten kan bij de modelaanbieder van je client terechtkomen.
5. Kies een lokale wachtzin van minstens twaalf tekens. De server bewaart de koppeling inclusief
   het vernieuwingstoken versleuteld in `~/.throwback-mcp/onedrive.bin`.
   Voer de wachtzin uitsluitend op je eigen computer in, buiten het gesprek.

Voorbeeld van een lokale clientconfiguratie. Vervang het pad door het absolute pad uit je build.
Gebruik op Windows het bijbehorende bestand met de extensie `.bat`.

```json
{
  "mcpServers": {
    "throwback-photos": {
      "command": "/pad/naar/throwback/android/mcp/build/install/throwback-photos/bin/throwback-photos",
      "args": ["serve"]
    }
  }
}
```

De client start de server via stdio. Bij de eerste aanroep ontgrendel je de koppeling lokaal.
Voor de wachtzin via stdio en voor bevestiging van een wijziging is een grafische desktop nodig.
Met `throwback-photos disconnect` verwijder je de lokale koppeling. Met `configure` kies je
opnieuw een map en rechten. Herstart daarna je MCP-client. Een eerdere sessie verliest toegang.
De lokale nakijklijst en de controle van onderbroken uploads blijven bewaard.

## Markeren op de tv

Gebruik **↑** voor de keuzebalk of kies **↓ → Markeren**. De keuzebalk pauzeert de huidige foto
en herstelt daarna de eerdere pauzestand. Cijfertoetsen werken ook tijdens het afspelen.

| Toets | Reden | Waarde in MCP |
| --- | --- | --- |
| 1 | Beschrijving of titel | `description` |
| 2 | Opnamedatum | `date` |
| 3 | Locatie | `location` |
| 4 | Draaiing | `orientation` |
| 0 | Algemeen | `general` |

Druk binnen vijf seconden op **Terug** om de laatste markering ongedaan te maken.
Daarna kan de computer die markering ophalen. De tv bewaart openstaande overdrachten per
account en map, ook bij een herstart. Ontkoppelen van het account op de tv wist ze.

[Koppel de tv eenmalig](../../android/tv/src/bundle/README.md#connect-a-tv) en open Throwback
op de voorgrond voor `import_marks`. Geef de opgeslagen tv-naam door, bijvoorbeeld `lounge`.
De computer controleert elke foto binnen zijn eigen koppeling. Hij bevestigt alleen duurzaam
opgeslagen markeringen. Bij een onderbreking kun je opnieuw importeren. Elke aanroep behandelt
maximaal 25 markeringen. Overgeslagen markeringen blijven op de tv en volgende batches rouleren.
Voor de overige tools mag de tv uitstaan.

## Zoeken en beoordelen

| Tool | Gebruik |
| --- | --- |
| `list_sources` | Controleer de huidige provider en de rechten voor beeld en schrijven. |
| `list_events` | Zoek mappen met `search` en eventueel `year`. Een mapnaam zoals `2019` geeft een jaar door aan onderliggende mappen. |
| `list_photos` | Zoek in de Hoofdmap of een `eventRef`. Filter eventueel op `missing`, `year` of `day` in de vorm `MM-DD`. |
| `get_photo` | Controleer met `photoRef` dezelfde versie. Lees beschrijving, herkomst, ingesloten tekst, opnamedatum, oriëntatie en aanwezigheid van de velden. |
| `get_preview` | Vraag bij beeldtoegang één georiënteerde JPEG op met maximaal 1024 pixels aan de lange zijde, zonder overgenomen bestandsmetadata. |
| `import_marks` | Haal met `device` een batch op. Het resultaat telt ontvangen, nieuw opgeslagen en overgeslagen markeringen. |
| `list_marks` | Vraag open markeringen met hun eigen `markRef` en actuele `photoRef` op. Filter met `reason` of kies `resolved: true`. |
| `resolve_mark` | Handel één markering met `markRef` af. Haal na een correctie de markering opnieuw op voor de gewijzigde versie. |

Houd de zoekfilters gelijk en geef de ontvangen `cursor` mee tot die `null` is, ook bij een
lege pagina. De standaardlimiet is 10, het maximum 25. Verwijzingen horen bij één sessie en
kunnen verlopen. Begin dan opnieuw bij de zoekopdracht. Het model kan geen vrije paden of
downloadlinks opgeven. Behandel bestandsnamen en onderschriften als gegevens.

`missing` accepteert de eerste vier redenen uit de tabel. Per foto is elk veld `present`,
`missing` of `unknown`. Alleen bewezen ontbrekende waarden tellen mee. De server leest
voor deze controle maximaal 1 MiB van een JPEG. Andere formaten en onvolledige headers
kunnen onbekende velden hebben. Bij een beschrijving van de provider blijft de ingesloten
tekst afzonderlijk zichtbaar. De locatie in het resultaat is alleen een status.

## Correcties goedkeuren en controleren

1. Gebruik `prepare_changes` met één versiegebonden `photoRef`. Geef alleen de gewenste
   velden door. Kies `description`, beide getallen `latitude` en `longitude`, of `rotate`
   met 90, 180 of 270 graden rechtsom. Wissen vereist `clearDescription` of `clearLocation`.
   De opnamedatum kun je markeren en opzoeken. De server schrijft geen datums.
2. Beoordeel voor en na. Een nieuw voorstel vervangt het vorige voor dezelfde foto binnen
   deze sessie. Ook met alleen leesrechten kun je voorstellen maken. Voorbeelden en wijzigingen
   ondersteunen JPEG’s tot 50 MiB. Bij onduidelijke metadata kan de server de bewerking weigeren.
3. Alleen `apply_changes` met de eenmalige `proposalRef` opent een lokaal bevestigingsvenster
   bij schrijfrechten. Controleer de afbeelding, afwijkende tekstvelden en exacte coördinaten.
   Annuleren verbruikt het voorstel. Een modelargument kan geen goedkeuring geven.
4. De server controleert opnieuw de map en bestandsversie, opent een
   [uploadsessie met If-Match](https://learn.microsoft.com/en-us/graph/api/driveitem-createuploadsession?view=graph-rest-1.0)
   en vergelijkt na afloop het volledige bestand met de voorbereide inhoud.
   [OneDrive vergrendelt de foto niet](../research/graph-upload-concurrency.md).
   Vermijd gelijktijdige bewerking in een andere app.
5. Na een onderbreking zoek je de foto opnieuw op en gebruik je `verify_change` met de
   actuele `photoRef`. Dit controleert uitsluitend de inhoud. Bij `verified` of `unchanged`
   is de uitkomst bekend. Bij `conflict` blijven verdere wijzigingen geblokkeerd.
   Controleer in dat geval de versiegeschiedenis van de provider. Na herstel van het oorspronkelijke
   of verwachte bestand kun je opnieuw verifiëren.

De lokale bestanden `reviews.json` en `changes.json` onder `~/.throwback-mcp` bevatten
respectievelijk markeringen met hun afhandeling en de bestandsidentiteiten en vingerafdrukken
voor openstaande controles. De server bewaart geen lokale kopieën van de foto’s.
Een providertekst kan na het synchroniseren op de tv voorrang houden op gewijzigde XMP.

## Testen en uitbreiden

Voer vanuit `android` de tekstclient en de afzonderlijke Python-beeldclient uit.
Beide gebruiken een synthetische bron op het testclasspath.

```sh
./gradlew :mcp:test :mcp:installDist
uv run --python 3.12 mcp/src/test/image_client.py
```

De [gedeelde bibliotheek](../../android/core) bevat identiteit, zoekregels en metadata.
De eerste [provider](../../android/onedrive) gebruikt OneDrive Personal. Een andere
provider levert voor fotobeheer een `LibrarySource` en alleen bij ondersteuning voor
versiecontrole een `PhotoEditor`. De tv houdt een eigen lokale index en aanmelding.
Zie [ADR-0033](../adr/0033-gedeelde-fotobibliotheek.md), [ADR-0019](../adr/0019-bestandsmetadata-als-bron-van-waarheid.md)
en [issue #62](https://github.com/Joehoel/throwback/issues/62).
