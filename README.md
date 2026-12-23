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
<summary>Install from your computer using ADB</summary>

Connect your TV using ADB. Install `uv`, GitHub CLI (`gh`), Java and Android SDK
Build Tools (`apksigner` and `aapt2`). Set `ANDROID_HOME` to the SDK directory
if the build tools are outside your PATH. From the repository root, check
compatibility first, then install.

```sh
uv run scripts/install_to_tv.py --check-only --no-scan
uv run scripts/install_to_tv.py --install --no-scan
```

The [install script](scripts/install_to_tv.py) verifies the latest release
against Throwback’s published signing certificate. For each selected TV it
reads the installed APK, checks the certificate and version, and skips
incompatible updates. It never uninstalls the app or clears data. You can
select a single TV with `--device HOST:PORT`.

For a TV running a local debug build, add `--build` to both commands on the
computer with the original debug key. Switching to an official release with
a different key requires removing that installation and signing in again.
Use official releases from the first install on new TVs.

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

With **Volgorde** set to **Shuffle**, each photo gets one turn per round.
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
works if Gradle can find or provision the JDK 21 daemon. Install Python 3.9+
for the repository checks. From the repository root, run the same checks as
[CI](.github/workflows/ci.yml).

```sh
./scripts/check.sh
```

This checks documentation, backup rules, live script safeguards and release
selection. It runs unit tests and Android lint and builds both debug APKs.
It does not sign a release, contact OneDrive or install anything on your TV.

The app APK is at `android/app/build/outputs/apk/debug/app-debug.apk`.
For remote-control and Room tests, follow the [isolated TV test guide](docs/tv-testing.md).
For signed APKs, follow the [release guide](docs/release.md).

## Further reading

Most design documents are in Dutch.

[Requirements](docs/PRD.md) · [Glossary](docs/CONTEXT.md) · [Architecture](docs/adr/README.md)

The TV app runs on its own. You can follow plans for a separate
[MCP server for photo management](docs/design/mcp-server.md) in
[issue #62](https://github.com/Joehoel/throwback/issues/62).
