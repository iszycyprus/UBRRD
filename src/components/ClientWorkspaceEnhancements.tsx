import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { httpsCallable } from "firebase/functions";
import { Building2, CheckCircle2, FileCheck2, MessageSquare, ReceiptText } from "lucide-react";
import { functions } from "../firebase";
import { triggerPdfDownload } from "./SigningWorkspace";

export const SELECTED_BUSINESS_STORAGE_KEY = "one_ume_selected_business";

export type ClientExperienceState = {
  messagesByApp: Record<string, any[]>;
  quotationsByApp: Record<string, any[]>;
  outstandingByApp: Record<string, any[]>;
  signedDocuments: any[];
  summary: {
    totalApplications: number;
    totalOutstandingCount: number;
    pendingQuotesCount: number;
    signedDocumentsCount: number;
  };
};

export function useClientExperience(emailVerified: boolean) {
  const [profile, setProfile] = useState({
    fullName: "",
    phone: "",
    address: "",
    state: "",
    preferredChannel: "email"
  });
  const [businesses, setBusinesses] = useState<any[]>([]);
  const [experience, setExperience] = useState<ClientExperienceState>({
    messagesByApp: {},
    quotationsByApp: {},
    outstandingByApp: {},
    signedDocuments: [],
    summary: {
      totalApplications: 0,
      totalOutstandingCount: 0,
      pendingQuotesCount: 0,
      signedDocumentsCount: 0
    }
  });
  const [expError, setExpError] = useState("");

  async function reloadExperience() {
    if (!functions || !emailVerified) return;
    try {
      const [profRes, expRes] = await Promise.all([
        httpsCallable<{}, { profile: any; businesses: any[] }>(
          functions,
          "getClientProfileWorkspace"
        )({}),
        httpsCallable<{}, ClientExperienceState>(functions, "listClientExperienceData")({})
      ]);
      if (profRes.data.profile) setProfile(profRes.data.profile);
      setBusinesses(profRes.data.businesses || []);
      setExperience(expRes.data);
      setExpError("");
    } catch (e) {
      setExpError(e instanceof Error ? e.message : "Could not load client workspace details.");
    }
  }

  useEffect(() => {
    reloadExperience();
  }, [emailVerified]);

  return {
    profile,
    setProfile,
    businesses,
    experience,
    expError,
    reloadExperience
  };
}

export function ClientOverviewStrip({
  summary,
  businessCount
}: {
  summary: ClientExperienceState["summary"];
  businessCount: number;
}) {
  return (
    <div className="admin-kpis">
      <div>
        <small>Applications</small>
        <b>{summary.totalApplications}</b>
      </div>
      <div>
        <small>Outstanding actions</small>
        <b>{summary.totalOutstandingCount}</b>
      </div>
      <div>
        <small>Pending quotations</small>
        <b>{summary.pendingQuotesCount}</b>
      </div>
      <div>
        <small>Signed documents</small>
        <b>{summary.signedDocumentsCount}</b>
      </div>
      <div>
        <small>Business profiles</small>
        <b>{businessCount}</b>
      </div>
    </div>
  );
}

