# Dispatch Backend Module Communication Rules

Last updated: `2026-04-13`

This document defines how modules inside `dispatch_backend_fastapi` are allowed to communicate.

## Two Communication Modes

### 1. In-Process Module Communication

Use Python calls through service objects.

Pattern:

```text
route -> service -> repository
```

This is the default for modules inside the same package.

### 2. Cross-Process Service Communication

Use HTTP/JSON contracts with shared schema semantics.

Pattern:

```text
service A -> HTTP client -> service B API
```

Use this only when crossing deployment boundaries:

- `web_frontend <-> dispatch_control`
- `dispatch_control <-> traffic_server`
- `dispatch-exit-auth-lmq <-> dispatch_control`
- external `lokinet-webserver <-> dispatch_control`
- external `lokinet-webserver <-> traffic_server`

## Dependency Direction

Allowed:

- route imports service
- service imports repository
- service imports another service when orchestration is needed
- repository imports shared db/config helpers

Not allowed:

- route importing repository directly
- repository importing route or service
- cyclic service dependencies
- module-internal calls using HTTP only because another module exists

## Current Concrete Example

Already implemented:

- `dispatch_control.routes.public -> identity.service -> identity.repository`

This is the first repository-level split out of the old shared store.

## Adding A New Module

If the new capability is internal to the Python backend, create:

```text
new_module/
  __init__.py
  service.py
  repository.py
  models.py
```

Optional:

- `policies.py` for authorization / state transitions
- `events.py` for domain events

Current examples now include:

- `dispatch_control.routes.public -> commerce.service -> payments.service + dispatch_control.store`
- `dispatch_control.routes.admin -> admin.service -> catalog.service + subscriptions.service + exit_registry.service`
- `traffic_server.routes.internal -> traffic_policy.service -> traffic_policy.repository`

## Decision Rule For New Work

Ask these questions in order:

1. Is this a new business/domain capability?
   - if yes, create a module
2. Does it need independent deployment?
   - if yes, add or extend an app entrypoint and expose HTTP contracts
3. Is another process consuming it?
   - if yes, define or reuse explicit schema
4. Is it only reused inside the Python backend?
   - if yes, keep it as service/repository calls

## Future Dashboard Rule

`dashboard_api` should be another app entrypoint, not a duplicate backend.

It should reuse:

- `identity` for admin session and actor context later
- `catalog` for plan read/write
- `subscriptions` for user/order/subscription views
- `exit_registry` for exit node operations
- future `traffic_policy` for usage / kick / quota views
- `admin` for dashboard-specific orchestration

Current transitional note:

- admin transport is temporarily exposed inside `dispatch_control` through `/api/admin/*`
- this keeps deployment count stable while preserving a clean internal `admin` module boundary

## Current Gap

`identity` and `traffic_policy` now have true repository modules.

Next planned splits:

- `subscriptions.repository`
- `exit_registry.repository`
- `commerce.repository`
