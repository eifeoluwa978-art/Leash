import { useEffect, useMemo, useState } from "react";
import {
  assetCode,
  explorerAccount,
  explorerContract,
  explorerTx,
  postAction,
  readChainState,
  readState,
  short,
  usdc,
} from "./chain.js";
import {
  clearSandbox,
  loadSandbox,
  publicSandbox,
  startSandbox,
} from "./sandbox.js";
import {
  approveSandbox,
  explainFailure,
  grantSandbox,
  paySandbox,
  rejectSandbox,
  requestSandbox,
  revokeSandbox,
  SANDBOX_POLICY,
} from "./sandbox-core.js";

function eventLabel(event) {
  const topic = event.topics?.[0];
  if (typeof topic === "string") return topic;
  if (topic && typeof topic === "object") return Object.keys(topic)[0] || "event";
  return "event";
}

function statusOf(kind) {
  if (kind === "paid" || kind === "approved" || kind === "funded") return "Settled";
  if (kind === "requested") return "Pending";
  if (kind === "rejected" || kind === "revoked") return "Closed";
  if (kind === "granted") return "Active";
  return "Recorded";
}

function when(value) {
  if (!value) return "";
  const date = typeof value === "number" || /^\d+$/.test(String(value))
    ? new Date(Number(value) * (String(value).length <= 10 ? 1000 : 1))
    : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toUTCString();
}

function eventSummary(event, unit) {
  const kind = eventLabel(event);
  const value = event.value || {};
  const amount = value.amount != null ? `${usdc(value.amount)} ${unit}` : "";
  const to = value.to ? short(value.to) : "";
  if (kind === "paid") return `${amount} paid${value.spent_today != null ? ` · ${usdc(value.spent_today)} ${unit} spent today` : ""}`;
  if (kind === "requested") return `${amount} requested${to ? ` to ${to}` : ""}`;
  if (kind === "approved") return `${amount} approved${to ? ` to ${to}` : ""}`;
  if (kind === "rejected") return "Owner rejected the request. No funds moved.";
  if (kind === "funded") return `${amount} deposited into the wallet`;
  if (kind === "granted") {
    return `Session granted · cap ${usdc(value.daily_cap)} ${unit} · max ${usdc(value.per_tx_max)} ${unit}`;
  }
  if (kind === "revoked") return "Owner revoked the agent session";
  if (kind === "withdrawn") return `${amount} withdrawn`;
  return amount || "Contract event";
}

