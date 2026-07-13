# Dispatch Backend Module Architecture

Last updated: `2026-04-13`

This document describes the Python backend modularization inside
`dispatch_exitnode/apps/dispatch_backend_fastapi`.

The goal is to keep deployment boundaries stable while reorganizing code around domain modules.

## Design Rule

- one repository package
- multiple domain modules
- multiple service entrypoints

That means:

- `dispatch_control` remains a standalone web service at runtime
- `traffic_server` remains a standalone web service at runtime
- future `dashboard_api` can be added as another app entrypoint
- backend code is shared through domain services instead of being duplicated per service
- module communication rules are defined separately in
  [module-communication.md](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/apps/dispatch_backend_fastapi/docs/module-communication.md)

## Current Package Layout

```text
dispatch_backend_fastapi/
  src/dispatch_backend_fastapi/
    apps/
      dispatch_control_api.py
      traffic_server_api.py
    admin/
      service.py
    catalog/
      service.py
    commerce/
      service.py
    exit_registry/
      service.py
    identity/
      repository.py
      service.py
    payments/
      service.py
    subscriptions/
      service.py
    traffic_policy/
      repository.py
      service.py
      schema.py
      models.py
    dispatch_control/
      routes/
      schema.py
      store.py
      traffic_bridge.py
      models.py
    traffic_server/
      routes/
    common/
      config.py
      internal_auth.py
      models.py
      roles.py
```

## Domain Meaning

### `identity`

- wallet nonce
- SIWE verification
- wallet session validation

### `catalog`

- plans
- persisted product catalog
- future pricing catalog

### `commerce`

- order preparation
- payment submission
- settlement orchestration
- traffic registration bridge handoff

### `payments`

- payment quote generation
- Base / IVPN verification flow
- settlement quote and receipt verification boundary

### `subscriptions`

- orders
- subscriptions
- token rotation
- subscription feed
- token verification

### `exit_registry`

- exit node registration
- heartbeat
- disable / status

### `admin`

- dashboard, audit, and operator workflows
- now backs `/api/admin/*` in `dispatch_control`
- feeds the separate `apps/admin_frontend`

### `traffic_policy`

- usage ingest
- subscription registration
- policy snapshot
- token auth state
- token binding lookup
- kick queue

## App Composition

### `apps/dispatch_control_api.py`

Composes:

- `identity`
- `catalog`
- `commerce`
- `payments`
- `subscriptions`
- `exit_registry`
- shared config / auth helpers

### `apps/traffic_server_api.py`

Composes:

- `traffic_policy`
- shared config / auth helpers

### Future `apps/dashboard_api.py`

Expected to compose:

- `admin`
- read-only parts of `catalog`
- read-only parts of `subscriptions`
- read-only parts of `exit_registry`
- read-only parts of future `traffic_policy`

## Why This Is Better

- user roles and business workflows can be modeled once
- dashboard can reuse the same service layer
- service routes become thin transport adapters
- HTTP contracts stay at real service boundaries instead of leaking into every internal call

## Boundary Rule

Use Python service boundaries inside the package.

Use HTTP/JSON contracts only across service processes:

- `web_frontend <-> dispatch_control`
- `dispatch_control <-> traffic_server`
- `dispatch-exit-auth-lmq <-> dispatch_control`
- external `lokinet-webserver <-> dispatch_control`
- external `lokinet-webserver <-> traffic_server`

## Current Limitation

The storage implementation for `dispatch_control` is still mostly concentrated in
`dispatch_control/store.py`, but the service layer now already splits orchestration across:

- `identity`
- `catalog`
- `commerce`
- `payments`
- `subscriptions`
- `exit_registry`
- `admin`

`traffic_server` now has a separate `traffic_policy.repository`.

This is acceptable for the current migration stage, but the next refactor should split that file into
repository-level modules aligned with:

- `identity`
- `catalog`
- `commerce`
- `payments`
- `subscriptions`
- `exit_registry`
- `admin`
