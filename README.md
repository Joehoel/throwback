# ![Throwback](artwork/readme-banner.webp)

Play a full-screen slideshow of your OneDrive photos on Android TV or Google TV.

1. [Download the APK](https://github.com/Joehoel/throwback/releases/latest) and install it on your TV (Android 8.0+).
2. Select **OneDrive koppelen**, scan the QR code, and sign in with a personal Microsoft account.
3. Open a photo folder and select **Kies deze map** to start.

Menus are in Dutch. Throwback has read-only access to OneDrive.

**← / →** previous or next photo · **OK** pause or resume · **↓** toggle controls · **Back** close controls or exit

In **Instellingen**, check indexing progress or select **Fotomap** to change folders.

## Build from source

With JDK 21 and Android SDK Platform 37.2 installed, run `cd android && ./gradlew verify`.

[CLI and MCP](android/tv/src/bundle/README.md) · [TV tests](docs/tv-testing.md) · [Releases](docs/release.md) · [Architecture](docs/adr/README.md)
