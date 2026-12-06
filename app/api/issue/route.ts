/**
 * POST /api/issue — mint one $10 lifetime licence key.
 *
 * Body: { password, hwid, note? }
 * 200:  { ok: true, key, hwid, note, message, plan }
 * 401:  wrong admin password
 * 422:  the device id is not a valid HWID
 * 500:  the deployment is missing its signing key
 *
 * Every secret stays on the server: the browser never sees the private key,
 * and the response only ever contains the finished key text.
 */

import { NextResponse } from "next/server";
import {
  DEFAULT_PUBLIC_KEY_B64,
  PLAN,
  activationMessage,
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

export async function POST(request: Request) {
  const ip = clientIp(request);
  if (throttled(ip)) {
    return NextResponse.json(
      { error: "too-many-requests", detail: "Too many attempts. Wait a minute." },
      { status: 429 }
    );
  }

  let body: { password?: unknown; hwid?: unknown; note?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "bad-request" }, { status: 400 });
  }

  const expectedPassword = process.env.ADMIN_PASSWORD || "";
  if (!expectedPassword) {
    return NextResponse.json(
      {
        error: "not-configured",
        detail: "ADMIN_PASSWORD is not set on the server. Add it in your hosting dashboard.",
      },
      { status: 500 }
    );
  }
  if (!passwordMatches(String(body.password ?? ""), expectedPassword)) {
    return NextResponse.json(
      { error: "wrong-password", detail: "Wrong admin password." },
      { status: 401 }
    );
  }

  const hwid = normalizeHwid(String(body.hwid ?? ""));
  if (!hwid) {
    return NextResponse.json(
      {
        error: "bad-hwid",
        detail: "Device ID must be 12 symbols, like HWID-ABCD-EFGH-JKLM.",
      },
      { status: 422 }
    );
  }

  const note = String(body.note ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .trim()
    .slice(0, 60);

  let signing;
  try {
    signing = loadSigningKey(process.env.LICENSE_SIGNING_KEY);
  } catch (error) {
    return NextResponse.json(
      {
        error: "not-configured",
        detail:
          error instanceof Error
            ? `${error.message}. Add the Ed25519 private key as LICENSE_SIGNING_KEY.`
            : "LICENSE_SIGNING_KEY is not usable.",
      },
      { status: 500 }
    );
  }

  // Refuse to hand out a key the app cannot verify: the private key must belong
  // to the public key compiled into the current build.
  const expectedPublicKey = (process.env.LICENSE_PUBLIC_KEY || DEFAULT_PUBLIC_KEY_B64).trim();
  if (signing.publicKeyB64 !== expectedPublicKey) {
    return NextResponse.json(
      {
        error: "key-mismatch",
        detail:
          "This signing key does not match the public key in KH Media Studio. Keys minted with it would not activate.",
      },
      { status: 500 }
    );
  }

  const key = issueLicenseKey({ signing, hwid, kind: PLAN.token });

  return NextResponse.json({
    ok: true,
    key,
    hwid,
    note,
    plan: {
      name: PLAN.name,
      nameKm: PLAN.nameKm,
      priceUsd: PLAN.priceUsd,
      priceKhr: PLAN.priceKhr,
      duration: "lifetime",
    },
    message: activationMessage({ key, hwid, note }),
  });
}
