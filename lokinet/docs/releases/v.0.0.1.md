# v.0.0.1 Release Notes

Date: 2026-04-02

Tag: `v.0.0.1`

Commit: `ffa6bfdc5c3cd81a2d31ae6cdbfe461d5b0fd890`

Compare base: `v0.9.14` (`90f2fde60`) -> `v.0.0.1`

## Release Positioning

`v.0.0.1` is a milestone tag for the embedded webserver/web GUI branch. It is intended to mark
the point where basic functional testing has been completed and the current implementation is
stable enough to serve as a follow-up bugfix and regression baseline.

Compared with `v0.9.14`, this milestone includes 27 commits focused on the web control plane,
embedded frontend delivery, configuration editing, exit system management, and release build
workflow improvements.

## Highlights

- Added an embedded web GUI delivery path for `Release` builds so frontend assets can be packaged
  directly into `lokinet-webserver`.
- Added routed web GUI pages with full INI schema editing, RPC diagnostics, local identity display,
  and status badges.
- Added webserver background process control with `start`, `stop`, and `status`, plus clearer
  startup and configuration flow.
- Added basic authentication support and configurable listen host for the webserver.
- Expanded exit node and exit system management, including outbound interface support and schema
  default normalization.
- Improved release packaging and static dependency handling, including prefetch scripts and a
  Chinese static build guide.

## Recommended Scope For This Tag

This tag is suitable as:

- an internal milestone for "basic test completed"
- a known-good baseline for later regression checks
- a handoff point for packaging and release workflow verification

## Follow-up Focus

Before treating this as a wider public release, it is still recommended to continue with:

- cross-platform validation for packaging and runtime behavior
- broader security review for web authentication and exposed listen addresses
- longer-running stability and restart/recovery testing
- regression checks around config writeback and exit mode transitions
