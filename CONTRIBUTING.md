# Contributing (local pilot)

Start from the latest main. Open a narrowly scoped issue/branch, write regression tests against disposable fixtures, keep logically separate commits, push incrementally and request review. Use Node 24.24.0 and the tracked npm lockfile. Run the checks shown in the README, including actual stdio MCP and crash/recovery tests. Do not introduce paid APIs, remote hosts or external effects into CI.

For a capability extension, add only a trusted local adapter, explicit input/output schemas, declared target and scope, owner-approved effect classification, independent readback where possible, and tests for missing/incorrect evidence. New executable code or permissions require owner review. Do not add arbitrary agent-supplied code execution.

A normal merge must preserve individual commits and follow exact-head review plus clean CI. If Codex is not enabled, record the blocker and obtain a separate owner decision rather than claiming review. Original code is MIT licensed; package publication or hosted deployment still requires owner approval.
