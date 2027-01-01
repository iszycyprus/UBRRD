import { useEffect, useState, type FormEvent } from "react";
import { httpsCallable } from "firebase/functions";
import { functions } from "../firebase";
import { NiceClassAssistant } from "./NiceClassAssistant";

export function ClientIpPanel({
  emailVerified,
  selectedApplicationId
}: {
  emailVerified: boolean;
  selectedApplicationId?: string;
}) {
  const [matters, setMatters] = useState<any[]>([]);
  const [searches, setSearches] = useState<any[]>([]);
  const [markName, setMarkName] = useState("");
  const [markType, setMarkType] = useState("Word mark");
  const [niceClasses, setNiceClasses] = useState<number[]>([35]);
  const [goodsServices, setGoodsServices] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function loadIpPortfolio() {
    if (!functions || !emailVerified) return;
    try {
      const call = httpsCallable<{}, { matters: any[]; searches: any[] }>(
        functions,
        "getClientIpPortfolio"
      );
      const res = await call({});
      setMatters(res.data.matters || []);
      setSearches(res.data.searches || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load IP portfolio.");
    }
  }

  useEffect(() => {
    loadIpPortfolio();
  }, [emailVerified]);

  async function submitSearch(e: FormEvent) {
    e.preventDefault();
    if (!functions) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const call = httpsCallable<any, { searchReference: string }>(functions, "requestIpSearch");
      const res = await call({
        markName,
        markType,
        niceClasses,
        goodsServices,
        applicationId: selectedApplicationId || null
      });
      setNotice(`Trademark availability search ${res.data.searchReference} submitted.`);
      setMarkName("");
      setGoodsServices("");
      await loadIpPortfolio();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Search request could not be submitted.");
    } finally {
      setBusy(false);
    }
  }

  function toggleClass(num: number) {
    setNiceClasses(prev =>
      prev.includes(num) ? prev.filter(x => x !== num) : [...prev, num].sort((a, b) => a - b)
    );
  }

  if (!emailVerified) return null;

  return (
    <div className="authority-client-panel">
      <div className="client-section-title">
        <h3>IPO Nigeria &amp; IP Portfolio</h3>
        <span>
          {matters.length} matter(s) · {searches.length} search(es)
        </span>
      </div>
      {error && <div className="alert error">{error}</div>}
      {notice && <div className="alert success">{notice}</div>}

      {matters.length === 0 ? (
        <p className="empty">No trademark, patent or industrial design matters are on your portfolio yet.</p>
      ) : (
        matters.map(m => (
          <article className="document-review-card" key={m.id}>
            <div className="document-review-top">
              <div>
                <b>
                  {m.matterReference} · {m.title}
                </b>
                <small>
                  {String(m.matterType).replaceAll("_", " ")} · Stage:{" "}
                  {String(m.stage).replaceAll("_", " ")}
                </small>
                {m.niceClasses?.length > 0 && (
                  <small>Nice Class(es): {m.niceClasses.join(", ")}</small>
                )}
                {m.filingNumber && <small>IPO Nigeria File #: {m.filingNumber}</small>}
                {m.certificateNumber && <small>Certificate #: {m.certificateNumber}</small>}
                {m.agentName && <small>Assigned IP counsel/agent: {m.agentName}</small>}
                {m.renewalDueDate && (
                  <small>
                    Renewal due: {m.renewalDueDate}
                    {m.renewalAlert === "due_soon" || m.renewalAlert === "overdue"
                      ? ` (${m.renewalAlert.replace("_", " ")})`
                      : ""}
                  </small>
                )}
              </div>
              <span className="status-pill">{String(m.stage).replaceAll("_", " ")}</span>
            </div>
          </article>
        ))
      )}

      {searches.length > 0 && (
        <div style={{ marginTop: 14 }}>
          <h4>Trademark availability searches</h4>
          {searches.map(s => (
            <article className="document-review-card" key={s.id}>
              <div className="document-review-top">
                <div>
                  <b>
                    {s.searchReference} · {s.markName} ({s.markType})
                  </b>
                  <small>Nice Class(es): {(s.niceClasses || []).join(", ")}</small>
                  {s.registrySearchRef && <small>Registry ref: {s.registrySearchRef}</small>}
                  {s.conflictingMarks && <small>Conflicts noted: {s.conflictingMarks}</small>}
                  {s.findingsSummary && (
                    <small className="document-client-note">Findings: {s.findingsSummary}</small>
                  )}
                </div>
                <span className="status-pill">{String(s.status).replaceAll("_", " ")}</span>
              </div>
            </article>
          ))}
        </div>
      )}

      <form className="upload-form" onSubmit={submitSearch}>
        <h4>Request trademark availability search</h4>
        <p>
          Check proposed marks across Nice classes (1–45) before filing. Search clearance reduces
          conflict risk but does not guarantee IPO Nigeria acceptance.
        </p>
        <label className="field">
          <span>Proposed trademark / brand name</span>
          <input
            required
            minLength={2}
            value={markName}
            onChange={e => setMarkName(e.target.value)}
            placeholder="e.g. ONE UME"
          />
        </label>
        <label className="field">
          <span>Mark type</span>
          <select value={markType} onChange={e => setMarkType(e.target.value)}>
            <option>Word mark</option>
            <option>Logo / device</option>
            <option>Word and logo</option>
          </select>
        </label>
        <label className="field">
          <span>Goods or services covered</span>
          <textarea
            rows={2}
            required
            minLength={3}
            value={goodsServices}
            onChange={e => setGoodsServices(e.target.value)}
            placeholder="Describe the products or services for this mark..."
          />
        </label>
        <NiceClassAssistant
          compact
          selectedClasses={niceClasses}
          onToggleClass={toggleClass}
        />
        <button className="btn btn-primary" disabled={busy || niceClasses.length === 0}>
          {busy ? "Submitting…" : "Request availability search"}
        </button>
      </form>
    </div>
  );
}
