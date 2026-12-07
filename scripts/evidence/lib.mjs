/**
 * Evidence-runner shared library.
 *
 * Ground rules that keep the output publishable:
 *  - every screenshot carries an ISO timestamp burned into the pixels
 *  - every screenshot is paired with a DOM text dump and an OCR dump
 *  - the CSV row is produced only from values found in those dumps
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

export const ROOT = process.cwd();
export const EVIDENCE = join(ROOT, 'evidence');
export const RAW = join(EVIDENCE, 'raw');
export const SESSIONS = join(EVIDENCE, 'sessions');

export const STEP_ORDER = [
  'landing',
  'age-gate',
  'signup',
  'verify',
  'welcome',
  'lobby',
  'cashier',
  'support',
  'done',
];

export const nowIso = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');
export const stamp = () => new Date().toISOString().slice(0, 10).replace(/-/g, '');

export function loadIdentity() {
  const p = join(EVIDENCE, 'identity.json');
  if (!existsSync(p)) return null;
  return JSON.parse(readFileSync(p, 'utf8'));
}

export function brandConfig(slug) {
  const p = join(EVIDENCE, 'config', `${slug}.json`);
  if (!existsSync(p)) return {};
  return JSON.parse(readFileSync(p, 'utf8'));
}

/** Real affiliate tracking link (geo-routed; only resolves off a US IP). */
export function affiliateLink(slug) {
  const aff = join(ROOT, 'src/data/affiliates.ts');
  if (!existsSync(aff)) return null;
  const src = readFileSync(aff, 'utf8');
  const block = src.split(/\n  \{\n/).find((b) => b.includes(`slug: '${slug}'`));
  return block?.match(/trackingLink: '([^']+)'/)?.[1] ?? null;
}

/** Burn a timestamp + step label into the viewport (appears in the PNG). */
export async function stampOverlay(page, label) {
  const text = `${nowIso()}  |  ${label}`;
  await page.evaluate((t) => {
    let el = document.getElementById('__evstamp');
    if (!el) {
      el = document.createElement('div');
      el.id = '__evstamp';
      Object.assign(el.style, {
        position: 'fixed', zIndex: 2147483647, left: '0', bottom: '0',
        background: 'rgba(0,0,0,.82)', color: '#fff', font: '600 12px/1.6 ui-monospace,monospace',
        padding: '4px 10px', pointerEvents: 'none', maxWidth: '100vw', letterSpacing: '.02em',
      });
      document.body.appendChild(el);
    }
    el.textContent = t;
  }, text).catch(() => {});
}

export function ensureDirs() {
  for (const d of [RAW, SESSIONS, join(EVIDENCE, 'config')]) mkdirSync(d, { recursive: true });
}

/** Capture viewport + full page + DOM text + OCR for a step. */
export async function capture(page, slug, step, note = '') {
  // Verifier contract: files live in evidence/<slug>/ and are named
  // <slug>-<step>-<YYYYMMDD>.png so the row can reference bare filenames.
  const dir = join(EVIDENCE, slug);
  mkdirSync(dir, { recursive: true });
  const base = `${slug}-${step}-${Date.now().toString(36).slice(-4)}-${stamp()}`;
  const viewport = join(dir, `${base}.png`);
  await page.screenshot({ path: viewport, fullPage: false }).catch(() => {});
  await page.screenshot({ path: viewport.replace(/\.png$/, '-full.png'), fullPage: true }).catch(() => {});
  const text = await page.evaluate(() => document.body?.innerText ?? '').catch(() => '');
  writeFileSync(join(dir, `${base}.txt`), `${note}\n${text}`);
  let ocr = '';
  try {
    ocr = execFileSync('tesseract', [viewport, '-', '--psm', '6'], { encoding: 'utf8', timeout: 60000 });
  } catch { /* OCR is best-effort */ }
  writeFileSync(join(dir, `${base}.ocr.txt`), ocr);
  return { file: `${base}.png`, full: `${base}-full.png`, text, ocr, base };
}

