# PRD — Throwback

Een Android TV-app die de familiefotobibliotheek uit OneDrive als schermvullende slideshow toont, met de gebeurtenis en het jaar in beeld. Bedoeld voor de zondagse borrel op de Google TV.

> Domeintaal staat in [CONTEXT.md](./CONTEXT.md). De dragende beslissingen in [docs/adr/](./adr/).

## Probleem

De familie heeft tienduizenden foto's, gecureerd met titels en jaartallen. De screensaver van Google TV toont die metadata niet. Google Photos zit sinds maart 2025 op slot voor apps. OneDrive bevat dezelfde foto's én is wél leesbaar.

## Gebruiker & gebruik

- **Kijkers:** de familie, tijdens de borrel. Bediening met de afstandsbediening.
- **Beheerder:** de vader. Hij voegt gebeurtenissen (mappen) en beschrijvingen toe in OneDrive.
- **Gebruik:** app openen op het kastje → schermvullende shuffle-slideshow als rustige achtergrond bij eigen muziek.

## Scope v1

**Wel:**
- OneDrive koppelen in de app + hoofdmap kiezen.
- Foto's als schermvullende slideshow, geshuffeld door de hele bibliotheek.
- Alle gangbare afbeeldingsformaten (HEIC, JPG, PNG, …) — opgelost via Graph-thumbnails (JPEG).
- Onderschrift: gebeurtenis + jaar (altijd), beschrijving (indien aanwezig).
- Vooruit/terug met de afstandsbediening, zonder hapering.
- Nieuwe foto's van de vader verschijnen vanzelf.

**Niet (later):**
- Video's.
- Jaar-/periodefilter.
- Werkende screensaver-modus afdwingen (wel aangeboden waar het kastje 't toelaat).

## Hoe het werkt

De afgesproken vorm, kort:

- **OneDrive is de bron van waarheid** (ADR-0001), persoonlijk account (ADR-0002).
- **Lokale index (Room)** als bron voor de show, gevuld via Graph, met een tijdelijke beeldcache in het geheugen (ADR-0004).
- **Primair een gewone app**; óók als `DreamService` geregistreerd (ADR-0003).
- **Opnamedatum** volgens [ADR-0031](adr/0031-opnamedatum-uit-exif.md). De kalenderdag
  uit EXIF gaat voor. Het mapjaar is een terugval bij ontbrekende of ongeldige EXIF.
- **Hoofdmap in de app gekozen**, niet hardcoded; delta beperkt tot die map.

Het [ontwerp van de Fotoshow](design/fotoshow.md) beschrijft hoe meerdere
fotobronnen dezelfde speler en filters kunnen gebruiken. OneDrive Personal is de eerste bron.

<details>
<summary>Tech stack</summary>

- **Taal/UI:** Kotlin + Jetpack Compose (TV).
- **Auth:** OAuth device-code flow via HTTP, scope `Files.Read` (delegated, persoonlijk account).
- **Data:** Microsoft Graph `/me/drive/items/{map-id}/delta`, `$select` op alleen benodigde velden.
- **Index** gebruikt Room met de tabellen `photo` en `meta` voor één geverifieerde drive.
- **Beeld** via Coil 3 met TV-miniaturen van circa 1920 pixels en een venster van de huidige foto, twee volgende en één vorige.
- **Afspeellijst** met `PhotoOrder` voor chronologische volgorde of afwisseling tussen gebeurtenissen per ronde.
- **Distributie:** APK, sideload via ADB (`adb connect` + `adb install`). Geen Play Store.
</details>

## Risico's & mitigaties

| Risico | Mitigatie |
|---|---|
| Trage eerste crawl bij tienduizenden | Streamend indexeren; afspelen start direct |
| Kortlevende thumbnail-URL's | Niet opslaan; vlak vóór weergave verversen |
| Throttling door Graph | `Retry-After` respecteren, delta i.p.v. pollen |
| Screensaver niet selecteerbaar op Google TV | App is primair handmatig te openen (ADR-0003) |

## Open punten (later beslissen)

- Of de beschrijvingen die alleen in Google Photos staan eenmalig naar OneDrive moeten (ADR-0001).
- Video-ondersteuning (gedempt, met tijdslimiet).
- Of Throwback op het echte kastje als screensaver te kiezen is (ADR-0003).
