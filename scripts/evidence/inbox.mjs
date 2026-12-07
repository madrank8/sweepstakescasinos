/**
 * Inbox half of the evidence loop.
 *
 * Default provider: disposable mail.tm mailbox per brand (no setup). If IMAP
 * env vars are present and `--imap` is passed, the real mailbox is used
 * instead (higher deliverability for brands that reject disposable domains).
 *
 * Both paths write evidence/links/<slug>.json for the runner to open.
 *
 *   npm run evidence:inbox -- --slug crown-coins --wait 240
 *   npm run evidence:inbox -- --slug crown-coins --wait 240 --imap
 */
import { ImapFlow } from 'imapflow';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { waitForLink } from './inbox-provider.mjs';

const args = process.argv.slice(2);
const get = (k) => { const i = args.indexOf(`--${k}`); return i === -1 ? null : args[i + 1]; };
const flag = (k) => args.includes(`--${k}`);
const slug = get('slug');
const waitSec = Number(get('wait') || 180);

const ROOT = process.cwd();
const LINKS = join(ROOT, 'evidence', 'links');
mkdirSync(LINKS, { recursive: true });

if (!slug) { console.error('Usage: npm run evidence:inbox -- --slug <brand> [--wait 180] [--imap]'); process.exit(1); }

const identity = existsSync(join(ROOT, 'evidence/identity.json'))
  ? JSON.parse(readFileSync(join(ROOT, 'evidence/identity.json'), 'utf8'))
  : {};

let hit = null;

if (flag('imap')) {
  const address = (identity.email || '').replace('{slug}', slug);
  const { EVIDENCE_IMAP_HOST: host, EVIDENCE_IMAP_PORT: port, EVIDENCE_IMAP_USER: user, EVIDENCE_IMAP_PASS: pass } = process.env;
  if (!host || !user || !pass) { console.error('--imap needs EVIDENCE_IMAP_HOST/USER/PASS.'); process.exit(1); }
  const LINK_RE = /https?:\/\/[^\s"'<>)]+/g;
  const NOISE = /(unsubscribe|privacy|terms|trustpilot|facebook|twitter|instagram|youtube|mailto)/i;
  const deadline = Date.now() + waitSec * 1000;
  do {
    const client = new ImapFlow({ host, port: Number(port || 993), secure: true, auth: { user, pass }, logger: false });
    await client.connect();
    try {
      const lock = await client.getMailboxLock('INBOX');
      try {
        const since = new Date(Date.now() - 2 * 3600 * 1000);
        for await (const msg of client.fetch({ since }, { envelope: true, source: true })) {
          const to = (msg.envelope?.to || []).map((t) => t.address).join(',');
          if (address && !to.includes(address.split('@')[0])) continue;
          const text = msg.source?.toString('utf8') || '';
          const links = (text.match(LINK_RE) || []).map((u) => u.replace(/&amp;/g, '&')).filter((u) => !NOISE.test(u));
          const link = links.find((u) => /verif|confirm|activ|welcome|token/i.test(u)) || links[0];
          if (link) { hit = { link, subject: msg.envelope?.subject, at: new Date().toISOString() }; break; }
        }
      } finally { lock.release(); }
    } finally { await client.logout().catch(() => {}); }
    if (hit) break;
    if (Date.now() < deadline) await new Promise((r) => setTimeout(r, 10000));
  } while (Date.now() < deadline);
} else {
  hit = await waitForLink(slug, { maxMs: waitSec * 1000 });
}

if (!hit) { console.error(`No confirmation email for ${slug}.`); process.exit(2); }
writeFileSync(join(LINKS, `${slug}.json`), JSON.stringify(hit, null, 2));
console.log(`Link for ${slug}: ${hit.link}`);
