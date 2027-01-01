import { HttpsError } from "firebase-functions/v2/https";

export const ipMatterTypes = [
  "trademark_registration",
  "trademark_renewal",
  "patent",
  "industrial_design"
] as const;
export type IpMatterType = (typeof ipMatterTypes)[number];

export const ipMatterStages = [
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
] as const;
export type IpMatterStage = (typeof ipMatterStages)[number];

export const ipSearchStatuses = [
  "requested",
  "in_progress",
  "cleared",
  "conflict_noted",
  "report_issued"
] as const;
export type IpSearchStatus = (typeof ipSearchStatuses)[number];

export const ipAgentCredentialTypes = [
  "accredited_trademark_agent",
  "patent_attorney",
  "ip_lawyer"
] as const;
export type IpAgentCredentialType = (typeof ipAgentCredentialTypes)[number];

export const ipSpecialties = ["trademark", "patent", "industrial_design"] as const;
export type IpSpecialty = (typeof ipSpecialties)[number];

function cleanStr(val: unknown, max: number): string {
  return typeof val === "string" ? val.trim().slice(0, max) : "";
}

function cleanOptionalDate(val: unknown, label: string): string {
  const str = cleanStr(val, 20);
  if (!str) return "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    throw new HttpsError("invalid-argument", `${label} must use YYYY-MM-DD format.`);
  }
  return str;
}

export function normalizeNiceClasses(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const unique = new Set<number>();
  for (const item of raw) {
    const n = Number(item);
    if (!Number.isInteger(n) || n < 1 || n > 45) {
      throw new HttpsError("invalid-argument", "Nice Classification classes must be integers between 1 and 45.");
    }
    unique.add(n);
    if (unique.size > 15) {
      throw new HttpsError("invalid-argument", "Select at most 15 Nice classes per request.");
    }
  }
  return Array.from(unique).sort((a, b) => a - b);
}

export function matterSpecialtyForType(matterType: IpMatterType): IpSpecialty {
  if (matterType === "patent") return "patent";
  if (matterType === "industrial_design") return "industrial_design";
  return "trademark";
}

export function isIpRenewalDueSoon(
  renewalDueDate: string | null | undefined,
  referenceDateISO = new Date().toISOString().slice(0, 10),
  windowDays = 90
): "overdue" | "due_soon" | "ok" | "none" {
  if (!renewalDueDate || !/^\d{4}-\d{2}-\d{2}$/.test(renewalDueDate)) return "none";
  const dueMs = new Date(`${renewalDueDate}T00:00:00.000Z`).getTime();
  const refMs = new Date(`${referenceDateISO}T00:00:00.000Z`).getTime();
  const diffDays = Math.floor((dueMs - refMs) / 86400000);
  if (diffDays < 0) return "overdue";
  if (diffDays <= windowDays) return "due_soon";
  return "ok";
}

export function sanitizeIpAgentInput(raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new HttpsError("invalid-argument", "Agent details must be an object.");
  }
  const d = raw as Record<string, unknown>;
  const id = cleanStr(d.id, 80);
  if (id && !/^[A-Za-z0-9_-]{2,80}$/.test(id)) {
    throw new HttpsError("invalid-argument", "Agent identifier is invalid.");
  }
  const fullName = cleanStr(d.fullName, 140);
  const firmName = cleanStr(d.firmName, 160);
  const credentialType = cleanStr(d.credentialType, 40) as IpAgentCredentialType;
  const registrationNumber = cleanStr(d.registrationNumber, 80);
  const email = cleanStr(d.email, 160).toLowerCase();
  const phone = cleanStr(d.phone, 40);
  const notes = cleanStr(d.notes, 1000);

  if (fullName.length < 3 || !ipAgentCredentialTypes.includes(credentialType) || registrationNumber.length < 3) {
    throw new HttpsError(
      "invalid-argument",
      "Provide agent full name, credential type and IPO Nigeria / NBA registration number."
    );
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpsError("invalid-argument", "Provide a valid agent contact email.");
  }
  const specialtiesRaw = Array.isArray(d.specialties) ? d.specialties : [];
  const specialties = Array.from(
    new Set(
      specialtiesRaw
        .map(x => cleanStr(x, 30))
        .filter((x): x is IpSpecialty => ipSpecialties.includes(x as IpSpecialty))
    )
  );
  if (!specialties.length) {
    throw new HttpsError("invalid-argument", "Select at least one IP specialty (trademark, patent or industrial design).");
  }

  return {
    ...(id ? { id } : {}),
    fullName,
    firmName,
    credentialType,
    registrationNumber,
    email,
    phone,
    specialties,
    verified: d.verified === true,
    active: d.active !== false,
    notes
  };
}

