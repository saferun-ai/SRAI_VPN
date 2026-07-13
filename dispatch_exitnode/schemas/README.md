# Shared Schemas

This directory holds the cross-service contract definitions for the first implementation phase.

Current schemas:

- `subscription-feed.json`
- `subscription-registration.json`
- `usage-report.json`
- `policy-snapshot.json`
- `kick-request.json`
- `auth-decision.json`
- `token-meta.json`

Rules:

- `schema_version` is required on every contract.
- These schemas describe wire contracts between services, not database tables.
- Changes should be additive whenever possible.
- Breaking changes should increment the version and keep the old contract available long enough for migration.
