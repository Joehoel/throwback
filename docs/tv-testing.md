# Verifying changes on Android TV

Run [`./gradlew verify`](../README.md#build-from-source) from `android` first. It builds the instrumentation tests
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

## Check an update without changing the TV

The repository checks run `:tv:testApks` offline against the debug app and
instrumentation APKs. If you just ran the device suite with `-PtvTest`, rebuild
the normal debug APK with `./gradlew :app:assembleDebug` from `android`.

Use the [Throwback CLI](../android/tv/src/bundle/README.md#connect-a-tv) to save a
test device as `test-tv`. From the repository root, compare the local debug
build and the official release with the installed app.

```sh
throwback devices --json
throwback install --device test-tv --apk android/app/build/outputs/apk/debug/app-debug.apk --check-only --json
throwback install --device test-tv --check-only --json
```

On a debug installation built with the same key, expect `update` for a new build
or `current` for identical bytes. The official release should fail with
`signer_mismatch`. A clean test device reports `new`. The instrumentation test
APK or a build with the `.fixture` suffix must fail with `invalid_apk`. Leave
the original installation in place.

## OneDrive behavior

[GraphSyncTest](../android/app/src/test/java/fyi/kuijper/throwback/onedrive/GraphSyncTest.kt)
uses synthetic responses to verify that the app fetches missing descriptions after a delta update.
The [original observations](adr/0004-lokale-index-met-graph-delta-en-coil-cache.md)
and [upload experiment](research/graph-upload-concurrency.md) describe the live research.