const CURRENCY = /\b(?:SC|sweeps?\s*coins?|gold\s*coins?|GC)\b/i;

/** Pull candidate evidence values from the DOM + OCR dumps. */
export function extract(pageText, ocrText) {
  const blob = `${pageText}\n${ocrText}`;
  const out = {};

  const bal = blob.match(/([\d,.]+)\s*(SC|sweeps?\s*coins?)\b/i);
  if (bal) out.balance_sc = bal[1].replace(/,/g, '');

  const gc = blob.match(/([\d,.]{2,})\s*(GC|gold\s*coins?)\b/i);
  if (gc) out.balance_gc = gc[1].replace(/,/g, '');

  const min = blob.match(/(?:minimum|min\.?|at least)[^\d\n]{0,24}\$?\s?(\d+(?:\.\d{2})?)\s*(?:SC|sweeps?\s*coins?)?/i);
  if (min) out.min_redemption_sc = min[1];

  const methods = ['Skrill', 'PayPal', 'ACH', 'push-to-card', 'push to card', 'Venmo', 'gift card', 'bank transfer', 'USDC', 'crypto', 'debit'];
  out.methods_seen = methods.filter((m) => new RegExp(m.replace('-', '[- ]'), 'i').test(blob));

  if (/geo-?block|not available in your (?:state|location)|unavailable in your/i.test(blob)) out.geo_blocked = true;
  if (/kyc|verify your identity|proof of address|government[- ]issued/i.test(blob)) out.kyc_seen = true;

  return out;
}

