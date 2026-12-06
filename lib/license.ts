/**
 * Signed licence keys — the same bytes KH Media Studio verifies.
 *
 * Reference implementation: `vocalstudio-backend/services/signed_keys.py`.
 * A key is `VSPX-` + base64url(payload || ed25519_signature(payload)), with
 *
 *   payload = [version=1][flags][len(kind)] + kind + serial(4) [+ hwid(8)] [+ quota(4)]
 *   flags   = 0x01 hwid present, 0x02 quota present
 *
 * `kind` is the canonical duration token, `unlimited` for the lifetime plan.
 * The HWID is 12 symbols of a 32-letter alphabet packed into 8 bytes, so a key
 * stays short enough to paste into a chat message.
 *
 * The desktop app verifies the signature against the public key compiled into
 * the build (services/license_public_key.py) — no server, no database. That is
 * why this admin only needs the private key to mint a working key.
 */

import {
  createPrivateKey,
  createPublicKey,
  randomBytes,
  sign as edSign,
  timingSafeEqual,
  type KeyObject,
} from "node:crypto";

export const KEY_PREFIX = "VSPX-";
export const KEY_VERSION = 1;
const FLAG_HWID = 0x01;

/** 32 symbols, 5 bits each: 12 symbols = 60 bits = 8 bytes. */
export const HWID_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** Duration token the desktop app maps to "never expires". */
export const LIFETIME_TOKEN = "unlimited";

/**
 * The durations the app understands, in the order the admin lists them.
 * Every token is one `normalize_type()` accepts on the Python side, and none is
 * longer than the 12 characters a signed payload can carry.
 */
export const DURATION_OPTIONS = [
  { token: "unlimited", label: "Lifetime — never expires", labelKm: "ប្រើបានរហូត" },
  { token: "1y", label: "1 year", labelKm: "១ ឆ្នាំ" },
  { token: "3m", label: "3 months", labelKm: "៣ ខែ" },
  { token: "1m", label: "1 month", labelKm: "១ ខែ" },
  { token: "2w", label: "2 weeks", labelKm: "២ សប្តាហ៍" },
  { token: "1w", label: "1 week", labelKm: "១ សប្តាហ៍" },
] as const;

const CUSTOM_KIND = /^(\d{1,4})(d|w|m|y)$/;

/** A token we are willing to sign, or null when it is not a duration. */
export function canonicalKind(raw: string): string | null {
  const token = String(raw || "").trim().toLowerCase();
  if (!token || token.length > 12) return null;
  if (DURATION_OPTIONS.some((option) => option.token === token)) return token;
  return CUSTOM_KIND.test(token) ? token : null;
}

