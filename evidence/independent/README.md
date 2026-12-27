# Independent review
The independent verifier is a separate collaborator's untouched source and raw evidence; tests ran from sibling checkout `auvrez-integration-verifier` against `auvrez-local`. For reproducibility copy the test files to a sibling directory with that name; run Node 24 from there after obtaining the pinned dependencies. Legacy receipt crash test additionally uses earlier standalone harness source and official pinned filesystem server dependency, not bundled here. Logs show original ephemeral synthetic action IDs and local fixture paths.

- mcp-crash-results.txt: strict actual MCP request, actual CLI approval, true SIGKILL after ticket committed before observer/receipt. Outcome unknown, one actual ticket and dispatch before/after replay, no false verified success.
- auvrez-boundary-final.txt: corrected boundary regression 2/2 pass; no observer access before pending/revoked approval and path link guard.
- auvrez-final-verification.txt: broad public integration and path guard passed; combined run contained one initially misconfigured preflight test that left a legitimate replan in queue, correctly blocked. The corrected preflight passed independently. Do not describe this combined raw run as all green.
- Initial parser failure exposed Node strip-only parameter-property syntax, fixed in source. Initial setup and legacy timeout results retained.

The final scripted native model adapter and docs were added after the earlier product verifier started; its exercised public owner and MCP gates are unchanged. Native scripted loop separately tested in main suite.
