import { collection, getDocs, query, where } from "firebase/firestore";
import { db } from "../firebase";
import { services as defaultServices, type Field, type Service } from "../data/services";

export function isFieldVisible(field: Field, values: Record<string, string>): boolean {
  if (!field.showWhen) return true;
  const current = values[field.showWhen.field] || "";
  if (Array.isArray(field.showWhen.oneOf) && field.showWhen.oneOf.length > 0) {
    return field.showWhen.oneOf.includes(current);
  }
  if (typeof field.showWhen.value === "string") {
    return current === field.showWhen.value;
  }
  return true;
}

export function groupFieldsBySection(fields: Field[]): { section: string; fields: Field[] }[] {
  const sections: { section: string; fields: Field[] }[] = [];
  const index = new Map<string, number>();
  for (const field of fields) {
    const title = field.section?.trim() || "Application Details";
    const existing = index.get(title);
    if (existing === undefined) {
      index.set(title, sections.length);
      sections.push({ section: title, fields: [field] });
    } else {
      sections[existing].fields.push(field);
    }
  }
  return sections;
}

export function authorityLevelLabel(level: 1 | 2 | 3): string {
  if (level === 1) return "Level 1 — Administrative assistance only";
  if (level === 2) return "Level 2 — Prescribed regulatory agent appointment";
  return "Level 3 — Transaction-specific Special Power of Attorney";
}

export function normalizeServiceRecord(raw: Partial<Service> & { id: string }, fallback?: Service): Service {
  const base = fallback || {
    id: raw.id,
    acronym: raw.acronym || raw.id.slice(0, 6).toUpperCase(),
    title: raw.title || raw.id,
    category: raw.category || "Other services",
    summary: raw.summary || "",
    details: raw.details || "",
    authority: raw.authority || "To be confirmed",
    officialUrl: raw.officialUrl || "https://www.nipc.gov.ng/",
    officialSources: [],
    lastVerified: "",
    verificationStatus: "needs_verification" as const,
    active: true,
    sortOrder: 99,
    eligibility: "",
    feesNote: "",
    feeStructure: {
      currency: "NGN" as const,
      governmentFeeNote: "Statutory charges apply per current official schedule.",
      professionalFeeNote: "ONE UME service fee is quoted separately after review.",
      billingModel: "quoted_after_assessment" as const
    },
    authorityLevelRequired: 1 as const,
    agentRequirements: "",
    workflowStages: [],
    requirements: [],
    requiredDocuments: [],
    fields: []
  };

  const mergedFeeStructure = {
    ...base.feeStructure,
    ...(raw.feeStructure || {}),
    currency: "NGN" as const
  };

  return {
    ...base,
    ...raw,
    officialSources: Array.isArray(raw.officialSources) && raw.officialSources.length
      ? raw.officialSources
      : base.officialSources,
    workflowStages: Array.isArray(raw.workflowStages) && raw.workflowStages.length
      ? raw.workflowStages
      : base.workflowStages,
    requirements: Array.isArray(raw.requirements) && raw.requirements.length
      ? raw.requirements
      : base.requirements,
    requiredDocuments: Array.isArray(raw.requiredDocuments) && raw.requiredDocuments.length
      ? raw.requiredDocuments
      : base.requiredDocuments,
    fields: Array.isArray(raw.fields) && raw.fields.length
      ? raw.fields
      : base.fields,
    feeStructure: mergedFeeStructure,
    active: typeof raw.active === "boolean" ? raw.active : base.active,
    sortOrder: typeof raw.sortOrder === "number" ? raw.sortOrder : base.sortOrder,
    authorityLevelRequired: raw.authorityLevelRequired === 1 || raw.authorityLevelRequired === 2 || raw.authorityLevelRequired === 3
      ? raw.authorityLevelRequired
      : base.authorityLevelRequired
  };
}

export function mergeCatalogServices(
  defaults: Service[],
  overrides: Array<Partial<Service> & { id: string }>,
  onlyActive = true
): Service[] {
  const byId = new Map<string, Service>();
  for (const svc of defaults) {
    byId.set(svc.id, svc);
  }
  for (const item of overrides) {
    if (!item?.id) continue;
    const normalized = normalizeServiceRecord(item, byId.get(item.id));
    byId.set(item.id, normalized);
  }
  const all = Array.from(byId.values()).sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title));
  return onlyActive ? all.filter(s => s.active !== false) : all;
}

export async function loadPublicCatalog(): Promise<Service[]> {
  if (!db) return defaultServices.filter(s => s.active !== false);
  try {
    const snap = await getDocs(query(collection(db, "serviceCatalog"), where("active", "==", true)));
    const remote = snap.docs.map(d => ({ id: d.id, ...(d.data() as Partial<Service>) }));
    return mergeCatalogServices(defaultServices, remote, true);
  } catch {
    return defaultServices.filter(s => s.active !== false);
  }
}
