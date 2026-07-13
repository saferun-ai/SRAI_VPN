# exit_auth_lmq

LMQ auth bridge for Lokinet managed exits.

This component speaks OxenMQ to `auth=lmq` clients and delegates the actual
decision to:

- `dispatch_control`
  - validates `token_id.token_secret`
  - checks token rotation / revoke / subscription expiry
- `traffic_server`
  - checks live quota / policy status

Current binary:

- [dispatch-exit-auth-lmq](/home/joole/Projects/Saferun/saferun_base_v0.9.14/build/daemon/dispatch-exit-auth-lmq)

Convenience helpers:

- [dev-auth-lmq-up.sh](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/scripts/dev-auth-lmq-up.sh)
- [dev-auth-lmq-down.sh](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/scripts/dev-auth-lmq-down.sh)
- [smoke-auth-flow.mjs](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/scripts/smoke-auth-flow.mjs)
- [run-auth-lmq.sh](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/scripts/run-auth-lmq.sh)
- [dev-auth-lmq.env.example](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/examples/dev-auth-lmq.env.example)
- [lokinet-auth-lmq.example.ini](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/examples/lokinet-auth-lmq.example.ini)
- [auth-lmq-rollout.md](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/docs/auth-lmq-rollout.md)

## Build

```bash
cmake -S . -B build
cmake --build build --target dispatch-exit-auth-lmq -j4
```

## Run

```bash
DISPATCH_INTERNAL_SHARED_SECRET=replace-with-long-random-secret \
./build/daemon/dispatch-exit-auth-lmq \
  --listen tcp://127.0.0.1:5555 \
  --method llarp.auth \
  --dispatch-api http://127.0.0.1:4000
```

Or bring up the whole local auth stack:

```bash
DISPATCH_INTERNAL_SHARED_SECRET=replace-with-long-random-secret \
./dispatch_exitnode/scripts/dev-auth-lmq-up.sh
DISPATCH_INTERNAL_SHARED_SECRET=replace-with-long-random-secret \
AUTH_LMQ_URL=tcp://127.0.0.1:5555 \
LOKINET_VPN_BIN=./build/daemon/lokinet-vpn \
node ./dispatch_exitnode/scripts/smoke-auth-flow.mjs
./dispatch_exitnode/scripts/dev-auth-lmq-down.sh
```

Or run the current repeatable integration coverage:

```bash
node ./dispatch_exitnode/scripts/integration-suite.mjs
```

Important flags:

- `--listen`
  - OxenMQ bind address used by Lokinet `auth-lmq`
- `--method`
  - OxenMQ method name, default `llarp.auth`
- `--dispatch-api`
  - base URL for the internal `dispatch_control` auth endpoint
- `--timeout`
  - HTTP timeout in milliseconds
- `--verbose`
  - prints per-request decisions

Important environment variables:

- `DISPATCH_INTERNAL_SHARED_SECRET`
  - optional shared secret for HTTP calls into `dispatch_control /internal/auth/verify-token`
- `DISPATCH_INTERNAL_AUTH_MAX_SKEW_MS`
  - optional max timestamp skew for signed internal requests

## Lokinet Config

Example exit/client-side endpoint config:

```ini
[network]
auth=lmq
auth-lmq=tcp://127.0.0.1:5555
auth-lmq-method=llarp.auth
```

If the bridge runs on the same machine, `ipc:///...` is also valid:

```ini
[network]
auth=lmq
auth-lmq=ipc:///var/lib/lokinet/dispatch-auth.sock
auth-lmq-method=llarp.auth
```

## Request Contract

Lokinet sends two request parts:

1. auth metainfo bencode
2. token payload

Current token payload format:

```text
token_id.token_secret
```

## Decision Mapping

Current replies:

- `OKAY`
  - token is valid and currently usable
- `REJECT`
  - invalid token, rotated token, revoked token, expired subscription, or backend failure
- `PAYME`
  - quota exceeded

The bridge currently fails closed if `dispatch_control` returns an error or cannot be reached.

## Black-box Probe

You can now probe the OxenMQ bridge directly through `lokinet-vpn`:

```bash
./build/daemon/lokinet-vpn \
  --auth-lmq \
  --rpc tcp://127.0.0.1:5555 \
  --token 'tok_xxx.secret_xxx' \
  --json
```

This is useful when you want to validate the exact `auth=lmq` reply path instead of only calling
`dispatch_control /internal/auth/verify-token`.

## systemd Examples

Managed deployment examples now live in:

- [deploy/systemd/README.md](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/deploy/systemd/README.md)
- [dispatch-exitnode-auth-lmq.service](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/deploy/systemd/dispatch-exitnode-auth-lmq.service)
- [exitnode.env.example](/home/joole/Projects/Saferun/saferun_base_v0.9.14/dispatch_exitnode/examples/exitnode.env.example)
