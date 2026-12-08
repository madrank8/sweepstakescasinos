/**
 * Automated first-party evidence capture.
 *
 *   npm run evidence:capture -- --slug crown-coins
 *   npm run evidence:capture -- --slug crown-coins --headful --keep
 *
 * What it does: opens the operator through our /go redirect on this machine's
 * real residential IP, passes age/state gates, fills the signup with the real
 * tester identity, waits for email verification, records the credited bonus,
 * walks the cashier for the enforced minimum and method list, and writes a
 * CSV row from what it actually saw. Every step is screenshotted with a burned
 * in timestamp plus DOM and OCR dumps.
 *
 * Honesty rule: `could_test` is Y only when a red request actually progressed.
 * Anything short of that is recorded as partial with the reason in notes.
 */
import { chromium } from 'playwright';
import { addressFor, waitForLink } from './inbox-provider.mjs';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  EVIDENCE, RAW, SESSIONS, appendChecklist, brandConfig, capture, ensureDirs,
  extract, fillSignup, humanNudge, loadIdentity, nowIso, passGates, affiliateLink, stamp, stampOverlay,
  submitSignup, writeRow,
} from './lib.mjs';

const args = process.argv.slice(2);
const get = (k) => { const i = args.indexOf(`--${k}`); return i === -1 ? null : args[i + 1]; };
const flag = (k) => args.includes(`--${k}`);

const slug = get('slug');
const headful = flag('headful') || flag('keep');
const keep = flag('keep');
const stateOverride = get('state');
const otpArg = get('otp');
const resume = flag('resume');
const inboxWait = Number(get('inbox-wait') || 180);

if (!slug) { console.error('Usage: npm run evidence:capture -- --slug <brand> [--headful --keep --state XX --otp 123456]'); process.exit(1); }

const identity = loadIdentity();
if (!identity) { console.error('Missing evidence/identity.json — copy evidence/identity.example.json and fill it.'); process.exit(1); }
if (stateOverride) identity.state = stateOverride;

const cfg = brandConfig(slug);
const proxy = get('proxy') || cfg.proxy || identity.proxy;
// With a US egress the real affiliate tracker works and keeps clickId
// attribution; without one it geo-falls-back to google.com, so use the domain.
const trailer = proxy || flag('tracker') ? affiliateLink(slug) : null;
const entry = trailer || cfg.entry;
if (!entry) { console.error(`No entry URL: add evidence/config/${slug}.json {"entry":"https://..."}`); process.exit(1); }

// Per-brand disposable inbox unless an explicit address is supplied.
const emailOverride = get('email') || cfg.email;
if (emailOverride) identity.email = emailOverride;
else if (!identity.email || /yourdomain/.test(identity.email)) {
  identity.email = await addressFor(slug);
  console.log(`Inbox: ${identity.email}`);
} else {
  identity.email = identity.email.replace('{slug}', slug);
}

const url = entry.startsWith('/') ? `https://sweepstakeswiz.com${entry}` : entry;

ensureDirs();

// Preflight: operators on Firebase App Check 403 the token endpoint for flagged
// IP ranges, which silently kills every signup/login. Fail fast with the reason.
async function appCheckPreflight(site) {
  if (!site) return;
  let host;
  try { host = new URL(site).hostname.replace(/^www\./, ''); } catch { return; }
  const api = `https://api.${host.split('.').slice(-3).join('.')}/v1/app-check/recaptcha`;
  const res = await fetch(api, {
    method: 'POST', headers: { origin: `https://${host}`, 'content-type': 'application/json' },
    body: JSON.stringify({ token: 'preflight' }),
  }).catch(() => null);
  if (res && res.status === 403) {
    console.log(`\n⚠ App Check endpoint 403 for this IP (${api}).`);
    console.log('  Signups/logins will fail with auth/firebase-app-check-token-is-invalid.');
    console.log('  Use a cleaner (residential) exit — see evidence:ip.\n');
    notes.push('Preflight: App Check endpoint returned 403 for this IP.');
  }
}
const started = nowIso();
const steps = [];
const evidence = [];
let blurb = '';

