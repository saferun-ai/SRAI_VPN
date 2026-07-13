# Lokinet Webserver Architecture (Linux-only v1)

## Goals
- Provide a standalone `lokinet-webserver` process to control and observe `lokinet`.
- Keep `lokinet` unchanged as the data-plane process; webserver is control-plane.
- Expose browser-friendly HTTP API and WebSocket/SSE-like log streaming abstraction.
- Support both development static files and release embedded frontend assets.

## Non-goals (v1)
- No direct in-process embedding into `lokinet` daemon.
- No full hot-reload of all `lokinet.ini` options (upstream runtime reload is limited).
- No Windows/macOS support in this phase.

## Top-level Components
1. **Web API Layer** (`webserver/src/http_server.*`)
   - Parses HTTP requests.
   - Routes to application services.
   - Serves frontend assets.

2. **Lokinet RPC Adapter** (`webserver/src/lokinet_rpc_client.*`)
   - Talks to `lokinet` RPC (`tcp://127.0.0.1:1190` by default).
   - Wraps methods such as `llarp.status`, `llarp.exit`, `llarp.halt`, `llarp.config`.

3. **Process Manager** (`webserver/src/process_manager.*`)
   - Optional child-process lifecycle management for `lokinet`.
   - Captures stdout/stderr for live log tailing.

4. **INI Config Service** (`webserver/src/ini_config.*`)
   - Reads/writes `lokinet.ini`.
   - Maintains backup and validation hooks.

5. **Frontend** (`webserver/webgui`)
   - React + TypeScript UI.
   - Pages: status, config editor, logs, exit mapping.

## Runtime Modes
- **Dev mode**: serves static files from `webserver/webgui/dist`.
- **Release mode**: serves embedded static assets compiled into `lokinet-webserver`.

## Config Apply Strategy
- **Live via RPC**: status/exit operations and limited runtime overrides.
- **Restart-required**: most INI changes. Webserver provides "save + controlled restart" flow.

## Security Baseline (v1)
- Bind webserver to localhost by default.
- Optional API token via `Authorization: Bearer`.
- Input validation for all write operations.

## API Surface (v1)
- `GET /api/health`
- `GET /api/status`
- `POST /api/lokinet/start`
- `POST /api/lokinet/stop`
- `GET /api/config`
- `PUT /api/config`
- `GET /api/logs`
- `GET /api/exits`
- `POST /api/exits`
- `DELETE /api/exits`

## Build Integration
- Add executable target `lokinet-webserver` under `daemon/CMakeLists.txt`.
- Add optional asset embedding generation step from `webserver/webgui/dist`.

