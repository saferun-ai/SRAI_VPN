import { spawn } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const dispatchRoot = process.env.DISPATCH_EXITNODE_ROOT ?? path.resolve(scriptDir, '..');
const lokinetRoot = process.env.LOKINET_ROOT ?? path.resolve(dispatchRoot, '../lokinet');
const lokinetBuildDir = process.env.LOKINET_BUILD_DIR ?? path.join(lokinetRoot, 'build');
const dispatchControlUrl =
  process.env.DISPATCH_CONTROL_URL ?? process.env.DISPATCH_API_URL ?? 'http://127.0.0.1:4000';
const trafficServerUrl = process.env.TRAFFIC_SERVER_URL ?? 'http://127.0.0.1:4201';
const sharedSecret = process.env.DISPATCH_INTERNAL_SHARED_SECRET ?? '';
const webserverUser = process.env.WEBSERVER_USER ?? 'admin';
const webserverPassword = process.env.WEBSERVER_PASSWORD ?? 'change-me';
const lokinetWebserverBin =
  process.env.LOKINET_WEBSERVER_BIN ?? path.join(lokinetBuildDir, 'daemon/lokinet-webserver');
const lokinetRpcMockBin =
  process.env.LOKINET_RPC_MOCK_BIN ?? path.join(lokinetBuildDir, 'daemon/lokinet-rpc-mock');
const lokinetBin = process.env.LOKINET_BIN ?? path.join(lokinetBuildDir, 'daemon/lokinet');

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function authHeaders() {
  return {
    authorization: `Basic ${Buffer.from(`${webserverUser}:${webserverPassword}`).toString('base64')}`,
  };
}

function makeInternalAuthHeaders(method, pathName, body = '') {
  if (!sharedSecret) {
    return {};
  }
  const timestamp = String(Date.now());
  const bodySha256 = createHash('sha256').update(body).digest('hex');
  const signature = createHmac('sha256', sharedSecret)
    .update([method.toUpperCase(), pathName, timestamp, bodySha256].join('\n'))
    .digest('hex');
  return {
    'x-dispatch-timestamp': timestamp,
    'x-dispatch-content-sha256': bodySha256,
    'x-dispatch-signature': signature,
  };
}

async function getFreePort() {
  return await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        reject(new Error('failed to allocate port'));
        return;
      }
      const port = address.port;
      server.close(() => resolve(port));
    });
    server.on('error', reject);
  });
}

async function request(base, pathName, init = {}) {
  const url = new URL(pathName, base);
  const body = typeof init.body === 'string' ? init.body : '';
  const headers = {
    Accept: 'application/json',
    ...(body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body).toString() } : {}),
    ...(init.headers ?? {}),
  };

  const transport = url.protocol === 'https:' ? https : http;
  return await new Promise((resolve, reject) => {
    const req = transport.request(
      url,
      {
        method: init.method ?? 'GET',
        headers,
      },
      (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          let data = {};
          if (raw) {
            try {
              data = JSON.parse(raw);
            } catch (error) {
              reject(error);
              return;
            }
          }

          if ((res.statusCode ?? 500) < 200 || (res.statusCode ?? 500) >= 300) {
            reject(new Error(`${pathName} -> ${res.statusCode}: ${JSON.stringify(data)}`));
            return;
          }

          resolve(data);
        });
      },
    );

    req.on('error', reject);
    if (body) {
      req.write(body);
    }
    req.end();
  });
}

async function signedJsonRequest(base, pathName, init = {}) {
  const method = init.method ?? 'GET';
  const body = typeof init.body === 'string' ? init.body : '';
  return request(base, pathName, {
    ...init,
    headers: {
      ...makeInternalAuthHeaders(method, pathName, body),
      ...(init.headers ?? {}),
    },
  });
}

