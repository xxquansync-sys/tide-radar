import { spawn } from 'node:child_process';

const INTERVAL_MS = 30_000;
const WINDOW_MS = 270_000;
const started = Date.now();
let failures = 0;
let scans = 0;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function runScan() {
  const t0 = Date.now();
  await new Promise(resolve => {
    const child = spawn(process.execPath, ['scripts/run-strategy-engine.mjs'], {
      stdio: 'inherit',
      env: process.env
    });
    child.on('error', error => {
      console.error('Strategy child process error:', error);
      failures++;
      resolve();
    });
    child.on('exit', code => {
      scans++;
      if (code !== 0) {
        failures++;
        console.error('Strategy scan failed with exit code', code);
      }
      resolve();
    });
  });
  return Date.now() - t0;
}

while (Date.now() - started < WINDOW_MS) {
  const elapsed = await runScan();
  const remaining = WINDOW_MS - (Date.now() - started);
  if (remaining <= 0) break;
  await sleep(Math.min(Math.max(0, INTERVAL_MS - elapsed), remaining));
}

console.log(JSON.stringify({
  loop: 'paper-strategy-30s',
  scans,
  failures,
  durationMs: Date.now() - started
}));
if (scans === 0 || failures > 0) process.exitCode = 1;
