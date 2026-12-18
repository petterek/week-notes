# Issue tracker: GitHub

Specs and implementation tickets live in GitHub Issues for `petterek/week-notes`. Use the `gh` CLI.

## Operations

- Before the first issue creation in a session, verify the target with `gh repo view --json nameWithOwner`. If it differs from `petterek/week-notes`, stop and confirm the destination.
- Publish a spec or ticket by creating a GitHub issue. Use `gh issue create --repo petterek/week-notes --title "..." --body-file <file>` for a prepared Markdown body.
- Read with `gh issue view <number> --repo petterek/week-notes --json number,title,body,labels,comments`.
- List with `gh issue list --repo petterek/week-notes --state open --json number,title,labels`, adding label filters as needed.
- Comment with `gh issue comment <number> --repo petterek/week-notes --body-file <file>`.
- Apply or remove labels with `gh issue edit <number> --repo petterek/week-notes --add-label <label>` or `--remove-label <label>`. Resolve role names through `triage-labels.md`.
- Close an issue after posting its outcome as a comment; use `gh issue close <number> --repo petterek/week-notes`.

## Parent tickets and blockers

Use native GitHub sub-issues and blocking dependencies where available. Check the installed CLI's help before using version-dependent flags.

For API-based links, use numeric database IDs, not issue numbers or node IDs:

- Get an ID: `gh api repos/petterek/week-notes/issues/<number> --jq .id`.
- Link a child: `gh api --method POST repos/petterek/week-notes/issues/<parent>/sub_issues -F sub_issue_id=<child-db-id>`.
- Record a blocker: `gh api --method POST repos/petterek/week-notes/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-db-id>`.

If the tracker does not support native links, record `Part of #<parent>` or `Blocked by: #<blocker>` in the issue body and add children to the parent's task list. Report permission or network failures rather than treating them as unsupported features. A ticket is startable only when every blocker is closed.

## Pull requests as a triage surface

**PRs as a request surface: no.**