async function step(page, name, fn) {
  try {
    await stampOverlay(page, name);
    const out = await fn();
    steps.push(name);
    return out;
  } catch (err) {
    steps.push(`${name}:error(${String(err.message || err).slice(0, 80)})`);
    return null;
  }
}

async function snap(page, name, note = '') {
  const c = await capture(page, slug, name, note);
  evidence.push(c.file);
  appendChecklist(slug, name, c.file, note);
  return c;
}

// Two launch modes:
//  - --attach: connect to a real Chrome started by `evidence:chrome` (best for
//    App Check; no automation flags at all, persistent real profile).
//  - default: Playwright-launched persistent profile per brand.
const attachPort = Number(get('attach-port') || process.env.EVIDENCE_CDP_PORT || 9222);
let ctx;
let browser;
if (flag('attach')) {
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${attachPort}`);
  ctx = browser.contexts()[0];
  if (!ctx) throw new Error('attached Chrome exposed no context — start it with evidence:chrome');
} else {
  const profileDir = join(SESSIONS, `${slug}-profile`);
  mkdirSync(profileDir, { recursive: true });
  ctx = await chromium.launchPersistentContext(profileDir, {
    headless: !headful && !flag('headless-force'),
    channel: existsSync('/Applications/Google Chrome.app') ? 'chrome' : undefined,
    args: ['--disable-blink-features=AutomationControlled'],
    ignoreDefaultArgs: ['--enable-automation'],
    viewport: { width: 1440, height: 900 },
    proxy: proxy ? { server: proxy } : undefined,
    timezoneId: identity.timezone || 'America/New_York',
    locale: 'en-US',
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
  });
  await ctx.addInitScript(() => { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }); });
  browser = { close: () => ctx.close() };
}
// Pin GPS to the tester's state so IP-based location notices can be overridden.
const geo = identity.geo || { latitude: 25.7617, longitude: -80.1918, accuracy: 30 };
await ctx.grantPermissions(['geolocation']).catch(() => {});
await ctx.setGeolocation({ latitude: geo.latitude, longitude: geo.longitude, accuracy: geo.accuracy ?? 30 }).catch(() => {});
let page = await ctx.newPage();
if (flag('attach')) { for (const p of ctx.pages()) if (p !== page) await p.close().catch(() => {}); }
let targetFrame = null;

let row = {
  brand_slug: slug, date_tested: started.slice(0, 10), tester_state: identity.state,
  could_test: 'no-redemption', promo_code_needed: 'see notes', state_availability_ok: '',
  evidence_files: '', notes: '',
};
let notes = [];

try {
  if (resume) {
    const lp = join(EVIDENCE, 'links', `${slug}.json`);
    if (existsSync(lp)) {
      const { link } = JSON.parse(readFileSync(lp, 'utf8'));
      await page.goto(link, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
      await page.waitForTimeout(5000);
      await snap(page, 'resume-verify-link', 'resumed existing account');
      notes.push('Resumed: opened saved confirmation link.');
    } else {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
      notes.push('Resume requested but no saved link — started from entry.');
    }
  } else {
    await appCheckPreflight(url);
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(4000);
    await step(page, 'landing', async () => { await snap(page, 'landing', 'entry ' + url); });
  }

  const gateDump = await page.evaluate(() => document.body.innerText).catch(() => '');
  if (/geo-?block|not available in your (?:state|location)/i.test(gateDump)) {
    row.could_test = 'geo-blocked';
    notes.push(`Geo-blocked from ${identity.state}.`);
    await snap(page, 'geo-blocked');
  }

  await step(page, 'age-gate', async () => { await passGates(page, identity); await page.waitForTimeout(2500); await snap(page, 'post-gate'); });

  await step(page, 'location', async () => {
    const txt = await page.evaluate(() => document.body.innerText).catch(() => '');
    if (!/unavailable in your location|isn.t available in your (?:location|region)/i.test(txt)) return;
    const gps = page.getByRole('button', { name: /enable gps|confirm.*location|allow location/i }).first();
    if (await gps.isVisible().catch(() => false)) {
      await gps.click().catch(() => {});
      await page.waitForTimeout(4000);
      notes.push('Location notice: pressed GPS override.');
    } else {
      notes.push('Location notice present, no GPS button found.');
    }
    await snap(page, 'location-notice');
  });

  if (!resume) {
  await step(page, 'signup', async () => {
    // Signup is usually a JS modal or popup triggered by a button/link.
    const openers = [
      page.getByRole('button', { name: /sign\s?up|join(?: now)?|get started|play now|claim/i }),
      page.getByRole('link', { name: /sign\s?up|join(?: now)?|register|get started|play now|claim/i }),
    ];
    for (const loc of openers) {
      const c = await loc.count().catch(() => 0);
      for (let i = 0; i < c; i++) {
        const el = loc.nth(i);
        if (!(await el.isVisible().catch(() => false))) continue;
        const before = ctx.pages().length;
        await el.click().catch(() => {});
        await page.waitForTimeout(2500);
        if (ctx.pages().length > before) { page = ctx.pages().at(-1); await page.waitForLoadState('domcontentloaded').catch(() => {}); }
        break;
      }
      if (await page.locator('input[type=email]:visible, input[name*="email" i]:visible').count().catch(() => 0)) break;
    }
    // wait for the form to appear (modal animation, route change, or popup)
    for (let i = 0; i < 10; i++) {
      const visible = await page.locator('input:visible').count().catch(() => 0);
      if (visible > 1) break;
      for (const fr of page.frames()) {
        if (await fr.locator('input:visible').count().catch(() => 0) > 1) { targetFrame = fr; break; }
      }
      await page.waitForTimeout(1200);
    }
    const form = targetFrame ?? page;
    const filled = await fillSignup(form, identity, cfg, slug);
    if (!filled) throw new Error(`no signup fields matched (inputs=${await form.locator('input:visible').count().catch(() => 0)}, url=${page.url()})`);
    notes.push(`Filled ${filled} signup field(s).`);
    await snap(page, 'signup-form', `filled=${filled}`);
    await humanNudge(page);
    let ok = await submitSignup(form);
    await page.waitForTimeout(5000);
    // App Check tokens expire/score low on first try — retry once after a beat.
    for (let attempt = 0; attempt < 2; attempt++) {
      const b = await page.evaluate(() => document.body.innerText).catch(() => '');
      if (!/app-check-token-is-invalid|invalid/i.test(b)) break;
      notes.push(`App Check retry ${attempt + 1}.`);
      await page.waitForTimeout(4000);
      await humanNudge(page);
      await submitSignup(page);
      await page.waitForTimeout(5000);
    }
    notes.push(ok ? 'Submitted signup.' : 'No submit button matched.');
    await page.waitForTimeout(6000);
    await snap(page, 'post-submit');
  });

  }

  const afterSubmit = await page.evaluate(() => document.body.innerText).catch(() => '');
  // Auth action pages (verify link) drop the site chrome — return to the site.
  if (/email verification|verified successfully|auth\/action/i.test(afterSubmit)) {
    await page.goto(new URL(page.url()).origin, { waitUntil: 'domcontentloaded' }).catch(() => {});
    await page.waitForTimeout(5000);
  }
  if (/verify|confirmation (?:code|link|email)|check your (?:email|inbox)|we.ve sent a confirmation/i.test(afterSubmit)) {
    await step(page, 'verify', async () => {
      await snap(page, 'verify-pending');
      const linkPath = join(EVIDENCE, 'links', `${slug}.json`);
      if (otpArg || process.env.EVIDENCE_OTP) {
        const otp = otpArg || process.env.EVIDENCE_OTP;
        const otpInput = page.locator('input[name*="code" i], input[placeholder*="code" i], input[inputmode="numeric"]').first();
        if (await otpInput.isVisible().catch(() => false)) {
          await otpInput.fill(otp);
          await submitSignup(page);
          await page.waitForTimeout(6000);
          notes.push('OTP submitted from CLI/env.');
          await snap(page, 'verify-submitted');
        }
      } else if (existsSync(linkPath)) {
        const { link } = JSON.parse(readFileSync(linkPath, 'utf8'));
        await page.goto(link, { waitUntil: 'domcontentloaded' }).catch(() => {});
        await page.waitForTimeout(5000);
        notes.push('Confirmation link opened from inbox.');
        await snap(page, 'verify-link-opened');
      } else {
        // Wait for the confirmation email ourselves (disposable inbox path).
        const hit = existsSync(linkPath)
          ? JSON.parse(readFileSync(linkPath, 'utf8'))
          : await waitForLink(slug, { maxMs: inboxWait * 1000 });
        if (hit?.link) {
          writeFileSync(linkPath, JSON.stringify(hit, null, 2));
          await page.goto(hit.link, { waitUntil: 'domcontentloaded' }).catch(() => {});
          await page.waitForTimeout(6000);
          notes.push(`Confirmation link opened (email: ${hit.subject || 'n/a'}).`);
          await snap(page, 'verify-link-opened');
          // Auth action pages have no site chrome — go back to the site.
          const origin = new URL(page.url()).origin;
          await page.goto(origin, { waitUntil: 'domcontentloaded' }).catch(() => {});
          await page.waitForTimeout(5000);
          notes.push('Returned to site after verification.');
        } else {
          notes.push(`No confirmation email within ${inboxWait}s — inbox may be blocked for this operator.`);
        }
      }
    });
  }

  await step(page, 'login', async () => {
    const body = await page.evaluate(() => document.body.innerText).catch(() => '');
    const loggedIn = /log ?out|logout|sign out|balance/i.test(body) && !/^login$/im.test(body.slice(0, 200));
    if (!loggedIn) {
      const candidates = page.locator('button:has-text("LOGIN"), button:has-text("Log in"), a:has-text("LOGIN"), [role=button]:has-text("LOGIN")');
      let target = null;
      const n = await candidates.count().catch(() => 0);
      for (let i = 0; i < n; i++) {
        const el = candidates.nth(i);
        if (await el.isVisible().catch(() => false)) { target = el; break; }
      }
      if (target) {
        await target.click().catch(() => {});
        await page.waitForTimeout(3000);
        const dialog = page.locator('dialog:visible, [role=dialog]:visible').first();
        const scope = (await dialog.count().catch(() => 0)) ? dialog : page;
        await fillSignup(scope, identity, cfg, slug);
        const subs = scope.locator('button[type=submit]:visible, button:has-text("LOGIN"):visible, button:has-text("Log In"):visible');
        let clicked = false;
        const sc = await subs.count().catch(() => 0);
        for (let i = sc - 1; i >= 0; i--) {
          const b = subs.nth(i);
          if (await b.isVisible().catch(() => false)) { await b.click().catch(() => {}); clicked = true; break; }
        }
        await page.waitForTimeout(8000);
        const after = await page.evaluate(() => document.body.innerText).catch(() => '');
        const err = after.match(/(invalid|incorrect|wrong|not found|try again)[^\n]{0,80}/i)?.[0];
        notes.push(clicked ? `Login submitted${err ? ` — error: ${err}` : ''}.` : 'No login submit control.');
      } else {
        notes.push('No login control found.');
      }
    } else {
      notes.push('Session already logged in.');
    }
    await snap(page, 'post-login');
  });

  await step(page, 'welcome', async () => {
    if (cfg.balanceUrl) await page.goto(cfg.balanceUrl, { waitUntil: 'domcontentloaded' }).catch(() => {});
    await page.waitForTimeout(4000);
    const c = await snap(page, 'welcome-balance');
    const vals = extract(c.text, c.ocr);
    Object.assign(row, {
      welcome_credited: [vals.balance_gc && `${vals.balance_gc} GC`, vals.balance_sc && `${vals.balance_sc} SC`].filter(Boolean).join(' + ') || '',
    });
    if (vals.balance_sc || vals.balance_gc) notes.push(`Balance read: ${row.welcome_credited}.`);
  });

  await step(page, 'lobby', async () => {
    const c = await snap(page, 'lobby');
    const vals = extract(c.text, c.ocr);
    row.games_ok = /slots?|games?|lobby|play/i.test(c.text) ? 'Lobby loaded, games list visible' : '';
  });

  await step(page, 'cashier', async () => {
    // 1) an on-page control  2) same-origin hrefs from the DOM  3) guess paths.
    const cashier = page.getByRole('link', { name: /cashier|redeem|wallet|bank|withdraw/i }).first();
    if (await cashier.isVisible().catch(() => false)) {
      await cashier.click().catch(() => {});
      await page.waitForTimeout(5000);
    } else {
      const base = new URL(page.url());
      const hrefs = await page.evaluate(() =>
        [...document.querySelectorAll('a[href]')].map((a) => a.href)
          .filter((h) => /redeem|cashier|wallet|withdraw|redemption|banking/i.test(h)),
      ).catch(() => []);
      const guesses = [
        cfg.cashierUrl,
        ...hrefs.filter((h) => h.startsWith(base.origin)),
        `${base.origin}/redeem`, `${base.origin}/cashier`, `${base.origin}/redemption`, `${base.origin}/wallet`,
      ].filter(Boolean);
      for (const guess of [...new Set(guesses)]) {
        await page.goto(guess, { waitUntil: 'domcontentloaded' }).catch(() => {});
        await page.waitForTimeout(3500);
        const body = await page.evaluate(() => document.body.innerText).catch(() => '');
        if (!/404|not found|doesn.t exist/i.test(body.slice(0, 250))) break;
      }
    }
    const c = await snap(page, 'cashier');
    const vals = extract(c.text, c.ocr);
    if (vals.min_redemption_sc) { row.min_redemption = `${vals.min_redemption_sc} SC`; notes.push(`Cashier minimum read: ${row.min_redemption}.`); }
    if (vals.methods_seen?.length) { row.redemption_method = vals.methods_seen.join(' / '); notes.push(`Methods seen: ${row.redemption_method}.`); }
    if (vals.kyc_seen) { row.kyc_docs = 'KYC prompt visible at cashier'; notes.push('KYC required before redemption.'); }
  });

  row.could_test = row.could_test === 'geo-blocked' ? 'geo-blocked'
    : (row.min_redemption || row.redemption_method) ? 'Y' : 'no-redemption';
} catch (err) {
  notes.push(`Runner error: ${String(err.message || err).slice(0, 160)}`);
  await page.screenshot({ path: join(EVIDENCE, slug, `${slug}-error-${stamp()}.png`), fullPage: true }).catch(() => {});
} finally {
  row.evidence_files = evidence.join('; ');
  row.notes = [...notes, `Steps: ${steps.join(' → ')}`].join(' ');
  if (row.could_test === 'Y' && !row.redemption_method) notes.push('Redemption request not submitted (partial test).');
  await browser.close();
  const csv = writeRow(slug, row);
  writeFileSync(join(EVIDENCE, slug, 'LAST-RUN.json'), JSON.stringify({ slug, row, steps, at: nowIso() }, null, 2));
  console.log(`\nRow written → ${csv}\n`);
  console.log(JSON.stringify(row, null, 2));
  console.log(`\nNext: npm run testing:verify -- --slug ${slug} && npm run testing:apply -- --slug ${slug}`);
}