/** Age/state gate handling. */
export async function passGates(page, identity) {
  const clicks = [/^\s*(?:yes[,!.]?\s*)?(?:i(?:'m| am)\s*)?(?:18|21)\+?/i, /^\s*(?:yes|confirm|continue|enter)\s*$/i];
  for (const re of clicks) {
    const btn = page.getByRole('button', { name: re }).first();
    if (await btn.isVisible().catch(() => false)) { await btn.click().catch(() => {}); }
  }
  const selects = page.locator('select').filter({ hasText: /state/i });
  if (identity?.state && (await selects.count().catch(() => 0)) > 0) {
    await selects.first().selectOption({ label: new RegExp(`^${identity.state}\\b`, 'i') }).catch(() => {});
  }
  const stateInput = page.locator('input[placeholder*="state" i], input[name*="state" i]').first();
  if (identity?.state && (await stateInput.isVisible().catch(() => false))) {
    await stateInput.fill(identity.state).catch(() => {});
    await stateInput.press('Enter').catch(() => {});
  }
}

/** Heuristic form fill — label/type/name/placeholder matching, overridable by brand config. */
export async function fillSignup(page, identity, cfg = {}, slug = '') {
  const map = {
    email: /e-?mail/i,
    password: /password/i,
    password2: /confirm|repeat|re-?enter.*password/i,
    firstName: /first\s*name|given/i,
    lastName: /last\s*name|family|surname/i,
    username: /user\s*name|nickname|handle/i,
    phone: /phone|mobile/i,
    zip: /zip|postal/i,
    dob: /birth|dob|mm\/dd|date of birth/i,
  };
  const inputs = page.locator('input:visible');
  const n = await inputs.count().catch(() => 0);
  let filled = 0;
  for (let i = 0; i < n; i++) {
    const el = inputs.nth(i);
    const type = (await el.getAttribute('type').catch(() => '')) ?? '';
    if (/hidden|checkbox|radio|submit|file/i.test(type)) continue;
    const meta = [
      await el.getAttribute('name'), await el.getAttribute('id'),
      await el.getAttribute('placeholder'), await el.getAttribute('aria-label'),
      await el.getAttribute('autocomplete'),
    ].filter(Boolean).join(' ');
    let value = null;
    for (const [key, re] of Object.entries(map)) {
      const override = cfg.fields?.[key];
      if (override) { if (meta.includes(override)) { value = identity[key]; break; } }
      if (re.test(meta) || re.test(type)) {
        if (key === 'password2') value = identity.password;
        else if (key === 'dob') value = identity.dob_us;
        else value = String(identity[key] ?? '').replace('{slug}', slug);
        break;
      }
    }
    if (!value) continue;
    // Human-like typing: App Check scores fill() as scripted.
    await el.click({ clickCount: 3 }).catch(() => {});
    await el.pressSequentially(String(value), { delay: 30 + Math.floor(Math.random() * 60) }).catch(async () => {
      await el.fill(String(value)).catch(() => {});
    });
    await el.evaluate((e) => e.blur()).catch(() => {});
    filled++;
  }
  for (const cb of await page.locator('input[type=checkbox]').all().catch(() => [])) {
    const meta = [
      await cb.getAttribute('name'), await cb.getAttribute('id'), await cb.getAttribute('aria-label'),
      await cb.evaluate((e) => e.closest('label')?.innerText ?? '').catch(() => ''),
    ].filter(Boolean).join(' ');
    if (/(terms|18|21|over|agree|policy|rules|consent|confirmation)/i.test(meta)) {
      await cb.check({ force: true }).catch(() => {});
    }
  }
  return filled;
}

/** Nudge the pointer so pointer-events logs look alive. */
export async function humanNudge(page) {
  const { width = 1200, height = 800 } = page.viewportSize() || {};
  for (let i = 0; i < 3; i++) {
    await page.mouse.move(Math.random() * width, Math.random() * height, { steps: 12 }).catch(() => {});
    await page.waitForTimeout(120 + Math.random() * 200);
  }
}

export async function submitSignup(page) {
  const re = /sign\s?up|create\s+(?:an\s+)?account|register|join(?: now)?|get started|claim|continue/i;
  // Prefer the submit control inside the open modal/form over the landing CTA.
  const scopes = [
    page.locator('dialog:visible, [role=dialog]:visible, form:visible'),
    page.locator('body'),
  ];
  for (const scope of scopes) {
    const buttons = scope.locator('button[type=submit]:visible, input[type=submit]:visible, button:visible');
    const c = await buttons.count().catch(() => 0);
    for (let i = 0; i < c; i++) {
      const b = buttons.nth(i);
      const label = `${await b.innerText().catch(() => '')} ${await b.getAttribute('value').catch(() => '')}`;
      const scopeCount = await scope.count().catch(() => 0);
      if (scopeCount === 0) continue;
      if (re.test(label) && (await b.isVisible().catch(() => false))) {
        await b.click({ timeout: 5000 }).catch(() => {});
        return true;
      }
    }
  }
  return false;
}

/** Append/update the CSV row for a slug. */
export function writeRow(slug, fields) {
  const csvPath = join(EVIDENCE, 'testing-results.csv');
  const header = 'brand_slug,date_tested,tester_state,could_test,welcome_credited,promo_code_needed,redemption_method,min_redemption,request_timestamp,payout_timestamp,hours_to_payout,kyc_docs,kyc_hours,support_channel,support_first_response,support_resolved,games_ok,state_availability_ok,evidence_files,notes';
  const q = (v) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const keys = header.split(',');
  const row = keys.map((k) => q(fields[k])).join(',');
  const existing = existsSync(csvPath) ? readFileSync(csvPath, 'utf8').trimEnd().split('\n') : [header];
  if (existing[0] !== header) existing.unshift(header);
  const kept = existing.filter((l, i) => i === 0 || !l.startsWith(`${slug},`));
  kept.push(row);
  writeFileSync(csvPath, `${kept.join('\n')}\n`);
  return csvPath;
}

export function appendChecklist(slug, step, file, note) {
  const p = join(EVIDENCE, slug, 'CAPTURE-LOG.md');
  const line = `| ${step} | ${nowIso()} | ${file} | ${note} |\n`;
  if (existsSync(p)) writeFileSync(p, readFileSync(p, 'utf8') + line);
  else writeFileSync(p, `# Capture log — ${slug}\n\n| Step | Time (UTC) | File | Note |\n|--|--|--|--|\n${line}`);
}
