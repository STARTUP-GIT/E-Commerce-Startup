/**
 * AtlasBasket Remote Development Database Tunnel Manager
 *
 * Automatically manages the secure SSH tunnel from Windows localhost:5433
 * to the isolated development database (atlasbasket_dev) on the AtlasBasket VM.
 *
 * Target container IP for atlasbasket-postgres is resolved dynamically via Docker
 * on the VM; no container IP is hardcoded.
 * Hop 1: Windows (127.0.0.1:5433) -> Physical Host (127.0.0.1:25432)
 * Hop 2: Physical Host -> VM (<dynamic_pg_ip>:5432) via ~/.ssh/atlasbasket_vm
 */

const net = require('net');
const { execSync, execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const CONFIG = {
  localHost: '127.0.0.1',
  localPort: 5433,
  intermediatePort: 25432,
  vmPostgresPort: 5432,
  pgContainerName: process.env.ATLASBASKET_PG_CONTAINER || 'atlasbasket-postgres',
  pgNetworkName: process.env.ATLASBASKET_PG_NETWORK || 'atlasbasket-vm-net',
  physicalHost: process.env.ATLASBASKET_PHYSICAL_HOST || 'sathwik@100.73.96.103',
  vmHost: process.env.ATLASBASKET_VM_HOST || 'sathwik-atlasbasket@192.168.122.90',
  vmKey: process.env.ATLASBASKET_VM_KEY || '/home/sathwik/.ssh/atlasbasket_vm',
  expectedDevDb: 'atlasbasket_dev',
  expectedRedisPort: 6379,
  forbiddenProdDb: 'atlasbasket',
  forbiddenProdUsers: new Set(['atlasbasket_app']),
  forbiddenProdHosts: new Set(['atlasbasket-postgres', 'postgres', 'db']),
  forbiddenProdRedisHosts: new Set(['redis', 'atlasbasket-vm-redis', 'marketplace-redis']),
  probeTimeoutMs: 2000,
  connectWaitTimeoutMs: 25000,
};

const ENV_FILE_PATH = path.resolve(__dirname, '../.env');

/**
 * Parses backend/.env without mutating process.env or logging secret values.
 */
function readEnvFileValues(envPath = ENV_FILE_PATH) {
  const parsed = {};
  if (!fs.existsSync(envPath)) return parsed;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    parsed[key] = val;
  }
  return parsed;
}

/**
 * Validates that local development configuration strictly targets atlasbasket_dev
 * over localhost:5433 and Redis over localhost:6379, rejecting production DBs,
 * roles, and container hostnames. Fails closed.
 */
function assertDevDatabaseConfig(envOverrides = null) {
  const effectiveEnv = envOverrides || { ...readEnvFileValues(), ...process.env };
  const nodeEnv = (effectiveEnv.NODE_ENV || '').toLowerCase();
  if (nodeEnv === 'production') {
    throw new Error('[Safety] Refusing to run dev Prisma/tunnel command: NODE_ENV is set to "production". Expected "development".');
  }

  for (const varName of ['DATABASE_URL', 'DIRECT_URL']) {
    const raw = effectiveEnv[varName];
    if (!raw) {
      throw new Error(`[Safety] Missing ${varName}. Expected postgresql://<dev_user>:<pass>@localhost:${CONFIG.localPort}/${CONFIG.expectedDevDb}?schema=public`);
    }
    let parsed;
    try {
      parsed = new URL(raw);
    } catch {
      throw new Error(`[Safety] Malformed ${varName}; cannot verify target database.`);
    }
    if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) {
      throw new Error(`[Safety] Invalid ${varName} protocol (${parsed.protocol}).`);
    }
    const host = parsed.hostname.toLowerCase();
    const port = parsed.port || '5432';
    const dbName = parsed.pathname.replace(/^\/+/, '');
    const user = decodeURIComponent(parsed.username || '');

    if (
      dbName === CONFIG.forbiddenProdDb ||
      CONFIG.forbiddenProdUsers.has(user) ||
      CONFIG.forbiddenProdHosts.has(host)
    ) {
      throw new Error(`[Safety] Blocked ${varName}: targets production database/host/user (${host}:${port}/${dbName}).`);
    }
    if (!user) {
      throw new Error(`[Safety] Blocked ${varName}: missing development database role/username.`);
    }
    if (!['127.0.0.1', 'localhost'].includes(host) || Number(port) !== CONFIG.localPort || dbName !== CONFIG.expectedDevDb) {
      throw new Error(`[Safety] Blocked ${varName}: expected localhost:${CONFIG.localPort}/${CONFIG.expectedDevDb}, got ${host}:${port}/${dbName}.`);
    }
  }

  const rawRedis = effectiveEnv.REDIS_URL;
  if (rawRedis) {
    let parsedRedis;
    try {
      parsedRedis = new URL(rawRedis);
    } catch {
      throw new Error('[Safety] Malformed REDIS_URL; cannot verify local development Redis target.');
    }
    if (!['redis:', 'rediss:'].includes(parsedRedis.protocol)) {
      throw new Error(`[Safety] Invalid REDIS_URL protocol (${parsedRedis.protocol}).`);
    }
    const redisHost = parsedRedis.hostname.toLowerCase();
    const redisPort = Number(parsedRedis.port || CONFIG.expectedRedisPort);
    if (CONFIG.forbiddenProdRedisHosts.has(redisHost)) {
      throw new Error(`[Safety] Blocked REDIS_URL: targets production/container Redis hostname (${redisHost}). Expected localhost:${CONFIG.expectedRedisPort}.`);
    }
    if (!['127.0.0.1', 'localhost'].includes(redisHost) || redisPort !== CONFIG.expectedRedisPort) {
      throw new Error(`[Safety] Blocked REDIS_URL: expected localhost:${CONFIG.expectedRedisPort}, got ${redisHost}:${redisPort}.`);
    }
  }
}

