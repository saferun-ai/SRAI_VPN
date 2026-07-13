import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const dispatchRoot = process.env.DISPATCH_EXITNODE_ROOT ?? path.resolve(scriptDir, '..');
const lokinetRoot = process.env.LOKINET_ROOT ?? path.resolve(dispatchRoot, '../lokinet');
const lokinetBuildDir = process.env.LOKINET_BUILD_DIR ?? path.join(lokinetRoot, 'build');

const dispatchControlEntry = path.join(
  dispatchRoot,
  'scripts/run-dispatch-control-fastapi.sh',
);
const trafficServerEntry = path.join(
  dispatchRoot,
  'scripts/run-traffic-server-fastapi.sh',
);
const authLmqBin =
  process.env.DISPATCH_AUTH_LMQ_BIN ?? path.join(lokinetBuildDir, 'daemon/dispatch-exit-auth-lmq');
const lokinetVpnBin =
  process.env.LOKINET_VPN_BIN ?? path.join(lokinetBuildDir, 'daemon/lokinet-vpn');
const settlementDocEnv = {
  PAYMENT_NETWORK: process.env.PAYMENT_NETWORK ?? 'base-test',
  PAYMENT_MODE: process.env.PAYMENT_MODE ?? 'base_ivpn_settlement_consume',
  PAYMENT_ACCEPT_UNVERIFIED: process.env.PAYMENT_ACCEPT_UNVERIFIED ?? 'true',
  BASE_RPC_URL: process.env.BASE_RPC_URL ?? 'https://sepolia.base.org',
  BASE_CHAIN_ID: process.env.BASE_CHAIN_ID ?? '84532',
  SIWE_CHAIN_ID: process.env.SIWE_CHAIN_ID ?? '84532',
  IVPN_TOKEN_DECIMALS: process.env.IVPN_TOKEN_DECIMALS ?? '6',
  IVPN_TOKEN_ADDRESS:
    process.env.IVPN_TOKEN_ADDRESS ?? '0x2e50fC68a0666b5d044d158461fB5f4A531Da18E',
  IVPN_SETTLEMENT_ADDRESS:
    process.env.IVPN_SETTLEMENT_ADDRESS ?? '0x226f856D1dfaa1B095f9F724c3594E21Bb093CAf',
  IVPN_DOC_CHAIN_ID: process.env.IVPN_DOC_CHAIN_ID ?? '84532',
  IVPN_DOC_TOKEN_ADDRESS:
    process.env.IVPN_DOC_TOKEN_ADDRESS ?? '0x2e50fC68a0666b5d044d158461fB5f4A531Da18E',
  IVPN_DOC_SETTLEMENT_ADDRESS:
    process.env.IVPN_DOC_SETTLEMENT_ADDRESS ?? '0x226f856D1dfaa1B095f9F724c3594E21Bb093CAf',
  IVPN_DOC_DECIMALS: process.env.IVPN_DOC_DECIMALS ?? '6',
};

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function requireFile(filePath) {
  assert(fs.existsSync(filePath), `missing required file: ${filePath}`);
}

