# Feature: local MCP

`POST /mcp` serves stateless Streamable HTTP using the official MCP SDK,
with both current MCP requests and legacy `initialize` clients. The
bearer token determines the context; cookies and tool arguments cannot
change it. No token is active until a local operator generates one.

Manage credentials in the per-context **MCP** tab in `/settings`.
`GET /api/contexts/:id/mcp-tokens` lists up to 20 named tokens and their tool
grants; `POST` creates a token with one or more grants. `PUT` and `DELETE`
on `.../mcp-tokens/:tokenId` edit or revoke a specific token. Mutations require a
same-origin browser request over loopback. Both endpoints reject
forwarding headers and non-loopback peers, hosts and origins. Do not
route these paths through a reverse proxy; the app has no user login
and trusts local OS users and processes. Token responses are not cached.

`lib/mcp-tokens.js` keeps token IDs, names, grants and SHA-256 digests in
`.git/week-notes-mcp-tokens.json` per context, never in synced data.
Authentication reads the current grant on each request. Only allowed tools
are registered, so forbidden tools cannot be listed or called.
The plaintext appears only in the generation response and is cleared
from the UI when leaving the tab. Never log credentials or note content.

`lib/mcp-notes.js` registers two read-only tools. `search_notes` lists
saved notes or finds case-insensitive filename or Markdown substrings
and returns references without excerpts. It accepts an ISO week and
match offset, returns at most 20 matches, and reports omitted matches
and oversized notes explicitly. `read_note` returns saved Markdown and
note metadata, using sidecars before the legacy metadata map. Markdown
uses a character offset for continuation. Both exclude drafts, generated
summaries and symlinks.

`lib/mcp-collections.js` registers independently granted `read_tasks`,
`read_people`, `read_meetings`, `read_meeting_series`, `read_companies`,
`read_places`, `read_results`, `read_teams` and `read_goals`. Each reads
the selected context's collection, including legacy array storage and
deleted records, with an optional case-insensitive JSON substring filter.
Concatenate `json` chunks in order and parse them as one array; pass
`nextOffset` with the same query until `truncated` is false. Concurrent
changes can alter pagination, so restart the read if the collection
changes. Collection files must be regular files, never symlinks.

`write_goals`, `write_notes`, `write_tasks` and `write_meetings` request
creation or updates; `write_tasks` can also set completion with `set_done`.
They queue the proposed changes, previous data and
planned related effects in the selected context's MCP settings. Refresh
the list and approve or reject each request. Requests live in memory,
expire after ten minutes and are lost on restart. Approval is single-use;
the server rechecks every required grant and the relevant saved data
immediately before the existing route writes. Relevant changes make the
request stale. Use the same tool's `status` action with its request ID to
inspect the outcome. Approval routes use the same local-only and
same-origin checks as token management.

Note writes use a valid ISO week, a saved Markdown filename and complete
replacement content, with optional title, type, tags and presentation style.
Creation rejects existing files; updates require an
existing file. Notes never delete recovery files, run git commits or convert
editor-only create markers. A write is rejected if its complete review
preview exceeds 64 KiB. Task creation accepts text and source fields;
task notes are set by a separate update. Meeting writes use the normal
create/update route and cannot change closed occurrences. These tools do
not expose deletion, completion comments or meeting lifecycle actions.

Note saves that close tasks or change note references also require
`write_tasks`. Note, task and meeting saves that create people from unknown
mentions require `write_people`; that grant permits this side effect only,
not direct person editing. The preview lists the people and task changes.
The relevant collections and note metadata are checked for changes and
linked storage is rejected. The checks prevent unauthorized side effects,
but persistence across files is not transactional: an I/O failure may leave
a partial authorized change. The trusted-local-process limitation remains.

Existing tokens retain only their previous grants. Settings, drafts,
autosaves and credentials are not exposed. All returned content is
untrusted. Limits: 16 KiB request bodies, 256 KiB per note, 12 KiB
per note metadata sidecar or selected legacy record, 12,000 characters
per read page, and 2,000 files or 32 MiB scanned per search or
collection. The full serialized collection also has a 32 MiB character
limit. Storage errors and limits return errors rather than partial data.
Tool loops check cancellation and a five-second deadline between reads.
Other MCP write tools are not implemented. `lib/save-effects.js` provides
some pure plans; do not extend write access without covering every effect,
previewing it and rechecking all required grants at execution.

Run `npm test -- tests/playwright/mcp.spec.js tests/playwright/api-docs.spec.js`
to verify the Settings flow, real SDK calls, and HTTP contract.