/**
 * Verifies over the live tunnel that PostgreSQL resolves to atlasbasket_dev
 * and not the production database or production role.
 */
async function verifyDevDatabaseIdentity() {
  const fileEnv = readEnvFileValues();
  const dbUrl = process.env.DATABASE_URL || fileEnv.DATABASE_URL;
  const directUrl = process.env.DIRECT_URL || fileEnv.DIRECT_URL;
  const urlsToVerify = directUrl && directUrl !== dbUrl ? [dbUrl, directUrl] : [dbUrl];

  const { PrismaClient } = require('@prisma/client');
  let verifiedRow = null;

  for (const url of urlsToVerify) {
    const prisma = new PrismaClient({ datasources: { db: { url } } });
    try {
      const rows = await prisma.$queryRaw`
        SELECT current_database() AS database, current_user AS db_user
      `;
      const row = Array.isArray(rows) ? rows[0] : null;
      if (
        !row ||
        row.database !== CONFIG.expectedDevDb ||
        !row.db_user ||
        CONFIG.forbiddenProdUsers.has(row.db_user)
      ) {
        throw new Error(`[Safety] Live database identity check failed (database=${row?.database || 'unknown'}, user=${row?.db_user || 'unknown'}).`);
      }
      verifiedRow = row;
    } finally {
      await prisma.$disconnect().catch(() => {});
    }
  }

  return verifiedRow;
}

/**
 * Probes the local port using the PostgreSQL SSLRequest handshake packet.
 * Returns true if remote PostgreSQL server sends 'S' (0x53) or 'N' (0x4E).
 */
function probePostgres(port = CONFIG.localPort, host = CONFIG.localHost, timeoutMs = CONFIG.probeTimeoutMs) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;

    const cleanup = (result) => {
      if (!settled) {
        settled = true;
        socket.destroy();
        resolve(result);
      }
    };

    socket.setTimeout(timeoutMs);

    socket.on('connect', () => {
      // 8-byte PostgreSQL SSLRequest packet: length (8), code (80877103)
      const buf = Buffer.alloc(8);
      buf.writeInt32BE(8, 0);
      buf.writeInt32BE(80877103, 4);
      socket.write(buf);
    });

    socket.on('data', (data) => {
      if (data && data.length > 0 && (data[0] === 0x53 || data[0] === 0x4E)) {
        cleanup(true);
      } else {
        cleanup(false);
      }
    });

    socket.on('timeout', () => cleanup(false));
    socket.on('error', () => cleanup(false));
    socket.on('close', () => cleanup(false));

    socket.connect(port, host);
  });
}

/**
 * Finds all process IDs listening on the exact local port on Windows.
 */