function startProcess(command, args, options = {}) {
  const child = spawn(command, args, {
    cwd: options.cwd ?? dispatchRoot,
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

async function stopProcess(proc) {
  if (!proc || proc.child.exitCode != null) {
    return proc?.getOutput() ?? { stdout: '', stderr: '' };
  }

  proc.child.kill('SIGINT');
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (proc.child.exitCode == null) {
        proc.child.kill('SIGKILL');
      }
    }, 3000);
    proc.child.once('close', () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
  return proc.getOutput();
}

async function waitForOutput(proc, pattern, timeoutMs = 10000) {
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

async function waitForHttp(url, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) {
        return;
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`timed out waiting for ${url}`);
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

async function runNodeScript(scriptPath, env) {
  const proc = startProcess('node', [scriptPath], {
    env,
  });
  const output = await new Promise((resolve, reject) => {
    proc.child.once('error', reject);
    proc.child.once('close', (code) => {
      const result = {
        code: code ?? 1,
        ...proc.getOutput(),
      };
      if (code === 0) {
        resolve(result);
      } else {
        reject(
          new Error(
            `${path.basename(scriptPath)} exited with code ${code}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
          ),
        );
      }
    });
  });
  return output;
}

async function startAuthStack(secret, extraEnv = {}) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dispatch-integration-'));
  const dispatchPort = await getFreePort();
  const trafficPort = await getFreePort();
  const authPort = await getFreePort();
  const controlBase = `http://127.0.0.1:${dispatchPort}`;
  const trafficBase = `http://127.0.0.1:${trafficPort}`;
  const authLmqUrl = `tcp://127.0.0.1:${authPort}`;

  const env = {
    DISPATCH_INTERNAL_SHARED_SECRET: secret ?? '',
    ...settlementDocEnv,
  };

  const trafficServer = startProcess('bash', [trafficServerEntry], {
    env: {
      ...env,
      ...extraEnv,
      PORT: String(trafficPort),
      TRAFFIC_PORT: String(trafficPort),
      TRAFFIC_DB_PATH: path.join(tempDir, 'traffic_server.db'),
    },
  });
  await waitForHttp(`${trafficBase}/api/health`);

  const dispatchControl = startProcess('bash', [dispatchControlEntry], {
    env: {
      ...env,
      ...extraEnv,
      PORT: String(dispatchPort),
      DISPATCH_CONTROL_PORT: String(dispatchPort),
      PUBLIC_BASE_URL: controlBase,
      TRAFFIC_SERVER_URL: trafficBase,
      DISPATCH_CONTROL_DB_PATH: path.join(tempDir, 'dispatch_control.db'),
      DISPATCH_DB_PATH: path.join(tempDir, 'dispatch_control.db'),
    },
  });
  await waitForHttp(`${controlBase}/api/health`);

  const authLmq = startProcess(authLmqBin, [
    '--listen',
    authLmqUrl,
    '--method',
    'llarp.auth',
    '--dispatch-control',
    controlBase,
  ], {
    env,
  });
  await waitForOutput(authLmq, 'listening on');

  return {
    tempDir,
    controlBase,
    trafficBase,
    authLmqUrl,
    processes: [authLmq, dispatchControl, trafficServer],
  };
}

async function stopAuthStack(stack) {
  const outputs = [];
  for (const proc of stack.processes) {
    outputs.push(await stopProcess(proc));
  }
  return outputs;
}

function parseJsonOutput(output, label) {
  try {
    return JSON.parse(output.stdout);
  } catch (error) {
    throw new Error(`${label} did not emit valid JSON\nstdout:\n${output.stdout}\nstderr:\n${output.stderr}`);
  }
}

async function runAuthScenario(name, secret) {
  const stack = await startAuthStack(secret);
  try {
    const sharedEnv = {
      DISPATCH_CONTROL_URL: stack.controlBase,
      DISPATCH_API_URL: stack.controlBase,
      VPN_CONSUME_API_BASE_URL: stack.controlBase,
      TRAFFIC_SERVER_URL: stack.trafficBase,
      AUTH_LMQ_URL: stack.authLmqUrl,
      AUTH_LMQ_METHOD: 'llarp.auth',
      ...settlementDocEnv,
    };
    if (fs.existsSync(lokinetVpnBin)) {
      sharedEnv.LOKINET_VPN_BIN = lokinetVpnBin;
    }
    sharedEnv.DISPATCH_INTERNAL_SHARED_SECRET = secret ?? '';

    const authFlow = parseJsonOutput(
      await runNodeScript(
        path.join(dispatchRoot, 'scripts/smoke-auth-flow.mjs'),
        sharedEnv,
      ),
      `${name}: smoke-auth-flow`,
    );
    const webserverSubscription = parseJsonOutput(
      await runNodeScript(
        path.join(dispatchRoot, 'scripts/smoke-webserver-subscription.mjs'),
        sharedEnv,
      ),
      `${name}: smoke-webserver-subscription`,
    );

    return {
      name,
      secret_enabled: Boolean(secret),
      auth_flow: authFlow,
      webserver_subscription: webserverSubscription,
    };
  } finally {
    await stopAuthStack(stack);
  }
}

async function runManagedExitScenario(name, secret) {
  const stack = await startAuthStack(secret);
  try {
    const env = {
      DISPATCH_CONTROL_URL: stack.controlBase,
      DISPATCH_API_URL: stack.controlBase,
      VPN_CONSUME_API_BASE_URL: stack.controlBase,
      TRAFFIC_SERVER_URL: stack.trafficBase,
      ...settlementDocEnv,
    };
    env.DISPATCH_INTERNAL_SHARED_SECRET = secret ?? '';
    const output = await runNodeScript(
      path.join(dispatchRoot, 'scripts/smoke-webserver-managed-exit.mjs'),
      env,
    );
    return {
      name,
      secret_enabled: Boolean(secret),
      result: parseJsonOutput(output, `${name}: smoke-webserver-managed-exit`),
    };
  } finally {
    await stopAuthStack(stack);
  }
}

async function runApiHardeningScenario(name, secret) {
  const stack = await startAuthStack(secret, {
    DISPATCH_WALLET_NONCE_TTL_MS: '250',
    DISPATCH_WALLET_SESSION_TTL_MS: '1200',
    DISPATCH_AUTH_STATE_CLEANUP_INTERVAL_MS: '50',
    DISPATCH_RATE_LIMIT_NONCE_WINDOW_MS: '60000',
    DISPATCH_RATE_LIMIT_NONCE_MAX_PER_IP: '100',
    DISPATCH_RATE_LIMIT_NONCE_MAX_PER_WALLET: '2',
    DISPATCH_RATE_LIMIT_VERIFY_WINDOW_MS: '60000',
    DISPATCH_RATE_LIMIT_VERIFY_MAX_PER_IP: '100',
    DISPATCH_RATE_LIMIT_VERIFY_MAX_PER_WALLET: '2',
    DISPATCH_RATE_LIMIT_PAYMENT_SUBMIT_WINDOW_MS: '60000',
    DISPATCH_RATE_LIMIT_PAYMENT_SUBMIT_MAX_PER_IP: '100',
    DISPATCH_RATE_LIMIT_PAYMENT_SUBMIT_MAX_PER_SESSION: '10',
    DISPATCH_RATE_LIMIT_PAYMENT_SUBMIT_MAX_PER_ORDER: '1',
  });

  try {
    const env = {
      DISPATCH_CONTROL_URL: stack.controlBase,
      DISPATCH_API_URL: stack.controlBase,
      VPN_CONSUME_API_BASE_URL: stack.controlBase,
      TRAFFIC_SERVER_URL: stack.trafficBase,
      SMOKE_NONCE_CLEANUP_WAIT_MS: '700',
      SMOKE_SESSION_CLEANUP_WAIT_MS: '1800',
      ...settlementDocEnv,
    };
    env.DISPATCH_INTERNAL_SHARED_SECRET = secret ?? '';

    return {
      name,
      secret_enabled: Boolean(secret),
      result: parseJsonOutput(
        await runNodeScript(
          path.join(dispatchRoot, 'scripts/smoke-api-hardening.mjs'),
          env,
        ),
        `${name}: smoke-api-hardening`,
      ),
    };
  } finally {
    await stopAuthStack(stack);
  }
}

requireFile(dispatchControlEntry);
requireFile(trafficServerEntry);
requireFile(authLmqBin);

const secret = `dispatch-suite-${Date.now()}`;
const scenarios = [];

scenarios.push(await runAuthScenario('control-plane-no-secret', ''));
scenarios.push(await runAuthScenario('control-plane-with-secret', secret));
scenarios.push(await runManagedExitScenario('managed-exit-with-secret', secret));
scenarios.push(await runApiHardeningScenario('dispatch-control-hardening', secret));

console.log(
  JSON.stringify(
    {
      ok: true,
      ran_at: new Date().toISOString(),
      scenarios,
    },
    null,
    2,
  ),
);