export function ClientProfileManager({
  email,
  emailVerified,
  profile,
  setProfile,
  businesses,
  onRefresh
}: {
  email: string;
  emailVerified: boolean;
  profile: { fullName: string; phone: string; address: string; state: string; preferredChannel: string };
  setProfile: (next: any) => void;
  businesses: any[];
  onRefresh: () => Promise<void>;
}) {
  const [bizForm, setBizForm] = useState({
    id: "",
    businessName: "",
    entityType: "Limited liability company",
    rcNumber: "",
    tin: "",
    industry: "",
    state: "",
    registeredAddress: "",
    primaryContactName: "",
    primaryContactPhone: "",
    isDefault: false
  });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  if (!emailVerified) return null;

  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    if (!functions) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await httpsCallable(functions, "saveClientProfile")(profile);
      setNotice("Personal profile updated.");
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save personal profile.");
    } finally {
      setBusy(false);
    }
  }

  async function saveBusiness(e: FormEvent) {
    e.preventDefault();
    if (!functions) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await httpsCallable(functions, "saveBusinessProfile")(bizForm);
      setNotice(`Business profile "${bizForm.businessName}" saved.`);
      setBizForm({
        id: "",
        businessName: "",
        entityType: "Limited liability company",
        rcNumber: "",
        tin: "",
        industry: "",
        state: "",
        registeredAddress: "",
        primaryContactName: "",
        primaryContactPhone: "",
        isDefault: false
      });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save business profile.");
    } finally {
      setBusy(false);
    }
  }

  async function removeBusiness(businessId: string) {
    if (!functions) return;
    setBusy(true);
    setError("");
    try {
      await httpsCallable(functions, "deleteBusinessProfile")({ businessId });
      setNotice("Business profile removed.");
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove business profile.");
    } finally {
      setBusy(false);
    }
  }

  function applyWithBusiness(biz: any) {
    try {
      sessionStorage.setItem(
        SELECTED_BUSINESS_STORAGE_KEY,
        JSON.stringify({
          businessName: biz.businessName || "",
          applicantType: biz.entityType || "",
          contactName: biz.primaryContactName || profile.fullName || "",
          email,
          phone: biz.primaryContactPhone || profile.phone || "",
          state: biz.state || profile.state || ""
        })
      );
    } catch {
      // Ignore storage failures in private browsing
    }
  }

  return (
    <div className="authority-client-panel">
      <div className="client-section-title">
        <h3>
          <Building2 size={16} /> Account Profile &amp; Multi-Business Entities
        </h3>
        <span>{businesses.length} business profile(s)</span>
      </div>
      {error && <div className="alert error">{error}</div>}
      {notice && <div className="alert success">{notice}</div>}

      <div className="review-fields" style={{ alignItems: "start" }}>
        <form className="upload-form" style={{ marginTop: 0 }} onSubmit={saveProfile}>
          <h4>Edit personal &amp; contact profile</h4>
          <label className="field">
            <span>Full name</span>
            <input
              required
              minLength={2}
              value={profile.fullName}
              onChange={e => setProfile({ ...profile, fullName: e.target.value })}
            />
          </label>
          <label className="field">
            <span>Primary phone / WhatsApp</span>
            <input
              value={profile.phone}
              onChange={e => setProfile({ ...profile, phone: e.target.value })}
              placeholder="+234..."
            />
          </label>
          <label className="field">
            <span>State</span>
            <input
              value={profile.state}
              onChange={e => setProfile({ ...profile, state: e.target.value })}
            />
          </label>
          <label className="field">
            <span>Address</span>
            <input
              value={profile.address}
              onChange={e => setProfile({ ...profile, address: e.target.value })}
            />
          </label>
          <label className="field">
            <span>Preferred contact channel</span>
            <select
              value={profile.preferredChannel}
              onChange={e => setProfile({ ...profile, preferredChannel: e.target.value })}
            >
              <option value="email">Email</option>
              <option value="whatsapp">WhatsApp</option>
              <option value="phone">Phone call</option>
            </select>
          </label>
          <button className="btn btn-primary" disabled={busy}>
            Save personal profile
          </button>
        </form>

        <form className="upload-form" style={{ marginTop: 0 }} onSubmit={saveBusiness}>
          <h4>{bizForm.id ? `Edit ${bizForm.businessName}` : "Add business / entity profile"}</h4>
          <label className="field">
            <span>Business / organisation name</span>
            <input
              required
              minLength={2}
              value={bizForm.businessName}
              onChange={e => setBizForm(v => ({ ...v, businessName: e.target.value }))}
            />
          </label>
          <label className="field">
            <span>Entity type</span>
            <select
              value={bizForm.entityType}
              onChange={e => setBizForm(v => ({ ...v, entityType: e.target.value }))}
            >
              <option>Limited liability company</option>
              <option>Registered business name</option>
              <option>Individual / Sole proprietor</option>
              <option>Incorporated trustees</option>
              <option>Other</option>
            </select>
          </label>
          <div className="review-fields" style={{ margin: 0 }}>
            <label className="field">
              <span>CAC RC / BN / IT #</span>
              <input
                value={bizForm.rcNumber}
                onChange={e => setBizForm(v => ({ ...v, rcNumber: e.target.value }))}
              />
            </label>
            <label className="field">
              <span>Tax ID (TIN)</span>
              <input
                value={bizForm.tin}
                onChange={e => setBizForm(v => ({ ...v, tin: e.target.value }))}
              />
            </label>
            <label className="field">
              <span>Industry</span>
              <input
                value={bizForm.industry}
                onChange={e => setBizForm(v => ({ ...v, industry: e.target.value }))}
              />
            </label>
            <label className="field">
              <span>State of operation</span>
              <input
                value={bizForm.state}
                onChange={e => setBizForm(v => ({ ...v, state: e.target.value }))}
              />
            </label>
          </div>
          <label className="field">
            <span>Registered address</span>
            <input
              value={bizForm.registeredAddress}
              onChange={e => setBizForm(v => ({ ...v, registeredAddress: e.target.value }))}
            />
          </label>
          <label className="inline-check">
            <input
              type="checkbox"
              checked={bizForm.isDefault}
              onChange={e => setBizForm(v => ({ ...v, isDefault: e.target.checked }))}
            />
            Set as default business for new applications
          </label>
          <div className="admin-actions">
            <button className="btn btn-primary" disabled={busy}>
              {bizForm.id ? "Update business" : "Save business profile"}
            </button>
            {bizForm.id && (
              <button
                type="button"
                className="btn btn-outline"
                onClick={() =>
                  setBizForm({
                    id: "",
                    businessName: "",
                    entityType: "Limited liability company",
                    rcNumber: "",
                    tin: "",
                    industry: "",
                    state: "",
                    registeredAddress: "",
                    primaryContactName: "",
                    primaryContactPhone: "",
                    isDefault: false
                  })
                }
              >
                Cancel edit
              </button>
            )}
          </div>
        </form>
      </div>

      {businesses.length > 0 && (
        <div className="crm-client-grid" style={{ marginTop: 14 }}>
          {businesses.map(b => (
            <article className="crm-client-tile" key={b.id}>
              <b>
                {b.businessName} {b.isDefault ? "· Default" : ""}
              </b>
              <small>
                {b.entityType} {b.rcNumber ? `· ${b.rcNumber}` : ""} {b.tin ? `· TIN ${b.tin}` : ""}
              </small>
              <span>
                {b.state || "Nigeria"} {b.industry ? `· ${b.industry}` : ""}
              </span>
              <div className="admin-actions" style={{ marginTop: 6 }}>
                <Link
                  to="/#services"
                  className="table-action"
                  onClick={() => applyWithBusiness(b)}
                >
                  Use for new request
                </Link>
                <button
                  type="button"
                  className="table-action"
                  onClick={() =>
                    setBizForm({
                      id: b.id,
                      businessName: b.businessName || "",
                      entityType: b.entityType || "Limited liability company",
                      rcNumber: b.rcNumber || "",
                      tin: b.tin || "",
                      industry: b.industry || "",
                      state: b.state || "",
                      registeredAddress: b.registeredAddress || "",
                      primaryContactName: b.primaryContactName || "",
                      primaryContactPhone: b.primaryContactPhone || "",
                      isDefault: b.isDefault === true
                    })
                  }
                >
                  Edit
                </button>
                <button
                  type="button"
                  className="table-action"
                  disabled={busy}
                  onClick={() => removeBusiness(b.id)}
                >
                  Remove
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

export function ClientApplicationExperiencePanel({
  applicationId,
  experience,
  onRefresh
}: {
  applicationId: string;
  experience: ClientExperienceState;
  onRefresh: () => Promise<void>;
}) {
  const [messageText, setMessageText] = useState("");
  const [quoteNotes, setQuoteNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const outstanding = experience.outstandingByApp[applicationId] || [];
  const quotes = experience.quotationsByApp[applicationId] || [];
  const messages = experience.messagesByApp[applicationId] || [];

  async function sendMessage(e: FormEvent) {
    e.preventDefault();
    if (!functions) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await httpsCallable(functions, "sendApplicationMessage")({
        applicationId,
        body: messageText
      });
      setMessageText("");
      setNotice("Message sent to the ONE UME desk.");
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send message.");
    } finally {
      setBusy(false);
    }
  }

  async function decideQuote(quotationId: string, decision: "accepted" | "declined") {
    if (!functions) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await httpsCallable(functions, "respondToQuotation")({
        quotationId,
        decision,
        decisionNote: quoteNotes[quotationId] || ""
      });
      setNotice(`Quotation ${decision}.`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not record quotation response.");
    } finally {
      setBusy(false);
    }
  }

  async function downloadSigned(instrumentId: string) {
    if (!functions) return;
    setBusy(true);
    setError("");
    try {
      const res = await httpsCallable<
        { instrumentId: string },
        { fileName: string; pdfBase64: string }
      >(functions, "downloadSignedInstrumentPdf")({ instrumentId });
      triggerPdfDownload(res.data.fileName, res.data.pdfBase64);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not download signed PDF.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {error && <div className="alert error">{error}</div>}
      {notice && <div className="alert success">{notice}</div>}

      <div className="authority-client-panel">
        <div className="client-section-title">
          <h3>
            <CheckCircle2 size={16} /> Outstanding requirements
          </h3>
          <span>{outstanding.length} item(s)</span>
        </div>
        {outstanding.length === 0 ? (
          <p className="empty">No outstanding client actions for this application right now.</p>
        ) : (
          <div className="document-review-list">
            {outstanding.map(item => (
              <div className="document-review-card" key={item.code}>
                <div className="document-review-top">
                  <div>
                    <b>{item.title}</b>
                    <small>{item.detail}</small>
                  </div>
                  <span className={`status-pill ${item.priority === "high" ? "verification-needs_verification" : ""}`}>
                    {item.category.replaceAll("_", " ")}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="authority-client-panel">
        <div className="client-section-title">
          <h3>
            <ReceiptText size={16} /> Quotations &amp; fee approvals
          </h3>
          <span>{quotes.length} quotation(s)</span>
        </div>
        {quotes.length === 0 ? (
          <p className="empty">No fee quotation has been issued for this application yet.</p>
        ) : (
          <div className="document-review-list">
            {quotes.map(q => (
              <article className="document-review-card" key={q.id}>
                <div className="document-review-top">
                  <div>
                    <b>
                      {q.quotationNumber} · NGN{" "}
                      {(Number(q.totalKobo || 0) / 100).toLocaleString("en-NG", {
                        minimumFractionDigits: 2
                      })}
                    </b>
                    <small>
                      {q.validUntil ? `Valid until ${q.validUntil}` : "Standard validity"}
                    </small>
                    {q.scopeNote && <small>{q.scopeNote}</small>}
                  </div>
                  <span className="status-pill">{q.status}</span>
                </div>
                <ul>
                  {(q.items || []).map((item: any, idx: number) => (
                    <li key={idx}>
                      {item.description} — {String(item.category).replaceAll("_", " ")} — ₦
                      {Number(item.amountNaira || 0).toLocaleString("en-NG", {
                        minimumFractionDigits: 2
                      })}
                    </li>
                  ))}
                </ul>
                {q.clientDecisionNote && (
                  <small className="document-client-note">Decision note: {q.clientDecisionNote}</small>
                )}
                {q.status === "sent" && (
                  <div className="document-review-actions" style={{ marginTop: 10 }}>
                    <input
                      placeholder="Optional note or questions..."
                      value={quoteNotes[q.id] || ""}
                      onChange={e =>
                        setQuoteNotes(v => ({ ...v, [q.id]: e.target.value }))
                      }
                    />
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={busy}
                      onClick={() => decideQuote(q.id, "accepted")}
                    >
                      Accept quotation
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline"
                      disabled={busy}
                      onClick={() => decideQuote(q.id, "declined")}
                    >
                      Decline
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </div>

      <div className="authority-client-panel">
        <div className="client-section-title">
          <h3>
            <MessageSquare size={16} /> Messages with ONE UME Desk
          </h3>
          <span>{messages.length} message(s)</span>
        </div>
        {messages.length === 0 ? (
          <p className="empty">No messages yet. Ask a question or share an update with your case officer.</p>
        ) : (
          <div className="message-thread">
            {messages.map(m => (
              <div
                key={m.id}
                className={`message-bubble ${m.senderType === "client" ? "from-client" : "from-staff"}`}
              >
                <div className="message-meta">
                  <b>{m.senderName}</b>
                  <small>{m.createdAt ? new Date(m.createdAt).toLocaleString() : "Just now"}</small>
                </div>
                <p>{m.body}</p>
              </div>
            ))}
          </div>
        )}
        <form className="upload-form" onSubmit={sendMessage}>
          <label className="field">
            <span>Send message to desk</span>
            <textarea
              rows={2}
              required
              minLength={2}
              value={messageText}
              onChange={e => setMessageText(e.target.value)}
              placeholder="Write a message about this application..."
            />
          </label>
          <button className="btn btn-primary" disabled={busy || messageText.trim().length < 2}>
            Send message
          </button>
        </form>
      </div>

      {experience.signedDocuments.length > 0 && (
        <div className="authority-client-panel">
          <div className="client-section-title">
            <h3>
              <FileCheck2 size={16} /> Signed documents vault
            </h3>
            <span>{experience.signedDocuments.length} signed document(s)</span>
          </div>
          <div className="document-review-list">
            {experience.signedDocuments.map(docItem => (
              <div className="document-review-card" key={docItem.id}>
                <div className="document-review-top">
                  <div>
                    <b>
                      {docItem.instrumentReference} · {docItem.title}
                    </b>
                    <small>
                      App {docItem.applicationReference} · Signed{" "}
                      {docItem.signedAt ? new Date(docItem.signedAt).toLocaleString() : "—"}
                    </small>
                    {docItem.pdfSha256 && <small>PDF SHA-256: {docItem.pdfSha256}</small>}
                  </div>
                  <button
                    type="button"
                    className="btn btn-outline"
                    disabled={busy}
                    onClick={() => downloadSigned(docItem.id)}
                  >
                    Download PDF
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
