import { useEffect, useState, type FormEvent, type ReactElement } from "react";
import { Link } from "react-router-dom";
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, type User } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { auth, db, functions } from "../firebase";

const allowedRoles = ["super_admin", "desk_manager", "registration_officer", "auditor"];

export function NotificationsMonitor({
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
  const [deliveries, setDeliveries] = useState<any[]>([]);
  const [providers, setProviders] = useState<any>({});
  const [summary, setSummary] = useState<any>({});
  const [testForm, setTestForm] = useState({ channel: "email", destination: "", message: "" });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  async function loadDeliveries() {
    if (!functions) return;
    const res = await httpsCallable<{}, any>(functions, "listNotificationDeliveries")({});
    setRole(res.data.role || "");
    setDeliveries(res.data.deliveries || []);
    setProviders(res.data.providers || {});
    setSummary(res.data.summary || {});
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
          setError("This account is not authorised for Notifications Monitor.");
          await signOut(firebaseAuth);
          setLoading(false);
          return;
        }
        await loadDeliveries();
        setError("");
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not load notification deliveries.");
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

  async function retryDelivery(deliveryId: string) {
    if (!functions) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await httpsCallable<any, any>(functions, "retryNotificationDelivery")({ deliveryId });
      setNotice(
        res.data.success
          ? "Delivery retry succeeded."
          : `Retry attempted (${res.data.error || "failed"}).`
      );
      await loadDeliveries();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not retry delivery.");
    } finally {
      setBusy(false);
    }
  }

  async function dispatchTest(e: FormEvent) {
    e.preventDefault();
    if (!functions) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await httpsCallable<any, any>(functions, "sendTestNotification")(testForm);
      setNotice(
        res.data.success
          ? `Test ${testForm.channel} notification sent (HTTP ${res.data.providerStatus || 200}).`
          : `Test ${testForm.channel} dispatch failed: ${res.data.error || "Check provider configuration."}`
      );
      await loadDeliveries();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Test notification failed.");
    } finally {
      setBusy(false);
    }
  }

  const canManage = ["super_admin", "desk_manager"].includes(role);

  if (loading) {
    return (
      <>
        <Header />
        <main className="portal-page">
          <div className="portal-card">Loading Notifications Monitor…</div>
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
              <div className="eyebrow dark-eyebrow">COMMUNICATIONS &amp; RETRY ENGINE</div>
              <h1>Notifications Monitor</h1>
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
                  <div className="eyebrow dark-eyebrow">PHASE 23 · EMAIL, WHATSAPP &amp; SMS DELIVERY</div>
                  <h1>Notification Delivery &amp; Retry Console</h1>
                  <p>
                    {user.email} · {role.replaceAll("_", " ")} · Automatic retries run every 30
                    minutes with exponential backoff.
                  </p>
                </div>
                <div className="admin-actions">
                  <Link className="btn btn-outline" to="/admin">
                    Registration desk
                  </Link>
                  <button className="btn btn-outline" onClick={() => loadDeliveries()}>
                    Refresh
                  </button>
                  <button className="btn btn-outline" onClick={() => signOut(auth!)}>
                    Sign out
                  </button>
                </div>
              </div>

              {error && <div className="alert error">{error}</div>}
              {notice && <div className="alert success">{notice}</div>}

              <div className="admin-kpis">
                <div>
                  <small>Total logged</small>
                  <b>{summary.total || 0}</b>
                </div>
                <div>
                  <small>Sent</small>
                  <b>{summary.sent || 0}</b>
                </div>
                <div>
                  <small>Failed (retry queue)</small>
                  <b>{summary.failed || 0}</b>
                </div>
                <div>
                  <small>Exhausted</small>
                  <b>{summary.exhausted || 0}</b>
                </div>
              </div>

              <section className="document-review-section">
                <div className="admin-list-head">
                  <h2>Provider Configuration Readiness</h2>
                  <span>Secrets stay in Firebase Secret Manager</span>
                </div>
                <div className="catalog-badges" style={{ marginTop: 12 }}>
                  <span className={`status-pill ${providers.emailConfigured ? "verification-verified" : "verification-needs_verification"}`}>
                    SendGrid Email: {providers.emailConfigured ? "Configured" : "Not configured"}
                  </span>
                  <span className={`status-pill ${providers.whatsappConfigured ? "verification-verified" : "verification-needs_verification"}`}>
                    Meta WhatsApp: {providers.whatsappConfigured ? "Configured" : "Not configured"}
                  </span>
                  <span className={`status-pill ${providers.smsConfigured ? "verification-verified" : "verification-needs_verification"}`}>
                    SMS ({providers.smsProvider || "termii"}): {providers.smsConfigured ? "Configured" : "Not configured"}
                  </span>
                </div>

                {canManage && (
                  <form className="upload-form" onSubmit={dispatchTest}>
                    <h4>Send staging verification notification</h4>
                    <div className="review-fields" style={{ margin: "6px 0" }}>
                      <label className="field">
                        <span>Channel</span>
                        <select
                          value={testForm.channel}
                          onChange={e => setTestForm(v => ({ ...v, channel: e.target.value }))}
                        >
                          <option value="email">Email (SendGrid)</option>
                          <option value="whatsapp">WhatsApp (Meta template)</option>
                          <option value="sms">SMS ({providers.smsProvider || "termii"})</option>
                        </select>
                      </label>
                      <label className="field">
                        <span>Destination ({testForm.channel === "email" ? "email" : "+234..."})</span>
                        <input
                          required
                          value={testForm.destination}
                          onChange={e => setTestForm(v => ({ ...v, destination: e.target.value }))}
                        />
                      </label>
                      <label className="field full">
                        <span>Test message</span>
                        <input
                          value={testForm.message}
                          onChange={e => setTestForm(v => ({ ...v, message: e.target.value }))}
                          placeholder="Staging notification verification test"
                        />
                      </label>
                    </div>
                    <button className="btn btn-primary" disabled={busy}>
                      Send test notification
                    </button>
                  </form>
                )}
              </section>

              <section className="document-review-section">
                <div className="admin-list-head">
                  <h2>Recent Delivery Attempts</h2>
                  <span>No raw recipient addresses stored in logs</span>
                </div>
                {deliveries.length === 0 ? (
                  <p className="empty">No notification delivery logs recorded yet.</p>
                ) : (
                  <div className="document-review-list">
                    {deliveries.map(d => (
                      <article className="document-review-card" key={d.id}>
                        <div className="document-review-top">
                          <div>
                            <b>
                              {d.channel.toUpperCase()} · {d.reference || "System"}
                            </b>
                            <small>
                              Status: {d.status} · Retries: {d.retryCount} · HTTP:{" "}
                              {d.providerStatus || "—"}
                            </small>
                            {d.error && <small className="document-client-note">Error: {d.error}</small>}
                          </div>
                          <div className="catalog-badges">
                            <span className={`status-pill ${d.status === "sent" ? "verification-verified" : "verification-needs_verification"}`}>
                              {d.status}
                            </span>
                            {canManage && d.status === "failed" && d.applicationId && (
                              <button
                                type="button"
                                className="table-action"
                                disabled={busy}
                                onClick={() => retryDelivery(d.id)}
                              >
                                Retry now
                              </button>
                            )}
                          </div>
                        </div>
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
