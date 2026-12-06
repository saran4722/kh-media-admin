/**
 * GET /api/health — deployment sanity check with no secrets in the answer.
 *
 * `ready` is false until both ADMIN_PASSWORD and a usable signing key are set,
 * which is what a fresh Vercel project looks like before the env vars are added.
 */

import { NextResponse } from "next/server";
import { DEFAULT_PUBLIC_KEY_B64, loadSigningKey } from "@/lib/license";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const hasPassword = Boolean(process.env.ADMIN_PASSWORD);
  let keyState: "missing" | "invalid" | "ok" | "mismatch" = "missing";
  try {
    const signing = loadSigningKey(process.env.LICENSE_SIGNING_KEY);
    const expected = (process.env.LICENSE_PUBLIC_KEY || DEFAULT_PUBLIC_KEY_B64).trim();
    keyState = signing.publicKeyB64 === expected ? "ok" : "mismatch";
  } catch (error) {
    keyState = process.env.LICENSE_SIGNING_KEY ? "invalid" : "missing";
    void error;
  }

  return NextResponse.json(
    {
      ok: true,
      ready: hasPassword && keyState === "ok",
      passwordConfigured: hasPassword,
      signingKey: keyState,
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
