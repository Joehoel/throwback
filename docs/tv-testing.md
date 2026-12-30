# Verifying changes on Android TV

Run [`./gradlew verify`](../README.md#build-from-source) from `android` first. It builds the instrumentation tests
without installing them. Use a disposable Android TV emulator for the following checks.
Choose its serial explicitly, especially when several devices are connected.

```sh
cd android
ANDROID_SERIAL=emulator-5556 ./gradlew :app:connectedReleaseAndroidTest -PtvTest
```

The suite runs the shrunk release build, because R8 can remove code that a debug build still
has. [CI](../.github/actions/device-tests/action.yml) runs it for every change and before
signing a release. Run it before installing a local build on a TV as well.
[device-test.pro](../android/app/device-test.pro) lists the packages that stay whole so
the tests can call them. Shrinking inside those packages is not covered.

To try an agent against simulated TVs, follow the [MCP evaluation guide](mcp-testing.md).

Replace the example serial with the emulator’s serial. The test target has the application
ID `fyi.kuijper.throwback.fixture`. The suite resets this package’s private storage, uses a
fake Graph transport, and generates its own bitmaps. It needs no Microsoft account.

## What to verify

[The device suite](../android/app/src/androidTest/java/fyi/kuijper/throwback/TvLibraryTest.kt)
uses the real Room database and Android Keystore. It drives the picker with D-pad events
and checks Back while indexing, empty-folder recovery, an expired login, a change of
account, a failed image download and removal of the displayed photo.
[Index tests](../android/app/src/androidTest/java/fyi/kuijper/throwback/PhotoIndexTest.kt)
cover overlapping roots.
In **Instellingen**, it checks that the first scan shows progress without a percentage,
a rescan shows 75% when six of eight known photos have been found, and focus stays
on the selected setting as the index updates.

One fixture omits both the OneDrive description and the download link. The test
checks that the title in XMP and the camera date in EXIF reach the screen and the index.
[Playback tests](../android/app/src/androidTest/java/fyi/kuijper/throwback/SlideshowTest.kt)
delay the photo header and check the first frame, stepping during prefetch,
retry after a timeout, hidden captions and cancellation on revocation.
Two coordinators exercise the session shared by the Activity and the screensaver.

For an OS-level check on a dedicated test device, use only a disposable account with
synthetic photos. Select Throwback in the system screensaver settings, let the TV go idle,
wake it, and switch between the app and the screensaver during a transition. Verify
that a revoked session clears both displays and another account sees no old photo or caption.
Check a clean device restore separately. It must start disconnected with an empty index.

For [startup](https://github.com/Joehoel/throwback/issues/7), measure from folder confirmation
to the first decoded photo and caption. For [indexing](https://github.com/Joehoel/throwback/issues/8),
record a separate duration until the last batch and its checkpoint are durable. Record
item count, emulator or TV model, cold or warm index and connection type. Synthetic timings
do not represent a production OneDrive library.

## Measure photo motion

[RenderProbeTest](../android/app/src/androidTest/java/fyi/kuijper/throwback/RenderProbeTest.kt)
alternates two preloaded synthetic images for four three-second slides. It isolates
motion and automatic transitions from OneDrive latency. Run it on an isolated
test device. This clears the device’s SurfaceFlinger measurement counters.

```sh
# From android/ with the serial of the dedicated test device.
export ANDROID_SERIAL=emulator-5556
adb shell dumpsys SurfaceFlinger --timestats -clear -enable
./gradlew :app:connectedReleaseAndroidTest -PtvTest \
  -Pandroid.testInstrumentationRunnerArguments.class=fyi.kuijper.throwback.RenderProbeTest
adb shell dumpsys SurfaceFlinger --timestats -dump > /tmp/throwback-motion.txt
adb shell dumpsys SurfaceFlinger --timestats -disable
adb logcat -d -s ThrowbackTest:I
```

Record model, firmware, Android version, mode, UI and final buffer size. Repeat three
times at each supported output, including 50 Hz and 59.94 or 60 Hz on a KPN TV+ Box.
Use the [SurfaceFlinger histogram](https://developer.android.com/games/optimize/framerate#measurement)
for the fixture’s **SurfaceView** layer. The Compose window mostly contains static
captions. Compare the 95th and 99th percentiles of `present2present` intervals
under equal load. A useful target is a 95th percentile below 1.5 refresh periods
(30 ms at 50 Hz, 25 ms at 60 Hz). Check whether the buffer fell back to Full HD.
Emulator results alone cannot establish performance on the physical box.

Check pause with the controls open, next/previous while paused, rapid changes of
direction and a return from standby. Verify that captions follow the new image,
the paused photo stays still, and portraits dissolve evenly across the screen.

On a KPN box with a 1080p app window and UHD output, open **Instellingen**
and press Back. Repeat once. The first photo after each return must
fill the screen immediately. Check the buffer dimensions as well as the visible
result. On the DIW7022 all four corners of a 4K buffer passed PixelCopy even
when the TV only filled a quarter of the screen.

## Check an update without changing the TV

The repository checks run `:tv:testApks` offline against the debug app and
instrumentation APKs. The device suite leaves its `.fixture` build in the release output.
Run `./gradlew :app:assembleRelease` from `android` before installing a local release build.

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
