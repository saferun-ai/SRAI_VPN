# Lokinet Webserver User Guide

This guide explains how to use `lokinet-webserver` for client subscriptions and self-hosted ExitNode registration.

## 1. Start lokinet-webserver

For manual use, start the webserver with the wrapper script:

```bash
./webserver/scripts/lokinet-webserver-control.sh start
```

The script uses the `start` command, so `lokinet-webserver` runs in the background. It checks current status first. If an existing webserver is already running, it asks whether to keep it, stop it, or restart it.

On Linux, `lokinet-webserver` must run as root because ExitNode setup can manage IPv4 forwarding and iptables NAT. The wrapper calls `sudo` when needed.

Default paths:

```text
config:  /var/lib/lokinet/lokinet.ini
pidfile: /run/lokinet-webserver.pid
url:     http://127.0.0.1:18080
```

Override examples:

```bash
LOKINET_CONFIG=/path/to/lokinet.ini ./webserver/scripts/lokinet-webserver-control.sh start
LOKINET_WEBSERVER_PORT=18081 ./webserver/scripts/lokinet-webserver-control.sh start
```

## 2. Login

Open:

```text
http://127.0.0.1:18080
```

Default local login:

```text
username: admin
password: a1b2c3d4
```

For deployment, set a different password:

```bash
LOKINET_WEBSERVER_PASSWORD='change-this-password' ./webserver/scripts/lokinet-webserver-control.sh start
```

The underlying binary also accepts:

```bash
--user admin --pwd change-me
```

## 3. Client Mode: Import A Subscription

Use Client mode when this machine consumes an ExitNode subscription.

1. In the top mode switch, select `Client`.
2. Open the `Subscription` tab.
3. Paste the subscription URL from the SafeRunNet user portal into `Dispatch Subscription`.
4. Click `Save URL`.
5. Click `Sync Now`.

`Save URL` only stores the subscription URL locally. `Sync Now` downloads the feed and applies available exits to this Lokinet client.

The status chips show:

- `Configured`: whether a URL is saved.
- `Feed`: whether the remote feed synced.
- `Apply`: whether the feed was applied to local Lokinet exit routes.
- `Candidate exits`: available exits from the feed.
- `Remaining quota`: quota reported by the subscription feed.
- `Last sync`: last sync time.

If Lokinet RPC is not connected, sync may download the feed but leave local route application pending. Start Lokinet from `Home`, wait for connection, then click `Sync Now` again.

## 4. Client Mode: Choose An ExitNode

After syncing, use `Candidate Exit Pool`.

Each candidate is grouped by range, usually:

```text
0.0.0.0/0
```

Actions:

- `Use On This Device`: pin this candidate locally.
- `Use Auto`: return that range to automatic priority.

Manual choices are saved on this local device only. If the pinned candidate disappears in a later feed sync, the client falls back to automatic priority for that range.

The `Home` page also has `Exitnode Selector`, which shows the currently selected exitnode and lets the user pick from available subscription candidates.

## 5. Client Mode: Start Lokinet

Open `Home` and click `Start`.

The status chain is:

```text
Lokinet -> Build Path -> Connected -> Exitnode
```

Expected behavior:

- `Lokinet` turns active when the daemon starts.
- `Build Path` shows path building progress.
- `Connected` indicates Lokinet network readiness.
- `Exitnode` indicates that a subscription exit route is active.

If no exitnode is selected, Lokinet can still connect, but traffic will not be using a subscription exitnode.

## 6. ExitNode Mode: Prepare The Node

Use ExitNode mode when this machine provides exit service to subscribed users.

1. Switch the top mode to `Exitnode`.
2. Open the `Registration` tab.
3. If the saved config is still Client mode, open `Config`, select `ExitNode`, and click `Apply mode to config`.
4. Start Lokinet from `Home` and wait until the local identity is available.

ExitNode system requirements are shown under `Exit Node System Setup`:

