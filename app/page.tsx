"use client";

/**
 * Phone-first key admin — the same dashboard as KH Media Studio's local
 * /admin page, rebuilt for one thumb: four stat cards, the full generate form
 * (package, duration, how many, customer, device ID, "no device ID"), and the
 * newly generated panel with copy buttons.
 *
 * Everything is stateless on the server. A key is signed and returned; the app
 * activates it offline. The counters and the history below therefore describe
 * *this browser* — no database, so they do not follow you to another phone.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { DURATION_OPTIONS } from "@/lib/license";

type IssuedKey = {
  key: string;
  hwid: string;
  kind: string;
  duration: string;
};

type Batch = {
  at: number;
  customer: string;
  hwid: string;
  duration: string;
  keys: IssuedKey[];
  message: string;
};

const PASSWORD_STORAGE = "khm-admin-password";
const HISTORY_STORAGE = "khm-admin-history";
const HISTORY_MAX = 40;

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
  const [deviceFree, setDeviceFree] = useState(true);
  const [duration, setDuration] = useState<string>(DURATION_OPTIONS[0].token);
  const [customDuration, setCustomDuration] = useState("");
  const [count, setCount] = useState(1);
  const [customer, setCustomer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [batch, setBatch] = useState<Batch | null>(null);
  const [history, setHistory] = useState<Batch[]>([]);
  const [copied, setCopied] = useState("");

  const kind = duration === "custom" ? customDuration.trim().toLowerCase() : duration;
  const hwid = useMemo(() => fullHwid(hwidDigits), [hwidDigits]);
  const deviceOk = deviceFree || Boolean(hwid);
  const canGenerate = deviceOk && Boolean(kind) && !busy;

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(PASSWORD_STORAGE) || "";
      if (saved) {
        setPassword(saved);
        setUnlocked(true);
      }
      const raw = localStorage.getItem(HISTORY_STORAGE);
      if (raw) {
        const parsed = JSON.parse(raw) as Batch[];
        if (Array.isArray(parsed)) setHistory(parsed);
      }
    } catch {
      /* private mode: start empty */
    }
  }, []);

  const remember = useCallback((entry: Batch) => {
    setHistory((current) => {
      const next = [entry, ...current].slice(0, HISTORY_MAX);
      try {
        localStorage.setItem(HISTORY_STORAGE, JSON.stringify(next));
      } catch {
        /* storage full/blocked */
      }
      return next;
    });
  }, []);

  const flash = (what: string) => {
    setCopied(what);
    window.setTimeout(() => setCopied(""), 1600);
  };

  const stats = useMemo(() => {
    const keys = history.flatMap((entry) => entry.keys);
    return {
      total: keys.length,
      lifetime: keys.filter((entry) => entry.kind === "unlimited").length,
      bound: keys.filter((entry) => entry.hwid).length,
      free: keys.filter((entry) => !entry.hwid).length,
    };
  }, [history]);

  const generate = async () => {
    if (!canGenerate) return;
    setBusy(true);
    setError("");
    setNotice("");
    setBatch(null);
    try {
      const response = await fetch("/api/issue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          password,
          hwid,
          noDeviceId: deviceFree,
          kind,
          count,
          customer: customer.trim(),
        }),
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
      const entry: Batch = {
        at: Date.now(),
        customer: data.customer || "",
        hwid: data.hwid || "",
        duration: data.duration,
        keys: data.keys,
        message: data.message,
      };
      setBatch(entry);
      remember(entry);
      setNotice(
        `${entry.keys.length} ${entry.keys.length === 1 ? "key" : "keys"} generated · ${entry.duration}. Copy and send.`
      );
    } catch {
      setError("No connection to the admin server. Check the URL and try again.");
    } finally {
      setBusy(false);
    }
  };

  const unlock = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!password.trim()) {
      setError("Enter the admin password.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/issue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password, hwid: "", noDeviceId: false, count: 1 }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 401) {
        setError("Wrong admin password.");
        return;
      }
      if (response.status === 500) {
        setError(typeof data?.detail === "string" ? data.detail : "The server is not configured yet.");
        return;
      }
      // 422 = the password passed and the empty device id was refused: unlocked.
      if (response.status !== 422) {
        setError(typeof data?.detail === "string" ? data.detail : "Unexpected answer from the server.");
        return;
      }
      try {
        sessionStorage.setItem(PASSWORD_STORAGE, password);
      } catch {
        /* private mode */
      }
      setUnlocked(true);
      setNotice("Signed in.");
    } catch {
      setError("No connection to the admin server.");
    } finally {
      setBusy(false);
    }
  };

  const lock = () => {
    setUnlocked(false);
    setBatch(null);
    setNotice("");
    try {
      sessionStorage.removeItem(PASSWORD_STORAGE);
    } catch {
      /* ignore */
    }
  };

  if (!unlocked) {
    return (
      <main className="shell">
        <header className="brand">
          <span className="brand-mark" aria-hidden="true">🔑</span>
          <div>
            <h1 className="brand-title">KH Media Studio — Admin</h1>
            <p className="brand-sub">License key generator · បង្កើតកូដអាជ្ញាបណ្ណ</p>
          </div>
        </header>
        <form className="card" onSubmit={unlock}>
          <label className="label" htmlFor="password">
            Admin password <span className="label-km">/ ពាក្យសម្ងាត់</span>
          </label>
          <input
            id="password"
            className="input"
            type="password"
            autoComplete="current-password"
            placeholder="••••••••"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <p className="hint">Checked on the server; kept only in this browser tab.</p>
          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn btn-primary" type="submit" disabled={busy}>
              {busy ? "Checking…" : "Unlock"}
            </button>
          </div>
          {error ? <p className="error" style={{ marginTop: 12 }}>{error}</p> : null}
        </form>
        <p className="footer">License key generation is private.</p>
      </main>
    );
  }

  return (
    <main className="shell">
      <header className="brand">
        <span className="brand-mark" aria-hidden="true">🔑</span>
        <div>
          <h1 className="brand-title">KH Media Studio — Admin</h1>
          <p className="brand-sub">License key generator</p>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" style={{ marginLeft: "auto" }} onClick={lock}>
          Lock
        </button>
      </header>

      <section className="stats" aria-label="Key counters">
        {[
          { label: "TOTAL KEYS", value: stats.total, tone: "var(--text)" },
          { label: "LIFETIME", value: stats.lifetime, tone: "var(--ok)" },
          { label: "DEVICE-BOUND", value: stats.bound, tone: "var(--accent)" },
          { label: "UNBOUND", value: stats.free, tone: "var(--warn)" },
        ].map((stat) => (
          <div key={stat.label} className="stat">
            <span className="stat-label">{stat.label}</span>
            <span className="stat-value" style={{ color: stat.tone }}>{stat.value}</span>
          </div>
        ))}
      </section>
      <p className="hint" style={{ margin: "-6px 2px 0" }}>
        Counted from the keys issued in this browser. KH Media Studio activates offline, so no
        server can know how many were later activated — there is no database here.
      </p>

      <form
        className="card"
        onSubmit={(event) => {
          event.preventDefault();
          void generate();
        }}
      >
        <h2 className="section-title">Generate keys / បង្កើតកូដ</h2>

        <label className="label" htmlFor="pkg">Sold package</label>
        <select id="pkg" className="input" value="lifetime" disabled>
          <option value="lifetime">$10 — Lifetime access (ACTIVE FOR LIFE)</option>
        </select>

        <div className="row" style={{ marginTop: 12 }}>
          <label className="field" style={{ flex: "1 1 60%" }}>
            <span className="label">Duration</span>
            <select
              className="input"
              value={duration}
              onChange={(event) => setDuration(event.target.value)}
            >
              {DURATION_OPTIONS.map((option) => (
                <option key={option.token} value={option.token}>
                  {option.label}
                </option>
              ))}
              <option value="custom">Custom…</option>
            </select>
          </label>
          <label className="field" style={{ flex: "1 1 40%" }}>
            <span className="label">How many</span>
            <input
              className="input"
              type="number"
              inputMode="numeric"
              min={1}
              max={20}
              value={count}
              onChange={(event) =>
                setCount(Math.max(1, Math.min(20, Number(event.target.value) || 1)))
              }
            />
          </label>
        </div>

        {duration === "custom" ? (
          <label className="field" style={{ marginTop: 12 }}>
            <span className="label">Custom duration</span>
            <input
              className="input input-mono"
              value={customDuration}
              maxLength={12}
              onChange={(event) => setCustomDuration(event.target.value)}
              placeholder="10d · 90d · 6m · 2y"
              spellCheck={false}
              autoComplete="off"
            />
            <span className="hint">Tokens the app understands: 10d, 2w, 6m, 2y.</span>
          </label>
        ) : null}

        <label className="label" htmlFor="customer" style={{ marginTop: 12 }}>
          Customer name <span className="label-km">/ ឈ្មោះអតិថិជន (optional)</span>
        </label>
        <input
          id="customer"
          className="input"
          value={customer}
          maxLength={60}
          onChange={(event) => setCustomer(event.target.value)}
          placeholder="Sok Chan / @telegram"
          autoComplete="off"
        />

        <label className="check" style={{ marginTop: 14 }}>
          <input
            type="checkbox"
            checked={deviceFree}
            onChange={(event) => {
              setDeviceFree(event.target.checked);
              if (event.target.checked) setError("");
            }}
          />
          <span>
            <b>No device ID — works on any computer</b>
            <span className="hint" style={{ marginTop: 2 }}>
              On by default: press Generate and send, nothing else needed. Untick only to lock the
              key to one machine.
            </span>
          </span>
        </label>

        <div className={deviceFree ? "field-locked" : ""} style={{ marginTop: 12 }}>
          <label className="label" htmlFor="hwid">
            Hardware ID (HWID) <span className="label-km">/ លេខឧបករណ៍</span>
          </label>
          <input
            id="hwid"
            className="input input-mono"
            value={hwidDigits}
            maxLength={14}
            onChange={(event) => setHwidDigits(formatHwid(event.target.value))}
            placeholder={deviceFree ? "not needed" : "HWID-XXXX-XXXX-XXXX"}
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="characters"
            disabled={deviceFree}
          />
          <div className="row" style={{ marginTop: 8 }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={deviceFree}
              onClick={async () => {
                const text = await navigator.clipboard.readText().catch(() => "");
                if (text) {
                  setHwidDigits(formatHwid(text));
                  setDeviceFree(false);
                }
              }}
            >
              📋 Paste device ID
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setHwidDigits("");
                setCustomer("");
                setBatch(null);
                setNotice("");
                setError("");
              }}
            >
              Clear
            </button>
          </div>
          <p className="hint">
            {deviceFree
              ? "The key activates on whichever computer enters it first — hot-swappable between machines."
              : hwid
                ? `Will be bound to ${hwid}`
                : "Paste the HWID from the customer's activation screen."}
          </p>
        </div>

        <button type="submit" className="btn btn-primary" style={{ marginTop: 14, width: "100%" }} disabled={!canGenerate}>
          {busy ? "Working…" : `Generate ${count} ${count === 1 ? "key" : "keys"}`}
        </button>

        {notice ? <p className="ok-note" style={{ marginTop: 12 }}>{notice}</p> : null}
        {error ? <p className="error" style={{ marginTop: 12 }}>{error}</p> : null}

        <p className="hint" style={{ marginTop: 12 }}>
          Each key is signed with the seller key and carries its own duration (and the device ID
          when bound), so the customer pastes it and presses Activate — no key file, no lookup.
        </p>
      </form>

      {batch ? (
        <section className="card" aria-live="polite">
          <h2 className="section-title">Newly generated / ថ្មីៗ</h2>
          {batch.keys.map((entry, index) => (
            <div key={entry.key} style={{ marginTop: index ? 12 : 0 }}>
              <code className="key-block">{entry.key}</code>
              <div className="meta">
                <span><b>Plan:</b> {batch.duration}</span>
                <span><b>Device:</b> {batch.hwid || "not bound"}</span>
                {batch.customer ? <span><b>Customer:</b> {batch.customer}</span> : null}
              </div>
              <div className="row" style={{ marginTop: 6 }}>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={async () => {
                    if (await copyText(entry.key)) flash(`k-${index}`);
                  }}
                >
                  {copied === `k-${index}` ? "✔ Copied" : "Copy key"}
                </button>
              </div>
            </div>
          ))}

          <div className="row" style={{ marginTop: 12 }}>
            <button
              type="button"
              className="btn btn-ok"
              onClick={async () => {
                if (await copyText(batch.keys.map((entry) => entry.key).join("\n"))) flash("all");
              }}
            >
              {copied === "all" ? "✔ Copied" : "Copy Key"}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={async () => {
                if (await copyText(batch.message)) flash("msg");
              }}
            >
              {copied === "msg" ? "✔ Copied" : "Copy Message"}
            </button>
          </div>
          <div className="row" style={{ marginTop: 10 }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={async () => {
                if (await copyText(batch.hwid || "not bound")) flash("hwid");
              }}
            >
              {copied === "hwid" ? "✔ Copied" : "Copy Device ID"}
            </button>
            <a
              className="btn btn-ghost btn-sm"
              href={`https://wa.me/?text=${encodeURIComponent(batch.message)}`}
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
            {history.slice(0, 10).map((entry) => (
              <li key={entry.at} className="list-item">
                <div className="list-head">
                  <span>{entry.hwid || "not bound"}</span>
                  <span>{new Date(entry.at).toLocaleString()}</span>
                </div>
                <div className="list-head">
                  <span>{entry.keys.length} × {entry.duration}</span>
                  {entry.customer ? <span>{entry.customer}</span> : null}
                </div>
                <span className="list-key">{entry.keys.map((item) => item.key).join("\n")}</span>
                <div className="row" style={{ marginTop: 2 }}>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => void copyText(entry.keys.map((item) => item.key).join("\n"))}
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

      <p className="footer">
        Keys are signed offline and verified inside the app. No customer data is stored on the
        server.
        <br />
        កូដត្រូវបានចុះហត្ថលេខាដោយសុវត្ថិភាព ហើយផ្ទៀងផ្ទាត់នៅក្នុងកម្មវិធីផ្ទាល់។
      </p>
    </main>
  );
}
