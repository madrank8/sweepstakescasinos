/**
 * Launch a real Chrome with a dedicated profile and a debugging port, then
 * leave it running for `evidence:capture --attach`.
 *
 * A plain Chrome (no Playwright flags, persistent profile, real history) passes
 * Firebase App Check where bundled Chromium is rejected. Point the runner at it:
 *
 *   npm run evidence:chrome
 *   npm run evidence:capture -- --slug crown-coins --attach
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const PORT = Number(process.env.EVIDENCE_CDP_PORT || 9222);
const profile = join(process.cwd(), 'evidence', 'sessions', 'chrome-attach');
mkdirSync(profile, { recursive: true });

const candidates = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
];
const bin = candidates.find((p) => existsSync(p));
if (!bin) { console.error('No Chrome/Chromium binary found.'); process.exit(1); }

const child = spawn(bin, [
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${profile}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-blink-features=AutomationControlled',
  'about:blank',
], { detached: true, stdio: 'ignore' });
child.unref();

const url = `http://127.0.0.1:${PORT}/json/version`;
const deadline = Date.now() + 20000;
process.stdout.write('Starting Chrome… ');
while (Date.now() < deadline) {
  const ok = await fetch(url).then((r) => r.ok).catch(() => false);
  if (ok) { console.log(`ready on :${PORT}\nProfile: ${profile}`); process.exit(0); }
  await new Promise((r) => setTimeout(r, 500));
}
console.error('\nChrome did not expose the debugging port in time.');
process.exit(2);
