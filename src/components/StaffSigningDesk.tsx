import { useEffect, useState, type FormEvent, type ReactElement } from "react";
import { Link } from "react-router-dom";
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, type User } from "firebase/auth";
import { collection, doc, getDoc, getDocs, orderBy, query } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { auth, db, functions } from "../firebase";
import { SignaturePad, type SignatureStrokes } from "./SignaturePad";
import { triggerPdfDownload } from "./SigningWorkspace";

const signingReadRoles = ["super_admin", "desk_manager", "registration_officer", "document_reviewer", "auditor"];
const signingWriteRoles = ["super_admin", "desk_manager", "registration_officer"];

export function StaffSigningDesk({
  Header,
  Footer
}: {
  Header: () => ReactElement;
  Footer: () => ReactElement;
}) {
  const [user, setUser] = useState<User | null>(null);
  const [role, setRole] = useState("");
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const [applications, setApplications] = useState<any[]>([]);
  const [instruments, setInstruments] = useState<any[]>([]);
  const [createForm, setCreateForm] = useState({
    applicationId: "",
    instrumentType: "letter_of_authorisation",
    authorityLevel: "2",
    agentName: "",
    agentRegistrationNumber: "",
    requiresWitness: false,
    requiresCountersignature: true,
    notarisationRequired: false,
    customClause: ""
  });

  const [activeCounterId, setActiveCounterId] = useState("");
  const [countersignerName, setCountersignerName] = useState("");
  const [roleTitle, setRoleTitle] = useState("Desk Manager / Authorised Representative");
  const [counterStrokes, setCounterStrokes] = useState<SignatureStrokes>([]);

  const [notaryForms, setNotaryForms] = useState<Record<string, { notaryName: string; notaryLicenseNumber: string; notarisedDate: string; notarisedDocumentId: string }>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function loadAll() {
    if (!functions || !db) return;
    const [instRes, appSnap] = await Promise.all([
      httpsCallable<{}, { role: string; instruments: any[] }>(functions, "listExecutionInstruments")({}),
      getDocs(query(collection(db, "applications"), orderBy("createdAt", "desc")))
    ]);
    setInstruments(instRes.data.instruments || []);
    setApplications(appSnap.docs.map(d => ({ id: d.id, ...d.data() })));
  }

  useEffect(() => {
    if (!auth || !db) {
      setLoading(false);
      return;
    }
    const firebaseAuth = auth;
    const firestore = db;
    const unsub = onAuthStateChanged(firebaseAuth, async current => {
      setUser(current);
      setRole("");
      if (!current) {
        setLoading(false);
        return;
      }
      try {
        const profile = await getDoc(doc(firestore, "users", current.uid));
        const r = String(profile.data()?.role || "");
        if (!profile.exists() || profile.data()?.active !== true || !signingReadRoles.includes(r)) {
          setError("This account is not authorised for the Signing & Execution Desk.");
          await signOut(firebaseAuth);
          setLoading(false);
          return;
        }
        setRole(r);
        await loadAll();
        setError("");
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not load signing desk.");
      } finally {
        setLoading(false);
      }
    });
    return unsub;
  }, []);

  async function login(e: FormEvent) {
    e.preventDefault();
    if (!auth) return;
    setBusy(true);
    setError("");
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch {
      setError("Sign-in failed. Check your staff credentials.");
    } finally {
      setBusy(false);
    }
  }

  async function issueInstrument(e: FormEvent) {
    e.preventDefault();
    if (!functions) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const call = httpsCallable<any, { instrumentReference: string }>(functions, "createExecutionInstrument");
      const res = await call({
        ...createForm,
        authorityLevel: Number(createForm.authorityLevel)
      });
      setNotice(`Issued ${res.data.instrumentReference} to client portal.`);
      setCreateForm(v => ({ ...v, customClause: "" }));
      await loadAll();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not issue instrument.");
    } finally {
      setBusy(false);
    }
  }

  async function submitCountersignature(e: FormEvent, instrumentId: string) {
    e.preventDefault();
    if (!functions) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const call = httpsCallable<any, { status: string; evidenceHash: string }>(
        functions,
        "countersignExecutionInstrument"
      );
      const res = await call({
        instrumentId,
        countersignerName,
        roleTitle,
        strokes: counterStrokes
      });
      setNotice(`Countersigned. Evidence hash: ${res.data.evidenceHash.slice(0, 20)}...`);
      setActiveCounterId("");
      setCounterStrokes([]);
      await loadAll();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not countersign instrument.");
    } finally {
      setBusy(false);
    }
  }

  async function submitNotarisation(e: FormEvent, instrumentId: string) {
    e.preventDefault();
    if (!functions) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const form = notaryForms[instrumentId] || { notaryName: "", notaryLicenseNumber: "", notarisedDate: "", notarisedDocumentId: "" };
      const call = httpsCallable(functions, "recordInstrumentNotarisation");
      await call({ instrumentId, ...form });
      setNotice("Notarisation verified and execution completed.");
      await loadAll();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not record notarisation.");
    } finally {
      setBusy(false);
    }
  }

  async function downloadPdf(instrumentId: string) {
    if (!functions) return;
    setBusy(true);
    setError("");
    try {
      const call = httpsCallable<{ instrumentId: string }, { fileName: string; pdfBase64: string }>(
        functions,
        "downloadSignedInstrumentPdf"
      );
      const res = await call({ instrumentId });
      triggerPdfDownload(res.data.fileName, res.data.pdfBase64);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not download PDF.");
    } finally {
      setBusy(false);
    }
  }

  const canWrite = signingWriteRoles.includes(role);

  if (loading) {
    return (
      <>
        <Header />
        <main className="portal-page">
          <div className="portal-card">Loading Signing &amp; Execution Desk…</div>
        </main>
        <Footer />
      </>
    );
  }

  return (
    <>
      <Header />
      <main className="portal-page">
        <div className="container">
          {!user ? (
            <div className="portal-auth">
              <div className="eyebrow dark-eyebrow">LEGAL EXECUTION &amp; SIGNING</div>
              <h1>Signing &amp; Notarisation Desk</h1>
              <form onSubmit={login}>
                <label className="field">
                  <span>Work email</span>
                  <input type="email" required value={email} onChange={e => setEmail(e.target.value)} />
                </label>
                <label className="field">
                  <span>Password</span>
                  <input type="password" required value={password} onChange={e => setPassword(e.target.value)} />
                </label>
                <button className="btn btn-primary" disabled={busy}>
                  Sign in
                </button>
              </form>
              {error && <div className="alert error">{error}</div>}
            </div>
          ) : (
            <div className="client-dashboard">
              <div className="client-top">
                <div>
                  <div className="eyebrow dark-eyebrow">PHASE 19 · UNIVERSAL EXECUTION ENGINE</div>
                  <h1>Signing &amp; Notarisation Desk</h1>
                  <p>
                    {user.email} · {role.replaceAll("_", " ")} · Cryptographic SHA-256 evidence,
                    witnesses, countersignatures &amp; PDF execution records.
                  </p>
                </div>
                <div className="admin-actions">
                  <Link className="btn btn-outline" to="/admin">
                    Registration desk
                  </Link>
                  <button className="btn btn-outline" onClick={() => loadAll()}>
                    Refresh
                  </button>
                  <button className="btn btn-outline" onClick={() => signOut(auth!)}>
                    Sign out
                  </button>
                </div>
              </div>

              {error && <div className="alert error">{error}</div>}
              {notice && <div className="alert success">{notice}</div>}

              {canWrite && (
                <section className="document-review-section">
                  <div className="admin-list-head">
                    <h2>Issue legal instrument for client signature</h2>
                    <span>Generates canonical SHA-256 document body</span>
                  </div>
                  <form className="review-fields" onSubmit={issueInstrument}>
                    <label className="field">
                      <span>Application</span>
                      <select
                        required
                        value={createForm.applicationId}
                        onChange={e => setCreateForm(v => ({ ...v, applicationId: e.target.value }))}
                      >
                        <option value="">Select application</option>
                        {applications.map(a => (
                          <option key={a.id} value={a.id}>
                            {a.reference} · {a.serviceTitle} · {a.answers?.businessName || a.answers?.email}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      <span>Instrument type</span>
                      <select
                        value={createForm.instrumentType}
                        onChange={e => setCreateForm(v => ({ ...v, instrumentType: e.target.value }))}
                      >
                        <option value="letter_of_authorisation">Letter of Authorisation</option>
                        <option value="special_power_of_attorney">Special Power of Attorney</option>
                        <option value="regulatory_agent_appointment">Regulatory Agent Appointment</option>
                        <option value="ip_authorisation_form_1">IPO Nigeria Form 1 Authorisation</option>
                        <option value="client_service_engagement">Service Engagement</option>
                        <option value="statutory_declaration">Statutory Declaration</option>
                      </select>
                    </label>
                    <label className="field">
                      <span>Authority level</span>
                      <select
                        value={createForm.authorityLevel}
                        onChange={e => setCreateForm(v => ({ ...v, authorityLevel: e.target.value }))}
                      >
                        <option value="1">Level 1 — Administrative assistance</option>
                        <option value="2">Level 2 — Regulatory agent appointment</option>
                        <option value="3">Level 3 — Special Power of Attorney</option>
                      </select>
                    </label>
                    <label className="field">
                      <span>Designated agent / counsel name (optional)</span>
                      <input
                        value={createForm.agentName}
                        onChange={e => setCreateForm(v => ({ ...v, agentName: e.target.value }))}
                      />
                    </label>
                    <label className="field">
                      <span>Agent registration number (optional)</span>
                      <input
                        value={createForm.agentRegistrationNumber}
                        onChange={e =>
                          setCreateForm(v => ({ ...v, agentRegistrationNumber: e.target.value }))
                        }
                      />
                    </label>
                    <div className="field">
                      <span>Execution controls</span>
                      <div className="admin-actions">
                        <label className="inline-check">
                          <input
                            type="checkbox"
                            checked={createForm.requiresWitness}
                            onChange={e =>
                              setCreateForm(v => ({ ...v, requiresWitness: e.target.checked }))
                            }
                          />
                          Witness required
                        </label>
                        <label className="inline-check">
                          <input
                            type="checkbox"
                            checked={createForm.requiresCountersignature}
                            onChange={e =>
                              setCreateForm(v => ({ ...v, requiresCountersignature: e.target.checked }))
                            }
                          />
                          Countersignature required
                        </label>
                        <label className="inline-check">
                          <input
                            type="checkbox"
                            checked={createForm.notarisationRequired}
                            onChange={e =>
                              setCreateForm(v => ({ ...v, notarisationRequired: e.target.checked }))
                            }
                          />
                          Notarisation required
                        </label>
                      </div>
                    </div>
                    <label className="field full">
                      <span>Specific transaction clause (optional)</span>
                      <textarea
                        rows={2}
                        value={createForm.customClause}
                        onChange={e => setCreateForm(v => ({ ...v, customClause: e.target.value }))}
                      />
                    </label>
                    <button className="btn btn-primary" disabled={busy || !createForm.applicationId}>
                      Issue instrument
                    </button>
                  </form>
                </section>
              )}

              <section className="document-review-section">
                <div className="admin-list-head">
                  <h2>Execution Instruments &amp; Evidence Register</h2>
                  <span>{instruments.length} record(s)</span>
                </div>
                {instruments.length === 0 ? (
                  <p className="empty">No execution instruments created yet.</p>
                ) : (
                  <div className="document-review-list">
                    {instruments.map(inst => (
                      <article className="document-review-card" key={inst.id}>
                        <div className="document-review-top">
                          <div>
                            <b>
                              {inst.instrumentReference} · {inst.title}
                            </b>
                            <small>
                              App: {inst.applicationReference} · Client: {inst.clientName} ({inst.clientEmail})
                            </small>
                            <small>Evidence SHA-256: {inst.evidenceHash}</small>
                            {inst.clientSigner && (
                              <small>
                                Client signed: {inst.clientSigner.name} at {inst.clientSigner.signedAt}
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

                        <div className="admin-actions" style={{ marginTop: 10 }}>
                          <button
                            type="button"
                            className="btn btn-outline"
                            disabled={busy}
                            onClick={() => downloadPdf(inst.id)}
                          >
                            Download Signed PDF
                          </button>
                          {canWrite && inst.status === "awaiting_countersignature" && (
                            <button
                              type="button"
                              className="btn btn-primary"
                              onClick={() =>
                                setActiveCounterId(activeCounterId === inst.id ? "" : inst.id)
                              }
                            >
                              {activeCounterId === inst.id ? "Cancel" : "Countersign"}
                            </button>
                          )}
                        </div>

                        {canWrite && activeCounterId === inst.id && inst.status === "awaiting_countersignature" && (
                          <form className="upload-form" onSubmit={e => submitCountersignature(e, inst.id)}>
                            <h4>Staff / Representative Countersignature</h4>
                            <div className="review-fields">
                              <label className="field">
                                <span>Countersigner full name</span>
                                <input
                                  required
                                  minLength={3}
                                  value={countersignerName}
                                  onChange={e => setCountersignerName(e.target.value)}
                                />
                              </label>
                              <label className="field">
                                <span>Capacity / title</span>
                                <input
                                  required
                                  value={roleTitle}
                                  onChange={e => setRoleTitle(e.target.value)}
                                />
                              </label>
                            </div>
                            <SignaturePad
                              label="Countersignature"
                              strokes={counterStrokes}
                              onChange={setCounterStrokes}
                            />
                            <button className="btn btn-primary" disabled={busy || counterStrokes.length === 0}>
                              Save countersignature
                            </button>
                          </form>
                        )}

                        {canWrite && inst.status === "awaiting_notarisation" && (
                          <form className="upload-form" onSubmit={e => submitNotarisation(e, inst.id)}>
                            <h4>Verify Notary Public / Commissioner for Oaths execution</h4>
                            <div className="review-fields">
                              <label className="field">
                                <span>Notary Public / Commissioner name</span>
                                <input
                                  required
                                  minLength={3}
                                  value={notaryForms[inst.id]?.notaryName || ""}
                                  onChange={e =>
                                    setNotaryForms(v => ({
                                      ...v,
                                      [inst.id]: {
                                        ...(v[inst.id] || { notaryName: "", notaryLicenseNumber: "", notarisedDate: "", notarisedDocumentId: "" }),
                                        notaryName: e.target.value
                                      }
                                    }))
                                  }
                                />
                              </label>
                              <label className="field">
                                <span>Commission / seal number</span>
                                <input
                                  value={notaryForms[inst.id]?.notaryLicenseNumber || ""}
                                  onChange={e =>
                                    setNotaryForms(v => ({
                                      ...v,
                                      [inst.id]: {
                                        ...(v[inst.id] || { notaryName: "", notaryLicenseNumber: "", notarisedDate: "", notarisedDocumentId: "" }),
                                        notaryLicenseNumber: e.target.value
                                      }
                                    }))
                                  }
                                />
                              </label>
                              <label className="field">
                                <span>Notarisation date</span>
                                <input
                                  type="date"
                                  required
                                  value={notaryForms[inst.id]?.notarisedDate || ""}
                                  onChange={e =>
                                    setNotaryForms(v => ({
                                      ...v,
                                      [inst.id]: {
                                        ...(v[inst.id] || { notaryName: "", notaryLicenseNumber: "", notarisedDate: "", notarisedDocumentId: "" }),
                                        notarisedDate: e.target.value
                                      }
                                    }))
                                  }
                                />
                              </label>
                              <label className="field">
                                <span>Uploaded notarised document ID (optional)</span>
                                <input
                                  value={notaryForms[inst.id]?.notarisedDocumentId || ""}
                                  onChange={e =>
                                    setNotaryForms(v => ({
                                      ...v,
                                      [inst.id]: {
                                        ...(v[inst.id] || { notaryName: "", notaryLicenseNumber: "", notarisedDate: "", notarisedDocumentId: "" }),
                                        notarisedDocumentId: e.target.value
                                      }
                                    }))
                                  }
                                />
                              </label>
                            </div>
                            <button className="btn btn-primary" disabled={busy}>
                              Verify notarisation &amp; complete execution
                            </button>
                          </form>
                        )}
                      </article>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      </main>
      <Footer />
    </>
  );
}
