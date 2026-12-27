# Microsoft Graph delta scope for OneDrive Personal

Research from 12 September 2026, originally recorded in
[issue #38](https://github.com/Joehoel/throwback/issues/38).

## Finding

Delta on a selected folder is undocumented. The app therefore treats it as optional and never falls
back to the drive-root feed. See [ADR-0004, update 6](../adr/0004-lokale-index-met-graph-delta-en-coil-cache.md).

The current Microsoft Graph v1.0 reference, updated June 6, 2026, describes `driveItem: delta` as tracking
a DriveItem and its children, and several generated SDK snippets expose an item-id request builder. The
same reference's normative **HTTP request** section, however, lists only root forms such as
`GET /drives/{drive-id}/root/delta` and `GET /me/drive/root/delta`. It does not document
`/items/{item-id}/delta` as an HTTP contract. Historical reports that item-scoped delta worked for some
OneDrive Personal accounts do not turn that inconsistency into a production guarantee.

Microsoft requires delta—not a paged `children` crawl—for an
initial complete representation when concurrent writes are possible. In that procedure a client follows the returned
opaque `@odata.nextLink` values until Graph returns `@odata.deltaLink`, then stores and replays that full
link. It never constructs or parses a delta token. A `410 Gone` starts a fresh enumeration from the
returned location.

The app works differently. It requests a `token=latest` checkpoint, crawls `children` and then replays
the delta. On a `410` it rescans the selected folder. ADR-0004, update 6 describes the remaining gap.

Graph also documents that:

- an item may occur more than once, so the last occurrence in the complete traversal wins;
- `parentReference.path` can be absent because ancestor renames do not replay descendants;
- identity and ancestry must therefore use item ids, not paths; and
- a deleted folder is removed only after all changes have been synchronized.

## Implications for the index

The root feed can include items outside the selected folder, so the app avoids it. A folder move can
change the scope of every descendant without replaying them. The app then rescans the selected folder
and checks current ancestry before returning photo data.

## Primary source

- Microsoft Graph, [driveItem: delta](https://learn.microsoft.com/en-us/graph/api/driveitem-delta?view=graph-rest-1.0)
  (v1.0 reference, updated 2026-06-06).
