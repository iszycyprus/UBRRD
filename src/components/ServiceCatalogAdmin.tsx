import { useEffect, useMemo, useState, type FormEvent, type ReactElement } from "react";
import { Link } from "react-router-dom";
import { ArrowDown, ArrowUp, ArrowUpRight, Plus, Search, Trash2 } from "lucide-react";
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, type User } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { auth, db, functions } from "../firebase";
import {
  commonFields,
  services as defaultServices,
  type DocumentCategory,
  type Field,
  type FieldType,
  type OfficialSource,
  type RequiredDocumentSpec,
  type Service,
  type VerificationStatus
} from "../data/services";
import { mergeCatalogServices } from "../lib/catalog";

type CatalogServiceRow = Service & { persisted?: boolean };

const allowedViewRoles = [
  "super_admin",
  "desk_manager",
  "registration_officer",
  "document_reviewer",
  "finance_officer",
  "auditor"
];
const editableRoles = ["super_admin", "desk_manager"];
const fieldTypes: FieldType[] = ["text", "email", "tel", "number", "date", "select", "textarea", "checkbox"];
const docCategories: DocumentCategory[] = [
  "supporting_document",
  "identity_document",
  "business_document",
  "regulatory_certificate",
  "authority_instrument",
  "other"
];

function createBlankService(nextOrder: number): CatalogServiceRow {
  return {
    id: "",
    acronym: "NEW",
    title: "New Regulatory Service",
    category: "Business support",
    summary: "",
    details: "",
    authority: "",
    officialUrl: "https://",
    officialSources: [{ label: "Official Portal", url: "https://" }],
    lastVerified: "",
    verificationStatus: "draft",
    active: true,
    sortOrder: nextOrder,
    eligibility: "",
    feesNote: "",
    feeStructure: {
      currency: "NGN",
      governmentFeeNote: "Official statutory charges apply per regulator schedule.",
      professionalFeeNote: "ONE UME service fee is quoted separately after assessment.",
      billingModel: "quoted_after_assessment"
    },
    authorityLevelRequired: 1,
    agentRequirements: "Representation requirements are confirmed against current official rules.",
    workflowStages: [
      "Intake & eligibility assessment",
      "Document & authority verification",
      "Fee quotation & invoice settlement",
      "Application preparation & submission",
      "Regulator review / query resolution",
      "Certificate or outcome delivery"
    ],
    requirements: ["Business and contact details"],
    requiredDocuments: [
      { code: "supporting_doc", label: "Supporting document", category: "supporting_document", required: true }
    ],
    fields: [...commonFields],
    persisted: false
  };
}

