# ![Throwback](artwork/readme-banner.webp)

<p align="center">
  <strong>Turn your OneDrive photos into a full-screen slideshow on Android TV and Google TV.</strong>
</p>

<p align="center">
  <a href="https://github.com/Joehoel/throwback/releases/latest"><strong>Download APK</strong></a> ·
  <a href="#remote-controls">Controls</a> ·
  <a href="#build-from-source">Build guide</a>
</p>

Throwback started as a way to share family photos over Sunday drinks. Pick a
folder in OneDrive and let the years roll by. Was that beach on Texel or
Terschelling? Press **OK** to pause and take a closer look. Throwback shows
each photo’s location, date, and caption when available.

## Get started

You’ll need a TV or streaming device running **Android 8.0 or later** and a
**personal Microsoft account**. The app’s menus are in Dutch.

1. Copy the downloaded APK to your TV and open it with a file manager to install
   Throwback.
2. Open Throwback and select **OneDrive koppelen** (Connect OneDrive). Scan the
   QR code with your phone, enter the code shown on your TV, and sign in to Microsoft.
3. Open your photo folder and select **Kies deze map** (Choose this folder).

The slideshow starts as soon as the first photos load. While you watch,
Throwback builds an index of the selected folder and its subfolders on your TV.
The app has read-only access to your OneDrive files.

<details>
<summary>Install from your computer using ADB</summary>

Connect your TV to your computer using ADB. With `uv` and the GitHub CLI (`gh`)
installed, run this command from the repository root.

```sh
uv run scripts/install_to_tv.py --no-scan
```

The [install script](scripts/install_to_tv.py) downloads the latest APK and
installs it on the connected device. If several devices are connected, you
can choose which ones to use.

</details>

> [!TIP]
> Missing the original date on a scanned photo? Put it in a folder like
> `Photos/1998/Texel/`. Throwback picks up **1998** from the folder name.

## Remote controls

| Button | During the slideshow |
| --- | --- |
| <kbd>←</kbd> <kbd>→</kbd> | Go to the previous or next photo |
| <kbd>OK</kbd> | Pause or resume |
| <kbd>↓</kbd> | Show or hide the controls |
| <kbd>Back</kbd> | Close the controls, or exit the app if they’re already hidden |

Open the controls to switch folders or select **Instellingen** (Settings).
There you can adjust how long each photo stays on screen, switch between
shuffle and chronological order, and turn captions on or off.

On [supported TVs](docs/adr/0003-gewone-app-geen-screensaver.md), you can also
use Throwback as a **screensaver**. Open **Instellingen → Screensaver instellen**
(Settings → Set up screensaver), then select Throwback in your TV’s settings.

## Build from source

Use **JDK 17 or later** and **Android SDK Platform 36.1**. The
[CI workflow](.github/workflows/ci.yml) uses JDK 21.

```sh
cd android
./gradlew test lintDebug assembleDebug \
  -PsentryUpload=false
```

The debug APK is at `android/app/build/outputs/apk/debug/app-debug.apk`.
Run `./gradlew installDebug` from the `android` directory to install it on a
connected device.

`-PsentryUpload=false` skips source code and mapping file uploads during the
build. The app still reports errors and performance data to
[Sentry](docs/adr/0007-observability-met-sentry.md).

## Further reading

The project documentation is in Dutch.

[Requirements](docs/PRD.md) · [Glossary](docs/CONTEXT.md) · [Architecture](docs/adr/README.md)

The TV app runs on its own. You can follow plans for a separate
[MCP server for photo management](docs/design/mcp-server.md) in
[issue #62](https://github.com/Joehoel/throwback/issues/62).