function startProcess(command, args, options = {}) {
  const child = spawn(command, args, {
    cwd: dispatchRoot,
    env: {
      ...process.env,
      ...(options.env ?? {}),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => {
    stdout += String(chunk);
  });
  child.stderr.on('data', (chunk) => {
    stderr += String(chunk);
  });

  return {
    child,
    getOutput() {
      return { stdout, stderr };
    },
  };
}

async function waitForHttp(url, headers = {}, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { headers });
      if (response.ok) {
        return;
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`timed out waiting for ${url}`);
}

async function waitForOutput(proc, pattern, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { stdout, stderr } = proc.getOutput();
    if (stdout.includes(pattern) || stderr.includes(pattern)) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const { stdout, stderr } = proc.getOutput();
  throw new Error(`timed out waiting for pattern ${pattern}: ${stdout}\n${stderr}`);
}

async function stopProcess(proc) {
  if (proc.child.exitCode != null) {
    return proc.getOutput();
  }

  proc.child.kill('SIGINT');
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (proc.child.exitCode == null) {
        proc.child.kill('SIGKILL');
      }
    }, 2000);
    proc.child.once('close', () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
  return proc.getOutput();
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webserver-managed-exit-registration-'));
const configPath = path.join(tempDir, 'lokinet.ini');
const managedStatePath = path.join(tempDir, 'dispatch_managed_exit.json');
const rpcPort = await getFreePort();
const webPort = await getFreePort();
const rpcUrl = `tcp://127.0.0.1:${rpcPort}`;
const webBase = `http://127.0.0.1:${webPort}`;
const nodeId = `managed-exit-registration-${Date.now()}`;

const rpcMock = startProcess(lokinetRpcMockBin, ['--listen', rpcUrl, '--verbose']);
const webserver = startProcess(
  lokinetWebserverBin,
  [
    '--host',
    '127.0.0.1',
    '--port',
    String(webPort),
    '--rpc',
    rpcUrl,
    '--config',
    configPath,
    '--user',
    webserverUser,
    '--pwd',
    webserverPassword,
    '--lokinet-bin',
    lokinetBin,
    'run',
  ],
  {
    env: {
      DISPATCH_INTERNAL_SHARED_SECRET: sharedSecret,
      DISPATCH_MANAGED_EXIT_POLL_INTERVAL_MS: '1000',
      LOKINET_WEBSERVER_ALLOW_UNPRIVILEGED: '1',
    },
  },
);

try {
  await waitForOutput(rpcMock, 'listening on');
  await waitForHttp(`${webBase}/api/health`, authHeaders(), 10000);

  const nodeMode = await request(webBase, '/api/node-mode', {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({
      mode: 'ExitNode',
      restart: false,
      apply_system: false,
    }),
  });
  assert(nodeMode.mode === 'ExitNode', `expected ExitNode mode, got ${JSON.stringify(nodeMode)}`);

  const managedConfig = {
    dispatch_control_url: dispatchControlUrl,
    traffic_server_url: trafficServerUrl,
    node_id: nodeId,
    name: 'Managed Exit Registration Smoke',
    region: 'US',
    exit: `${nodeId}.loki`,
    range: '0.0.0.0/0',
    priority: 25,
    node_pool_id: 'pool-global',
  };

  const saved = await request(webBase, '/api/exit/managed', {
    method: 'PUT',
    headers: authHeaders(),
    body: JSON.stringify(managedConfig),
  });
  assert(saved.saved === true, `expected saved=true, got ${JSON.stringify(saved)}`);
  assert(
    saved.managed_exit?.node_pool_id === 'pool-global',
    `expected saved managed exit pool-global node_pool_id, got ${JSON.stringify(saved)}`,
  );

  const registered = await request(webBase, '/api/exit/managed/register', {
    method: 'POST',
    headers: authHeaders(),
    body: '{}',
  });
  assert(registered.registered === true, `expected registered=true, got ${JSON.stringify(registered)}`);
  assert(
    registered.managed_exit?.node_pool_id === 'pool-global',
    `expected registered managed exit pool-global node_pool_id, got ${JSON.stringify(registered)}`,
  );

  const dispatchNode = await signedJsonRequest(dispatchControlUrl, `/internal/exit-nodes/${nodeId}`);
  assert(dispatchNode.exit_node?.node_id === nodeId, `expected dispatch registry node ${nodeId}, got ${JSON.stringify(dispatchNode)}`);
  assert(dispatchNode.exit_node?.status === 'active', `expected active dispatch registry node, got ${JSON.stringify(dispatchNode)}`);
  assert(dispatchNode.exit_node?.node_pool_id === 'pool-global', `expected pool-global node, got ${JSON.stringify(dispatchNode)}`);

  let managedStatus = await request(webBase, '/api/exit/managed', {
    headers: authHeaders(),
  });
  const deadline = Date.now() + 8000;
  while (!managedStatus.runtime?.last_heartbeat_at && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    managedStatus = await request(webBase, '/api/exit/managed', {
      headers: authHeaders(),
    });
  }
  assert(managedStatus.registered === true, `expected managed exit registered state, got ${JSON.stringify(managedStatus)}`);
  assert(managedStatus.runtime?.exit_mode === true, `expected runtime exit_mode, got ${JSON.stringify(managedStatus)}`);
  assert(
    typeof managedStatus.runtime?.last_heartbeat_at === 'string' && managedStatus.runtime.last_heartbeat_at.length > 0,
    `expected heartbeat timestamp, got ${JSON.stringify(managedStatus)}`,
  );
  assert(fs.existsSync(managedStatePath), `expected managed exit state file at ${managedStatePath}`);

  const unregistered = await request(webBase, '/api/exit/managed/unregister', {
    method: 'POST',
    headers: authHeaders(),
    body: '{}',
  });
  assert(unregistered.registered === false, `expected registered=false, got ${JSON.stringify(unregistered)}`);

  const disabledNode = await signedJsonRequest(dispatchControlUrl, `/internal/exit-nodes/${nodeId}`);
  assert(disabledNode.exit_node?.status === 'disabled', `expected disabled dispatch registry node, got ${JSON.stringify(disabledNode)}`);

  console.log(
    JSON.stringify(
      {
        ok: true,
        web_base: webBase,
        config_path: configPath,
        managed_exit_state_path: managedStatePath,
        registered_state: managedStatus,
        dispatch_node: dispatchNode.exit_node,
        disabled_node: disabledNode.exit_node,
      },
      null,
      2,
    ),
  );
} finally {
  const [webserverOutput, rpcMockOutput] = await Promise.all([
    stopProcess(webserver),
    stopProcess(rpcMock),
  ]);
  fs.rmSync(tempDir, { recursive: true, force: true });
  if (process.exitCode && process.exitCode !== 0) {
    console.error(
      JSON.stringify(
        {
          webserver: webserverOutput,
          rpc_mock: rpcMockOutput,
        },
        null,
        2,
      ),
    );
  }
}