export function ServiceCatalogAdmin({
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
  const [catalog, setCatalog] = useState<CatalogServiceRow[]>([]);
  const [persistedCount, setPersistedCount] = useState(0);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [draft, setDraft] = useState<CatalogServiceRow | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function loadCatalog() {
    if (!functions) return;
    const call = httpsCallable<{}, { services: CatalogServiceRow[]; persistedCount: number }>(
      functions,
      "listServiceCatalog"
    );
    const res = await call({});
    const list = mergeCatalogServices(defaultServices, res.data.services || [], false) as CatalogServiceRow[];
    const persistedSet = new Set((res.data.services || []).filter(s => s.persisted).map(s => s.id));
    const enriched = list.map(item => ({ ...item, persisted: persistedSet.has(item.id) }));
    setCatalog(enriched);
    setPersistedCount(res.data.persistedCount || 0);
    if (enriched.length && !isCreating) {
      const target = enriched.find(x => x.id === selectedId) || enriched[0];
      setSelectedId(target.id);
      setDraft(structuredClone(target));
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
        if (!profile.exists() || profile.data()?.active !== true || !allowedViewRoles.includes(r)) {
          setError("This account is not authorised for Service Catalogue Administration.");
          await signOut(firebaseAuth);
          setLoading(false);
          return;
        }
        setRole(r);
        await loadCatalog();
        setError("");
      } catch (e) {
        setError(e instanceof Error ? e.message : "Unable to load service catalogue.");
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

  async function seedDefaults() {
    if (!functions) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const call = httpsCallable<{}, { createdCount: number }>(functions, "seedServiceCatalog");
      const res = await call({});
      setNotice(`Seeded ${res.data.createdCount} default service record(s) into Firestore.`);
      await loadCatalog();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not seed service catalogue.");
    } finally {
      setBusy(false);
    }
  }

  async function saveDraft(e: FormEvent) {
    e.preventDefault();
    if (!functions || !draft) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const call = httpsCallable<CatalogServiceRow, { success: boolean; serviceId: string }>(
        functions,
        "saveServiceCatalogItem"
      );
      const res = await call(draft);
      setIsCreating(false);
      setSelectedId(res.data.serviceId);
      setNotice(`Saved service "${draft.title}" (${res.data.serviceId}) and recorded audit entry.`);
      await loadCatalog();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Service could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  const canEdit = editableRoles.includes(role);
  const filteredCatalog = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return catalog;
    return catalog.filter(s =>
      `${s.id} ${s.acronym} ${s.title} ${s.category} ${s.authority}`.toLowerCase().includes(q)
    );
  }, [catalog, search]);

  const verifiedCount = catalog.filter(s => s.verificationStatus === "verified").length;
  const activeCount = catalog.filter(s => s.active !== false).length;

  function selectService(item: CatalogServiceRow) {
    setIsCreating(false);
    setSelectedId(item.id);
    setDraft(structuredClone(item));
    setNotice("");
    setError("");
  }

  function startNewService() {
    setIsCreating(true);
    setSelectedId("");
    setDraft(createBlankService(catalog.length + 1));
    setNotice("");
    setError("");
  }

  function updateSource(index: number, patch: Partial<OfficialSource>) {
    if (!draft) return;
    const next = [...draft.officialSources];
    next[index] = { ...next[index], ...patch };
    setDraft({ ...draft, officialSources: next });
  }

  function updateRequiredDoc(index: number, patch: Partial<RequiredDocumentSpec>) {
    if (!draft) return;
    const next = [...draft.requiredDocuments];
    next[index] = { ...next[index], ...patch };
    setDraft({ ...draft, requiredDocuments: next });
  }

  function updateField(index: number, patch: Partial<Field>) {
    if (!draft) return;
    const next = [...draft.fields];
    next[index] = { ...next[index], ...patch };
    setDraft({ ...draft, fields: next });
  }

  function moveField(index: number, direction: -1 | 1) {
    if (!draft) return;
    const target = index + direction;
    if (target < 0 || target >= draft.fields.length) return;
    const next = [...draft.fields];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    setDraft({ ...draft, fields: next });
  }

  if (loading) {
    return (
      <>
        <Header />
        <main className="portal-page">
          <div className="portal-card">Loading service catalogue…</div>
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
              <div className="eyebrow dark-eyebrow">REGULATORY CATALOGUE GOVERNANCE</div>
              <h1>Service Catalogue Admin</h1>
              <p>Sign in with your authorised staff account to manage service rules, fees and dynamic forms.</p>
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
                  <div className="eyebrow dark-eyebrow">PHASE 17 · CATALOGUE &amp; DYNAMIC ENGINE</div>
                  <h1>Service Catalogue Administration</h1>
                  <p>
                    {user.email} · {role.replaceAll("_", " ")} ·{" "}
                    {canEdit ? "Edit & publish access" : "Read-only access"}
                  </p>
                </div>
                <div className="admin-actions">
                  <Link className="btn btn-outline" to="/admin">
                    Registration desk
                  </Link>
                  {canEdit && (
                    <>
                      <button className="btn btn-outline" disabled={busy} onClick={seedDefaults}>
                        Seed defaults to Firestore
                      </button>
                      <button className="btn btn-primary" disabled={busy} onClick={startNewService}>
                        <Plus size={15} /> New service
                      </button>
                    </>
                  )}
                  <button className="btn btn-outline" onClick={() => signOut(auth!)}>
                    Sign out
                  </button>
                </div>
              </div>

              {error && <div className="alert error">{error}</div>}
              {notice && <div className="alert success">{notice}</div>}

              <div className="admin-kpis">
                <div>
                  <small>Total services</small>
                  <b>{catalog.length}</b>
                </div>
                <div>
                  <small>Active on portal</small>
                  <b>{activeCount}</b>
                </div>
                <div>
                  <small>Verified guidance</small>
                  <b>{verifiedCount}</b>
                </div>
                <div>
                  <small>Persisted in Firestore</small>
                  <b>{persistedCount}</b>
                </div>
              </div>

              <div className="catalog-admin-layout">
                <aside className="catalog-sidebar">
                  <div className="searchbox">
                    <Search size={16} />
                    <input
                      value={search}
                      onChange={e => setSearch(e.target.value)}
                      placeholder="Filter services..."
                    />
                  </div>
                  <div className="catalog-list">
                    {filteredCatalog.map(item => (
                      <button
                        type="button"
                        key={item.id}
                        className={`client-app ${!isCreating && selectedId === item.id ? "active" : ""}`}
                        onClick={() => selectService(item)}
                      >
                        <div className="catalog-item-head">
                          <b>
                            {item.acronym} · {item.title}
                          </b>
                        </div>
                        <small>
                          {item.category} · Level {item.authorityLevelRequired}
                        </small>
                        <div className="catalog-badges">
                          <span className={`status-pill verification-${item.verificationStatus}`}>
                            {item.verificationStatus.replaceAll("_", " ")}
                          </span>
                          <span className="status-pill">
                            {item.active ? "active" : "inactive"}
                          </span>
                          {item.persisted && <span className="status-pill">Firestore</span>}
                        </div>
                      </button>
                    ))}
                  </div>
                </aside>

                {draft && (
                  <form className="catalog-editor" onSubmit={saveDraft}>
                    <div className="admin-list-head">
                      <div>
                        <h2>{isCreating ? "Create configurable service" : `Edit ${draft.title}`}</h2>
                        <p>Changes validate server-side and immediately power the dynamic intake form.</p>
                      </div>
                      {!isCreating && draft.id && (
                        <Link to={`/apply/${draft.id}`} target="_blank" className="btn btn-outline">
                          Preview form <ArrowUpRight size={14} />
                        </Link>
                      )}
                    </div>

                    <fieldset disabled={!canEdit || busy} className="catalog-fieldset">
                      <div className="review-fields">
                        <label className="field">
                          <span>Service ID (slug)</span>
                          <input
                            required
                            disabled={!isCreating}
                            value={draft.id}
                            onChange={e => setDraft({ ...draft, id: e.target.value.toLowerCase() })}
                            placeholder="e.g. cac or fintech-license"
                          />
                        </label>
                        <label className="field">
                          <span>Acronym</span>
                          <input
                            required
                            maxLength={16}
                            value={draft.acronym}
                            onChange={e => setDraft({ ...draft, acronym: e.target.value })}
                          />
                        </label>
                        <label className="field">
                          <span>Service title</span>
                          <input
                            required
                            value={draft.title}
                            onChange={e => setDraft({ ...draft, title: e.target.value })}
                          />
                        </label>
                        <label className="field">
                          <span>Category</span>
                          <input
                            required
                            value={draft.category}
                            onChange={e => setDraft({ ...draft, category: e.target.value })}
                          />
                        </label>
                        <label className="field">
                          <span>Sort order</span>
                          <input
                            type="number"
                            min={1}
                            max={999}
                            value={draft.sortOrder}
                            onChange={e => setDraft({ ...draft, sortOrder: Number(e.target.value) || 1 })}
                          />
                        </label>
                        <label className="field">
                          <span>Portal visibility</span>
                          <select
                            value={draft.active ? "active" : "inactive"}
                            onChange={e => setDraft({ ...draft, active: e.target.value === "active" })}
                          >
                            <option value="active">Active (publicly listed)</option>
                            <option value="inactive">Inactive (hidden from intake)</option>
                          </select>
                        </label>
                        <label className="field full">
                          <span>Short summary</span>
                          <input
                            required
                            value={draft.summary}
                            onChange={e => setDraft({ ...draft, summary: e.target.value })}
                          />
                        </label>
                        <label className="field full">
                          <span>Detailed guidance</span>
                          <textarea
                            rows={3}
                            required
                            value={draft.details}
                            onChange={e => setDraft({ ...draft, details: e.target.value })}
                          />
                        </label>
                      </div>

                      <h3>Authority, verification &amp; official sources</h3>
                      <div className="review-fields">
                        <label className="field">
                          <span>Regulatory authority</span>
                          <input
                            required
                            value={draft.authority}
                            onChange={e => setDraft({ ...draft, authority: e.target.value })}
                          />
                        </label>
                        <label className="field">
                          <span>Primary official URL</span>
                          <input
                            type="url"
                            required
                            value={draft.officialUrl}
                            onChange={e => setDraft({ ...draft, officialUrl: e.target.value })}
                          />
                        </label>
                        <label className="field">
                          <span>Verification status</span>
                          <select
                            value={draft.verificationStatus}
                            onChange={e =>
                              setDraft({
                                ...draft,
                                verificationStatus: e.target.value as VerificationStatus
                              })
                            }
                          >
                            <option value="needs_verification">Needs verification</option>
                            <option value="verified">Verified against official source</option>
                            <option value="draft">Draft</option>
                          </select>
                        </label>
                        <label className="field">
                          <span>Last verified date</span>
                          <input
                            type="date"
                            value={draft.lastVerified}
                            onChange={e => setDraft({ ...draft, lastVerified: e.target.value })}
                          />
                        </label>
                        <label className="field full">
                          <span>Eligibility criteria</span>
                          <textarea
                            rows={2}
                            value={draft.eligibility}
                            onChange={e => setDraft({ ...draft, eligibility: e.target.value })}
                          />
                        </label>
                      </div>

                      <div className="catalog-subpanel">
                        <div className="client-section-title">
                          <h4>Official source links</h4>
                          <button
                            type="button"
                            className="table-action"
                            onClick={() =>
                              setDraft({
                                ...draft,
                                officialSources: [...draft.officialSources, { label: "", url: "https://" }]
                              })
                            }
                          >
                            + Add source
                          </button>
                        </div>
                        {draft.officialSources.map((src, idx) => (
                          <div className="catalog-row-inline" key={idx}>
                            <input
                              placeholder="Source label"
                              value={src.label}
                              onChange={e => updateSource(idx, { label: e.target.value })}
                            />
                            <input
                              type="url"
                              placeholder="https://..."
                              value={src.url}
                              onChange={e => updateSource(idx, { url: e.target.value })}
                            />
                            <button
                              type="button"
                              className="table-action"
                              disabled={draft.officialSources.length <= 1}
                              onClick={() =>
                                setDraft({
                                  ...draft,
                                  officialSources: draft.officialSources.filter((_, i) => i !== idx)
                                })
                              }
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        ))}
                      </div>

                      <h3>Separate fee structure &amp; representation rules</h3>
                      <div className="review-fields">
                        <label className="field">
                          <span>Billing model</span>
                          <select
                            value={draft.feeStructure.billingModel}
                            onChange={e =>
                              setDraft({
                                ...draft,
                                feeStructure: {
                                  ...draft.feeStructure,
                                  billingModel: e.target.value as Service["feeStructure"]["billingModel"]
                                }
                              })
                            }
                          >
                            <option value="quoted_after_assessment">Quoted after assessment</option>
                            <option value="fixed_professional_plus_statutory">
                              Fixed professional fee + statutory charges
                            </option>
                            <option value="custom_quote">Custom quote</option>
                          </select>
                        </label>
                        <label className="field">
                          <span>Required filing authority level</span>
                          <select
                            value={String(draft.authorityLevelRequired)}
                            onChange={e =>
                              setDraft({
                                ...draft,
                                authorityLevelRequired: Number(e.target.value) as 1 | 2 | 3
                              })
                            }
                          >
                            <option value="1">Level 1 — Administrative assistance</option>
                            <option value="2">Level 2 — Regulatory agent appointment</option>
                            <option value="3">Level 3 — Special Power of Attorney</option>
                          </select>
                        </label>
                        <label className="field full">
                          <span>Government / statutory fee note</span>
                          <textarea
                            rows={2}
                            value={draft.feeStructure.governmentFeeNote}
                            onChange={e =>
                              setDraft({
                                ...draft,
                                feeStructure: { ...draft.feeStructure, governmentFeeNote: e.target.value }
                              })
                            }
                          />
                        </label>
                        <label className="field full">
                          <span>ONE UME professional fee note</span>
                          <textarea
                            rows={2}
                            value={draft.feeStructure.professionalFeeNote}
                            onChange={e =>
                              setDraft({
                                ...draft,
                                feeStructure: { ...draft.feeStructure, professionalFeeNote: e.target.value }
                              })
                            }
                          />
                        </label>
                        <label className="field">
                          <span>Indicative professional range (optional)</span>
                          <input
                            value={draft.feeStructure.estimatedProfessionalFeeRange || ""}
                            onChange={e =>
                              setDraft({
                                ...draft,
                                feeStructure: {
                                  ...draft.feeStructure,
                                  estimatedProfessionalFeeRange: e.target.value
                                }
                              })
                            }
                            placeholder="e.g. Quoted after scope review"
                          />
                        </label>
                        <label className="field">
                          <span>Third-party charge note (optional)</span>
                          <input
                            value={draft.feeStructure.thirdPartyFeeNote || ""}
                            onChange={e =>
                              setDraft({
                                ...draft,
                                feeStructure: { ...draft.feeStructure, thirdPartyFeeNote: e.target.value }
                              })
                            }
                          />
                        </label>
                        <label className="field full">
                          <span>Agent / POA requirements</span>
                          <textarea
                            rows={2}
                            value={draft.agentRequirements}
                            onChange={e => setDraft({ ...draft, agentRequirements: e.target.value })}
                          />
                        </label>
                        <label className="field full">
                          <span>Service-specific warning / disclaimer (optional)</span>
                          <textarea
                            rows={2}
                            value={draft.disclaimer || ""}
                            onChange={e => setDraft({ ...draft, disclaimer: e.target.value })}
                          />
                        </label>
                      </div>

                      <h3>Requirements summary &amp; workflow stages</h3>
                      <div className="review-fields">
                        <label className="field">
                          <span>Intake checklist bullets (one per line)</span>
                          <textarea
                            rows={4}
                            value={draft.requirements.join("\n")}
                            onChange={e =>
                              setDraft({
                                ...draft,
                                requirements: e.target.value.split("\n").map(x => x.trim()).filter(Boolean)
                              })
                            }
                          />
                        </label>
                        <label className="field">
                          <span>Workflow stages (one per line)</span>
                          <textarea
                            rows={4}
                            value={draft.workflowStages.join("\n")}
                            onChange={e =>
                              setDraft({
                                ...draft,
                                workflowStages: e.target.value.split("\n").map(x => x.trim()).filter(Boolean)
                              })
                            }
                          />
                        </label>
                      </div>

                      <div className="catalog-subpanel">
                        <div className="client-section-title">
                          <h4>Structured document requirements ({draft.requiredDocuments.length})</h4>
                          <button
                            type="button"
                            className="table-action"
                            onClick={() =>
                              setDraft({
                                ...draft,
                                requiredDocuments: [
                                  ...draft.requiredDocuments,
                                  {
                                    code: `doc_${draft.requiredDocuments.length + 1}`,
                                    label: "",
                                    category: "supporting_document",
                                    required: true
                                  }
                                ]
                              })
                            }
                          >
                            + Add document
                          </button>
                        </div>
                        {draft.requiredDocuments.map((docSpec, idx) => (
                          <div className="catalog-doc-row" key={idx}>
                            <input
                              placeholder="Code"
                              value={docSpec.code}
                              onChange={e => updateRequiredDoc(idx, { code: e.target.value })}
                            />
                            <input
                              placeholder="Document label"
                              value={docSpec.label}
                              onChange={e => updateRequiredDoc(idx, { label: e.target.value })}
                            />
                            <select
                              value={docSpec.category}
                              onChange={e =>
                                updateRequiredDoc(idx, { category: e.target.value as DocumentCategory })
                              }
                            >
                              {docCategories.map(cat => (
                                <option key={cat} value={cat}>
                                  {cat.replaceAll("_", " ")}
                                </option>
                              ))}
                            </select>
                            <label className="inline-check">
                              <input
                                type="checkbox"
                                checked={docSpec.required}
                                onChange={e => updateRequiredDoc(idx, { required: e.target.checked })}
                              />
                              Required
                            </label>
                            <button
                              type="button"
                              className="table-action"
                              onClick={() =>
                                setDraft({
                                  ...draft,
                                  requiredDocuments: draft.requiredDocuments.filter((_, i) => i !== idx)
                                })
                              }
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        ))}
                      </div>

                      <div className="catalog-subpanel">
                        <div className="client-section-title">
                          <h4>Dynamic form fields ({draft.fields.length})</h4>
                          <button
                            type="button"
                            className="table-action"
                            onClick={() =>
                              setDraft({
                                ...draft,
                                fields: [
                                  ...draft.fields,
                                  {
                                    name: `customField${draft.fields.length + 1}`,
                                    label: "New field",
                                    type: "text",
                                    required: false,
                                    section: "Service Details"
                                  }
                                ]
                              })
                            }
                          >
                            + Add field
                          </button>
                        </div>
                        {draft.fields.map((f, idx) => (
                          <div className="catalog-field-card" key={`${f.name}-${idx}`}>
                            <div className="catalog-field-head">
                              <b>
                                #{idx + 1} · {f.label || f.name}
                              </b>
                              <div className="admin-actions">
                                <button
                                  type="button"
                                  className="table-action"
                                  disabled={idx === 0}
                                  onClick={() => moveField(idx, -1)}
                                  aria-label="Move field up"
                                >
                                  <ArrowUp size={13} />
                                </button>
                                <button
                                  type="button"
                                  className="table-action"
                                  disabled={idx === draft.fields.length - 1}
                                  onClick={() => moveField(idx, 1)}
                                  aria-label="Move field down"
                                >
                                  <ArrowDown size={13} />
                                </button>
                                <button
                                  type="button"
                                  className="table-action"
                                  onClick={() =>
                                    setDraft({
                                      ...draft,
                                      fields: draft.fields.filter((_, i) => i !== idx)
                                    })
                                  }
                                  aria-label="Remove field"
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            </div>
                            <div className="review-fields">
                              <label className="field">
                                <span>Field key</span>
                                <input
                                  required
                                  value={f.name}
                                  onChange={e => updateField(idx, { name: e.target.value })}
                                />
                              </label>
                              <label className="field">
                                <span>Label</span>
                                <input
                                  required
                                  value={f.label}
                                  onChange={e => updateField(idx, { label: e.target.value })}
                                />
                              </label>
                              <label className="field">
                                <span>Type</span>
                                <select
                                  value={f.type || "text"}
                                  onChange={e => {
                                    const nextType = e.target.value as FieldType;
                                    updateField(idx, {
                                      type: nextType,
                                      options:
                                        nextType === "select" && !(f.options && f.options.length)
                                          ? ["Option 1", "Option 2"]
                                          : f.options
                                    });
                                  }}
                                >
                                  {fieldTypes.map(t => (
                                    <option key={t} value={t}>
                                      {t}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <label className="field">
                                <span>Section</span>
                                <input
                                  value={f.section || ""}
                                  onChange={e => updateField(idx, { section: e.target.value })}
                                  placeholder="e.g. Service Details"
                                />
                              </label>
                              <label className="field">
                                <span>Hint / placeholder</span>
                                <input
                                  value={f.hint || ""}
                                  onChange={e => updateField(idx, { hint: e.target.value })}
                                />
                              </label>
                              <label className="inline-check">
                                <input
                                  type="checkbox"
                                  checked={f.required === true}
                                  onChange={e => updateField(idx, { required: e.target.checked })}
                                />
                                Required field
                              </label>
                              {f.type === "select" && (
                                <label className="field full">
                                  <span>Select options (comma-separated)</span>
                                  <input
                                    value={(f.options || []).join(", ")}
                                    onChange={e =>
                                      updateField(idx, {
                                        options: e.target.value
                                          .split(",")
                                          .map(x => x.trim())
                                          .filter(Boolean)
                                      })
                                    }
                                  />
                                </label>
                              )}
                              <label className="field">
                                <span>Show when field key equals… (optional)</span>
                                <input
                                  placeholder="Trigger field key (e.g. productOrigin)"
                                  value={f.showWhen?.field || ""}
                                  onChange={e => {
                                    const trigger = e.target.value.trim();
                                    if (!trigger) {
                                      const { showWhen: _, ...rest } = f;
                                      const next = [...draft.fields];
                                      next[idx] = rest;
                                      setDraft({ ...draft, fields: next });
                                    } else {
                                      updateField(idx, {
                                        showWhen: {
                                          field: trigger,
                                          value: f.showWhen?.value || ""
                                        }
                                      });
                                    }
                                  }}
                                />
                              </label>
                              {f.showWhen?.field && (
                                <label className="field">
                                  <span>Expected trigger value(s) (comma-separated for any-of)</span>
                                  <input
                                    value={
                                      f.showWhen.oneOf?.join(", ") || f.showWhen.value || ""
                                    }
                                    onChange={e => {
                                      const parts = e.target.value
                                        .split(",")
                                        .map(x => x.trim())
                                        .filter(Boolean);
                                      if (parts.length > 1) {
                                        updateField(idx, {
                                          showWhen: { field: f.showWhen!.field, oneOf: parts }
                                        });
                                      } else {
                                        updateField(idx, {
                                          showWhen: {
                                            field: f.showWhen!.field,
                                            value: e.target.value
                                          }
                                        });
                                      }
                                    }}
                                  />
                                </label>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>

                      {canEdit && (
                        <button className="btn btn-primary submit-btn" disabled={busy}>
                          {busy ? "Saving catalogue record…" : "Save service & publish to catalogue"}
                        </button>
                      )}
                    </fieldset>
                  </form>
                )}
              </div>
            </div>
          )}
        </div>
      </main>
      <Footer />
    </>
  );
}
