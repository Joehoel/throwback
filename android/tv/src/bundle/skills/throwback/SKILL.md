---
name: throwback
description: Install, open and operate the Throwback slideshow on a saved Android TV or Google TV with the local throwback CLI. For viewing and playback settings, not for modifying OneDrive photos.
---

Use `throwback devices --json` for saved names. Pick the requested TV with
`--device NAME`. If multiple TVs match the request, ask which one. Leave pairing
codes and Android debugging approval on the user's own devices.

- Check `throwback status --device NAME --json` before acting. An installed app
  can still have `controlAvailable: false`. Use `open` when the user wants to watch.
  If status shows `SETUP`, explain that sign-in, folder selection or a first-run
  prompt needs attention on the TV.
- Use `pause`, `resume`, `next` or `previous` on an active show. A timeout after
  moving may mean the photo already changed. Never automatically repeat that move.
- Read `settings` or change only requested fields, for example
  `throwback settings --device NAME --interval 15 --captions off --json`.
  Interval accepts 3–30 seconds. Shuffle and captions take `on` or `off`.
- For an explicit installation or update request, use `install` or `update`.
  The user confirms on the computer. Report a declined or failed update and
  preserve the app and its data.

Keep actions scoped to Throwback. Avoid screenshots, raw ADB commands and reading
the local identity files.
