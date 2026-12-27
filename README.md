# Auvrez Local — configurable agent-first harness (v0.1 private pilot)

Auvrez gives an agent a small reviewed capability library, a persistent controller and explicit owner approvals. It reuses the native Mastra SDK for the model loop and LibSQL projection, not a new general-purpose AI framework. Existing research showed no standalone commercial advantage; this is a local portfolio/personal toolkit, not proof of market differentiation.

## Run locally

Requirements: Node 24 LTS, npm and Git. No credentials, cloud services or paid model. Install dependencies in this extracted source directory:

```sh
npm ci --ignore-scripts
npm run typecheck
npm run build
npm test
npm run demo
```

The demo is fully disposable and explicitly simulates owner decisions (no accounts). It shows research read, ticket draft/request/approval and actual ticket creation, Git branch creation, independent readback, persistent projection and replay deduplication. Keep the private fixture directory separate from actual repositories and files. The code does not import existing user Git repositories. Native Mastra schedules remain paused: a local owner-run tick enqueues durable wake events; no always-on worker or general background service.

### Owner CLI

```sh
node src/cli.ts --dir .auvrez init
node src/cli.ts --dir .auvrez capabilities
node src/cli.ts --dir .auvrez read research.read '{}'
node src/cli.ts --dir .auvrez run '[{"kind":"read","capability":"research.read","args":{}},{"kind":"read","capability":"git.read","args":{"name":"main"}}]'
node src/cli.ts --dir .auvrez propose '{"draftOnly":false}'
# Copy proposed ID; then inspect exact impact and copy review digest.
node src/cli.ts --dir .auvrez preview <proposal-id>
node src/cli.ts --dir .auvrez activate <proposal-id> <preview-digest>
node src/cli.ts --dir .auvrez enqueue support initial-support
node src/cli.ts --dir .auvrez run-ready
node src/cli.ts --dir .auvrez request ticket.create '{"id":"example-1","title":"Demo ticket","body":"Local fixture only"}' grant-support
# Copy request ID and exact action digest after reviewing the target/arguments.
node src/cli.ts --dir .auvrez approve <request-id> <action-digest>
node src/cli.ts --dir .auvrez sync
node src/cli.ts --dir .auvrez dispatch <request-id>
node src/cli.ts --dir .auvrez receipt <request-id>
node src/cli.ts --dir .auvrez read ticket.read '{"id":"example-1"}'
node src/cli.ts --dir .auvrez native-status
```

Use compiled `node dist/cli.js --dir ...` after build, or install the private package locally to use its `auvrez` executable. The angle-bracket values are placeholders; do not include brackets in execution. Run-ready consumes activation-triggered replans and manually queued events. The native projection must be synchronized after approval before dispatch; between actions repeat sync. `revoke <grant-id>` prevents further admission; `rollback <revision>` produces an inert forward proposal, not automatic restore. `tick` coalesces due intervals.

The native `run` command uses a deterministic local language-model-shaped adapter through Mastra's Agent and tool system. It accepts a bounded **structured script**, not open-ended natural language, and makes no inference API calls. It can read and request approval, never approve or dispatch. Configure only the bundled scripted model choices; genuine local-inference/BYOK adapter requires future work and permission.

### Agent-facing MCP

Configure an MCP client to launch `node /absolute/path/to/auvrez-local/src/mcp.ts --dir /absolute/path/to/.auvrez` (or compiled dist/mcp.js). It exposes:

- list_capabilities, read_capability, request_capability, get_receipt
- inspect_responsibilities, propose_settings_change, preview_settings_change, queue_wake

No raw provider handle or tool exposes approve, activate, grant, revoke, dispatch, arbitrary commands, provider credentials, or arbitrary code/file paths. Owner CLI is the explicit approval and dispatch route. Local OS owner has access to the fixture and CLI; this is not isolation against unrestricted same-user code. Do not give an untrusted model unrestricted shells or local filesystem.

## Vetted plugin configuration

Five bundled manifest entries: research.read (repo-b), ticket.read and ticket.create (support), git.read and git.branch (repo-a). Each has pinned trusted provider identity, explicit JSON input/output schemas, scope and effect classification, reviewed observer for writes and no secrets. Settings can enable/disable capabilities, choose fixture instruction choices and budget, and propose structured changes. An agent can propose a subset of vetted capabilities only; owner reviews exact digest. Arbitrary runtime plugin installation, custom generated executable code, remote MCP endpoints and secret references are intentionally not supported yet. Add a new plugin in code, review its provider/manifest/recipe, extend scope/settings and test before enabling; no name-based authorization or inferred trust.

All provider operations run through actual local MCP stdio child processes, with a finite 60-second connection/list/call timeout. Tests run serially to avoid competing native subprocess startups on shared hosts. Git uses a newly initialized disposable repository with a known baseline commit; branch creation pins exact base SHA. Support stores synthetic tickets and dispatch count in a local SQLite DB. Research reads a bundled synthetic document. Independent observers check explicit requested effect fields, not raw action success. Existing target refused. Every external approval binds scope, provider, manifest/recipe digest, full exact args, grant, revision, goal version, prior observation hash and expiry. Control serializes durable admission once; reviewed RecipeRuntime owns the separate receipt. If interrupted between databases or after dispatch, an already admitted key is not dispatched again. An unresolved result is `outcome_unknown`, never fabricated success. A desired-state observation is not causal provenance or a general exactly-once guarantee. Distinct separately owner-approved action IDs remain distinct actions. No distributed transaction claim. Revocation before admission prevents provider access; once admission linearizes, an in-flight external action cannot be undone by revocation.

## Source and safety limits

- `control.ts, settings.ts, mastra.ts`: reused persistent pilot control, native stored revisions and paused schedules, typed config dependency observations, wake deduplication and exact grant checks. Integrated capability approvals share the same authoritative approval table; no duplicate scheduler. Capability bindings conservatively invalidate on any activated configuration revision; unaffected structured observations may remain.
- `registry.ts, fixture.ts, provider.ts`: allowlisted manifests and isolated synthetic providers. Ordinary fixture and DB paths checked, symbolic/hardlinked data files refused; this is not a general security sandbox against an owner manipulating local files or Git internals.
- `host.ts, recipe/`: same mandatory typed gate for direct owner commands, agent MCP, and native scripted model wrappers. Reviewed recipes only, stable key, no blind retry on an uncertain write.
- `scripted.ts, cli.ts, mcp.ts`: scope-limited agent and owner interfaces.
- `tests/`, `evidence/`: reproducible tests and raw local evidence. Fault hooks are trusted test-only programmatic injection, not MCP or CLI controls.

**Not production:** no remote tenancy or authentication, no credential store, untrusted executable sandbox, real hosted tool/account integration, autonomous LLM provider, production deployment, generalized semantic verifier, remote scheduling or cost savings claim. No paid services used. Tests demonstrate only the fixture contracts and defined fault classes; unknown events must abstain. See PROVENANCE.md and BUILD-STATUS.md for verification and install limits. Source and histories remain private and local; no public GitHub repository.
