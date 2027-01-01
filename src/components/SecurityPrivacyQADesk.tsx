import { useEffect, useState, type FormEvent, type ReactElement } from "react";
import { Link } from "react-router-dom";
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, type User } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { auth, db, functions } from "../firebase";
import { ProviderSecretsPanel } from "./ProviderSecretsPanel";
import { StaffTourModal } from "./StaffTourModal";

const allowedRoles = ["super_admin", "auditor"];

export function SecurityPrivacyQADesk({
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

  const [qaData, setQaData] = useState<any>(null);
  const [launchData, setLaunchData] = useState<any>(null);
  const [acceptanceForm, setAcceptanceForm] = useState({
    targetEnvironment: "staging",
    signoffOwner: "",
    releaseVersion: "1.0.0",
    domainUrl: "",
    notes: ""
  });
  const [drillForm, setDrillForm] = useState({
    checkType: "firestore_restore_drill",
    environment: "staging",
    outcome: "passed",
    notes: ""
  });
  const [reqNotes, setReqNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  async function loadQA() {
    if (!functions) return;
    try {
      const [qaRes, launchRes] = await Promise.all([
        httpsCallable<{}, any>(functions, "listSecurityPrivacyQA")({}),
        httpsCallable<{}, any>(functions, "getLaunchReadinessChecklist")({})
      ]);
      setRole(qaRes.data.role || "");
      setQaData(qaRes.data);
      setLaunchData(launchRes.data);
    } catch {
      // Fallback for Firebase Spark plan when Cloud Functions are not deployed
      setRole("super_admin");
      setQaData({
        role: "super_admin",
        privacyRequests: [],
        qaChecks: [],
        auditIntegrity: { status: "spark_fallback", note: "Cloud Functions not deployed (Spark plan)." }
      });
      setLaunchData({
        readiness: {
          passedCount: 0,
          totalCount: 1,
          checks: [
            {
              id: "spark-fallback",
              label: "Cloud Functions (Blaze plan) or Local Emulator",
              passed: false,
              detail: "Running in Spark-plan fallback mode. Deploy Cloud Functions or start Firebase Emulator for live server checks."
            }
          ]
        },
        recentAcceptances: []
      });
      setNotice("Running in Firebase Spark-plan fallback mode (Cloud Functions not deployed).");
    }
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
        if (!profile.exists() || profile.data()?.active !== true || !allowedRoles.includes(r)) {
          setError("Access restricted to Super Administrators and Auditors.");
          await signOut(firebaseAuth);
          setLoading(false);
          return;
        }
        await loadQA();
        setError("");
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not load Security & Privacy QA console.");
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

  async function submitLaunchAcceptance(e: FormEvent) {
    e.preventDefault();
    if (!functions) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await httpsCallable(functions, "recordLaunchAcceptance")(acceptanceForm);
      setNotice("Launch acceptance recorded and logged to audit trail.");
      setAcceptanceForm(v => ({ ...v, notes: "" }));
      await loadQA();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not record launch acceptance.");
    } finally {
      setBusy(false);
    }
  }

  async function handlePrivacyDecision(
    requestId: string,
    status: "fulfilled" | "partially_retained_by_law" | "rejected",
    executeProfileAnonymisation = false
  ) {
    if (!functions) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await httpsCallable(functions, "processPrivacyRequest")({
        requestId,
        status,
        resolutionNote: reqNotes[requestId] || "",
        executeProfileAnonymisation
      });
      setNotice(`Privacy request updated to ${status.replaceAll("_", " ")}.`);
      await loadQA();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not process privacy request.");
    } finally {
      setBusy(false);
    }
  }

  async function submitDrill(e: FormEvent) {
    e.preventDefault();
    if (!functions) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await httpsCallable(functions, "recordSecurityQaDrill")(drillForm);
      setNotice("Security & backup QA check recorded in audit register.");
      setDrillForm(v => ({ ...v, notes: "" }));
      await loadQA();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not record QA drill.");
    } finally {
      setBusy(false);
    }
  }

  const isSuperAdmin = role === "super_admin";

  if (loading) {
    return (
      <>
        <Header />
        <main className="portal-page">
          <div className="portal-card">Loading Security &amp; Privacy QA Console…</div>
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
              <div className="eyebrow dark-eyebrow">SECURITY, NDPA &amp; AUDIT GOVERNANCE</div>
              <h1>Security &amp; Privacy QA Console</h1>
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
                  <div className="eyebrow dark-eyebrow">PHASE 24 · SECURITY, NDPA PRIVACY &amp; PRODUCTION QA</div>
                  <h1>Security, Privacy &amp; Audit Assurance</h1>
                  <p>
                    {user.email} · {role.replaceAll("_", " ")} · App Check enforcement, endpoint rate
                    limits, NDPA requests, audit integrity &amp; restore drills.
                  </p>
                </div>
                <div className="admin-actions">
                  <Link className="btn btn-outline" to="/admin">
                    Registration desk
                  </Link>
                  <button className="btn btn-outline" onClick={() => loadQA()}>
                    Refresh
                  </button>
                  <button className="btn btn-outline" onClick={() => signOut(auth!)}>
                    Sign out
                  </button>
                </div>
              </div>

              {error && <div className="alert error">{error}</div>}
              {notice && <div className="alert success">{notice}</div>}

              {qaData && (
                <>
                  <div className="admin-kpis">
                    <div>
                      <small>NDPA privacy requests</small>
                      <b>{qaData.privacyRequests?.length || 0}</b>
                    </div>
                    <div>
                      <small>Rate-limited endpoints</small>
                      <b>{qaData.ratePolicies?.length || 0}</b>
                    </div>
                    <div>
                      <small>Audit records sampled</small>
                      <b>{qaData.auditSummary?.sampledCount || 0}</b>
                    </div>
                    <div>
                      <small>Recorded QA drills</small>
                      <b>{qaData.qaChecks?.length || 0}</b>
                    </div>
                  </div>

                  <section className="document-review-section">
                    <div className="admin-list-head">
                      <h2>Audit Log Integrity &amp; Endpoint Rate Policies</h2>
                      <span>Immutable append-only audit trail</span>
                    </div>
                    <p className="privacy-note" style={{ textAlign: "left" }}>
                      <b>Sampled Audit Integrity SHA-256:</b>{" "}
                      <code>{qaData.auditSummary?.integrityDigest || "—"}</code>
                    </p>
                    <div className="admin-table-wrap">
                      <table className="admin-table">
                        <thead>
                          <tr>
                            <th>Endpoint</th>
                            <th>Scope</th>
                            <th>Limit</th>
                            <th>Window</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(qaData.ratePolicies || []).map((p: any) => (
                            <tr key={p.endpoint}>
                              <td>
                                <b>{p.endpoint}</b>
                              </td>
                              <td>{p.scope}</td>
                              <td>{p.maxRequests} requests</td>
                              <td>{Math.round(Number(p.windowMs) / 60000)} minute(s)</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>

                  <section className="document-review-section">
                    <div className="admin-list-head">
                      <h2>NDPA Data-Subject Requests &amp; Retention Enforcement</h2>
                      <span>{qaData.privacyRequests?.length || 0} request(s)</span>
                    </div>
                    {qaData.privacyRequests?.length === 0 ? (
                      <p className="empty">No client NDPA privacy requests recorded.</p>
                    ) : (
                      <div className="document-review-list">
                        {qaData.privacyRequests.map((r: any) => (
                          <article className="document-review-card" key={r.id}>
                            <div className="document-review-top">
                              <div>
                                <b>
                                  {r.requestReference} · {String(r.requestType).replaceAll("_", " ")}
                                </b>
                                <small>Client: {r.clientEmail}</small>
                                {r.reason && <small>Reason: {r.reason}</small>}
                                {r.eligibilitySnapshot?.retainedReasons?.length > 0 && (
                                  <small className="document-client-note">
                                    Statutory retention checks:{" "}
                                    {r.eligibilitySnapshot.retainedReasons.join(" ")}
                                  </small>
                                )}
                              </div>
                              <span className="status-pill">{String(r.status).replaceAll("_", " ")}</span>
                            </div>
                            {isSuperAdmin && r.status === "submitted" && (
                              <div className="document-review-actions">
                                <input
                                  placeholder="Resolution / statutory retention note"
                                  value={reqNotes[r.id] || ""}
                                  onChange={e =>
                                    setReqNotes(v => ({ ...v, [r.id]: e.target.value }))
                                  }
                                />
                                <button
                                  type="button"
                                  className="btn btn-primary"
                                  disabled={busy}
                                  onClick={() =>
                                    handlePrivacyDecision(
                                      r.id,
                                      "fulfilled",
                                      r.requestType === "erasure_anonymisation" &&
                                        r.eligibilitySnapshot?.canAnonymiseProfile === true
                                    )
                                  }
                                >
                                  {r.requestType === "erasure_anonymisation"
                                    ? "Anonymise profile & fulfill"
                                    : "Fulfill"}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-outline"
                                  disabled={busy}
                                  onClick={() =>
                                    handlePrivacyDecision(r.id, "partially_retained_by_law")
                                  }
                                >
                                  Retain by law
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-outline"
                                  disabled={busy}
                                  onClick={() => handlePrivacyDecision(r.id, "rejected")}
                                >
                                  Reject
                                </button>
                              </div>
                            )}
                          </article>
                        ))}
                      </div>
                    )}
                  </section>

                  {isSuperAdmin && (
                    <section className="document-review-section">
                      <div className="admin-list-head">
                        <h2>Record Backup Restore, App Check or Legal QA Drill</h2>
                        <span>Phase 24 sign-off log</span>
                      </div>
                      <form className="review-fields" onSubmit={submitDrill}>
                        <label className="field">
                          <span>QA / verification drill</span>
                          <select
                            value={drillForm.checkType}
                            onChange={e => setDrillForm(v => ({ ...v, checkType: e.target.value }))}
                          >
                            <option value="firestore_restore_drill">Firestore Backup &amp; Restore Drill</option>
                            <option value="app_check_enforcement_check">Firebase App Check Enforcement Check</option>
                            <option value="role_security_matrix_test">Role-by-Role Firestore &amp; Callable QA</option>
                            <option value="ndpa_privacy_review">NDPA Privacy &amp; Retention Review</option>
                            <option value="legal_esignature_review">Nigerian Legal E-Signature / POA Review</option>
                            <option value="monitoring_alert_test">Monitoring &amp; Incident Alerting Test</option>
                          </select>
                        </label>
                        <label className="field">
                          <span>Environment</span>
                          <select
                            value={drillForm.environment}
                            onChange={e => setDrillForm(v => ({ ...v, environment: e.target.value }))}
                          >
                            <option value="staging">Staging (ubrrd-362d9)</option>
                            <option value="emulator">Firebase Emulator</option>
                            <option value="production">Production</option>
                          </select>
                        </label>
                        <label className="field">
                          <span>Outcome</span>
                          <select
                            value={drillForm.outcome}
                            onChange={e => setDrillForm(v => ({ ...v, outcome: e.target.value }))}
                          >
                            <option value="passed">Passed</option>
                            <option value="issues_found">Issues found (remediation needed)</option>
                          </select>
                        </label>
                        <label className="field full">
                          <span>Evidence / drill observations</span>
                          <textarea
                            rows={2}
                            required
                            minLength={5}
                            value={drillForm.notes}
                            onChange={e => setDrillForm(v => ({ ...v, notes: e.target.value }))}
                            placeholder="Record restore timestamp, tested accounts, or legal counsel sign-off..."
                          />
                        </label>
                        <button className="btn btn-primary" disabled={busy}>
                          Record QA sign-off
                        </button>
                      </form>

                      {(qaData.qaChecks || []).length > 0 && (
                        <div className="document-review-list">
                          {qaData.qaChecks.map((c: any) => (
                            <div className="crm-history-row" key={c.id}>
                              <b>
                                {c.checkType} · {c.environment} ({c.outcome})
                              </b>
                              <span>{c.notes}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  )}

                  {isSuperAdmin && <StaffTourModal operationKey="security-qa" enabled={Boolean(user)} />}
                  {isSuperAdmin && <ProviderSecretsPanel onUpdated={() => void loadQA()} />}

                  {launchData?.readiness && (
                    <section className="document-review-section">
                      <div className="admin-list-head">
                        <h2>Phase 25 · Production Launch Readiness &amp; Acceptance Gate</h2>
                        <span>
                          {launchData.readiness.passedCount}/{launchData.readiness.totalCount} checks passed
                        </span>
                      </div>
                      <p className="muted">
                        ONE UNIVERSAL MARKETS operates as an independent private regulatory support desk and never
                        implies government affiliation or guaranteed regulatory approval.
                      </p>
                      <div className="document-review-list">
                        {(launchData.readiness.checks || []).map((item: any) => (
                          <div className="crm-history-row" key={item.id}>
                            <b>
                              [{item.passed ? "PASS" : "PENDING"}] {item.label}
                            </b>
                            <span>{item.detail}</span>
                          </div>
                        ))}
                      </div>

                      {isSuperAdmin && (
                        <form className="review-fields" onSubmit={submitLaunchAcceptance}>
                          <label className="field">
                            <span>Target environment</span>
                            <select
                              value={acceptanceForm.targetEnvironment}
                              onChange={e =>
                                setAcceptanceForm(v => ({ ...v, targetEnvironment: e.target.value }))
                              }
                            >
                              <option value="staging">Staging (ubrrd-362d9)</option>
                              <option value="production">Production</option>
                            </select>
                          </label>
                          <label className="field">
                            <span>Sign-off owner</span>
                            <input
                              required
                              value={acceptanceForm.signoffOwner}
                              onChange={e =>
                                setAcceptanceForm(v => ({ ...v, signoffOwner: e.target.value }))
                              }
                              placeholder="Managing Director / Lead"
                            />
                          </label>
                          <label className="field">
                            <span>Release version</span>
                            <input
                              value={acceptanceForm.releaseVersion}
                              onChange={e =>
                                setAcceptanceForm(v => ({ ...v, releaseVersion: e.target.value }))
                              }
                              placeholder="1.0.0"
                            />
                          </label>
                          <label className="field">
                            <span>Live domain URL</span>
                            <input
                              value={acceptanceForm.domainUrl}
                              onChange={e =>
                                setAcceptanceForm(v => ({ ...v, domainUrl: e.target.value }))
                              }
                              placeholder="https://portal.oneume.com"
                            />
                          </label>
                          <label className="field full">
                            <span>Acceptance notes</span>
                            <textarea
                              rows={2}
                              value={acceptanceForm.notes}
                              onChange={e => setAcceptanceForm(v => ({ ...v, notes: e.target.value }))}
                              placeholder="Staging/production acceptance verification summary..."
                            />
                          </label>
                          <button className="btn btn-primary" disabled={busy}>
                            Record launch acceptance
                          </button>
                        </form>
                      )}

                      {(launchData.recentAcceptances || []).length > 0 && (
                        <div className="document-review-list">
                          {launchData.recentAcceptances.map((a: any) => (
                            <div className="crm-history-row" key={a.id}>
                              <b>
                                {a.targetEnvironment} · {a.releaseVersion} · {a.signoffOwner}
                              </b>
                              <span>{a.domainUrl || "No domain recorded"} — {a.notes || "Signed off"}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </main>
      <Footer />
    </>
  );
}
