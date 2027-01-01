import { HttpsError } from "firebase-functions/v2/https";

export const agentCategories = [
  "cac_accredited_agent",
  "ipo_trademark_patent_agent",
  "legal_practitioner",
  "nafdac_regulatory_consultant",
  "tax_practitioner",
  "general_compliance_representative"
] as const;
export type AgentCategory = (typeof agentCategories)[number];

export const agentVerificationStatuses = ["pending", "verified", "suspended", "expired"] as const;
export type AgentVerificationStatus = (typeof agentVerificationStatuses)[number];

export const workflowTriggerEvents = [
  "application_submitted",
  "document_approved",
  "authority_verified",
  "quotation_accepted",
  "invoice_paid"
] as const;
export type WorkflowTriggerEvent = (typeof workflowTriggerEvents)[number];

function cleanStr(val: unknown, max: number): string {
  return typeof val === "string" ? val.trim().slice(0, max) : "";
}

export function sanitizeAgentRegistryInput(raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new HttpsError("invalid-argument", "Agent registry payload must be an object.");
  }
  const d = raw as Record<string, unknown>;
  const id = cleanStr(d.id, 80);
  if (id && !/^[A-Za-z0-9_-]{3,80}$/.test(id)) {
    throw new HttpsError("invalid-argument", "Agent ID is invalid.");
  }
  const fullName = cleanStr(d.fullName, 140);
  const firmName = cleanStr(d.firmName, 160);
  const agentCategory = cleanStr(d.agentCategory, 60) as AgentCategory;
  const accreditationBody = cleanStr(d.accreditationBody, 100);
  const registrationNumber = cleanStr(d.registrationNumber, 80);
  const accreditationExpiry = cleanStr(d.accreditationExpiry, 20);
  const email = cleanStr(d.email, 160).toLowerCase();
  const phone = cleanStr(d.phone, 40);
  const state = cleanStr(d.state, 60);
  const verificationStatus = (cleanStr(d.verificationStatus, 30) || "pending") as AgentVerificationStatus;
  const notes = cleanStr(d.notes, 1000);

  if (fullName.length < 3) throw new HttpsError("invalid-argument", "Provide the agent's full name.");
  if (!agentCategories.includes(agentCategory)) {
    throw new HttpsError("invalid-argument", "Select a valid agent category.");
  }
  if (accreditationBody.length < 2 || registrationNumber.length < 3) {
    throw new HttpsError("invalid-argument", "Provide accreditation body and registration number.");
  }
  if (accreditationExpiry && !/^\d{4}-\d{2}-\d{2}$/.test(accreditationExpiry)) {
    throw new HttpsError("invalid-argument", "Accreditation expiry must use YYYY-MM-DD format.");
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpsError("invalid-argument", "Provide a valid email address.");
  }
  if (!agentVerificationStatuses.includes(verificationStatus)) {
    throw new HttpsError("invalid-argument", "Select a valid verification status.");
  }

  const regulatorDomains = Array.isArray(d.regulatorDomains)
    ? Array.from(new Set(d.regulatorDomains.map(x => cleanStr(x, 50).toLowerCase()).filter(Boolean))).slice(0, 20)
    : [];
  if (!regulatorDomains.length) {
    throw new HttpsError("invalid-argument", "Select at least one regulatory domain.");
  }

  return {
    ...(id ? { id } : {}),
    fullName,
    firmName,
    agentCategory,
    regulatorDomains,
    accreditationBody,
    registrationNumber,
    accreditationExpiry,
    email,
    phone,
    state,
    verificationStatus,
    active: d.active !== false,
    notes
  };
}

