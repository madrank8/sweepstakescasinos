/** Print the current egress IP + country verdict (two independent lookups). */
const sources = ['https://ipwho.is/', 'https://api.country.is/'];
const results = await Promise.all(
  sources.map(async (u) => {
    const r = await fetch(u).catch(() => null);
    if (!r?.ok) return null;
    const j = await r.json().catch(() => null);
    return { ip: j?.ip, cc: j?.country_code || j?.country, city: j?.city, region: j?.region };
  }),
);
const live = results.filter((r) => r?.cc);
if (!live.length) { console.log('egress check failed (offline or blocked)'); process.exit(2); }
for (const r of live) console.log(`${r.ip}  ${r.cc}  ${r.region || ''} ${r.city || ''}`);
const us = live.filter((r) => r.cc === 'US').length;
if (us < Math.ceil(live.length / 2)) { console.log('NOT US — fine for FL-eligible brands; only use a US exit for state-gated ones.'); process.exit(0); }
console.log(us === live.length ? 'US egress OK' : 'US egress (lookups disagree) — proceed with care');
