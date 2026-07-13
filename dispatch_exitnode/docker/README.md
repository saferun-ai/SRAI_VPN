# Dispatch ExitNode Docker Release Deployment

This directory deploys the two FastAPI services and the two release web frontends.

- `dispatch-control`: API on container port `4000`
- `traffic-server`: internal traffic API on container port `4201`
- `user-frontend`: user frontend on `4173`
- `admin-frontend`: admin frontend on `4273`

The Dockerfiles are runtime-only. They do not run Vite or compile frontend assets in Docker.
Frontend API URLs are generated at container startup into `/runtime-config.js`, so the same frontend build can be reused across environments.

## Build Release Artifacts First

Build the frontends on the host:

```bash
cd dispatch_exitnode/apps/web_frontend
npm run build

cd ../admin_frontend
npm run build
```

Expected output:

- `dispatch_exitnode/build/web_frontend`
- `dispatch_exitnode/build/admin_frontend`

## Configure

```bash
cd dispatch_exitnode/docker
cp release.env.example release.env
```

Edit `release.env`:

- `PUBLIC_BASE_URL`: public dispatch-control API URL used for SIWE auth.
- `DISPATCH_CORS_ALLOWED_ORIGINS`: frontend origins allowed by the API.
- `DISPATCH_CONTROL_URL`: browser-facing API URL written into `/runtime-config.js`.
- `USER_FRONTEND_URL` and `ADMIN_FRONTEND_URL`: browser-facing frontend URLs written into `/runtime-config.js`.
- `DISPATCH_INTERNAL_SHARED_SECRET`: same secret for both backend services.
- `DISPATCH_ADMIN_WALLETS`: comma-separated admin wallet whitelist.
- `*_HOST_PORT`: host port mappings.

Persistent runtime files are mounted under:

- `dispatch_exitnode/docker/data` -> `/var/lib/dispatch_exitnode`
- `dispatch_exitnode/docker/logs` -> `/var/log/dispatch_exitnode`

## Run

```bash
docker compose --env-file release.env up -d --build
```

## Build Portable Image Archive

After Docker is installed on the packaging machine:

```bash
cd dispatch_exitnode/docker
./build-release-images.sh
```

This writes:

```text
dispatch_exitnode/docker/release-artifacts/saferun-dispatch-exitnode-images.tar.gz
```

On the deployment machine:

```bash
gunzip saferun-dispatch-exitnode-images.tar.gz
docker load -i saferun-dispatch-exitnode-images.tar
docker compose --env-file release.env up -d
```

Health checks:

```bash
curl http://127.0.0.1:4000/api/health
curl http://127.0.0.1:4201/api/health
```

Open:

- User frontend: `http://127.0.0.1:4173`
- Admin frontend: `http://127.0.0.1:4273`

## Stop

```bash
docker compose --env-file release.env down
```
