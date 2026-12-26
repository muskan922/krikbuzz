import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

function parseArg(name, fallback) {
  const prefix = `--${name}=`;
  const found = process.argv.find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

const clientCount = Number.parseInt(parseArg('clients', '50'), 10);
const matchId = parseArg('matchId', 'demo');
const maxLatencyMs = Number.parseInt(parseArg('timeoutMs', '1000'), 10);
const shouldSpawn = process.argv.includes('--spawn');
let baseUrl = parseArg('url', 'http://127.0.0.1:3000').replace(/\/$/, '');

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

async function waitForHealth(url, deadlineMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < deadlineMs) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Server at ${url} did not become healthy within ${deadlineMs}ms.`);
}

async function run() {
  let child = null;
  let tempDir = null;
  const adminEmail = 'loadtest-admin@krikbuzz.test';
  const adminPassword = 'LoadTestAdminPassword123!';

  if (shouldSpawn) {
    const port = '3199';
    baseUrl = `http://127.0.0.1:${port}`;
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'krikbuzz-loadtest-'));
    const dbPath = path.join(tempDir, 'loadtest.db');

    child = spawn(process.execPath, ['dist/server/server/index.js'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        NODE_ENV: 'production',
        PORT: port,
        JWT_SECRET: 'loadtest-ephemeral-secret-0123456789abcdef0123456789',
        DATABASE_PATH: dbPath,
        ADMIN_NAME: 'Load Test Admin',
        ADMIN_EMAIL: adminEmail,
        ADMIN_PASSWORD: adminPassword,
        SIM_ENABLED: 'false',
        AI_PROVIDER: 'none',
      },
    });
  }

  const sockets = [];
  try {
    await waitForHealth(baseUrl);
    const matchesRes = await fetch(`${baseUrl}/api/matches`);
    const matchesData = await matchesRes.json();
    const match = matchesData.matches.find((m) => m.id === matchId);
    if (!match) throw new Error(`Match "${matchId}" not found at ${baseUrl}`);
    const initialSeq = match.lastSeq ?? 0;

    const wsBase = baseUrl.replace(/^http/i, 'ws');
    const wsUrl = `${wsBase}/ws?matchId=${encodeURIComponent(matchId)}&since=${initialSeq}`;

    console.log(`[loadtest] Connecting ${clientCount} WebSocket clients to ${wsUrl}...`);
    const connectStart = Date.now();
    await Promise.all(
      Array.from(
        { length: clientCount },
        () =>
          new Promise((resolve, reject) => {
            const ws = new WebSocket(wsUrl);
            sockets.push(ws);
            const timer = setTimeout(() => reject(new Error('WS connect timeout')), 5000);
            ws.once('open', () => {
              clearTimeout(timer);
              resolve();
            });
            ws.once('error', (err) => {
              clearTimeout(timer);
              reject(err);
            });
          })
      )
    );
    console.log(`[loadtest] Connected ${clientCount} clients in ${Date.now() - connectStart}ms.`);

    let triggerStart = Date.now();
    let expectedSeq = initialSeq + 1;

    // Register message listeners BEFORE triggering the ball.
    const receivePromises = sockets.map(
      (ws) =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error(`Client missed ball (timeout ${maxLatencyMs}ms)`)),
            shouldSpawn ? maxLatencyMs + 500 : 6000
          );
          const onMsg = (raw) => {
            let msg;
            try {
              msg = JSON.parse(raw.toString('utf8'));
            } catch {
              return;
            }
            if (msg.type === 'ball' && msg.seq >= expectedSeq) {
              clearTimeout(timer);
              ws.off('message', onMsg);
              resolve({ seq: msg.seq, receivedAt: Date.now() });
            }
          };
          ws.on('message', onMsg);
        })
    );

    if (shouldSpawn) {
      const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: adminEmail, password: adminPassword }),
      });
      const admin = await loginRes.json();
      triggerStart = Date.now();
      const simRes = await fetch(`${baseUrl}/api/matches/${encodeURIComponent(matchId)}/simulate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${admin.token}` },
      });
      if (!simRes.ok) throw new Error(`Simulate failed with HTTP ${simRes.status}`);
      const ball = await simRes.json();
      expectedSeq = ball.seq;
    }

    const results = await Promise.all(receivePromises);
    // When listening to auto-simulator, measure spread from first delivery.
    const referenceTime = shouldSpawn
      ? triggerStart
      : Math.min(...results.map((r) => r.receivedAt));

    const latencies = results.map((r) => r.receivedAt - referenceTime).sort((a, b) => a - b);
    const min = latencies[0];
    const max = latencies[latencies.length - 1];
    const avg = latencies.reduce((s, v) => s + v, 0) / latencies.length;
    const p95 = percentile(latencies, 95);

    console.log(
      `[loadtest] Delivered seq #${results[0].seq} to ${results.length}/${clientCount} clients`
    );
    console.log(
      `[loadtest] Latency (ms): min=${min.toFixed(1)}, avg=${avg.toFixed(1)}, p95=${p95.toFixed(1)}, max=${max.toFixed(1)}`
    );

    if (results.length !== clientCount) {
      throw new Error(`Expected ${clientCount} deliveries, got ${results.length}.`);
    }
    if (max > maxLatencyMs) {
      throw new Error(`Max latency ${max}ms exceeded limit ${maxLatencyMs}ms.`);
    }
    console.log('[loadtest] PASS: all clients received the ball within 1000ms.');
  } finally {
    for (const ws of sockets) {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.terminate();
      }
    }
    if (child && !child.killed) {
      child.kill('SIGTERM');
    }
    if (tempDir) {
      await new Promise((r) => setTimeout(r, 250));
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }
}

run().catch((err) => {
  console.error('[loadtest] FAIL:', err instanceof Error ? err.message : err);
  process.exit(1);
});