- `Root`
- `IPv4 forward`
- `NAT`
- detected outbound interface
- source CIDR
- keyfile
- ifaddr
- iptables path

Linux ExitNode mode needs IPv4 forwarding and a MASQUERADE rule on the outbound interface.

If setup is incomplete:

1. Confirm `Root: Yes`.
2. Confirm the outbound interface field is correct.
3. Click `Apply Linux Exit Setup`.

If `Root` is `No`, restart `lokinet-webserver` using the wrapper or another root/systemd method.

## 7. ExitNode Mode: Fill Registration Fields

In `Managed Exit Registration`, fill:

```text
Dispatch Control URL
Traffic Server URL
Node ID
Name
Region
Exit Address
Range
Priority
Node Pool ID
```

Recommended field usage:

- `Dispatch Control URL`: public/internal URL of dispatch_control.
- `Traffic Server URL`: URL of traffic_server.
- `Node ID`: stable node identifier. Usually use the local identity.
- `Name`: display name for admin/user selection.
- `Region`: region code such as `SG`, `JP`, `US`.
- `Exit Address`: Lokinet exit identity/address.
- `Range`: usually `0.0.0.0/0`.
- `Priority`: lower values are preferred by automatic selection.
- `Node Pool ID`: pool this node belongs to; leave empty only if the deployment uses the default/global pool.

Useful buttons:

- `Reload`: reload saved state.
- `Use Local Identity`: fills `Node ID` and `Exit Address` from the local identity.
- `Reset Draft`: discards unsaved edits.
- `Save Config`: saves the local managed-exit config.
- `Register Node`: saves config if needed, then registers with dispatch_control.
- `Unregister Node`: disables this node in dispatch_control and marks it unregistered locally.

## 8. ExitNode Mode: Register The Node

Registration requires:

- saved mode is `ExitNode`
- `Dispatch Control URL` is not empty
- `Traffic Server URL` is not empty
- `Node ID` is not empty
- `Name` is not empty
- `Region` is not empty
- `Exit Address` is not empty
- `Range` is not empty

Steps:

1. Click `Use Local Identity` if identity is available.
2. Fill the remaining fields.
3. Click `Save Config`.
4. Click `Register Node`.

After registration, the status chips should show:

```text
Configured: Yes
Registered: Yes
Exit mode: Enabled
Runtime: Running
```

The runtime then runs inside `lokinet-webserver` and handles:

- usage uploads
- policy pulls
- kick acknowledgements
- subscription binding cache
- heartbeat / runtime state

## 9. Unregister An ExitNode

Open `Registration` in ExitNode mode and click `Unregister Node`.

This calls dispatch_control to disable the node and updates local state to `Registered: No`.

## 10. Troubleshooting

Cannot login:

- Confirm the webserver URL is correct.
- Use default credentials only if not overridden:
  ```text
  admin / a1b2c3d4
  ```
- If a custom password was used, restart with the correct `LOKINET_WEBSERVER_PASSWORD`.

Subscription has no candidates:

- Confirm the URL was copied from the user portal Dashboard.
- Click `Save URL` before `Sync Now`.
- Check `Feed`, `Apply`, and warning boxes.
- Confirm the subscription is active and not expired.

Sync says routes are pending:

- Start Lokinet from `Home`.
- Wait until RPC is connected.
- Click `Sync Now` again.

ExitNode registration fails:

- Confirm the UI is in `ExitNode` mode.
- Confirm saved config has been applied to ExitNode mode.
- Confirm `Root: Yes`.
- Click `Apply Linux Exit Setup`.
- Confirm `DISPATCH_INTERNAL_SHARED_SECRET` matches dispatch_control and traffic_server deployment.
- Check `last registration` and warning messages in `Managed Exit Registration`.

Runtime is idle:

- Confirm `Registered: Yes`.
- Confirm `Exit mode: Enabled`.
- Confirm Lokinet is running and the local identity is available.
- Confirm `Traffic Server URL` is reachable from this host.

