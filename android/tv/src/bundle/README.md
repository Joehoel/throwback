# Throwback CLI

Control the Throwback slideshow from your computer or a local MCP client. The
desktop bundle includes Java. It talks directly to the TV with Kadb and can run
without Android Studio, Android Platform Tools or the GitHub CLI.

## Connect a TV

Unpack the ZIP for your operating system and CPU. Keep the whole directory
together. Add its `bin` folder to your PATH or use the full path to
`bin/throwback` (`bin\throwback.bat` on Windows).

The computer and TV must be on the same trusted network. Android debugging gives
the computer extensive access to the device. Only authorize your own computer.
Never forward a debugging port through your router.

1. Enable developer options on your TV. Look for **Wireless debugging** and
   select **Pair device with pairing code**. Google's [wireless debugging
   guide](https://developer.android.com/tools/adb#connect-to-a-device-over-wi-fi)
   covers Android TV 13 and later.
2. Run `throwback pair 192.168.1.50:37123` with the **temporary pairing
   address** on that screen. Enter the six-digit code at the terminal prompt.
   Keep the code out of agent conversations and command history.
3. Return to the main wireless debugging screen. Use its **connection address**
   in `throwback connect 192.168.1.50:41235 --name lounge`. This port can
   change after a TV restart. Repeat `connect` with the same name and the new port.
4. Check `throwback devices`. Use `devices --discover` to explicitly look for
   advertised ADB endpoints via mDNS. Discovery never authorizes or saves a TV.

Some older TVs offer only **Network debugging**. If your TV explicitly supports
it, skip pairing and use `throwback connect 192.168.1.50 --name lounge`
(default port 5555). Confirm the debugging prompt on the TV. This legacy
connection is [unencrypted](https://android.googlesource.com/platform/packages/modules/adb/+/refs/heads/main/docs/dev/adb_wifi.md).
A one-time authorization can require another prompt on each connection. Disable
debugging when you finish using it. TVs without a network debugging option can
still run the app independently.

## Install and control Throwback

```sh
throwback install --device lounge
throwback open --device lounge
throwback status --device lounge --json
throwback pause --device lounge
throwback next --device lounge
throwback previous --device lounge
throwback resume --device lounge
throwback settings --device lounge --interval 15 --shuffle off --captions on
throwback settings --device lounge
throwback update --device lounge
```

With a single saved TV you can omit `--device`. The app needs to be in the
foreground for playback and settings. Complete OneDrive sign-in and folder
selection on the TV. A first-run screensaver prompt also reports `SETUP`.
Playback commands apply to the active slideshow. The screensaver runs separately.

- `status` reports the installed version even if the app is closed. If
  `controlAvailable` is false, open the app and check again. Older releases
  including v1.1.0 require a newer APK with the control socket.
- The interval is 3–30 seconds. Changing shuffle rebuilds the playlist.
  Other settings remain unchanged. Pausing an already paused show is safe.
  After a timeout, check status before deciding to repeat a command.
- Install and update use the latest official GitHub release. The tool checks
  the download digest and the app signing certificate. A person approves the
  target and version in a terminal or a local desktop dialog. Headless agents
  cannot approve installations. An incompatible signature or downgrade stops
  the operation without uninstalling the app.
- To try a development build before release, run
  `throwback install --device lounge --apk /path/to/app-debug.apk` in a
  terminal. This checks the package ID and signature, then asks you to trust
  the displayed signer. Use only a build you trust. Debug and release builds
  usually have different signing keys. Use a separate test device for debug
  builds. Local APKs are unavailable through MCP.
- `--json` returns one object on stdout, including on failure. Pairing requires
  a terminal. The tool returns 0 on success and a nonzero exit code on failure.

## Connect an agent

Configure your client to run the executable with one argument, `mcp`, over stdio.
Replace the example path with the absolute path on your computer. Each client
has its own configuration format. For clients that use `mcpServers` this looks like

```json
{
  "mcpServers": {
    "throwback": {
      "command": "/absolute/path/to/throwback/bin/throwback",
      "args": ["mcp"]
    }
  }
}
```

On Windows use the bundled `runtime\bin\java.exe` as the command if the client
cannot launch batch files. Supply `-cp`, the absolute path to `lib\*`,
`fyi.kuijper.throwback.tv.MainKt` and `mcp` as four separate arguments.

Try asking “Pause Throwback on lounge and set the duration to 15 seconds.”
The server exposes `list_tvs`, `get_tv_status`, `install_throwback`,
`open_throwback`, `control_slideshow`, `get_settings` and `update_settings`.
Each action requires a saved device name. Pairing, discovery and removing a TV
are local CLI operations. Agents with terminal access can also use the included
[Throwback skill](skills/throwback/SKILL.md) with the CLI on PATH.

## Use the Kotlin SDK

The CLI and MCP server share the same Kotlin API. A JVM module in this Gradle
build can use `implementation(project(":tv"))` with JDK 21. For a standalone
JVM application, include the JARs in the bundle's `lib` directory on the
classpath. The SDK reads the same saved TVs as the CLI.

```kotlin
import fyi.kuijper.throwback.remote.Action
import fyi.kuijper.throwback.remote.Screen
import fyi.kuijper.throwback.remote.SettingsChange
import fyi.kuijper.throwback.tv.Throwback

fun pauseShow() {
    val tv = Throwback().tv("lounge")
    if (tv.status().foreground?.screen == Screen.SHOW) {
        tv.control(Action.PAUSE)
        tv.settings(SettingsChange(interval = 15))
    }
}
```

Calls block during network operations. Run them off the UI thread. Catch
`TvFailure` and inspect its `code` to handle unavailable TVs or inactive shows.

## Privacy and removal

The tool stores its own ADB private key and the names, addresses and device
fingerprints under `~/.throwback-tv/`. Keep this directory private. MCP
results contain aliases, app state, settings and indexing counts. These may
be shared with your agent provider. The tools do not expose shell commands,
screenshots, photos, OneDrive credentials or login codes.

`throwback forget lounge` removes the saved entry from the computer.
Revoke debugging authorization on the TV to remove the computer's access.
Deleting the local key affects every TV paired with this tool.
