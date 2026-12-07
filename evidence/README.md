# Evidence runner — automated first-party testing

This replaces a paid human tester. The runner drives real Chrome on this
machine's residential IP, signs up, verifies through a real inbox, logs in,
walks the cashier, and captures proof at every step. It writes the CSV row from
what it actually saw.

**It does not invent anything.** If it cannot reach a step, the row records
`geo-blocked` / `no-redemption` with the reason in `notes`.

## Setup (once)

1. **Identity** — `cp evidence/identity.example.json evidence/identity.json` and
   fill real name/DOB/ZIP/state. Leave `email` as the `{slug}` template.
2. **Browsers** — `npx playwright install chromium` (only if the cache is empty).

No inbox setup is required by default: each brand gets its own disposable
mail.tm mailbox (`evidence/inbox/<slug>.json`, gitignored). Real signup
deliverability is logged per attempt to `evidence/inbox/DELIVERABILITY.md` — if
an operator refuses disposable domains, pass `--email` with a Gmail plus-address
and `--imap` on the watcher instead.

## Per brand

Recommended (real Chrome over CDP — passes Firebase App Check):

```bash
npm run evidence:chrome                                        # starts Chrome, keep it running
npm run evidence:capture -- --slug crown-coins --attach        # full run, waits for the email itself
```

Playwright-launched fallback (works for operators without App Check):

```bash
npm run evidence:bootstrap                                   # entry URLs from reviews (once)
npm run evidence:capture -- --slug crown-coins --headful     # full run, waits for the email itself
npm run evidence:status
npm run testing:verify -- --slug crown-coins
npm run testing:apply   -- --slug crown-coins
```

Resuming an existing account (already signed up, no duplicate wanted):

```bash
npm run evidence:capture -- --slug crown-coins --headful --resume
```

Useful flags: `--state XX` (state override), `--inbox-wait 300`, `--otp 123456`
(code-based operators), `--email you+x@gmail.com`, `--proxy http://…`.

Per-brand overrides live in `evidence/config/<slug>.json`:
`{"entry": "...", "signupUrl": "...", "cashierUrl": "...", "fields": {"email": "email"}}`.

## Player-report layer (no accounts needed)

Real player threads and Trustpilot reviews, harvested with permalinks and dates.
Never labelled as our own test — it's the "player-reported" tier that sits under
your measured data and keeps a page useful when a run only gets partway.

```bash
npm run evidence:research -- --slug crown-coins        # PullPush + Jina → dossier
npm run evidence:reports-apply -- --slug crown-coins   # insert "What players report"
npm run evidence:research-all                          # all brands, skips existing
```

Both upstreams block plain fetches, so the harvester uses the PullPush Reddit
mirror and the Jina reader proxy. Quotes keep `rel="nofollow noopener"` and an
explicit "player-reported, not our test" disclaimer.

## Competitor & operator fact database

Scrapes the third-party review pages our reviews already cite (plus the
operator's own domain), distils them into **fact rows** — `{field, value,
quote, source, url, fetchedAt}` — per brand, and renders a cross-checked
"At a glance" table on the review. Where sources disagree, the disagreement is
the content: every cell links to where it was found.

```bash
npm run evidence:scan -- --slug crown-coins        # sources → facts
npm run evidence:facts-apply -- --slug crown-coins # facts → page block
npm run evidence:scan-all                          # all brands
```

Fields: welcome bonus, minimum redemption, payout-speed claims, redemption
methods. The block also shows the player-reported median and our own measured
row when one exists. Third-party pages that cover several brands only count
sentences that actually name the brand; bonus/minimum boxes may rely on the
page header naming it.

## What gets captured

`evidence/<slug>/<slug>-<step>-<id>-<YYYYMMDD>.png` — viewport **and** full page,
with an ISO timestamp burned into the pixels, plus `.txt` DOM and `.ocr.txt`
dumps. `evidence/<slug>/CAPTURE-LOG.md` indexes them.

Browser profiles persist per brand under `evidence/sessions/<slug>-profile/`
(Firebase auth lives in IndexedDB, which `storageState` cannot carry).

## Honesty boundaries

- `could_test=Y` means the cashier was really reached and its minimum / method
  list recorded — **not** that money moved. Requesting the redemption and timing
  the payout still needs a funded account; the runner flags that in `notes`.
- Email verification is a real inbox round-trip on a real address.

## Known environment notes

- Firebase App Check (`auth/firebase-app-check-token-is-invalid`) rejects
  bundled Chromium even headful. Prefer `evidence:chrome` + `--attach`: a real
  Chrome process with its own persistent profile has no automation surface.
  The runner also types at human speed, nudges the pointer, and retries the
  submit once for token refresh.
- The Gemified tracking links currently 302 to `google.com`; the runner reads
  the operator domain from `evidence/config/` instead.
- **IP matters more than geography.** Crown Coins' App Check endpoint sits
  behind Cloudflare bot management: cheap/free VPN ranges get a 403 there and
  every signup dies with `app-check-token-is-invalid`. A clean residential IP
  (VPN off) works. Only use a VPN/`--proxy` when a brand is state-gated, and
  prefer a residential exit.
