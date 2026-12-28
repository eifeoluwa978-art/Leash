import { useEffect, useMemo, useState } from "react";
import {
  explorerAccount,
  explorerContract,
  explorerTx,
  postAction,
  readState,
  short,
  usdc,
} from "./chain.js";

function eventLabel(event) {
  const topic = event.topics?.[0];
  if (typeof topic === "string") return topic;
  if (topic && typeof topic === "object") return Object.keys(topic)[0] || "event";
  return "event";
}

export default function App() {
  const [state, setState] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");

  async function refresh() {
    try {
      const next = await readState();
      setState(next);
      setError("");
    } catch (err) {
      setError(String(err.message || err));
    }
  }

  useEffect(() => {
    refresh();
    const id = setInterval(refresh, 8000);
    return () => clearInterval(id);
  }, []);

  const remainingPct = useMemo(() => {
    if (!state?.budget) return 0;
    const cap = Number(state.budget.daily_cap || 0);
    if (!cap) return 0;
    return Math.max(0, Math.min(100, (Number(state.budget.remaining_today) / cap) * 100));
  }, [state]);

  async function run(label, path, body) {
    setBusy(label);
    setNotice("");
    try {
      const result = await postAction(path, body);
      setNotice(result.hash ? `${label} submitted: ${result.hash}` : `${label} done`);
      await refresh();
    } catch (err) {
      setError(String(err.message || err));
    } finally {
      setBusy("");
    }
  }

  const budget = state?.budget;
  const deployment = state?.deployment;
  const writable = Boolean(state?.writable);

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

      {error && <div className="banner bad">{error}</div>}
      {notice && (
        <div className="banner good">
          {notice.startsWith("http") || notice.includes("submitted") ? (
            <>
              {notice.split(": ")[0]}
              {notice.includes(": ") && (
                <>
                  {": "}
                  <a href={explorerTx(notice.split(": ")[1])} target="_blank" rel="noreferrer">
                    {short(notice.split(": ")[1])}
                  </a>
                </>
              )}
            </>
          ) : (
            notice
          )}
        </div>
      )}

      <section className="grid">
        <article className="card budget">
          <p className="label">Budget left today</p>
          <p className="big">
            {budget ? usdc(budget.remaining_today) : "—"} <span>USDC</span>
          </p>
          <div className="meter" aria-hidden="true">
            <div style={{ width: `${remainingPct}%` }} />
          </div>
          <dl>
            <div>
              <dt>Wallet balance</dt>
              <dd>{budget ? `${usdc(budget.balance)} USDC` : "—"}</dd>
            </div>
            <div>
              <dt>Daily cap</dt>
              <dd>{budget ? `${usdc(budget.daily_cap)} USDC` : "—"}</dd>
            </div>
            <div>
              <dt>Per-payment max</dt>
              <dd>{budget ? `${usdc(budget.per_tx_max)} USDC` : "—"}</dd>
            </div>
            <div>
              <dt>Spent today</dt>
              <dd>{budget ? `${usdc(budget.spent_today)} USDC` : "—"}</dd>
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
          <div className="actions">
            <button
              disabled={!writable || busy}
              onClick={() => run("Agent payment", "/api/pay")}
            >
              {busy === "Agent payment" ? "Paying…" : "Run agent payment"}
            </button>
            <button
              className="ghost"
              disabled={!writable || busy || budget?.active}
              onClick={() => run("Grant", "/api/grant")}
            >
              Grant session
            </button>
            <button
              className="danger"
              disabled={!writable || busy || !budget?.active}
              onClick={() => run("Revoke", "/api/revoke")}
            >
              Revoke now
            </button>
          </div>
          {!writable && (
            <p className="muted tiny">
              This public view reads live testnet state. Approve, reject, grant, and revoke run
              from the local demo, which holds the testnet keys off the page.
            </p>
          )}
        </article>
      </section>

      <section className="card">
        <div className="row">
          <p className="label">Pending owner approvals</p>
          <span className="muted">{(state?.pending || []).length} waiting</span>
        </div>
        {(state?.pending || []).length === 0 ? (
          <p className="muted">No payments are waiting on the owner.</p>
        ) : (
          <ul className="pending">
            {state.pending.map((req) => (
              <li key={req.id}>
                <div>
                  <strong>{usdc(req.amount)} USDC</strong>
                  <span className="muted"> to {short(req.to)}</span>
                  <p className="tiny muted">
                    Request #{req.id} · {Array.isArray(req.status) ? req.status[0] : req.status}
                  </p>
                </div>
                <div className="actions">
                  <button
                    disabled={!writable || busy}
                    onClick={() => run("Approve", "/api/approve", { id: req.id })}
                  >
                    Approve
                  </button>
                  <button
                    className="ghost"
                    disabled={!writable || busy}
                    onClick={() => run("Reject", "/api/reject", { id: req.id })}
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