export function sanitizeWorkflowRuleInput(raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new HttpsError("invalid-argument", "Workflow rule payload must be an object.");
  }
  const d = raw as Record<string, unknown>;
  const id = cleanStr(d.id, 80);
  if (id && !/^[A-Za-z0-9_-]{3,80}$/.test(id)) {
    throw new HttpsError("invalid-argument", "Rule ID is invalid.");
  }
  const name = cleanStr(d.name, 140);
  const triggerEvent = cleanStr(d.triggerEvent, 50) as WorkflowTriggerEvent;
  const serviceId = cleanStr(d.serviceId, 60).toLowerCase() || "*";
  const targetDepartment = cleanStr(d.targetDepartment, 60) || "Registration";
  const assignmentMode = cleanStr(d.assignmentMode, 40) === "pinned_staff" ? "pinned_staff" : "least_loaded_in_department";
  const assigneeUid = cleanStr(d.assigneeUid, 128);
  const taskTitleTemplate = cleanStr(d.taskTitleTemplate, 160);
  const taskPriority = cleanStr(d.taskPriority, 20) || "medium";
  const slaDaysRaw = Number(d.slaDays ?? 2);
  const slaDays = Number.isFinite(slaDaysRaw) ? Math.max(1, Math.min(30, Math.round(slaDaysRaw))) : 2;

  if (name.length < 3) throw new HttpsError("invalid-argument", "Provide a rule name.");
  if (!workflowTriggerEvents.includes(triggerEvent)) {
    throw new HttpsError("invalid-argument", "Select a valid workflow trigger event.");
  }
  if (!["low", "medium", "high", "urgent"].includes(taskPriority)) {
    throw new HttpsError("invalid-argument", "Select a valid task priority.");
  }
  if (assignmentMode === "pinned_staff" && !assigneeUid) {
    throw new HttpsError("invalid-argument", "Choose a staff member for pinned assignment mode.");
  }

  return {
    ...(id ? { id } : {}),
    name,
    active: d.active !== false,
    triggerEvent,
    serviceId,
    targetDepartment,
    assignmentMode,
    assigneeUid: assignmentMode === "pinned_staff" ? assigneeUid : null,
    taskTitleTemplate: taskTitleTemplate || "Follow up {{reference}} ({{serviceTitle}})",
    taskPriority,
    slaDays
  };
}

export type StaffLoadCandidate = {
  uid: string;
  name: string;
  email: string;
  department: string;
  role: string;
  active: boolean;
  openTaskCount: number;
};

export function resolveAutoAssignee(
  rule: { assignmentMode: string; targetDepartment: string; assigneeUid?: string | null },
  candidates: StaffLoadCandidate[]
): StaffLoadCandidate | null {
  const active = candidates.filter(c => c.active);
  if (!active.length) return null;

  if (rule.assignmentMode === "pinned_staff" && rule.assigneeUid) {
    return active.find(c => c.uid === rule.assigneeUid) || null;
  }

  const inDept = active.filter(
    c => c.department.toLowerCase() === rule.targetDepartment.toLowerCase()
  );
  const pool = inDept.length > 0 ? inDept : active;
  return [...pool].sort((a, b) => a.openTaskCount - b.openTaskCount || a.name.localeCompare(b.name))[0] || null;
}

export function computeLeadConversionAnalytics(leads: Array<Record<string, any>>) {
  const byStage: Record<string, number> = {};
  const bySource: Record<string, { total: number; converted: number }> = {};
  let converted = 0;
  let lost = 0;
  let unassigned = 0;

  for (const l of leads) {
    const stage = String(l.stage || "new");
    byStage[stage] = (byStage[stage] || 0) + 1;
    if (stage === "converted") converted++;
    if (stage === "lost") lost++;
    if (!l.assignedToUid) unassigned++;

    const src = String(l.source || "Unspecified");
    bySource[src] ||= { total: 0, converted: 0 };
    bySource[src].total++;
    if (stage === "converted") bySource[src].converted++;
  }

  const total = leads.length;
  const conversionRatePct = total > 0 ? Math.round((converted / total) * 1000) / 10 : 0;
  return { total, converted, lost, unassigned, conversionRatePct, byStage, bySource };
}