/** Human label for a token, used on the issued-key cards. */
export function durationLabel(token: string): string {
  const preset = DURATION_OPTIONS.find((option) => option.token === token);
  if (preset) return preset.label;
  const match = CUSTOM_KIND.exec(token);
  if (!match) return token;
  const unit = { d: "day", w: "week", m: "month", y: "year" }[match[2] as "d" | "w" | "m" | "y"];
  const count = Number(match[1]);
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

/**
 * Ed25519 public key compiled into KH Media Studio
 * (`services/license_public_key.py`). Used only to refuse to hand out keys the
 * app would reject — it is public, safe to keep in the repo.
 */
export const DEFAULT_PUBLIC_KEY_B64 = "YAJhrRLtFwys0yMzGFyUX0rYkcdLiDsHSUQvvQsfksY=";

export const PLAN = {
  name: "Lifetime access",
  nameKm: "ប្រើបានរហូត",
  priceUsd: 10,
  priceKhr: 40000,
  token: LIFETIME_TOKEN,
} as const;

/** `hwid-XXXX-XXXX-XXXX`, lower case, spaces or stray dashes -> canonical HWID. */
export function normalizeHwid(input: string): string | null {
  const digits = String(input || "")
    .toUpperCase()
    .replace(/^HWID-?/, "")
    .replace(/[^A-Z0-9]/g, "");
  if (digits.length !== 12) return null;
  for (const ch of digits) {
    if (!HWID_ALPHABET.includes(ch)) return null;
  }
  return `HWID-${digits.slice(0, 4)}-${digits.slice(4, 8)}-${digits.slice(8, 12)}`;
}

/** 12 alphabet symbols -> 60 bits -> 8 bytes, big-endian (top 4 bits unused). */
export function packHwid(hwid: string): Buffer {
  const digits = hwid.replace(/^HWID-?/, "").replace(/-/g, "");
  if (digits.length !== 12) throw new Error("hwid must have 12 symbols");
  let value = 0n;
  for (const ch of digits) {
    const index = HWID_ALPHABET.indexOf(ch);
    if (index < 0) throw new Error(`hwid contains ${ch}`);
    value = (value << 5n) | BigInt(index);
  }
  const out = Buffer.alloc(8);
  out.writeBigUInt64BE(value);
  return out;
}

/** base64url without padding — what the app's `_b64url` produces. */
export function base64url(data: Buffer): string {
  return data.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function buildPayload(kind: string, hwid: string, serial: Buffer): Buffer {
  const token = Buffer.from(kind.trim().toLowerCase(), "ascii");
  if (token.length === 0 || token.length > 12) {
    throw new Error("duration token must be 1..12 characters");
  }
  const flags = hwid ? FLAG_HWID : 0;
  return Buffer.concat([
    Buffer.from([KEY_VERSION, flags, token.length]),
    token,
    serial,
    hwid ? packHwid(hwid) : Buffer.alloc(0),
  ]);
}

export type SigningKey = {
  /** Ed25519 private key. */
  key: KeyObject;
  /** base64 of the raw public half, for the safety check. */
  publicKeyB64: string;
};

/**
 * Read the PEM from an environment variable.
 *
 * Accepts the three shapes people actually paste into a dashboard:
 *   1. PEM with real newlines
 *   2. PEM with literal `\n` escapes (one long line)
 *   3. base64 of the whole PEM file
 */
export function parsePem(raw: string | undefined): string | null {
  let value = String(raw || "").trim().replace(/^["']|["']$/g, "");
  if (!value) return null;
  if (!value.includes("BEGIN")) {
    try {
      value = Buffer.from(value, "base64").toString("utf8");
    } catch {
      return null;
    }
  }
  if (!value.includes("BEGIN")) return null;
  return value.replace(/\\n/g, "\n");
}

export function loadSigningKey(raw: string | undefined): SigningKey {
  const pem = parsePem(raw);
  if (!pem) throw new Error("LICENSE_SIGNING_KEY is not set");
  let key: KeyObject;
  try {
    key = createPrivateKey({ key: pem, format: "pem" });
  } catch {
    throw new Error("LICENSE_SIGNING_KEY is not a readable Ed25519 private key");
  }
  if (key.asymmetricKeyType !== "ed25519") {
    throw new Error(`LICENSE_SIGNING_KEY is ${key.asymmetricKeyType}, expected ed25519`);
  }
  const jwk = createPublicKey(key).export({ format: "jwk" });
  const publicKeyB64 = Buffer.from(String(jwk.x || ""), "base64url").toString("base64");
  return { key, publicKeyB64 };
}

/** Mint one key: `VSPX-…`, valid forever, optionally bound to a device. */
export function issueLicenseKey(options: {
  signing: SigningKey;
  hwid?: string;
  kind?: string;
  serial?: Buffer;
}): string {
  const kind = options.kind ?? LIFETIME_TOKEN;
  const payload = buildPayload(kind, options.hwid ?? "", options.serial ?? randomSerial());
  // Ed25519 over the exact payload bytes — same call the Python side makes.
  const signature = edSign(null, payload, options.signing.key);
  return KEY_PREFIX + base64url(Buffer.concat([payload, signature]));
}

export function randomSerial(): Buffer {
  // 4 random bytes, like `secrets.token_bytes(4)` on the Python side.
  return randomBytes(4);
}

/** Constant-time compare for the admin password. */
export function passwordMatches(given: string, expected: string): boolean {
  if (!expected) return false;
  const a = Buffer.from(String(given || ""), "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) {
    // Still burn a comparison so the timing does not reveal the length.
    timingSafeEqual(b, b);
    return false;
  }
  return timingSafeEqual(a, b);
}

/** The message to paste into Telegram / Messenger. */
export function activationMessage(opts: {
  key: string;
  hwid: string;
  note?: string;
  duration?: string;
  /** Omitted for anything that is not the $10 lifetime plan. */
  priceUsd?: number;
}): string {
  const lines = [
    "KH Media Studio — licence / អាជ្ញាបណ្ណ",
    `Plan / គម្រោង: ${opts.duration || "Lifetime"}${
      opts.priceUsd ? ` — $${opts.priceUsd}` : ""
    }`,
  ];
  if (opts.note) lines.push(`Customer / អតិថិជន: ${opts.note}`);
  lines.push(
    opts.hwid
      ? `Device ID / លេខឧបករណ៍: ${opts.hwid}`
      : "Device ID / លេខឧបករណ៍: not bound — activates on the first computer that uses it"
  );
  const many = opts.key.includes("\n");
  lines.push(
    many ? `Keys / កូដ:\n${opts.key}` : `Key / កូដ: ${opts.key}`,
    "",
    "1) Open KH Media Studio / បើកកម្មវិធី",
    "2) Tap “I already have a licence key” / ចុច «ខ្ញុំមានកូដអាជ្ញាបណ្ណរួចហើយ»",
    "3) Paste the key and activate / បិទភ្ជាប់កូដ ហើយធ្វើឱ្យសកម្ម",
    "",
    "The key is verified offline, so no internet is needed to activate / កូដត្រូវផ្ទៀងផ្ទាត់នៅក្នុងកម្មវិធីផ្ទាល់។"
  );
  return lines.join("\n");
}
