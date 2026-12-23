# ![Throwback](artwork/readme-banner.webp)

<p align="center">
  <strong>Turn your OneDrive photos into a full-screen slideshow on Android TV and Google TV.</strong>
</p>

<p align="center">
  <a href="https://github.com/Joehoel/throwback/releases/latest"><strong>Download APK</strong></a> ·
  <a href="#remote-controls">Controls</a> ·
  <a href="android/tv/src/bundle/README.md">CLI and MCP</a> ·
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
On later starts, it uses that index while it checks OneDrive for changes. If a
photo has no description in OneDrive, Throwback looks for a caption in the
file’s metadata when it displays the photo.

The app has read-only access to your OneDrive files. If you need to sign in
again, Throwback resumes the slideshow when OneDrive confirms it’s the same
account and drive. Otherwise, you’ll be asked to choose a folder.

Upgrading from a version that stored a plain refresh token requires signing
in and selecting a folder once. Throwback rebuilds the index and protects
the new token with Android Keystore. Neither is included in Android backups.

<details>
<summary>Install or update from your computer</summary>

[Connect your TV](android/tv/src/bundle/README.md#connect-a-tv) once with the
Throwback CLI. Replace `lounge` with the name you saved. Preview the latest
release, then confirm installation on your computer.

```sh
throwback install --device lounge --check-only
throwback install --device lounge
```

The CLI checks the package, signing certificate and version code before
installing. If a debug build is already installed, you need an update signed
with its original key. Keep the existing app on the TV to preserve its data.

</details>

> [!TIP]
> Throwback uses the original EXIF date, even on a scan. If it is missing,
> Throwback checks the other embedded fields used by Windows for **Date taken**.
> A folder like `Photos/1998/Texel/` supplies only a year, once a complete JPEG
> header confirms that there is no usable date.

### Control Throwback from an agent

The [Throwback CLI](android/tv/src/bundle/README.md) installs
official releases and controls the foreground slideshow. Pair your TV once
from a terminal. Your agent can then run `throwback mcp` as a local stdio
server or use the CLI directly.

```sh
throwback status --device lounge --json
throwback settings --device lounge --interval 15
throwback pause --device lounge
```

Playback requires a TV build with the control socket. The desktop tool and
the app are built together in this repository. For a development build, use
the debug APK from the build guide below.

The [get_photo_index tool](android/tv/src/bundle/README.md#inspect-the-local-photo-index)
can report the dates and descriptions the TV has indexed. Private filenames,
folder paths and captions can reach your agent provider when you request details.

To try an agent against simulated TVs, follow the [MCP evaluation guide](docs/mcp-testing.md).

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

With **Volgorde** set to **Shuffle**, each photo gets one turn per round.
During sync, photos with a known date and caption play first. Once sync finishes,
the next draw includes all unplayed photos with the usual folder balancing.
Throwback treats each folder path as a separate event and alternates between
events when it can. If one folder has more photos than all the others combined,
Throwback spreads those extra photos across the round. New photos join the
current round. Press <kbd>←</kbd> to retrace the order you saw them in.

On [supported TVs](docs/adr/0003-gewone-app-geen-screensaver.md), you can also
use Throwback as a **screensaver**. Open **Instellingen → Screensaver instellen**
(Settings → Set up screensaver), then select Throwback in your TV’s settings.

## Build from source

The app targets API 37 and supports Android 8.0 (API 26) and later.
Use **JDK 21** and **Android SDK Platform 37.2**. A JDK 17 launcher also
works if Gradle can find or provision the JDK 21 daemon. The release tests
use Git and Bash in a temporary repository. From the repository root, run
the same Gradle task as [CI](.github/workflows/ci.yml).

```sh
cd android
./gradlew verify
```

This checks documentation, backup rules, release permissions and tag selection.
It runs unit tests and Android lint and builds both debug APKs.
It does not sign a release, contact OneDrive or install anything on your TV.

From `android`, the app APK is at `app/build/outputs/apk/debug/app-debug.apk`.
For remote-control and Room tests, follow the [isolated TV test guide](docs/tv-testing.md).
For signed APKs, follow the [release guide](docs/release.md).

The checks also build the desktop bundle with its own Java 21 runtime.
Unpack the ZIP from `tv/build/distributions/`. To build just the
desktop tool, run `./gradlew :tv:bundleCli` from `android`.

## Further reading

Most design documents are in Dutch.

[Requirements](docs/PRD.md) · [Glossary](docs/CONTEXT.md) · [Architecture](docs/adr/README.md)

The [slideshow engine design](docs/design/fotoshow.md) covers interchangeable
photo sources and [performance experiments for OneDrive](docs/research/onedrive-performance.md).
The current app supports OneDrive Personal only.

The TV app runs on its own. You can follow plans for a separate
[MCP server for photo management](docs/design/mcp-server.md) in
[issue #62](https://github.com/Joehoel/throwback/issues/62).
