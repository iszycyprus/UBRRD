import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent, type ReactElement } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowRight, ArrowUpRight, Check, FileCheck2, ShieldCheck } from "lucide-react";
import { httpsCallable } from "firebase/functions";
import { functions } from "../firebase";
import { services as defaultServices, type Field, type Service } from "../data/services";
import {
  authorityLevelLabel,
  groupFieldsBySection,
  isFieldVisible,
  loadPublicCatalog
} from "../lib/catalog";
import { NiceClassAssistant } from "./NiceClassAssistant";
import { SELECTED_BUSINESS_STORAGE_KEY } from "./ClientWorkspaceEnhancements";

type DynamicApplicationFormProps = {
  disclaimerText: string;
  Header: () => ReactElement;
  Footer: () => ReactElement;
};

function FieldInput({
  field,
  value,
  onChange
}: {
  field: Field;
  value: string;
  onChange: (v: string) => void;
}) {
  const common = {
    value,
    onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
      onChange(e.target.value),
    required: field.required
  };

  if (field.type === "checkbox") {
    return (
      <label className="field full">
        <span>
          {field.label}
          {field.required && " *"}
        </span>
        <span className="check-row">
          <input
            type="checkbox"
            checked={value === "true"}
            required={field.required}
            onChange={e => onChange(e.target.checked ? "true" : "")}
          />
          <span>{field.hint || "Confirm"}</span>
        </span>
      </label>
    );
  }

  return (
    <label className={`field ${field.type === "textarea" ? "full" : ""}`}>
      <span>
        {field.label}
        {field.required && " *"}
      </span>
      {field.type === "select" ? (
        <select {...common}>
          <option value="">Select an option</option>
          {field.options?.map(o => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      ) : field.type === "textarea" ? (
        <textarea {...common} rows={3} placeholder={field.hint || "Enter details..."} />
      ) : (
        <input
          {...common}
          type={field.type || "text"}
          maxLength={field.maxLength}
          placeholder={field.hint || "Enter here..."}
        />
      )}
      {field.hint && field.type !== "textarea" && (
        <small className="field-hint">{field.hint}</small>
      )}
    </label>
  );
}

export function DynamicApplicationForm({
  disclaimerText,
  Header,
  Footer
}: DynamicApplicationFormProps) {
  const { id = "" } = useParams();
  const [catalog, setCatalog] = useState<Service[]>(defaultServices);
  const [values, setValues] = useState<Record<string, string>>(() => {
    try {
      const saved = sessionStorage.getItem(SELECTED_BUSINESS_STORAGE_KEY);
      if (saved) return JSON.parse(saved) as Record<string, string>;
    } catch {
      // Ignore storage access errors
    }
    return {};
  });
  const [agree, setAgree] = useState(false);
  const [poa, setPoa] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [tracking, setTracking] = useState<{ reference: string; token: string } | null>(null);

  useEffect(() => {
    let mounted = true;
    loadPublicCatalog().then(list => {
      if (mounted) setCatalog(list);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const service = useMemo(() => catalog.find(s => s.id === id), [catalog, id]);

  const visibleSections = useMemo(() => {
    if (!service) return [];
    const visibleFields = service.fields.filter(f => isFieldVisible(f, values));
    return groupFieldsBySection(visibleFields);
  }, [service, values]);

  if (!service) {
    return (
      <>
        <Header />
        <div className="container not-found">
          <h2>Service not found</h2>
          <p>This service may be inactive or unavailable in the current catalogue.</p>
          <Link to="/">Return to services</Link>
        </div>
        <Footer />
      </>
    );
  }

  const set = (name: string, value: string) => setValues(v => ({ ...v, [name]: value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setSuccess("");
    if (!service) return;
    if (!agree) {
      setError("Please acknowledge the independent service provider disclaimer to continue.");
      return;
    }
    setBusy(true);
    try {
      if (!functions) {
        throw new Error("The application service is not configured yet. Please contact the desk or try again later.");
      }
      const visibleAnswers: Record<string, string> = {};
      for (const field of service.fields) {
        if (isFieldVisible(field, values) && typeof values[field.name] === "string") {
          visibleAnswers[field.name] = values[field.name];
        }
      }
      const submitRequest = httpsCallable<
        {
          serviceId: string;
          answers: Record<string, string>;
          disclaimerAccepted: boolean;
          representationRequested: boolean;
        },
        { applicationId: string; reference: string; status: string; trackingToken: string }
      >(functions, "submitApplication");

      const result = await submitRequest({
        serviceId: service.id,
        answers: visibleAnswers,
        disclaimerAccepted: true,
        representationRequested: poa
      });
      setSuccess(
        `Your request has been received. Your reference is ${result.data.reference}. Save the private tracking key below; it will only be shown once.`
      );
      setTracking({ reference: result.data.reference, token: result.data.trackingToken });
      setValues({});
      setAgree(false);
      setPoa(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "We could not submit your request. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const verificationLabel =
    service.verificationStatus === "verified" && service.lastVerified
      ? `Verified ${service.lastVerified}`
      : service.verificationStatus === "draft"
      ? "Draft guidance"
      : "Pending live regulator verification";

  return (
    <>
      <Header />
      <main className="form-page">
        <div className="container form-container">
          <Link to="/" className="back-link">
            ← Back to all services
          </Link>
          <div className="form-intro">
            <div className="eyebrow dark-eyebrow">{service.category.toUpperCase()}</div>
            <h1>{service.title}</h1>
            <p>{service.details}</p>
            <div className="catalog-source-row">
              <span className={`status-pill verification-${service.verificationStatus}`}>
                {verificationLabel}
              </span>
              {(service.officialSources?.length ? service.officialSources : [{ label: "Official authority website", url: service.officialUrl }]).map(src => (
                <a
                  key={`${src.label}-${src.url}`}
                  href={src.url}
                  target="_blank"
                  rel="noreferrer"
                  className="official-link"
                >
                  {src.label} <ArrowUpRight size={15} />
                </a>
              ))}
            </div>
          </div>

          <div className="form-layout">
            <aside className="requirements-panel">
              <h3>Prepare these details</h3>
              <p>Initial intake checklist. Exact statutory requirements are confirmed against current official guidance before filing.</p>
              <ul>
                {service.requirements.map(r => (
                  <li key={r}>
                    <Check size={16} />
                    <span>{r}</span>
                  </li>
                ))}
              </ul>

              {service.requiredDocuments?.length > 0 && (
                <div className="service-meta">
                  <b>Document checklist</b>
                  <ul className="doc-checklist">
                    {service.requiredDocuments.map(docItem => (
                      <li key={docItem.code}>
                        <FileCheck2 size={14} />
                        <span>
                          <strong>{docItem.label}</strong>{" "}
                          <small>({docItem.required ? "Required" : "If applicable"})</small>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="authority-note">
                <ShieldCheck size={18} />
                <span>
                  <b>Regulatory authority</b>
                  <small>{service.authority}</small>
                </span>
              </div>

              <div className="service-meta">
                <b>Service &amp; governance details</b>
                <p>
                  <strong>Eligibility:</strong>{" "}
                  {service.eligibility || "To be assessed against current official criteria."}
                </p>
                <p>
                  <strong>
                    {service.acronym === "SCUML" ||
                    /^(none|free|₦0|0)$/i.test((service.feeStructure?.governmentFeeNote || "").trim()) ||
                    /no (statutory|government|agency) fee/i.test(service.feeStructure?.governmentFeeNote || service.feesNote || "")
                      ? "Service Fee"
                      : "Registration + Service Fee"}:
                  </strong>{" "}
                  {service.feeStructure?.governmentFeeNote || service.feesNote}
                </p>
                <p>
                  <strong>ONE UME service fee:</strong>{" "}
                  {service.feeStructure?.professionalFeeNote ||
                    "Quoted transparently after initial assessment."}
                </p>
                {service.feeStructure?.estimatedProfessionalFeeRange && (
                  <p>
                    <strong>Indicative service fee range:</strong>{" "}
                    {service.feeStructure.estimatedProfessionalFeeRange}
                  </p>
                )}
                {service.feeStructure?.thirdPartyFeeNote && (
                  <p>
                    <strong>Third-party costs:</strong> {service.feeStructure.thirdPartyFeeNote}
                  </p>
                )}
                <p>
                  <strong>Authority level:</strong>{" "}
                  {authorityLevelLabel(service.authorityLevelRequired)}
                </p>
                <p>
                  <strong>Agent / POA rules:</strong>{" "}
                  {service.agentRequirements ||
                    "Prescribed appointment or Power of Attorney requirements are verified before regulated filing."}
                </p>
                <p>
                  <strong>Last verified:</strong>{" "}
                  {service.lastVerified || "Pending live regulator check"}
                </p>
              </div>

              {service.workflowStages?.length > 0 && (
                <div className="service-meta">
                  <b>Typical stages</b>
                  <ol className="stage-list">
                    {service.workflowStages.map(stage => (
                      <li key={stage}>{stage}</li>
                    ))}
                  </ol>
                </div>
              )}

              {service.disclaimer && <div className="small-warning">{service.disclaimer}</div>}
            </aside>

            <form className="application-form" onSubmit={submit}>
              <div className="form-title">
                <span>DYNAMIC APPLICATION INTAKE · {service.acronym}</span>
                <small>Fields marked * are required</small>
              </div>
              <h2>Tell us about your business &amp; request</h2>

              {visibleSections.map(group => (
                <div className="form-section-group" key={group.section}>
                  <h3 className="form-section-title">{group.section}</h3>
                  <div className="fields-grid">
                    {group.fields.map(f => (
                      <FieldInput
                        key={f.name}
                        field={f}
                        value={values[f.name] || ""}
                        onChange={v => set(f.name, v)}
                      />
                    ))}
                  </div>
                </div>
              ))}

              {(service.id === "trademark" || service.id === "trademark-renewal") && (
                <div className="form-section-group">
                  <h3 className="form-section-title">Nice Classification Assistant (Classes 1–45)</h3>
                  <NiceClassAssistant
                    compact
                    selectedClasses={(values[service.id === "trademark" ? "niceClassHint" : "classes"] || "")
                      .split(",")
                      .map(x => Number(x.trim()))
                      .filter(n => Number.isInteger(n) && n >= 1 && n <= 45)}
                    onToggleClass={num => {
                      const targetKey = service.id === "trademark" ? "niceClassHint" : "classes";
                      const existing = (values[targetKey] || "")
                        .split(",")
                        .map(x => Number(x.trim()))
                        .filter(n => Number.isInteger(n) && n >= 1 && n <= 45);
                      const next = existing.includes(num)
                        ? existing.filter(x => x !== num)
                        : [...existing, num].sort((a, b) => a - b);
                      set(targetKey, next.join(", "));
                    }}
                  />
                </div>
              )}

              <div className="consent-box">
                <div className="consent-heading">
                  <ShieldCheck size={19} />
                  <b>Independent service provider notice</b>
                </div>
                <p>{disclaimerText}</p>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={agree}
                    onChange={e => setAgree(e.target.checked)}
                  />
                  <span>
                    I have read and understood this notice. I acknowledge that ONE UNIVERSAL MARKETS
                    is an independent service provider, not a government agency or regulator. *
                  </span>
                </label>
              </div>

              <div className="poa-box">
                <div className="poa-title">
                  <span>
                    <b>Representation assistance</b>
                    <small>
                      Optional · {authorityLevelLabel(service.authorityLevelRequired)}
                    </small>
                  </span>
                  <span className="optional-pill">OPTIONAL</span>
                </div>
                <label className="check-row poa-check">
                  <input
                    type="checkbox"
                    checked={poa}
                    onChange={e => setPoa(e.target.checked)}
                  />
                  <span>
                    I would like ONE UNIVERSAL MARKETS to assist with submissions or representation
                    where legally permitted.
                  </span>
                </label>
                {poa && (
                  <div className="poa-note">
                    We will contact you if a separate signed Power of Attorney or Letter of
                    Authorisation is required. This selection alone does not create a Power of
                    Attorney, and some authorities require clients to submit directly.
                  </div>
                )}
              </div>

              {error && <div className="alert error">{error}</div>}
              {success && (
                <div className="alert success">
                  {success}
                  {tracking && (
                    <div className="tracking-key">
                      <b>Application reference</b>
                      <code>{tracking.reference}</code>
                      <b>Private tracking key</b>
                      <code>{tracking.token}</code>
                      <Link to="/track">
                        Open application tracking <ArrowRight size={14} />
                      </Link>
                    </div>
                  )}
                </div>
              )}

              <button className="btn btn-primary submit-btn" disabled={busy}>
                {busy ? "Submitting..." : "Submit registration request"} <ArrowRight size={17} />
              </button>
              <small className="privacy-note">
                Your information will be used to assess and process this service request. Do not
                upload or send original identity documents until requested through an approved secure
                channel.
              </small>
            </form>
          </div>
        </div>
      </main>
      <Footer />
    </>
  );
}
