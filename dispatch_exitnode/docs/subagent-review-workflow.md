# Dispatch ExitNode Subagent Review Workflow

Purpose:

- Define how to use the local Codex subagents to review `dispatch_exitnode`.
- Keep requirement review stable, repeatable, and evidence-driven.

Plugin location:

- `/home/joole/Projects/Saferun/saferun_base_v0.9.14/plugins/dispatch-governance`

Marketplace registration:

- `/home/joole/Projects/Saferun/saferun_base_v0.9.14/.agents/plugins/marketplace.json`

## Review Order

1. `dispatch-requirement-auditor`
2. `dispatch-contract-guard`
3. `dispatch-boundary-guard`
4. `dispatch-readiness-gate`

## Why This Order

- The requirement auditor establishes what the system is supposed to do.
- The contract guard checks whether the shapes and fields still line up.
- The boundary guard checks whether the logic lives in the correct service.
- The readiness gate only decides release status after the first three are clear.

## Standard Inputs

Every review should read these first:

- `/home/joole/Projects/Saferun/saferun_base_v0.9.14/codex.md`
- `/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/README.md`
- `/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/plan.md`
- `/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/docs/implementation-strategy.md`
- `/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/docs/traceability-matrix.md`

## Status Rules

Use only these verdicts:

- `implemented`
- `partial`
- `missing`
- `unverified`
- `blocked-external`

Interpretation:

- `implemented`
  - Code path exists and matching verification evidence exists.
- `partial`
  - Some required behavior exists, but an edge or required boundary is still missing.
- `missing`
  - Required behavior is not implemented in the code path.
- `unverified`
  - Code may exist, but there is no adequate proof.
- `blocked-external`
  - The code path exists, but final execution depends on an external parameter or system not yet provided.

## Example Review Prompts

Requirement audit:

```text
Use dispatch-requirement-auditor to check whether dispatch_exitnode currently satisfies README and plan. Report implemented/partial/missing/unverified with exact file and test evidence.
```

Contract audit:

```text
Use dispatch-contract-guard to verify that SubscriptionFeed, traffic state hydration, local dispatch subscription state, and webgui types are still consistent after recent changes.
```

Boundary audit:

```text
Use dispatch-boundary-guard to verify that wallet login remains on dispatch_control/user website, lokinet-webserver keeps local auth only, and managed-exit control paths are still internal-only.
```

Readiness gate:

```text
Use dispatch-readiness-gate to decide whether the current dispatch_exitnode stack is ready for the next milestone. Separate code blockers from external blockers such as Base/IVPN production parameters.
```

## Expected Output Shape

Every subagent review should include:

1. Verdict
2. Findings
3. Evidence
4. Open risks
5. Next action

## Anti-Patterns

Do not accept these review styles:

- “看起来已经完成了” without code and test evidence
- only reading UI files and ignoring backend/state flow
- only reading docs and ignoring executable behavior
- turning an external parameter blocker into a fake code gap
- declaring a feature done when the implementation violates README boundary rules
