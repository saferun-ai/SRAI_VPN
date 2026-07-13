# web_frontend

User-facing React + Vite portal for the dispatch_exitnode purchase and subscription flow.

## Current MVP

- Connects to an EIP-1193 wallet provider such as MetaMask
- Shows an installation prompt when no wallet provider is available
- Requests a SIWE login challenge from `dispatch_control`
- Signs the returned SIWE message and establishes a session
- Restores wallet session from local storage until expiry
- Detects wallet account / chain changes and invalidates mismatched sessions
- Switches the wallet to Base from the UI
- Hides plans and personal dashboard data until the wallet session is established
- Lists Base / `IVPN` plans only after login
- Creates an order, receives a payment quote, and submits real IVPN `approve + consume` settlement transactions through the wallet
- Waits for transaction receipt and retries backend confirmation until enough confirmations exist
- Displays generated `subscription_url` values and remaining quota
- Shows whether quota is live from `traffic_server` or local fallback cache
- Supports subscription token rotation from the user portal
- Supports direct `subscription_url` copy/open actions for lokinet-webserver binding
- Includes a step-by-step import panel explaining how the feed reaches lokinet-webserver
- Refreshes subscription quota periodically while the wallet session is active

## Environment

- `VITE_DISPATCH_CONTROL_URL`
  - Defaults to `http://127.0.0.1:4000`
  - Legacy `VITE_DISPATCH_API_URL` is still accepted as a fallback.
- `VITE_ADMIN_FRONTEND_URL`
  - Optional link target for admin wallets that need to jump into the separate admin console.

## Next Steps

- Add richer transaction progress / explorer links in the UI
- Add a more detailed quota history / usage timeline view

## Run

```bash
cd dispatch_exitnode/apps/web_frontend
npm install
npm run dev
```
