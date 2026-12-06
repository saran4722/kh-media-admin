# KH Media Studio — mobile key admin

A single-page web admin for issuing **$10 lifetime** licence keys from a phone.
Paste the customer's Device ID, tap **Generate**, copy the key, send it in
Telegram/Messenger. The customer pastes it into KH Media Studio and the app
unlocks — no server, no key file, no follow-up step.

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
2. Paste the customer's Device ID (`HWID-XXXX-XXXX-XXXX`) — the field formats it
   automatically; **Paste** reads it from the clipboard.
3. Optionally add a customer note.
4. **Generate Key ($10 Lifetime)** → **Copy Key** or **Copy Message** (the
   message already contains the device ID and the 3 activation steps, in English
   and Khmer).
5. Recent keys stay in this browser's local storage for quick re-copying.

## Layout

```
app/page.tsx              mobile UI (password gate, HWID, generate, copy)
app/api/issue/route.ts    POST: password check → HWID check → sign → JSON
app/api/health/route.ts   deployment readiness, no secrets
lib/license.ts            payload packing + Ed25519 signing (ports signed_keys.py)
```

`lib/license.ts` mirrors `vocalstudio-backend/services/signed_keys.py` byte for
byte: version `1`, flags `0x01` (HWID), key token `unlimited`, 12-symbol HWID
packed into 8 bytes, 64-byte Ed25519 signature, unpadded base64url.
