import { useEffect, useMemo, useState, type FormEvent, type ReactElement } from "react";
import { Link } from "react-router-dom";
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, type User } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { Search } from "lucide-react";
import { auth, db, functions } from "../firebase";

const staffRoles = [
  "super_admin",
  "desk_manager",
  "registration_officer",
  "document_reviewer",
  "finance_officer",
  "auditor"
];

const domainOptions = [
  "cac",
  "nafdac",
  "scuml",
  "son",
  "nepc",
  "trademark",
  "patent",
  "industrial-design",
  "copyright",
  "firs",
  "itf",
  "nsitf",
  "pencom",
  "nipc"
];

export function AgentRegistryDesk({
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
  const [agents, setAgents] = useState<any[]>([]);
  const [metrics, setMetrics] = useState<any>({});
  const [search, setSearch] = useState("");
  const [domainFilter, setDomainFilter] = useState("all");
  const [form, setForm] = useState({
    id: "",
    fullName: "",
    firmName: "",
    agentCategory: "cac_accredited_agent",
    regulatorDomains: ["cac"] as string[],
    accreditationBody: "CAC",
    registrationNumber: "",
    accreditationExpiry: "",
    email: "",
    phone: "",
    state: "FCT",
    verificationStatus: "verified",
    active: true,
    notes: ""
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function loadAgents() {
    if (!functions) return;
    const res = await httpsCallable<{}, { role: string; agents: any[]; metrics: any }>(
      functions,
      "listAgentRegistry"
    )({});
    setRole(res.data.role || "");
    setAgents(res.data.agents || []);
    setMetrics(res.data.metrics || {});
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
        if (!profile.exists() || profile.data()?.active !== true || !staffRoles.includes(r)) {
          setError("This account is not authorised for the Agent Registry.");
          await signOut(firebaseAuth);
          setLoading(false);
          return;
        }
        await loadAgents();
        setError("");
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not load Agent Registry.");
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

  async function saveAgent(e: FormEvent) {
    e.preventDefault();
    if (!functions) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await httpsCallable(functions, "saveAgentRegistryEntry")(form);
      setNotice(`Saved agent "${form.fullName}" to the registry.`);
      setForm({
        id: "",
        fullName: "",
        firmName: "",
        agentCategory: "cac_accredited_agent",
        regulatorDomains: ["cac"],
        accreditationBody: "CAC",
        registrationNumber: "",
        accreditationExpiry: "",
        email: "",
        phone: "",
        state: "FCT",
        verificationStatus: "verified",
        active: true,
        notes: ""
      });
      await loadAgents();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save agent entry.");
    } finally {
      setBusy(false);
    }
  }

  const canManage = ["super_admin", "desk_manager"].includes(role);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return agents.filter(a => {
      const domainMatch =
        domainFilter === "all" || (a.regulatorDomains || []).includes(domainFilter);
      const textMatch =
        !q ||
        `${a.fullName} ${a.firmName} ${a.registrationNumber} ${a.email} ${a.accreditationBody}`
          .toLowerCase()
          .includes(q);
      return domainMatch && textMatch;
    });
  }, [agents, search, domainFilter]);

  if (loading) {
    return (
      <>
        <Header />
        <main className="portal-page">
          <div className="portal-card">Loading Agent Registry…</div>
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
              <div className="eyebrow dark-eyebrow">ACCREDITED REPRESENTATIVES</div>
              <h1>Regulatory Agent Registry</h1>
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
                  <div className="eyebrow dark-eyebrow">PHASE 21 · ADMINISTRATIVE MANAGEMENT</div>
                  <h1>Regulatory Agent &amp; Counsel Registry</h1>
                  <p>
                    {user.email} · {role.replaceAll("_", " ")} · Central register of eligible
                    external CAC, NAFDAC, SON, Tax, SCUML and IP practitioners.
                  </p>
                </div>
                <div className="admin-actions">
                  <Link className="btn btn-outline" to="/admin">
                    Registration desk
                  </Link>
                  <Link className="btn btn-outline" to="/operations">
                    Operations centre
                  </Link>
                  <button className="btn btn-outline" onClick={() => signOut(auth!)}>
                    Sign out
                  </button>
                </div>
              </div>

              {error && <div className="alert error">{error}</div>}
              {notice && <div className="alert success">{notice}</div>}

              <div className="admin-kpis">
                <div>
                  <small>Total registered</small>
                  <b>{metrics.total || 0}</b>
                </div>
                <div>
                  <small>Verified active</small>
                  <b>{metrics.verified || 0}</b>
                </div>
                <div>
                  <small>Pending review</small>
                  <b>{metrics.pending || 0}</b>
                </div>
                <div>
                  <small>Expiring (≤60d)</small>
                  <b>{metrics.expiringSoon || 0}</b>
                </div>
              </div>

              {canManage && (
                <section className="document-review-section">
                  <div className="admin-list-head">
                    <h2>{form.id ? `Edit agent: ${form.fullName}` : "Add external regulatory agent / practitioner"}</h2>
                    <span>Audit-logged administrative registry</span>
                  </div>
                  <form className="review-fields" onSubmit={saveAgent}>
                    <label className="field">
                      <span>Full name</span>
                      <input
                        required
                        value={form.fullName}
                        onChange={e => setForm(v => ({ ...v, fullName: e.target.value }))}
                      />
                    </label>
                    <label className="field">
                      <span>Firm / practice name</span>
                      <input
                        value={form.firmName}
                        onChange={e => setForm(v => ({ ...v, firmName: e.target.value }))}
                      />
                    </label>
                    <label className="field">
                      <span>Agent category</span>
                      <select
                        value={form.agentCategory}
                        onChange={e => setForm(v => ({ ...v, agentCategory: e.target.value }))}
                      >
                        <option value="cac_accredited_agent">CAC Accredited Agent</option>
                        <option value="ipo_trademark_patent_agent">IPO Nigeria IP Agent</option>
                        <option value="legal_practitioner">Legal Practitioner (NBA)</option>
                        <option value="nafdac_regulatory_consultant">NAFDAC Regulatory Consultant</option>
                        <option value="tax_practitioner">Tax Practitioner (CITN/ICAN)</option>
                        <option value="general_compliance_representative">General Compliance Representative</option>
                      </select>
                    </label>
                    <label className="field">
                      <span>Accreditation body</span>
                      <input
                        required
                        value={form.accreditationBody}
                        onChange={e => setForm(v => ({ ...v, accreditationBody: e.target.value }))}
                        placeholder="e.g. CAC, IPO Nigeria, NBA, CITN"
                      />
                    </label>
                    <label className="field">
                      <span>Accreditation / license number</span>
                      <input
                        required
                        value={form.registrationNumber}
                        onChange={e => setForm(v => ({ ...v, registrationNumber: e.target.value }))}
                      />
                    </label>
                    <label className="field">
                      <span>Accreditation expiry (optional)</span>
                      <input
                        type="date"
                        value={form.accreditationExpiry}
                        onChange={e => setForm(v => ({ ...v, accreditationExpiry: e.target.value }))}
                      />
                    </label>
                    <label className="field">
                      <span>Email</span>
                      <input
                        type="email"
                        required
                        value={form.email}
                        onChange={e => setForm(v => ({ ...v, email: e.target.value }))}
                      />
                    </label>
                    <label className="field">
                      <span>Phone</span>
                      <input
                        value={form.phone}
                        onChange={e => setForm(v => ({ ...v, phone: e.target.value }))}
                      />
                    </label>
                    <label className="field">
                      <span>Verification status</span>
                      <select
                        value={form.verificationStatus}
                        onChange={e => setForm(v => ({ ...v, verificationStatus: e.target.value }))}
                      >
                        <option value="verified">Verified</option>
                        <option value="pending">Pending verification</option>
                        <option value="suspended">Suspended</option>
                        <option value="expired">Expired</option>
                      </select>
                    </label>
                    <label className="inline-check">
                      <input
                        type="checkbox"
                        checked={form.active}
                        onChange={e => setForm(v => ({ ...v, active: e.target.checked }))}
                      />
                      Active for assignment
                    </label>
                    <div className="field full">
                      <span>Authorised regulatory domains</span>
                      <div className="admin-actions">
                        {domainOptions.map(dom => (
                          <label key={dom} className="inline-check">
                            <input
                              type="checkbox"
                              checked={form.regulatorDomains.includes(dom)}
                              onChange={e =>
                                setForm(v => ({
                                  ...v,
                                  regulatorDomains: e.target.checked
                                    ? [...v.regulatorDomains, dom]
                                    : v.regulatorDomains.filter(x => x !== dom)
                                }))
                              }
                            />
                            {dom.toUpperCase()}
                          </label>
                        ))}
                      </div>
                    </div>
                    <label className="field full">
                      <span>Notes</span>
                      <input
                        value={form.notes}
                        onChange={e => setForm(v => ({ ...v, notes: e.target.value }))}
                      />
                    </label>
                    <div className="admin-actions">
                      <button className="btn btn-primary" disabled={busy}>
                        {form.id ? "Update agent entry" : "Save to agent registry"}
                      </button>
                      {form.id && (
                        <button
                          type="button"
                          className="btn btn-outline"
                          onClick={() =>
                            setForm({
                              id: "",
                              fullName: "",
                              firmName: "",
                              agentCategory: "cac_accredited_agent",
                              regulatorDomains: ["cac"],
                              accreditationBody: "CAC",
                              registrationNumber: "",
                              accreditationExpiry: "",
                              email: "",
                              phone: "",
                              state: "FCT",
                              verificationStatus: "verified",
                              active: true,
                              notes: ""
                            })
                          }
                        >
                          Cancel edit
                        </button>
                      )}
                    </div>
                  </form>
                </section>
              )}

              <section className="document-review-section">
                <div className="admin-list-head">
                  <h2>Registered Agents &amp; Practitioners</h2>
                  <span>{filtered.length} result(s)</span>
                </div>
                <div className="queue-tools">
                  <div className="searchbox" style={{ flex: 1 }}>
                    <Search size={16} />
                    <input
                      value={search}
                      onChange={e => setSearch(e.target.value)}
                      placeholder="Search name, firm, license # or email"
                    />
                  </div>
                  <select value={domainFilter} onChange={e => setDomainFilter(e.target.value)}>
                    <option value="all">All regulatory domains</option>
                    {domainOptions.map(d => (
                      <option key={d} value={d}>
                        {d.toUpperCase()}
                      </option>
                    ))}
                  </select>
                </div>

                {filtered.length === 0 ? (
                  <p className="empty">No registered agents match this filter.</p>
                ) : (
                  <div className="document-review-list">
                    {filtered.map(a => (
                      <article className="document-review-card" key={a.id}>
                        <div className="document-review-top">
                          <div>
                            <b>
                              {a.fullName} {a.firmName ? `· ${a.firmName}` : ""}
                            </b>
                            <small>
                              {String(a.agentCategory).replaceAll("_", " ")} · {a.accreditationBody} #
                              {a.registrationNumber}
                            </small>
                            <small>
                              Domains: {(a.regulatorDomains || []).map((d: string) => d.toUpperCase()).join(", ")} ·{" "}
                              {a.email} {a.phone ? `· ${a.phone}` : ""}
                            </small>
                            {a.accreditationExpiry && (
                              <small>
                                Accreditation expiry: {a.accreditationExpiry}
                                {a.expiringSoon ? " (Expiring within 60 days)" : ""}
                              </small>
                            )}
                          </div>
                          <div className="catalog-badges">
                            <span
                              className={`status-pill ${
                                a.verificationStatus === "verified"
                                  ? "verification-verified"
                                  : "verification-needs_verification"
                              }`}
                            >
                              {a.verificationStatus}
                            </span>
                            <span className="status-pill">{a.active ? "active" : "inactive"}</span>
                            {canManage && (
                              <button
                                type="button"
                                className="table-action"
                                onClick={() =>
                                  setForm({
                                    id: a.id,
                                    fullName: a.fullName || "",
                                    firmName: a.firmName || "",
                                    agentCategory: a.agentCategory || "cac_accredited_agent",
                                    regulatorDomains: a.regulatorDomains || ["cac"],
                                    accreditationBody: a.accreditationBody || "",
                                    registrationNumber: a.registrationNumber || "",
                                    accreditationExpiry: a.accreditationExpiry || "",
                                    email: a.email || "",
                                    phone: a.phone || "",
                                    state: a.state || "FCT",
                                    verificationStatus: a.verificationStatus || "pending",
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
            </div>
          )}
        </div>
      </main>
      <Footer />
    </>
  );
}
