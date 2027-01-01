import { useEffect, useMemo, useState, type FormEvent, type ReactElement } from "react";
import { Link } from "react-router-dom";
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, type User } from "firebase/auth";
import { collection, doc, getDoc, getDocs, orderBy, query } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { ArrowUpRight, CheckCircle2, ShieldCheck } from "lucide-react";
import { auth, db, functions } from "../firebase";

const permittedRoles = ["super_admin", "desk_manager", "registration_officer"];

export function RegulatoryFilingDesk({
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
  const [filings, setFilings] = useState<any[]>([]);
  const [templates, setTemplates] = useState<any[]>([]);
  const [verifiedAgents, setVerifiedAgents] = useState<any[]>([]);
  const [workflowFilter, setWorkflowFilter] = useState("all");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const [createForm, setCreateForm] = useState({
    applicationId: "",
    regulator: "Corporate Affairs Commission",
    filingType: "Entity Registration (BN / LTD / IT / LLP)",
    externalReference: "",
    nextActionDate: ""
  });
  const [edits, setEdits] = useState<Record<string, any>>({});
  const [sourceEdits, setSourceEdits] = useState<Record<string, { officialSourceUrl: string; sourceReferenceNote: string }>>({});
  const [queryForms, setQueryForms] = useState<Record<string, { title: string; description: string; dueDate: string }>>({});
  const [queryNotes, setQueryNotes] = useState<Record<string, string>>({});

  async function load() {
    if (!functions) return;
    const call = httpsCallable<{}, { filings: any[]; templates: any[]; verifiedAgents: any[] }>(
      functions,
      "listRegulatoryFilings"
    );
    const result = await call({});
    const rows = result.data.filings || [];
    setFilings(rows);
    setTemplates(result.data.templates || []);
    setVerifiedAgents(result.data.verifiedAgents || []);
    setEdits(
      Object.fromEntries(
        rows.map((f: any) => [
          f.id,
          {
            stage: f.stage,
            assignedAgentId: f.assignedAgentId || "",
            externalReference: f.externalReference || "",
            nextActionDate: f.nextActionDate || "",
            outcome: f.outcome || "",
            certificateNumber: f.certificateNumber || "",
            certificateDate: f.certificateDate || "",
            certificateExpiry: f.certificateExpiry || ""
          }
        ])
      )
    );
    setSourceEdits(
      Object.fromEntries(
        rows.map((f: any) => [
          f.id,
          {
            officialSourceUrl: f.officialSourceUrl || f.officialPortalUrl || "https://",
            sourceReferenceNote: f.sourceReferenceNote || ""
          }
        ])
      )
    );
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
        if (!profile.exists() || profile.data()?.active !== true || !permittedRoles.includes(r)) {
          setError("Your account does not have regulatory filing permissions.");
          await signOut(firebaseAuth);
          setLoading(false);
          return;
        }
        setRole(r);
        const apps = await getDocs(query(collection(firestore, "applications"), orderBy("createdAt", "desc")));
        setApplications(apps.docs.map(d => ({ id: d.id, ...d.data() })));
        await load();
        setError("");
      } catch (e) {
        setError(e instanceof Error ? e.message : "Regulatory filings could not be loaded.");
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

  function handleSelectApplication(appId: string) {
    const app = applications.find(a => a.id === appId);
    const tpl = templates.find(t => t.serviceId === app?.serviceId);
    setCreateForm(v => ({
      ...v,
      applicationId: appId,
      regulator: tpl?.regulator || app?.authority || v.regulator,
      filingType: tpl?.defaultFilingType || app?.serviceTitle || v.filingType
    }));
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    if (!functions) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const call = httpsCallable<any, { applicationReference: string; workflowCode: string }>(
        functions,
        "createRegulatoryFiling"
      );
      const result = await call(createForm);
      setMessage(`Filing workspace (${result.data.workflowCode}) created for ${result.data.applicationReference}.`);
      setCreateForm({
        applicationId: "",
        regulator: "Corporate Affairs Commission",
        filingType: "Entity Registration (BN / LTD / IT / LLP)",
        externalReference: "",
        nextActionDate: ""
      });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Filing workspace could not be created.");
    } finally {
      setBusy(false);
    }
  }

  async function toggleStep(filingId: string, stepKey: string, completed: boolean) {
    if (!functions) return;
    setBusy(true);
    setError("");
    try {
      await httpsCallable(functions, "toggleFilingChecklistStep")({ filingId, stepKey, completed });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Checklist step could not be updated.");
    } finally {
      setBusy(false);
    }
  }

  async function verifySource(e: FormEvent, filingId: string) {
    e.preventDefault();
    if (!functions) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const payload = sourceEdits[filingId] || { officialSourceUrl: "", sourceReferenceNote: "" };
      await httpsCallable(functions, "verifyFilingOfficialSource")({ filingId, ...payload });
      setMessage("Official regulatory source verified and logged.");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Official source verification failed.");
    } finally {
      setBusy(false);
    }
  }

  async function save(filingId: string) {
    if (!functions) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await httpsCallable(functions, "updateRegulatoryFiling")({ filingId, ...(edits[filingId] || {}) });
      setMessage("Filing status and certificate register updated.");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Filing could not be updated.");
    } finally {
      setBusy(false);
    }
  }

  async function addQuery(e: FormEvent, filingId: string) {
    e.preventDefault();
    if (!functions) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await httpsCallable(functions, "recordRegulatoryQuery")({
        filingId,
        ...(queryForms[filingId] || {})
      });
      setMessage("Regulatory query recorded and added to the client timeline.");
      setQueryForms(v => ({ ...v, [filingId]: { title: "", description: "", dueDate: "" } }));
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Query could not be recorded.");
    } finally {
      setBusy(false);
    }
  }

  async function updateQuery(queryId: string, status: "open" | "responded" | "closed") {
    if (!functions) return;
    setBusy(true);
    setError("");
    try {
      await httpsCallable(functions, "updateRegulatoryQuery")({
        queryId,
        status,
        responseNote: queryNotes[queryId] || ""
      });
      setMessage("Query response status updated.");
      setQueryNotes(v => ({ ...v, [queryId]: "" }));
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Query status could not be updated.");
    } finally {
      setBusy(false);
    }
  }

  const visibleFilings = useMemo(
    () =>
      workflowFilter === "all"
        ? filings
        : filings.filter(f => f.workflowCode === workflowFilter || f.serviceId === workflowFilter),
    [filings, workflowFilter]
  );

  if (loading) {
    return (
      <>
        <Header />
        <main className="portal-page">
          <div className="portal-card">Loading regulatory filing desk…</div>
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
          <div className="client-dashboard">
            <div className="client-top">
              <div>
                <div className="eyebrow dark-eyebrow">PHASE 22 · SERVICE-SPECIFIC REGULATORY WORKFLOWS</div>
                <h1>Filing management desk</h1>
                <p>
                  Dedicated CAC, NAFDAC, SMEDAN, SCUML, SON/SONCAP, NEPC, Tax, ITF, NSITF, PenCom,
                  NIPC &amp; Copyright workflows. Independent service-provider workspace — not a government portal.
                </p>
              </div>
              <div className="admin-actions">
                <Link className="btn btn-outline" to="/admin">
                  Registration desk
                </Link>
                {user && (
                  <button className="btn btn-outline" onClick={() => signOut(auth!)}>
                    Sign out
                  </button>
                )}
              </div>
            </div>

            {error && <div className="alert error">{error}</div>}
            {message && <div className="alert success">{message}</div>}

            {!user ? (
              <div className="portal-auth">
                <h2>Staff sign in</h2>
                <form onSubmit={login}>
                  <label className="field">
                    <span>Work email</span>
                    <input type="email" value={email} onChange={e => setEmail(e.target.value)} required />
                  </label>
                  <label className="field">
                    <span>Password</span>
                    <input type="password" value={password} onChange={e => setPassword(e.target.value)} required />
                  </label>
                  <button className="btn btn-primary" disabled={busy}>
                    Sign in
                  </button>
                </form>
              </div>
            ) : (
              <>
                <div className="admin-kpis">
                  <div>
                    <small>Active filings</small>
                    <b>{filings.length}</b>
                  </div>
                  <div>
                    <small>Official-source verified</small>
                    <b>{filings.filter(f => f.officialSourceVerified).length}</b>
                  </div>
                  <div>
                    <small>Service workflows</small>
                    <b>{templates.length}</b>
                  </div>
                  <div>
                    <small>Verified external agents</small>
                    <b>{verifiedAgents.length}</b>
                  </div>
                </div>

                <section className="document-review-section">
                  <div className="admin-list-head">
                    <h2>Open a service-specific regulatory filing workspace</h2>
                    <span>{applications.length} applications available</span>
                  </div>
                  <form className="review-fields" onSubmit={create}>
                    <label className="field">
                      <span>Client application</span>
                      <select
                        required
                        value={createForm.applicationId}
                        onChange={e => handleSelectApplication(e.target.value)}
                      >
                        <option value="">Select application</option>
                        {applications.map(a => (
                          <option key={a.id} value={a.id}>
                            {a.reference} · {a.serviceTitle} · {a.answers?.businessName || a.answers?.contactName || "Client"}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      <span>Regulator / authority</span>
                      <input
                        required
                        maxLength={120}
                        value={createForm.regulator}
                        onChange={e => setCreateForm(v => ({ ...v, regulator: e.target.value }))}
                      />
                    </label>
                    <label className="field">
                      <span>Filing type</span>
                      <input
                        required
                        maxLength={160}
                        value={createForm.filingType}
                        onChange={e => setCreateForm(v => ({ ...v, filingType: e.target.value }))}
                      />
                    </label>
                    <label className="field">
                      <span>External regulator reference (if available)</span>
                      <input
                        value={createForm.externalReference}
                        onChange={e => setCreateForm(v => ({ ...v, externalReference: e.target.value }))}
                      />
                    </label>
                    <label className="field">
                      <span>Next action date</span>
                      <input
                        type="date"
                        value={createForm.nextActionDate}
                        onChange={e => setCreateForm(v => ({ ...v, nextActionDate: e.target.value }))}
                      />
                    </label>
                    <button className="btn btn-primary" disabled={busy || !createForm.applicationId}>
                      Create filing workspace
                    </button>
                  </form>
                </section>

                <div className="admin-list-head">
                  <h2>Regulatory filings ({visibleFilings.length})</h2>
                  <select value={workflowFilter} onChange={e => setWorkflowFilter(e.target.value)}>
                    <option value="all">All regulatory workflows</option>
                    {templates.map(t => (
                      <option key={t.workflowCode} value={t.workflowCode}>
                        {t.workflowCode} · {t.regulator}
                      </option>
                    ))}
                  </select>
                </div>

                {visibleFilings.length === 0 ? (
                  <p className="empty">No regulatory filing workspaces match this view.</p>
                ) : (
                  <div className="document-review-list">
                    {visibleFilings.map(f => {
                      const steps = f.checklistItems || [];
                      const requiredDone = steps.filter((s: any) => s.requiredForSubmit && s.completed).length;
                      const requiredTotal = steps.filter((s: any) => s.requiredForSubmit).length;
                      return (
                        <article className="document-review-card" key={f.id}>
                          <div className="document-review-top">
                            <div>
                              <b>
                                {f.applicationReference} · {f.regulator} ({f.workflowCode})
                              </b>
                              <small>
                                {f.serviceTitle} · {f.filingType} · Authority Level {f.authorityLevelRequired || 1}
                              </small>
                              <small>
                                External reference: {f.externalReference || "Not recorded"} · Agent:{" "}
                                {f.assignedAgentName || "Unassigned"}
                              </small>
                            </div>
                            <div className="catalog-badges">
                              <span className="status-pill">{String(f.stage).replaceAll("_", " ")}</span>
                              <span
                                className={`status-pill ${
                                  f.officialSourceVerified ? "verification-verified" : "verification-needs_verification"
                                }`}
                              >
                                {f.officialSourceVerified
                                  ? `Source verified ${f.officialSourceVerifiedAt || ""}`
                                  : "Source unverified"}
                              </span>
                            </div>
                          </div>

                          <div className="authority-client-panel">
                            <div className="client-section-title">
                              <h3>
                                <CheckCircle2 size={15} /> Service-specific checklist ({requiredDone}/{requiredTotal} required)
                              </h3>
                              {f.officialPortalUrl && (
                                <a
                                  href={f.officialPortalUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="official-link"
                                >
                                  Official portal <ArrowUpRight size={13} />
                                </a>
                              )}
                            </div>
                            <div className="document-review-list" style={{ marginTop: 8 }}>
                              {steps.map((step: any) => (
                                <label key={step.key} className="check-row">
                                  <input
                                    type="checkbox"
                                    disabled={busy}
                                    checked={step.completed === true}
                                    onChange={e => toggleStep(f.id, step.key, e.target.checked)}
                                  />
                                  <span>
                                    <b>{step.label}</b>{" "}
                                    <small>({step.requiredForSubmit ? "Required before submit" : "Conditional"})</small>
                                    <br />
                                    <small>{step.helpText}</small>
                                  </span>
                                </label>
                              ))}
                            </div>
                          </div>

                          <form className="upload-form" onSubmit={e => verifySource(e, f.id)}>
                            <h4>
                              <ShieldCheck size={15} /> Official-source verification ({role.replaceAll("_", " ")})
                            </h4>
                            <div className="review-fields" style={{ margin: "6px 0" }}>
                              <label className="field">
                                <span>Official regulator URL checked</span>
                                <input
                                  type="url"
                                  required
                                  value={sourceEdits[f.id]?.officialSourceUrl || ""}
                                  onChange={e =>
                                    setSourceEdits(v => ({
                                      ...v,
                                      [f.id]: {
                                        ...(v[f.id] || { officialSourceUrl: "", sourceReferenceNote: "" }),
                                        officialSourceUrl: e.target.value
                                      }
                                    }))
                                  }
                                />
                              </label>
                              <label className="field">
                                <span>Circular / fee schedule reference note</span>
                                <input
                                  value={sourceEdits[f.id]?.sourceReferenceNote || ""}
                                  onChange={e =>
                                    setSourceEdits(v => ({
                                      ...v,
                                      [f.id]: {
                                        ...(v[f.id] || { officialSourceUrl: "", sourceReferenceNote: "" }),
                                        sourceReferenceNote: e.target.value
                                      }
                                    }))
                                  }
                                  placeholder="e.g. Checked current CAC fee table & statutory form"
                                />
                              </label>
                            </div>
                            <button className="btn btn-outline" disabled={busy}>
                              Confirm verified against official source
                            </button>
                          </form>

                          <div className="review-fields">
                            <label className="field">
                              <span>Filing stage</span>
                              <select
                                value={edits[f.id]?.stage || f.stage}
                                onChange={e =>
                                  setEdits(v => ({ ...v, [f.id]: { ...v[f.id], stage: e.target.value } }))
                                }
                              >
                                {[
                                  "preparation",
                                  "ready_to_submit",
                                  "submitted",
                                  "under_examination",
                                  "query_received",
                                  "response_submitted",
                                  "approved",
                                  "rejected",
                                  "certificate_issued",
                                  "renewal_due",
                                  "closed"
                                ].map(x => (
                                  <option key={x} value={x}>
                                    {x.replaceAll("_", " ")}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label className="field">
                              <span>Assigned accredited agent</span>
                              <select
                                value={edits[f.id]?.assignedAgentId || ""}
                                onChange={e =>
                                  setEdits(v => ({
                                    ...v,
                                    [f.id]: { ...v[f.id], assignedAgentId: e.target.value }
                                  }))
                                }
                              >
                                <option value="">Unassigned / Direct</option>
                                {verifiedAgents.map(a => (
                                  <option key={a.id} value={a.id}>
                                    {a.fullName} ({a.registrationNumber})
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label className="field">
                              <span>Regulator reference</span>
                              <input
                                value={edits[f.id]?.externalReference || ""}
                                onChange={e =>
                                  setEdits(v => ({
                                    ...v,
                                    [f.id]: { ...v[f.id], externalReference: e.target.value }
                                  }))
                                }
                              />
                            </label>
                            <label className="field">
                              <span>Next action date</span>
                              <input
                                type="date"
                                value={edits[f.id]?.nextActionDate || ""}
                                onChange={e =>
                                  setEdits(v => ({
                                    ...v,
                                    [f.id]: { ...v[f.id], nextActionDate: e.target.value }
                                  }))
                                }
                              />
                            </label>
                            <label className="field">
                              <span>Outcome / internal note</span>
                              <input
                                value={edits[f.id]?.outcome || ""}
                                onChange={e =>
                                  setEdits(v => ({ ...v, [f.id]: { ...v[f.id], outcome: e.target.value } }))
                                }
                              />
                            </label>
                            <label className="field">
                              <span>Certificate number</span>
                              <input
                                value={edits[f.id]?.certificateNumber || ""}
                                onChange={e =>
                                  setEdits(v => ({
                                    ...v,
                                    [f.id]: { ...v[f.id], certificateNumber: e.target.value }
                                  }))
                                }
                              />
                            </label>
                            <label className="field">
                              <span>Certificate issue date</span>
                              <input
                                type="date"
                                value={edits[f.id]?.certificateDate || ""}
                                onChange={e =>
                                  setEdits(v => ({
                                    ...v,
                                    [f.id]: { ...v[f.id], certificateDate: e.target.value }
                                  }))
                                }
                              />
                            </label>
                            <label className="field">
                              <span>Certificate expiry date</span>
                              <input
                                type="date"
                                value={edits[f.id]?.certificateExpiry || ""}
                                onChange={e =>
                                  setEdits(v => ({
                                    ...v,
                                    [f.id]: { ...v[f.id], certificateExpiry: e.target.value }
                                  }))
                                }
                              />
                            </label>
                          </div>
                          <button className="btn btn-primary" disabled={busy} onClick={() => save(f.id)}>
                            Save filing update
                          </button>

                          <div className="authority-client-panel">
                            <h3>Regulatory queries</h3>
                            {(f.queries || []).map((q: any) => (
                              <div className="document-review-card" key={q.id}>
                                <b>
                                  {q.title} · {q.status}
                                </b>
                                <p>{q.description}</p>
                                <small>Response deadline: {q.dueDate || "Not set"}</small>
                                {q.responseNote && <p>{q.responseNote}</p>}
                                <div className="document-review-actions">
                                  <input
                                    placeholder="Response / action note"
                                    value={queryNotes[q.id] || ""}
                                    onChange={e => setQueryNotes(v => ({ ...v, [q.id]: e.target.value }))}
                                  />
                                  <button
                                    className="btn btn-outline"
                                    disabled={busy}
                                    onClick={() => updateQuery(q.id, "responded")}
                                  >
                                    Mark responded
                                  </button>
                                  <button
                                    className="btn btn-outline"
                                    disabled={busy}
                                    onClick={() => updateQuery(q.id, "closed")}
                                  >
                                    Close query
                                  </button>
                                </div>
                              </div>
                            ))}
                            <form className="upload-form" onSubmit={e => addQuery(e, f.id)}>
                              <h4>Record a regulator query or objection</h4>
                              <label className="field">
                                <span>Query title</span>
                                <input
                                  required
                                  minLength={3}
                                  value={queryForms[f.id]?.title || ""}
                                  onChange={e =>
                                    setQueryForms(v => ({
                                      ...v,
                                      [f.id]: {
                                        ...(v[f.id] || { title: "", description: "", dueDate: "" }),
                                        title: e.target.value
                                      }
                                    }))
                                  }
                                />
                              </label>
                              <label className="field">
                                <span>Query details</span>
                                <textarea
                                  required
                                  minLength={5}
                                  rows={3}
                                  value={queryForms[f.id]?.description || ""}
                                  onChange={e =>
                                    setQueryForms(v => ({
                                      ...v,
                                      [f.id]: {
                                        ...(v[f.id] || { title: "", description: "", dueDate: "" }),
                                        description: e.target.value
                                      }
                                    }))
                                  }
                                />
                              </label>
                              <label className="field">
                                <span>Response deadline</span>
                                <input
                                  type="date"
                                  value={queryForms[f.id]?.dueDate || ""}
                                  onChange={e =>
                                    setQueryForms(v => ({
                                      ...v,
                                      [f.id]: {
                                        ...(v[f.id] || { title: "", description: "", dueDate: "" }),
                                        dueDate: e.target.value
                                      }
                                    }))
                                  }
                                />
                              </label>
                              <button className="btn btn-outline" disabled={busy}>
                                Save query
                              </button>
                            </form>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </main>
      <Footer />
    </>
  );
}