function findPidsOnPort(port = CONFIG.localPort) {
  try {
    const output = execSync('netstat -ano -p tcp', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const pids = new Set();
    const lines = output.split(/\r?\n/);
    const portSuffix = `:${port}`;

    for (const line of lines) {
      const parts = line.trim().split(/\s+/);
      if (parts.length < 5) continue;
      const localAddr = parts[1] || '';
      const state = parts[3] || '';
      if (state === 'LISTENING' && localAddr.endsWith(portSuffix)) {
        const pid = parseInt(parts[parts.length - 1], 10);
        if (!isNaN(pid) && pid > 0) {
          pids.add(pid);
        }
      }
    }
    return Array.from(pids);
  } catch (_) {
    return [];
  }
}

/**
 * Kills any stale or hung processes listening on the local port.
 */
function killStaleTunnel(port = CONFIG.localPort) {
  const pids = findPidsOnPort(port);
  for (const pid of pids) {
    try {
      execFileSync('taskkill', ['/F', '/PID', String(pid)], { stdio: 'ignore' });
      console.log(`[Tunnel] Terminated process PID ${pid} listening on port ${port}.`);
    } catch (_) {}
  }
}

/**
 * Resolves the PostgreSQL container IP dynamically on the VM and ensures the
 * intermediate hop (physical host -> VM postgres) is running with that target.
 * Fails closed without weakening SSH authentication or host verification.
 */
function ensureRemoteHop() {
  const safePort = Number(CONFIG.intermediatePort);
  const safePgPort = Number(CONFIG.vmPostgresPort);
  const remoteScript = [
    'set -e',
    `TARGET_IP=$(ssh -i "${CONFIG.vmKey}" -o BatchMode=yes -o ConnectTimeout=10 "${CONFIG.vmHost}" "docker inspect -f '{{with index .NetworkSettings.Networks \\"${CONFIG.pgNetworkName}\\"}}{{.IPAddress}}{{end}}' ${CONFIG.pgContainerName} 2>/dev/null || docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' ${CONFIG.pgContainerName} 2>/dev/null | awk '{print \\$1}'")`,
    'TARGET_IP=$(echo "$TARGET_IP" | tr -d "[:space:]")',
    'if ! echo "$TARGET_IP" | grep -qE "^[0-9]+\\.[0-9]+\\.[0-9]+\\.[0-9]+$"; then',
    `  echo "Could not resolve container IP for ${CONFIG.pgContainerName} on ${CONFIG.vmHost}" >&2`,
    '  exit 1',
    'fi',
    `if ! (ss -tln | grep -qE ":${safePort}\\b" && pgrep -af "ssh.*-L.*${safePort}:$TARGET_IP:${safePgPort}" >/dev/null 2>&1); then`,
    `  pkill -f "ssh.*-L.*:${safePort}:" >/dev/null 2>&1 || true`,
    `  nohup ssh -i "${CONFIG.vmKey}" -o BatchMode=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -o ExitOnForwardFailure=yes -N -L 127.0.0.1:${safePort}:$TARGET_IP:${safePgPort} "${CONFIG.vmHost}" </dev/null >/dev/null 2>&1 &`,
    '  sleep 1',
    'fi',
    `ss -tln | grep -qE ":${safePort}\\b"`,
  ].join('\n');

  try {
    execFileSync(
      'ssh',
      ['-n', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', CONFIG.physicalHost, remoteScript],
      {
        stdio: ['ignore', 'ignore', 'pipe'],
        timeout: 20000,
      }
    );
  } catch (err) {
    const detail = err?.stderr ? String(err.stderr).trim().split(/\r?\n/)[0] : err?.message;
    throw new Error(`[Tunnel] Remote SSH hop failed (${CONFIG.physicalHost} -> ${CONFIG.vmHost}): ${detail || 'SSH authentication or connectivity error'}`);
  }
}

/**
 * Spawns the local Windows SSH tunnel daemon using WMI so it runs
 * independently of the parent Node/PowerShell process group.
 * Returns the spawned ProcessId when available.
 */
function spawnLocalTunnel() {
  const sshCmd = `ssh.exe -N -o BatchMode=yes -o ConnectTimeout=15 -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -o ExitOnForwardFailure=yes -L ${CONFIG.localHost}:${CONFIG.localPort}:${CONFIG.localHost}:${CONFIG.intermediatePort} ${CONFIG.physicalHost}`;
  const psScript = `$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = '${sshCmd}' }; if ($r.ReturnValue -ne 0) { exit $r.ReturnValue }; Write-Output $r.ProcessId`;

  const out = execFileSync(
    'powershell',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
    {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 10000,
    }
  );
  const pid = parseInt(String(out || '').trim(), 10);
  return Number.isFinite(pid) && pid > 0 ? pid : null;
}

function isProcessAlive(pid) {
  if (!pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Main function: Ensures a healthy SSH tunnel is active.
 * Reuses existing tunnel if healthy.
 * Recovers and restarts if missing or stale.
 */
async function ensureTunnel(silent = false) {
  const initialProbe = await probePostgres();
  if (initialProbe) {
    if (!silent) {
      console.log(`[Tunnel] Healthy development database tunnel active on ${CONFIG.localHost}:${CONFIG.localPort}.`);
    }
    return true;
  }

  if (!silent) {
    console.log(`[Tunnel] No active tunnel found on ${CONFIG.localHost}:${CONFIG.localPort}. Initializing connection...`);
  }

  killStaleTunnel(CONFIG.localPort);
  ensureRemoteHop();
  const spawnedPid = spawnLocalTunnel();

  const startTime = Date.now();
  let connected = false;

  while (Date.now() - startTime < CONFIG.connectWaitTimeoutMs) {
    await new Promise((r) => setTimeout(r, 400));
    if (await probePostgres()) {
      connected = true;
      break;
    }
    if (spawnedPid && !isProcessAlive(spawnedPid)) {
      throw new Error(`[Tunnel] Local SSH tunnel process exited prematurely (PID ${spawnedPid}). Verify non-interactive SSH key authentication to ${CONFIG.physicalHost}.`);
    }
  }

  if (connected) {
    if (!silent) {
      console.log(`[Tunnel] Successfully connected to ${CONFIG.expectedDevDb} via ${CONFIG.localHost}:${CONFIG.localPort} (${Date.now() - startTime}ms).`);
    }
    return true;
  }

  throw new Error(`[Tunnel] Failed to establish connection to PostgreSQL on ${CONFIG.localHost}:${CONFIG.localPort} within ${CONFIG.connectWaitTimeoutMs}ms.`);
}

async function ensureSafeDevDatabase(silent = false) {
  assertDevDatabaseConfig();
  await ensureTunnel(silent);
  const identity = await verifyDevDatabaseIdentity();
  if (!silent) {
    console.log(`[Safety] Verified target database "${identity.database}" as role "${identity.db_user}".`);
  }
  return identity;
}

/**
 * Synchronous fail-closed wrapper for Prisma CLI hooks.
 */
function ensureSafeDevDatabaseSync() {
  try {
    execFileSync(process.execPath, [__filename, '--ensure-safe'], {
      stdio: 'inherit',
      timeout: CONFIG.connectWaitTimeoutMs + 25000,
    });
    return true;
  } catch (err) {
    console.error('[Safety] Development database verification failed (fail-closed):', err.message);
    throw err;
  }
}

/**
 * Synchronous version for hook invocation in Prisma CLI.
 */
function ensureTunnelSync() {
  try {
    execFileSync(process.execPath, [__filename, '--ensure'], {
      stdio: 'inherit',
      timeout: CONFIG.connectWaitTimeoutMs + 20000,
    });
    return true;
  } catch (err) {
    console.error('[Tunnel] Automatic tunnel initialization failed:', err.message);
    throw err;
  }
}

if (require.main === module) {
  const arg = process.argv[2];

  if (arg === '--check') {
    probePostgres().then((healthy) => {
      if (healthy) {
        console.log(`[Tunnel] ACTIVE: PostgreSQL is responding on ${CONFIG.localHost}:${CONFIG.localPort}.`);
        process.exit(0);
      } else {
        console.log(`[Tunnel] INACTIVE: No responding PostgreSQL database on ${CONFIG.localHost}:${CONFIG.localPort}.`);
        process.exit(1);
      }
    });
  } else if (arg === '--stop') {
    console.log(`[Tunnel] Stopping tunnel on port ${CONFIG.localPort}...`);
    killStaleTunnel(CONFIG.localPort);
    console.log('[Tunnel] Stopped.');
    process.exit(0);
  } else if (arg === '--ensure-safe') {
    ensureSafeDevDatabase(true)
      .then(() => process.exit(0))
      .catch((err) => {
        console.error(err.message);
        process.exit(1);
      });
  } else if (arg === '--ensure') {
    ensureTunnel(true)
      .then(() => process.exit(0))
      .catch((err) => {
        console.error(err.message);
        process.exit(1);
      });
  } else {
    ensureTunnel(false)
      .then(() => process.exit(0))
      .catch((err) => {
        console.error(err.message);
        process.exit(1);
      });
  }
}

module.exports = {
  readEnvFileValues,
  probePostgres,
  killStaleTunnel,
  ensureTunnel,
  ensureTunnelSync,
  assertDevDatabaseConfig,
  verifyDevDatabaseIdentity,
  ensureSafeDevDatabase,
  ensureSafeDevDatabaseSync,
  CONFIG,
};
