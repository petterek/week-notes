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