function CopyButton({ value, label }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      setCopied(false);
    }
  }
  return (
    <button type="button" className="copy" onClick={copy} aria-label={`Copy ${label}`}>
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

function AddressRow({ label, value, href }) {
  if (!value) return null;
  return (
    <div className="addr">
      <span className="muted">{label}</span>
      <a href={href} target="_blank" rel="noreferrer" title={value}>
        {short(value)}
      </a>
      <CopyButton value={value} label={label} />
    </div>
  );
}

export default function App() {
  const [state, setState] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [sandbox, setSandbox] = useState(() => loadSandbox());
  const [progress, setProgress] = useState("");
  const [log, setLog] = useState([]);
  const [loading, setLoading] = useState(true);

  async function refresh(record = sandbox, { quiet = false } = {}) {
    try {
      const next = record ? await readChainState(publicSandbox(record)) : await readState();
      setState(next);
      if (!quiet) setError("");
    } catch (err) {
      setError(String(err.message || err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refresh();
    const id = setInterval(() => refresh(sandbox, { quiet: true }), 8000);
    return () => clearInterval(id);
  }, [sandbox?.contractId]);

  useEffect(() => {
    if (!notice) return undefined;
    const id = setTimeout(() => setNotice(""), 7000);
    return () => clearTimeout(id);
  }, [notice]);

  const remainingPct = useMemo(() => {
    if (!state?.budget) return 0;
    const cap = Number(state.budget.daily_cap || 0);
    if (!cap) return 0;
    return Math.max(0, Math.min(100, (Number(state.budget.remaining_today) / cap) * 100));
  }, [state]);

  function pushLog(entry) {
    setLog((current) => [entry, ...current].slice(0, 12));
  }

  async function runLocal(label, path, body) {
    setBusy(label);
    setNotice("");
    try {
      const result = await postAction(path, body);
      setNotice(result.hash ? `${label} submitted` : `${label} done`);
      if (result.hash) pushLog({ label, hash: result.hash, ok: true });
      await refresh(null);
    } catch (err) {
      setError(String(err.message || err));
    } finally {
      setBusy("");
    }
  }

  async function runSandbox(label, fn, { expectBlocked = false } = {}) {
    if (!sandbox) return null;
    setBusy(label);
    setNotice("");
    setError("");
    try {
      const result = await fn(sandbox);
      pushLog({ label, hash: result.hash, ok: true });
      setNotice(`${label} submitted`);
      await refresh(sandbox);
      return result;
    } catch (err) {
      const message = explainFailure(err);
      pushLog({ label, ok: false, detail: message });
      if (expectBlocked) setNotice(message);
      else setError(message);
      return null;
    } finally {
      setBusy("");
    }
  }

  async function onStart() {
    setBusy("Sandbox");
    setError("");
    setNotice("");
    setLoading(true);
    setState(null);
    setProgress("Creating a fresh testnet sandbox");
    try {
      const started = await startSandbox(setProgress);
      setProgress("");
      setSandbox(started.record);
      setLog(
        (started.record.setup || []).map((step) => ({
          label: step.label,
          hash: step.hash,
          ok: true,
        })),
      );
      setNotice("Sandbox ready. Grant the agent a session to continue.");
      await refresh(started.record);
    } catch (err) {
      setError(String(err.message || err));
      await refresh(null);
    } finally {
      setBusy("");
      setProgress("");
    }
  }

  function onLeaveSandbox() {
    clearSandbox();
    setSandbox(null);
    setState(null);
    setLog([]);
    setLoading(true);
    setNotice("Back to the live USDC showcase.");
    refresh(null);
  }

  async function onOverLimit() {
    const paid = await runSandbox(
      "Over-limit pay",
      (record) => paySandbox(record, SANDBOX_POLICY.overLimit),
      { expectBlocked: true },
    );
    if (paid) return;
    await runSandbox("Approval request", (record) => requestSandbox(record));
  }

  const budget = state?.budget;
  const deployment = state?.deployment;
  const unit = assetCode(deployment);
  const inSandbox = Boolean(sandbox);
  const writable = inSandbox || Boolean(state?.writable);
  const pending = state?.pending || [];
  const session = state?.session;
  const allowlist = state?.allowlist || [];
  const sessionLabel = !session
    ? "No session"
    : session.revoked
      ? "Revoked"
      : budget?.active
        ? "Session active"
        : "Session closed";

  return (
    <div className="page">
      <header className="top">
        <div>
          <p className="eyebrow">Stellar testnet · smart account</p>
          <h1>Leash</h1>
          <p className="lede">
            An AI agent can spend, but only on a leash: daily cap, allowlist, per-payment max,
            and a revoke switch the owner can hit immediately.
          </p>
        </div>
        <div className="status-card">
          <span className={`pill ${budget?.active ? "on" : "off"}`}>{sessionLabel}</span>
          <span className="pill mode">{inSandbox ? "Your sandbox" : "USDC showcase"}</span>
          {deployment && (
            <AddressRow
              label="Contract"
              value={deployment.contracts.leash}
              href={explorerContract(deployment.contracts.leash)}
            />
          )}
        </div>
      </header>

      <section className="card try">
        <div className="row">
          <div>
            <p className="label">Try it yourself</p>
            <h2>Run the allowance on testnet</h2>
          </div>
          <span className="muted tiny">{inSandbox ? "Keys stay in this tab" : "No wallet needed"}</span>
        </div>
        <p className="muted">
          Start a fresh testnet sandbox. Leash creates owner, agent, and merchant keys in this
          browser, funds them with Friendbot, and deploys a new instance of the same contract.
          The sandbox spends testnet XLM. The showcase stays on Circle USDC.
        </p>
        <ol className="steps">
          <li className={inSandbox ? "done" : "current"}>Create the sandbox and fund the wallet.</li>
          <li className={session && !session.revoked ? "done" : inSandbox ? "current" : ""}>
            Grant the agent 10 XLM a day, with a 1 XLM per-payment max.
          </li>
          <li className={Number(budget?.spent_today || 0) > 0 ? "done" : session && !session.revoked ? "current" : ""}>
            Let the agent pay 0.5 XLM, then try 2.5 XLM and approve or reject it.
          </li>
          <li className={session?.revoked ? "done" : ""}>
            Revoke the session and confirm the next payment is blocked.
          </li>
        </ol>
        <div className="actions">
          {!inSandbox ? (
            <button disabled={Boolean(busy)} onClick={onStart}>
              {busy === "Sandbox" ? "Starting sandbox…" : "Start sandbox"}
            </button>
          ) : (
            <>
              <button
                disabled={Boolean(busy) || budget?.active}
                onClick={() => runSandbox("Grant", grantSandbox)}
              >
                {busy === "Grant" ? "Granting…" : "Grant session"}
              </button>
              <button
                disabled={Boolean(busy) || !session}
                onClick={() =>
                  runSandbox("Agent payment", (record) => paySandbox(record), {
                    expectBlocked: Boolean(session?.revoked),
                  })
                }
              >
                {busy === "Agent payment" ? "Paying…" : "Agent pays 0.5"}
              </button>
              <button
                className="ghost"
                disabled={Boolean(busy) || !budget?.active}
                onClick={onOverLimit}
              >
                {busy === "Over-limit pay" || busy === "Approval request" ? "Requesting…" : "Try 2.5 XLM"}
              </button>
              <button
                className="danger"
                disabled={Boolean(busy) || !budget?.active}
                onClick={() => runSandbox("Revoke", revokeSandbox)}
              >
                {busy === "Revoke" ? "Revoking…" : "Revoke now"}
              </button>
              <button className="ghost" disabled={Boolean(busy)} onClick={onLeaveSandbox}>
                Back to showcase
              </button>
            </>
          )}
        </div>
        {progress && (
          <p className="progress" role="status">
            <span className="spinner" aria-hidden="true" />
            {progress}
          </p>
        )}
        {inSandbox && (
          <div className="addr-grid">
            <AddressRow label="Owner" value={sandbox.owner} href={explorerAccount(sandbox.owner)} />
            <AddressRow label="Agent" value={sandbox.agent} href={explorerAccount(sandbox.agent)} />
            <AddressRow label="Merchant" value={sandbox.merchant} href={explorerAccount(sandbox.merchant)} />
          </div>
        )}
        {log.length > 0 && (
          <ul className="events sandbox-log">
            {log.map((entry, index) => (
              <li key={`${entry.label}-${entry.hash || index}`} className={entry.ok ? "" : "blocked"}>
                <span className={`tag ${entry.ok ? "" : "bad"}`}>{entry.ok ? entry.label : "blocked"}</span>
                {entry.hash ? (
                  <a href={explorerTx(entry.hash)} target="_blank" rel="noreferrer">
                    {short(entry.hash)}
                  </a>
                ) : (
                  <span className="muted log-detail">{entry.detail}</span>
                )}
                <span className="muted tiny">{entry.ok ? "View on explorer" : entry.label}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {error && (
        <div className="banner bad" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="banner good" role="status">
          {notice}
        </div>
      )}

      <section className="stats-block" aria-label="Spending statistics">
        <div className="section-head">
          <p className="label">Spending statistics</p>
          <h2>Allowance and wallet</h2>
        </div>
        <div className="stats">
        <article className="stat">
          <p className="label">Remaining today</p>
          <p className="big">
            {budget ? usdc(budget.remaining_today) : "—"} <span>{unit}</span>
          </p>
          <div className="meter" aria-hidden="true">
            <div style={{ width: `${remainingPct}%` }} />
          </div>
          <p className="muted tiny">{budget ? `${Math.round(remainingPct)}% of the daily allowance left` : loading ? "Reading testnet…" : "No budget yet"}</p>
        </article>
        <article className="stat">
          <p className="label">Wallet balance</p>
          <p className="stat-value">{budget ? usdc(budget.balance) : "—"}</p>
          <p className="muted tiny">{unit} held by the smart account</p>
        </article>
        <article className="stat">
          <p className="label">Daily allowance</p>
          <p className="stat-value">{budget ? usdc(budget.daily_cap) : "—"}</p>
          <p className="muted tiny">Resets at 00:00 UTC</p>
        </article>
        <article className="stat">
          <p className="label">Spent today</p>
          <p className="stat-value">{budget ? usdc(budget.spent_today) : "—"}</p>
          <p className="muted tiny">
            Per payment max {budget ? `${usdc(budget.per_tx_max)} ${unit}` : "—"}
          </p>
        </article>
        </div>
      </section>

      <section className="grid">
        <article className="card">
          <div className="row">
            <p className="label">Agent management</p>
            <span className={`pill ${budget?.active ? "on" : "off"}`}>{sessionLabel}</span>
          </div>
          {session ? (
            <div className="stack">
              <AddressRow label="Agent" value={session.agent} href={explorerAccount(session.agent)} />
              <p>Expires {when(session.expiry) || "—"}</p>
              <p className="muted">
                This key can pay only while the session is active. It cannot raise the cap, change
                the allowlist, or approve its own over-limit request.
              </p>
            </div>
          ) : (
            <p className="muted">No session granted. The agent cannot spend until the owner grants one.</p>
          )}
          {!inSandbox && (
            <div className="actions">
              <button disabled={!writable || busy} onClick={() => runLocal("Agent payment", "/api/pay")}>
                {busy === "Agent payment" ? "Paying…" : "Run agent payment"}
              </button>
              <button
                className="ghost"
                disabled={!writable || busy || budget?.active}
                onClick={() => runLocal("Grant", "/api/grant")}
              >
                {busy === "Grant" ? "Granting…" : "Grant session"}
              </button>
            </div>
          )}
          {!inSandbox && !writable && (
            <p className="muted tiny">
              The showcase reads the live Circle USDC deployment. Use Try it yourself to grant,
              pay, approve, and revoke on a sandbox you control.
            </p>
          )}
        </article>

        <article className="card">
          <div className="row">
            <p className="label">Security centre</p>
            <span className="muted tiny">Enforced by the contract</span>
          </div>
          <ul className="rules">
            <li>
              <strong>Daily cap</strong>
              <span>{budget ? `${usdc(budget.daily_cap)} ${unit}` : "—"}</span>
              <p>Agent payments and approved requests share this UTC-day limit.</p>
            </li>
            <li>
              <strong>Per-payment max</strong>
              <span>{budget ? `${usdc(budget.per_tx_max)} ${unit}` : "—"}</span>
              <p>A larger payment is refused until the owner approves it.</p>
            </li>
            <li>
              <strong>Allowlist</strong>
              <span>{allowlist.length} address{allowlist.length === 1 ? "" : "es"}</span>
              <p>The agent can pay only these recipients.</p>
            </li>
            <li>
              <strong>Revoke</strong>
              <span>{session?.revoked ? "Revoked" : budget?.active ? "Available" : "No active session"}</span>
              <p>The owner signature revokes immediately. Later agent payments fail on chain.</p>
            </li>
          </ul>
          <div className="allowlist">
            {allowlist.length === 0 ? (
              <p className="muted tiny">No allowlisted addresses yet.</p>
            ) : (
              allowlist.map((item) => (
                <AddressRow key={item} label="Allowed" value={item} href={explorerAccount(item)} />
              ))
            )}
          </div>
          <div className="actions">
            <button
              className="danger"
              disabled={!writable || Boolean(busy) || !budget?.active}
              onClick={() => (inSandbox ? runSandbox("Revoke", revokeSandbox) : runLocal("Revoke", "/api/revoke"))}
            >
              {busy === "Revoke" ? "Revoking…" : "Revoke now"}
            </button>
          </div>
        </article>
      </section>

      <section className="card">
        <div className="row">
          <div>
            <p className="label">Approval centre</p>
            <h2>Pending owner approvals</h2>
          </div>
          <span className="muted">{pending.length} waiting</span>
        </div>
        {pending.length === 0 ? (
          <p className="muted">No payments are waiting on the owner.</p>
        ) : (
          <ul className="pending">
            {pending.map((req) => {
              const over = budget && Number(req.amount) > Number(budget.per_tx_max || 0);
              return (
                <li key={req.id}>
                  <div>
                    <strong>
                      {usdc(req.amount)} {unit}
                    </strong>
                    <p className="tiny muted">Request #{req.id} · {Array.isArray(req.status) ? req.status[0] : req.status}</p>
                    <AddressRow label="Recipient" value={req.to} href={explorerAccount(req.to)} />
                    <p className="reason">
                      {over
                        ? `Needs approval because ${usdc(req.amount)} ${unit} is above the ${usdc(budget.per_tx_max)} ${unit} per-payment maximum.`
                        : "Waiting for the owner. Funds move only after approval."}
                    </p>
                    {req.created_at && <p className="tiny muted">Opened {when(req.created_at)}</p>}
                  </div>
                  <div className="actions">
                    <button
                      disabled={!writable || busy}
                      onClick={() =>
                        inSandbox
                          ? runSandbox("Approve", (record) => approveSandbox(record, req.id))
                          : runLocal("Approve", "/api/approve", { id: req.id })
                      }
                    >
                      {busy === "Approve" ? "Approving…" : "Approve"}
                    </button>
                    <button
                      className="ghost"
                      disabled={!writable || busy}
                      onClick={() =>
                        inSandbox
                          ? runSandbox("Reject", (record) => rejectSandbox(record, req.id))
                          : runLocal("Reject", "/api/reject", { id: req.id })
                      }
                    >
                      {busy === "Reject" ? "Rejecting…" : "Reject"}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {!writable && pending.length > 0 && (
          <p className="muted tiny">Approve and reject need the owner key. Start a sandbox to act as the owner.</p>
        )}
      </section>

      <section className="card">
        <div className="row">
          <div>
            <p className="label">Transaction history</p>
            <h2>Contract events</h2>
          </div>
          <span className="muted tiny">Live from Stellar testnet</span>
        </div>
        {(state?.events || []).length === 0 ? (
          <p className="muted">{loading ? "Reading contract events…" : "No contract events in the recent ledger window."}</p>
        ) : (
          <ul className="history">
            {(state?.events || []).slice(0, 12).map((event) => {
              const kind = eventLabel(event);
              return (
                <li key={event.id}>
                  <div>
                    <span className="tag">{kind}</span>
                    <span className={`pill ${kind === "rejected" || kind === "revoked" ? "off" : "on"}`}>
                      {statusOf(kind)}
                    </span>
                  </div>
                  <p>{eventSummary(event, unit)}</p>
                  <div className="history-meta">
                    <span className="muted tiny">{when(event.closedAt) || `Ledger ${event.ledger}`}</span>
                    {event.txHash && (
                      <a href={explorerTx(event.txHash)} target="_blank" rel="noreferrer">
                        {short(event.txHash)} · Explorer
                      </a>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
