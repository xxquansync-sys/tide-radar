import { spawn } from 'node:child_process';

const INTERVAL_MS = 10_000;
const WINDOW_MS = 210_000;
const CHILD_TIMEOUT_MS = 50_000;
const started = Date.now();
let failures = 0;
let scans = 0;
let riskChecks = 0;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function runScript(extraEnv = {}) {
  const t0 = Date.now();
  return await new Promise(resolve => {
    const child = spawn(process.execPath, ['scripts/run-strategy-engine.mjs'], {
      stdio: 'inherit',
      env: { ...process.env, ...extraEnv }
    });
    let settled = false;
    let timedOut = false;
    const finish = (code, error = null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (error) {
        failures++;
        console.error('Strategy child process error:', error);
      } else if (timedOut || code !== 0) {
        failures++;
        console.error('Strategy child process failed', timedOut ? 'because it exceeded ' + CHILD_TIMEOUT_MS + 'ms' : 'with exit code ' + code);
      }
      resolve(Date.now() - t0);
    };
    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      setTimeout(() => {
        if (!settled) child.kill('SIGKILL');
      }, 5_000);
    }, CHILD_TIMEOUT_MS);
    child.on('error', error => finish(null, error));
    child.on('exit', code => finish(code));
  });
}

let tick = 0;
while (Date.now() - started < WINDOW_MS) {
  const cycleStarted = Date.now();
  await runScript({ TIDE_RISK_ONLY: '1' });
  riskChecks++;
  if (tick % 3 === 0) {
    await runScript();
    scans++;
  }
  tick++;
  const remaining = WINDOW_MS - (Date.now() - started);
  if (remaining <= 0) break;
  await sleep(Math.min(Math.max(0, INTERVAL_MS - (Date.now() - cycleStarted)), remaining));
}

console.log(JSON.stringify({
  loop: 'risk-10s-strategy-30s',
  riskChecks,
  scans,
  failures,
  durationMs: Date.now() - started,
  childTimeoutMs: CHILD_TIMEOUT_MS
}));
if (scans === 0 || riskChecks === 0 || failures > 0) process.exitCode = 1;
