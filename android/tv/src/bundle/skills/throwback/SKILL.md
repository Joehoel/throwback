---
name: throwback
description: Install, open and operate the Throwback slideshow on a saved Android TV or Google TV with the local throwback CLI. For viewing and playback settings, not for modifying OneDrive photos.
---

Use the known saved name directly with `--device NAME`. If the target is unclear,
use `throwback devices --json` and ask which TV when several match. Leave
pairing codes and Android debugging approval on the user's own devices.

- Use `throwback status --device NAME --json` for installation, playback or
  indexing questions. Use `open` when the user wants to watch. Both return
  the current settings when available. Skip redundant status and settings reads.
  If `controlAvailable` is false after launch, check status once the app is ready.
  If status shows `SETUP`, explain that sign-in, folder selection or a first-run
  prompt needs attention on the TV.
- Use `pause`, `resume`, `next` or `previous` on an active show. A timeout after
  moving may mean the photo already changed. Never automatically repeat that move.
- Read `settings` for a settings-only question. Change just the requested
  fields in a single call, for example
  `throwback settings --device NAME --interval 15 --captions off --json`.
  Interval accepts 3–30 seconds. Shuffle and captions take `on` or `off`.
  The reply includes all resulting settings.
- For a compatibility question, use `throwback install --device NAME --check-only --json`.
  Report whether the build is new, current or an update. Leave the TV unchanged.
  Use `install` or `update` without `--check-only` only on explicit request.
  The user confirms on the computer. On a signature mismatch, downgrade or
  failed inspection, stop and explain the error. Never remove the existing
  app or clear its data.

Keep actions scoped to Throwback. Avoid screenshots, raw ADB commands and reading
the local identity files.
