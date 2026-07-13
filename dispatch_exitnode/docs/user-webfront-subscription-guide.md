# SafeRunNet User Subscription Guide

This guide covers the user web frontend and how to import a subscription into `lokinet-webserver`.

## 1. Open The User Portal

Open the deployed user frontend in a browser. The default Docker port is:

```text
http://<server-host>:4173
```

The portal requires an EIP-1193 wallet such as MetaMask. Anonymous plan browsing is disabled by the current UI.

## 2. Login With Wallet

1. Open `Login`.
2. Click the wallet connection action if the wallet is not connected.
3. If the wallet is not on Base, click the action to switch to Base.
4. Sign the login request in MetaMask.

After login, the navigation shows:

- `Marketplace`
- `Dashboard`
- `Orders`

If the wallet account changes or disconnects, the portal clears the session and asks the user to sign in again.

## 3. Buy A Plan

1. Open `Marketplace`.
2. Review the plan cards:
   - `Traffic`
   - `Duration`
   - `Regions`
   - `Pool`
   - price in `IVPN`
3. Click `Buy This Access`.
4. Confirm the wallet transaction flow in MetaMask.

For the current IVPN settlement flow, the browser sends an ERC-20 `approve` transaction first, waits for that receipt, then sends the settlement `consume` transaction. The backend records the submitted transaction and verifies it on Base.

Order progress appears in `Orders`:

- `Awaiting wallet payment`: no transaction hash has been submitted.
- `Verifying on Base`: transaction hash is submitted and the backend is waiting for confirmations.
- `Access issued`: payment is verified and the subscription is available.
- `Needs attention`: payment verification failed; open order details for the diagnostic.

## 4. Copy The Subscription URL

1. Open `Dashboard`.
2. Find the active subscription under `Generated Subscription URLs`.
3. Click `Copy URL`.

The same card also shows:

- remaining traffic
- used traffic
- expiry date
- token preview
- token id
- full subscription URL in `More details`

`Refresh Link` rotates the active token for that subscription. Use it only when the previous subscription URL should no longer be trusted. After rotation, copy the new URL and update `lokinet-webserver`.

## 5. Import Into lokinet-webserver

Open the `lokinet-webserver` UI for the client machine.

1. Make sure the top mode is `Client`.
2. Open the `Subscription` tab.
3. Paste the copied subscription URL into `Dispatch Subscription`.
4. Click `Save URL`.
5. Click `Sync Now`.

`Save URL` stores the URL locally. `Sync Now` downloads the latest subscription feed and applies available exits into this Lokinet client.

The status chips show:

- `Configured`: whether a subscription URL is saved.
- `Feed`: whether the feed has synced.
- `Apply`: whether exits were applied locally.
- `Candidate exits`: number of exits available from the subscription feed.
- `Remaining quota`: quota reported by the feed.
- `Last sync`: last local sync time.

If Lokinet RPC is not connected when syncing, the feed can still be downloaded, but local route application is marked pending. Start Lokinet or wait for the daemon connection, then sync again.

## 6. Select An Exitnode

After `Sync Now`, use `Candidate Exit Pool`.

Each candidate is grouped by route range, usually:

```text
0.0.0.0/0
```

Options:

- Click `Use On This Device` to pin that exitnode locally.
- Click `Use Auto` to return that range to automatic priority.

Manual picks are local to this device. If a selected candidate disappears after a future sync, `lokinet-webserver` falls back to automatic priority for that range.

The Home page also shows `Exitnode Selector`, which lists available subscription candidates and the current active exitnode.

## 7. Start Lokinet

Return to `Home` in `lokinet-webserver`.

1. Click `Start`.
2. Watch the status chain:
   - `Lokinet`
   - `Build Path`
   - `Connected`
   - `Exitnode`
3. When the subscription exit is active, the client status shows the selected exitnode.

If no exitnode is selected, the client can still connect to Lokinet, but the UI reports that no subscription exitnode is selected.

## 8. Updating Or Removing A Subscription

To update:

1. Copy the latest subscription URL from the user portal.
2. Paste it into `lokinet-webserver` `Subscription`.
3. Click `Save URL`.
4. Click `Sync Now`.

To clear:

1. Empty the subscription URL field.
2. Click `Save URL`.

The UI placeholder explicitly supports saving an empty value to clear managed exits.

## 9. Troubleshooting

If no plans appear in the user portal:

- Confirm the wallet session is active.
- Confirm the API URL used by the frontend points to the deployed dispatch-control service.

If purchase does not complete:

- Open `Orders`.
- Check the order status and `Order details`.
- Confirm MetaMask is on Base.
- Confirm the wallet has enough IVPN and gas.

If `lokinet-webserver` shows no candidate exits:

- Confirm the subscription URL was copied from `Dashboard`.
- Click `Save URL` before `Sync Now`.
- Check `Feed`, `Apply`, and `last_error` messages in the Subscription tab.
- Confirm the subscription is active and not expired.

If quota does not update immediately:

- Click `Refresh` in the user portal Dashboard.
- Click `Reload` in the `lokinet-webserver` Subscription tab.
- Sync again if needed.

