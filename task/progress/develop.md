# v5.17 release

## 2026-12-18T11:39:17+01:00

- Session: `82b60ad2-60af-4d94-adc4-b51b599f1db7`
- Branch: `develop`; release base: `main`
- Tested code: `2ee303cb1c0705206ef1241a2a30e769e0cf7809`
- Git author email: `<REDACTED>`
- Purpose: Publish the approved changes through a v5.17 release pull request.
  No Jira ticket was provided.
- Status: Inline task mentions, browser navigation and date changes, search
  help, and agent documentation are committed. Release notes are in
  [CHANGELOG.md](../../CHANGELOG.md). PR merge and tagging are pending.
- Validation: `npm test -- --reporter=dot` passed all 207 tests.
  `npm audit --omit=dev` reported no known vulnerabilities.
  `git diff --cached --check` passed. No cross-browser suite or standalone
  secret scanner was run; browser API requirements are documented in README.
- Handoff: Merge the release PR into `main`, then tag the merged commit
  `v5.17`. Neither action is part of this push.

### Conversation

- Developer: `@ mentions is not rendered correctly in tasks in notes`
- Agent (summary): Fixed the rendering and verified the browser regression.
- Developer: `deploy`
- Agent (summary): Asked for the deployment target.
- Developer: `Release all changes to github`
- Agent (summary): Proposed committing all pending changes, pushing
  `develop`, and opening a release PR.
- Developer: `approve`

## 2026-12-18T15:19:02+01:00

- Session: `82b60ad2-60af-4d94-adc4-b51b599f1db7`
- Branch: `develop`; release base: `main`
- Tested code: `084373a76b02c1bbac61dffc2cf2b1f4ededf299`
- Git author email: `<REDACTED>`
- Purpose: Add locally authorized MCP access and publish v5.18. No Jira
  ticket was provided.
- Status: MCP reads, token grants and approved goal, note, task and meeting
  writes are committed with release notes. The changes are not published
  until this branch is pushed and merged. The running server still needs
  a requested restart to load them.
- Validation: `npm test -- --reporter=dot` passed all 226 tests after
  fetching remote refs. The MCP and API-contract tests passed 18 tests;
  syntax checks and `git diff --cached --check` passed. No standalone
  security audit or cross-browser suite was run.
- Handoff: Push `develop`, merge the release PR into `main`, and tag and
  publish v5.18. MCP writes remain limited to the documented operations;
  multi-file persistence is not transactional.

### Conversation

- Developer: `lets expose a mcp endpoint`
- Developer: `we need a tool to get a token`
- Developer: `we need to be able to set different access for different tokens`
- Developer: `start the server`
- Developer: `layout to generate token is funky`
- Developer: `what more can we add to the mcp`
- Developer: `let the mcp expose all data`
- Developer: `open for writing and updateing as well`
- Developer: `refactor to enable`
- Developer: `go on`
- Developer: `continue`
- Developer: `restart`
- Developer: `what can be done by the mcp so far`
- Developer: `let's enable notes and task`
- Developer: `and metings`
- Agent (summary): Implemented and tested the MCP reads and approved writes.
- Developer: `commit and release`

## 2026-12-18T15:22:56+01:00

- Session: `82b60ad2-60af-4d94-adc4-b51b599f1db7`
- Branch: `develop`; release base: `main`
- Tested code: `55a6b882115fd7aa1f4f2210cbc0d9bae67d73cd`
- Git author email: `<REDACTED>`
- Purpose: Record the published v5.18 release. No Jira ticket was provided.
- Status: PR #3 was merged as `2ade8f4` and the annotated tag and GitHub
  release `v5.18` were published. The previous entry's pending-release
  status is superseded. The tag-list update is committed but remains
  local until this branch is pushed.
- Validation: `npm test -- --reporter=dot` passed all 226 tests on the
  recorded commit. No standalone security audit or cross-browser suite
  was run.
- Handoff: Publish the tag-list update. Restart the running server only
  when requested; its current process predates the MCP write changes.
