/**
 * POST /api/issue — mint $10 lifetime licence keys (optionally a batch).
 *
 * Body: {
 *   password,
 *   hwid?,          optional; required unless noDeviceId is true
 *   noDeviceId?,    true → the key is not bound to any machine
 *   kind?,          duration token: "unlimited" (default) or 1y/3m/1m/2w/1w/10d…
 *   count?,         1..20 keys per request
 *   customer?       free-text note, kept in the browser only
 * }
 *
 * 200: { ok, keys: [{ key, hwid, kind, duration }], message, plan }
 * 401: wrong admin password        422: bad device id / duration / count
 * 429: too many attempts           500: deployment is not configured
 *
 * Nothing is stored: a key is signed and returned. The server never learns
 * whether the customer later activates it, which is why the app needs no
 * database to issue keys at all.
 */

import { NextResponse } from "next/server";
import {
  DEFAULT_PUBLIC_KEY_B64,
  PLAN,
  activationMessage,
  canonicalKind,
  durationLabel,
  issueLicenseKey,
  loadSigningKey,
  normalizeHwid,
  passwordMatches,
} from "@/lib/license";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Very small in-memory brake; serverless instances are short-lived anyway. */
const attempts = new Map<string, { count: number; first: number }>();
const WINDOW_MS = 60_000;
const MAX_ATTEMPTS = 20;
const MAX_KEYS = 20;

function throttled(ip: string): boolean {
  const now = Date.now();
  const entry = attempts.get(ip);
  if (!entry || now - entry.first > WINDOW_MS) {
    attempts.set(ip, { count: 1, first: now });
    return false;
  }
  entry.count += 1;
  return entry.count > MAX_ATTEMPTS;
}

function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for") || "";
  return forwarded.split(",")[0].trim() || request.headers.get("x-real-ip") || "local";
}

const fail = (status: number, error: string, detail: string) =>
  NextResponse.json({ error, detail }, { status });

export async function POST(request: Request) {
  if (throttled(clientIp(request))) {
    return fail(429, "too-many-requests", "Too many attempts. Wait a minute.");
  }

  let body: {
    password?: unknown;
    hwid?: unknown;
    noDeviceId?: unknown;
    kind?: unknown;
    count?: unknown;
    customer?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return fail(400, "bad-request", "The request body is not JSON.");
  }

  const expectedPassword = process.env.ADMIN_PASSWORD || "";
  if (!expectedPassword) {
    return fail(
      500,
      "not-configured",
      "ADMIN_PASSWORD is not set on the server. Add it in your hosting dashboard."
    );
  }
  if (!passwordMatches(String(body.password ?? ""), expectedPassword)) {
    return fail(401, "wrong-password", "Wrong admin password.");
  }

  const deviceFree = Boolean(body.noDeviceId);
  let hwid = "";
  if (!deviceFree) {
    const normalized = normalizeHwid(String(body.hwid ?? ""));
    if (!normalized) {
      return fail(
        422,
        "bad-hwid",
        "Device ID must be 12 symbols, like HWID-ABCD-EFGH-JKLM. Tick “No device ID” to issue a key that is not bound."
      );
    }
    hwid = normalized;
  }

  const kind = canonicalKind(String(body.kind ?? PLAN.token));
  if (!kind) {
    return fail(
      422,
      "bad-duration",
      "Duration must be one of unlimited, 1y, 3m, 1m, 2w, 1w, or a token like 10d / 90d."
    );
  }

  const count = Math.max(1, Math.min(MAX_KEYS, Math.trunc(Number(body.count ?? 1)) || 1));

  let signing;
  try {
    signing = loadSigningKey(process.env.LICENSE_SIGNING_KEY);
  } catch (error) {
    return fail(
      500,
      "not-configured",
      `${
        error instanceof Error ? error.message : "LICENSE_SIGNING_KEY is not usable."
      }. Add the Ed25519 private key as LICENSE_SIGNING_KEY.`
    );
  }

  // Never hand out a key the app cannot verify: the private key must belong to
  // the public key compiled into the current build.
  const expectedPublicKey = (process.env.LICENSE_PUBLIC_KEY || DEFAULT_PUBLIC_KEY_B64).trim();
  if (signing.publicKeyB64 !== expectedPublicKey) {
    return fail(
      500,
      "key-mismatch",
      "This signing key does not match the public key in KH Media Studio. Keys minted with it would not activate."
    );
  }

  const customer = String(body.customer ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .trim()
    .slice(0, 60);

  const planWording = kind === "unlimited" ? "Lifetime access" : durationLabel(kind);

  const keys = Array.from({ length: count }, () => ({
    key: issueLicenseKey({ signing, hwid, kind }),
    hwid,
    kind,
    duration: durationLabel(kind),
  }));

  return NextResponse.json({
    ok: true,
    keys,
    hwid,
    kind,
    duration: durationLabel(kind),
    customer,
    plan: {
      name: PLAN.name,
      nameKm: PLAN.nameKm,
      priceUsd: PLAN.priceUsd,
      priceKhr: PLAN.priceKhr,
    },
    message: activationMessage({
      key: keys.map((entry) => entry.key).join("\n"),
      hwid,
      note: customer,
      duration: planWording,
      priceUsd: kind === "unlimited" ? PLAN.priceUsd : undefined,
    }),
  });
}
