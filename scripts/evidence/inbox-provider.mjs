/**
 * Disposable API inbox provider (mail.tm).
 *
 * Each brand gets its own address because operators reject duplicate signups.
 * Credentials are persisted per slug under evidence/inbox/<slug>.json so the
 * runner and the watcher agree on the same mailbox between invocations.
 *
 * Deliverability is the risk with disposable domains — every attempt is logged
 * to evidence/inbox/DELIVERABILITY.md so we can see which operators refuse to
 * mail them and switch those brands to a Gmail inbox later.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const API = 'https://api.mail.tm';
const DIR = join(process.cwd(), 'evidence', 'inbox');
const LOG = join(DIR, 'DELIVERABILITY.md');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(path, init = {}, token) {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(init.headers || {}),
    },
  });
  const body = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw new Error(`mail.tm ${path} ${res.status}: ${body?.detail || body?.message || ''}`);
  return body;
}

function credPath(slug) { return join(DIR, `${slug}.json`); }

/** Get or create the per-brand mailbox. */
export async function mailbox(slug) {
  mkdirSync(DIR, { recursive: true });
  const p = credPath(slug);
  if (existsSync(p)) {
    const saved = JSON.parse(readFileSync(p, 'utf8'));
    if (saved.address && saved.password) {
      const auth = await api('/token', { method: 'POST', body: JSON.stringify({ address: saved.address, password: saved.password }) })
        .catch(() => null);
      if (auth?.token) return { ...saved, token: auth.token };
    }
  }
  const domains = await api('/domains?page=1');
  const domain = domains['hydra:member']?.find((d) => d.isActive && !d.isPrivate)?.domain;
  if (!domain) throw new Error('mail.tm exposed no usable domain');
  const local = `sw-${slug}-${Date.now().toString(36).slice(-4)}`;
  const password = `Ev${Math.random().toString(36).slice(2, 12)}!9`;
  const address = `${local}@${domain}`;
  const acct = await api('/accounts', { method: 'POST', body: JSON.stringify({ address, password }) });
  const saved = { address, password, id: acct.id, domain, createdAt: new Date().toISOString() };
  writeFileSync(p, JSON.stringify(saved, null, 2));
  const auth = await api('/token', { method: 'POST', body: JSON.stringify({ address, password }) });
  return { ...saved, token: auth.token };
}

export async function addressFor(slug) {
  return (await mailbox(slug)).address;
}

/** Poll for a message matching a link pattern; returns the first usable URL. */
export async function waitForLink(slug, { maxMs = 240000, intervalMs = 5000 } = {}) {
  const box = await mailbox(slug);
  const deadline = Date.now() + maxMs;
  const NOISE = /(unsubscribe|privacy|terms|trustpilot|facebook|twitter|instagram|youtube|mail\.tm)/i;
  const clean = (u) => u.replace(/&amp;/g, '&').replace(/[.,)]+$/, '');
  while (Date.now() < deadline) {
    const list = await api('/messages?page=1', {}, box.token).catch(() => null);
    for (const msg of list?.['hydra:member'] || []) {
      if (!/verif|confirm|activ|welcome|account/i.test(msg.subject || '')) continue;
      const full = await api(`/messages/${msg.id}`, {}, box.token).catch(() => null);
      const text = `${full?.text || ''}\n${(full?.html || []).map((h) => h.value || h).join('\n')}`;
      const links = [...text.matchAll(/https?:\/\/[^\s"'<>)]+/g)]
        .map((m) => clean(m[0]))
        .filter((u) => !NOISE.test(u) && !/\.(jpe?g|png|gif|webp|svg)(\?|$)/i.test(u));
      const score = (u) => {
        let s = 0;
        if (/verif|confirm|activ|activat|token|magic/i.test(u)) s += 5;
        if (/\/api\/|\/auth\/|\/verify|\/confirm/i.test(u)) s += 3;
        if (/^https?:\/\/(?!static\.|cdn\.|assets\.)/i.test(u)) s += 2;
        if (u.length > 60) s += 1;
        return s;
      };
      const hit = links.sort((a, b) => score(b) - score(a))[0];
      if (hit) {
        log(slug, true, Date.now() - new Date(msg.createdAt).getTime(), msg.subject);
        return { link: hit, subject: msg.subject, at: new Date().toISOString() };
      }
    }
    await sleep(intervalMs);
  }
  log(slug, false, null, null);
  return null;
}

function log(slug, ok, latencyMs, subject) {
  if (!existsSync(LOG)) writeFileSync(LOG, '# Deliverability log (mail.tm)\n\n| Time | Brand | Arrived | Latency | Subject |\n|--|--|--|--|--|\n');
  const latency = latencyMs == null ? '—' : `${Math.round(latencyMs / 1000)}s`;
  writeFileSync(LOG, readFileSync(LOG, 'utf8') + `| ${new Date().toISOString()} | ${slug} | ${ok ? 'yes' : 'NO'} | ${latency} | ${(subject || '—').replace(/\|/g, '/')} |\n`);
}
