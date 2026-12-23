# Verifying changes on Android TV

Run [the repository checks](../scripts/check.sh) first. They build the instrumentation tests
without installing them. Use a disposable Android TV emulator for the following checks.
Choose its serial explicitly, especially when several devices are connected.

```sh
cd android
ANDROID_SERIAL=emulator-5556 ./gradlew connectedDebugAndroidTest -PtvTest
```

Replace the example serial with the emulator’s serial. The test target has the application
ID `fyi.kuijper.throwback.fixture`. The suite resets this package’s private storage, uses a
fake Graph transport, and generates its own bitmaps. It needs no Microsoft account.

## What to verify

[The device suite](../android/app/src/androidTest/java/fyi/kuijper/throwback/TvLibraryTest.kt)
uses the real Room database and Android Keystore. It drives the picker with D-pad events
and checks Back while indexing, empty-folder recovery, an expired login, a change of
account, overlapping roots, a failed image download and both display modes.
Two coordinators exercise the session shared by the Activity and the screensaver.

For an OS-level check on a dedicated test device, use only a disposable account with
synthetic photos. Select Throwback in the system screensaver settings, let the TV go idle,
wake it, and switch between the app and the screensaver in both rendering modes. Verify
that a revoked session clears both displays and another account sees no old photo or caption.
Check a clean device restore separately. It must start disconnected with an empty index.

For [startup](https://github.com/Joehoel/throwback/issues/7), measure from folder confirmation
to the first decoded photo and caption. For [indexing](https://github.com/Joehoel/throwback/issues/8),
record a separate duration until the last batch and its checkpoint are durable. Record
item count, emulator or TV model, cold or warm index and connection type. Synthetic timings
do not represent a production OneDrive library.

## Optional live tools

The Python utilities are outside the default checks. They use interactive login without
a persistent token cache. Run them only for an explicitly requested live test.
Use the public client ID in `BU_CLIENT_ID` for reads.

- [Check descriptions](../scripts/verify_description.py) with `--live`. Add `--show-metadata`
  only to inspect private names and descriptions locally. `--show-drive-id` prints the drive ID.
- [Compare delta responses](../scripts/probe_delta_description.py) with `--live --path TEST_FOLDER`.
  [The drive-wide diagnostic](../scripts/check_delta.py) reads across the drive with `--live`.
- [The upload experiment](../scripts/verify_graph_upload_concurrency.py) requires a disposable
  account, `--live-write` and `--test-drive-id` matching that account. It creates, replaces
  and deletes synthetic data. Review the [experiment](research/graph-upload-concurrency.md) first.
- [The installer](../scripts/install_to_tv.py) requires `--install` for device changes.
  `--list --no-scan` lists connected devices without scanning the network.
