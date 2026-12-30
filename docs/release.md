# Android releases

The [release workflow](../.github/workflows/release.yml) is manual. Pushing a tag
does not publish an APK.

Run `./gradlew :test` from `android` to test the workflow permissions and
exercise the tag checks in a temporary Git repository. This also runs as part of
`./gradlew verify`. Keep signing credentials in the release environment. Both Gradle
launchers clear them before starting Java. Preserve that step when regenerating the wrappers.

## GitHub protections

- Keep the strict `build` check on `main` bound to the GitHub Actions app.
- Restrict creation, modification and deletion of `v*` tags to the repository owner.
- Configure [the release environment](https://github.com/Joehoel/throwback/settings/environments)
  for the `main` branch only. Require owner approval and allow the owner to approve their own run.
- Store `SIGNING_KEYSTORE_BASE64`, `SIGNING_KEYSTORE_PASSWORD`, `SIGNING_KEY_ALIAS` and
  `SIGNING_KEY_PASSWORD` as **environment secrets**. Use the same keystore and key used by
  earlier releases so existing installations accept updates. Encode the original keystore
  as base64 without line breaks.

When migrating repository secrets, set the four environment secrets from the original secure
copies. [GitHub masks stored values](https://docs.github.com/en/rest/actions/secrets#get-a-repository-secret).
Check the signing certificate against a previously published build and verify that the
new workflow is on `main` before retiring the repository copies. Until those copies are
removed, other workflows with access to repository secrets can still reference them.

## Release an approved revision

1. Review the changes, especially authentication, signing, installation and the corresponding tests.
   Confirm that the current `main` build passed. Use a new version greater than the last release.
2. Tag that exact commit with `vMAJOR.MINOR.PATCH`. The minor and patch components each
   fit two decimal digits. Push just that tag.
3. In [Actions → Release](https://github.com/Joehoel/throwback/actions/workflows/release.yml),
   select **Run workflow** on `main`. Enter the tag and the full 40-character commit SHA.
4. The first job checks the tag and revision against `main`, reruns
   [`./gradlew verify`](../README.md#build-from-source)
   and builds an unsigned APK. Desktop jobs then package the CLI for Linux, macOS and
   Windows from the same commit, without access to the release environment. Another job
   runs the [device tests](tv-testing.md) against the shrunk app. Review
   the verification run before approving the environment deployment.
5. The signing job receives only the unsigned artifact and signs it with Android
   [apksigner](https://developer.android.com/tools/apksigner). Before uploading the signed
   APK it checks the public SHA-256 certificate fingerprint against releases v1.0.2
   and v1.1.0. A mismatch stops publication. Restore the original signing key
   and investigate any difference before changing the expected fingerprint.
6. Only the publisher can write releases. It checks that the tag object still matches
   the reviewed one and publishes the signed APK and three desktop ZIPs together.

If verification fails, stop and inspect the failing job. Never repoint a published tag.
A local `./gradlew assembleRelease` uses the debug key. For a rehearsal use
`./gradlew assembleRelease -PunsignedRelease` in the Android directory and a temporary
test key. Keep the signing test offline and omit the publish job.
