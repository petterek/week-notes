# Domain Docs

## Before exploring

This repository uses a single domain-documentation layout: `GLOSSARY.md` at the root and ADRs under `docs/adr/`.

Read the glossary before domain exploration or specification work, and read ADRs relevant to the area being changed. If a glossary or ADR directory does not exist, proceed silently; domain-modeling creates documents lazily when terminology or decisions are resolved.

The application's isolated data contexts do not imply separate domain glossaries.

## Vocabulary

Use the glossary's canonical terms in specifications, issues, proposals and test descriptions. Respect its avoided synonyms. If a needed concept is missing, reconsider the term or flag the gap for domain-modeling; keep implementation detail out of the glossary.

## Decisions

Surface conflicts with existing ADRs explicitly rather than silently overriding them. Create ADRs only for meaningful, hard-to-reverse trade-offs whose rationale future contributors will need.
