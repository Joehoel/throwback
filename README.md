# ![Throwback](artwork/readme-banner.webp)

Play a full-screen slideshow of your OneDrive photos on Android TV or Google TV.

1. [Download the APK](https://github.com/Joehoel/throwback/releases/latest) and install it on your TV (Android 8.0+).
2. Select **OneDrive koppelen**, scan the QR code, and sign in with a personal Microsoft account.
3. Open a photo folder and select **Kies deze map** to start.

Menus are in Dutch. The TV has read-only access to OneDrive.

**← / →** previous or next photo · **OK** pause or resume · **↑** mark a photo · **↓** toggle controls · **Back** close controls or exit

The current song from Spotify and other music apps appears in the corner. Press **↓** and
then **↑** to pause it, skip songs or start Spotify. If the TV’s
home screen paused your music, Throwback resumes it. The app asks once for notification
access, which Android requires for this. It never reads your notifications.

In **Instellingen**, check indexing progress or select **Fotomap** to change folders.

## Review photos

Press **1** for a missing or incorrect description, **2** for the date, **3** for the
location, **4** for rotation or **0** for a general review. Press **Back** within
five seconds to undo. Without number keys, press **↑** and choose a reason.

The [photo management MCP server](docs/design/mcp-server.md) runs independently
on your computer. It can import marks from a paired TV, find missing metadata
and prepare JPEG corrections. Previews and writes require separate opt-ins.
Each write requires local confirmation. Until an official MCP client ID is
published, enter your own public MCP client ID during configuration.

## Build from source

With JDK 21 and Android SDK Platform 37.2 installed, run `cd android && ./gradlew verify`.

Builds work without Azure access or Bun. To use your own OneDrive registrations,
run `bun run setup` from the repository root. See [Microsoft Entra setup](docs/infrastructure.md)
for existing IDs, a new tenant installation and optional GitHub Actions deployment.

[CLI and MCP](android/tv/src/bundle/README.md) · [TV tests](docs/tv-testing.md) · [Releases](docs/release.md) · [Architecture](docs/adr/README.md)