export function sanitizeIpSearchInput(raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new HttpsError("invalid-argument", "Search request must be an object.");
  }
  const d = raw as Record<string, unknown>;
  const markName = cleanStr(d.markName, 180);
  const markType = cleanStr(d.markType, 40) || "Word mark";
  const goodsServices = cleanStr(d.goodsServices, 2000);
  const niceClasses = normalizeNiceClasses(d.niceClasses);
  const applicationId = cleanStr(d.applicationId, 60);

  if (markName.length < 2) {
    throw new HttpsError("invalid-argument", "Enter the proposed trademark name to search.");
  }
  if (!["Word mark", "Logo / device", "Word and logo"].includes(markType)) {
    throw new HttpsError("invalid-argument", "Select a valid mark type.");
  }
  if (!niceClasses.length) {
    throw new HttpsError("invalid-argument", "Select at least one Nice class (1–45) for the search.");
  }
  if (goodsServices.length < 3) {
    throw new HttpsError("invalid-argument", "Describe the goods or services covered by the mark.");
  }
  if (applicationId && !/^[A-Za-z0-9]{10,40}$/.test(applicationId)) {
    throw new HttpsError("invalid-argument", "Application reference ID is invalid.");
  }

  return {
    markName,
    markType,
    niceClasses,
    goodsServices,
    applicationId: applicationId || null
  };
}

export function sanitizeIpMatterInput(raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new HttpsError("invalid-argument", "IP matter payload must be an object.");
  }
  const d = raw as Record<string, unknown>;
  const matterType = cleanStr(d.matterType, 40) as IpMatterType;
  const stage = (cleanStr(d.stage, 40) || "intake") as IpMatterStage;
  const title = cleanStr(d.title, 200);
  const clientEmail = cleanStr(d.clientEmail, 160).toLowerCase();
  const clientName = cleanStr(d.clientName, 160);
  const applicationId = cleanStr(d.applicationId, 60);
  const agentId = cleanStr(d.agentId, 80);
  const niceClasses =
    matterType === "trademark_registration" || matterType === "trademark_renewal"
      ? normalizeNiceClasses(d.niceClasses)
      : [];

  if (!ipMatterTypes.includes(matterType)) {
    throw new HttpsError("invalid-argument", "Select a valid IPO Nigeria matter type.");
  }
  if (!ipMatterStages.includes(stage)) {
    throw new HttpsError("invalid-argument", "Select a valid IP matter stage.");
  }
  if (title.length < 2) {
    throw new HttpsError("invalid-argument", "Provide a mark, invention or design title.");
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail)) {
    throw new HttpsError("invalid-argument", "Provide a valid client email address.");
  }
  if ((matterType === "trademark_registration" || matterType === "trademark_renewal") && !niceClasses.length) {
    throw new HttpsError("invalid-argument", "Trademark matters require at least one Nice class (1–45).");
  }
  if (applicationId && !/^[A-Za-z0-9]{10,40}$/.test(applicationId)) {
    throw new HttpsError("invalid-argument", "Application ID is invalid.");
  }
  if (agentId && !/^[A-Za-z0-9_-]{2,80}$/.test(agentId)) {
    throw new HttpsError("invalid-argument", "Assigned agent ID is invalid.");
  }

  return {
    matterType,
    stage,
    title,
    clientEmail,
    clientName: clientName || clientEmail,
    applicationId: applicationId || null,
    agentId: agentId || null,
    niceClasses,
    markType: cleanStr(d.markType, 40) || "",
    goodsServices: cleanStr(d.goodsServices, 2000),
    filingNumber: cleanStr(d.filingNumber, 100),
    certificateNumber: cleanStr(d.certificateNumber, 100),
    filingDate: cleanOptionalDate(d.filingDate, "Filing date"),
    registrationDate: cleanOptionalDate(d.registrationDate, "Registration date"),
    renewalDueDate: cleanOptionalDate(d.renewalDueDate, "Renewal due date"),
    priorityClaimDate: cleanOptionalDate(d.priorityClaimDate, "Priority claim date"),
    disclosureStatus: cleanStr(d.disclosureStatus, 40),
    notes: cleanStr(d.notes, 2000)
  };
}
