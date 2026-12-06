# KH Media Studio — mobile key admin

A single-page web admin for issuing **$10 lifetime** licence keys from a phone.
The layout is the same dashboard as KH Media Studio's desktop `/admin` page —
four counters, the generate form (*Sold package*, *Duration*, *How many*,
*Customer name*, *Hardware ID*, *No device ID*), and a *Newly generated* panel —
rebuilt mobile-first and behind `ADMIN_PASSWORD`.

Paste the customer's Device ID, tap **Generate**, copy the key, send it in
Telegram/Messenger. The customer pastes it into KH Media Studio and the app
unlocks — no server, no key file, no follow-up step.

![Phone preview](docs/preview-phone.png)

## Counters and history: stateless, on purpose

KH Media Studio activates **offline**, so no server anywhere can learn whether a
key was activated, on how many machines, or when it expires. That is why this
app has **no database**:

| Panel | Where the numbers come from | Shared between devices? |
|---|---|---|
| The four counters | keys issued **in this browser**, read from `localStorage` | no |
| *Newly generated* | the last batch, in memory | no |
| *Recent keys* | this browser's history, last 40 batches, `localStorage` | no |

So: if you generate on your phone and later open the app on a laptop, the laptop
starts at zero — the keys themselves are still valid, only the counters are
local. That is a deliberate trade: nothing to host, nothing to leak, nothing to
pay for, and the signing key is the only secret.

If you later want real, cross-device numbers (e.g. "how many of the 40 keys I
sold were actually activated"), that needs a database **plus** a reporting step:

1. add a store (Vercel Postgres / KV / Upstash) and write one row per issued key
   in `app/api/issue/route.ts` — that alone gives you accurate *issued* counts;
2. *activated* counts additionally need the desktop app to call a
   `POST /api/claim` endpoint on first activation (that is a change to
   KH Media Studio itself, and it makes activation need the internet once).

Until then, treat the counters as "keys I made from this phone", and keep the
history list as your ledger (it survives reloads, not reinstall).

## How the key works (and why this admin is enough)

KH Media Studio verifies keys **offline**. A key is `VSPX-…` =
`base64url(payload ‖ Ed25519 signature)`, where the payload carries the plan
(`unlimited` = never expires), an optional Device ID and a 4-byte serial. The
app validates the signature against an Ed25519 **public** key compiled into the
build (`services/license_public_key.py`), and checks that the Device ID inside
the key matches the machine.

So minting needs **only the private key** — no database, no call to the desktop
app, nothing that has to run on your laptop. That private key never leaves the
server environment:

- it is read from `LICENSE_SIGNING_KEY` at request time,
- the browser never receives it (the API returns just the finished key),
- `*.pem` and `.env*` are git-ignored.

If the configured private key does not belong to the public key shipped in the
app, `/api/issue` refuses to mint — a key that would not activate is never
handed out.

## Environment variables

| Name | Required | What it is |
|---|---|---|
| `ADMIN_PASSWORD` | yes | Password for the phone UI. Long and random. |
| `LICENSE_SIGNING_KEY` | yes | Ed25519 private key PEM (real newlines, `\n`-escaped, or base64 of the PEM file). |
| `LICENSE_PUBLIC_KEY` | optional | base64 raw public key to pin against. Defaults to the KH Media Studio key. |

See `.env.example`. Rotating the signing key means every customer must install
a new build, so keep the PEM backed up somewhere safe.

## Run locally

```bash
npm install
cp .env.example .env.local   # then fill in both values
npm run dev                  # http://localhost:3000
```

Open `/api/health` to confirm the deployment is armed:
`{ "ok": true, "ready": true, "passwordConfigured": true, "signingKey": "ok" }`.

## Deploy (Vercel — easiest for phone use)

1. Push this folder to GitHub (commands below).
2. Vercel → **Add New… → Project → Import** the repo.
3. **Settings → Environment Variables**: add `ADMIN_PASSWORD` and
   `LICENSE_SIGNING_KEY` (Production + Preview), then **Redeploy**.
4. Open the Vercel URL on your phone → add it to the home screen.

Netlify, Railway, Render and any Node host work the same way (`npm run build`,
`npm start`, same env vars).

## Push to GitHub

```bash
cd D:\AI\kh-media-admin
git init -b main
git add .
git commit -m "Mobile key admin for KH Media Studio ($10 lifetime)"
git remote add origin https://github.com/<your-account>/kh-media-admin.git
git push -u origin main
```

Before the first push, confirm nothing secret is staged:

```bash
git status --short
git ls-files | grep -E "\.env|\.pem" || echo "no secrets staged"
```

## Using it from the phone

1. Unlock with `ADMIN_PASSWORD` (kept in the browser tab only).
2. **Sold package** is fixed to `$10 — Lifetime access`; **Duration** defaults to
   Lifetime (`unlimited`) and can be narrowed to `1y / 3m / 1m / 2w / 1w` or a
   custom token such as `10d`, `90d`, `6m`, `2y`. The token travels inside the
   signed payload, so the app knows the length without asking a server.
3. **How many** mints a batch (1–20) in one tap; every key gets its own serial.
4. **Customer name** is copied into the message — it is never sent anywhere else.
5. **No device ID is on by default** — press Generate and the key works on whichever
   computer enters it first, so one tap is enough. For a locked key, untick it and
   paste the customer's Device ID (`HWID-XXXX-XXXX-XXXX`, auto-formatted; **Paste
   device ID** reads it from the clipboard and unticks the box for you).
6. **Generate** → **Copy Key**, **Copy Message** (already contains plan, device
   ID and the 3 activation steps in English and Khmer), **Copy Device ID**, or
   **Send** to WhatsApp.
7. Recent keys stay in this browser's local storage for quick re-copying.

## Layout

```
app/page.tsx              mobile UI: counters, generate form, newly generated, history
app/api/issue/route.ts    POST: password → HWID → duration → sign batch → JSON
app/api/health/route.ts   deployment readiness, no secrets
lib/license.ts            payload packing + Ed25519 signing (ports signed_keys.py)
```

`lib/license.ts` mirrors `vocalstudio-backend/services/signed_keys.py` byte for
byte: version `1`, flags `0x01` (HWID), duration token (`unlimited`, `30d`, …),
12-symbol HWID packed into 8 bytes, 64-byte Ed25519 signature, unpadded base64url.

`POST /api/issue` body: `{ password, hwid?, noDeviceId?, kind?, count?, customer? }`.
Answers `200 { ok, keys[], message, duration }`, `401` wrong password, `422` bad
device id / duration, `429` throttled, `500` not configured / key mismatch.
