# Working on Auvrez

Auvrez is an open-source, local-first capability harness and persistent-agent pilot. Do not represent it as a production service, commercial differentiation, universal verifier, secure sandbox, or distributed exactly-once runtime.

- Keep small, logically separate commits and push incrementally. Use reviewed PRs and preserve individual commits when merging; do not squash by default.
- Run `npm ci --ignore-scripts`, `npm run typecheck`, `npm run build`, `npm test` and `npm run demo` with Node 24. Check the actual user-facing CLI/MCP routes for changes touching those boundaries.
- Review the exact latest PR head with Codex when enabled. Fix actionable feedback, rerun CI and verify final head before normal merge. Report unavailable review/checks explicitly; never substitute historical green checks for a new head.
- Default deny; exact owner approval for effects, pinned capabilities and scoped grants. Preserve the single admission path and same operation ID. An uncertain effect is never blindly retried or called successful. Scope and target changes require renewed authorization.
- Keep provider fixtures disposable; no actual accounts, credentials, paid inference, network writes, public deployment or publishing without separate owner authorization. Never commit or print secrets; no real user data in tests or evidence.
- Do not widen native direct-execution routes, allow arbitrary plugin code, grant the model unrestricted shell/filesystem access, or bypass owner approval. Native Mastra schedule rows are intentionally paused.
- Separate evidence from claims: record exact commit, command, observed output, test coverage and limitations. Preserve failed tests and correct actual defects rather than weakening checks. Document behavioral or operational changes in README and status evidence.
