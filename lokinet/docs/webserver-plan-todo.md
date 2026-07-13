# Webserver Plan + Todo (Ordered)

## Implementation order (cause -> effect)
1. **Networking foundation first**
   - Replace bare socket server with libuv event loop HTTP server.
   - Reason: all API behavior depends on stable transport runtime.
2. **Application service layer second**
   - Keep API contracts, move logic into modules: RPC adapter, process manager, config manager, log buffer, router.
   - Reason: transport is now stable; behavior should be reorganized without changing endpoints.
3. **Frontend integration third**
   - Keep existing React+TS pages and API calls; ensure compatibility with new backend modules.
   - Reason: UI depends on backend API shape.
4. **Packaging and release flow last**
   - Keep dev static serving; prepare release embed hooks.
   - Reason: packaging should follow stable runtime + API.

## Todo Checklist
- [x] Write architecture and plan docs.
- [x] Replace backend transport layer with libuv server.
- [x] Split backend into modules by responsibility.
- [x] Keep endpoints behavior-compatible (`/api/health`, `/api/status`, `/api/config`, `/api/logs`, `/api/exits`, `/api/lokinet/*`).
- [x] Build and run `lokinet-webserver` target successfully.
- [x] Smoke test key APIs with curl.
- [x] Update docs with new module map and run instructions.
