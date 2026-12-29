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

function TxLink({ hash }) {
  if (!hash) return null;
  return (
    <a href={explorerTx(hash)} target="_blank" rel="noreferrer">
      {short(hash)}
    </a>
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

  const sandboxDeployment = sandbox ? publicSandbox(sandbox) : null;

  async function refresh(record = sandbox) {
    try {
      const next = record
        ? await readChainState(publicSandbox(record))
        : await readState();
      setState(next);
      setError("");
    } catch (err) {
      setError(String(err.message || err));
    }
  }

  useEffect(() => {
    refresh();
    const id = setInterval(() => refresh(), 8000);
    return () => clearInterval(id);
  }, [sandbox?.contractId]);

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
          <span className={`pill ${budget?.active ? "on" : "off"}`}>
            {budget?.active ? "Session active" : "Session closed"}
          </span>
          {deployment && (
            <a href={explorerContract(deployment.contracts.leash)} target="_blank" rel="noreferrer">
              {short(deployment.contracts.leash)}
            </a>
          )}
        </div>
      </header>

      <section className="card try">
        <div className="row">
          <p className="label">Try it yourself</p>
          <span className="muted tiny">{inSandbox ? "Your sandbox" : "No wallet needed"}</span>
        </div>
        <p className="muted">
          Start a fresh testnet sandbox. Leash creates owner, agent, and merchant keys in this
          browser, funds them with Friendbot, and deploys a new instance of the same contract.
          The sandbox spends testnet XLM. The showcase below stays on Circle USDC.
        </p>
        <ol className="steps">
          <li>Create the sandbox and fund the wallet.</li>
          <li>Grant the agent 10 XLM a day, with a 1 XLM per-payment max.</li>
          <li>Let the agent pay 0.5 XLM, then try 2.5 XLM and approve or reject it.</li>
          <li>Revoke the session and confirm the next payment is blocked.</li>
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
                Grant session
              </button>
              <button
                disabled={Boolean(busy) || !state?.session}
                onClick={() =>
                  runSandbox("Agent payment", (record) => paySandbox(record), {
                    expectBlocked: Boolean(state?.session?.revoked),
                  })
                }
              >
                Agent pays 0.5
              </button>
              <button
                className="ghost"
                disabled={Boolean(busy) || !budget?.active}
                onClick={onOverLimit}
              >
                Try 2.5 XLM
              </button>
              <button
                className="danger"
                disabled={Boolean(busy) || !budget?.active}
                onClick={() => runSandbox("Revoke", revokeSandbox)}
              >
                Revoke now
              </button>
              <button className="ghost" disabled={Boolean(busy)} onClick={onLeaveSandbox}>
                Back to showcase
              </button>
            </>
          )}
        </div>
        {progress && <p className="muted tiny">{progress}</p>}
        {inSandbox && (
          <p className="muted tiny">
            Owner{" "}
            <a href={explorerAccount(sandbox.owner)} target="_blank" rel="noreferrer">
              {short(sandbox.owner)}
            </a>
            {" · "}
            Agent{" "}
            <a href={explorerAccount(sandbox.agent)} target="_blank" rel="noreferrer">
              {short(sandbox.agent)}
            </a>
            {" · "}
            Keys stay in this tab and are testnet-only.
          </p>
        )}
        {log.length > 0 && (
          <ul className="events sandbox-log">
            {log.map((entry, index) => (
              <li key={`${entry.label}-${entry.hash || index}`}>
                <span className="tag">{entry.ok ? entry.label : "blocked"}</span>
                {entry.hash ? (
                  <TxLink hash={entry.hash} />
                ) : (
                  <span className="muted log-detail">{entry.detail}</span>
                )}
                <span className="muted tiny">{entry.ok ? "testnet" : entry.label}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {error && <div className="banner bad">{error}</div>}
      {notice && <div className="banner good">{notice}</div>}

      <section className="grid">
        <article className="card budget">
          <p className="label">Budget left today</p>
          <p className="big">
            {budget ? usdc(budget.remaining_today) : "—"} <span>{unit}</span>
          </p>
          <div className="meter" aria-hidden="true">
            <div style={{ width: `${remainingPct}%` }} />
          </div>
          <dl>
            <div>
              <dt>Wallet balance</dt>
              <dd>{budget ? `${usdc(budget.balance)} ${unit}` : "—"}</dd>
            </div>
            <div>
              <dt>Daily cap</dt>
              <dd>{budget ? `${usdc(budget.daily_cap)} ${unit}` : "—"}</dd>
            </div>
            <div>
              <dt>Per-payment max</dt>
              <dd>{budget ? `${usdc(budget.per_tx_max)} ${unit}` : "—"}</dd>
            </div>
            <div>
              <dt>Spent today</dt>
              <dd>{budget ? `${usdc(budget.spent_today)} ${unit}` : "—"}</dd>
            </div>
          </dl>
        </article>

        <article className="card">
          <p className="label">Session</p>
          {state?.session ? (
            <ul className="facts">
              <li>
                Agent{" "}
                <a href={explorerAccount(state.session.agent)} target="_blank" rel="noreferrer">
                  {short(state.session.agent)}
                </a>
              </li>
              <li>Expires {new Date(Number(state.session.expiry) * 1000).toUTCString()}</li>
              <li>{state.session.revoked ? "Revoked" : "Not revoked"}</li>
              <li>
                Allowlist{" "}
                {(state.allowlist || []).map((item) => short(item)).join(", ") || "empty"}
              </li>
            </ul>
          ) : (
            <p className="muted">No session granted.</p>
          )}
          {!inSandbox && (
            <div className="actions">
              <button
                disabled={!writable || busy}
                onClick={() => runLocal("Agent payment", "/api/pay")}
              >
                {busy === "Agent payment" ? "Paying…" : "Run agent payment"}
              </button>
              <button
                className="ghost"
                disabled={!writable || busy || budget?.active}
                onClick={() => runLocal("Grant", "/api/grant")}
              >
                Grant session
              </button>
              <button
                className="danger"
                disabled={!writable || busy || !budget?.active}
                onClick={() => runLocal("Revoke", "/api/revoke")}
              >
                Revoke now
              </button>
            </div>
          )}
          {!inSandbox && !writable && (
            <p className="muted tiny">
              The showcase reads the live Circle USDC deployment. Use Try it yourself to run the
              same grant, pay, approve, and revoke steps on a sandbox you control.
            </p>
          )}
        </article>
      </section>

      <section className="card">
        <div className="row">
          <p className="label">Pending owner approvals</p>
          <span className="muted">{pending.length} waiting</span>
        </div>
        {pending.length === 0 ? (
          <p className="muted">No payments are waiting on the owner.</p>
        ) : (
          <ul className="pending">
            {pending.map((req) => (
              <li key={req.id}>
                <div>
                  <strong>
                    {usdc(req.amount)} {unit}
                  </strong>
                  <span className="muted"> to {short(req.to)}</span>
                  <p className="tiny muted">
                    Request #{req.id} · {Array.isArray(req.status) ? req.status[0] : req.status}
                  </p>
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
                    Approve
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
                    Reject
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <p className="label">Recent contract events</p>
        <ul className="events">
          {(state?.events || []).slice(0, 12).map((event) => (
            <li key={event.id}>
              <span className="tag">{eventLabel(event)}</span>
              <a href={explorerTx(event.txHash)} target="_blank" rel="noreferrer">
                {short(event.txHash)}
              </a>
              <span className="muted tiny">ledger {event.ledger}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
