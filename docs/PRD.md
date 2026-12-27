# PRD — Throwback

Een Android TV-app die de familiefotobibliotheek uit OneDrive als schermvullende slideshow toont, met beschrijving, datum en plaats in beeld. Bedoeld voor de zondagse borrel op de Google TV.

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
- Onderschrift: beschrijving, datum en plaats, elk indien bekend.
- Vooruit/terug met de afstandsbediening, zonder hapering.
- Nieuwe foto's van de vader verschijnen vanzelf.

**Niet (later):**
- Video's.
- Jaar-/periodefilter.
- Werkende screensaver-modus afdwingen (wel aangeboden waar het kastje 't toelaat).

## Hoe het werkt

De [ADR's](adr/README.md) leggen de dragende beslissingen vast. Het
[ontwerp van de Fotoshow](design/fotoshow.md) beschrijft de speler en de fotobronnen.
Distributie loopt via GitHub-releases en de [Throwback CLI](../android/tv/src/bundle/README.md). Geen Play Store.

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
- Of er [naambordjes bij gezichten](research/onedrive-personen-gezichten-api.md) komen.
- Of Throwback op het echte kastje als screensaver te kiezen is (ADR-0003).
