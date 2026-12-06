"use client";

/**
 * Phone-first key admin.
 *
 * One screen, top to bottom: the password gate, the device id, one big Generate
 * button, then the key with its copy buttons. Everything fits a 360px-wide
 * phone and every target is at least 44px tall, so it works one-handed while
 * away from the laptop.
 *
 * The page never holds a secret: the password is checked by /api/issue, and the
 * Ed25519 signing key lives only in the server environment.
 */

import { useCallback, useEffect, useMemo, useState } from "react";

type IssuedKey = {
  key: string;
  hwid: string;
  note: string;
  message: string;
  at: number;
};

const PASSWORD_STORAGE = "khm-admin-password";
const HISTORY_STORAGE = "khm-admin-history";
const HISTORY_MAX = 8;

/** Anything that is 12 HWID symbols, whatever the user typed around them. */
function formatHwid(raw: string): string {
  const digits = raw
    .toUpperCase()
    .replace(/^HWID-?/, "")
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 12);
  return digits.replace(/(.{4})(?=.)/g, "$1-");
}

function fullHwid(digits: string): string {
  const clean = digits.replace(/[^A-Z0-9]/g, "");
  if (clean.length !== 12) return "";
  return `HWID-${clean.slice(0, 4)}-${clean.slice(4, 8)}-${clean.slice(8, 12)}`;
}

