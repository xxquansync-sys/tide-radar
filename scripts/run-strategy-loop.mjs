import { spawn } from 'node:child_process';

const INTERVAL_MS = 10_000;
const WINDOW_MS = 210_000;
const started = Date.now();
let failures = 0;
let scans = 0;
let riskChecks = 0;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function runScript(extraEnv = {}) {
  const t0 = Date.now();
  await new Promise(resolve => {
    const child = spawn(process.execPath, ['scripts/run-strategy-engine.mjs'], {
      stdio: 'inherit',
      env: { ...process.env, ...extraEnv }
    });
    child.on('error', error => {
      console.error('Strategy child process error:', error);
      failures++;
      resolve();
    });
    child.on('exit', code => {
      if (code !== 0) {
        failures++;
        console.error('Strategy child process failed with exit code', code);
      }
      resolve();
    });
  });
  return Date.now() - t0;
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
  durationMs: Date.now() - started
}));
if (scans === 0 || riskChecks === 0 || failures > 0) process.exitCode = 1;
