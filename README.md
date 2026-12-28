# Auvrez — configurable agent-first harness + persistent-agent pilot

**Local-first • Agent-first • Reviewable capabilities • Durable outcomes**

[![CI on main](https://github.com/askarthemasss/auvrez/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/askarthemasss/auvrez/actions/workflows/ci.yml) · [MIT license](LICENSE) · [Security model](SECURITY.md) · [Build evidence](BUILD-STATUS.md)

[Architecture](#architecture) · [Technology stack](#technology-stack) · [Quick start](#run-locally) · [Contract discovery](#discover-and-check-a-capability-contract) · [Real data](#use-real-local-data-not-just-the-demo) · [Verification](#verification-and-ci)

Auvrez gives an agent a small reviewed capability library, a persistent controller and explicit owner approvals. It reuses the native Mastra SDK for the model loop and LibSQL projection, not a new general-purpose AI framework. Existing research showed no standalone commercial advantage; this is a local portfolio/personal toolkit, not proof of market differentiation.

## What this provides

Auvrez combines a configurable capability layer with the persistent pilot's durable configuration, responsibilities, event queue, grants and revision-aware approvals. For a tool-using agent, it is one interface for discovering vetted capabilities, reading a scoped fixture, proposing a configuration change, requesting an exact effect and inspecting its receipt. The owner separately reviews and dispatches the effect. It does not allocate cloud compute, obtain credentials, bypass provider restrictions, or replace a general-purpose agent runtime.

| Capability | Domain / target | Access and result |
|---|---|---|
| `research.read` | Research / repo-b | Read synthetic demo notes |
| `document.read` | Research / repo-b | Owner-selected real UTF-8 document snapshot via official read-only Filesystem MCP (disabled until explicitly enabled) |
| `ticket.read` | Support | Read synthetic ticket by ID |
| `ticket.create` | Support | Exact owner-approved ticket, independent typed readback |
| `git.read` | Coding / repo-a | Inspect branch and base commit in disposable Git repository |
| `git.branch` | Coding / repo-a | Exact owner-approved branch and base SHA, independent readback |

## Architecture

The interface and runtime live locally; the arrows below are control/data flow, not network services.

```mermaid
flowchart TD
  subgraph Interfaces["Operator and agent interfaces"]
    Owner["Owner CLI · exact approval / dispatch"]
    Agent["Agent · restricted stdio MCP"]
    Script["Mastra Agent · deterministic script"]
  end
  subgraph Authority["Persistent local authority"]
    Control["Control · settings, goals, queue and approval"]
    ControlDB[("Node SQLite · control.sqlite")]
    Native["Mastra projection · LibSQL"]
    Control --> ControlDB
    Control -->|"Owner-run sync"| Native
  end
  subgraph Execution["Reviewed capability runtime"]
    Gate["Host · allowlisted manifest and typed gate"]
    Recipe["RecipeRuntime · exact action key"]
    Receipts[("Node SQLite · receipts.sqlite")]
    Recipe --> Receipts
  end
  subgraph Providers["Local MCP provider processes"]
    Fixture["Research / support / disposable Git fixtures"]
    Document["Pinned read-only Filesystem MCP"]
    Snapshot["Owner-selected UTF-8 snapshot"]
    FixtureDB[("SQLite tickets + Git refs")]
    Document --> Snapshot
    Fixture --> FixtureDB
  end
  Owner --> Control
  Owner --> Gate
  Owner -->|"Import / forget"| Snapshot
  Agent --> Gate
  Agent -->|"Propose / request / queue"| Control
  Script --> Gate
  Gate -->|"Check exact authority"| Control
  Gate -->|"Read or preflight"| Fixture
  Gate -->|"Owner-enabled scoped read"| Document
  Gate -->|"One admitted action key"| Recipe
  Recipe -->|"Effect + independent readback"| Fixture
  Recipe -->|"Honest receipt"| Gate
```

### Approval and recovery flow

An agent can inspect the contract and request an action; it cannot approve or dispatch it.

```mermaid
sequenceDiagram
  actor Agent
  participant Host
  participant Control
  actor Owner
  participant Runtime as RecipeRuntime
  participant Provider as Local MCP provider
  Agent->>Host: Discover reviewed contract schemas
  Agent->>Host: Request exact action
  Host->>Control: Bind scope, args, recipe and revision
  Control-->>Owner: Pending request and digest
  Owner->>Control: Reopen persisted request after restart (read-only)
  Owner->>Control: Approve exact digest and sync
  Owner->>Host: Dispatch request ID
  Host->>Provider: Independent target preflight
  Host->>Control: Atomically claim approved action
  Host->>Runtime: Stable action ID and reviewed recipe
  Runtime->>Provider: Attempt effect at most once for admitted ID
  Runtime->>Provider: Read desired state independently
  alt Durable observation verifies exact requested state
    Runtime-->>Host: desired_state_verified
  else Interrupted or insufficient evidence
    Runtime-->>Host: outcome_unknown
  end
  Owner->>Host: Repeat same request ID
  Host-->>Owner: Stored / conservative receipt, no redispatch
```

The persistent pilot is integrated in this repository, not a second independent scheduler or duplicate approval service. Control is the authoritative goal, revision, grant and approval ledger. RecipeRuntime owns dispatch and receipt state. A single stable action identifier links the exact approved intent and effect. An interruption between databases has explicit unknown semantics rather than an automatic replay. This is a single-owner local architecture, not a distributed transaction or a production security boundary.

## Technology stack

| Layer | Technology / version | Purpose |
|---|---|---|
| Language | TypeScript 5.9.3 + JavaScript recipe modules | Typed host, control and contract runtime |
| Runtime / packaging | Node 24 LTS (CI: 24.24.0), npm lockfile | Local CLI, processes, compiled package |
| Agent integration | MCP SDK 1.32.3 / stdio | Restricted agent-facing server and local provider clients |
| Agent execution | Mastra Core 1.91.0 | Bounded deterministic scripted tool loop (no live model) |
| Agent projection | Mastra LibSQL 1.35.1 | Native stored configuration revision and paused schedules |
| Persistent control / receipts | Node built-in SQLite | Separate authoritative control and dispatch/receipt ledgers |
| Contract validation | Zod 4.6.7 · Ajv 8.21.0 · Ajv Formats 3.0.1 | Strict manifests, exact inputs and observed-state validation |
| Filesystem integration | Reference Filesystem MCP 2.6.0 | Confined read-only selected text and SHA-256 verification |
| Git integration | Git ≥ 2.46 | Disposable fixture branch/ref inspection and effect |
| Verification | Node test runner · GitHub Actions | Clean locked install, typecheck, build, deterministic tests, actual MCP/CLI and SIGKILL recovery |
| Hosting / model / auth | Local owner-controlled process only | No hosted service, browser UI, external account or paid model configured |

## Run locally

Requirements: Node **24.24.0** (Node 24 LTS), npm and Git 2.46+ (precise reference-existence exit codes). Pinned direct dependencies are Mastra core 1.91.0, Mastra LibSQL 1.35.1, MCP SDK 1.32.3, Zod 4.6.7, Ajv 8.21.0, Ajv formats 3.0.1, the reference Filesystem MCP server 2.6.0, and TypeScript 5.9.3. The lockfile pins their transitive dependencies. No credentials, cloud services or paid model. Install dependencies in this extracted source directory:

```sh
npm ci --ignore-scripts
npm run typecheck
npm run build
npm test
npm run demo
```

The original local v0.1 clean-install attempt was blocked by the execution environment's incomplete npm cache. Exact installed dependencies from the earlier validated pilot were used for its local verification. GitHub CI explicitly performs a fresh lockfile installation; the earlier [main run for the owner-forget revision](https://github.com/askarthemasss/auvrez/actions/runs/52122608537) passed. Check the current workflow for new heads rather than inheriting that result.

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
# Reopen the stored exact request, including when the agent process has restarted.
node src/cli.ts --dir .auvrez list-requests pending
node src/cli.ts --dir .auvrez review-request <request-id>
# Copy the exact action digest from approval.digest after reviewing the target/arguments.
node src/cli.ts --dir .auvrez approve <request-id> <action-digest>
node src/cli.ts --dir .auvrez sync
node src/cli.ts --dir .auvrez dispatch <request-id>
node src/cli.ts --dir .auvrez receipt <request-id>
node src/cli.ts --dir .auvrez read ticket.read '{"id":"example-1"}'
node src/cli.ts --dir .auvrez native-status
```

Use exactly one explicit, nonempty `--dir` path. Missing or ambiguous paths, unknown commands, unsupported flags and extra/missing operands are rejected before fixture access. A path beginning with a hyphen must be written explicitly (for example `./-notes.txt`). There is no `--dry-run` flag: use `contract` and `check-contract` for read-only schema inspection, or use `propose` / `preview` for an inert settings proposal; neither is approval or dispatch. Use compiled `node dist/cli.js --dir ...` after build, or install the package locally to use its `auvrez` executable. The angle-bracket values are placeholders; do not include brackets in execution. Run-ready consumes activation-triggered replans and manually queued events. The native projection must be synchronized after approval before dispatch; between actions repeat sync. `revoke <grant-id>` prevents further admission; `rollback <revision>` produces an inert forward proposal, not automatic restore. `tick` coalesces due intervals.

The native `run` command uses a deterministic local language-model-shaped adapter through Mastra's Agent and tool system. It accepts a bounded **structured script**, not open-ended natural language, and makes no inference API calls. It can read and request approval, never approve or dispatch. Configure only the bundled scripted model choices; genuine local-inference/BYOK adapter requires future work and permission.

### Discover and check a capability contract

The owner CLI and the agent's existing `list_capabilities` MCP call include the **pinned contract** alongside each capability's configured state. For example:

```sh
node dist/cli.js --dir .auvrez capabilities
node dist/cli.js --dir .auvrez contract ticket.create
node dist/cli.js --dir .auvrez check-contract ticket.create '{"id":"example-1","title":"Draft title","body":"Local fixture only"}'
```

A contract shows the exact input/output schemas, provider identity, manifest SHA-256, and (for writes) the reviewed observer recipe, schema and recipe SHA-256. These are the same digests used in actual capability requests. Read-only contracts have no mutation-verification recipe. The offline check validates the exact JSON input without connecting to a provider or creating an approval/request. It reports schema validity, configured enabled/available flags, and explicit false values for authorization checked, provider contacted, approval created and effect dispatched. A passing check is **not admission**: actual requests still require current authority and exact owner approval. The owner-only `list-requests <pending|approved|invalidated|consumed|all>` discovers previously saved capability request IDs without needing an agent transcript. It returns at most 100 redacted rows (ID, capability, scope, recorded status, expiry/admitted timestamp), with an explicit truncation flag. Unexpired pending/approved requests sort first by earliest expiry, then ID; other records follow by expiry and ID. It excludes arguments, approval/recipe digests and observations, does not expose an agent MCP tool, and does not contact a provider or change authority. For a truncated list, narrow the filter or use the local status/receipt commands for other known IDs. The owner-only `review-request <id>` returns the durable binding (scope/provider/manifest and recipe digests/exact arguments), revision, admission timestamp, and recorded approval (digest, expiry, goal/version/grant, observation hash, status) in one consistent control snapshot. `expiryPassed` is an informational clock comparison; the status is recorded, not a fresh authorization decision. The four false action flags describe only this read command, not historical effects. It never creates or checks authority, contacts a provider or dispatches an effect. Use `receipt <id>` for execution outcomes; approval and dispatch still revalidate current authority separately. The restricted agent MCP interface can discover schemas but does not expose the owner's preflight command, create approvals or install arbitrary recipes.

### Use real local data (not just the demo)

Auvrez is a capability harness, not a feed or a dataset. The synthetic support and Git fixtures are intentionally isolated to test effects and recovery. For a real read-only workload, select a local UTF-8 document that you explicitly want the agent to see. For example, the repository's actual README is a public, non-sensitive input:

```sh
node src/cli.ts --dir .auvrez-real init
node src/cli.ts --dir .auvrez-real import-document ./README.md
node src/cli.ts --dir .auvrez-real propose '{"capabilities":["document.read"]}'
node src/cli.ts --dir .auvrez-real preview <proposal-id>
node src/cli.ts --dir .auvrez-real activate <proposal-id> <preview-digest>
node src/cli.ts --dir .auvrez-real read document.read '{}'
node src/cli.ts --dir .auvrez-real run '[{"kind":"read","capability":"document.read","args":{}}]'
```

The owner-only import copies **at most 32 KiB of valid UTF-8 text, no NUL bytes**, into a private content-addressed snapshot. It returns digest and byte count, not the original path or document contents. Import does not change the source file or enable access. The reviewed settings change explicitly enables the capability, whose scope is the active repo-b responsibility. Use a fresh fixture if that goal was previously canceled.

The reader launches the pinned [reference Filesystem MCP server](https://github.com/modelcontextprotocol/servers/tree/main/src/filesystem) in `--read-only --confine-roots` mode on the snapshot directory. It invokes only the fixed selected file with `read_text_file`, accepts no caller-provided path, checks tool mode and verifies returned bytes against the imported SHA-256 digest. A missing or tampered snapshot fails closed. The response identifies the actual provider, digest, byte count and text. An agent calls `read_capability` with `{"capability":"document.read","args":{}}` via Auvrez's local MCP; it never gets the raw Filesystem server or its paths.

Only select files whose contents you intend to disclose to your agent. Do not import credentials, private records or other sensitive material into a model context. The local fixture directory contains copied snapshots. Protect it and explicitly forget documents when finished:

```sh
node src/cli.ts --dir .auvrez-real forget-document
```

This owner-only command accepts **no path**. It durably invalidates the current selection pointer before purging all recognized managed document copies and temporary pointer files. It never changes the selected source, never follows a link or recursively deletes a directory, and leaves unrelated fixture entries alone. It is safe to repeat after interruption; a crash after invalidation leaves the document unavailable until the owner imports again. Capability listing distinguishes configured `enabled` from actual `available` (selection present). The agent cannot invoke forget. Reimporting creates a new unique selection revision even when bytes are identical; a read rejects if selection or owner configuration changes before its final check after provider cleanup. An already-finalized read cannot be retracted. Imports/forgets are serialized by the existing local SQLite writer lock. Directory synchronization is required for durable publication/forget ordering; unsupported filesystem operations fail explicitly.

Forget removes managed local directory entries, **not secure erasure** of disk sectors, backups, copies elsewhere or content already delivered to a model. The local audit ledger may retain non-content import metadata (digest and byte count) and forget counts; it does not store the original source path or document text. It cannot revoke data returned before the final read check. Do not select an existing managed copy as the source. Owner can disable the capability independently. No network, remote account or paid model is needed. This is not a general-purpose filesystem sandbox against arbitrary same-user code.

### Agent-facing MCP

Configure an MCP client to launch `node /absolute/path/to/auvrez-local/src/mcp.ts --dir /absolute/path/to/.auvrez` (or compiled dist/mcp.js). It exposes:

- list_capabilities, read_capability, request_capability, get_receipt
- inspect_responsibilities, propose_settings_change, preview_settings_change, queue_wake

The catalogue contains reviewed schemas/digests; reads are revalidated against current owner authority after provider cleanup before delivery. No raw provider handle or tool exposes approve, activate, grant, revoke, dispatch, import-document, forget-document, arbitrary commands, provider credentials, or arbitrary code/file paths. Owner CLI is the explicit approval and dispatch route. Local OS owner has access to the fixture and CLI; this is not isolation against unrestricted same-user code. Do not give an untrusted model unrestricted shells or local filesystem.

## Sample configurations

The actual owner-reviewed settings patch is strict JSON and may only contain allowed, typed keys. You can submit it via owner CLI or ask an agent to propose it using the MCP tool; the change is inert until owner preview/activation. Example: a support-only, draft-first profile:

```json
{
  "repoA": false,
  "repoB": false,
  "support": true,
  "quiet": false,
  "format": "brief",
  "channel": "owner",
  "model": "scripted-small",
  "budget": 8,
  "schedule": "daily",
  "draftOnly": true,
  "capabilities": ["ticket.read", "ticket.create"]
}
```

Disabling a responsibility cancels its existing goal; rollback is a forward proposal and does not automatically restore canceled goals or revoked grants. `draftOnly: true` still blocks effect requests. Evaluation can remain fully local and read-only. A separate owner change to draftOnly false and exact action approval are required before effect admission. The model is the deterministic local test adapter, not an LLM endpoint.

An illustrative **actual bundled manifest** for ticket creation is:

```json
{
  "version": 1,
  "id": "ticket.create",
  "provider": "support",
  "scope": "support",
  "tool": "create_ticket",
  "effect": "ownerApproval",
  "secretRefs": [],
  "observer": "read_ticket",
  "fields": ["id", "title", "body"],
  "observerArg": "id"
}
```

This is a declaration of the compiled allowlisted manifest, not an arbitrary runtime plug-in installation file. Changing a manifest requires trusted code review and tests; the registry checks full identity/digest and rejects tampering.

## Vetted plugin configuration

Six vetted manifest entries: research.read and document.read (repo-b), ticket.read and ticket.create (support), git.read and git.branch (repo-a). Each has pinned trusted provider identity, explicit JSON input/output schemas, scope and effect classification, reviewed observer for writes and no secrets. Settings can enable/disable capabilities, choose fixture instruction choices and budget, and propose structured changes. An agent can propose a subset of vetted capabilities only; owner reviews exact digest. Arbitrary runtime plugin installation, custom generated executable code, remote MCP endpoints and secret references are intentionally not supported yet. Add a new plugin in code, review its provider/manifest/recipe, extend scope/settings and test before enabling; no name-based authorization or inferred trust.

All provider operations run through actual local MCP stdio child processes, including the pinned reference Filesystem MCP server for document.read, with a finite 60-second connection/list/call timeout. Tests run serially to avoid competing native subprocess startups on shared hosts. Git uses a newly initialized disposable repository with a known baseline commit; branch creation pins exact base SHA. Support stores synthetic tickets and dispatch count in a local SQLite DB. Research demo reads bundled synthetic notes; document.read returns actual owner-selected document bytes from the reference MCP read-only integration after independent digest validation. Independent observers check explicit requested effect fields, not raw action success. Git lookup now distinguishes a missing ref (Git documented exit 2) from repo/command failures, which block admission instead of masquerading as absence. Existing target refused. Every external approval binds scope, provider, manifest/recipe digest, full exact args, grant, revision, goal version, prior observation hash and expiry. Control serializes durable admission once; reviewed RecipeRuntime owns the separate receipt. If interrupted between databases or after dispatch, an already admitted key is not dispatched again. Overlapping owner dispatches with the same request ID reconcile preflight failures against durable admission, returning the stored or conservative unknown receipt rather than reporting that the action was never dispatched. A different request ID does not inherit that receipt, and an existing target remains grounds for rejection. An unresolved result is `outcome_unknown`, never fabricated success. A desired-state observation is not causal provenance or a general exactly-once guarantee. Distinct separately owner-approved action IDs remain distinct actions. No distributed transaction claim. Revocation before admission prevents provider access; once admission linearizes, an in-flight external action cannot be undone by revocation.

## Source and safety limits

- `control.ts, settings.ts, mastra.ts`: reused persistent pilot control, native stored revisions and paused schedules, typed config dependency observations, wake deduplication and exact grant checks. Integrated capability approvals share the same authoritative approval table; no duplicate scheduler. Capability bindings conservatively invalidate on any activated configuration revision; unaffected structured observations may remain.
- `registry.ts, fixture.ts, provider.ts`: allowlisted manifests and isolated synthetic providers. Ordinary fixture and DB paths checked, symbolic/hardlinked data files refused; this is not a general security sandbox against an owner manipulating local files or Git internals.
- `host.ts, recipe/`: same mandatory typed gate for direct owner commands, agent MCP, and native scripted model wrappers. Reviewed recipes only, stable key, no blind retry on an uncertain write.
- `scripted.ts, cli.ts, mcp.ts`: scope-limited agent and owner interfaces.
- `tests/`, `evidence/`: reproducible tests and raw local evidence. Fault hooks are trusted test-only programmatic injection, not MCP or CLI controls.

**Not production:** no remote tenancy or authentication, no credential store, untrusted executable sandbox, real hosted tool/account integration, autonomous LLM provider, production deployment, generalized semantic verifier, remote scheduling or cost savings claim. No paid services used. Tests demonstrate only the fixture contracts and defined fault classes; unknown events must abstain. See PROVENANCE.md and BUILD-STATUS.md for verification and install limits. Original historical research artifacts remain separately retained. This repository contains the open-source source, sanitized verification records and transparent logical replay history; no hosted service or package release is configured.

## Verification and CI

The original local v0.1 final run passed **21/21** tests, including actual disposable MCP providers, authority checks, native Mastra storage and 360 seeded persistence/order cases plus 2,000 structured dependency-oracle comparisons. An earlier shared-host MCP startup timeout was preserved; a finite 60-second timeout and serial test runner resolved it. Built CLI and deterministic Mastra tool loop were exercised.

A separate independent integration verifier sent a real agent MCP request, approved it through the owner CLI, killed the actual worker **after the ticket committed but before independent observer/receipt**, then invoked the same persisted action ID again. Independent read-only fixture SQL proved exactly **one ticket and one dispatch** before/after replay. Receipt remained **outcome_unknown** because no original grant/action-bound observation survived. This is a synthetic fixture proof, not evidence of general exactly-once behavior or production safety.

The repository's routine test suite includes this real MCP request + SIGKILL regression, overlapping same-ID owner dispatches against separate actual MCP processes (including interruption after a ticket effect), corrupt-Git observer tests, the real README document read through actual reference Filesystem MCP and agent-facing stdio, owner purge/restart/same-byte replacement/racing authority regressions, explicit-directory rejection, exact owner request review after agent restart (including expired, invalidated and consumed requests), and no-effect contract preflight; inspect exact current CI results. Review the original [build status](BUILD-STATUS.md), [independent verification](evidence/independent/VERIFICATION.md) and explicit raw outcome evidence. The repository workflow uses immutable checkout/setup-node commit SHAs, read-only contents permission, no persisted credentials, Node 24.24.0, clean installation, typecheck, build, local deterministic tests, demo and compiled CLI smoke. No provider credentials, paid calls or external deployment tasks. Check the latest PR/main Actions results for current verification; a previous result does not certify a new head.

## Development and repository policy

- See [AGENTS.md](AGENTS.md) for agent workflow, [CONTRIBUTING.md](CONTRIBUTING.md) for review/testing, [SECURITY.md](SECURITY.md) for threat model and reporting, [PROVENANCE.md](PROVENANCE.md) for existing pilot source integration, and [HISTORY.md](docs/HISTORY.md) for exact logical import mapping and sanitized evidence disclosure.
- Preserve small logical commits. Review the exact final PR head (Codex when connected), address every actionable finding and re-run CI before normal merge. Report unknown/blocked verification explicitly.
- Original repository code is [MIT licensed](LICENSE), copyright Mohamed Askar A. Third-party dependencies remain subject to their respective licenses; they are referenced by the npm lockfile, not relicensed or bundled here. Package publishing, hosted service and live account actions are not configured.
