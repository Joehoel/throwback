# ![Throwback](artwork/readme-banner.webp)

<p align="center">
  <strong>Je familiefoto’s uit OneDrive, schermvullend op Android TV en Google TV.</strong>
</p>

<p align="center">
  <a href="https://github.com/Joehoel/throwback/releases/latest"><strong>Download de APK</strong></a> ·
  <a href="#afstandsbediening">Bediening</a> ·
  <a href="#zelf-bouwen">Zelf bouwen</a>
</p>

Throwback is gemaakt voor de zondagse borrel. Kies een fotomap en laat de jaren
voorbijkomen. Was die strandvakantie nou op Texel of op Terschelling? Druk op
**OK** om de foto even stil te zetten. Bij elke foto zie je de plaats, de datum
en het bijschrift, voor zover bekend.

## Aan de slag

Je hebt **Android 8.0 of hoger** en een **persoonlijk Microsoft-account** nodig.

1. Zet de gedownloade APK op je tv en open het bestand met een bestandsbeheerder
   om Throwback te installeren.
2. Open Throwback en kies **OneDrive koppelen**. Scan de QR-code met je telefoon,
   voer de code van de tv in en meld je aan bij Microsoft.
3. Open je fotomap en druk op **Kies deze map**.

De fotoshow start zodra de eerste foto’s binnen zijn. Ondertussen indexeert
Throwback de rest van de map en alle submappen op je tv. De app heeft alleen
leestoegang tot je bestanden in OneDrive.

<details>
<summary>Installeren vanaf je computer met ADB</summary>

Verbind je tv met ADB en zorg dat `uv` en de GitHub CLI (`gh`) op je computer
staan. Voer dit commando uit vanuit de projectmap.

```sh
uv run scripts/install_to_tv.py --no-scan
```

Het [installatiescript](scripts/install_to_tv.py) downloadt de nieuwste APK en
installeert die op het verbonden toestel. Bij meerdere toestellen krijg je een keuzelijst.

</details>

> [!TIP]
> Geen opnamedatum bij een ingescande foto? Zet die bijvoorbeeld in
> `Familiefoto’s/1998/Texel/`. Throwback toont dan **1998** uit de mapnaam.

## Afstandsbediening

| Toets | Tijdens de fotoshow |
| --- | --- |
| <kbd>←</kbd> <kbd>→</kbd> | Vorige of volgende foto |
| <kbd>OK</kbd> | Pauzeren of hervatten |
| <kbd>↓</kbd> | De knoppenbalk openen of sluiten |
| <kbd>Terug</kbd> | De knoppenbalk sluiten of de app verlaten als de balk al dicht is |

Via de knoppenbalk wissel je van map. Onder **Instellingen** bepaal je het aantal
seconden per foto, kies je tussen shuffle en chronologische volgorde en zet je
bijschriften aan of uit.

Op [tv’s die dit ondersteunen](docs/adr/0003-gewone-app-geen-screensaver.md) kun je
Throwback ook als **screensaver** gebruiken. Open **Instellingen → Screensaver
instellen** en kies Throwback op je tv.

## Zelf bouwen

Gebruik **JDK 17 of hoger** en **Android SDK Platform 36.1**. De [CI](.github/workflows/ci.yml)
draait op JDK 21.

```sh
cd android
./gradlew test lintDebug assembleDebug \
  -PsentryUpload=false
```

De APK staat in `android/app/build/outputs/apk/debug/app-debug.apk`. Met
`./gradlew installDebug` installeer je de debugversie op een gekoppeld toestel.

`-PsentryUpload=false` voorkomt dat de build broncode en mappings uploadt.
De app zelf meldt fouten en prestatiegegevens aan [Sentry](docs/adr/0007-observability-met-sentry.md).

## Verder lezen

[Productplan](docs/PRD.md) · [Begrippenlijst](docs/CONTEXT.md) · [Architectuurbesluiten](docs/adr/README.md)

[Fotobeheer via MCP](docs/design/mcp-server.md) staat op de planning in
[issue #62](https://github.com/Joehoel/throwback/issues/62). De tv-app werkt zelfstandig.
