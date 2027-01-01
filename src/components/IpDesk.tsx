import { useEffect, useMemo, useState, type FormEvent, type ReactElement } from "react";
import { Link } from "react-router-dom";
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, type User } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { auth, db, functions } from "../firebase";
import { NiceClassAssistant } from "./NiceClassAssistant";

const ipReadRoles = ["super_admin", "desk_manager", "registration_officer", "document_reviewer", "auditor"];
const ipWriteRoles = ["super_admin", "desk_manager", "registration_officer"];

const matterStages = [
  "intake",
  "search_clearance",
  "poa_pending",
  "agent_assigned",
  "filed",
  "examination",
  "journal_published",
  "opposition_window",
  "registered",
  "renewal_due",
  "renewed",
  "closed",
  "rejected"
];

const searchStatuses = ["requested", "in_progress", "cleared", "conflict_noted", "report_issued"];

export function IpDesk({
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
  const [tab, setTab] = useState<"matters" | "searches" | "nice" | "agents">("matters");
  const [matters, setMatters] = useState<any[]>([]);
  const [searches, setSearches] = useState<any[]>([]);
  const [agents, setAgents] = useState<any[]>([]);
  const [applications, setApplications] = useState<any[]>([]);
  const [metrics, setMetrics] = useState<any>({});
  const [typeFilter, setTypeFilter] = useState("all");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [matterForm, setMatterForm] = useState({
    matterType: "trademark_registration",
    title: "",
    clientEmail: "",
    clientName: "",
    applicationId: "",
    agentId: "",
    niceClasses: [35] as number[],
    markType: "Word mark",
    goodsServices: "",
    stage: "intake",
    filingNumber: "",
    certificateNumber: "",
    filingDate: "",
    registrationDate: "",
    renewalDueDate: "",
    priorityClaimDate: "",
    disclosureStatus: "Not disclosed",
    notes: ""
  });
  const [matterEdits, setMatterEdits] = useState<Record<string, any>>({});

  const [searchForm, setSearchForm] = useState({
    markName: "",
    markType: "Word mark",
    niceClasses: [35] as number[],
    goodsServices: "",
    applicationId: "",
    clientEmail: "",
    clientName: ""
  });
  const [searchEdits, setSearchEdits] = useState<Record<string, any>>({});

  const [agentForm, setAgentForm] = useState({
    id: "",
    fullName: "",
    firmName: "",
    credentialType: "accredited_trademark_agent",
    registrationNumber: "",
    email: "",
    phone: "",
    specialties: ["trademark"] as string[],
    verified: true,
    active: true,
    notes: ""
  });

  async function loadDesk() {
    if (!functions) return;
    const call = httpsCallable<{}, any>(functions, "listIpDesk");
    const res = await call({});
    setRole(res.data.role || "");
    setMatters(res.data.matters || []);
    setSearches(res.data.searches || []);
    setAgents(res.data.agents || []);
    setApplications(res.data.applications || []);
    setMetrics(res.data.metrics || {});
    setMatterEdits(
      Object.fromEntries(
        (res.data.matters || []).map((m: any) => [
          m.id,
          {
            stage: m.stage || "intake",
            agentId: m.agentId || "",
            filingNumber: m.filingNumber || "",
            certificateNumber: m.certificateNumber || "",
            filingDate: m.filingDate || "",
            registrationDate: m.registrationDate || "",
            renewalDueDate: m.renewalDueDate || "",
            priorityClaimDate: m.priorityClaimDate || "",
            disclosureStatus: m.disclosureStatus || "",
            notes: m.notes || ""
          }
        ])
      )
    );
    setSearchEdits(
      Object.fromEntries(
        (res.data.searches || []).map((s: any) => [
          s.id,
          {
            status: s.status || "requested",
            agentId: s.agentId || "",
            registrySearchRef: s.registrySearchRef || "",
            conflictingMarks: s.conflictingMarks || "",
            findingsSummary: s.findingsSummary || ""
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
        if (!profile.exists() || profile.data()?.active !== true || !ipReadRoles.includes(r)) {
          setError("This account is not authorised for the IPO Nigeria & IP Desk.");
          await signOut(firebaseAuth);
          setLoading(false);
          return;
        }
        await loadDesk();
        setError("");
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not load IP Desk.");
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

  async function createMatter(e: FormEvent) {
    e.preventDefault();
    if (!functions) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const call = httpsCallable<any, { matterReference: string }>(functions, "createIpMatter");
      const res = await call(matterForm);
      setNotice(`IP matter ${res.data.matterReference} created.`);
      setMatterForm(v => ({
        ...v,
        title: "",
        clientEmail: "",
        clientName: "",
        applicationId: "",
        filingNumber: "",
        certificateNumber: "",
        notes: ""
      }));
      await loadDesk();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create IP matter.");
    } finally {
      setBusy(false);
    }
  }

  async function saveMatter(matterId: string) {
    if (!functions) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const call = httpsCallable(functions, "updateIpMatter");
      await call({ matterId, ...(matterEdits[matterId] || {}) });
      setNotice("IP matter updated and audit logged.");
      await loadDesk();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update IP matter.");
    } finally {
      setBusy(false);
    }
  }

  async function submitSearch(e: FormEvent) {
    e.preventDefault();
    if (!functions) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const call = httpsCallable<any, { searchReference: string }>(functions, "requestIpSearch");
      const res = await call(searchForm);
      setNotice(`Trademark availability search ${res.data.searchReference} logged.`);
      setSearchForm(v => ({ ...v, markName: "", goodsServices: "", clientEmail: "", clientName: "", applicationId: "" }));
      await loadDesk();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create search request.");
    } finally {
      setBusy(false);
    }
  }

  async function saveSearch(searchId: string) {
    if (!functions) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const call = httpsCallable(functions, "updateIpSearch");
      await call({ searchId, ...(searchEdits[searchId] || {}) });
      setNotice("Trademark availability search findings saved.");
      await loadDesk();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update trademark search.");
    } finally {
      setBusy(false);
    }
  }

  async function saveAgent(e: FormEvent) {
    e.preventDefault();
    if (!functions) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const call = httpsCallable(functions, "saveIpAgent");
      await call(agentForm);
      setNotice(`Saved external IP agent / lawyer "${agentForm.fullName}".`);
      setAgentForm({
        id: "",
        fullName: "",
        firmName: "",
        credentialType: "accredited_trademark_agent",
        registrationNumber: "",
        email: "",
        phone: "",
        specialties: ["trademark"],
        verified: true,
        active: true,
        notes: ""
      });
      await loadDesk();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save agent record.");
    } finally {
      setBusy(false);
    }
  }

  const canWrite = ipWriteRoles.includes(role);
  const canManageAgents = ["super_admin", "desk_manager"].includes(role);
  const verifiedAgents = useMemo(() => agents.filter(a => a.active && a.verified), [agents]);
  const filteredMatters = useMemo(
    () => (typeFilter === "all" ? matters : matters.filter(m => m.matterType === typeFilter)),
    [matters, typeFilter]
  );

  function linkAppToMatter(appId: string) {
    const app = applications.find(a => a.id === appId);
    setMatterForm(v => ({
      ...v,
      applicationId: appId,
      clientEmail: app?.clientEmail || v.clientEmail,
      clientName: app?.clientName || v.clientName,
      matterType:
        app?.serviceId === "trademark-renewal"
          ? "trademark_renewal"
          : app?.serviceId === "patent"
          ? "patent"
          : app?.serviceId === "industrial-design"
          ? "industrial_design"
          : "trademark_registration"
    }));
  }

  function toggleClass(list: number[], classNum: number): number[] {
    return list.includes(classNum) ? list.filter(x => x !== classNum) : [...list, classNum].sort((a, b) => a - b);
  }

  if (loading) {
    return (
      <>
        <Header />
        <main className="portal-page">
          <div className="portal-card">Loading IPO Nigeria &amp; IP Desk…</div>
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
              <div className="eyebrow dark-eyebrow">IPO NIGERIA &amp; INTELLECTUAL PROPERTY</div>
              <h1>Intellectual Property Desk</h1>
              <p>Sign in with your authorised staff account to manage trademarks, searches, patents, designs and external IP counsel.</p>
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
                  {busy ? "Signing in…" : "Sign in"}
                </button>
              </form>
              {error && <div className="alert error">{error}</div>}
            </div>
          ) : (
            <div className="client-dashboard">
              <div className="client-top">
                <div>
                  <div className="eyebrow dark-eyebrow">PHASE 18 · IPO NIGERIA COORDINATION</div>
                  <h1>Intellectual Property Desk</h1>
                  <p>
                    {user.email} · {role.replaceAll("_", " ")} · Regulated filings require an eligible
                    verified agent/lawyer and executed authority.
                  </p>
                </div>
                <div className="admin-actions">
                  <Link className="btn btn-outline" to="/admin">
                    Registration desk
                  </Link>
                  <button className="btn btn-outline" onClick={() => loadDesk()}>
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
                  <small>IP matters</small>
                  <b>{metrics.totalMatters || 0}</b>
                </div>
                <div>
                  <small>Open TM searches</small>
                  <b>{metrics.openSearches || 0}</b>
                </div>
                <div>
                  <small>Renewals due (≤90d)</small>
                  <b>{metrics.renewalsDueSoon || 0}</b>
                </div>
                <div>
                  <small>Patents &amp; designs</small>
                  <b>{metrics.patentAndDesignCount || 0}</b>
                </div>
                <div>
                  <small>Verified IP agents</small>
                  <b>{metrics.verifiedAgents || 0}</b>
                </div>
              </div>

              <div className="category-row ip-tabs">
                <button
                  type="button"
                  className={tab === "matters" ? "category active" : "category"}
                  onClick={() => setTab("matters")}
                >
                  IP Matters &amp; Renewals ({matters.length})
                </button>
                <button
                  type="button"
                  className={tab === "searches" ? "category active" : "category"}
                  onClick={() => setTab("searches")}
                >
                  Trademark Searches ({searches.length})
                </button>
                <button
                  type="button"
                  className={tab === "nice" ? "category active" : "category"}
                  onClick={() => setTab("nice")}
                >
                  Nice Classification (1–45)
                </button>
                <button
                  type="button"
                  className={tab === "agents" ? "category active" : "category"}
                  onClick={() => setTab("agents")}
                >
                  External IP Agents &amp; Lawyers ({agents.length})
                </button>
              </div>

              {tab === "matters" && (
                <>
                  {canWrite && (
                    <section className="document-review-section">
                      <div className="admin-list-head">
                        <h2>Open IPO Nigeria IP matter</h2>
                        <span>Trademarks, renewals, patents &amp; industrial designs</span>
                      </div>
                      <form className="review-fields" onSubmit={createMatter}>
                        <label className="field">
                          <span>Link to intake application (optional)</span>
                          <select
                            value={matterForm.applicationId}
                            onChange={e => linkAppToMatter(e.target.value)}
                          >
                            <option value="">Standalone IP matter</option>
                            {applications.map(a => (
                              <option key={a.id} value={a.id}>
                                {a.reference} · {a.serviceTitle} · {a.clientName || a.clientEmail}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="field">
                          <span>Matter type</span>
                          <select
                            value={matterForm.matterType}
                            onChange={e => setMatterForm(v => ({ ...v, matterType: e.target.value }))}
                          >
                            <option value="trademark_registration">Trademark Registration</option>
                            <option value="trademark_renewal">Trademark Renewal &amp; Portfolio</option>
                            <option value="patent">Patent Application Coordination</option>
                            <option value="industrial_design">Industrial Design Registration</option>
                          </select>
                        </label>
                        <label className="field">
                          <span>Mark / invention / design title</span>
                          <input
                            required
                            value={matterForm.title}
                            onChange={e => setMatterForm(v => ({ ...v, title: e.target.value }))}
                          />
                        </label>
                        <label className="field">
                          <span>Client email</span>
                          <input
                            type="email"
                            required
                            value={matterForm.clientEmail}
                            onChange={e => setMatterForm(v => ({ ...v, clientEmail: e.target.value }))}
                          />
                        </label>
                        <label className="field">
                          <span>Client / proprietor name</span>
                          <input
                            value={matterForm.clientName}
                            onChange={e => setMatterForm(v => ({ ...v, clientName: e.target.value }))}
                          />
                        </label>
                        <label className="field">
                          <span>Eligible external IP agent / lawyer</span>
                          <select
                            value={matterForm.agentId}
                            onChange={e => setMatterForm(v => ({ ...v, agentId: e.target.value }))}
                          >
                            <option value="">Assign later</option>
                            {verifiedAgents.map(a => (
                              <option key={a.id} value={a.id}>
                                {a.fullName} · {a.firmName || a.credentialType.replaceAll("_", " ")} ({a.registrationNumber})
                              </option>
                            ))}
                          </select>
                        </label>

                        {(matterForm.matterType === "trademark_registration" ||
                          matterForm.matterType === "trademark_renewal") && (
                          <>
                            <label className="field">
                              <span>Nice class(es) (comma-separated 1–45)</span>
                              <input
                                value={matterForm.niceClasses.join(", ")}
                                onChange={e =>
                                  setMatterForm(v => ({
                                    ...v,
                                    niceClasses: e.target.value
                                      .split(",")
                                      .map(x => Number(x.trim()))
                                      .filter(n => Number.isInteger(n) && n >= 1 && n <= 45)
                                  }))
                                }
                              />
                            </label>
                            <label className="field">
                              <span>Mark type</span>
                              <select
                                value={matterForm.markType}
                                onChange={e => setMatterForm(v => ({ ...v, markType: e.target.value }))}
                              >
                                <option>Word mark</option>
                                <option>Logo / device</option>
                                <option>Word and logo</option>
                              </select>
                            </label>
                          </>
                        )}

                        {(matterForm.matterType === "patent" ||
                          matterForm.matterType === "industrial_design") && (
                          <>
                            <label className="field">
                              <span>Prior disclosure status</span>
                              <select
                                value={matterForm.disclosureStatus}
                                onChange={e =>
                                  setMatterForm(v => ({ ...v, disclosureStatus: e.target.value }))
                                }
                              >
                                <option>Not disclosed</option>
                                <option>Publicly disclosed</option>
                                <option>Needs assessment</option>
                              </select>
                            </label>
                            <label className="field">
                              <span>Priority claim date (if any)</span>
                              <input
                                type="date"
                                value={matterForm.priorityClaimDate}
                                onChange={e =>
                                  setMatterForm(v => ({ ...v, priorityClaimDate: e.target.value }))
                                }
                              />
                            </label>
                          </>
                        )}

                        <label className="field">
                          <span>Renewal due date (optional)</span>
                          <input
                            type="date"
                            value={matterForm.renewalDueDate}
                            onChange={e => setMatterForm(v => ({ ...v, renewalDueDate: e.target.value }))}
                          />
                        </label>
                        <label className="field">
                          <span>Registry file / certificate number</span>
                          <input
                            value={matterForm.filingNumber}
                            onChange={e => setMatterForm(v => ({ ...v, filingNumber: e.target.value }))}
                          />
                        </label>
                        <label className="field full">
                          <span>Goods / services or technical notes</span>
                          <textarea
                            rows={2}
                            value={matterForm.notes}
                            onChange={e => setMatterForm(v => ({ ...v, notes: e.target.value }))}
                          />
                        </label>
                        <button className="btn btn-primary" disabled={busy}>
                          Create IP matter
                        </button>
                      </form>
                    </section>
                  )}

                  <section className="document-review-section">
                    <div className="admin-list-head">
                      <h2>IPO Nigeria Matter &amp; Portfolio Register</h2>
                      <select value={typeFilter} onChange={e => setTypeFilter(e.target.value)}>
                        <option value="all">All IP types</option>
                        <option value="trademark_registration">Trademark Registration</option>
                        <option value="trademark_renewal">Trademark Renewal</option>
                        <option value="patent">Patent</option>
                        <option value="industrial_design">Industrial Design</option>
                      </select>
                    </div>
                    {filteredMatters.length === 0 ? (
                      <p className="empty">No IP matters recorded yet.</p>
                    ) : (
                      <div className="document-review-list">
                        {filteredMatters.map(m => (
                          <article className="document-review-card" key={m.id}>
                            <div className="document-review-top">
                              <div>
                                <b>
                                  {m.matterReference} · {m.title}
                                </b>
                                <small>
                                  {String(m.matterType).replaceAll("_", " ")} · Client: {m.clientName} ({m.clientEmail})
                                  {m.applicationReference ? ` · App ${m.applicationReference}` : ""}
                                </small>
                                {m.niceClasses?.length > 0 && (
                                  <small>Nice Class(es): {m.niceClasses.join(", ")}</small>
                                )}
                                <small>
                                  Agent: {m.agentName || "Unassigned"} · File #: {m.filingNumber || "—"} · Cert #:{" "}
                                  {m.certificateNumber || "—"}
                                </small>
                              </div>
                              <div className="catalog-badges">
                                <span className="status-pill">{String(m.stage).replaceAll("_", " ")}</span>
                                {(m.renewalAlert === "due_soon" || m.renewalAlert === "overdue") && (
                                  <span className="status-pill verification-needs_verification">
                                    Renewal {m.renewalAlert.replace("_", " ")} ({m.renewalDueDate})
                                  </span>
                                )}
                              </div>
                            </div>

                            {canWrite && (
                              <>
                                <div className="review-fields">
                                  <label className="field">
                                    <span>Workflow stage</span>
                                    <select
                                      value={matterEdits[m.id]?.stage || m.stage}
                                      onChange={e =>
                                        setMatterEdits(v => ({
                                          ...v,
                                          [m.id]: { ...v[m.id], stage: e.target.value }
                                        }))
                                      }
                                    >
                                      {matterStages.map(st => (
                                        <option key={st} value={st}>
                                          {st.replaceAll("_", " ")}
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                  <label className="field">
                                    <span>Assigned external IP agent / lawyer</span>
                                    <select
                                      value={matterEdits[m.id]?.agentId || ""}
                                      onChange={e =>
                                        setMatterEdits(v => ({
                                          ...v,
                                          [m.id]: { ...v[m.id], agentId: e.target.value }
                                        }))
                                      }
                                    >
                                      <option value="">Unassigned</option>
                                      {verifiedAgents.map(a => (
                                        <option key={a.id} value={a.id}>
                                          {a.fullName} ({a.registrationNumber})
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                  <label className="field">
                                    <span>IPO Nigeria filing number</span>
                                    <input
                                      value={matterEdits[m.id]?.filingNumber || ""}
                                      onChange={e =>
                                        setMatterEdits(v => ({
                                          ...v,
                                          [m.id]: { ...v[m.id], filingNumber: e.target.value }
                                        }))
                                      }
                                    />
                                  </label>
                                  <label className="field">
                                    <span>Certificate number</span>
                                    <input
                                      value={matterEdits[m.id]?.certificateNumber || ""}
                                      onChange={e =>
                                        setMatterEdits(v => ({
                                          ...v,
                                          [m.id]: { ...v[m.id], certificateNumber: e.target.value }
                                        }))
                                      }
                                    />
                                  </label>
                                  <label className="field">
                                    <span>Registration date</span>
                                    <input
                                      type="date"
                                      value={matterEdits[m.id]?.registrationDate || ""}
                                      onChange={e =>
                                        setMatterEdits(v => ({
                                          ...v,
                                          [m.id]: { ...v[m.id], registrationDate: e.target.value }
                                        }))
                                      }
                                    />
                                  </label>
                                  <label className="field">
                                    <span>Renewal due date</span>
                                    <input
                                      type="date"
                                      value={matterEdits[m.id]?.renewalDueDate || ""}
                                      onChange={e =>
                                        setMatterEdits(v => ({
                                          ...v,
                                          [m.id]: { ...v[m.id], renewalDueDate: e.target.value }
                                        }))
                                      }
                                    />
                                  </label>
                                  <label className="field full">
                                    <span>Desk / registry note</span>
                                    <input
                                      value={matterEdits[m.id]?.notes || ""}
                                      onChange={e =>
                                        setMatterEdits(v => ({
                                          ...v,
                                          [m.id]: { ...v[m.id], notes: e.target.value }
                                        }))
                                      }
                                    />
                                  </label>
                                </div>
                                <button
                                  className="btn btn-primary"
                                  disabled={busy}
                                  onClick={() => saveMatter(m.id)}
                                >
                                  Save IP matter update
                                </button>
                              </>
                            )}
                          </article>
                        ))}
                      </div>
                    )}
                  </section>
                </>
              )}

              {tab === "searches" && (
                <>
                  {canWrite && (
                    <section className="document-review-section">
                      <div className="admin-list-head">
                        <h2>Log trademark availability search</h2>
                        <span>Clearance check before filing</span>
                      </div>
                      <form className="review-fields" onSubmit={submitSearch}>
                        <label className="field">
                          <span>Proposed trademark</span>
                          <input
                            required
                            value={searchForm.markName}
                            onChange={e => setSearchForm(v => ({ ...v, markName: e.target.value }))}
                          />
                        </label>
                        <label className="field">
                          <span>Mark type</span>
                          <select
                            value={searchForm.markType}
                            onChange={e => setSearchForm(v => ({ ...v, markType: e.target.value }))}
                          >
                            <option>Word mark</option>
                            <option>Logo / device</option>
                            <option>Word and logo</option>
                          </select>
                        </label>
                        <label className="field">
                          <span>Client email</span>
                          <input
                            type="email"
                            required
                            value={searchForm.clientEmail}
                            onChange={e => setSearchForm(v => ({ ...v, clientEmail: e.target.value }))}
                          />
                        </label>
                        <label className="field">
                          <span>Nice class(es) (1–45, comma-separated)</span>
                          <input
                            value={searchForm.niceClasses.join(", ")}
                            onChange={e =>
                              setSearchForm(v => ({
                                ...v,
                                niceClasses: e.target.value
                                  .split(",")
                                  .map(x => Number(x.trim()))
                                  .filter(n => Number.isInteger(n) && n >= 1 && n <= 45)
                              }))
                            }
                          />
                        </label>
                        <label className="field full">
                          <span>Goods / services description</span>
                          <textarea
                            rows={2}
                            required
                            value={searchForm.goodsServices}
                            onChange={e => setSearchForm(v => ({ ...v, goodsServices: e.target.value }))}
                          />
                        </label>
                        <button className="btn btn-primary" disabled={busy}>
                          Request availability search
                        </button>
                      </form>
                    </section>
                  )}

                  <section className="document-review-section">
                    <div className="admin-list-head">
                      <h2>Trademark Availability Searches</h2>
                      <span>{searches.length} record(s)</span>
                    </div>
                    {searches.length === 0 ? (
                      <p className="empty">No trademark searches logged yet.</p>
                    ) : (
                      <div className="document-review-list">
                        {searches.map(s => (
                          <article className="document-review-card" key={s.id}>
                            <div className="document-review-top">
                              <div>
                                <b>
                                  {s.searchReference} · {s.markName} ({s.markType})
                                </b>
                                <small>
                                  Client: {s.clientName} ({s.clientEmail}) · Nice Class(es):{" "}
                                  {(s.niceClasses || []).join(", ")}
                                </small>
                                <small>Goods/services: {s.goodsServices}</small>
                              </div>
                              <span className="status-pill">{String(s.status).replaceAll("_", " ")}</span>
                            </div>
                            {canWrite && (
                              <>
                                <div className="review-fields">
                                  <label className="field">
                                    <span>Search outcome</span>
                                    <select
                                      value={searchEdits[s.id]?.status || s.status}
                                      onChange={e =>
                                        setSearchEdits(v => ({
                                          ...v,
                                          [s.id]: { ...v[s.id], status: e.target.value }
                                        }))
                                      }
                                    >
                                      {searchStatuses.map(st => (
                                        <option key={st} value={st}>
                                          {st.replaceAll("_", " ")}
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                  <label className="field">
                                    <span>Assigned IP agent / lawyer</span>
                                    <select
                                      value={searchEdits[s.id]?.agentId || ""}
                                      onChange={e =>
                                        setSearchEdits(v => ({
                                          ...v,
                                          [s.id]: { ...v[s.id], agentId: e.target.value }
                                        }))
                                      }
                                    >
                                      <option value="">Unassigned</option>
                                      {verifiedAgents
                                        .filter(a => (a.specialties || []).includes("trademark"))
                                        .map(a => (
                                          <option key={a.id} value={a.id}>
                                            {a.fullName} ({a.registrationNumber})
                                          </option>
                                        ))}
                                    </select>
                                  </label>
                                  <label className="field">
                                    <span>Registry search reference</span>
                                    <input
                                      value={searchEdits[s.id]?.registrySearchRef || ""}
                                      onChange={e =>
                                        setSearchEdits(v => ({
                                          ...v,
                                          [s.id]: { ...v[s.id], registrySearchRef: e.target.value }
                                        }))
                                      }
                                    />
                                  </label>
                                  <label className="field">
                                    <span>Conflicting / similar marks noted</span>
                                    <input
                                      value={searchEdits[s.id]?.conflictingMarks || ""}
                                      onChange={e =>
                                        setSearchEdits(v => ({
                                          ...v,
                                          [s.id]: { ...v[s.id], conflictingMarks: e.target.value }
                                        }))
                                      }
                                    />
                                  </label>
                                  <label className="field full">
                                    <span>Search findings &amp; recommendation</span>
                                    <textarea
                                      rows={2}
                                      value={searchEdits[s.id]?.findingsSummary || ""}
                                      onChange={e =>
                                        setSearchEdits(v => ({
                                          ...v,
                                          [s.id]: { ...v[s.id], findingsSummary: e.target.value }
                                        }))
                                      }
                                    />
                                  </label>
                                </div>
                                <button
                                  className="btn btn-primary"
                                  disabled={busy}
                                  onClick={() => saveSearch(s.id)}
                                >
                                  Save search findings
                                </button>
                              </>
                            )}
                          </article>
                        ))}
                      </div>
                    )}
                  </section>
                </>
              )}

              {tab === "nice" && (
                <section className="document-review-section">
                  <div className="admin-list-head">
                    <h2>Nice Classification Assistant (Classes 1–45)</h2>
                    <span>Select classes to populate the new matter / search form</span>
                  </div>
                  <NiceClassAssistant
                    selectedClasses={matterForm.niceClasses}
                    onToggleClass={classNum => {
                      const next = toggleClass(matterForm.niceClasses, classNum);
                      setMatterForm(v => ({ ...v, niceClasses: next }));
                      setSearchForm(v => ({ ...v, niceClasses: next }));
                    }}
                  />
                </section>
              )}

              {tab === "agents" && (
                <>
                  {canManageAgents && (
                    <section className="document-review-section">
                      <div className="admin-list-head">
                        <h2>Register or update external IP agent / lawyer</h2>
                        <span>Only verified active practitioners can be assigned to regulated filings</span>
                      </div>
                      <form className="review-fields" onSubmit={saveAgent}>
                        <label className="field">
                          <span>Full name</span>
                          <input
                            required
                            value={agentForm.fullName}
                            onChange={e => setAgentForm(v => ({ ...v, fullName: e.target.value }))}
                          />
                        </label>
                        <label className="field">
                          <span>Law firm / practice</span>
                          <input
                            value={agentForm.firmName}
                            onChange={e => setAgentForm(v => ({ ...v, firmName: e.target.value }))}
                          />
                        </label>
                        <label className="field">
                          <span>Credential type</span>
                          <select
                            value={agentForm.credentialType}
                            onChange={e => setAgentForm(v => ({ ...v, credentialType: e.target.value }))}
                          >
                            <option value="accredited_trademark_agent">Accredited Trademark Agent</option>
                            <option value="patent_attorney">Patent &amp; Design Practitioner</option>
                            <option value="ip_lawyer">IP Legal Practitioner (NBA)</option>
                          </select>
                        </label>
                        <label className="field">
                          <span>IPO Nigeria / NBA registration number</span>
                          <input
                            required
                            value={agentForm.registrationNumber}
                            onChange={e =>
                              setAgentForm(v => ({ ...v, registrationNumber: e.target.value }))
                            }
                          />
                        </label>
                        <label className="field">
                          <span>Email</span>
                          <input
                            type="email"
                            required
                            value={agentForm.email}
                            onChange={e => setAgentForm(v => ({ ...v, email: e.target.value }))}
                          />
                        </label>
                        <label className="field">
                          <span>Phone</span>
                          <input
                            value={agentForm.phone}
                            onChange={e => setAgentForm(v => ({ ...v, phone: e.target.value }))}
                          />
                        </label>
                        <div className="field full">
                          <span>IP specialties</span>
                          <div className="admin-actions">
                            {["trademark", "patent", "industrial_design"].map(sp => (
                              <label key={sp} className="inline-check">
                                <input
                                  type="checkbox"
                                  checked={agentForm.specialties.includes(sp)}
                                  onChange={e =>
                                    setAgentForm(v => ({
                                      ...v,
                                      specialties: e.target.checked
                                        ? [...v.specialties, sp]
                                        : v.specialties.filter(x => x !== sp)
                                    }))
                                  }
                                />
                                {sp.replaceAll("_", " ")}
                              </label>
                            ))}
                          </div>
                        </div>
                        <label className="inline-check">
                          <input
                            type="checkbox"
                            checked={agentForm.verified}
                            onChange={e => setAgentForm(v => ({ ...v, verified: e.target.checked }))}
                          />
                          Accreditation verified
                        </label>
                        <label className="inline-check">
                          <input
                            type="checkbox"
                            checked={agentForm.active}
                            onChange={e => setAgentForm(v => ({ ...v, active: e.target.checked }))}
                          />
                          Active for assignment
                        </label>
                        <label className="field full">
                          <span>Notes</span>
                          <input
                            value={agentForm.notes}
                            onChange={e => setAgentForm(v => ({ ...v, notes: e.target.value }))}
                          />
                        </label>
                        <button className="btn btn-primary" disabled={busy}>
                          {agentForm.id ? "Update agent record" : "Save external IP agent / lawyer"}
                        </button>
                      </form>
                    </section>
                  )}

                  <section className="document-review-section">
                    <div className="admin-list-head">
                      <h2>Eligible External IP Agents &amp; Lawyers</h2>
                      <span>{agents.length} record(s)</span>
                    </div>
                    {agents.length === 0 ? (
                      <p className="empty">No external IP agents or lawyers registered yet.</p>
                    ) : (
                      <div className="document-review-list">
                        {agents.map(a => (
                          <article className="document-review-card" key={a.id}>
                            <div className="document-review-top">
                              <div>
                                <b>
                                  {a.fullName} {a.firmName ? `· ${a.firmName}` : ""}
                                </b>
                                <small>
                                  {String(a.credentialType).replaceAll("_", " ")} · Reg #: {a.registrationNumber}
                                </small>
                                <small>
                                  {a.email} {a.phone ? `· ${a.phone}` : ""} · Specialties:{" "}
                                  {(a.specialties || []).join(", ")}
                                </small>
                              </div>
                              <div className="catalog-badges">
                                <span className={`status-pill ${a.verified ? "verification-verified" : "verification-needs_verification"}`}>
                                  {a.verified ? "verified" : "unverified"}
                                </span>
                                <span className="status-pill">{a.active ? "active" : "inactive"}</span>
                                {canManageAgents && (
                                  <button
                                    type="button"
                                    className="table-action"
                                    onClick={() =>
                                      setAgentForm({
                                        id: a.id,
                                        fullName: a.fullName || "",
                                        firmName: a.firmName || "",
                                        credentialType: a.credentialType || "accredited_trademark_agent",
                                        registrationNumber: a.registrationNumber || "",
                                        email: a.email || "",
                                        phone: a.phone || "",
                                        specialties: a.specialties || ["trademark"],
                                        verified: a.verified === true,
                                        active: a.active !== false,
                                        notes: a.notes || ""
                                      })
                                    }
                                  >
                                    Edit
                                  </button>
                                )}
                              </div>
                            </div>
                          </article>
                        ))}
                      </div>
                    )}
                  </section>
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
