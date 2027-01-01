import { useEffect, useState, type FormEvent } from "react";
import { httpsCallable } from "firebase/functions";
import { functions } from "../firebase";

export function StaffApplicationSupportPanel({
  applicationId,
  canEdit
}: {
  applicationId: string;
  canEdit: boolean;
}) {
  const [messages, setMessages] = useState<any[]>([]);
  const [quotations, setQuotations] = useState<any[]>([]);
  const [msgText, setMsgText] = useState("");
  const [quoteItems, setQuoteItems] = useState([
    { description: "Government statutory fee", category: "government_fee", amount: "" },
    { description: "ONE UME professional service fee", category: "professional_fee", amount: "" }
  ]);
  const [validUntil, setValidUntil] = useState("");
  const [scopeNote, setScopeNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function loadSupport() {
    if (!functions || !applicationId) return;
    try {
      const res = await httpsCallable<{ applicationId: string }, { messages: any[]; quotations: any[] }>(
        functions,
        "listStaffApplicationSupport"
      )({ applicationId });
      setMessages(res.data.messages || []);
      setQuotations(res.data.quotations || []);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load messages and quotations.");
    }
  }

  useEffect(() => {
    loadSupport();
  }, [applicationId]);

  async function sendReply(e: FormEvent) {
    e.preventDefault();
    if (!functions) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await httpsCallable(functions, "sendApplicationMessage")({
        applicationId,
        body: msgText
      });
      setMsgText("");
      setNotice("Reply sent to client portal.");
      await loadSupport();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send message.");
    } finally {
      setBusy(false);
    }
  }

  async function issueQuote(e: FormEvent) {
    e.preventDefault();
    if (!functions) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const items = quoteItems
        .filter(x => x.description.trim() && Number(x.amount) > 0)
        .map(x => ({ ...x, amount: Number(x.amount) }));
      if (!items.length) throw new Error("Add at least one priced quotation line.");
      const res = await httpsCallable<any, { quotationNumber: string }>(
        functions,
        "createQuotation"
      )({
        applicationId,
        items,
        validUntil: validUntil || null,
        scopeNote
      });
      setNotice(`Quotation ${res.data.quotationNumber} sent to client.`);
      setScopeNote("");
      await loadSupport();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Quotation could not be created.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="authority-client-panel" style={{ marginTop: 22 }}>
      <div className="client-section-title">
        <h3>Client messages &amp; quotations</h3>
        <span>
          {messages.length} message(s) · {quotations.length} quotation(s)
        </span>
      </div>
      {error && <div className="alert error">{error}</div>}
      {notice && <div className="alert success">{notice}</div>}

      <div className="message-thread">
        {messages.length === 0 ? (
          <p className="empty">No messages on this application yet.</p>
        ) : (
          messages.map(m => (
            <div
              key={m.id}
              className={`message-bubble ${m.senderType === "client" ? "from-client" : "from-staff"}`}
            >
              <div className="message-meta">
                <b>
                  {m.senderName} ({m.senderType})
                </b>
                <small>{m.createdAt ? new Date(m.createdAt).toLocaleString() : "Just now"}</small>
              </div>
              <p>{m.body}</p>
            </div>
          ))
        )}
      </div>

      {canEdit && (
        <form className="upload-form" onSubmit={sendReply}>
          <label className="field">
            <span>Reply to client</span>
            <textarea
              rows={2}
              required
              minLength={2}
              value={msgText}
              onChange={e => setMsgText(e.target.value)}
              placeholder="Write a client-facing message..."
            />
          </label>
          <button className="btn btn-outline" disabled={busy || msgText.trim().length < 2}>
            Send client message
          </button>
        </form>
      )}

      {quotations.length > 0 && (
        <div style={{ marginTop: 14 }}>
          <h4>Issued quotations</h4>
          {quotations.map(q => (
            <div className="crm-history-row" key={q.id}>
              <b>{q.quotationNumber}</b>
              <span>
                NGN{" "}
                {(Number(q.totalKobo || 0) / 100).toLocaleString("en-NG", {
                  minimumFractionDigits: 2
                })}{" "}
                · {q.status}
                {q.clientDecisionNote ? ` (${q.clientDecisionNote})` : ""}
              </span>
            </div>
          ))}
        </div>
      )}

      {canEdit && (
        <form className="upload-form" onSubmit={issueQuote}>
          <h4>Issue itemised fee quotation</h4>
          {quoteItems.map((item, idx) => (
            <div key={idx} className="review-fields" style={{ margin: "6px 0" }}>
              <label className="field">
                <span>Description</span>
                <input
                  value={item.description}
                  onChange={e =>
                    setQuoteItems(v =>
                      v.map((x, j) => (j === idx ? { ...x, description: e.target.value } : x))
                    )
                  }
                />
              </label>
              <label className="field">
                <span>Fee category</span>
                <select
                  value={item.category}
                  onChange={e =>
                    setQuoteItems(v =>
                      v.map((x, j) => (j === idx ? { ...x, category: e.target.value } : x))
                    )
                  }
                >
                  <option value="government_fee">Government statutory fee</option>
                  <option value="professional_fee">ONE UME professional fee</option>
                  <option value="third_party_charge">Third-party charge</option>
                  <option value="other_expense">Other expense</option>
                  <option value="tax">Tax</option>
                </select>
              </label>
              <label className="field">
                <span>Amount (₦)</span>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={item.amount}
                  onChange={e =>
                    setQuoteItems(v =>
                      v.map((x, j) => (j === idx ? { ...x, amount: e.target.value } : x))
                    )
                  }
                />
              </label>
            </div>
          ))}
          <div className="admin-actions">
            <button
              type="button"
              className="table-action"
              onClick={() =>
                setQuoteItems(v => [
                  ...v,
                  { description: "", category: "professional_fee", amount: "" }
                ])
              }
            >
              + Add line
            </button>
          </div>
          <div className="review-fields">
            <label className="field">
              <span>Valid until (optional)</span>
              <input
                type="date"
                value={validUntil}
                onChange={e => setValidUntil(e.target.value)}
              />
            </label>
            <label className="field">
              <span>Scope / fee note</span>
              <input
                value={scopeNote}
                onChange={e => setScopeNote(e.target.value)}
                placeholder="e.g. Statutory and professional fees separated"
              />
            </label>
          </div>
          <button className="btn btn-primary" disabled={busy}>
            Issue quotation
          </button>
        </form>
      )}
    </div>
  );
}
