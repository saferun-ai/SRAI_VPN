# Dispatch Governance Plugin

This repo-local plugin packages audit-focused subagents for `dispatch_exitnode`.

The plugin is not for feature implementation. Its job is to keep three things aligned:

- requirement intent
- code and service boundaries
- executable verification

## Included Agents

- `dispatch-requirement-auditor`
  - Audits `README -> plan -> code -> tests` alignment.
- `dispatch-contract-guard`
  - Checks schema, HTTP, persisted state, and UI type drift.
- `dispatch-boundary-guard`
  - Enforces service and trust-boundary rules.
- `dispatch-readiness-gate`
  - Decides whether a milestone is truly ready.

## Recommended Usage Order

1. Run `dispatch-requirement-auditor`
2. Run `dispatch-contract-guard`
3. Run `dispatch-boundary-guard`
4. Run `dispatch-readiness-gate`

## Local Baseline

The agents assume these files are the fixed review baseline:

- `/home/joole/Projects/Saferun/saferun_base_v0.9.14/codex.md`
- `/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/README.md`
- `/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/plan.md`
- `/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/docs/implementation-strategy.md`
- `/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/docs/traceability-matrix.md`

## Review Principle

If a behavior has no code path or no executable proof, the agents must not mark it as complete.
