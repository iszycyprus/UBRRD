import { useEffect, useState, type FormEvent } from "react";
import { httpsCallable } from "firebase/functions";
import { FileCheck2, ShieldCheck } from "lucide-react";
import { functions } from "../firebase";
import { SignaturePad, type SignatureStrokes } from "./SignaturePad";

export function triggerPdfDownload(fileName: string, pdfBase64: string) {
  const binary = atob(pdfBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const blob = new Blob([bytes], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

export function SigningWorkspace({
  emailVerified,
  selectedApplicationId
}: {
  emailVerified: boolean;
  selectedApplicationId?: string;
}) {
  const [instruments, setInstruments] = useState<any[]>([]);
  const [instrumentType, setInstrumentType] = useState("letter_of_authorisation");
  const [requiresWitness, setRequiresWitness] = useState(false);
  const [customClause, setCustomClause] = useState("");

  const [signingId, setSigningId] = useState("");
  const [signerName, setSignerName] = useState("");
  const [strokes, setStrokes] = useState<SignatureStrokes>([]);
  const [includeWitness, setIncludeWitness] = useState(false);
  const [witnessName, setWitnessName] = useState("");
  const [witnessEmail, setWitnessEmail] = useState("");
  const [witnessRelationship, setWitnessRelationship] = useState("");
  const [witnessStrokes, setWitnessStrokes] = useState<SignatureStrokes>([]);
  const [acknowledged, setAcknowledged] = useState(false);

  const [verifyHashInput, setVerifyHashInput] = useState("");
  const [verifyResult, setVerifyResult] = useState<any>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function loadInstruments() {
    if (!functions || !emailVerified) return;
    try {
      const call = httpsCallable<{}, { instruments: any[] }>(functions, "listExecutionInstruments");
      const res = await call({});
      setInstruments(res.data.instruments || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load signing instruments.");
    }
  }

  useEffect(() => {
    loadInstruments();
  }, [emailVerified]);

  async function createInstrument(e: FormEvent) {
    e.preventDefault();
    if (!functions || !selectedApplicationId) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const call = httpsCallable<any, { instrumentReference: string; documentBodyHash: string }>(
        functions,
        "createExecutionInstrument"
      );
      const res = await call({
        applicationId: selectedApplicationId,
        instrumentType,
        requiresWitness,
        requiresCountersignature: true,
        customClause
      });
      setNotice(
        `Instrument ${res.data.instrumentReference} prepared (SHA-256: ${res.data.documentBodyHash.slice(0, 16)}...). Sign it below.`
      );
      setCustomClause("");
      await loadInstruments();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create instrument.");
    } finally {
      setBusy(false);
    }
  }

  async function submitSignature(e: FormEvent, inst: any) {
    e.preventDefault();
    if (!functions) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const call = httpsCallable<any, { status: string; evidenceHash: string; pdfSha256: string }>(
        functions,
        "signExecutionInstrument"
      );
      const res = await call({
        instrumentId: inst.id,
        signerName,
        strokes,
        acknowledged,
        ...(inst.requiresWitness || includeWitness
          ? {
              witnessName,
              witnessEmail,
              witnessRelationship,
              witnessStrokes
            }
          : {})
      });
      setNotice(
        `Signed successfully. Evidence hash: ${res.data.evidenceHash.slice(0, 20)}... · Status: ${res.data.status.replaceAll("_", " ")}`
      );
      setSigningId("");
      setStrokes([]);
      setWitnessStrokes([]);
      setAcknowledged(false);
      await loadInstruments();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Signature could not be recorded.");
    } finally {
      setBusy(false);
    }
  }

  async function downloadPdf(instrumentId: string) {
    if (!functions) return;
    setBusy(true);
    setError("");
    try {
      const call = httpsCallable<{ instrumentId: string }, { fileName: string; pdfBase64: string; pdfSha256: string }>(
        functions,
        "downloadSignedInstrumentPdf"
      );
      const res = await call({ instrumentId });
      triggerPdfDownload(res.data.fileName, res.data.pdfBase64);
      setNotice(`Downloaded ${res.data.fileName} (PDF SHA-256: ${res.data.pdfSha256.slice(0, 20)}...)`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Signed PDF could not be generated.");
    } finally {
      setBusy(false);
    }
  }

  async function verifyHash(e: FormEvent) {
    e.preventDefault();
    if (!functions) return;
    setBusy(true);
    setError("");
    try {
      const call = httpsCallable<{ hash: string }, any>(functions, "verifyDocumentHash");
      const res = await call({ hash: verifyHashInput });
      setVerifyResult(res.data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Hash verification failed.");
    } finally {
      setBusy(false);
    }
  }

  if (!emailVerified) return null;

  const appInstruments = selectedApplicationId
    ? instruments.filter(i => i.applicationId === selectedApplicationId)
    : instruments;

  return (
    <div className="authority-client-panel">
      <div className="client-section-title">
        <h3>Universal Signature &amp; Legal Document Execution</h3>
        <span>{appInstruments.length} instrument(s)</span>
      </div>
      {error && <div className="alert error">{error}</div>}
      {notice && <div className="alert success">{notice}</div>}

      {appInstruments.length === 0 ? (
        <p className="empty">No executable instruments have been generated for this application yet.</p>
      ) : (
        <div className="document-review-list">
          {appInstruments.map(inst => (
            <article className="document-review-card" key={inst.id}>
              <div className="document-review-top">
                <div>
                  <b>
                    {inst.instrumentReference} · {inst.title}
                  </b>
                  <small>
                    Level {inst.authorityLevel} ·{" "}
                    {inst.requiresWitness ? "Witness required" : "Witness optional"} ·{" "}
                    {inst.notarisationRequired ? `Notarisation: ${inst.notarisationStatus}` : "No notarisation flagged"}
                  </small>
                  <small>Body SHA-256: {inst.documentBodyHash}</small>
                  <small>Evidence SHA-256: {inst.evidenceHash}</small>
                  {inst.pdfSha256 && <small>Signed PDF SHA-256: {inst.pdfSha256}</small>}
                  {inst.clientSigner && (
                    <small>
                      Client signed: {inst.clientSigner.name} ({inst.clientSigner.signedAt})
                    </small>
                  )}
                  {inst.witnessSigner && (
                    <small>
                      Witnessed by: {inst.witnessSigner.name} ({inst.witnessSigner.email})
                    </small>
                  )}
                  {inst.countersigner && (
                    <small>
                      Countersigned by: {inst.countersigner.name} ({inst.countersigner.roleTitle})
                    </small>
                  )}
                </div>
                <span className="status-pill">{String(inst.status).replaceAll("_", " ")}</span>
              </div>

              <pre className="instrument-preview">{inst.bodyText}</pre>

              <div className="admin-actions" style={{ marginTop: 10 }}>
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={busy}
                  onClick={() => downloadPdf(inst.id)}
                >
                  <FileCheck2 size={15} /> Download Signed PDF
                </button>
                {inst.status === "awaiting_client_signature" && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => setSigningId(signingId === inst.id ? "" : inst.id)}
                  >
                    {signingId === inst.id ? "Close signature pad" : "Sign instrument now"}
                  </button>
                )}
              </div>

              {signingId === inst.id && inst.status === "awaiting_client_signature" && (
                <form className="upload-form" onSubmit={e => submitSignature(e, inst)}>
                  <h4>Execute {inst.title}</h4>
                  <label className="field">
                    <span>Full legal name of signer</span>
                    <input
                      required
                      minLength={3}
                      value={signerName}
                      onChange={e => setSignerName(e.target.value)}
                      placeholder="Enter your full legal name"
                    />
                  </label>
                  <SignaturePad label="Primary signature" strokes={strokes} onChange={setStrokes} />

                  {!inst.requiresWitness && (
                    <label className="check-row">
                      <input
                        type="checkbox"
                        checked={includeWitness}
                        onChange={e => setIncludeWitness(e.target.checked)}
                      />
                      <span>Add an attesting witness signature (optional)</span>
                    </label>
                  )}

                  {(inst.requiresWitness || includeWitness) && (
                    <div className="catalog-subpanel">
                      <h4>Witness attestation</h4>
                      <div className="review-fields">
                        <label className="field">
                          <span>Witness full name</span>
                          <input
                            required
                            minLength={3}
                            value={witnessName}
                            onChange={e => setWitnessName(e.target.value)}
                          />
                        </label>
                        <label className="field">
                          <span>Witness email</span>
                          <input
                            type="email"
                            required
                            value={witnessEmail}
                            onChange={e => setWitnessEmail(e.target.value)}
                          />
                        </label>
                        <label className="field full">
                          <span>Relationship / capacity</span>
                          <input
                            value={witnessRelationship}
                            onChange={e => setWitnessRelationship(e.target.value)}
                            placeholder="e.g. Director / Company Secretary / Legal Witness"
                          />
                        </label>
                      </div>
                      <SignaturePad
                        label="Witness signature"
                        strokes={witnessStrokes}
                        onChange={setWitnessStrokes}
                      />
                    </div>
                  )}

                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={acknowledged}
                      onChange={e => setAcknowledged(e.target.checked)}
                    />
                    <span>
                      I confirm I have read this instrument and intend my electronic signature above
                      to serve as my binding instruction. I understand that where a regulator
                      requires wet-ink execution or notarisation, physical/notarised copies may still
                      be required.
                    </span>
                  </label>
                  <button className="btn btn-primary" disabled={busy || !acknowledged || strokes.length === 0}>
                    {busy ? "Recording cryptographic signature…" : "Confirm & sign instrument"}
                  </button>
                </form>
              )}
            </article>
          ))}
        </div>
      )}

      {selectedApplicationId && (
        <form className="upload-form" onSubmit={createInstrument}>
          <h4>Generate new instrument for signature</h4>
          <label className="field">
            <span>Instrument template</span>
            <select value={instrumentType} onChange={e => setInstrumentType(e.target.value)}>
              <option value="letter_of_authorisation">Letter of Authorisation (Admin / Coordination)</option>
              <option value="special_power_of_attorney">Special Power of Attorney (Witnessed)</option>
              <option value="regulatory_agent_appointment">Regulatory Agent Appointment</option>
              <option value="ip_authorisation_form_1">IPO Nigeria Authorisation of Agent (Form 1)</option>
              <option value="client_service_engagement">Client Service Engagement &amp; Fee Acknowledgement</option>
              <option value="statutory_declaration">Applicant Accuracy Declaration</option>
            </select>
          </label>
          <label className="check-row">
            <input
              type="checkbox"
              checked={requiresWitness}
              onChange={e => setRequiresWitness(e.target.checked)}
            />
            <span>Require a witness signature on this instrument</span>
          </label>
          <label className="field">
            <span>Additional transaction instructions (optional)</span>
            <textarea
              rows={2}
              value={customClause}
              onChange={e => setCustomClause(e.target.value)}
              placeholder="Optional scope notes..."
            />
          </label>
          <button className="btn btn-outline" disabled={busy}>
            Generate instrument for signature
          </button>
        </form>
      )}

      <form className="upload-form" onSubmit={verifyHash}>
        <h4>
          <ShieldCheck size={15} /> Verify document or PDF SHA-256 hash
        </h4>
        <div className="queue-tools" style={{ padding: 0 }}>
          <input
            value={verifyHashInput}
            onChange={e => setVerifyHashInput(e.target.value)}
            placeholder="Paste 64-character SHA-256 hash..."
            minLength={64}
            maxLength={64}
          />
          <button className="btn btn-outline" disabled={busy || verifyHashInput.trim().length !== 64}>
            Verify integrity
          </button>
        </div>
        {verifyResult && (
          <div className={`alert ${verifyResult.verified ? "success" : "error"}`}>
            {verifyResult.verified
              ? `MATCH VERIFIED (${verifyResult.matchedField}): ${verifyResult.instrumentReference} · ${verifyResult.title} · Status: ${verifyResult.status}`
              : "No matching execution instrument was found for that SHA-256 digest."}
          </div>
        )}
      </form>
    </div>
  );
}