async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    // Old browsers / refused permissions: fall back to a hidden textarea.
    try {
      const area = document.createElement("textarea");
      area.value = value;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

export default function AdminPage() {
  const [password, setPassword] = useState("");
  const [unlocked, setUnlocked] = useState(false);
  const [hwidDigits, setHwidDigits] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [result, setResult] = useState<IssuedKey | null>(null);
  const [history, setHistory] = useState<IssuedKey[]>([]);
  const [copied, setCopied] = useState<"" | "key" | "message" | "hwid">("");

  const hwid = useMemo(() => fullHwid(hwidDigits), [hwidDigits]);
  // `fullHwid` returns "" unless the 12 symbols are complete, so a truthy
  // value is exactly "a usable device id".
  const canGenerate = Boolean(hwid) && !busy;

  // Restore the password and the recent list on this phone.
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(PASSWORD_STORAGE) || "";
      if (saved) {
        setPassword(saved);
        setUnlocked(true);
      }
      const raw = localStorage.getItem(HISTORY_STORAGE);
      if (raw) {
        const parsed = JSON.parse(raw) as IssuedKey[];
        if (Array.isArray(parsed)) setHistory(parsed.slice(0, HISTORY_MAX));
      }
    } catch {
      /* private mode: start empty */
    }
  }, []);

  const remember = useCallback((entry: IssuedKey) => {
    setHistory((current) => {
      const next = [entry, ...current].slice(0, HISTORY_MAX);
      try {
        localStorage.setItem(HISTORY_STORAGE, JSON.stringify(next));
      } catch {
        /* storage full/blocked: the current key is still on screen */
      }
      return next;
    });
  }, []);

  const flashCopied = (what: "key" | "message" | "hwid") => {
    setCopied(what);
    window.setTimeout(() => setCopied(""), 1600);
  };

  const generate = async () => {
    if (!canGenerate) return;
    setBusy(true);
    setError("");
    setStatus("");
    setResult(null);
    try {
      const response = await fetch("/api/issue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password, hwid, note: note.trim() }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data?.ok) {
        setError(
          typeof data?.detail === "string" && data.detail
            ? data.detail
            : "The key could not be generated."
        );
        if (response.status === 401) {
          setUnlocked(false);
          try {
            sessionStorage.removeItem(PASSWORD_STORAGE);
          } catch {
            /* ignore */
          }
        }
        return;
      }
      const entry: IssuedKey = {
        key: data.key,
        hwid: data.hwid,
        note: data.note || "",
        message: data.message,
        at: Date.now(),
      };
      setResult(entry);
      remember(entry);
      setStatus("Key generated. Copy it and send it to the customer.");
    } catch {
      setError("No connection to the admin server. Check the URL and try again.");
    } finally {
      setBusy(false);
    }
  };

  const submitPassword = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!password.trim()) {
      setError("Enter the admin password.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      // Reuse the health probe's 401 path: a cheap POST with a dummy device id
      // would mint nothing, so ask /api/issue with an obviously invalid HWID and
      // treat "bad-hwid" as "password accepted".
      const response = await fetch("/api/issue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password, hwid: "" , note: "" }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 401) {
        setError("Wrong admin password.");
        return;
      }
      if (response.status === 500) {
        setError(
          typeof data?.detail === "string" ? data.detail : "The server is not configured yet."
        );
        return;
      }
      if (response.status !== 422) {
        setError(
          typeof data?.detail === "string" ? data.detail : "The server did not answer as expected."
        );
        return;
      }
      try {
        sessionStorage.setItem(PASSWORD_STORAGE, password);
      } catch {
        /* private mode: unlocked for this page view only */
      }
      setUnlocked(true);
      setStatus("Signed in.");
    } catch {
      setError("No connection to the admin server.");
    } finally {
      setBusy(false);
    }
  };

  const lock = () => {
    setUnlocked(false);
    setResult(null);
    setStatus("");
    try {
      sessionStorage.removeItem(PASSWORD_STORAGE);
    } catch {
      /* ignore */
    }
  };

  return (
    <main className="shell">
      <header className="brand">
        <span className="brand-mark" aria-hidden="true">
          🔑
        </span>
        <div>
          <h1 className="brand-title">KH Media Studio — Keys</h1>
          <p className="brand-sub">$10 · Lifetime · $10 ប្រើបានរហូត</p>
        </div>
      </header>

      {!unlocked ? (
        <form className="card" onSubmit={submitPassword}>
          <label className="label" htmlFor="password">
            Admin password <span className="label-km">/ ពាក្យសម្ងាត់</span>
          </label>
          <input
            id="password"
            className="input"
            type="password"
            autoComplete="current-password"
            inputMode="text"
            placeholder="••••••••"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <p className="hint">
            The password is checked on the server and kept only in this browser tab.
          </p>
          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn btn-primary" type="submit" disabled={busy}>
              {busy ? "Checking…" : "Unlock"}
            </button>
          </div>
          {error ? <p className="error" style={{ marginTop: 12 }}>{error}</p> : null}
        </form>
      ) : (
        <>
          <section className="card">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
              <span className="chip">✅ $10 · LIFETIME</span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={lock}>
                Lock
              </button>
            </div>

            <label className="label" htmlFor="hwid" style={{ marginTop: 14 }}>
              Device ID <span className="label-km">/ លេខឧបករណ៍</span>
            </label>
            <input
              id="hwid"
              className="input input-mono"
              placeholder="HWID-XXXX-XXXX-XXXX"
              autoComplete="off"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              value={hwidDigits}
              onChange={(event) => setHwidDigits(formatHwid(event.target.value))}
            />
            <div className="row" style={{ marginTop: 10 }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={async () => {
                  const text = await navigator.clipboard.readText().catch(() => "");
                  if (text) setHwidDigits(formatHwid(text));
                }}
              >
                📋 Paste
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setHwidDigits("");
                  setNote("");
                  setResult(null);
                  setStatus("");
                  setError("");
                }}
              >
                Clear
              </button>
            </div>
            <p className="hint">
              {hwid
                ? `Will be bound to ${hwid}`
                : "12 symbols, as shown in the app under “Activation required”."}
            </p>

            <label className="label" htmlFor="note" style={{ marginTop: 14 }}>
              Customer note <span className="label-km">/ ឈ្មោះអតិថិជន (optional)</span>
            </label>
            <input
              id="note"
              className="input"
              placeholder="Sokha / Telegram @sokha"
              autoComplete="off"
              value={note}
              onChange={(event) => setNote(event.target.value.slice(0, 60))}
            />

            <button
              type="button"
              className="btn btn-primary"
              style={{ marginTop: 14, width: "100%" }}
              onClick={generate}
              disabled={!canGenerate}
            >
              {busy ? "Generating…" : "Generate Key ($10 Lifetime)"}
            </button>
            {status ? <p className="ok-note" style={{ marginTop: 12 }}>{status}</p> : null}
            {error ? <p className="error" style={{ marginTop: 12 }}>{error}</p> : null}
          </section>

          {result ? (
            <section className="card" aria-live="polite">
              <h2 className="section-title">License key / កូដអាជ្ញាបណ្ណ</h2>
              <code className="key-block">{result.key}</code>
              <div className="meta">
                <span>
                  <b>Device:</b> {result.hwid}
                </span>
                <span>
                  <b>Plan:</b> $10 · lifetime
                </span>
                {result.note ? (
                  <span>
                    <b>Customer:</b> {result.note}
                  </span>
                ) : null}
              </div>

              <div className="row" style={{ marginTop: 12 }}>
                <button
                  type="button"
                  className="btn btn-ok"
                  onClick={async () => {
                    if (await copyText(result.key)) flashCopied("key");
                  }}
                >
                  {copied === "key" ? "✔ Copied" : "Copy Key"}
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={async () => {
                    if (await copyText(result.message)) flashCopied("message");
                  }}
                >
                  {copied === "message" ? "✔ Copied" : "Copy Message"}
                </button>
              </div>
              <div className="row" style={{ marginTop: 10 }}>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={async () => {
                    if (await copyText(result.hwid)) flashCopied("hwid");
                  }}
                >
                  {copied === "hwid" ? "✔ Copied" : "Copy Device ID"}
                </button>
                <a
                  className="btn btn-ghost btn-sm"
                  href={`https://wa.me/?text=${encodeURIComponent(result.message)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Send
                </a>
              </div>
            </section>
          ) : null}

          {history.length > 0 ? (
            <section className="card card-tight">
              <h2 className="section-title">Recent keys / ថ្មីៗ</h2>
              <ul className="list">
                {history.map((entry) => (
                  <li key={`${entry.at}-${entry.key.slice(-8)}`} className="list-item">
                    <div className="list-head">
                      <span>{entry.hwid}</span>
                      <span>{new Date(entry.at).toLocaleString()}</span>
                    </div>
                    <span className="list-key">{entry.key}</span>
                    <div className="row" style={{ marginTop: 2 }}>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => void copyText(entry.key)}
                      >
                        Copy key
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => void copyText(entry.message)}
                      >
                        Copy message
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ marginTop: 10, width: "100%" }}
                onClick={() => {
                  setHistory([]);
                  try {
                    localStorage.removeItem(HISTORY_STORAGE);
                  } catch {
                    /* ignore */
                  }
                }}
              >
                Clear history
              </button>
            </section>
          ) : null}
        </>
      )}

      <p className="footer">
        Keys are signed offline and verified by the app — no customer data leaves this server.
        <br />
        កូដត្រូវបានចុះហត្ថលេខាដោយសុវត្ថិភាព ហើយផ្ទៀងផ្ទាត់នៅក្នុងកម្មវិធីផ្ទាល់។
      </p>
    </main>
  );
}
