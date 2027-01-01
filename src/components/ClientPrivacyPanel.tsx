import { useEffect, useState, type FormEvent } from "react";
import { httpsCallable } from "firebase/functions";
import { ShieldCheck } from "lucide-react";
import { functions } from "../firebase";

export function ClientPrivacyPanel({ emailVerified }: { emailVerified: boolean }) {
  const [requests, setRequests] = useState<any[]>([]);
  const [retention, setRetention] = useState<any[]>([]);
  const [requestType, setRequestType] = useState("data_export");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  async function loadPrivacy() {
    if (!functions || !emailVerified) return;
    try {
      const res = await httpsCallable<{}, { requests: any[]; retentionSchedule: any[] }>(
        functions,
        "listClientPrivacyRequests"
      )({});
      setRequests(res.data.requests || []);
      setRetention(res.data.retentionSchedule || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load privacy settings.");
    }
  }

  useEffect(() => {
    loadPrivacy();
  }, [emailVerified]);

  async function exportMyData() {
    if (!functions) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const data = (await httpsCallable<{}, any>(functions, "exportClientPersonalData")({})).data;
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `one-ume-ndpa-export-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice("Your NDPA personal data export has been downloaded.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not export personal data.");
    } finally {
      setBusy(false);
    }
  }

  async function submitRequest(e: FormEvent) {
    e.preventDefault();
    if (!functions) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await httpsCallable<any, { requestReference: string }>(
        functions,
        "submitPrivacyRequest"
      )({ requestType, reason });
      setNotice(`Privacy request ${res.data.requestReference} logged.`);
      setReason("");
      await loadPrivacy();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Privacy request could not be submitted.");
    } finally {
      setBusy(false);
    }
  }

  if (!emailVerified) return null;

  return (
    <div className="authority-client-panel">
      <div className="client-section-title">
        <h3>
          <ShieldCheck size={16} /> NDPA Data Privacy, Retention &amp; Rights
        </h3>
        <button type="button" className="btn btn-outline" disabled={busy} onClick={exportMyData}>
          Download my personal data (JSON)
        </button>
      </div>
      {error && <div className="alert error">{error}</div>}
      {notice && <div className="alert success">{notice}</div>}

      <p style={{ fontSize: 11, color: "#536176", lineHeight: 1.6 }}>
        Under the Nigeria Data Protection Act (NDPA), you may request access/portability,
        rectification, restriction, consent withdrawal or erasure/anonymisation. Statutory tax,
        payment and executed regulatory records remain subject to mandatory legal retention.
      </p>

      {retention.length > 0 && (
        <div className="admin-table-wrap" style={{ marginTop: 10 }}>
          <table className="admin-table">
            <thead>
              <tr>
                <th>Record group</th>
                <th>Retention</th>
                <th>Legal basis</th>
              </tr>
            </thead>
            <tbody>
              {retention.map(r => (
                <tr key={r.recordGroup}>
                  <td>
                    <b>{r.recordGroup}</b>
                  </td>
                  <td>{Math.round(Number(r.retentionDays || 0) / 365)} year(s)</td>
                  <td>{r.legalBasis}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <form className="upload-form" onSubmit={submitRequest}>
        <h4>Submit an NDPA data-subject request</h4>
        <label className="field">
          <span>Request type</span>
          <select value={requestType} onChange={e => setRequestType(e.target.value)}>
            <option value="data_export">Data access / portability confirmation</option>
            <option value="rectification">Rectification of personal records</option>
            <option value="erasure_anonymisation">Erasure / profile anonymisation</option>
            <option value="consent_withdrawal">Withdraw optional processing consent</option>
            <option value="processing_restriction">Restrict processing</option>
          </select>
        </label>
        <label className="field">
          <span>Details / scope</span>
          <textarea
            rows={2}
            required={requestType !== "data_export"}
            value={reason}
            onChange={e => setReason(e.target.value)}
            placeholder="Describe what you would like updated, restricted or anonymised..."
          />
        </label>
        <button className="btn btn-outline" disabled={busy}>
          Submit NDPA request
        </button>
      </form>

      {requests.length > 0 && (
        <div className="document-review-list" style={{ marginTop: 12 }}>
          {requests.map(r => (
            <div className="document-review-card" key={r.id}>
              <div className="document-review-top">
                <div>
                  <b>
                    {r.requestReference} · {String(r.requestType).replaceAll("_", " ")}
                  </b>
                  {r.reason && <small>{r.reason}</small>}
                  {r.resolutionNote && <small className="document-client-note">{r.resolutionNote}</small>}
                </div>
                <span className="status-pill">{String(r.status).replaceAll("_", " ")}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
