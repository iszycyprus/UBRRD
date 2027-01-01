import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { HttpsError, onCall, onRequest } from "firebase-functions/v2/https";
import { defineSecret, defineString } from "firebase-functions/params";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { v2 as cloudinary } from "cloudinary";
import { onDocumentCreated } from "firebase-functions/v2/firestore";
import { onSchedule } from "firebase-functions/v2/scheduler";
import {
  defaultServiceCatalog,
  sanitizeServiceCatalogInput,
  validateServiceAnswers,
  type ServiceDefinition
} from "./serviceCatalog.js";
import {
  ipMatterStages,
  ipSearchStatuses,
  isIpRenewalDueSoon,
  matterSpecialtyForType,
  normalizeNiceClasses,
  sanitizeIpAgentInput,
  sanitizeIpMatterInput,
  sanitizeIpSearchInput,
  type IpMatterStage,
  type IpMatterType,
  type IpSearchStatus
} from "./ipDesk.js";
import {
  buildInstrumentDocument,
  computeEvidenceChainHash,
  generateSignedPdfBuffer,
  instrumentTypes,
  sanitizeStrokes,
  sha256Hex,
  type InstrumentStatus,
  type InstrumentType
} from "./signingEngine.js";
import {
  computeOutstandingRequirements,
  sanitizeBusinessProfileInput,
  sanitizeClientProfileInput,
  sanitizeQuotationInput
} from "./clientExperience.js";
import {
  computeLeadConversionAnalytics,
  resolveAutoAssignee,
  sanitizeAgentRegistryInput,
  sanitizeWorkflowRuleInput,
  type StaffLoadCandidate,
  type WorkflowTriggerEvent
} from "./adminManagement.js";
import {
  assertFilingReadyForSubmission,
  buildInitialChecklist,
  getWorkflowTemplateForService,
  regulatoryWorkflowTemplates,
  type FilingChecklistItem
} from "./regulatoryWorkflows.js";
import {
  buildSmsRequest,
  classifyInvoiceReminder,
  computeRetryBackoffMinutes,
  sanitizeNotificationPreferencesInput
} from "./notificationsEngine.js";
import {
  assessDeletionEligibility,
  buildRateLimitKey,
  computeAuditIntegrityDigest,
  endpointRatePolicies,
  evaluateRateLimitWindow,
  ndpaRetentionSchedule,
  privacyRequestStatuses,
  sanitizePrivacyRequestInput
} from "./securityPrivacy.js";
import {
  evaluateLaunchReadiness,
  sanitizeLaunchAcceptanceInput
} from "./launchReadiness.js";

initializeApp();
const db = getFirestore();

async function resolveServiceDefinition(serviceId: string): Promise<ServiceDefinition | null> {
  if (!/^[a-z0-9][a-z0-9-]{1,49}$/.test(serviceId)) return null;
  const docSnap = await db.collection("serviceCatalog").doc(serviceId).get();
  if (docSnap.exists) {
    return { id: docSnap.id, ...(docSnap.data() as Omit<ServiceDefinition, "id">) };
  }
  return defaultServiceCatalog.find(item => item.id === serviceId) || null;
}

export const submitApplication = onCall({ enforceAppCheck: true, region: "europe-west1" }, async (request) => {
  const data = request.data as Record<string, unknown>;
  const serviceId = typeof data.serviceId === "string" ? data.serviceId.trim().toLowerCase() : "";
  const service = await resolveServiceDefinition(serviceId);
  if (!service || service.active === false) {
    throw new HttpsError("invalid-argument", "Please select an active service from the catalogue.");
  }
  if (data.disclaimerAccepted !== true) throw new HttpsError("failed-precondition", "The independent service notice must be acknowledged.");
  if (typeof data.representationRequested !== "boolean") throw new HttpsError("invalid-argument", "Representation preference is invalid.");

  const answers = validateServiceAnswers(service, data.answers);
  const serviceTitle = service.title;

  const appRef = db.collection("applications").doc();
  const reference = `UME-${new Date().getFullYear()}-${appRef.id.toUpperCase()}`;
  const trackingToken = randomBytes(32).toString("hex");
  const trackingTokenHash = createHash("sha256").update(trackingToken).digest("hex");
  const application = {
    reference,
    serviceId,
    serviceTitle,
    serviceAcronym: service.acronym,
    authority: service.authority,
    authorityLevelRequired: service.authorityLevelRequired,
    catalogVersion: service.catalogVersion || service.lastVerified || "default",
    requiredDocumentsSnapshot: service.requiredDocuments || [],
    answers,
    disclaimerAccepted: true,
    disclaimerVersion: "2026-12-11-v1",
    representationRequested: data.representationRequested,
    status: "submitted",
    trackingTokenHash,
    assignedTo: null,
    priority: "normal",
    createdAt: FieldValue.serverTimestamp(),
    createdBy: request.auth?.uid ?? null,
    source: "public_portal"
  };

  const clientIp = request.rawRequest.ip || "unknown";
  const ipDigest = createHash("sha256").update(clientIp).digest("hex").slice(0, 32);
  const rateLimitRef = db.collection("submissionLimits").doc(ipDigest);
  const now = Date.now();
  const windowMs = 60 * 60 * 1000;
  await db.runTransaction(async transaction => {
    const rateLimit = await transaction.get(rateLimitRef);
    const previous = rateLimit.exists ? rateLimit.data() : undefined;
    const windowStart = typeof previous?.windowStart === "number" ? previous.windowStart : now;
    const count = now - windowStart >= windowMs ? 0 : Number(previous?.count || 0);
    if (count >= 5) throw new HttpsError("resource-exhausted", "Too many requests from this connection. Please try again later.");
    transaction.set(rateLimitRef, { windowStart: count === 0 ? now : windowStart, count: count + 1, updatedAt: FieldValue.serverTimestamp() });
    transaction.create(appRef, application);
    const taskRef = db.collection("operationsTasks").doc(`application_${appRef.id}_intake`);
    transaction.create(taskRef, { title: `Review new application ${reference}`, description: `Check the submitted ${serviceTitle} application, validate client details and prepare the document checklist.`, department: "Registration", priority: "medium", dueDate: new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10), assigneeUid: null, assigneeName: "Unassigned", status: "open", sourceType: "application", sourceId: appRef.id, applicationReference: reference, createdAt: FieldValue.serverTimestamp(), createdBy: "system", createdByRole: "system", updatedAt: FieldValue.serverTimestamp() });
    const eventRef = db.collection("applicationEvents").doc();
    transaction.create(eventRef, {
      applicationId: appRef.id,
      reference,
      eventType: "application_submitted",
      actorType: "client",
      actorUid: request.auth?.uid ?? null,
      description: "Application request received through the public portal.",
      createdAt: FieldValue.serverTimestamp()
    });
  });

  await evaluateWorkflowRulesForEvent("application_submitted", {
    applicationId: appRef.id,
    reference,
    serviceId,
    serviceTitle
  });

  return { applicationId: appRef.id, reference, status: "submitted", trackingToken };
});

async function evaluateWorkflowRulesForEvent(
  triggerEvent: WorkflowTriggerEvent,
  ctx: { applicationId: string; reference: string; serviceId: string; serviceTitle: string }
) {
  const rulesSnap = await db.collection("workflowRules").where("triggerEvent", "==", triggerEvent).limit(30).get();
  const matching = rulesSnap.docs
    .map(d => ({ id: d.id, ...(d.data() as any) }))
    .filter(r => r.active === true && (r.serviceId === "*" || r.serviceId === ctx.serviceId));
  if (!matching.length) return;

  const [usersSnap, openTasksSnap] = await Promise.all([
    db.collection("users").where("active", "==", true).limit(200).get(),
    db.collection("operationsTasks").where("status", "in", ["open", "in_progress"]).limit(500).get()
  ]);

  const loadByUid: Record<string, number> = {};
  for (const t of openTasksSnap.docs) {
    const uid = String(t.data().assigneeUid || "");
    if (uid) loadByUid[uid] = (loadByUid[uid] || 0) + 1;
  }

  const candidates: StaffLoadCandidate[] = usersSnap.docs.map(d => {
    const u = d.data();
    return {
      uid: d.id,
      name: String(u.displayName || u.name || u.email || d.id),
      email: String(u.email || ""),
      department: String(u.department || "Registration"),
      role: String(u.role || ""),
      active: u.active === true,
      openTaskCount: loadByUid[d.id] || 0
    };
  });

  const batch = db.batch();
  for (const rule of matching) {
    const assignee = resolveAutoAssignee(rule, candidates);
    if (assignee) assignee.openTaskCount++;
    const title = String(rule.taskTitleTemplate || "Follow up {{reference}}")
      .replaceAll("{{reference}}", ctx.reference)
      .replaceAll("{{serviceTitle}}", ctx.serviceTitle);
    const dueDate = new Date(Date.now() + Number(rule.slaDays || 2) * 86400000).toISOString().slice(0, 10);
    const taskId = `wf_${rule.id}_${ctx.applicationId}`;
    batch.set(db.collection("operationsTasks").doc(taskId), {
      title: title.slice(0, 140),
      description: `Automated task generated by workflow rule "${rule.name}" (${triggerEvent}).`,
      department: String(rule.targetDepartment || "Registration"),
      priority: String(rule.taskPriority || "medium"),
      dueDate,
      assigneeUid: assignee?.uid || null,
      assigneeName: assignee?.name || "Unassigned",
      status: "open",
      sourceType: "workflow_rule",
      sourceId: ctx.applicationId,
      applicationReference: ctx.reference,
      workflowRuleId: rule.id,
      createdAt: FieldValue.serverTimestamp(),
      createdBy: "workflow_engine",
      createdByRole: "system",
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });

    if (triggerEvent === "application_submitted" && assignee) {
      batch.update(db.collection("applications").doc(ctx.applicationId), {
        assignedTo: assignee.uid,
        assignedToEmail: assignee.email,
        autoAssignedByRule: rule.id,
        updatedAt: FieldValue.serverTimestamp()
      });
    }
  }
  await batch.commit();
}

async function enforceEndpointRateLimit(endpoint: keyof typeof endpointRatePolicies, identifier: string) {
  const policy = endpointRatePolicies[endpoint];
  if (!policy) return;
  const key = buildRateLimitKey(policy.endpoint, identifier);
  const ref = db.collection("endpointRateLimits").doc(key);
  const nowMs = Date.now();
  await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    const prev = snap.exists ? snap.data() : undefined;
    const check = evaluateRateLimitWindow({
      previousWindowStart: typeof prev?.windowStart === "number" ? prev.windowStart : null,
      previousCount: typeof prev?.count === "number" ? prev.count : null,
      nowMs,
      windowMs: policy.windowMs,
      maxRequests: policy.maxRequests
    });
    if (!check.allowed) {
      throw new HttpsError("resource-exhausted", `Rate limit exceeded for ${policy.endpoint}. Please wait and try again.`);
    }
    tx.set(ref, {
      endpoint: policy.endpoint,
      windowStart: check.nextWindowStart,
      count: check.nextCount,
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });
  });
}


const applicationStatuses = ["submitted", "in_review", "awaiting_client", "processing", "filed", "completed", "rejected", "on_hold"] as const;
type ApplicationStatus = typeof applicationStatuses[number];
const staffRoles = ["super_admin", "desk_manager", "registration_officer", "document_reviewer", "finance_officer", "auditor"];

async function requireStaff(uid: string | undefined, allowed = staffRoles) {
  if (!uid) throw new HttpsError("unauthenticated", "Staff sign-in is required.");
  const profile = await db.collection("users").doc(uid).get();
  const role = profile.data()?.role;
  if (!profile.exists || profile.data()?.active !== true || !allowed.includes(String(role))) {
    throw new HttpsError("permission-denied", "Your staff account is not authorised for this action.");
  }
  return String(role);
}

export const updateApplication = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, ["super_admin", "desk_manager", "registration_officer", "document_reviewer"]);
  const data = request.data as Record<string, unknown>;
  const applicationId = typeof data.applicationId === "string" ? data.applicationId : "";
  if (!/^[A-Za-z0-9]{10,40}$/.test(applicationId)) throw new HttpsError("invalid-argument", "Invalid application reference.");
  const status = typeof data.status === "string" ? data.status : "";
  if (!applicationStatuses.includes(status as ApplicationStatus)) throw new HttpsError("invalid-argument", "Choose a valid application status.");
  const appRef = db.collection("applications").doc(applicationId);
  const currentAppSnap = await appRef.get();
  if (!currentAppSnap.exists) throw new HttpsError("not-found", "Application not found.");
  const assigneeInput = data.assignedTo === null || data.assignedTo === "" ? null : typeof data.assignedTo === "string" ? data.assignedTo.trim().slice(0, 160) : undefined;
  if (assigneeInput === undefined) throw new HttpsError("invalid-argument", "Assignee is invalid.");
  if (!["super_admin", "desk_manager"].includes(role)) {
    const existingAssignee = String(currentAppSnap.data()?.assignedTo || "");
    if ((assigneeInput || "") !== existingAssignee) throw new HttpsError("permission-denied", "Only desk managers and super administrators can reassign applications.");
  }
  let assignedTo: string | null = null;
  let assignedToEmail: string | null = null;
  if (assigneeInput) {
    let staffSnap = await db.collection("users").doc(assigneeInput).get();
    if (!staffSnap.exists && assigneeInput.includes("@")) {
      const matches = await db.collection("users").where("email", "==", assigneeInput.toLowerCase()).limit(1).get();
      if (!matches.empty) staffSnap = matches.docs[0];
    }
    const staffData = staffSnap.data();
    if (!staffSnap.exists || staffData?.active !== true || !staffRoles.includes(String(staffData?.role))) {
      throw new HttpsError("failed-precondition", "Choose an active staff account from the staff directory.");
    }
    assignedTo = staffSnap.id;
    assignedToEmail = String(staffData.email || "");
  }
  const note = typeof data.note === "string" ? data.note.trim().slice(0, 1500) : "";
  const eventRef = db.collection("applicationEvents").doc();
  const auditRef = db.collection("auditLogs").doc();
  await db.runTransaction(async tx => {
    const snap = await tx.get(appRef);
    if (!snap.exists) throw new HttpsError("not-found", "Application not found.");
    const oldStatus = String(snap.data()?.status || "submitted");
    tx.update(appRef, { status, assignedTo, assignedToEmail, updatedAt: FieldValue.serverTimestamp(), updatedBy: request.auth!.uid });
    tx.create(eventRef, { applicationId, reference: snap.data()?.reference || applicationId, eventType: "application_updated", actorType: "staff", actorUid: request.auth!.uid, description: note || `Status changed from ${oldStatus.replaceAll("_", " ")} to ${status.replaceAll("_", " ")}.`, publicDescription: `Application status updated to ${status.replaceAll("_", " ")}.`, internalNote: note || null, previousStatus: oldStatus, newStatus: status, createdAt: FieldValue.serverTimestamp() });
    tx.create(auditRef, { action: "application_updated", targetType: "application", targetId: applicationId, actorUid: request.auth!.uid, actorRole: role, changes: { status, assignedTo, assignedToEmail }, createdAt: FieldValue.serverTimestamp() });
  });
  return { success: true };
});

export const trackApplication = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  await enforceEndpointRateLimit("trackApplication", request.rawRequest.ip || "unknown");
  const data = request.data as Record<string, unknown>;
  const reference = typeof data.reference === "string" ? data.reference.trim().toUpperCase() : "";
  const token = typeof data.trackingToken === "string" ? data.trackingToken.trim() : "";
  if (!/^UME-\d{4}-[A-F0-9]{20,40}$/.test(reference) || !/^[a-f0-9]{64}$/.test(token)) throw new HttpsError("invalid-argument", "Enter a valid reference and tracking key.");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const match = await db.collection("applications").where("reference", "==", reference).limit(1).get();
  if (match.empty) throw new HttpsError("not-found", "We could not verify this application. Check your reference and tracking key.");
  const app = match.docs[0];
  const value = app.data();
  const storedHash = String(value.trackingTokenHash || "");
  const a = Buffer.from(storedHash); const b = Buffer.from(tokenHash);
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw new HttpsError("not-found", "We could not verify this application. Check your reference and tracking key.");
  const events = await db.collection("applicationEvents").where("applicationId", "==", app.id).orderBy("createdAt", "asc").limit(30).get();
  return { reference: value.reference, serviceTitle: value.serviceTitle, status: value.status, createdAt: value.createdAt?.toDate?.().toISOString?.() || null, updatedAt: value.updatedAt?.toDate?.().toISOString?.() || null, events: events.docs.map(d => ({ description: d.data().publicDescription || d.data().description, createdAt: d.data().createdAt?.toDate?.().toISOString?.() || null })) };
});


// Phase 9 — staff directory, organisational controls and administrative audit.
const staffRoleOptions = ["super_admin", "desk_manager", "registration_officer", "document_reviewer", "finance_officer", "auditor"] as const;
const departmentOptions = ["Management", "Registration", "Document Review", "Finance", "Compliance", "Client Services", "Operations"] as const;

export const listStaffAccounts = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const actorRole = await requireStaff(request.auth?.uid, ["super_admin", "desk_manager"]);
  const [staffSnap, auditSnap, applicationSnap] = await Promise.all([
    db.collection("users").limit(200).get(),
    db.collection("auditLogs").orderBy("createdAt", "desc").limit(100).get(),
    db.collection("applications").orderBy("createdAt", "desc").limit(1000).get()
  ]);
  const workload = new Map<string, number>();
  const uidByEmail = new Map<string, string>(staffSnap.docs.map(doc => [String(doc.data().email || "").toLowerCase(), doc.id] as [string, string]));
  applicationSnap.docs.forEach(doc => {
    const value = doc.data();
    const assignee = String(value.assignedTo || "");
    const uid = uidByEmail.get(assignee.toLowerCase()) || assignee;
    if (uid) workload.set(uid, (workload.get(uid) || 0) + 1);
  });
  return {
    staff: staffSnap.docs.map(doc => {
      const value = doc.data();
      return { uid: doc.id, email: String(value.email || ""), displayName: String(value.displayName || ""), role: String(value.role || ""), department: String(value.department || "Operations"), jobTitle: String(value.jobTitle || ""), active: value.active === true, createdAt: value.createdAt?.toDate?.().toISOString?.() || null, lastUpdatedAt: value.updatedAt?.toDate?.().toISOString?.() || null, workload: workload.get(doc.id) || 0 };
    }),
    audit: actorRole === "super_admin" ? auditSnap.docs.map(doc => {
      const value = doc.data();
      return { id: doc.id, action: String(value.action || ""), targetType: String(value.targetType || ""), targetId: String(value.targetId || ""), actorUid: String(value.actorUid || ""), actorRole: String(value.actorRole || ""), createdAt: value.createdAt?.toDate?.().toISOString?.() || null, changes: value.changes || {} };
    }) : [],
    truncated: staffSnap.size >= 200 || (actorRole === "super_admin" && auditSnap.size >= 100) || applicationSnap.size >= 1000
  };
});

export const provisionStaffAccount = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  await requireStaff(request.auth?.uid, ["super_admin"]);
  const data = request.data as Record<string, unknown>;
  const email = typeof data.email === "string" ? data.email.trim().toLowerCase() : "";
  const displayName = typeof data.displayName === "string" ? data.displayName.trim().slice(0, 120) : "";
  const jobTitle = typeof data.jobTitle === "string" ? data.jobTitle.trim().slice(0, 100) : "";
  const role = typeof data.role === "string" ? data.role : "";
  const department = typeof data.department === "string" ? data.department : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !displayName) throw new HttpsError("invalid-argument", "Enter a valid work email and staff name.");
  if (!staffRoleOptions.includes(role as typeof staffRoleOptions[number])) throw new HttpsError("invalid-argument", "Select a valid staff role.");
  if (!departmentOptions.includes(department as typeof departmentOptions[number])) throw new HttpsError("invalid-argument", "Select a valid department.");
  let createdUid = "";
  try {
    const account = await getAuth().createUser({ email, displayName, password: randomBytes(32).toString("base64url"), emailVerified: false, disabled: false });
    createdUid = account.uid;
    await db.collection("users").doc(account.uid).set({ email, displayName, role, department, jobTitle, active: true, createdAt: FieldValue.serverTimestamp(), createdBy: request.auth!.uid, updatedAt: FieldValue.serverTimestamp() });
    const resetLink = await getAuth().generatePasswordResetLink(email);
    await db.collection("auditLogs").add({ action: "staff_account_created", targetType: "staff_user", targetId: account.uid, actorUid: request.auth!.uid, actorRole: "super_admin", changes: { email, role, department, jobTitle }, createdAt: FieldValue.serverTimestamp() });
    return { uid: account.uid, email, resetLink };
  } catch (error) {
    if (createdUid) {
      try { await db.collection("users").doc(createdUid).delete(); } catch { /* preserve original failure */ }
      try { await getAuth().deleteUser(createdUid); } catch { /* preserve original failure */ }
    }
    const code = (error as { code?: string }).code;
    if (code === "auth/email-already-exists") throw new HttpsError("already-exists", "A Firebase Authentication account already exists for this email.");
    throw new HttpsError("internal", "Staff account could not be created. Check Firebase Authentication permissions and try again.");
  }
});

export const updateStaffAccount = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  await requireStaff(request.auth?.uid, ["super_admin"]);
  const data = request.data as Record<string, unknown>;
  const uid = typeof data.uid === "string" ? data.uid : "";
  const role = typeof data.role === "string" ? data.role : "";
  const department = typeof data.department === "string" ? data.department : "";
  const jobTitle = typeof data.jobTitle === "string" ? data.jobTitle.trim().slice(0, 100) : "";
  const active = data.active;
  if (!uid || uid.length > 128 || !staffRoleOptions.includes(role as typeof staffRoleOptions[number]) || !departmentOptions.includes(department as typeof departmentOptions[number]) || typeof active !== "boolean") throw new HttpsError("invalid-argument", "Staff update details are invalid.");
  const targetRef = db.collection("users").doc(uid);
  const targetSnap = await targetRef.get();
  if (!targetSnap.exists) throw new HttpsError("not-found", "Staff profile was not found.");
  const previous = targetSnap.data()!;
  if (uid === request.auth!.uid && active === false) throw new HttpsError("failed-precondition", "You cannot deactivate your own account.");
  if (previous.role === "super_admin" && (role !== "super_admin" || active === false)) {
    const allStaff = await db.collection("users").get();
    const activeAdminCount = allStaff.docs.filter(doc => doc.data().role === "super_admin" && doc.data().active === true).length;
    if (activeAdminCount <= 1) throw new HttpsError("failed-precondition", "At least one active super administrator must remain.");
  }
  await targetRef.update({ role, department, jobTitle, active, updatedAt: FieldValue.serverTimestamp(), updatedBy: request.auth!.uid });
  await getAuth().updateUser(uid, { disabled: !active, displayName: String(previous.displayName || "") });
  await db.collection("auditLogs").add({ action: "staff_account_updated", targetType: "staff_user", targetId: uid, actorUid: request.auth!.uid, actorRole: "super_admin", changes: { previousRole: previous.role, role, previousDepartment: previous.department, department, active, jobTitle }, createdAt: FieldValue.serverTimestamp() });
  return { success: true };
});

// Phase 3 — client dashboard and authenticated Cloudinary document intake.
const cloudinaryCloudName = defineString("CLOUDINARY_CLOUD_NAME");
const cloudinaryApiKey = defineString("CLOUDINARY_API_KEY");
const cloudinaryApiSecret = defineSecret("CLOUDINARY_API_SECRET");
const MAX_CLIENT_DOCUMENT_BYTES = 10 * 1024 * 1024;
const allowedDocumentMimeTypes: Record<string, { resourceType: "image" | "raw"; formats: string[] }> = {
  "application/pdf": { resourceType: "raw", formats: ["pdf"] },
  "image/jpeg": { resourceType: "image", formats: ["jpg", "jpeg"] },
  "image/png": { resourceType: "image", formats: ["png"] }
};
const allowedDocumentCategories = ["supporting_document", "identity_document", "business_document", "regulatory_certificate", "authority_instrument", "other"];

function requireVerifiedClient(request: any) {
  const uid = request.auth?.uid;
  const email = typeof request.auth?.token.email === "string" ? String(request.auth.token.email).trim().toLowerCase() : "";
  if (!uid) throw new HttpsError("unauthenticated", "Please sign in to your client account.");
  if (request.auth?.token.email_verified !== true || !email) {
    throw new HttpsError("failed-precondition", "Verify your email address before accessing client applications or uploading documents.");
  }
  return { uid, email };
}

async function getOwnedApplication(applicationId: string, email: string) {
  if (!/^[A-Za-z0-9]{10,40}$/.test(applicationId)) throw new HttpsError("invalid-argument", "Invalid application.");
  const snap = await db.collection("applications").doc(applicationId).get();
  if (!snap.exists || String(snap.data()?.answers?.email || "").trim().toLowerCase() !== email) {
    throw new HttpsError("not-found", "The application could not be found for this verified account.");
  }
  return snap;
}

export const getClientDashboard = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const client = requireVerifiedClient(request);
  const applications = await db.collection("applications")
    .where("answers.email", "==", client.email).orderBy("createdAt", "desc").limit(30).get();
  const output = [];
  for (const app of applications.docs) {
    const value = app.data();
    const [events, docs, authorities, consents, regulatoryFilings] = await Promise.all([
      db.collection("applicationEvents").where("applicationId", "==", app.id).orderBy("createdAt", "desc").limit(50).get(),
      db.collection("documents").where("applicationId", "==", app.id).orderBy("createdAt", "desc").limit(30).get(),
      db.collection("filingAuthorities").where("applicationId", "==", app.id).orderBy("createdAt", "desc").limit(20).get(),
      db.collection("applicationConsents").where("applicationId", "==", app.id).orderBy("signedAt", "desc").limit(20).get(),
      db.collection("regulatoryFilings").where("applicationId", "==", app.id).orderBy("updatedAt", "desc").limit(10).get()
    ]);
    output.push({
      id: app.id,
      reference: String(value.reference || ""),
      serviceTitle: String(value.serviceTitle || ""),
      status: String(value.status || "submitted"),
      createdAt: value.createdAt?.toDate?.().toISOString?.() || null,
      updatedAt: value.updatedAt?.toDate?.().toISOString?.() || null,
      events: [...events.docs].reverse().map(d => ({
        description: String(d.data().publicDescription || d.data().description || "Application update"),
        createdAt: d.data().createdAt?.toDate?.().toISOString?.() || null
      })),
      authorities: authorities.docs.map(a => ({
        id: a.id, level: Number(a.data().level), scope: Array.isArray(a.data().scope) ? a.data().scope : [],
        status: String(a.data().status || "pending_review"), reviewNote: a.data().reviewNote ? String(a.data().reviewNote) : null,
        expiresAt: a.data().expiresAt?.toDate?.().toISOString?.() || null,
        createdAt: a.data().createdAt?.toDate?.().toISOString?.() || null
      })),
      consents: consents.docs.map(c => ({ id: c.id, purpose: String(c.data().purpose || "Application consent"), signerName: String(c.data().signerName || ""), signedAt: c.data().signedAt?.toDate?.().toISOString?.() || null, version: String(c.data().consentVersion || "") })),
      documents: docs.docs.map(d => ({
        id: d.id,
        fileName: String(d.data().fileName || "Document"),
        status: String(d.data().status || "pending_review"),
        uploadedAt: d.data().createdAt?.toDate?.().toISOString?.() || null,
        category: String(d.data().category || "supporting_document"),
        reviewNote: d.data().reviewNote ? String(d.data().reviewNote) : null
      })),
      regulatoryFilings: regulatoryFilings.docs.map(f => ({ id: f.id, regulator: String(f.data().regulator || ""), filingType: String(f.data().filingType || ""), stage: String(f.data().stage || "preparation"), externalReference: f.data().externalReference ? String(f.data().externalReference) : null, certificateNumber: f.data().certificateNumber ? String(f.data().certificateNumber) : null, certificateDate: f.data().certificateDate ? String(f.data().certificateDate) : null, certificateExpiry: f.data().certificateExpiry ? String(f.data().certificateExpiry) : null, updatedAt: f.data().updatedAt?.toDate?.().toISOString?.() || null }))
    });
  }
  const notificationPrefs = (await db.collection("notificationPreferences").doc(client.uid).get()).data();
  return { applications: output, notificationPreferences: { emailEnabled: notificationPrefs?.emailEnabled === true, whatsappEnabled: notificationPrefs?.whatsappEnabled === true, smsEnabled: notificationPrefs?.smsEnabled === true, phone: String(notificationPrefs?.phone || "") } };
});

export const createClientUploadSignature = onCall({
  enforceAppCheck: true, region: "europe-west1", secrets: [cloudinaryApiSecret]
}, async request => {
  const client = requireVerifiedClient(request);
  const data = request.data as Record<string, unknown>;
  const applicationId = typeof data.applicationId === "string" ? data.applicationId : "";
  await getOwnedApplication(applicationId, client.email);
  const fileName = typeof data.fileName === "string" ? data.fileName.trim().slice(0, 180) : "";
  const contentType = typeof data.contentType === "string" ? data.contentType : "";
  const bytes = Number(data.bytes);
  const category = typeof data.category === "string" ? data.category : "";
  const policy = allowedDocumentMimeTypes[contentType];
  if (!fileName || !policy || !Number.isFinite(bytes) || bytes < 1 || bytes > MAX_CLIENT_DOCUMENT_BYTES ||
    !allowedDocumentCategories.includes(category)) {
    throw new HttpsError("invalid-argument", "This file type, size or document category is not permitted.");
  }
  const cloudName = cloudinaryCloudName.value();
  const apiKey = cloudinaryApiKey.value();
  const apiSecret = cloudinaryApiSecret.value();
  if (!cloudName || !apiKey || !apiSecret) throw new HttpsError("failed-precondition", "Secure document storage is not configured.");
  const limitRef = db.collection("clientUploadLimits").doc(client.uid);
  const now = Date.now();
  await db.runTransaction(async tx => {
    const snap = await tx.get(limitRef);
    const previous = snap.exists ? snap.data() : undefined;
    const windowStart = typeof previous?.windowStart === "number" ? previous.windowStart : now;
    const count = now - windowStart >= 24 * 60 * 60 * 1000 ? 0 : Number(previous?.count || 0);
    if (count >= 20) throw new HttpsError("resource-exhausted", "Daily document upload limit reached. Please try again tomorrow.");
    tx.set(limitRef, { windowStart: count === 0 ? now : windowStart, count: count + 1, updatedAt: FieldValue.serverTimestamp() });
  });
  const timestamp = Math.floor(Date.now() / 1000);
  const folder = `one-ume/${applicationId}`;
  const publicId = randomBytes(18).toString("hex");
  const context = `application_id=${applicationId}|category=${category}`;
  const params: Record<string, string> = { context, folder, public_id: publicId, timestamp: String(timestamp), type: "authenticated" };
  const canonical = Object.keys(params).sort().map(key => `${key}=${params[key]}`).join("&");
  const signature = createHash("sha1").update(canonical + apiSecret).digest("hex");
  return {
    cloudName, apiKey, timestamp, signature, params,
    uploadUrl: `https://api.cloudinary.com/v1_1/${cloudName}/${policy.resourceType}/upload`,
    resourceType: policy.resourceType, maxBytes: MAX_CLIENT_DOCUMENT_BYTES
  };
});

export const completeClientDocumentUpload = onCall({
  enforceAppCheck: true, region: "europe-west1", secrets: [cloudinaryApiSecret]
}, async request => {
  const client = requireVerifiedClient(request);
  const data = request.data as Record<string, unknown>;
  const applicationId = typeof data.applicationId === "string" ? data.applicationId : "";
  const app = await getOwnedApplication(applicationId, client.email);
  const publicId = typeof data.publicId === "string" ? data.publicId : "";
  const resourceType = typeof data.resourceType === "string" ? data.resourceType : "";
  const assetType = typeof data.assetType === "string" ? data.assetType : "";
  const version = Number(data.version);
  const bytes = Number(data.bytes);
  const format = typeof data.format === "string" ? data.format.toLowerCase() : "";
  const fileName = typeof data.fileName === "string" ? data.fileName.trim().slice(0, 180) : "Document";
  const category = typeof data.category === "string" ? data.category : "";
  const expectedResourceType = format === "pdf" ? "raw" : "image";
  if (!publicId.startsWith(`one-ume/${applicationId}/`) || resourceType !== expectedResourceType ||
    assetType !== "authenticated" || !Number.isInteger(version) || !Number.isFinite(bytes) ||
    bytes < 1 || bytes > MAX_CLIENT_DOCUMENT_BYTES || !allowedDocumentCategories.includes(category) ||
    !(["pdf", "jpg", "jpeg", "png"].includes(format))) {
    throw new HttpsError("invalid-argument", "Uploaded document metadata failed validation.");
  }
  const cloudName = cloudinaryCloudName.value();
  const apiKey = cloudinaryApiKey.value();
  const apiSecret = cloudinaryApiSecret.value();
  const endpoint = `https://api.cloudinary.com/v1_1/${cloudName}/resources/${resourceType}/authenticated/${encodeURIComponent(publicId)}`;
  const authHeader = Buffer.from(`${apiKey}:${apiSecret}`).toString("base64");
  const verify = await fetch(endpoint, { headers: { Authorization: `Basic ${authHeader}` } });
  if (!verify.ok) throw new HttpsError("failed-precondition", "The uploaded asset could not be verified with secure document storage.");
  const asset = await verify.json() as Record<string, unknown>;
  const assetContext = asset.context as { custom?: Record<string, unknown> } | undefined;
  if (asset.type !== "authenticated" || Number(asset.bytes) !== bytes || Number(asset.version) !== version ||
    String(asset.public_id) !== publicId || Number(asset.bytes) > MAX_CLIENT_DOCUMENT_BYTES ||
    String(assetContext?.custom?.application_id || "") !== applicationId ||
    String(assetContext?.custom?.category || "") !== category) {
    throw new HttpsError("failed-precondition", "The uploaded file did not pass server verification.");
  }
  const docRef = db.collection("documents").doc();
  const eventRef = db.collection("applicationEvents").doc();
  const auditRef = db.collection("auditLogs").doc();
  await db.runTransaction(async tx => {
    tx.create(docRef, {
      applicationId, reference: app.data()?.reference || applicationId, ownerEmail: client.email,
      uploadedBy: client.uid, fileName, category, status: "pending_review",
      storageProvider: "cloudinary", cloudinaryPublicId: publicId, resourceType, assetType,
      version, bytes, format, createdAt: FieldValue.serverTimestamp()
    });
    tx.create(eventRef, {
      applicationId, reference: app.data()?.reference || applicationId,
      eventType: "client_document_uploaded", actorType: "client", actorUid: client.uid,
      description: "A client document was uploaded.", publicDescription: "A document was submitted for desk review.",
      createdAt: FieldValue.serverTimestamp()
    });
    tx.create(auditRef, {
      action: "client_document_uploaded", targetType: "document", targetId: docRef.id,
      actorUid: client.uid, changes: { applicationId, category, format, bytes },
      createdAt: FieldValue.serverTimestamp()
    });
  });
  return { success: true, documentId: docRef.id, status: "pending_review" };
});


// Phase 4 — staff document review and time-limited authenticated delivery.
const documentStatuses = ["pending_review", "approved", "rejected", "replacement_requested"] as const;
type DocumentStatus = typeof documentStatuses[number];

export const reviewClientDocument = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, ["super_admin", "desk_manager", "document_reviewer", "registration_officer"]);
  const data = request.data as Record<string, unknown>;
  const documentId = typeof data.documentId === "string" ? data.documentId : "";
  const status = typeof data.status === "string" ? data.status : "";
  const note = typeof data.note === "string" ? data.note.trim().slice(0, 1500) : "";
  if (!/^[A-Za-z0-9]{10,40}$/.test(documentId)) throw new HttpsError("invalid-argument", "Invalid document reference.");
  if (!documentStatuses.includes(status as DocumentStatus)) throw new HttpsError("invalid-argument", "Choose a valid document decision.");
  if ((status === "rejected" || status === "replacement_requested") && note.length < 5) {
    throw new HttpsError("invalid-argument", "Provide a clear reason or replacement instructions for this decision.");
  }
  const docRef = db.collection("documents").doc(documentId);
  const eventRef = db.collection("applicationEvents").doc();
  const auditRef = db.collection("auditLogs").doc();
  await db.runTransaction(async tx => {
    const snap = await tx.get(docRef);
    if (!snap.exists) throw new HttpsError("not-found", "Document not found.");
    const document = snap.data()!;
    if (!document.applicationId || !document.cloudinaryPublicId || document.assetType !== "authenticated") {
      throw new HttpsError("failed-precondition", "This document does not have a valid private storage record.");
    }
    const previousStatus = String(document.status || "pending_review");
    tx.update(docRef, {
      status, reviewNote: note || null, reviewedBy: request.auth!.uid,
      reviewedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()
    });
    const publicDescription = status === "approved" ? `A document (${String(document.fileName || "file")}) was approved.`
      : status === "rejected" ? `A document was not accepted. Staff note: ${note}`
        : status === "replacement_requested" ? `A replacement document is required. Staff instructions: ${note}`
          : `A document (${String(document.fileName || "file")}) is awaiting review.`;
    tx.create(eventRef, {
      applicationId: document.applicationId, reference: document.reference || document.applicationId,
      eventType: "client_document_reviewed", actorType: "staff", actorUid: request.auth!.uid,
      description: `Document ${documentId} changed from ${previousStatus} to ${status}. ${note}`.trim(),
      publicDescription, documentId, createdAt: FieldValue.serverTimestamp()
    });
    tx.create(auditRef, {
      action: "client_document_reviewed", targetType: "document", targetId: documentId,
      actorUid: request.auth!.uid, actorRole: role,
      changes: { previousStatus, status, note, applicationId: document.applicationId },
      createdAt: FieldValue.serverTimestamp()
    });
    if (status === "replacement_requested" || status === "rejected") {
      const taskRef = db.collection("operationsTasks").doc(`document_${documentId}_replacement`);
      tx.set(taskRef, { title: `Follow up replacement document: ${String(document.fileName || "Client document")}`, description: note, department: "Document Review", priority: "high", dueDate: new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10), assigneeUid: null, assigneeName: "Unassigned", status: "open", sourceType: "document_review", sourceId: documentId, applicationId: document.applicationId, applicationReference: document.reference || document.applicationId, createdAt: FieldValue.serverTimestamp(), createdBy: "system", createdByRole: "system", updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
  });
  return { success: true, status };
});

export const createDocumentDownloadLink = onCall({ enforceAppCheck: true, region: "europe-west1", secrets: [cloudinaryApiSecret] }, async request => {
  await requireStaff(request.auth?.uid, ["super_admin", "desk_manager", "registration_officer", "document_reviewer", "finance_officer", "auditor"]);
  const data = request.data as Record<string, unknown>;
  const documentId = typeof data.documentId === "string" ? data.documentId : "";
  if (!/^[A-Za-z0-9]{10,40}$/.test(documentId)) throw new HttpsError("invalid-argument", "Invalid document reference.");
  const snap = await db.collection("documents").doc(documentId).get();
  if (!snap.exists) throw new HttpsError("not-found", "Document not found.");
  const document = snap.data()!;
  if (document.assetType !== "authenticated" || typeof document.cloudinaryPublicId !== "string" ||
    !["image", "raw"].includes(String(document.resourceType)) || !["pdf", "jpg", "jpeg", "png"].includes(String(document.format))) {
    throw new HttpsError("failed-precondition", "The private document record is incomplete or invalid.");
  }
  const cloudName = cloudinaryCloudName.value();
  const apiKey = cloudinaryApiKey.value();
  const apiSecret = cloudinaryApiSecret.value();
  if (!cloudName || !apiKey || !apiSecret) throw new HttpsError("failed-precondition", "Secure document storage is not configured.");
  cloudinary.config({ cloud_name: cloudName, api_key: apiKey, api_secret: apiSecret, secure: true });
  const expiresAt = Math.floor(Date.now() / 1000) + 5 * 60;
  const url = cloudinary.utils.private_download_url(String(document.cloudinaryPublicId), String(document.format), {
    resource_type: String(document.resourceType) as "image" | "raw",
    type: "authenticated", expires_at: expiresAt, attachment: true
  });
  const auditRef = db.collection("auditLogs").doc();
  await auditRef.create({
    action: "document_download_link_issued", targetType: "document", targetId: documentId,
    actorUid: request.auth!.uid, changes: { expiresAt }, createdAt: FieldValue.serverTimestamp()
  });
  return { url, expiresAt };
});


// Phase 5 — client authority requests and staff verification.
const authorityLevels = [1, 2, 3] as const;
const authorityScopes = ["cac", "cac-post", "smedan", "nafdac", "scuml", "son", "nepc", "trademark", "patent", "industrial-design", "copyright", "trademark-renewal", "firs", "itf", "nsitf", "pencom", "nipc", "other"];
const authorityStatuses = ["pending_review", "verified", "rejected", "expired", "revoked"] as const;

export const createFilingAuthorityRequest = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const client = requireVerifiedClient(request);
  const data = request.data as Record<string, unknown>;
  const applicationId = typeof data.applicationId === "string" ? data.applicationId : "";
  const app = await getOwnedApplication(applicationId, client.email);
  const level = Number(data.level);
  const scope = Array.isArray(data.scope) ? data.scope.filter((v): v is string => typeof v === "string") : [];
  const instrumentDocumentId = typeof data.instrumentDocumentId === "string" ? data.instrumentDocumentId : "";
  const actingThroughAgent = data.actingThroughAgent === true;
  const agentName = typeof data.agentName === "string" ? data.agentName.trim().slice(0, 160) : "";
  const agentRegistration = typeof data.agentRegistration === "string" ? data.agentRegistration.trim().slice(0, 120) : "";
  if (!authorityLevels.includes(level as 1 | 2 | 3)) throw new HttpsError("invalid-argument", "Select a valid authority level.");
  if (!scope.length || scope.length > 10 || scope.some(x => !authorityScopes.includes(x))) throw new HttpsError("invalid-argument", "Select at least one valid filing scope.");
  if (!/^[A-Za-z0-9]{10,40}$/.test(instrumentDocumentId)) throw new HttpsError("invalid-argument", "Upload and select the signed authority instrument first.");
  if (level === 1 && actingThroughAgent) throw new HttpsError("invalid-argument", "Level 1 is administrative assistance only and cannot appoint a filing agent.");
  if (level >= 2 && !actingThroughAgent) throw new HttpsError("invalid-argument", "Level 2 and Level 3 authority requests must identify the appointed agent.");
  if (actingThroughAgent && (!agentName || !agentRegistration)) throw new HttpsError("invalid-argument", "Provide the agent's full name and registration or eligibility identifier.");
  const docRef = db.collection("documents").doc(instrumentDocumentId);
  const docSnap = await docRef.get();
  const doc = docSnap.data();
  if (!docSnap.exists || doc?.applicationId !== applicationId || doc?.ownerEmail !== client.email || doc?.category !== "authority_instrument") {
    throw new HttpsError("failed-precondition", "The selected authority instrument is not an authority document belonging to this application.");
  }
  const ref = db.collection("filingAuthorities").doc();
  const eventRef = db.collection("applicationEvents").doc();
  await db.runTransaction(async tx => {
    tx.create(ref, {
      applicationId, reference: app.data()?.reference || applicationId, ownerEmail: client.email,
      requestedBy: client.uid, level, scope: [...new Set(scope)], status: "pending_review",
      instrumentDocumentId, actingThroughAgent, agentName: agentName || null,
      agentRegistration: agentRegistration || null, appointmentInstrumentVerified: false,
      specialPowerOfAttorneyVerified: false, agentEligibilityVerified: false,
      createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()
    });
    tx.create(eventRef, {
      applicationId, reference: app.data()?.reference || applicationId,
      eventType: "filing_authority_requested", actorType: "client", actorUid: client.uid,
      description: "Client submitted an authority request for verification.",
      publicDescription: `A Level ${level} authority request was submitted for verification. No filing authority is active yet.`,
      createdAt: FieldValue.serverTimestamp()
    });
  });
  return { success: true, authorityId: ref.id, status: "pending_review" };
});

export const reviewFilingAuthority = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, ["super_admin", "desk_manager", "registration_officer"]);
  const data = request.data as Record<string, unknown>;
  const authorityId = typeof data.authorityId === "string" ? data.authorityId : "";
  const status = typeof data.status === "string" ? data.status : "";
  const note = typeof data.note === "string" ? data.note.trim().slice(0, 1500) : "";
  const appointmentInstrumentVerified = data.appointmentInstrumentVerified === true;
  const specialPowerOfAttorneyVerified = data.specialPowerOfAttorneyVerified === true;
  const agentEligibilityVerified = data.agentEligibilityVerified === true;
  const expiryInput = typeof data.expiresAt === "string" && data.expiresAt ? new Date(data.expiresAt) : null;
  if (expiryInput && !Number.isFinite(expiryInput.getTime())) throw new HttpsError("invalid-argument", "Authority expiry date is invalid.");
  if (status === "verified" && expiryInput && expiryInput.getTime() <= Date.now()) throw new HttpsError("failed-precondition", "An authority cannot be verified with an expiry date in the past.");
  if (!/^[A-Za-z0-9]{10,40}$/.test(authorityId)) throw new HttpsError("invalid-argument", "Invalid authority request.");
  if (!authorityStatuses.includes(status as typeof authorityStatuses[number])) throw new HttpsError("invalid-argument", "Choose a valid authority status.");
  if (["rejected", "revoked"].includes(status) && note.length < 5) throw new HttpsError("invalid-argument", "Provide a reason for rejection or revocation.");
  const ref = db.collection("filingAuthorities").doc(authorityId);
  const eventRef = db.collection("applicationEvents").doc();
  const auditRef = db.collection("auditLogs").doc();
  let verifiedRecord: Record<string, any> | null = null;
  await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError("not-found", "Authority request not found.");
    const record = snap.data()!;
    verifiedRecord = record;
    if (status === "verified") {
      if (record.level === 2 && (!appointmentInstrumentVerified || !agentEligibilityVerified)) throw new HttpsError("failed-precondition", "Level 2 requires verification of the prescribed appointment instrument and agent eligibility.");
      if (record.level === 3 && !specialPowerOfAttorneyVerified) throw new HttpsError("failed-precondition", "Level 3 requires verification of the transaction-specific Special Power of Attorney.");
      if (record.actingThroughAgent && !agentEligibilityVerified) throw new HttpsError("failed-precondition", "Agent eligibility must be verified before authority can be activated.");
      const instrument = await tx.get(db.collection("documents").doc(String(record.instrumentDocumentId || "")));
      if (!instrument.exists || instrument.data()?.status !== "approved") throw new HttpsError("failed-precondition", "The authority instrument document must first be approved by the document review desk.");
    }
    const update = {
      status, reviewNote: note || null, appointmentInstrumentVerified,
      specialPowerOfAttorneyVerified, agentEligibilityVerified,
      ...(expiryInput ? { expiresAt: expiryInput } : {}),
      reviewedBy: request.auth!.uid, reviewedRole: role,
      reviewedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()
    };
    tx.update(ref, update);
    tx.create(eventRef, {
      applicationId: record.applicationId, reference: record.reference,
      eventType: "filing_authority_reviewed", actorType: "staff", actorUid: request.auth!.uid,
      description: `Authority request ${authorityId} status changed to ${status}. ${note}`.trim(),
      publicDescription: status === "verified" ? `Your Level ${record.level} authority instrument has been verified for the recorded scope.` :
        status === "rejected" ? `Your authority request was not accepted. Staff note: ${note}` :
          status === "revoked" ? `Your authority has been revoked. Staff note: ${note}` :
            status === "expired" ? "Your authority has been marked expired." : "Your authority request remains under review.",
      createdAt: FieldValue.serverTimestamp()
    });
    tx.create(auditRef, {
      action: "filing_authority_reviewed", targetType: "filing_authority", targetId: authorityId,
      actorUid: request.auth!.uid, actorRole: role, changes: {
        status, note, appointmentInstrumentVerified,
        specialPowerOfAttorneyVerified, agentEligibilityVerified, expiresAt: expiryInput?.toISOString() || null, applicationId: record.applicationId
      },
      createdAt: FieldValue.serverTimestamp()
    });
  });
  if (status === "verified" && verifiedRecord) {
    const rec = verifiedRecord as Record<string, any>;
    await evaluateWorkflowRulesForEvent("authority_verified", {
      applicationId: String(rec.applicationId || ""),
      reference: String(rec.reference || rec.applicationId || ""),
      serviceId: Array.isArray(rec.scope) && rec.scope.length ? String(rec.scope[0]) : "*",
      serviceTitle: "Filing Authority Verified"
    });
  }
  return { success: true, status };
});

export const assessApplicationFilingAuthority = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  await requireStaff(request.auth?.uid, ["super_admin", "desk_manager", "registration_officer"]);
  const data = request.data as Record<string, unknown>;
  const applicationId = typeof data.applicationId === "string" ? data.applicationId : "";
  const requiredScope = typeof data.requiredScope === "string" ? data.requiredScope : "";
  if (!/^[A-Za-z0-9]{10,40}$/.test(applicationId) || !authorityScopes.includes(requiredScope)) throw new HttpsError("invalid-argument", "Application or filing scope is invalid.");
  const records = await db.collection("filingAuthorities").where("applicationId", "==", applicationId).where("status", "==", "verified").get();
  const now = Date.now();
  const valid = records.docs.find(s => {
    const r = s.data();
    const expiry = r.expiresAt?.toDate?.()?.getTime?.();
    if (typeof expiry === "number" && expiry <= now) return false;
    if (!Array.isArray(r.scope) || !r.scope.includes(requiredScope) || r.level === 1) return false;
    if (r.level === 2 && (!r.appointmentInstrumentVerified || !r.agentEligibilityVerified)) return false;
    if (r.level === 3 && !r.specialPowerOfAttorneyVerified) return false;
    if (r.actingThroughAgent && !r.agentEligibilityVerified) return false;
    return true;
  });
  const result = valid ? { allowed: true, authorityId: valid.id, level: valid.data().level, reason: "Verified authority covers this filing scope." }
    : { allowed: false, reason: "No current, verified Level 2 or Level 3 authority covers this filing scope. Do not submit or represent the client until the required authority is verified." };
  await db.collection("auditLogs").add({
    action: "filing_authority_assessed", targetType: "application", targetId: applicationId,
    actorUid: request.auth!.uid, changes: { requiredScope, allowed: result.allowed, authorityId: "authorityId" in result ? result.authorityId : null },
    createdAt: FieldValue.serverTimestamp()
  });
  return result;
});


// Phase 6 — recorded client consent and notification delivery.
const sendgridApiKey = defineSecret("SENDGRID_API_KEY");
const sendgridFromEmail = defineString("SENDGRID_FROM_EMAIL");
const metaWhatsAppToken = defineSecret("META_WHATSAPP_TOKEN");
const metaPhoneNumberId = defineString("META_WHATSAPP_PHONE_NUMBER_ID");
const metaWhatsAppTemplate = defineString("META_WHATSAPP_TEMPLATE", { default: "ume_application_update" });
const metaWhatsAppLanguage = defineString("META_WHATSAPP_LANGUAGE", { default: "en" });
const smsApiKey = defineSecret("SMS_API_KEY");
const smsProvider = defineString("SMS_PROVIDER", { default: "termii" });
const smsSenderId = defineString("SMS_SENDER_ID", { default: "ONEUME" });
const smsApiUrl = defineString("SMS_API_URL", { default: "" });

export const signApplicationConsent = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const client = requireVerifiedClient(request);
  const data = request.data as Record<string, unknown>;
  const applicationId = typeof data.applicationId === "string" ? data.applicationId : "";
  const purpose = typeof data.purpose === "string" ? data.purpose.trim().slice(0, 100) : "";
  const signerName = typeof data.signerName === "string" ? data.signerName.trim().replace(/\s+/g, " ").slice(0, 160) : "";
  const consentText = typeof data.consentText === "string" ? data.consentText.trim().slice(0, 2000) : "";
  if (!purpose || !signerName || signerName.length < 3 || !consentText || data.confirmed !== true) {
    throw new HttpsError("invalid-argument", "Enter your full name and confirm the consent statement.");
  }
  const app = await getOwnedApplication(applicationId, client.email);
  const ip = request.rawRequest.ip || "unknown";
  const ipHash = createHash("sha256").update(ip).digest("hex").slice(0, 32);
  const ref = db.collection("applicationConsents").doc();
  const eventRef = db.collection("applicationEvents").doc();
  await db.runTransaction(async tx => {
    tx.create(ref, {
      applicationId, reference: app.data()?.reference || applicationId, ownerUid: client.uid,
      ownerEmail: client.email, signerName, purpose, consentText, consentVersion: "2026-12-11-v1",
      signatureMethod: "typed_name_and_explicit_confirmation", ipHash, userAgent: String(request.rawRequest.headers["user-agent"] || "").slice(0, 300),
      signedAt: FieldValue.serverTimestamp()
    });
    tx.create(eventRef, {
      applicationId, reference: app.data()?.reference || applicationId,
      eventType: "client_consent_signed", actorType: "client", actorUid: client.uid,
      description: `Client recorded consent: ${purpose}.`,
      publicDescription: `Your consent for ${purpose} was recorded on the client portal.`, createdAt: FieldValue.serverTimestamp()
    });
  });
  return { success: true, consentId: ref.id };
});

export const saveNotificationPreferences = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const client = requireVerifiedClient(request);
  const prefs = sanitizeNotificationPreferencesInput(request.data);
  await db.collection("notificationPreferences").doc(client.uid).set({
    uid: client.uid, email: client.email,
    ...prefs, updatedAt: FieldValue.serverTimestamp()
  }, { merge: true });
  return { success: true };
});

async function attemptSingleChannelSend(params: {
  channel: "email" | "whatsapp" | "sms";
  email?: string;
  phone?: string;
  reference: string;
  message: string;
}): Promise<{ ok: boolean; providerStatus?: number; error?: string }> {
  if (params.channel === "email") {
    if (!params.email || !sendgridApiKey.value() || !sendgridFromEmail.value()) {
      return { ok: false, error: "SendGrid email provider is not configured." };
    }
    const response = await fetch("https://api.sendgrid.com/v3/mail/send", {
      method: "POST",
      headers: { Authorization: `Bearer ${sendgridApiKey.value()}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        personalizations: [{ to: [{ email: params.email }] }],
        from: { email: sendgridFromEmail.value() },
        subject: `ONE UME application update — ${params.reference}`,
        content: [{ type: "text/plain", value: `Hello,\n\n${params.message}\n\nApplication reference: ${params.reference}\n\nSign in to your secure ONE UME client portal for details.\n\nONE UNIVERSAL MARKETS` }]
      })
    });
    return { ok: response.ok, providerStatus: response.status, ...(response.ok ? {} : { error: `HTTP ${response.status}` }) };
  }

  if (params.channel === "whatsapp") {
    if (!params.phone || !metaWhatsAppToken.value() || !metaPhoneNumberId.value()) {
      return { ok: false, error: "Meta WhatsApp Cloud API is not configured." };
    }
    const response = await fetch(`https://graph.facebook.com/v21.0/${metaPhoneNumberId.value()}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${metaWhatsAppToken.value()}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: params.phone,
        type: "template",
        template: {
          name: metaWhatsAppTemplate.value(),
          language: { code: metaWhatsAppLanguage.value() },
          components: [{ type: "body", parameters: [{ type: "text", text: params.reference }, { type: "text", text: params.message }] }]
        }
      })
    });
    return { ok: response.ok, providerStatus: response.status, ...(response.ok ? {} : { error: `HTTP ${response.status}` }) };
  }

  if (!params.phone || !smsApiKey.value()) {
    return { ok: false, error: "SMS provider API key is not configured." };
  }
  const req = buildSmsRequest({
    provider: smsProvider.value(),
    apiKey: smsApiKey.value(),
    senderId: smsSenderId.value(),
    to: params.phone,
    message: `ONE UME (${params.reference}): ${params.message}`,
    customWebhookUrl: smsApiUrl.value() || undefined
  });
  const response = await fetch(req.url, { method: "POST", headers: req.headers, body: req.body });
  return { ok: response.ok, providerStatus: response.status, ...(response.ok ? {} : { error: `HTTP ${response.status}` }) };
}

export const deliverApplicationEventNotifications = onDocumentCreated({
  document: "applicationEvents/{eventId}", region: "europe-west1", secrets: [sendgridApiKey, metaWhatsAppToken, smsApiKey]
}, async event => {
  const eventData = event.data?.data();
  if (!eventData?.applicationId || (eventData.actorType === "client" && eventData.eventType === "client_consent_signed")) return;
  const appSnap = await db.collection("applications").doc(String(eventData.applicationId)).get();
  if (!appSnap.exists) return;
  const app = appSnap.data()!;
  const email = String(app.answers?.email || "").trim().toLowerCase();
  const prefSnap = await db.collection("notificationPreferences").where("email", "==", email).limit(1).get();
  const prefs = prefSnap.empty ? null : prefSnap.docs[0].data();
  const reference = String(eventData.reference || app.reference || "Your application");
  const message = String(eventData.publicDescription || "There is an update to your ONE UME application.").slice(0, 500);
  const deliveries = db.collection("notificationDeliveries");

  const channels: Array<{ channel: "email" | "whatsapp" | "sms"; enabled: boolean; dest: string }> = [
    { channel: "email", enabled: prefs?.emailEnabled === true && Boolean(email) && Boolean(sendgridApiKey.value()) && Boolean(sendgridFromEmail.value()), dest: email },
    { channel: "whatsapp", enabled: prefs?.whatsappEnabled === true && Boolean(prefs?.phone) && Boolean(metaWhatsAppToken.value()) && Boolean(metaPhoneNumberId.value()), dest: String(prefs?.phone || "") },
    { channel: "sms", enabled: prefs?.smsEnabled === true && Boolean(prefs?.phone) && Boolean(smsApiKey.value()), dest: String(prefs?.phone || "") }
  ];

  for (const item of channels) {
    if (!item.enabled) continue;
    const destHash = createHash("sha256").update(item.dest).digest("hex").slice(0, 24);
    try {
      const res = await attemptSingleChannelSend({
        channel: item.channel,
        email,
        phone: String(prefs?.phone || ""),
        reference,
        message
      });
      await deliveries.add({
        eventId: event.id,
        applicationId: String(eventData.applicationId),
        reference,
        channel: item.channel,
        destinationHash: destHash,
        status: res.ok ? "sent" : "failed",
        providerStatus: res.providerStatus || null,
        error: res.error || null,
        retryCount: 0,
        maxRetries: 3,
        nextRetryAtMs: res.ok ? null : Date.now() + computeRetryBackoffMinutes(0) * 60000,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      });
    } catch (error) {
      await deliveries.add({
        eventId: event.id,
        applicationId: String(eventData.applicationId),
        reference,
        channel: item.channel,
        destinationHash: destHash,
        status: "failed",
        error: String(error).slice(0, 300),
        retryCount: 0,
        maxRetries: 3,
        nextRetryAtMs: Date.now() + computeRetryBackoffMinutes(0) * 60000,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      });
    }
  }
});

export const sendDailyClientReminders = onSchedule({ schedule: "every day 09:00", timeZone: "Africa/Lagos", region: "europe-west1" }, async () => {
  const now = Date.now();
  const dayKey = new Date().toISOString().slice(0, 10);
  const horizon = new Date(now + 7 * 24 * 60 * 60 * 1000);
  const expiring = await db.collection("filingAuthorities").where("status", "==", "verified").where("expiresAt", ">", new Date(now)).where("expiresAt", "<=", horizon).limit(100).get();
  for (const authority of expiring.docs) {
    const data = authority.data();
    const ref = db.collection("applicationEvents").doc(`authority-expiry-${authority.id}-${dayKey}`);
    await db.runTransaction(async tx => {
      if ((await tx.get(ref)).exists) return;
      tx.create(ref, {
        applicationId: data.applicationId, reference: data.reference || data.applicationId,
        eventType: "authority_expiry_reminder", actorType: "system", description: "Automated authority expiry reminder.",
        publicDescription: "A verified filing authority is due to expire within seven days. Please contact the desk if further assistance is required.", createdAt: FieldValue.serverTimestamp()
      });
    });
  }
  const stale = await db.collection("applications").where("status", "==", "awaiting_client").limit(100).get();
  for (const app of stale.docs) {
    const data = app.data();
    const updated = data.updatedAt?.toDate?.()?.getTime?.() || data.createdAt?.toDate?.()?.getTime?.() || now;
    if (now - updated < 3 * 24 * 60 * 60 * 1000) continue;
    const ref = db.collection("applicationEvents").doc(`client-action-reminder-${app.id}-${dayKey}`);
    await db.runTransaction(async tx => {
      if ((await tx.get(ref)).exists) return;
      tx.create(ref, {
        applicationId: app.id, reference: data.reference || app.id, eventType: "client_action_reminder", actorType: "system",
        description: "Automated client action reminder.", publicDescription: "Your application is awaiting information or documents from you. Please sign in to your client portal to review the next steps.", createdAt: FieldValue.serverTimestamp()
      });
    });
  }
  const unpaidInvoices = await db.collection("invoices").where("balanceKobo", ">", 0).limit(100).get();
  for (const invDoc of unpaidInvoices.docs) {
    const inv = invDoc.data();
    if (inv.status === "void" || inv.status === "refunded") continue;
    const dueStr = inv.dueDate?.toDate ? inv.dueDate.toDate().toISOString().slice(0, 10) : typeof inv.dueDate === "string" ? inv.dueDate.slice(0, 10) : "";
    const kind = classifyInvoiceReminder(dueStr, Number(inv.balanceKobo || 0), dayKey);
    if (kind === "none") continue;
    const ref = db.collection("applicationEvents").doc(`invoice-reminder-${invDoc.id}-${dayKey}`);
    await db.runTransaction(async tx => {
      if ((await tx.get(ref)).exists) return;
      tx.create(ref, {
        applicationId: inv.applicationId,
        reference: inv.applicationReference || inv.applicationId,
        eventType: "invoice_payment_reminder",
        actorType: "system",
        description: `Automated ${kind} invoice reminder for ${inv.invoiceNumber}.`,
        publicDescription: kind === "overdue"
          ? `Invoice ${inv.invoiceNumber} has an overdue balance. Please sign in to your client portal to review or complete payment.`
          : `Invoice ${inv.invoiceNumber} is due shortly (${dueStr}). Please sign in to your client portal to review.`,
        createdAt: FieldValue.serverTimestamp()
      });
    });
  }
});

export const retryFailedNotifications = onSchedule({
  schedule: "every 30 minutes", region: "europe-west1", secrets: [sendgridApiKey, metaWhatsAppToken, smsApiKey]
}, async () => {
  const now = Date.now();
  const failedSnap = await db.collection("notificationDeliveries").where("status", "==", "failed").limit(60).get();
  for (const d of failedSnap.docs) {
    const row = d.data();
    const retryCount = Number(row.retryCount || 0);
    const maxRetries = Number(row.maxRetries || 3);
    if (retryCount >= maxRetries) {
      await d.ref.update({ status: "exhausted", updatedAt: FieldValue.serverTimestamp() });
      continue;
    }
    if (row.nextRetryAtMs && Number(row.nextRetryAtMs) > now) continue;
    if (!row.applicationId || !row.eventId) continue;

    const [appSnap, eventSnap] = await Promise.all([
      db.collection("applications").doc(String(row.applicationId)).get(),
      db.collection("applicationEvents").doc(String(row.eventId)).get()
    ]);
    if (!appSnap.exists || !eventSnap.exists) {
      await d.ref.update({ status: "exhausted", error: "Source application or event missing.", updatedAt: FieldValue.serverTimestamp() });
      continue;
    }
    const email = String(appSnap.data()?.answers?.email || "").trim().toLowerCase();
    const prefSnap = await db.collection("notificationPreferences").where("email", "==", email).limit(1).get();
    const prefs = prefSnap.empty ? null : prefSnap.docs[0].data();
    const message = String(eventSnap.data()?.publicDescription || "Update to your ONE UME application.").slice(0, 500);

    try {
      const res = await attemptSingleChannelSend({
        channel: row.channel,
        email,
        phone: String(prefs?.phone || ""),
        reference: String(row.reference || appSnap.data()?.reference || ""),
        message
      });
      const nextRetry = retryCount + 1;
      await d.ref.update({
        status: res.ok ? "sent" : nextRetry >= maxRetries ? "exhausted" : "failed",
        retryCount: nextRetry,
        providerStatus: res.providerStatus || null,
        error: res.error || null,
        nextRetryAtMs: res.ok || nextRetry >= maxRetries ? null : now + computeRetryBackoffMinutes(nextRetry) * 60000,
        updatedAt: FieldValue.serverTimestamp()
      });
    } catch (err) {
      const nextRetry = retryCount + 1;
      await d.ref.update({
        status: nextRetry >= maxRetries ? "exhausted" : "failed",
        retryCount: nextRetry,
        error: String(err).slice(0, 300),
        nextRetryAtMs: nextRetry >= maxRetries ? null : now + computeRetryBackoffMinutes(nextRetry) * 60000,
        updatedAt: FieldValue.serverTimestamp()
      });
    }
  }
});


// Phase 7 — invoice management and Paystack payments.
const paystackSecret = defineSecret("PAYSTACK_SECRET_KEY");
const paystackCallbackUrl = defineString("PAYSTACK_CALLBACK_URL");
const invoiceCategories = ["government_fee", "professional_fee", "third_party_charge", "other_expense", "tax"] as const;
const invoiceStatuses = ["issued", "part_paid", "paid", "overdue", "void", "refund_pending", "refunded"] as const;
type InvoiceCategory = typeof invoiceCategories[number];

function paystackHeaders() { return { Authorization: `Bearer ${paystackSecret.value()}`, "Content-Type": "application/json" }; }
function toKobo(naira: number) { return Math.round(naira * 100); }

export const createInvoice = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, ["super_admin", "desk_manager", "finance_officer"]);
  const data = request.data as Record<string, unknown>;
  const applicationId = typeof data.applicationId === "string" ? data.applicationId : "";
  if (!/^[A-Za-z0-9]{10,40}$/.test(applicationId)) throw new HttpsError("invalid-argument", "Choose a valid application.");
  if (!Array.isArray(data.items) || data.items.length < 1 || data.items.length > 30) throw new HttpsError("invalid-argument", "Add between 1 and 30 invoice line items.");
  const appRef = db.collection("applications").doc(applicationId);
  const appSnap = await appRef.get();
  if (!appSnap.exists) throw new HttpsError("not-found", "Application not found.");
  const app = appSnap.data()!;
  const clientEmail = String(app.answers?.email || "").trim().toLowerCase();
  if (!clientEmail) throw new HttpsError("failed-precondition", "Application has no client email address.");
  const items = data.items.map((raw: unknown) => {
    if (!raw || typeof raw !== "object") throw new HttpsError("invalid-argument", "An invoice line is invalid.");
    const item = raw as Record<string, unknown>;
    const description = typeof item.description === "string" ? item.description.trim().slice(0, 180) : "";
    const categoryRaw = typeof item.category === "string" ? item.category : "";
    const amount = Number(item.amount);
    if (!description || !invoiceCategories.includes(categoryRaw as InvoiceCategory) || !Number.isFinite(amount) || amount <= 0 || amount > 100000000) throw new HttpsError("invalid-argument", "Each line needs a description, valid fee category and positive amount.");
    const category = categoryRaw as InvoiceCategory;
    return { description, category, amountNaira: Math.round(amount * 100) / 100, amountKobo: toKobo(amount) };
  });
  const amountKobo = items.reduce((sum, item) => sum + item.amountKobo, 0);
  if (!Number.isSafeInteger(amountKobo) || amountKobo <= 0) throw new HttpsError("invalid-argument", "Invoice total is invalid.");
  const dueDateInput = typeof data.dueDate === "string" ? data.dueDate : "";
  const dueDate = dueDateInput && /^\d{4}-\d{2}-\d{2}$/.test(dueDateInput) ? new Date(`${dueDateInput}T23:59:59.000Z`) : null;
  if (dueDateInput && (!dueDate || Number.isNaN(dueDate.getTime()) || dueDate.toISOString().slice(0, 10) !== dueDateInput)) throw new HttpsError("invalid-argument", "Due date is invalid.");
  const invoiceRef = db.collection("invoices").doc();
  const invoiceNumber = `UME-INV-${new Date().getFullYear()}-${invoiceRef.id.slice(0, 8).toUpperCase()}`;
  const breakdown = Object.fromEntries(invoiceCategories.map(category => [category, items.filter(item => item.category === category).reduce((sum, item) => sum + item.amountKobo, 0)]));
  await invoiceRef.set({ invoiceNumber, applicationId, applicationReference: String(app.reference || applicationId), serviceTitle: String(app.serviceTitle || "Regulatory service"), clientEmail, clientName: String(app.answers?.contactName || app.answers?.businessName || "Client"), businessName: String(app.answers?.businessName || ""), items, breakdown, amountKobo, amountPaidKobo: 0, balanceKobo: amountKobo, currency: "NGN", status: "issued", dueDate: dueDate, createdAt: FieldValue.serverTimestamp(), createdBy: request.auth!.uid, createdByRole: role, updatedAt: FieldValue.serverTimestamp() });
  const eventRef = db.collection("applicationEvents").doc();
  const auditRef = db.collection("auditLogs").doc();
  await db.runTransaction(async tx => {
    tx.create(eventRef, { applicationId, reference: app.reference || applicationId, eventType: "invoice_issued", actorType: "staff", actorUid: request.auth!.uid, description: `Invoice ${invoiceNumber} issued for ₦${(amountKobo / 100).toLocaleString("en-NG", { minimumFractionDigits: 2 })}.`, publicDescription: `An invoice (${invoiceNumber}) has been issued. Please sign in to your client portal to review and pay.`, createdAt: FieldValue.serverTimestamp() });
    tx.create(auditRef, { action: "invoice_created", targetType: "invoice", targetId: invoiceRef.id, actorUid: request.auth!.uid, actorRole: role, changes: { invoiceNumber, applicationId, amountKobo, breakdown }, createdAt: FieldValue.serverTimestamp() });
  });
  return { invoiceId: invoiceRef.id, invoiceNumber, amountKobo };
});

export const listClientInvoices = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const client = requireVerifiedClient(request);
  const snap = await db.collection("invoices").where("clientEmail", "==", client.email).orderBy("createdAt", "desc").limit(50).get();
  const invoices = await Promise.all(snap.docs.map(async d => { const x = d.data(); const payments = await db.collection("payments").where("invoiceId", "==", d.id).orderBy("paidAt", "desc").limit(30).get(); const balance = Number(x.balanceKobo || 0); const due = x.dueDate?.toDate?.() || null; const status = balance > 0 && due && due.getTime() < Date.now() && x.status === "issued" ? "overdue" : String(x.status || "issued"); return { id: d.id, invoiceNumber: x.invoiceNumber, applicationId: x.applicationId, applicationReference: x.applicationReference, serviceTitle: x.serviceTitle, items: x.items, breakdown: x.breakdown, amountKobo: x.amountKobo, amountPaidKobo: x.amountPaidKobo || 0, balanceKobo: x.balanceKobo, currency: x.currency, status, dueDate: due?.toISOString?.() || null, createdAt: x.createdAt?.toDate?.().toISOString?.() || null, payments: payments.docs.map(p => ({ reference: p.data().reference, amountKobo: p.data().amountKobo, paidAt: p.data().paidAt?.toDate?.().toISOString?.() || null, status: p.data().status })) }; }));
  return { invoices };
});

export const initializeInvoicePayment = onCall({ enforceAppCheck: true, region: "europe-west1", secrets: [paystackSecret] }, async request => {
  const client = requireVerifiedClient(request);
  await enforceEndpointRateLimit("initializeInvoicePayment", client.uid);
  const invoiceId = typeof request.data?.invoiceId === "string" ? request.data.invoiceId : "";
  if (!/^[A-Za-z0-9]{10,40}$/.test(invoiceId)) throw new HttpsError("invalid-argument", "Invoice is invalid.");
  const invoiceRef = db.collection("invoices").doc(invoiceId);
  const invoiceSnap = await invoiceRef.get();
  if (!invoiceSnap.exists) throw new HttpsError("not-found", "Invoice not found.");
  const invoice = invoiceSnap.data()!;
  if (invoice.clientEmail !== client.email) throw new HttpsError("permission-denied", "This invoice does not belong to your account.");
  const balance = Number(invoice.balanceKobo || 0);
  if (!Number.isSafeInteger(balance) || balance <= 0 || invoice.status === "void" || invoice.status === "refunded" || invoice.status === "refund_pending") throw new HttpsError("failed-precondition", "There is no payable balance on this invoice.");
  const paymentRef = db.collection("paymentAttempts").doc();
  const reference = `UME-${Date.now()}-${randomBytes(5).toString("hex").toUpperCase()}`;
  const response = await fetch("https://api.paystack.co/transaction/initialize", { method: "POST", headers: paystackHeaders(), body: JSON.stringify({ email: client.email, amount: balance, currency: "NGN", reference, callback_url: paystackCallbackUrl.value(), metadata: { invoiceId, invoiceNumber: invoice.invoiceNumber, applicationReference: invoice.applicationReference, paymentAttemptId: paymentRef.id, custom_fields: [{ display_name: "Invoice", variable_name: "invoice_number", value: String(invoice.invoiceNumber) }] } }) });
  const result = await response.json() as { status?: boolean; message?: string; data?: { authorization_url?: string; access_code?: string; reference?: string } };
  if (!response.ok || result.status !== true || !result.data?.authorization_url) throw new HttpsError("unavailable", result.message || "Paystack could not initialize this payment. Please try again.");
  await paymentRef.set({ invoiceId, clientUid: client.uid, clientEmail: client.email, reference, amountKobo: balance, currency: "NGN", status: "initialized", provider: "paystack", createdAt: FieldValue.serverTimestamp() });
  await db.collection("auditLogs").add({ action: "payment_initialized", targetType: "invoice", targetId: invoiceId, actorUid: client.uid, actorRole: "client", changes: { reference, amountKobo: balance }, createdAt: FieldValue.serverTimestamp() });
  return { authorizationUrl: result.data.authorization_url, reference };
});

export const paystackWebhook = onRequest({ region: "europe-west1", secrets: [paystackSecret] }, async (req, res) => {
  if (req.method !== "POST") { res.status(405).send("Method not allowed"); return; }
  const signature = String(req.headers["x-paystack-signature"] || "");
  const expected = createHmac("sha512", paystackSecret.value()).update(req.rawBody).digest("hex");
  const sigA = Buffer.from(signature); const sigB = Buffer.from(expected);
  if (sigA.length !== sigB.length || !timingSafeEqual(sigA, sigB)) { res.status(401).send("Invalid signature"); return; }
  const event = req.body as Record<string, any>;
  if (event.event !== "charge.success" || !event.data?.reference) { res.status(200).send("Ignored"); return; }
  const reference = String(event.data.reference);
  try {
    const verifyResponse = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, { headers: paystackHeaders() });
    const verified = await verifyResponse.json() as { status?: boolean; data?: { status?: string; reference?: string; amount?: number; currency?: string; metadata?: { invoiceId?: string }; customer?: { email?: string } } };
    if (!verifyResponse.ok || verified.status !== true || verified.data?.status !== "success" || verified.data.reference !== reference || verified.data.currency !== "NGN") { res.status(200).send("Payment not verified"); return; }
    const invoiceId = String(verified.data.metadata?.invoiceId || "");
    if (!/^[A-Za-z0-9]{10,40}$/.test(invoiceId)) { res.status(200).send("Invalid invoice metadata"); return; }
    const invoiceRef = db.collection("invoices").doc(invoiceId);
    const paymentRef = db.collection("payments").doc(reference);
    const attemptQuery = await db.collection("paymentAttempts").where("reference", "==", reference).limit(1).get();
    if (attemptQuery.empty) { res.status(200).send("Unknown payment attempt"); return; }
    const attempt = attemptQuery.docs[0];
    const amountKobo = Number(verified.data.amount || 0);
    await db.runTransaction(async tx => {
      const [invoiceSnap, paymentSnap] = await Promise.all([tx.get(invoiceRef), tx.get(paymentRef)]);
      if (paymentSnap.exists) return;
      if (!invoiceSnap.exists) throw new Error("Invoice missing");
      const invoice = invoiceSnap.data()!;
      if (invoice.clientEmail !== String(verified.data?.customer?.email || "").toLowerCase() || invoiceId !== attempt.data().invoiceId) throw new Error("Payment ownership mismatch");
      if (!Number.isSafeInteger(amountKobo) || amountKobo <= 0 || amountKobo !== Number(attempt.data().amountKobo) || amountKobo > Number(invoice.balanceKobo || 0)) throw new Error("Payment amount mismatch");
      const paid = Number(invoice.amountPaidKobo || 0) + amountKobo;
      const balance = Math.max(0, Number(invoice.amountKobo) - paid);
      tx.create(paymentRef, { invoiceId, reference, amountKobo, currency: "NGN", status: "success", provider: "paystack", paidAt: FieldValue.serverTimestamp(), customerEmail: String(verified.data?.customer?.email || "") });
      tx.update(invoiceRef, { amountPaidKobo: paid, balanceKobo: balance, status: balance === 0 ? "paid" : "part_paid", updatedAt: FieldValue.serverTimestamp(), lastPaymentAt: FieldValue.serverTimestamp() });
      tx.update(attempt.ref, { status: "success", verifiedAt: FieldValue.serverTimestamp(), amountKobo });
      const eventRef = db.collection("applicationEvents").doc();
      tx.create(eventRef, { applicationId: invoice.applicationId, reference: invoice.applicationReference, eventType: "payment_received", actorType: "system", description: `Payment of ₦${(amountKobo / 100).toLocaleString("en-NG", { minimumFractionDigits: 2 })} received against ${invoice.invoiceNumber}.`, publicDescription: `We have received your payment of ₦${(amountKobo / 100).toLocaleString("en-NG", { minimumFractionDigits: 2 })}.`, createdAt: FieldValue.serverTimestamp() });
      const auditRef = db.collection("auditLogs").doc();
      tx.create(auditRef, { action: "payment_verified", targetType: "invoice", targetId: invoiceId, actorUid: "paystack_webhook", actorRole: "system", changes: { reference, amountKobo, balanceKobo: balance }, createdAt: FieldValue.serverTimestamp() });
    });
    res.status(200).send("Accepted");
  } catch (error) { console.error("Paystack webhook processing failed", error); res.status(500).send("Processing failed"); }
});

export const listStaffInvoices = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  await requireStaff(request.auth?.uid, ["super_admin", "desk_manager", "finance_officer", "auditor"]);
  const snap = await db.collection("invoices").orderBy("createdAt", "desc").limit(100).get();
  return { invoices: snap.docs.map(d => { const x = d.data(); return { id: d.id, invoiceNumber: x.invoiceNumber, applicationId: x.applicationId, applicationReference: x.applicationReference, clientEmail: x.clientEmail, clientName: x.clientName, businessName: x.businessName, items: x.items || [], breakdown: x.breakdown || {}, amountKobo: x.amountKobo, amountPaidKobo: x.amountPaidKobo || 0, balanceKobo: x.balanceKobo, status: x.status, dueDate: x.dueDate?.toDate?.().toISOString?.() || null, createdAt: x.createdAt?.toDate?.().toISOString?.() || null }; }) };
});

export const verifyInvoicePayment = onCall({ enforceAppCheck: true, region: "europe-west1", secrets: [paystackSecret] }, async request => {
  const role = await requireStaff(request.auth?.uid, ["super_admin", "desk_manager", "finance_officer", "auditor"]);
  const reference = typeof request.data?.reference === "string" ? request.data.reference.trim() : "";
  if (!/^UME-[A-Za-z0-9-]{8,80}$/.test(reference)) throw new HttpsError("invalid-argument", "Enter a valid Paystack reference.");
  const response = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, { headers: paystackHeaders() });
  const result = await response.json() as { status?: boolean; message?: string; data?: { status?: string; reference?: string; amount?: number; currency?: string; metadata?: { invoiceId?: string } } };
  if (!response.ok || result.status !== true || result.data?.status !== "success") throw new HttpsError("failed-precondition", result.message || "Paystack has not confirmed a successful payment.");
  const payment = await db.collection("payments").doc(reference).get();
  if (!payment.exists) throw new HttpsError("failed-precondition", "The verified payment has not yet been processed by the webhook. Do not manually mark the invoice paid.");
  await db.collection("auditLogs").add({ action: "payment_reconciled", targetType: "payment", targetId: reference, actorUid: request.auth!.uid, actorRole: role, changes: { status: "success", amountKobo: payment.data()?.amountKobo }, createdAt: FieldValue.serverTimestamp() });
  return { success: true, reference, amountKobo: payment.data()?.amountKobo };
});


export const requestPaystackRefund = onCall({ enforceAppCheck: true, region: "europe-west1", secrets: [paystackSecret] }, async request => {
  const role = await requireStaff(request.auth?.uid, ["super_admin", "desk_manager", "finance_officer"]);
  const reference = typeof request.data?.reference === "string" ? request.data.reference.trim() : "";
  const reason = typeof request.data?.reason === "string" ? request.data.reason.trim().slice(0, 500) : "";
  if (!/^UME-[A-Za-z0-9-]{8,80}$/.test(reference) || reason.length < 5) throw new HttpsError("invalid-argument", "Provide a valid payment reference and a refund reason.");
  const paymentSnap = await db.collection("payments").doc(reference).get();
  if (!paymentSnap.exists || paymentSnap.data()?.status !== "success") throw new HttpsError("not-found", "A verified successful payment was not found for this reference.");
  const payment = paymentSnap.data()!;
  const existing = await db.collection("refundRequests").where("paymentReference", "==", reference).where("status", "in", ["pending", "processing", "processed"]).limit(1).get();
  if (!existing.empty) throw new HttpsError("already-exists", "A refund request already exists for this payment.");
  const response = await fetch("https://api.paystack.co/refund", { method: "POST", headers: paystackHeaders(), body: JSON.stringify({ transaction: reference, amount: Number(payment.amountKobo), customer_note: reason, merchant_note: `ONE UME refund requested by ${request.auth!.uid}` }) });
  const result = await response.json() as { status?: boolean; message?: string; data?: { id?: number; status?: string; reference?: string } };
  if (!response.ok || result.status !== true) throw new HttpsError("failed-precondition", result.message || "Paystack did not accept the refund request.");
  const refundRef = db.collection("refundRequests").doc();
  await refundRef.set({ paymentReference: reference, invoiceId: payment.invoiceId, amountKobo: payment.amountKobo, reason, status: "pending", provider: "paystack", providerRefundId: result.data?.id || null, providerStatus: result.data?.status || "pending", requestedBy: request.auth!.uid, requestedAt: FieldValue.serverTimestamp() });
  await db.collection("invoices").doc(String(payment.invoiceId)).update({ status: "refund_pending", updatedAt: FieldValue.serverTimestamp() });
  await db.collection("auditLogs").add({ action: "refund_requested", targetType: "payment", targetId: reference, actorUid: request.auth!.uid, actorRole: role, changes: { refundId: refundRef.id, amountKobo: payment.amountKobo, reason }, createdAt: FieldValue.serverTimestamp() });
  return { success: true, refundId: refundRef.id, status: "pending" };
});


// Phase 8 — operational accounting, expense controls and finance reporting.
const expenseCategories = ["operations", "marketing", "professional_services", "transport", "technology", "office", "bank_charges", "tax", "other"] as const;

export const createFinanceExpense = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, ["super_admin", "desk_manager", "finance_officer"]);
  const data = request.data as Record<string, unknown>;
  const description = typeof data.description === "string" ? data.description.trim().slice(0, 180) : "";
  const category = typeof data.category === "string" ? data.category : "";
  const vendor = typeof data.vendor === "string" ? data.vendor.trim().slice(0, 120) : "";
  const reference = typeof data.reference === "string" ? data.reference.trim().slice(0, 100) : "";
  const amountNaira = Number(data.amountNaira);
  const expenseDateInput = typeof data.expenseDate === "string" ? data.expenseDate : "";
  if (!description || !expenseCategories.includes(category as typeof expenseCategories[number]) || !Number.isFinite(amountNaira) || amountNaira <= 0 || amountNaira > 100000000) {
    throw new HttpsError("invalid-argument", "Provide a description, valid expense category and positive amount.");
  }
  const expenseDateValue = new Date(`${expenseDateInput}T12:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expenseDateInput) || Number.isNaN(expenseDateValue.getTime()) || expenseDateValue.toISOString().slice(0, 10) !== expenseDateInput) {
    throw new HttpsError("invalid-argument", "Choose a valid expense date.");
  }
  const amountKobo = toKobo(amountNaira);
  if (!Number.isSafeInteger(amountKobo) || amountKobo <= 0) throw new HttpsError("invalid-argument", "Expense amount is invalid.");
  const ref = db.collection("expenses").doc();
  await ref.set({ description, category, vendor, reference, amountKobo, currency: "NGN", expenseDate: expenseDateValue, status: "recorded", createdBy: request.auth!.uid, createdByRole: role, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
  await db.collection("auditLogs").add({ action: "expense_created", targetType: "expense", targetId: ref.id, actorUid: request.auth!.uid, actorRole: role, changes: { description, category, amountKobo, vendor, reference }, createdAt: FieldValue.serverTimestamp() });
  return { expenseId: ref.id, amountKobo };
});

export const listFinanceReports = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  await requireStaff(request.auth?.uid, ["super_admin", "desk_manager", "finance_officer", "auditor"]);
  const startInput = typeof request.data?.startDate === "string" ? request.data.startDate : "";
  const endInput = typeof request.data?.endDate === "string" ? request.data.endDate : "";
  const validDate = (v: string) => !v || (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(`${v}T00:00:00.000Z`).getTime()));
  if (!validDate(startInput) || !validDate(endInput) || (startInput && endInput && startInput > endInput)) throw new HttpsError("invalid-argument", "The reporting date range is invalid.");
  const start = startInput ? new Date(`${startInput}T00:00:00.000Z`) : new Date(Date.now() - 365 * 86400000);
  const end = endInput ? new Date(`${endInput}T23:59:59.999Z`) : new Date();
  const [invoiceSnap, paymentSnap, expenseSnap, refundSnap] = await Promise.all([
    db.collection("invoices").where("createdAt", ">=", start).where("createdAt", "<=", end).orderBy("createdAt", "desc").limit(500).get(),
    db.collection("payments").where("paidAt", ">=", start).where("paidAt", "<=", end).orderBy("paidAt", "desc").limit(500).get(),
    db.collection("expenses").where("expenseDate", ">=", start).where("expenseDate", "<=", end).orderBy("expenseDate", "desc").limit(500).get(),
    db.collection("refundRequests").where("requestedAt", ">=", start).where("requestedAt", "<=", end).orderBy("requestedAt", "desc").limit(300).get()
  ]);
  const invoices = invoiceSnap.docs.map(d => { const x = d.data(); return { id: d.id, invoiceNumber: x.invoiceNumber, applicationReference: x.applicationReference, clientName: x.clientName, clientEmail: x.clientEmail, amountKobo: Number(x.amountKobo || 0), amountPaidKobo: Number(x.amountPaidKobo || 0), balanceKobo: Number(x.balanceKobo || 0), status: x.status, breakdown: x.breakdown || {}, createdAt: x.createdAt?.toDate?.().toISOString?.() || null }; });
  const payments = paymentSnap.docs.filter(d => d.data().status === "success").map(d => { const x = d.data(); return { reference: x.reference || d.id, invoiceId: x.invoiceId, amountKobo: Number(x.amountKobo || 0), status: x.status, paidAt: x.paidAt?.toDate?.().toISOString?.() || null, customerEmail: x.customerEmail || "" }; });
  const expenses = expenseSnap.docs.map(d => { const x = d.data(); return { id: d.id, description: x.description, category: x.category, vendor: x.vendor || "", reference: x.reference || "", amountKobo: Number(x.amountKobo || 0), status: x.status, expenseDate: x.expenseDate?.toDate?.().toISOString?.() || null, createdAt: x.createdAt?.toDate?.().toISOString?.() || null }; });
  const refunds = refundSnap.docs.map(d => { const x = d.data(); return { id: d.id, paymentReference: x.paymentReference, invoiceId: x.invoiceId, amountKobo: Number(x.amountKobo || 0), status: x.status, providerStatus: x.providerStatus || "unknown", requestedAt: x.requestedAt?.toDate?.().toISOString?.() || null }; });
  const collectedKobo = payments.reduce((n, x) => n + x.amountKobo, 0);
  const expenseKobo = expenses.reduce((n, x) => n + x.amountKobo, 0);
  const invoicedKobo = invoices.reduce((n, x) => n + x.amountKobo, 0);
  const outstandingKobo = invoices.reduce((n, x) => n + x.balanceKobo, 0);
  const governmentFeesKobo = invoices.reduce((n, x) => n + Number(x.breakdown.government_fee || 0), 0);
  const professionalFeesKobo = invoices.reduce((n, x) => n + Number(x.breakdown.professional_fee || 0), 0);
  const thirdPartyKobo = invoices.reduce((n, x) => n + Number(x.breakdown.third_party_charge || 0), 0);
  const refundsProcessedKobo = refunds.filter(x => ["processed", "success", "completed"].includes(String(x.status).toLowerCase())).reduce((n, x) => n + x.amountKobo, 0);
  const refundsPendingKobo = refunds.filter(x => !["processed", "success", "completed", "failed"].includes(String(x.status).toLowerCase())).reduce((n, x) => n + x.amountKobo, 0);
  return { period: { startDate: start.toISOString(), endDate: end.toISOString() }, summary: { invoiceCount: invoices.length, invoicedKobo, collectedKobo, outstandingKobo, expenseKobo, refundsProcessedKobo, netCashKobo: collectedKobo - expenseKobo - refundsProcessedKobo, governmentFeesKobo, professionalFeesKobo, thirdPartyKobo, refundsPendingKobo, paymentCount: payments.length, expenseCount: expenses.length }, invoices, payments, expenses, refunds, truncated: invoiceSnap.size === 500 || paymentSnap.size === 500 || expenseSnap.size === 500 || refundSnap.size === 300 };
});

export const listPaystackSettlements = onCall({ enforceAppCheck: true, region: "europe-west1", secrets: [paystackSecret] }, async request => {
  await requireStaff(request.auth?.uid, ["super_admin", "desk_manager", "finance_officer", "auditor"]);
  const from = typeof request.data?.from === "string" ? request.data.from : "";
  const to = typeof request.data?.to === "string" ? request.data.to : "";
  const valid = (v: string) => !v || (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(`${v}T00:00:00.000Z`).getTime()));
  if (!valid(from) || !valid(to) || (from && to && from > to)) throw new HttpsError("invalid-argument", "Settlement date range is invalid.");
  const params = new URLSearchParams({ perPage: "50", page: "1" });
  if (from) params.set("from", `${from}T00:00:00.000Z`);
  if (to) params.set("to", `${to}T23:59:59.999Z`);
  const response = await fetch(`https://api.paystack.co/settlement?${params.toString()}`, { headers: paystackHeaders() });
  const result = await response.json() as { status?: boolean; message?: string; data?: Array<Record<string, any>>; meta?: { pageCount?: number } };
  if (!response.ok || result.status !== true) throw new HttpsError("unavailable", result.message || "Paystack settlements could not be retrieved.");
  return { settlements: (result.data || []).map(x => ({ id: String(x.id), status: String(x.status || "unknown"), currency: String(x.currency || "NGN"), totalAmountKobo: Number(x.total_amount || 0), effectiveAmountKobo: Number(x.effective_amount || 0), totalFeesKobo: Number(x.total_fees || 0), totalProcessedKobo: Number(x.total_processed || 0), settlementDate: String(x.settlement_date || x.createdAt || ""), updatedAt: String(x.updatedAt || "") })), pageCount: Number(result.meta?.pageCount || 1) };
});

export const reconcilePaystackSettlement = onCall({ enforceAppCheck: true, region: "europe-west1", secrets: [paystackSecret] }, async request => {
  const role = await requireStaff(request.auth?.uid, ["super_admin", "desk_manager", "finance_officer", "auditor"]);
  const settlementId = typeof request.data?.settlementId === "string" ? request.data.settlementId : String(request.data?.settlementId || "");
  if (!/^\d{1,20}$/.test(settlementId)) throw new HttpsError("invalid-argument", "Settlement ID is invalid.");
  const settlementResponse = await fetch(`https://api.paystack.co/settlement/${encodeURIComponent(settlementId)}/transactions?perPage=100&page=1`, { headers: paystackHeaders() });
  const first = await settlementResponse.json() as { status?: boolean; message?: string; data?: Array<Record<string, any>>; meta?: { pageCount?: number } };
  if (!settlementResponse.ok || first.status !== true) throw new HttpsError("unavailable", first.message || "Settlement transactions could not be retrieved.");
  const pages = Math.min(10, Math.max(1, Number(first.meta?.pageCount || 1)));
  const all = [...(first.data || [])];
  for (let page = 2; page <= pages; page++) {
    const r = await fetch(`https://api.paystack.co/settlement/${encodeURIComponent(settlementId)}/transactions?perPage=100&page=${page}`, { headers: paystackHeaders() });
    const j = await r.json() as { status?: boolean; data?: Array<Record<string, any>> };
    if (!r.ok || j.status !== true) throw new HttpsError("unavailable", "A settlement transaction page could not be retrieved.");
    all.push(...(j.data || []));
  }
  const matches: Array<{ reference: string; amountKobo: number; matched: boolean; localAmountKobo: number | null; reason: string }> = [];
  for (const item of all) {
    const reference = String(item.reference || "");
    const amountKobo = Number(item.amount || 0);
    const paymentSnap = reference ? await db.collection("payments").doc(reference).get() : null;
    if (!paymentSnap?.exists) { matches.push({ reference, amountKobo, matched: false, localAmountKobo: null, reason: "No matching verified ONE UME payment record" }); continue; }
    const localAmount = Number(paymentSnap.data()?.amountKobo || 0);
    const statusOk = paymentSnap.data()?.status === "success";
    const amountOk = Number.isSafeInteger(amountKobo) && amountKobo === localAmount;
    matches.push({ reference, amountKobo, matched: statusOk && amountOk, localAmountKobo: localAmount, reason: statusOk && amountOk ? "Reference and amount matched" : !statusOk ? "Local payment is not marked successful" : "Settlement amount differs from local payment" });
  }
  const matchedKobo = matches.filter(x => x.matched).reduce((n, x) => n + x.amountKobo, 0);
  const unmatchedKobo = matches.filter(x => !x.matched).reduce((n, x) => n + x.amountKobo, 0);
  const record = { settlementId, transactionCount: all.length, matchedCount: matches.filter(x => x.matched).length, unmatchedCount: matches.filter(x => !x.matched).length, matchedKobo, unmatchedKobo, truncated: Number(first.meta?.pageCount || 1) > 10, matches, reconciledBy: request.auth!.uid, reconciledAt: FieldValue.serverTimestamp() };
  await db.collection("settlementReconciliations").doc(settlementId).set(record);
  await db.collection("auditLogs").add({ action: "paystack_settlement_reconciled", targetType: "paystack_settlement", targetId: settlementId, actorUid: request.auth!.uid, actorRole: role, changes: { transactionCount: all.length, matchedCount: record.matchedCount, unmatchedCount: record.unmatchedCount, matchedKobo, unmatchedKobo, truncated: record.truncated }, createdAt: FieldValue.serverTimestamp() });
  return { settlementId, transactionCount: record.transactionCount, matchedCount: record.matchedCount, unmatchedCount: record.unmatchedCount, matchedKobo, unmatchedKobo, truncated: record.truncated, matches };
});

export const syncPaystackRefundStatuses = onCall({ enforceAppCheck: true, region: "europe-west1", secrets: [paystackSecret] }, async request => {
  const role = await requireStaff(request.auth?.uid, ["super_admin", "desk_manager", "finance_officer"]);
  const pending = await db.collection("refundRequests").where("status", "in", ["pending", "processing", "needs-attention"]).limit(50).get();
  let updated = 0;
  const results: Array<{ id: string; status: string }> = [];
  for (const docSnap of pending.docs) {
    const item = docSnap.data();
    if (!item.providerRefundId) continue;
    const response = await fetch(`https://api.paystack.co/refund/${encodeURIComponent(String(item.providerRefundId))}`, { headers: paystackHeaders() });
    const result = await response.json() as { status?: boolean; message?: string; data?: { status?: string; amount?: number; refunded_at?: string | null; expected_at?: string | null } };
    if (!response.ok || result.status !== true || !result.data?.status) continue;
    const providerStatus = String(result.data.status).toLowerCase();
    const mapped = providerStatus === "processed" ? "processed" : providerStatus === "failed" ? "failed" : providerStatus === "needs-attention" ? "needs-attention" : "processing";
    if (mapped !== item.status || providerStatus !== item.providerStatus) {
      await docSnap.ref.update({ status: mapped, providerStatus, providerAmountKobo: Number(result.data.amount || item.amountKobo || 0), refundedAt: result.data.refunded_at ? new Date(result.data.refunded_at) : null, expectedAt: result.data.expected_at ? new Date(result.data.expected_at) : null, lastSyncedAt: FieldValue.serverTimestamp(), syncedBy: request.auth!.uid });
      await db.collection("auditLogs").add({ action: "refund_status_synced", targetType: "refund", targetId: docSnap.id, actorUid: request.auth!.uid, actorRole: role, changes: { previousStatus: item.status, providerStatus, mapped }, createdAt: FieldValue.serverTimestamp() });
      updated++;
    }
    results.push({ id: docSnap.id, status: mapped });
  }
  return { updated, results, checked: pending.size };
});


// Phase 10 — regulator-facing filing lifecycle and certificate register.
const filingStages = ["preparation", "ready_to_submit", "submitted", "under_examination", "query_received", "response_submitted", "approved", "rejected", "certificate_issued", "renewal_due", "closed"] as const;
type FilingStage = typeof filingStages[number];
const filingRoles = ["super_admin", "desk_manager", "registration_officer"];

export const createRegulatoryFiling = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, filingRoles);
  const data = request.data as Record<string, unknown>;
  const applicationId = typeof data.applicationId === "string" ? data.applicationId : "";
  const regulatorInput = typeof data.regulator === "string" ? data.regulator.trim() : "";
  const filingTypeInput = typeof data.filingType === "string" ? data.filingType.trim() : "";
  if (!/^[A-Za-z0-9]{10,40}$/.test(applicationId) || regulatorInput.length > 120 || filingTypeInput.length > 160) {
    throw new HttpsError("invalid-argument", "Choose an application and provide a valid regulator and filing type.");
  }
  const appRef = db.collection("applications").doc(applicationId);
  const appSnap = await appRef.get();
  if (!appSnap.exists) throw new HttpsError("not-found", "Application not found.");
  const appData = appSnap.data()!;
  const serviceId = String(appData.serviceId || "");
  const template = getWorkflowTemplateForService(serviceId, regulatorInput);
  const regulator = regulatorInput || template.regulator;
  const filingType = filingTypeInput || template.defaultFilingType;
  const existingQuery = db.collection("regulatoryFilings").where("applicationId", "==", applicationId).where("status", "!=", "closed").limit(1);
  const filingRef = db.collection("regulatoryFilings").doc();
  const reference = String(appData.reference || applicationId);
  const externalReference = typeof data.externalReference === "string" ? data.externalReference.trim().slice(0, 120) : "";
  const nextActionDate = typeof data.nextActionDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(data.nextActionDate) ? data.nextActionDate : null;
  const record = {
    applicationId,
    applicationReference: reference,
    clientEmail: String(appData.answers?.email || "").trim().toLowerCase(),
    serviceId,
    serviceTitle: String(appData.serviceTitle || ""),
    workflowCode: template.workflowCode,
    officialPortalUrl: template.officialPortalUrl,
    officialSourceUrl: template.officialPortalUrl,
    officialSourceVerified: false,
    officialSourceVerifiedAt: null,
    officialSourceVerifiedBy: null,
    sourceReferenceNote: "",
    authorityLevelRequired: template.authorityLevelRequired,
    checklistItems: buildInitialChecklist(template),
    assignedAgentId: null,
    assignedAgentName: null,
    regulator,
    filingType,
    externalReference: externalReference || null,
    stage: "preparation",
    status: "active",
    nextActionDate,
    outcome: null,
    certificateNumber: null,
    certificateDate: null,
    certificateExpiry: null,
    createdBy: request.auth!.uid,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp()
  };
  await db.runTransaction(async transaction => {
    const existing = await transaction.get(existingQuery);
    if (!existing.empty) throw new HttpsError("already-exists", "An active regulatory filing already exists for this application. Update that filing instead.");
    transaction.create(filingRef, record);
  });
  await db.collection("regulatoryFilingEvents").add({ filingId: filingRef.id, applicationId, eventType: "filing_created", description: `Regulatory filing workspace (${template.workflowCode}) created for ${regulator}.`, publicDescription: `Regulatory filing preparation started with ${regulator}.`, actorUid: request.auth!.uid, actorRole: role, createdAt: FieldValue.serverTimestamp() });
  await db.collection("applicationEvents").add({ applicationId, reference, eventType: "regulatory_filing_created", actorType: "staff", actorUid: request.auth!.uid, description: `Regulatory filing workspace (${template.workflowCode}) created for ${regulator}.`, publicDescription: `Regulatory filing preparation started with ${regulator}.`, createdAt: FieldValue.serverTimestamp() });
  await db.collection("auditLogs").add({ action: "regulatory_filing_created", targetType: "regulatory_filing", targetId: filingRef.id, actorUid: request.auth!.uid, actorRole: role, changes: { applicationId, regulator, filingType, workflowCode: template.workflowCode }, createdAt: FieldValue.serverTimestamp() });
  return { filingId: filingRef.id, applicationReference: reference, workflowCode: template.workflowCode };
});

export const listRegulatoryFilings = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  await requireStaff(request.auth?.uid, staffRoles);
  const [snap, agentsSnap] = await Promise.all([
    db.collection("regulatoryFilings").orderBy("updatedAt", "desc").limit(200).get(),
    db.collection("agentRegistry").limit(200).get()
  ]);
  const filings = [];
  for (const item of snap.docs) {
    const value = item.data();
    const queries = await db.collection("regulatoryQueries").where("filingId", "==", item.id).orderBy("createdAt", "desc").limit(30).get();
    const template = getWorkflowTemplateForService(String(value.serviceId || ""), String(value.regulator || ""));
    filings.push({
      id: item.id,
      ...value,
      workflowCode: value.workflowCode || template.workflowCode,
      officialPortalUrl: value.officialPortalUrl || template.officialPortalUrl,
      checklistItems: Array.isArray(value.checklistItems) && value.checklistItems.length ? value.checklistItems : buildInitialChecklist(template),
      createdAt: value.createdAt?.toDate?.().toISOString?.() || null,
      updatedAt: value.updatedAt?.toDate?.().toISOString?.() || null,
      queries: queries.docs.map(q => ({ id: q.id, ...q.data(), createdAt: q.data().createdAt?.toDate?.().toISOString?.() || null, dueDate: q.data().dueDate || null }))
    });
  }
  const verifiedAgents = agentsSnap.docs
    .filter(d => d.data().active === true && d.data().verificationStatus === "verified")
    .map(d => ({
      id: d.id,
      fullName: String(d.data().fullName || ""),
      firmName: String(d.data().firmName || ""),
      registrationNumber: String(d.data().registrationNumber || ""),
      regulatorDomains: Array.isArray(d.data().regulatorDomains) ? d.data().regulatorDomains : []
    }));
  return { filings, templates: regulatoryWorkflowTemplates, verifiedAgents, truncated: snap.size === 200 };
});

export const toggleFilingChecklistStep = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, filingRoles);
  const d = (request.data && typeof request.data === "object" ? request.data : {}) as Record<string, unknown>;
  const filingId = typeof d.filingId === "string" ? d.filingId.trim() : "";
  const stepKey = typeof d.stepKey === "string" ? d.stepKey.trim() : "";
  const completed = d.completed === true;
  const note = typeof d.note === "string" ? d.note.trim().slice(0, 500) : "";
  if (!/^[A-Za-z0-9]{15,40}$/.test(filingId) || !stepKey) {
    throw new HttpsError("invalid-argument", "Invalid filing ID or checklist step key.");
  }

  const ref = db.collection("regulatoryFilings").doc(filingId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Regulatory filing not found.");
  const filing = snap.data()!;
  const template = getWorkflowTemplateForService(String(filing.serviceId || ""), String(filing.regulator || ""));
  const currentList: FilingChecklistItem[] =
    Array.isArray(filing.checklistItems) && filing.checklistItems.length
      ? filing.checklistItems
      : buildInitialChecklist(template);

  let found = false;
  const updatedList = currentList.map(item => {
    if (item.key !== stepKey) return item;
    found = true;
    return {
      ...item,
      completed,
      completedAt: completed ? new Date().toISOString() : null,
      completedBy: completed ? request.auth!.uid : null,
      note
    };
  });
  if (!found) throw new HttpsError("not-found", "Checklist step not found on this filing.");

  await ref.update({
    checklistItems: updatedList,
    updatedAt: FieldValue.serverTimestamp(),
    updatedBy: request.auth!.uid
  });
  await db.collection("auditLogs").add({
    action: "regulatory_checklist_updated",
    targetType: "regulatory_filing",
    targetId: filingId,
    actorUid: request.auth!.uid,
    actorRole: role,
    changes: { stepKey, completed },
    createdAt: FieldValue.serverTimestamp()
  });
  return { success: true, checklistItems: updatedList };
});

export const verifyFilingOfficialSource = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, filingRoles);
  const d = (request.data && typeof request.data === "object" ? request.data : {}) as Record<string, unknown>;
  const filingId = typeof d.filingId === "string" ? d.filingId.trim() : "";
  const officialSourceUrl = typeof d.officialSourceUrl === "string" ? d.officialSourceUrl.trim().slice(0, 300) : "";
  const sourceReferenceNote = typeof d.sourceReferenceNote === "string" ? d.sourceReferenceNote.trim().slice(0, 800) : "";
  if (!/^[A-Za-z0-9]{15,40}$/.test(filingId)) throw new HttpsError("invalid-argument", "Invalid filing ID.");
  if (!/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(officialSourceUrl)) {
    throw new HttpsError("invalid-argument", "Provide a valid official authority http(s) URL.");
  }

  const ref = db.collection("regulatoryFilings").doc(filingId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Regulatory filing not found.");
  const verifiedAt = new Date().toISOString().slice(0, 10);

  await ref.update({
    officialSourceVerified: true,
    officialSourceUrl,
    officialSourceVerifiedAt: verifiedAt,
    officialSourceVerifiedBy: request.auth!.uid,
    sourceReferenceNote,
    updatedAt: FieldValue.serverTimestamp(),
    updatedBy: request.auth!.uid
  });
  await db.collection("auditLogs").add({
    action: "regulatory_official_source_verified",
    targetType: "regulatory_filing",
    targetId: filingId,
    actorUid: request.auth!.uid,
    actorRole: role,
    changes: { officialSourceUrl, verifiedAt },
    createdAt: FieldValue.serverTimestamp()
  });
  return { success: true, verifiedAt };
});

export const updateRegulatoryFiling = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, filingRoles);
  const data = request.data as Record<string, unknown>;
  const filingId = typeof data.filingId === "string" ? data.filingId : "";
  const stage = typeof data.stage === "string" ? data.stage : "";
  if (!/^[A-Za-z0-9]{15,40}$/.test(filingId) || !filingStages.includes(stage as FilingStage)) throw new HttpsError("invalid-argument", "Invalid filing or filing stage.");
  const ref = db.collection("regulatoryFilings").doc(filingId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Regulatory filing not found.");
  const previous = snap.data()!;
  const externalReference = typeof data.externalReference === "string" ? data.externalReference.trim().slice(0, 120) : String(previous.externalReference || "");
  const nextActionDate = typeof data.nextActionDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(data.nextActionDate) ? data.nextActionDate : null;
  const certificateNumber = typeof data.certificateNumber === "string" ? data.certificateNumber.trim().slice(0, 120) : "";
  const certificateDate = typeof data.certificateDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(data.certificateDate) ? data.certificateDate : null;
  const certificateExpiry = typeof data.certificateExpiry === "string" && /^\d{4}-\d{2}-\d{2}$/.test(data.certificateExpiry) ? data.certificateExpiry : null;
  const outcome = typeof data.outcome === "string" ? data.outcome.trim().slice(0, 1500) : "";
  const assignedAgentId = typeof data.assignedAgentId === "string" ? data.assignedAgentId.trim() : String(previous.assignedAgentId || "");

  let assignedAgentName: string | null = previous.assignedAgentName || null;
  if (assignedAgentId) {
    const agentSnap = await db.collection("agentRegistry").doc(assignedAgentId).get();
    if (!agentSnap.exists || agentSnap.data()?.active !== true || agentSnap.data()?.verificationStatus !== "verified") {
      throw new HttpsError("failed-precondition", "Assigned external agent must be active and verified in the Agent Registry.");
    }
    assignedAgentName = `${String(agentSnap.data()?.fullName || "")}${agentSnap.data()?.firmName ? ` (${String(agentSnap.data()?.firmName)})` : ""}`;
  } else {
    assignedAgentName = null;
  }

  if (stage === "submitted") {
    const template = getWorkflowTemplateForService(String(previous.serviceId || ""), String(previous.regulator || ""));
    const checklistItems: FilingChecklistItem[] =
      Array.isArray(previous.checklistItems) && previous.checklistItems.length
        ? previous.checklistItems
        : buildInitialChecklist(template);
    const levelReq = Number(previous.authorityLevelRequired || template.authorityLevelRequired || 1);
    const hasVerifiedAuthority = levelReq >= 2 ? await hasVerifiedApplicationAuthority(String(previous.applicationId || "")) : true;
    assertFilingReadyForSubmission({
      checklistItems,
      officialSourceVerified: previous.officialSourceVerified === true,
      authorityLevelRequired: levelReq,
      hasVerifiedAuthority
    });
  }

  if (stage === "certificate_issued" && (!certificateNumber || !certificateDate)) throw new HttpsError("failed-precondition", "Enter the certificate number and issue date before marking a certificate as issued.");
  const status = stage === "closed" ? "closed" : "active";
  await ref.update({
    stage,
    status,
    assignedAgentId: assignedAgentId || null,
    assignedAgentName,
    externalReference: externalReference || null,
    nextActionDate,
    certificateNumber: certificateNumber || null,
    certificateDate,
    certificateExpiry,
    outcome: outcome || null,
    updatedAt: FieldValue.serverTimestamp(),
    updatedBy: request.auth!.uid
  });
  const publicDescription = stage === "certificate_issued" ? "The regulatory certificate has been recorded by the service desk." : stage === "approved" ? "The regulator's approval has been recorded." : stage === "query_received" ? "A regulatory query has been received and is being reviewed." : `Regulatory filing status updated: ${stage.replaceAll("_", " ")}.`;
  await db.collection("regulatoryFilingEvents").add({ filingId, applicationId: previous.applicationId, eventType: "filing_stage_updated", previousStage: previous.stage, stage, description: outcome || publicDescription, publicDescription, actorUid: request.auth!.uid, actorRole: role, createdAt: FieldValue.serverTimestamp() });
  await db.collection("applicationEvents").add({ applicationId: previous.applicationId, reference: previous.applicationReference, eventType: "regulatory_filing_stage_updated", actorType: "staff", actorUid: request.auth!.uid, description: outcome || publicDescription, publicDescription, createdAt: FieldValue.serverTimestamp() });
  await db.collection("auditLogs").add({ action: "regulatory_filing_updated", targetType: "regulatory_filing", targetId: filingId, actorUid: request.auth!.uid, actorRole: role, changes: { previousStage: previous.stage, stage, assignedAgentId: assignedAgentId || null, externalReference, nextActionDate, certificateNumber, certificateDate, certificateExpiry }, createdAt: FieldValue.serverTimestamp() });
  return { success: true, stage };
});

export const recordRegulatoryQuery = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, filingRoles);
  const data = request.data as Record<string, unknown>;
  const filingId = typeof data.filingId === "string" ? data.filingId : "";
  const title = typeof data.title === "string" ? data.title.trim() : "";
  const description = typeof data.description === "string" ? data.description.trim() : "";
  const dueDate = typeof data.dueDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(data.dueDate) ? data.dueDate : null;
  if (!/^[A-Za-z0-9]{15,40}$/.test(filingId) || title.length < 3 || title.length > 160 || description.length < 5 || description.length > 4000) throw new HttpsError("invalid-argument", "Provide a valid query title and description.");
  const filingRef = db.collection("regulatoryFilings").doc(filingId);
  const filingSnap = await filingRef.get();
  if (!filingSnap.exists) throw new HttpsError("not-found", "Regulatory filing not found.");
  const filing = filingSnap.data()!;
  const queryRef = db.collection("regulatoryQueries").doc();
  await queryRef.set({ filingId, applicationId: filing.applicationId, applicationReference: filing.applicationReference, title, description, dueDate, status: "open", responseNote: null, createdBy: request.auth!.uid, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
  const queryTaskRef = db.collection("operationsTasks").doc(`regquery_${queryRef.id}`);
  await queryTaskRef.create({ title: `Respond to regulatory query: ${title}`, description: `Prepare and coordinate a response to the regulator's query. ${description}`, department: "Compliance", priority: "high", dueDate: dueDate || new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10), assigneeUid: null, assigneeName: "Unassigned", status: "open", sourceType: "regulatory_query", sourceId: queryRef.id, applicationId: filing.applicationId, applicationReference: filing.applicationReference, filingId, createdAt: FieldValue.serverTimestamp(), createdBy: "system", createdByRole: "system", updatedAt: FieldValue.serverTimestamp() });
  await filingRef.update({ stage: "query_received", updatedAt: FieldValue.serverTimestamp(), updatedBy: request.auth!.uid });
  const publicDescription = `A regulatory query was recorded: ${title}. The desk will coordinate the response.`;
  await db.collection("applicationEvents").add({ applicationId: filing.applicationId, reference: filing.applicationReference, eventType: "regulatory_query_received", actorType: "staff", actorUid: request.auth!.uid, description: description, publicDescription, createdAt: FieldValue.serverTimestamp() });
  await db.collection("regulatoryFilingEvents").add({ filingId, applicationId: filing.applicationId, eventType: "query_received", description, publicDescription, actorUid: request.auth!.uid, actorRole: role, createdAt: FieldValue.serverTimestamp() });
  await db.collection("auditLogs").add({ action: "regulatory_query_recorded", targetType: "regulatory_query", targetId: queryRef.id, actorUid: request.auth!.uid, actorRole: role, changes: { filingId, title, dueDate }, createdAt: FieldValue.serverTimestamp() });
  return { queryId: queryRef.id };
});

export const updateRegulatoryQuery = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, filingRoles);
  const data = request.data as Record<string, unknown>;
  const queryId = typeof data.queryId === "string" ? data.queryId : "";
  const status = data.status === "responded" || data.status === "closed" ? data.status : "open";
  const responseNote = typeof data.responseNote === "string" ? data.responseNote.trim().slice(0, 4000) : "";
  if (!/^[A-Za-z0-9]{15,40}$/.test(queryId) || (status !== "open" && responseNote.length < 5)) throw new HttpsError("invalid-argument", "A response note is required when marking a query responded or closed.");
  const ref = db.collection("regulatoryQueries").doc(queryId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Regulatory query not found.");
  const queryValue = snap.data()!;
  await ref.update({ status, responseNote: responseNote || null, updatedAt: FieldValue.serverTimestamp(), updatedBy: request.auth!.uid });
  if (status === "responded") {
    await db.collection("regulatoryFilings").doc(String(queryValue.filingId)).update({ stage: "response_submitted", updatedAt: FieldValue.serverTimestamp(), updatedBy: request.auth!.uid });
  }
  await db.collection("regulatoryFilingEvents").add({ filingId: queryValue.filingId, applicationId: queryValue.applicationId, eventType: "query_response_updated", description: responseNote || `Query status changed to ${status}.`, publicDescription: status === "open" ? "A regulatory query remains open." : "A response to the regulatory query has been recorded.", actorUid: request.auth!.uid, actorRole: role, createdAt: FieldValue.serverTimestamp() });
  await db.collection("applicationEvents").add({ applicationId: queryValue.applicationId, reference: queryValue.applicationReference, eventType: "regulatory_query_response", actorType: "staff", actorUid: request.auth!.uid, description: responseNote || `Query status changed to ${status}.`, publicDescription: status === "open" ? "A regulatory query remains open." : "A response to the regulatory query has been recorded.", createdAt: FieldValue.serverTimestamp() });
  await db.collection("auditLogs").add({ action: "regulatory_query_updated", targetType: "regulatory_query", targetId: queryId, actorUid: request.auth!.uid, actorRole: role, changes: { status }, createdAt: FieldValue.serverTimestamp() });
  return { success: true };
});

// Phase 11 — client relationship management and lead pipeline.
const crmRoles = ["super_admin", "desk_manager", "registration_officer"];
const crmWritableRoles = ["super_admin", "desk_manager", "registration_officer"];
const crmLeadStages = ["new", "contacted", "qualified", "proposal_sent", "converted", "lost"] as const;
function cleanCrmText(value: unknown, max = 240): string {
  if (typeof value !== "string") throw new HttpsError("invalid-argument", "A CRM field is invalid.");
  return value.trim().slice(0, max);
}
function emailKey(email: string): string { return createHash("sha256").update(email.trim().toLowerCase()).digest("hex"); }

export const listCRMWorkspace = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, crmRoles);
  const [appsSnap, leadsSnap, profilesSnap, tasksSnap, usersSnap] = await Promise.all([
    db.collection("applications").orderBy("createdAt", "desc").limit(500).get(),
    db.collection("crmLeads").orderBy("updatedAt", "desc").limit(300).get(),
    db.collection("crmClients").orderBy("updatedAt", "desc").limit(500).get(),
    db.collection("crmFollowUps").where("status", "==", "open").orderBy("dueDate", "asc").limit(300).get(),
    db.collection("users").where("active", "==", true).limit(200).get()
  ]);
  const staff = usersSnap.docs.map(d => ({
    uid: d.id,
    name: String(d.data().displayName || d.data().email || d.id),
    department: String(d.data().department || "")
  }));
  const clients = new Map<string, any>();
  for (const p of profilesSnap.docs) clients.set(p.id, { id: p.id, ...p.data(), applications: [], interactionCount: 0 });
  for (const a of appsSnap.docs) {
    const d = a.data(); const email = String(d.answers?.email || "").trim().toLowerCase(); if (!email) continue;
    const id = emailKey(email); const current = clients.get(id) || { id, email, displayName: d.answers?.contactName || d.answers?.businessName || email, businessName: d.answers?.businessName || "", phone: d.answers?.phone || "", tags: [], notes: "", applications: [], interactionCount: 0 };
    current.applications.push({ id: a.id, reference: d.reference, serviceTitle: d.serviceTitle, status: d.status, createdAt: d.createdAt?.toDate?.().toISOString?.() || null, assignedTo: d.assignedTo || null });
    if (!current.businessName && d.answers?.businessName) current.businessName = d.answers.businessName;
    if (!current.phone && d.answers?.phone) current.phone = d.answers.phone;
    clients.set(id, current);
  }
  const list = [...clients.values()].map(c => ({ ...c, applicationCount: c.applications.length, applications: c.applications.slice(0, 20) }));
  const now = new Date().toISOString().slice(0, 10);
  const leadsList = leadsSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  const leadAnalytics = computeLeadConversionAnalytics(leadsList);
  return { role, staff, clients: list, leads: leadsList, followUps: tasksSnap.docs.map(d => ({ id: d.id, ...d.data() })), leadAnalytics, metrics: { clients: list.length, activeClients: list.filter(c => c.applications.some((a: any) => !['completed', 'rejected'].includes(a.status))).length, leads: leadsSnap.size, openFollowUps: tasksSnap.size, overdueFollowUps: tasksSnap.docs.filter(d => String(d.data().dueDate || "") < now).length }, truncated: appsSnap.size === 500 || profilesSnap.size === 500 || leadsSnap.size === 300 };
});

export const saveCRMClient = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, crmWritableRoles); const d = request.data || {};
  const email = cleanCrmText(d.email, 180).toLowerCase(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpsError("invalid-argument", "Enter a valid client email.");
  const id = emailKey(email); const ref = db.collection("crmClients").doc(id);
  const payload = { email, displayName: cleanCrmText(d.displayName, 120), businessName: cleanCrmText(d.businessName, 160), phone: cleanCrmText(d.phone, 40), industry: cleanCrmText(d.industry, 100), source: cleanCrmText(d.source, 80), tags: Array.isArray(d.tags) ? d.tags.slice(0, 12).map((x: unknown) => cleanCrmText(x, 32)) : [], notes: cleanCrmText(d.notes, 2000), updatedAt: FieldValue.serverTimestamp(), updatedBy: request.auth!.uid };
  const existing = await ref.get(); await ref.set({ ...payload, ...(!existing.exists ? { createdAt: FieldValue.serverTimestamp(), createdBy: request.auth!.uid } : {}) }, { merge: true });
  await db.collection("auditLogs").add({ action: "crm_client_saved", targetType: "crm_client", targetId: id, actorUid: request.auth!.uid, actorRole: role, changes: { email }, createdAt: FieldValue.serverTimestamp() });
  return { id, email };
});

export const createCRMLead = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, crmWritableRoles); const d = request.data || {};
  const name = cleanCrmText(d.name, 140), email = cleanCrmText(d.email, 180).toLowerCase();
  if (name.length < 2 || !/^\S+@\S+\.\S+$/.test(email)) throw new HttpsError("invalid-argument", "Lead name and valid email are required.");
  const stage = typeof d.stage === "string" && crmLeadStages.includes(d.stage as any) ? d.stage : "new";
  const ref = db.collection("crmLeads").doc(); const record = { name, email, phone: cleanCrmText(d.phone, 40), businessName: cleanCrmText(d.businessName, 160), serviceInterest: cleanCrmText(d.serviceInterest, 160), source: cleanCrmText(d.source, 80), stage, ownerUid: request.auth!.uid, nextFollowUp: cleanCrmText(d.nextFollowUp, 10), notes: cleanCrmText(d.notes, 1200), createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(), createdBy: request.auth!.uid };
  await ref.set(record); await db.collection("auditLogs").add({ action: "crm_lead_created", targetType: "crm_lead", targetId: ref.id, actorUid: request.auth!.uid, actorRole: role, changes: { email, stage }, createdAt: FieldValue.serverTimestamp() }); return { id: ref.id };
});

export const updateCRMLead = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, crmWritableRoles); const d = request.data || {}; const id = cleanCrmText(d.leadId, 128); const stage = cleanCrmText(d.stage, 32);
  if (!crmLeadStages.includes(stage as any)) throw new HttpsError("invalid-argument", "Select a valid lead stage.");
  const ref = db.collection("crmLeads").doc(id); const snap = await ref.get(); if (!snap.exists) throw new HttpsError("not-found", "Lead not found.");
  const changes = { stage, nextFollowUp: cleanCrmText(d.nextFollowUp, 10), notes: cleanCrmText(d.notes, 1200), ownerUid: cleanCrmText(d.ownerUid || request.auth!.uid, 128), updatedAt: FieldValue.serverTimestamp(), updatedBy: request.auth!.uid };
  await ref.update(changes); if (stage === "converted") { const lead = snap.data() || {}; const clientRef = db.collection("crmClients").doc(emailKey(String(lead.email || ""))); await clientRef.set({ email: lead.email || "", displayName: lead.name || "", businessName: lead.businessName || "", phone: lead.phone || "", source: lead.source || "Lead conversion", industry: "", tags: ["converted-lead"], notes: lead.notes || "", createdAt: FieldValue.serverTimestamp(), createdBy: request.auth!.uid, updatedAt: FieldValue.serverTimestamp(), updatedBy: request.auth!.uid }, { merge: true }); } await db.collection("auditLogs").add({ action: "crm_lead_updated", targetType: "crm_lead", targetId: id, actorUid: request.auth!.uid, actorRole: role, changes: { previousStage: snap.data()?.stage, stage }, createdAt: FieldValue.serverTimestamp() }); return { success: true };
});

export const recordCRMInteraction = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, crmWritableRoles); const d = request.data || {}; const clientId = cleanCrmText(d.clientId, 128); const type = cleanCrmText(d.type, 32); const summary = cleanCrmText(d.summary, 1000); const nextAction = cleanCrmText(d.nextAction, 500); const dueDate = cleanCrmText(d.dueDate, 10);
  if (!["call", "email", "whatsapp", "meeting", "note"].includes(type) || summary.length < 3) throw new HttpsError("invalid-argument", "Choose an interaction type and enter a meaningful summary.");
  const clientRef = db.collection("crmClients").doc(clientId); const client = await clientRef.get(); if (!client.exists) await clientRef.set({ email: "", displayName: "", businessName: "", phone: "", createdAt: FieldValue.serverTimestamp(), createdBy: request.auth!.uid }, { merge: true });
  const interactionRef = db.collection("crmInteractions").doc(); const batch = db.batch(); batch.set(interactionRef, { clientId, type, summary, nextAction, createdAt: FieldValue.serverTimestamp(), createdBy: request.auth!.uid, actorRole: role });
  if (nextAction && /^\d{4}-\d{2}-\d{2}$/.test(dueDate)) { const followRef = db.collection("crmFollowUps").doc(); batch.set(followRef, { clientId, interactionId: interactionRef.id, title: nextAction, dueDate, status: "open", createdAt: FieldValue.serverTimestamp(), createdBy: request.auth!.uid }); }
  batch.set(clientRef, { lastContactAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true }); await batch.commit();
  await db.collection("auditLogs").add({ action: "crm_interaction_recorded", targetType: "crm_client", targetId: clientId, actorUid: request.auth!.uid, actorRole: role, changes: { interactionId: interactionRef.id, type, followUp: !!(nextAction && dueDate) }, createdAt: FieldValue.serverTimestamp() }); return { id: interactionRef.id };
});

export const listCRMClientHistory = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  await requireStaff(request.auth?.uid, crmRoles); const clientId = cleanCrmText(request.data?.clientId, 128);
  const [interactions, followUps] = await Promise.all([db.collection("crmInteractions").where("clientId", "==", clientId).orderBy("createdAt", "desc").limit(100).get(), db.collection("crmFollowUps").where("clientId", "==", clientId).orderBy("dueDate", "asc").limit(100).get()]);
  return { interactions: interactions.docs.map(d => ({ id: d.id, ...d.data() })), followUps: followUps.docs.map(d => ({ id: d.id, ...d.data() })) };
});

export const updateCRMFollowUp = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, crmWritableRoles); const id = cleanCrmText(request.data?.followUpId, 128); const status = cleanCrmText(request.data?.status, 20); if (!["open", "completed", "cancelled"].includes(status)) throw new HttpsError("invalid-argument", "Invalid follow-up status.");
  const ref = db.collection("crmFollowUps").doc(id); const snap = await ref.get(); if (!snap.exists) throw new HttpsError("not-found", "Follow-up not found."); await ref.update({ status, completedAt: status === "completed" ? FieldValue.serverTimestamp() : null, updatedAt: FieldValue.serverTimestamp(), updatedBy: request.auth!.uid }); await db.collection("auditLogs").add({ action: "crm_followup_updated", targetType: "crm_followup", targetId: id, actorUid: request.auth!.uid, actorRole: role, changes: { status }, createdAt: FieldValue.serverTimestamp() }); return { success: true };
});


// Phase 12: controlled staff task allocation and operational workload reporting.
const operationsRoles = ["super_admin", "desk_manager", "registration_officer"];
const taskStatuses = ["open", "in_progress", "completed", "cancelled"];
const taskDepartments = ["Sales", "Legal", "IT", "Finance", "Admin", "Registration", "Document Review", "Compliance", "Client Services", "Operations"];
export const listOperationsDesk = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, operationsRoles);
  const [tasksSnap, usersSnap] = await Promise.all([
    db.collection("operationsTasks").orderBy("createdAt", "desc").limit(500).get(),
    db.collection("users").where("active", "==", true).limit(200).get()
  ]);
  const staff = usersSnap.docs.filter(d => ["super_admin", "desk_manager", "registration_officer", "document_reviewer", "finance_officer"].includes(String(d.data().role))).map(d => ({ uid: d.id, name: String(d.data().displayName || d.data().name || d.data().email || d.id), email: d.data().email || "", role: d.data().role, department: d.data().department || "" }));
  const allTasks: Array<Record<string, any> & { id: string }> = tasksSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  const tasks = role === "registration_officer" ? allTasks.filter(t => t.assigneeUid === request.auth!.uid) : allTasks;
  const today = new Date().toISOString().slice(0, 10), month = today.slice(0, 7);
  return { role, staff, tasks, metrics: { open: tasks.filter(t => !["completed", "cancelled"].includes(String(t.status))).length, overdue: tasks.filter(t => !["completed", "cancelled"].includes(String(t.status)) && String(t.dueDate) < today).length, dueToday: tasks.filter(t => !["completed", "cancelled"].includes(String(t.status)) && String(t.dueDate) === today).length, completedMonth: tasks.filter(t => t.status === "completed" && String(t.completedAtISO || "").startsWith(month)).length }, truncated: tasksSnap.size === 500 };
});
export const createOperationsTask = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, ["super_admin", "desk_manager"]); const d = request.data || {};
  const title = cleanCrmText(d.title, 140), description = cleanCrmText(d.description, 2000), department = cleanCrmText(d.department, 60), priority = cleanCrmText(d.priority, 20), dueDate = cleanCrmText(d.dueDate, 10), assigneeUid = cleanCrmText(d.assigneeUid, 128);
  if (title.length < 3 || !taskDepartments.includes(department) || !["low", "medium", "high", "urgent"].includes(priority) || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(dueDate) || !assigneeUid) throw new HttpsError("invalid-argument", "Complete the task title, department, priority, due date and assignee.");
  const assignee = await db.collection("users").doc(assigneeUid).get();
  if (!assignee.exists || assignee.data()?.active !== true) throw new HttpsError("failed-precondition", "Select an active staff member.");
  const staffRole = String(assignee.data()?.role || ""); if (!["super_admin", "desk_manager", "registration_officer", "document_reviewer", "finance_officer"].includes(staffRole)) throw new HttpsError("failed-precondition", "The selected account is not an eligible staff assignee.");
  const ref = db.collection("operationsTasks").doc();
  await ref.set({ title, description, department, priority, dueDate, assigneeUid, assigneeName: String(assignee.data()?.displayName || assignee.data()?.name || assignee.data()?.email || assigneeUid), status: "open", createdAt: FieldValue.serverTimestamp(), createdBy: request.auth!.uid, createdByRole: role, updatedAt: FieldValue.serverTimestamp() });
  await db.collection("auditLogs").add({ action: "operations_task_created", targetType: "operations_task", targetId: ref.id, actorUid: request.auth!.uid, actorRole: role, changes: { department, priority, dueDate, assigneeUid }, createdAt: FieldValue.serverTimestamp() }); return { id: ref.id };
});
export const updateOperationsTask = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, operationsRoles), id = cleanCrmText(request.data?.taskId, 128), status = cleanCrmText(request.data?.status, 24);
  if (!taskStatuses.includes(status)) throw new HttpsError("invalid-argument", "Select a valid task status.");
  const ref = db.collection("operationsTasks").doc(id), snap = await ref.get(); if (!snap.exists) throw new HttpsError("not-found", "Task not found."); const before = snap.data() || {};
  if (role === "registration_officer" && before.assigneeUid !== request.auth!.uid) throw new HttpsError("permission-denied", "You can only update tasks assigned to you.");
  await ref.update({ status, updatedAt: FieldValue.serverTimestamp(), updatedBy: request.auth!.uid, ...(status === "completed" ? { completedAt: FieldValue.serverTimestamp(), completedAtISO: new Date().toISOString() } : {}) });
  await db.collection("auditLogs").add({ action: "operations_task_status_updated", targetType: "operations_task", targetId: id, actorUid: request.auth!.uid, actorRole: role, changes: { previousStatus: before.status, status }, createdAt: FieldValue.serverTimestamp() }); return { success: true };
});


// Phase 13: cross-module operational oversight and bounded global search.
export const getOperationsOverview = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  await requireStaff(request.auth?.uid, ["super_admin", "desk_manager", "auditor"]);
  const [apps, tasks, invoices, filings, clients, leads] = await Promise.all([
    db.collection("applications").orderBy("createdAt", "desc").limit(500).get(),
    db.collection("operationsTasks").orderBy("createdAt", "desc").limit(500).get(),
    db.collection("invoices").orderBy("createdAt", "desc").limit(300).get(),
    db.collection("regulatoryFilings").orderBy("createdAt", "desc").limit(300).get(),
    db.collection("crmClients").limit(300).get(),
    db.collection("crmLeads").limit(300).get()
  ]);
  const taskRows: Array<Record<string, any> & { id: string }> = tasks.docs.map(d => ({ id: d.id, ...d.data() }));
  const today = new Date().toISOString().slice(0, 10);
  const activeTasks = taskRows.filter(t => !["completed", "cancelled"].includes(String(t.status)));
  const byAssignee: Record<string, { name: string, total: number, completed: number, overdue: number }> = {};
  for (const t of taskRows) { const key = String(t.assigneeUid || "unassigned"), name = String(t.assigneeName || "Unassigned"); byAssignee[key] ||= { name, total: 0, completed: 0, overdue: 0 }; byAssignee[key].total++; if (t.status === "completed") byAssignee[key].completed++; if (!["completed", "cancelled"].includes(String(t.status)) && String(t.dueDate) < today) byAssignee[key].overdue++; }
  const countStatus = (rows: any[]) => rows.reduce((a: any, x: any) => { const k = String(x.status || x.stage || "unknown"); a[k] = (a[k] || 0) + 1; return a; }, {});
  return { generatedAt: new Date().toISOString(), limits: { applications: apps.size === 500, tasks: tasks.size === 500, invoices: invoices.size === 300, filings: filings.size === 300, clients: clients.size === 300, leads: leads.size === 300 }, totals: { applications: apps.size, tasks: tasks.size, invoices: invoices.size, filings: filings.size, clients: clients.size, leads: leads.size, openTasks: activeTasks.length, overdueTasks: activeTasks.filter(t => String(t.dueDate) < today).length }, statuses: { applications: countStatus(apps.docs.map(d => d.data())), invoices: countStatus(invoices.docs.map(d => d.data())), filings: countStatus(filings.docs.map(d => d.data())) }, staffPerformance: Object.values(byAssignee).sort((a, b) => b.total - a.total).slice(0, 30), taskDepartments: taskRows.reduce((a: any, t: any) => { const k = String(t.department || "Other"); a[k] = (a[k] || 0) + 1; return a; }, {}) };
});

export const searchOperationsRecords = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  await requireStaff(request.auth?.uid, ["super_admin", "desk_manager", "registration_officer", "document_reviewer", "finance_officer", "auditor"]);
  const d = (request.data && typeof request.data === "object" ? request.data : {}) as Record<string, unknown>;
  const term = typeof d.term === "string" ? d.term.trim().toLowerCase().slice(0, 100) : "";
  const typeFilter = typeof d.typeFilter === "string" ? d.typeFilter.trim().toLowerCase() : "all";
  const statusFilter = typeof d.statusFilter === "string" ? d.statusFilter.trim().toLowerCase() : "all";
  const pageRaw = Number(d.page ?? 1);
  const pageSizeRaw = Number(d.pageSize ?? 20);
  const page = Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.floor(pageRaw) : 1;
  const pageSize = Number.isFinite(pageSizeRaw) ? Math.max(5, Math.min(50, Math.floor(pageSizeRaw))) : 20;
  if (term.length < 2) throw new HttpsError("invalid-argument", "Enter at least two characters to search.");

  const allSpecs = [
    ["applications", "applications", 600],
    ["invoices", "invoices", 400],
    ["filings", "regulatoryFilings", 400],
    ["clients", "crmClients", 400],
    ["leads", "crmLeads", 400],
    ["ip_matters", "ipMatters", 400],
    ["agents", "agentRegistry", 300],
    ["instruments", "executionInstruments", 300]
  ] as const;

  const activeSpecs = typeFilter === "all" ? allSpecs : allSpecs.filter(([t]) => t === typeFilter);
  const snapshots = await Promise.all(
    activeSpecs.map(([, collectionName, limit]) => db.collection(collectionName).orderBy("createdAt", "desc").limit(limit).get())
  );

  const matched: any[] = [];
  snapshots.forEach((snap, index) => {
    const [type] = activeSpecs[index];
    for (const docSnap of snap.docs) {
      const x = docSnap.data();
      const status = String(x.status || x.stage || x.verificationStatus || "").toLowerCase();
      if (statusFilter !== "all" && status !== statusFilter) continue;
      const hay = [
        docSnap.id, x.reference, x.applicationReference, x.matterReference, x.instrumentReference,
        x.businessName, x.companyName, x.contactName, x.displayName, x.fullName, x.firmName,
        x.email, x.clientEmail, x.phone, x.invoiceNumber, x.title, x.serviceTitle,
        x.certificateNumber, x.externalReference, x.registrationNumber, x.filingNumber,
        x.answers?.businessName, x.answers?.contactName, x.answers?.email
      ].filter(Boolean).join(" ").toLowerCase();
      if (hay.includes(term)) {
        matched.push({
          id: docSnap.id,
          type,
          label: String(x.businessName || x.companyName || x.fullName || x.title || x.serviceTitle || x.reference || x.invoiceNumber || x.applicationReference || docSnap.id),
          reference: String(x.reference || x.applicationReference || x.invoiceNumber || x.matterReference || x.instrumentReference || x.registrationNumber || ""),
          status: String(x.status || x.stage || x.verificationStatus || ""),
          email: String(x.email || x.clientEmail || x.answers?.email || ""),
          createdAt: serializeTimestamp(x.createdAt)
        });
      }
    }
  });

  const totalMatches = matched.length;
  const totalPages = Math.max(1, Math.ceil(totalMatches / pageSize));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * pageSize;

  return {
    results: matched.slice(start, start + pageSize),
    page: safePage,
    pageSize,
    totalMatches,
    totalPages,
    hasMore: safePage < totalPages,
    truncated: snapshots.some((s, i) => s.size === activeSpecs[i][2]),
    searchedCollections: activeSpecs.map(x => x[0])
  };
});


export const assignOperationsTask = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, ["super_admin", "desk_manager"]);
  const taskId = cleanCrmText(request.data?.taskId, 128), assigneeUid = cleanCrmText(request.data?.assigneeUid, 128);
  if (!taskId || !assigneeUid) throw new HttpsError("invalid-argument", "Choose a task and staff assignee.");
  const [taskSnap, staffSnap] = await Promise.all([db.collection("operationsTasks").doc(taskId).get(), db.collection("users").doc(assigneeUid).get()]);
  if (!taskSnap.exists) throw new HttpsError("not-found", "Task not found.");
  if (!staffSnap.exists || staffSnap.data()?.active !== true || !["super_admin", "desk_manager", "registration_officer", "document_reviewer", "finance_officer"].includes(String(staffSnap.data()?.role))) throw new HttpsError("failed-precondition", "Select an active eligible staff member.");
  const name = String(staffSnap.data()?.displayName || staffSnap.data()?.name || staffSnap.data()?.email || assigneeUid);
  await taskSnap.ref.update({ assigneeUid, assigneeName: name, assignedAt: FieldValue.serverTimestamp(), assignedBy: request.auth!.uid, updatedAt: FieldValue.serverTimestamp() });
  await db.collection("auditLogs").add({ action: "operations_task_assigned", targetType: "operations_task", targetId: taskId, actorUid: request.auth!.uid, actorRole: role, changes: { assigneeUid, assigneeName: name }, createdAt: FieldValue.serverTimestamp() });
  return { success: true, assigneeName: name };
});


// Phase 14 — opt-in staff task reminders and controlled escalation queue.
export const saveOperationsNotificationPreference = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Sign in to update notification preferences.");
  const userRef = db.collection("users").doc(uid);
  const userSnap = await userRef.get();
  if (!userSnap.exists || userSnap.data()?.active !== true) throw new HttpsError("permission-denied", "An active staff account is required.");
  const enabled = request.data?.emailEnabled === true;
  await userRef.update({ taskEmailNotificationsEnabled: enabled, taskEmailNotificationsUpdatedAt: FieldValue.serverTimestamp() });
  await db.collection("auditLogs").add({
    action: "operations_task_email_preference_updated", targetType: "staff_user", targetId: uid,
    actorUid: uid, actorRole: String(userSnap.data()?.role || "staff"), changes: { emailEnabled: enabled }, createdAt: FieldValue.serverTimestamp()
  });
  return { success: true, emailEnabled: enabled };
});

export const queueDailyOperationsTaskReminders = onSchedule({ schedule: "every day 09:00", timeZone: "Africa/Lagos", region: "europe-west1" }, async () => {
  const today = new Date().toISOString().slice(0, 10);
  const dayStart = new Date(`${today}T00:00:00.000Z`);
  const tasks = await db.collection("operationsTasks").orderBy("createdAt", "desc").limit(500).get();
  let queued = 0;
  for (const taskDoc of tasks.docs) {
    const task = taskDoc.data();
    if (["completed", "cancelled"].includes(String(task.status))) continue;
    const dueDate = String(task.dueDate || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || dueDate > today) continue;
    const assigneeUid = String(task.assigneeUid || "");
    if (!assigneeUid) continue;
    const assigneeSnap = await db.collection("users").doc(assigneeUid).get();
    if (!assigneeSnap.exists) continue;
    const assignee = assigneeSnap.data()!;
    if (assignee.active !== true || assignee.taskEmailNotificationsEnabled !== true) continue;
    const destination = String(assignee.email || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(destination)) continue;
    const overdueDays = Math.max(0, Math.floor((dayStart.getTime() - new Date(`${dueDate}T00:00:00.000Z`).getTime()) / 86400000));
    const reminderId = `task-${taskDoc.id}-${today}`;
    const reminderRef = db.collection("operationsTaskReminders").doc(reminderId);
    const created = await db.runTransaction(async tx => {
      const exists = await tx.get(reminderRef);
      if (exists.exists) return false;
      tx.create(reminderRef, {
        taskId: taskDoc.id, taskTitle: String(task.title || "Operations task"), assigneeUid,
        assigneeEmail: destination, dueDate, overdueDays, priority: String(task.priority || "medium"),
        status: "queued", createdAt: FieldValue.serverTimestamp()
      });
      return true;
    });
    if (created) queued++;
  }
  await db.collection("systemJobs").doc(`task-reminders-${today}`).set({
    job: "daily_operations_task_reminders", queued,
    completedAt: FieldValue.serverTimestamp()
  }, { merge: true });
});

export const deliverOperationsTaskReminder = onDocumentCreated({
  document: "operationsTaskReminders/{reminderId}", region: "europe-west1", secrets: [sendgridApiKey]
}, async event => {
  const reminder = event.data?.data();
  if (!reminder || !sendgridApiKey.value() || !sendgridFromEmail.value()) {
    await event.data?.ref.update({ status: "skipped", reason: "Email provider is not configured.", processedAt: FieldValue.serverTimestamp() });
    return;
  }
  const overdueDays = Number(reminder.overdueDays || 0);
  const deadlineText = overdueDays > 0 ? `This task is ${overdueDays} day(s) overdue.` : "This task is due today.";
  const response = await fetch("https://api.sendgrid.com/v3/mail/send", {
    method: "POST", headers: {
      Authorization: `Bearer ${sendgridApiKey.value()}`, "Content-Type": "application/json"
    },
    body: JSON.stringify({
      personalizations: [{ to: [{ email: String(reminder.assigneeEmail) }] }], from: { email: sendgridFromEmail.value() },
      subject: `ONE UME task reminder: ${String(reminder.taskTitle).slice(0, 100)}`,
      content: [{ type: "text/plain", value: `Hello,\n\n${deadlineText}\n\nTask: ${reminder.taskTitle}\nDue date: ${reminder.dueDate}\nPriority: ${reminder.priority}\n\nPlease sign in to the ONE UME Work Queue to update the task or request assistance.\n\nONE UNIVERSAL MARKETS` }]
    })
  });
  await event.data!.ref.update({ status: response.ok ? "sent" : "failed", providerStatus: response.status, processedAt: FieldValue.serverTimestamp() });
  await db.collection("notificationDeliveries").add({
    eventId: event.id, channel: "staff_task_email", destinationHash: createHash("sha256").update(String(reminder.assigneeEmail)).digest("hex").slice(0, 24),
    status: response.ok ? "sent" : "failed", providerStatus: response.status, createdAt: FieldValue.serverTimestamp()
  });
});

// Phase 17: configurable service catalogue administration.
export const listServiceCatalog = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  await requireStaff(request.auth?.uid, staffRoles);
  const snap = await db.collection("serviceCatalog").limit(200).get();
  const persisted = new Map<string, ServiceDefinition>();
  for (const docSnap of snap.docs) {
    persisted.set(docSnap.id, { id: docSnap.id, ...(docSnap.data() as Omit<ServiceDefinition, "id">) });
  }
  const merged = new Map<string, ServiceDefinition & { persisted: boolean }>();
  for (const item of defaultServiceCatalog) {
    merged.set(item.id, { ...item, persisted: false });
  }
  for (const [id, item] of persisted.entries()) {
    merged.set(id, { ...item, persisted: true });
  }
  const servicesList = Array.from(merged.values()).sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title));
  return { services: servicesList, persistedCount: persisted.size };
});

export const saveServiceCatalogItem = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, ["super_admin", "desk_manager"]);
  const item = sanitizeServiceCatalogInput(request.data);
  const ref = db.collection("serviceCatalog").doc(item.id);
  const auditRef = db.collection("auditLogs").doc();
  await db.runTransaction(async tx => {
    tx.set(ref, {
      ...item,
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: request.auth!.uid,
      updatedByRole: role
    }, { merge: false });
    tx.create(auditRef, {
      action: "service_catalog_saved",
      targetType: "service_catalog",
      targetId: item.id,
      actorUid: request.auth!.uid,
      actorRole: role,
      changes: {
        title: item.title,
        active: item.active,
        verificationStatus: item.verificationStatus,
        lastVerified: item.lastVerified,
        authorityLevelRequired: item.authorityLevelRequired,
        fieldCount: item.fields.length,
        requiredDocumentCount: item.requiredDocuments.length
      },
      createdAt: FieldValue.serverTimestamp()
    });
  });
  return { success: true, serviceId: item.id };
});

export const seedServiceCatalog = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, ["super_admin", "desk_manager"]);
  const existingSnap = await db.collection("serviceCatalog").get();
  const existingIds = new Set(existingSnap.docs.map(d => d.id));
  const batch = db.batch();
  let createdCount = 0;
  for (const item of defaultServiceCatalog) {
    if (existingIds.has(item.id)) continue;
    batch.set(db.collection("serviceCatalog").doc(item.id), {
      ...item,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: request.auth!.uid,
      updatedByRole: role
    });
    createdCount++;
  }
  if (createdCount > 0) {
    batch.set(db.collection("auditLogs").doc(), {
      action: "service_catalog_seeded",
      targetType: "service_catalog",
      targetId: "bulk_seed",
      actorUid: request.auth!.uid,
      actorRole: role,
      changes: { createdCount },
      createdAt: FieldValue.serverTimestamp()
    });
    await batch.commit();
  }
  return { success: true, createdCount };
});

// Phase 18: IPO Nigeria and Intellectual Property Desk.
const ipStaffRoles = ["super_admin", "desk_manager", "registration_officer"];
const ipReadRoles = ["super_admin", "desk_manager", "registration_officer", "document_reviewer", "auditor"];

async function verifyEligibleIpAgent(agentId: string, requiredSpecialty: "trademark" | "patent" | "industrial_design") {
  const agentSnap = await db.collection("ipAgents").doc(agentId).get();
  if (!agentSnap.exists) throw new HttpsError("not-found", "Selected IP agent or lawyer was not found.");
  const agent = agentSnap.data()!;
  if (agent.active !== true || agent.verified !== true) {
    throw new HttpsError("failed-precondition", "Assigned external IP agent or lawyer must be active and verified.");
  }
  const specialties = Array.isArray(agent.specialties) ? agent.specialties : [];
  if (!specialties.includes(requiredSpecialty)) {
    throw new HttpsError("failed-precondition", `Selected agent is not registered for ${requiredSpecialty.replace("_", " ")} matters.`);
  }
  return {
    id: agentSnap.id,
    name: `${String(agent.fullName || "")}${agent.firmName ? ` (${String(agent.firmName)})` : ""}`,
    registrationNumber: String(agent.registrationNumber || "")
  };
}

async function hasVerifiedApplicationAuthority(applicationId: string): Promise<boolean> {
  const snap = await db.collection("filingAuthorities").where("applicationId", "==", applicationId).limit(20).get();
  const nowMs = Date.now();
  return snap.docs.some(d => {
    const authData = d.data();
    if (authData.status !== "verified" || Number(authData.level || 1) < 2) return false;
    if (authData.expiresAt && new Date(String(authData.expiresAt)).getTime() <= nowMs) return false;
    return true;
  });
}

function serializeTimestamp(val: any): string | null {
  if (!val) return null;
  if (typeof val === "string") return val;
  if (typeof val.toDate === "function") return val.toDate().toISOString();
  return null;
}

export const listIpDesk = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, ipReadRoles);
  const [mattersSnap, searchesSnap, agentsSnap, appsSnap] = await Promise.all([
    db.collection("ipMatters").orderBy("createdAt", "desc").limit(250).get(),
    db.collection("ipSearches").orderBy("createdAt", "desc").limit(250).get(),
    db.collection("ipAgents").orderBy("createdAt", "desc").limit(150).get(),
    db.collection("applications").orderBy("createdAt", "desc").limit(200).get()
  ]);

  const matters = mattersSnap.docs.map(d => {
    const data = d.data();
    return {
      id: d.id,
      ...data,
      renewalAlert: isIpRenewalDueSoon(typeof data.renewalDueDate === "string" ? data.renewalDueDate : ""),
      createdAt: serializeTimestamp(data.createdAt),
      updatedAt: serializeTimestamp(data.updatedAt)
    };
  });
  const searches = searchesSnap.docs.map(d => {
    const data = d.data();
    return {
      id: d.id,
      ...data,
      createdAt: serializeTimestamp(data.createdAt),
      updatedAt: serializeTimestamp(data.updatedAt)
    };
  });
  const agents = agentsSnap.docs.map(d => {
    const data = d.data();
    return {
      id: d.id,
      ...data,
      createdAt: serializeTimestamp(data.createdAt),
      updatedAt: serializeTimestamp(data.updatedAt)
    };
  });
  const applications = appsSnap.docs
    .map(d => {
      const data = d.data();
      return {
        id: d.id,
        reference: String(data.reference || d.id),
        serviceId: String(data.serviceId || ""),
        serviceTitle: String(data.serviceTitle || ""),
        clientEmail: String(data.answers?.email || ""),
        clientName: String(data.answers?.businessName || data.answers?.contactName || "")
      };
    })
    .filter(a => ["trademark", "trademark-renewal", "patent", "industrial-design", "copyright", "other"].includes(a.serviceId));

  const today = new Date().toISOString().slice(0, 10);
  const metrics = {
    totalMatters: matters.length,
    trademarkCount: matters.filter((m: any) => m.matterType === "trademark_registration" || m.matterType === "trademark_renewal").length,
    patentAndDesignCount: matters.filter((m: any) => m.matterType === "patent" || m.matterType === "industrial_design").length,
    openSearches: searches.filter((s: any) => s.status === "requested" || s.status === "in_progress").length,
    renewalsDueSoon: matters.filter((m: any) => {
      const alert = isIpRenewalDueSoon(m.renewalDueDate, today);
      return alert === "due_soon" || alert === "overdue";
    }).length,
    verifiedAgents: agents.filter((a: any) => a.active === true && a.verified === true).length
  };

  return { role, matters, searches, agents, applications, metrics };
});

export const saveIpAgent = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, ["super_admin", "desk_manager"]);
  const input = sanitizeIpAgentInput(request.data);
  const ref = input.id ? db.collection("ipAgents").doc(input.id) : db.collection("ipAgents").doc();
  const { id: _, ...fields } = input;
  const auditRef = db.collection("auditLogs").doc();

  await db.runTransaction(async tx => {
    const existing = await tx.get(ref);
    tx.set(ref, {
      ...fields,
      ...(existing.exists ? {} : { createdAt: FieldValue.serverTimestamp(), createdBy: request.auth!.uid }),
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: request.auth!.uid,
      updatedByRole: role
    }, { merge: true });
    tx.create(auditRef, {
      action: existing.exists ? "ip_agent_updated" : "ip_agent_created",
      targetType: "ip_agent",
      targetId: ref.id,
      actorUid: request.auth!.uid,
      actorRole: role,
      changes: {
        fullName: fields.fullName,
        credentialType: fields.credentialType,
        registrationNumber: fields.registrationNumber,
        verified: fields.verified,
        active: fields.active
      },
      createdAt: FieldValue.serverTimestamp()
    });
  });

  return { success: true, agentId: ref.id };
});

export const requestIpSearch = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Authentication is required.");
  await enforceEndpointRateLimit("requestIpSearch", uid);

  const profileSnap = await db.collection("users").doc(uid).get();
  const isStaff = profileSnap.exists && profileSnap.data()?.active === true && ipStaffRoles.includes(String(profileSnap.data()?.role));

  const payload = sanitizeIpSearchInput(request.data);
  const raw = (request.data && typeof request.data === "object" ? request.data : {}) as Record<string, unknown>;

  let clientEmail = "";
  let clientName = "";
  let applicationReference: string | null = null;

  if (isStaff) {
    clientEmail = typeof raw.clientEmail === "string" ? raw.clientEmail.trim().toLowerCase() : "";
    clientName = typeof raw.clientName === "string" ? raw.clientName.trim().slice(0, 160) : "";
    if (payload.applicationId) {
      const appSnap = await db.collection("applications").doc(payload.applicationId).get();
      if (!appSnap.exists) throw new HttpsError("not-found", "Application not found.");
      const appData = appSnap.data()!;
      applicationReference = String(appData.reference || appSnap.id);
      if (!clientEmail) clientEmail = String(appData.answers?.email || "").trim().toLowerCase();
      if (!clientName) clientName = String(appData.answers?.businessName || appData.answers?.contactName || "");
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail)) {
      throw new HttpsError("invalid-argument", "Provide a valid client email address.");
    }
  } else {
    const client = requireVerifiedClient(request);
    clientEmail = client.email;
    clientName = String(request.auth?.token.name || client.email);
    if (payload.applicationId) {
      const appSnap = await getOwnedApplication(payload.applicationId, client.email);
      const appData = appSnap.data()!;
      applicationReference = String(appData.reference || appSnap.id);
      clientName = String(appData.answers?.businessName || appData.answers?.contactName || clientName);
    }
  }

  const ref = db.collection("ipSearches").doc();
  const searchReference = `UME-TMS-${new Date().getFullYear()}-${ref.id.slice(0, 6).toUpperCase()}`;
  const auditRef = db.collection("auditLogs").doc();

  await db.runTransaction(async tx => {
    tx.create(ref, {
      searchReference,
      markName: payload.markName,
      markType: payload.markType,
      niceClasses: payload.niceClasses,
      goodsServices: payload.goodsServices,
      applicationId: payload.applicationId,
      applicationReference,
      clientEmail,
      clientName: clientName || clientEmail,
      status: "requested" as IpSearchStatus,
      findingsSummary: "",
      conflictingMarks: "",
      agentId: null,
      agentName: null,
      requestedByUid: uid,
      requestedByType: isStaff ? "staff" : "client",
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
    if (payload.applicationId) {
      tx.create(db.collection("applicationEvents").doc(), {
        applicationId: payload.applicationId,
        reference: applicationReference || payload.applicationId,
        eventType: "ip_search_requested",
        actorType: isStaff ? "staff" : "client",
        actorUid: uid,
        description: `Trademark availability search (${searchReference}) requested for "${payload.markName}" in Nice Class(es) ${payload.niceClasses.join(", ")}.`,
        publicDescription: `Trademark availability search (${searchReference}) requested for "${payload.markName}".`,
        createdAt: FieldValue.serverTimestamp()
      });
    }
    tx.create(auditRef, {
      action: "ip_search_requested",
      targetType: "ip_search",
      targetId: ref.id,
      actorUid: uid,
      actorRole: isStaff ? String(profileSnap.data()?.role) : "client",
      changes: { searchReference, markName: payload.markName, niceClasses: payload.niceClasses },
      createdAt: FieldValue.serverTimestamp()
    });
  });

  return { success: true, searchId: ref.id, searchReference };
});

export const updateIpSearch = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, ipStaffRoles);
  const d = (request.data && typeof request.data === "object" ? request.data : {}) as Record<string, unknown>;
  const searchId = typeof d.searchId === "string" ? d.searchId.trim() : "";
  const status = typeof d.status === "string" ? d.status.trim() as IpSearchStatus : "in_progress";
  if (!/^[A-Za-z0-9]{10,40}$/.test(searchId)) throw new HttpsError("invalid-argument", "Invalid search ID.");
  if (!ipSearchStatuses.includes(status)) throw new HttpsError("invalid-argument", "Select a valid search status.");

  const findingsSummary = typeof d.findingsSummary === "string" ? d.findingsSummary.trim().slice(0, 2000) : "";
  const conflictingMarks = typeof d.conflictingMarks === "string" ? d.conflictingMarks.trim().slice(0, 1500) : "";
  const registrySearchRef = typeof d.registrySearchRef === "string" ? d.registrySearchRef.trim().slice(0, 100) : "";
  const agentIdInput = typeof d.agentId === "string" ? d.agentId.trim() : "";

  let agentInfo: { id: string; name: string; registrationNumber: string } | null = null;
  if (agentIdInput) {
    agentInfo = await verifyEligibleIpAgent(agentIdInput, "trademark");
  }

  const ref = db.collection("ipSearches").doc(searchId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Trademark search record not found.");
  const existing = snap.data()!;

  const auditRef = db.collection("auditLogs").doc();
  await db.runTransaction(async tx => {
    tx.update(ref, {
      status,
      findingsSummary,
      conflictingMarks,
      registrySearchRef,
      agentId: agentInfo?.id || null,
      agentName: agentInfo?.name || null,
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: request.auth!.uid,
      updatedByRole: role
    });
    if (existing.applicationId) {
      tx.create(db.collection("applicationEvents").doc(), {
        applicationId: existing.applicationId,
        reference: existing.applicationReference || existing.applicationId,
        eventType: "ip_search_updated",
        actorType: "staff",
        actorUid: request.auth!.uid,
        description: `Trademark search ${existing.searchReference} updated to ${status.replaceAll("_", " ")}.`,
        publicDescription: `Trademark availability search (${existing.searchReference}) status updated to ${status.replaceAll("_", " ")}.`,
        createdAt: FieldValue.serverTimestamp()
      });
    }
    tx.create(auditRef, {
      action: "ip_search_updated",
      targetType: "ip_search",
      targetId: searchId,
      actorUid: request.auth!.uid,
      actorRole: role,
      changes: { status, agentId: agentInfo?.id || null, registrySearchRef },
      createdAt: FieldValue.serverTimestamp()
    });
  });

  return { success: true };
});

export const createIpMatter = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, ipStaffRoles);
  const input = sanitizeIpMatterInput(request.data);

  let agentInfo: { id: string; name: string; registrationNumber: string } | null = null;
  if (input.agentId) {
    agentInfo = await verifyEligibleIpAgent(input.agentId, matterSpecialtyForType(input.matterType));
  }

  let applicationReference: string | null = null;
  if (input.applicationId) {
    const appSnap = await db.collection("applications").doc(input.applicationId).get();
    if (!appSnap.exists) throw new HttpsError("not-found", "Linked application not found.");
    applicationReference = String(appSnap.data()?.reference || appSnap.id);
    if (input.stage === "filed") {
      if (!agentInfo) {
        throw new HttpsError("failed-precondition", "Assign a verified external IP agent or lawyer before marking a matter as filed.");
      }
      const hasAuth = await hasVerifiedApplicationAuthority(input.applicationId);
      if (!hasAuth) {
        throw new HttpsError("failed-precondition", "Verify a Level 2/3 filing authority for the linked application before marking as filed.");
      }
    }
  } else if (input.stage === "filed" && !agentInfo) {
    throw new HttpsError("failed-precondition", "Assign a verified external IP agent or lawyer before marking a matter as filed.");
  }

  const ref = db.collection("ipMatters").doc();
  const matterReference = `UME-IP-${new Date().getFullYear()}-${ref.id.slice(0, 6).toUpperCase()}`;
  const auditRef = db.collection("auditLogs").doc();

  await db.runTransaction(async tx => {
    tx.create(ref, {
      matterReference,
      ...input,
      applicationReference,
      agentName: agentInfo?.name || null,
      agentRegistrationNumber: agentInfo?.registrationNumber || null,
      createdAt: FieldValue.serverTimestamp(),
      createdBy: request.auth!.uid,
      createdByRole: role,
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: request.auth!.uid
    });
    if (input.applicationId) {
      tx.create(db.collection("applicationEvents").doc(), {
        applicationId: input.applicationId,
        reference: applicationReference || input.applicationId,
        eventType: "ip_matter_created",
        actorType: "staff",
        actorUid: request.auth!.uid,
        description: `IPO Nigeria ${input.matterType.replaceAll("_", " ")} matter (${matterReference}) opened for "${input.title}".`,
        publicDescription: `IP desk workspace (${matterReference}) opened for "${input.title}".`,
        createdAt: FieldValue.serverTimestamp()
      });
    }
    tx.create(auditRef, {
      action: "ip_matter_created",
      targetType: "ip_matter",
      targetId: ref.id,
      actorUid: request.auth!.uid,
      actorRole: role,
      changes: {
        matterReference,
        matterType: input.matterType,
        stage: input.stage,
        agentId: agentInfo?.id || null
      },
      createdAt: FieldValue.serverTimestamp()
    });
  });

  return { success: true, matterId: ref.id, matterReference };
});

export const updateIpMatter = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, ipStaffRoles);
  const d = (request.data && typeof request.data === "object" ? request.data : {}) as Record<string, unknown>;
  const matterId = typeof d.matterId === "string" ? d.matterId.trim() : "";
  const stage = typeof d.stage === "string" ? d.stage.trim() as IpMatterStage : "intake";
  if (!/^[A-Za-z0-9]{10,40}$/.test(matterId)) throw new HttpsError("invalid-argument", "Invalid IP matter ID.");
  if (!ipMatterStages.includes(stage)) throw new HttpsError("invalid-argument", "Select a valid IP matter stage.");

  const ref = db.collection("ipMatters").doc(matterId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "IP matter not found.");
  const existing = snap.data()!;
  const matterType = String(existing.matterType) as IpMatterType;

  const agentIdInput = typeof d.agentId === "string" ? d.agentId.trim() : "";
  let agentInfo: { id: string; name: string; registrationNumber: string } | null = null;
  if (agentIdInput) {
    agentInfo = await verifyEligibleIpAgent(agentIdInput, matterSpecialtyForType(matterType));
  }

  if (stage === "filed") {
    if (!agentInfo) {
      throw new HttpsError("failed-precondition", "Assign a verified external IP agent or lawyer before marking a matter as filed.");
    }
    if (existing.applicationId) {
      const hasAuth = await hasVerifiedApplicationAuthority(String(existing.applicationId));
      if (!hasAuth) {
        throw new HttpsError("failed-precondition", "Verify a Level 2/3 filing authority on the linked application before marking as filed.");
      }
    }
  }

  const niceClasses =
    (matterType === "trademark_registration" || matterType === "trademark_renewal") && Array.isArray(d.niceClasses)
      ? normalizeNiceClasses(d.niceClasses)
      : existing.niceClasses || [];

  const cleanDate = (val: unknown, label: string) => {
    const str = typeof val === "string" ? val.trim().slice(0, 20) : "";
    if (!str) return "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) throw new HttpsError("invalid-argument", `${label} must use YYYY-MM-DD format.`);
    return str;
  };

  const updates = {
    stage,
    agentId: agentInfo?.id || null,
    agentName: agentInfo?.name || null,
    agentRegistrationNumber: agentInfo?.registrationNumber || null,
    niceClasses,
    filingNumber: typeof d.filingNumber === "string" ? d.filingNumber.trim().slice(0, 100) : String(existing.filingNumber || ""),
    certificateNumber: typeof d.certificateNumber === "string" ? d.certificateNumber.trim().slice(0, 100) : String(existing.certificateNumber || ""),
    filingDate: cleanDate(d.filingDate, "Filing date"),
    registrationDate: cleanDate(d.registrationDate, "Registration date"),
    renewalDueDate: cleanDate(d.renewalDueDate, "Renewal due date"),
    priorityClaimDate: cleanDate(d.priorityClaimDate, "Priority claim date"),
    disclosureStatus: typeof d.disclosureStatus === "string" ? d.disclosureStatus.trim().slice(0, 40) : String(existing.disclosureStatus || ""),
    notes: typeof d.notes === "string" ? d.notes.trim().slice(0, 2000) : String(existing.notes || ""),
    updatedAt: FieldValue.serverTimestamp(),
    updatedBy: request.auth!.uid,
    updatedByRole: role
  };

  const auditRef = db.collection("auditLogs").doc();
  await db.runTransaction(async tx => {
    tx.update(ref, updates);
    if (existing.applicationId) {
      tx.create(db.collection("applicationEvents").doc(), {
        applicationId: existing.applicationId,
        reference: existing.applicationReference || existing.applicationId,
        eventType: "ip_matter_updated",
        actorType: "staff",
        actorUid: request.auth!.uid,
        description: `IP matter ${existing.matterReference} updated to ${stage.replaceAll("_", " ")}.`,
        publicDescription: `Your IPO Nigeria matter (${existing.matterReference} · ${existing.title}) moved to ${stage.replaceAll("_", " ")}.`,
        createdAt: FieldValue.serverTimestamp()
      });
    }
    tx.create(auditRef, {
      action: "ip_matter_updated",
      targetType: "ip_matter",
      targetId: matterId,
      actorUid: request.auth!.uid,
      actorRole: role,
      changes: {
        stage,
        agentId: agentInfo?.id || null,
        filingNumber: updates.filingNumber,
        certificateNumber: updates.certificateNumber,
        renewalDueDate: updates.renewalDueDate
      },
      createdAt: FieldValue.serverTimestamp()
    });
  });

  return { success: true };
});

export const getClientIpPortfolio = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const client = requireVerifiedClient(request);
  const [mattersSnap, searchesSnap] = await Promise.all([
    db.collection("ipMatters").where("clientEmail", "==", client.email).limit(100).get(),
    db.collection("ipSearches").where("clientEmail", "==", client.email).limit(100).get()
  ]);
  const today = new Date().toISOString().slice(0, 10);
  const matters = mattersSnap.docs
    .map(d => {
      const data = d.data();
      return {
        id: d.id,
        matterReference: data.matterReference,
        matterType: data.matterType,
        title: data.title,
        stage: data.stage,
        niceClasses: data.niceClasses || [],
        filingNumber: data.filingNumber || "",
        certificateNumber: data.certificateNumber || "",
        filingDate: data.filingDate || "",
        registrationDate: data.registrationDate || "",
        renewalDueDate: data.renewalDueDate || "",
        renewalAlert: isIpRenewalDueSoon(typeof data.renewalDueDate === "string" ? data.renewalDueDate : "", today),
        agentName: data.agentName || null,
        applicationId: data.applicationId || null,
        createdAt: serializeTimestamp(data.createdAt),
        updatedAt: serializeTimestamp(data.updatedAt)
      };
    })
    .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));

  const searches = searchesSnap.docs
    .map(d => {
      const data = d.data();
      return {
        id: d.id,
        searchReference: data.searchReference,
        markName: data.markName,
        markType: data.markType,
        niceClasses: data.niceClasses || [],
        status: data.status,
        findingsSummary: data.findingsSummary || "",
        conflictingMarks: data.conflictingMarks || "",
        registrySearchRef: data.registrySearchRef || "",
        createdAt: serializeTimestamp(data.createdAt),
        updatedAt: serializeTimestamp(data.updatedAt)
      };
    })
    .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));

  return { matters, searches };
});

// Phase 19: Universal Signature and Legal Document Execution.
const signingStaffRoles = ["super_admin", "desk_manager", "registration_officer"];
const signingReadRoles = ["super_admin", "desk_manager", "registration_officer", "document_reviewer", "auditor"];

export const createExecutionInstrument = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Authentication is required.");
  const profileSnap = await db.collection("users").doc(uid).get();
  const isStaff = profileSnap.exists && profileSnap.data()?.active === true && signingStaffRoles.includes(String(profileSnap.data()?.role));

  const d = (request.data && typeof request.data === "object" ? request.data : {}) as Record<string, unknown>;
  const applicationId = typeof d.applicationId === "string" ? d.applicationId.trim() : "";
  const instrumentType = typeof d.instrumentType === "string" ? d.instrumentType.trim() as InstrumentType : "letter_of_authorisation";
  if (!/^[A-Za-z0-9]{10,40}$/.test(applicationId)) throw new HttpsError("invalid-argument", "Choose a valid application.");
  if (!instrumentTypes.includes(instrumentType)) throw new HttpsError("invalid-argument", "Choose a valid instrument type.");

  const appSnap = isStaff
    ? await db.collection("applications").doc(applicationId).get()
    : await getOwnedApplication(applicationId, requireVerifiedClient(request).email);
  if (!appSnap.exists) throw new HttpsError("not-found", "Application not found.");
  const app = appSnap.data()!;

  const authorityLevelNum = Number(d.authorityLevel || app.authorityLevelRequired || 1);
  const authorityLevel: 1 | 2 | 3 = authorityLevelNum === 3 ? 3 : authorityLevelNum === 2 ? 2 : 1;
  const requiresWitness = d.requiresWitness === true || instrumentType === "special_power_of_attorney";
  const requiresCountersignature = d.requiresCountersignature === true;
  const notarisationRequired = d.notarisationRequired === true;

  const built = buildInstrumentDocument({
    instrumentType,
    applicationReference: String(app.reference || appSnap.id),
    serviceTitle: String(app.serviceTitle || "Regulatory service"),
    authority: String(app.authority || "Relevant regulatory authority"),
    authorityLevel,
    clientName: String(app.answers?.contactName || app.answers?.businessName || "Client"),
    businessName: String(app.answers?.businessName || ""),
    clientEmail: String(app.answers?.email || "").trim().toLowerCase(),
    agentName: typeof d.agentName === "string" ? d.agentName.trim().slice(0, 140) : undefined,
    agentRegistrationNumber: typeof d.agentRegistrationNumber === "string" ? d.agentRegistrationNumber.trim().slice(0, 80) : undefined,
    customClause: typeof d.customClause === "string" ? d.customClause.trim().slice(0, 1200) : undefined
  });

  const ref = db.collection("executionInstruments").doc();
  const instrumentReference = `UME-SIG-${new Date().getFullYear()}-${ref.id.slice(0, 6).toUpperCase()}`;
  const auditRef = db.collection("auditLogs").doc();

  await db.runTransaction(async tx => {
    tx.create(ref, {
      instrumentReference,
      applicationId,
      applicationReference: String(app.reference || appSnap.id),
      serviceId: String(app.serviceId || ""),
      serviceTitle: String(app.serviceTitle || ""),
      clientEmail: String(app.answers?.email || "").trim().toLowerCase(),
      clientName: String(app.answers?.contactName || app.answers?.businessName || "Client"),
      instrumentType,
      title: built.title,
      authorityLevel,
      bodyText: built.bodyText,
      documentBodyHash: built.documentBodyHash,
      evidenceHash: built.documentBodyHash,
      pdfSha256: null,
      requiresWitness,
      requiresCountersignature,
      notarisationRequired,
      notarisationStatus: notarisationRequired ? "pending_notarisation" : "not_required",
      notaryName: null,
      notaryLicenseNumber: null,
      notarisedDate: null,
      notarisedDocumentId: null,
      clientSigner: null,
      witnessSigner: null,
      countersigner: null,
      status: "awaiting_client_signature" as InstrumentStatus,
      createdBy: uid,
      createdByRole: isStaff ? String(profileSnap.data()?.role) : "client",
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
    tx.create(db.collection("applicationEvents").doc(), {
      applicationId,
      reference: String(app.reference || appSnap.id),
      eventType: "execution_instrument_created",
      actorType: isStaff ? "staff" : "client",
      actorUid: uid,
      description: `Execution instrument ${instrumentReference} (${built.title}) prepared for signature.`,
      publicDescription: `Legal instrument (${instrumentReference} · ${built.title}) is ready for your signature.`,
      createdAt: FieldValue.serverTimestamp()
    });
    tx.create(auditRef, {
      action: "execution_instrument_created",
      targetType: "execution_instrument",
      targetId: ref.id,
      actorUid: uid,
      actorRole: isStaff ? String(profileSnap.data()?.role) : "client",
      changes: {
        instrumentReference,
        instrumentType,
        documentBodyHash: built.documentBodyHash,
        requiresWitness,
        requiresCountersignature,
        notarisationRequired
      },
      createdAt: FieldValue.serverTimestamp()
    });
  });

  return { success: true, instrumentId: ref.id, instrumentReference, documentBodyHash: built.documentBodyHash };
});

export const signExecutionInstrument = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const client = requireVerifiedClient(request);
  await enforceEndpointRateLimit("signExecutionInstrument", client.uid);
  const d = (request.data && typeof request.data === "object" ? request.data : {}) as Record<string, unknown>;
  const instrumentId = typeof d.instrumentId === "string" ? d.instrumentId.trim() : "";
  if (!/^[A-Za-z0-9]{10,40}$/.test(instrumentId)) throw new HttpsError("invalid-argument", "Invalid instrument ID.");
  if (d.acknowledged !== true) throw new HttpsError("failed-precondition", "Confirm execution acknowledgement before signing.");

  const signerName = typeof d.signerName === "string" ? d.signerName.trim().slice(0, 140) : "";
  if (signerName.length < 3) throw new HttpsError("invalid-argument", "Enter the full legal name of the signer.");
  const clientStrokes = sanitizeStrokes(d.strokes, "Primary signature");

  const ref = db.collection("executionInstruments").doc(instrumentId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Execution instrument not found.");
  const inst = snap.data()!;
  if (String(inst.clientEmail || "").trim().toLowerCase() !== client.email) {
    throw new HttpsError("permission-denied", "You can only sign instruments issued for your verified account.");
  }
  if (inst.status !== "awaiting_client_signature") {
    throw new HttpsError("failed-precondition", "This instrument has already been signed or is no longer open for client signing.");
  }

  let witnessSigner: {
    name: string;
    email: string;
    relationship: string;
    signedAt: string;
    hash: string;
    strokes: ReturnType<typeof sanitizeStrokes>;
  } | null = null;
  const hasWitnessInput = Boolean(typeof d.witnessName === "string" && d.witnessName.trim());
  if (inst.requiresWitness === true || hasWitnessInput) {
    const witnessName = typeof d.witnessName === "string" ? d.witnessName.trim().slice(0, 140) : "";
    const witnessEmail = typeof d.witnessEmail === "string" ? d.witnessEmail.trim().toLowerCase().slice(0, 160) : "";
    const witnessRelationship = typeof d.witnessRelationship === "string" ? d.witnessRelationship.trim().slice(0, 100) : "Witness";
    if (witnessName.length < 3 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(witnessEmail)) {
      throw new HttpsError("invalid-argument", "Provide witness full name and valid email address.");
    }
    if (witnessEmail === client.email) {
      throw new HttpsError("invalid-argument", "The witness email must be different from the primary signer.");
    }
    const witnessStrokes = sanitizeStrokes(d.witnessStrokes, "Witness signature");
    const witnessSignedAt = new Date().toISOString();
    witnessSigner = {
      name: witnessName,
      email: witnessEmail,
      relationship: witnessRelationship || "Witness",
      signedAt: witnessSignedAt,
      hash: sha256Hex(JSON.stringify({ witnessName, witnessEmail, witnessStrokes, witnessSignedAt })),
      strokes: witnessStrokes
    };
  }

  const signedAtISO = new Date().toISOString();
  const clientSignatureHash = sha256Hex(JSON.stringify({ signerName, email: client.email, clientStrokes, signedAtISO }));
  const clientSigner = {
    uid: client.uid,
    name: signerName,
    email: client.email,
    signedAt: signedAtISO,
    hash: clientSignatureHash,
    strokes: clientStrokes
  };
  const evidenceHash = computeEvidenceChainHash({
    documentBodyHash: String(inst.documentBodyHash),
    clientEmail: client.email,
    signerName,
    clientSignatureHash,
    signedAtISO,
    witnessSignatureHash: witnessSigner?.hash || null
  });

  const nextStatus: InstrumentStatus = inst.requiresCountersignature
    ? "awaiting_countersignature"
    : inst.notarisationRequired
    ? "awaiting_notarisation"
    : "executed";

  const { pdfSha256 } = generateSignedPdfBuffer({
    instrumentReference: String(inst.instrumentReference),
    title: String(inst.title),
    status: nextStatus,
    bodyText: String(inst.bodyText),
    documentBodyHash: String(inst.documentBodyHash),
    evidenceHash,
    clientSigner,
    witnessSigner,
    notarisation: {
      required: inst.notarisationRequired === true,
      status: String(inst.notarisationStatus || "not_required")
    }
  });

  const ipDigest = sha256Hex(request.rawRequest.ip || "unknown").slice(0, 32);
  const userAgent = String(request.rawRequest.headers["user-agent"] || "").slice(0, 220);

  await db.runTransaction(async tx => {
    tx.update(ref, {
      clientSigner,
      witnessSigner,
      evidenceHash,
      pdfSha256,
      status: nextStatus,
      signedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
    tx.create(db.collection("signingEvidence").doc(), {
      instrumentId,
      instrumentReference: inst.instrumentReference,
      applicationId: inst.applicationId,
      role: "client",
      signerUid: client.uid,
      signerName,
      signerEmail: client.email,
      documentBodyHash: inst.documentBodyHash,
      signatureHash: clientSignatureHash,
      witnessSignatureHash: witnessSigner?.hash || null,
      evidenceHash,
      pdfSha256,
      ipDigest,
      userAgent,
      createdAt: FieldValue.serverTimestamp()
    });
    tx.create(db.collection("applicationEvents").doc(), {
      applicationId: inst.applicationId,
      reference: inst.applicationReference || inst.applicationId,
      eventType: "execution_instrument_signed",
      actorType: "client",
      actorUid: client.uid,
      description: `Instrument ${inst.instrumentReference} signed by ${signerName}${witnessSigner ? ` and witnessed by ${witnessSigner.name}` : ""}.`,
      publicDescription: `Signed ${inst.title} (${inst.instrumentReference}). Status: ${nextStatus.replaceAll("_", " ")}.`,
      createdAt: FieldValue.serverTimestamp()
    });
    tx.create(db.collection("auditLogs").doc(), {
      action: "execution_instrument_signed",
      targetType: "execution_instrument",
      targetId: instrumentId,
      actorUid: client.uid,
      actorRole: "client",
      changes: { nextStatus, evidenceHash, pdfSha256, witnessed: Boolean(witnessSigner) },
      createdAt: FieldValue.serverTimestamp()
    });
  });

  return { success: true, status: nextStatus, evidenceHash, pdfSha256 };
});

export const countersignExecutionInstrument = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, signingStaffRoles);
  const d = (request.data && typeof request.data === "object" ? request.data : {}) as Record<string, unknown>;
  const instrumentId = typeof d.instrumentId === "string" ? d.instrumentId.trim() : "";
  const countersignerName = typeof d.countersignerName === "string" ? d.countersignerName.trim().slice(0, 140) : "";
  const roleTitle = typeof d.roleTitle === "string" ? d.roleTitle.trim().slice(0, 100) : role.replaceAll("_", " ");
  if (!/^[A-Za-z0-9]{10,40}$/.test(instrumentId)) throw new HttpsError("invalid-argument", "Invalid instrument ID.");
  if (countersignerName.length < 3) throw new HttpsError("invalid-argument", "Enter the countersigner's full name.");
  const strokes = sanitizeStrokes(d.strokes, "Countersignature");

  const ref = db.collection("executionInstruments").doc(instrumentId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Execution instrument not found.");
  const inst = snap.data()!;
  if (!inst.clientSigner) throw new HttpsError("failed-precondition", "Client signature must be completed before countersigning.");
  if (inst.status !== "awaiting_countersignature") {
    throw new HttpsError("failed-precondition", "This instrument is not awaiting countersignature.");
  }

  const signedAtISO = new Date().toISOString();
  const countersignatureHash = sha256Hex(JSON.stringify({ uid: request.auth!.uid, countersignerName, roleTitle, strokes, signedAtISO }));
  const countersigner = {
    uid: request.auth!.uid,
    name: countersignerName,
    roleTitle,
    signedAt: signedAtISO,
    hash: countersignatureHash,
    strokes
  };
  const evidenceHash = computeEvidenceChainHash({
    documentBodyHash: String(inst.documentBodyHash),
    clientEmail: String(inst.clientEmail),
    signerName: String(inst.clientSigner.name),
    clientSignatureHash: String(inst.clientSigner.hash),
    signedAtISO: String(inst.clientSigner.signedAt),
    witnessSignatureHash: inst.witnessSigner?.hash || null,
    countersignatureHash
  });
  const nextStatus: InstrumentStatus = inst.notarisationRequired ? "awaiting_notarisation" : "executed";

  const { pdfSha256 } = generateSignedPdfBuffer({
    instrumentReference: String(inst.instrumentReference),
    title: String(inst.title),
    status: nextStatus,
    bodyText: String(inst.bodyText),
    documentBodyHash: String(inst.documentBodyHash),
    evidenceHash,
    clientSigner: inst.clientSigner,
    witnessSigner: inst.witnessSigner || null,
    countersigner,
    notarisation: {
      required: inst.notarisationRequired === true,
      status: String(inst.notarisationStatus || "not_required")
    }
  });

  await db.runTransaction(async tx => {
    tx.update(ref, {
      countersigner,
      evidenceHash,
      pdfSha256,
      status: nextStatus,
      updatedAt: FieldValue.serverTimestamp()
    });
    tx.create(db.collection("signingEvidence").doc(), {
      instrumentId,
      instrumentReference: inst.instrumentReference,
      applicationId: inst.applicationId,
      role: "staff_countersigner",
      signerUid: request.auth!.uid,
      signerName: countersignerName,
      documentBodyHash: inst.documentBodyHash,
      signatureHash: countersignatureHash,
      evidenceHash,
      pdfSha256,
      createdAt: FieldValue.serverTimestamp()
    });
    tx.create(db.collection("applicationEvents").doc(), {
      applicationId: inst.applicationId,
      reference: inst.applicationReference || inst.applicationId,
      eventType: "execution_instrument_countersigned",
      actorType: "staff",
      actorUid: request.auth!.uid,
      description: `Instrument ${inst.instrumentReference} countersigned by ${countersignerName} (${roleTitle}).`,
      publicDescription: `${inst.title} (${inst.instrumentReference}) has been countersigned. Status: ${nextStatus.replaceAll("_", " ")}.`,
      createdAt: FieldValue.serverTimestamp()
    });
    tx.create(db.collection("auditLogs").doc(), {
      action: "execution_instrument_countersigned",
      targetType: "execution_instrument",
      targetId: instrumentId,
      actorUid: request.auth!.uid,
      actorRole: role,
      changes: { nextStatus, evidenceHash, pdfSha256 },
      createdAt: FieldValue.serverTimestamp()
    });
  });

  return { success: true, status: nextStatus, evidenceHash, pdfSha256 };
});

export const recordInstrumentNotarisation = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, signingStaffRoles);
  const d = (request.data && typeof request.data === "object" ? request.data : {}) as Record<string, unknown>;
  const instrumentId = typeof d.instrumentId === "string" ? d.instrumentId.trim() : "";
  const notaryName = typeof d.notaryName === "string" ? d.notaryName.trim().slice(0, 140) : "";
  const notaryLicenseNumber = typeof d.notaryLicenseNumber === "string" ? d.notaryLicenseNumber.trim().slice(0, 80) : "";
  const notarisedDate = typeof d.notarisedDate === "string" ? d.notarisedDate.trim().slice(0, 20) : "";
  const notarisedDocumentId = typeof d.notarisedDocumentId === "string" ? d.notarisedDocumentId.trim() : "";

  if (!/^[A-Za-z0-9]{10,40}$/.test(instrumentId)) throw new HttpsError("invalid-argument", "Invalid instrument ID.");
  if (notaryName.length < 3 || !/^\d{4}-\d{2}-\d{2}$/.test(notarisedDate)) {
    throw new HttpsError("invalid-argument", "Provide Notary Public / Commissioner name and valid notarisation date (YYYY-MM-DD).");
  }

  const ref = db.collection("executionInstruments").doc(instrumentId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Execution instrument not found.");
  const inst = snap.data()!;
  if (!inst.clientSigner) throw new HttpsError("failed-precondition", "Client signature is required before recording notarisation.");

  if (notarisedDocumentId) {
    const docSnap = await db.collection("documents").doc(notarisedDocumentId).get();
    if (!docSnap.exists || docSnap.data()?.applicationId !== inst.applicationId) {
      throw new HttpsError("failed-precondition", "Linked notarised document must belong to the same application.");
    }
  }

  const { pdfSha256 } = generateSignedPdfBuffer({
    instrumentReference: String(inst.instrumentReference),
    title: String(inst.title),
    status: "executed",
    bodyText: String(inst.bodyText),
    documentBodyHash: String(inst.documentBodyHash),
    evidenceHash: String(inst.evidenceHash),
    clientSigner: inst.clientSigner,
    witnessSigner: inst.witnessSigner || null,
    countersigner: inst.countersigner || null,
    notarisation: {
      required: true,
      status: "verified",
      notaryName,
      notaryLicenseNumber,
      notarisedDate
    }
  });

  await db.runTransaction(async tx => {
    tx.update(ref, {
      notarisationStatus: "verified",
      notaryName,
      notaryLicenseNumber,
      notarisedDate,
      notarisedDocumentId: notarisedDocumentId || null,
      pdfSha256,
      status: "executed",
      updatedAt: FieldValue.serverTimestamp()
    });
    tx.create(db.collection("applicationEvents").doc(), {
      applicationId: inst.applicationId,
      reference: inst.applicationReference || inst.applicationId,
      eventType: "execution_instrument_notarised",
      actorType: "staff",
      actorUid: request.auth!.uid,
      description: `Notarisation verified for ${inst.instrumentReference} (${notaryName}, ${notarisedDate}).`,
      publicDescription: `Notarisation verified for ${inst.title} (${inst.instrumentReference}). Execution is complete.`,
      createdAt: FieldValue.serverTimestamp()
    });
    tx.create(db.collection("auditLogs").doc(), {
      action: "execution_instrument_notarised",
      targetType: "execution_instrument",
      targetId: instrumentId,
      actorUid: request.auth!.uid,
      actorRole: role,
      changes: { notaryName, notaryLicenseNumber, notarisedDate, pdfSha256 },
      createdAt: FieldValue.serverTimestamp()
    });
  });

  return { success: true, status: "executed", pdfSha256 };
});

export const listExecutionInstruments = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Authentication is required.");
  const profileSnap = await db.collection("users").doc(uid).get();
  const isStaff = profileSnap.exists && profileSnap.data()?.active === true && signingReadRoles.includes(String(profileSnap.data()?.role));

  let docs;
  if (isStaff) {
    const snap = await db.collection("executionInstruments").orderBy("createdAt", "desc").limit(200).get();
    docs = snap.docs;
  } else {
    const client = requireVerifiedClient(request);
    const snap = await db.collection("executionInstruments").where("clientEmail", "==", client.email).limit(100).get();
    docs = snap.docs;
  }

  const instruments = docs
    .map(d => {
      const x = d.data();
      return {
        id: d.id,
        instrumentReference: x.instrumentReference,
        applicationId: x.applicationId,
        applicationReference: x.applicationReference,
        serviceTitle: x.serviceTitle,
        clientEmail: x.clientEmail,
        clientName: x.clientName,
        instrumentType: x.instrumentType,
        title: x.title,
        authorityLevel: x.authorityLevel,
        bodyText: x.bodyText,
        documentBodyHash: x.documentBodyHash,
        evidenceHash: x.evidenceHash,
        pdfSha256: x.pdfSha256 || null,
        requiresWitness: x.requiresWitness === true,
        requiresCountersignature: x.requiresCountersignature === true,
        notarisationRequired: x.notarisationRequired === true,
        notarisationStatus: x.notarisationStatus || "not_required",
        notaryName: x.notaryName || null,
        notaryLicenseNumber: x.notaryLicenseNumber || null,
        notarisedDate: x.notarisedDate || null,
        clientSigner: x.clientSigner ? { name: x.clientSigner.name, email: x.clientSigner.email, signedAt: x.clientSigner.signedAt, hash: x.clientSigner.hash } : null,
        witnessSigner: x.witnessSigner ? { name: x.witnessSigner.name, email: x.witnessSigner.email, relationship: x.witnessSigner.relationship, signedAt: x.witnessSigner.signedAt, hash: x.witnessSigner.hash } : null,
        countersigner: x.countersigner ? { name: x.countersigner.name, roleTitle: x.countersigner.roleTitle, signedAt: x.countersigner.signedAt, hash: x.countersigner.hash } : null,
        status: x.status,
        createdAt: serializeTimestamp(x.createdAt),
        updatedAt: serializeTimestamp(x.updatedAt)
      };
    })
    .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));

  return { role: isStaff ? String(profileSnap.data()?.role) : "client", instruments };
});

export const downloadSignedInstrumentPdf = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Authentication is required.");
  const d = (request.data && typeof request.data === "object" ? request.data : {}) as Record<string, unknown>;
  const instrumentId = typeof d.instrumentId === "string" ? d.instrumentId.trim() : "";
  if (!/^[A-Za-z0-9]{10,40}$/.test(instrumentId)) throw new HttpsError("invalid-argument", "Invalid instrument ID.");

  const snap = await db.collection("executionInstruments").doc(instrumentId).get();
  if (!snap.exists) throw new HttpsError("not-found", "Instrument not found.");
  const inst = snap.data()!;

  const profileSnap = await db.collection("users").doc(uid).get();
  const isStaff = profileSnap.exists && profileSnap.data()?.active === true && signingReadRoles.includes(String(profileSnap.data()?.role));
  if (!isStaff) {
    const client = requireVerifiedClient(request);
    if (String(inst.clientEmail || "").trim().toLowerCase() !== client.email) {
      throw new HttpsError("permission-denied", "You are not authorised to download this instrument.");
    }
  }

  const { buffer, pdfSha256 } = generateSignedPdfBuffer({
    instrumentReference: String(inst.instrumentReference),
    title: String(inst.title),
    status: String(inst.status),
    bodyText: String(inst.bodyText),
    documentBodyHash: String(inst.documentBodyHash),
    evidenceHash: String(inst.evidenceHash),
    clientSigner: inst.clientSigner || null,
    witnessSigner: inst.witnessSigner || null,
    countersigner: inst.countersigner || null,
    notarisation: {
      required: inst.notarisationRequired === true,
      status: String(inst.notarisationStatus || "not_required"),
      notaryName: inst.notaryName || undefined,
      notaryLicenseNumber: inst.notaryLicenseNumber || undefined,
      notarisedDate: inst.notarisedDate || undefined
    }
  });

  return {
    fileName: `${String(inst.instrumentReference || "ONE-UME-SIGNED").toLowerCase()}.pdf`,
    pdfBase64: buffer.toString("base64"),
    pdfSha256,
    documentBodyHash: String(inst.documentBodyHash),
    evidenceHash: String(inst.evidenceHash)
  };
});

export const verifyDocumentHash = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  await enforceEndpointRateLimit("verifyDocumentHash", request.rawRequest.ip || "unknown");
  const d = (request.data && typeof request.data === "object" ? request.data : {}) as Record<string, unknown>;
  const hash = typeof d.hash === "string" ? d.hash.trim().toLowerCase() : "";
  if (!/^[a-f0-9]{64}$/.test(hash)) {
    throw new HttpsError("invalid-argument", "Enter a valid 64-character SHA-256 hex digest.");
  }

  for (const field of ["pdfSha256", "evidenceHash", "documentBodyHash"] as const) {
    const snap = await db.collection("executionInstruments").where(field, "==", hash).limit(1).get();
    if (!snap.empty) {
      const inst = snap.docs[0].data();
      return {
        verified: true,
        matchedField: field,
        instrumentReference: inst.instrumentReference,
        title: inst.title,
        status: inst.status,
        documentBodyHash: inst.documentBodyHash,
        evidenceHash: inst.evidenceHash,
        pdfSha256: inst.pdfSha256 || null,
        signedAt: inst.clientSigner?.signedAt || null
      };
    }
  }
  return { verified: false };
});

// Phase 20: Complete Client Experience (profiles, multi-business, messages, quotations, outstanding requirements).
const clientDeskStaffRoles = ["super_admin", "desk_manager", "registration_officer", "document_reviewer", "finance_officer"];

export const getClientProfileWorkspace = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const client = requireVerifiedClient(request);
  const [profileSnap, businessSnap] = await Promise.all([
    db.collection("clientProfiles").doc(client.uid).get(),
    db.collection("businessProfiles").where("ownerEmail", "==", client.email).limit(30).get()
  ]);
  const profile = profileSnap.exists
    ? {
        fullName: String(profileSnap.data()?.fullName || ""),
        phone: String(profileSnap.data()?.phone || ""),
        address: String(profileSnap.data()?.address || ""),
        state: String(profileSnap.data()?.state || ""),
        preferredChannel: String(profileSnap.data()?.preferredChannel || "email"),
        updatedAt: serializeTimestamp(profileSnap.data()?.updatedAt)
      }
    : {
        fullName: String(request.auth?.token.name || ""),
        phone: "",
        address: "",
        state: "",
        preferredChannel: "email",
        updatedAt: null
      };
  const businesses = businessSnap.docs
    .filter(d => d.data().active !== false)
    .map(d => ({
      id: d.id,
      ...d.data(),
      createdAt: serializeTimestamp(d.data().createdAt),
      updatedAt: serializeTimestamp(d.data().updatedAt)
    }))
    .sort((a: any, b: any) => Number(b.isDefault === true) - Number(a.isDefault === true) || String(a.businessName || "").localeCompare(String(b.businessName || "")));

  return { email: client.email, profile, businesses };
});

export const saveClientProfile = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const client = requireVerifiedClient(request);
  const input = sanitizeClientProfileInput(request.data);
  const ref = db.collection("clientProfiles").doc(client.uid);
  await db.runTransaction(async tx => {
    tx.set(ref, {
      uid: client.uid,
      email: client.email,
      ...input,
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });
    tx.create(db.collection("auditLogs").doc(), {
      action: "client_profile_updated",
      targetType: "client_profile",
      targetId: client.uid,
      actorUid: client.uid,
      actorRole: "client",
      changes: { preferredChannel: input.preferredChannel, state: input.state },
      createdAt: FieldValue.serverTimestamp()
    });
  });
  return { success: true };
});

export const saveBusinessProfile = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const client = requireVerifiedClient(request);
  const input = sanitizeBusinessProfileInput(request.data);
  const existingSnap = await db.collection("businessProfiles").where("ownerEmail", "==", client.email).limit(30).get();
  const activeDocs = existingSnap.docs.filter(d => d.data().active !== false);
  if (!input.id && activeDocs.length >= 25) {
    throw new HttpsError("resource-exhausted", "Maximum 25 active business profiles per client account.");
  }

  const ref = input.id ? db.collection("businessProfiles").doc(input.id) : db.collection("businessProfiles").doc();
  if (input.id) {
    const snap = await ref.get();
    if (!snap.exists || String(snap.data()?.ownerEmail || "") !== client.email) {
      throw new HttpsError("permission-denied", "You can only update your own business profiles.");
    }
  }
  const { id: _, ...fields } = input;
  const batch = db.batch();
  if (fields.isDefault) {
    for (const d of activeDocs) {
      if (d.id !== ref.id && d.data().isDefault === true) {
        batch.update(d.ref, { isDefault: false, updatedAt: FieldValue.serverTimestamp() });
      }
    }
  }
  batch.set(ref, {
    ...fields,
    ownerUid: client.uid,
    ownerEmail: client.email,
    active: true,
    ...(input.id ? {} : { createdAt: FieldValue.serverTimestamp() }),
    updatedAt: FieldValue.serverTimestamp()
  }, { merge: true });
  batch.set(db.collection("auditLogs").doc(), {
    action: input.id ? "business_profile_updated" : "business_profile_created",
    targetType: "business_profile",
    targetId: ref.id,
    actorUid: client.uid,
    actorRole: "client",
    changes: { businessName: fields.businessName, entityType: fields.entityType, isDefault: fields.isDefault },
    createdAt: FieldValue.serverTimestamp()
  });
  await batch.commit();
  return { success: true, businessId: ref.id };
});

export const deleteBusinessProfile = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const client = requireVerifiedClient(request);
  const businessId = typeof request.data?.businessId === "string" ? request.data.businessId.trim() : "";
  if (!/^[A-Za-z0-9_-]{4,80}$/.test(businessId)) throw new HttpsError("invalid-argument", "Invalid business profile ID.");
  const ref = db.collection("businessProfiles").doc(businessId);
  const snap = await ref.get();
  if (!snap.exists || String(snap.data()?.ownerEmail || "") !== client.email) {
    throw new HttpsError("permission-denied", "Business profile not found for this account.");
  }
  await ref.update({ active: false, isDefault: false, updatedAt: FieldValue.serverTimestamp() });
  return { success: true };
});

export const sendApplicationMessage = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Authentication is required.");
  await enforceEndpointRateLimit("sendApplicationMessage", uid);
  const d = (request.data && typeof request.data === "object" ? request.data : {}) as Record<string, unknown>;
  const applicationId = typeof d.applicationId === "string" ? d.applicationId.trim() : "";
  const body = typeof d.body === "string" ? d.body.trim().slice(0, 2000) : "";
  if (!/^[A-Za-z0-9]{10,40}$/.test(applicationId)) throw new HttpsError("invalid-argument", "Invalid application ID.");
  if (body.length < 2) throw new HttpsError("invalid-argument", "Enter a message before sending.");

  const profileSnap = await db.collection("users").doc(uid).get();
  const isStaff = profileSnap.exists && profileSnap.data()?.active === true && clientDeskStaffRoles.includes(String(profileSnap.data()?.role));

  let appSnap;
  let senderName = "";
  if (isStaff) {
    appSnap = await db.collection("applications").doc(applicationId).get();
    if (!appSnap.exists) throw new HttpsError("not-found", "Application not found.");
    senderName = String(profileSnap.data()?.displayName || profileSnap.data()?.email || "ONE UME Desk");
  } else {
    const client = requireVerifiedClient(request);
    appSnap = await getOwnedApplication(applicationId, client.email);
    senderName = String(appSnap.data()?.answers?.contactName || client.email);
  }
  const app = appSnap.data()!;
  const msgRef = db.collection("applicationMessages").doc();

  await db.runTransaction(async tx => {
    tx.create(msgRef, {
      applicationId,
      applicationReference: String(app.reference || applicationId),
      clientEmail: String(app.answers?.email || "").trim().toLowerCase(),
      senderUid: uid,
      senderType: isStaff ? "staff" : "client",
      senderRole: isStaff ? String(profileSnap.data()?.role) : "client",
      senderName,
      body,
      createdAt: FieldValue.serverTimestamp()
    });
    tx.create(db.collection("applicationEvents").doc(), {
      applicationId,
      reference: String(app.reference || applicationId),
      eventType: "application_message_sent",
      actorType: isStaff ? "staff" : "client",
      actorUid: uid,
      description: `${isStaff ? "Staff" : "Client"} message from ${senderName}: ${body.slice(0, 140)}`,
      publicDescription: `${isStaff ? "ONE UME Desk" : "Client"} sent a message on ${String(app.reference || applicationId)}.`,
      createdAt: FieldValue.serverTimestamp()
    });
  });

  return { success: true, messageId: msgRef.id };
});

export const createQuotation = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, ["super_admin", "desk_manager", "registration_officer", "finance_officer"]);
  const input = sanitizeQuotationInput(request.data);
  const appSnap = await db.collection("applications").doc(input.applicationId).get();
  if (!appSnap.exists) throw new HttpsError("not-found", "Application not found.");
  const app = appSnap.data()!;
  const clientEmail = String(app.answers?.email || "").trim().toLowerCase();
  if (!clientEmail) throw new HttpsError("failed-precondition", "Application has no client email address.");

  const quoteRef = db.collection("quotations").doc();
  const quotationNumber = `UME-QT-${new Date().getFullYear()}-${quoteRef.id.slice(0, 6).toUpperCase()}`;

  await db.runTransaction(async tx => {
    tx.create(quoteRef, {
      quotationNumber,
      applicationId: input.applicationId,
      applicationReference: String(app.reference || input.applicationId),
      serviceTitle: String(app.serviceTitle || "Regulatory service"),
      clientEmail,
      clientName: String(app.answers?.contactName || app.answers?.businessName || "Client"),
      items: input.items,
      breakdown: input.breakdown,
      totalKobo: input.totalKobo,
      currency: "NGN",
      validUntil: input.validUntil,
      scopeNote: input.scopeNote,
      status: "sent",
      clientDecisionNote: null,
      decidedAt: null,
      createdBy: request.auth!.uid,
      createdByRole: role,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
    tx.create(db.collection("applicationEvents").doc(), {
      applicationId: input.applicationId,
      reference: String(app.reference || input.applicationId),
      eventType: "quotation_issued",
      actorType: "staff",
      actorUid: request.auth!.uid,
      description: `Quotation ${quotationNumber} issued for NGN ${(input.totalKobo / 100).toLocaleString("en-NG", { minimumFractionDigits: 2 })}.`,
      publicDescription: `Itemised fee quotation (${quotationNumber}) issued. Review and respond in your client portal.`,
      createdAt: FieldValue.serverTimestamp()
    });
    tx.create(db.collection("auditLogs").doc(), {
      action: "quotation_created",
      targetType: "quotation",
      targetId: quoteRef.id,
      actorUid: request.auth!.uid,
      actorRole: role,
      changes: { quotationNumber, applicationId: input.applicationId, totalKobo: input.totalKobo },
      createdAt: FieldValue.serverTimestamp()
    });
  });

  return { success: true, quotationId: quoteRef.id, quotationNumber };
});

export const respondToQuotation = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const client = requireVerifiedClient(request);
  const d = (request.data && typeof request.data === "object" ? request.data : {}) as Record<string, unknown>;
  const quotationId = typeof d.quotationId === "string" ? d.quotationId.trim() : "";
  const decision = typeof d.decision === "string" ? d.decision.trim() : "";
  const decisionNote = typeof d.decisionNote === "string" ? d.decisionNote.trim().slice(0, 600) : "";
  if (!/^[A-Za-z0-9]{10,40}$/.test(quotationId)) throw new HttpsError("invalid-argument", "Invalid quotation ID.");
  if (!["accepted", "declined"].includes(decision)) throw new HttpsError("invalid-argument", "Choose accept or decline.");

  const ref = db.collection("quotations").doc(quotationId);
  const snap = await ref.get();
  if (!snap.exists || String(snap.data()?.clientEmail || "").trim().toLowerCase() !== client.email) {
    throw new HttpsError("not-found", "Quotation not found for this verified account.");
  }
  const quote = snap.data()!;
  if (quote.status !== "sent") {
    throw new HttpsError("failed-precondition", "This quotation has already been responded to.");
  }

  await db.runTransaction(async tx => {
    tx.update(ref, {
      status: decision,
      clientDecisionNote: decisionNote || null,
      decidedAt: FieldValue.serverTimestamp(),
      decidedByUid: client.uid,
      updatedAt: FieldValue.serverTimestamp()
    });
    tx.create(db.collection("applicationEvents").doc(), {
      applicationId: quote.applicationId,
      reference: quote.applicationReference || quote.applicationId,
      eventType: `quotation_${decision}`,
      actorType: "client",
      actorUid: client.uid,
      description: `Client ${decision} quotation ${quote.quotationNumber}${decisionNote ? `: ${decisionNote}` : "."}`,
      publicDescription: `You ${decision} quotation ${quote.quotationNumber}.`,
      createdAt: FieldValue.serverTimestamp()
    });
    tx.create(db.collection("auditLogs").doc(), {
      action: `quotation_${decision}`,
      targetType: "quotation",
      targetId: quotationId,
      actorUid: client.uid,
      actorRole: "client",
      changes: { quotationNumber: quote.quotationNumber, decision },
      createdAt: FieldValue.serverTimestamp()
    });
  });

  if (decision === "accepted") {
    await evaluateWorkflowRulesForEvent("quotation_accepted", {
      applicationId: String(quote.applicationId || ""),
      reference: String(quote.applicationReference || quote.applicationId || ""),
      serviceId: "*",
      serviceTitle: String(quote.serviceTitle || "Accepted Quotation")
    });
  }

  return { success: true, status: decision };
});

export const listClientExperienceData = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const client = requireVerifiedClient(request);
  const [appsSnap, docsSnap, authSnap, instSnap, quotesSnap, invoicesSnap, msgsSnap, queriesSnap] = await Promise.all([
    db.collection("applications").where("answers.email", "==", client.email).limit(100).get(),
    db.collection("documents").where("clientEmail", "==", client.email).limit(200).get(),
    db.collection("filingAuthorities").where("clientEmail", "==", client.email).limit(100).get(),
    db.collection("executionInstruments").where("clientEmail", "==", client.email).limit(100).get(),
    db.collection("quotations").where("clientEmail", "==", client.email).limit(100).get(),
    db.collection("invoices").where("clientEmail", "==", client.email).limit(100).get(),
    db.collection("applicationMessages").where("clientEmail", "==", client.email).limit(250).get(),
    db.collection("regulatoryQueries").where("clientEmail", "==", client.email).limit(100).get()
  ]);

  const messagesByApp: Record<string, any[]> = {};
  for (const d of msgsSnap.docs) {
    const x = d.data();
    const appId = String(x.applicationId || "");
    messagesByApp[appId] ||= [];
    messagesByApp[appId].push({
      id: d.id,
      senderType: x.senderType,
      senderName: x.senderName,
      body: x.body,
      createdAt: serializeTimestamp(x.createdAt)
    });
  }
  for (const key of Object.keys(messagesByApp)) {
    messagesByApp[key].sort((a, b) => (a.createdAt || "").localeCompare(b.createdAt || ""));
  }

  const quotationsByApp: Record<string, any[]> = {};
  for (const d of quotesSnap.docs) {
    const x = d.data();
    const appId = String(x.applicationId || "");
    quotationsByApp[appId] ||= [];
    quotationsByApp[appId].push({
      id: d.id,
      quotationNumber: x.quotationNumber,
      serviceTitle: x.serviceTitle,
      items: x.items || [],
      totalKobo: x.totalKobo || 0,
      validUntil: x.validUntil || null,
      scopeNote: x.scopeNote || "",
      status: x.status,
      clientDecisionNote: x.clientDecisionNote || null,
      createdAt: serializeTimestamp(x.createdAt),
      decidedAt: serializeTimestamp(x.decidedAt)
    });
  }

  const outstandingByApp: Record<string, any[]> = {};
  let totalOutstandingCount = 0;
  for (const appDoc of appsSnap.docs) {
    const app = appDoc.data();
    const appId = appDoc.id;
    const svcFallback = defaultServiceCatalog.find(s => s.id === app.serviceId);
    const requiredDocuments = Array.isArray(app.requiredDocumentsSnapshot) && app.requiredDocumentsSnapshot.length
      ? app.requiredDocumentsSnapshot
      : (svcFallback?.requiredDocuments || []);
    const uploadedDocuments = docsSnap.docs.filter(d => d.data().applicationId === appId).map(d => d.data() as any);
    const authorities = authSnap.docs.filter(d => d.data().applicationId === appId).map(d => d.data() as any);
    const instruments = instSnap.docs.filter(d => d.data().applicationId === appId).map(d => d.data() as any);
    const quotes = quotationsByApp[appId] || [];
    const invoices = invoicesSnap.docs.filter(d => d.data().applicationId === appId).map(d => d.data() as any);
    const openQueries = queriesSnap.docs
      .filter(d => d.data().applicationId === appId && d.data().status === "open")
      .map(d => d.data() as any);

    const list = computeOutstandingRequirements({
      requiredDocuments,
      uploadedDocuments,
      authorityLevelRequired: Number(app.authorityLevelRequired || svcFallback?.authorityLevelRequired || 1),
      representationRequested: app.representationRequested === true,
      authorities,
      instruments,
      quotations: quotes,
      invoices,
      openQueries
    });
    outstandingByApp[appId] = list;
    totalOutstandingCount += list.length;
  }

  const signedDocuments = instSnap.docs
    .filter(d => Boolean(d.data().clientSigner))
    .map(d => {
      const x = d.data();
      return {
        id: d.id,
        instrumentReference: x.instrumentReference,
        applicationId: x.applicationId,
        applicationReference: x.applicationReference,
        title: x.title,
        status: x.status,
        pdfSha256: x.pdfSha256 || null,
        signedAt: x.clientSigner?.signedAt || null
      };
    });

  return {
    messagesByApp,
    quotationsByApp,
    outstandingByApp,
    signedDocuments,
    summary: {
      totalApplications: appsSnap.size,
      totalOutstandingCount,
      pendingQuotesCount: quotesSnap.docs.filter(d => d.data().status === "sent").length,
      signedDocumentsCount: signedDocuments.length
    }
  };
});

export const listStaffApplicationSupport = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  await requireStaff(request.auth?.uid, staffRoles);
  const applicationId = typeof request.data?.applicationId === "string" ? request.data.applicationId.trim() : "";
  if (!/^[A-Za-z0-9]{10,40}$/.test(applicationId)) throw new HttpsError("invalid-argument", "Invalid application ID.");

  const [msgsSnap, quotesSnap] = await Promise.all([
    db.collection("applicationMessages").where("applicationId", "==", applicationId).limit(100).get(),
    db.collection("quotations").where("applicationId", "==", applicationId).limit(50).get()
  ]);
  const messages = msgsSnap.docs
    .map(d => ({
      id: d.id,
      senderType: d.data().senderType,
      senderName: d.data().senderName,
      body: d.data().body,
      createdAt: serializeTimestamp(d.data().createdAt)
    }))
    .sort((a, b) => (a.createdAt || "").localeCompare(b.createdAt || ""));
  const quotations = quotesSnap.docs
    .map(d => ({
      id: d.id,
      quotationNumber: d.data().quotationNumber,
      totalKobo: d.data().totalKobo,
      status: d.data().status,
      validUntil: d.data().validUntil || null,
      clientDecisionNote: d.data().clientDecisionNote || null,
      createdAt: serializeTimestamp(d.data().createdAt)
    }))
    .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));

  return { messages, quotations };
});

// Phase 21: Complete Administrative Management (Agent Registry, Workflow Rules, Lead Assignment, Operational Reports).
export const listAgentRegistry = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, staffRoles);
  const snap = await db.collection("agentRegistry").orderBy("createdAt", "desc").limit(300).get();
  const today = new Date().toISOString().slice(0, 10);
  const agents = snap.docs.map(d => {
    const x = d.data();
    const exp = String(x.accreditationExpiry || "");
    const expiringSoon = Boolean(exp && /^\d{4}-\d{2}-\d{2}$/.test(exp) && exp >= today && (new Date(`${exp}T00:00:00.000Z`).getTime() - new Date(`${today}T00:00:00.000Z`).getTime()) <= 60 * 86400000);
    return {
      id: d.id,
      ...x,
      expiringSoon,
      createdAt: serializeTimestamp(x.createdAt),
      updatedAt: serializeTimestamp(x.updatedAt)
    };
  });
  return {
    role,
    agents,
    metrics: {
      total: agents.length,
      verified: agents.filter((a: any) => a.active === true && a.verificationStatus === "verified").length,
      pending: agents.filter((a: any) => a.verificationStatus === "pending").length,
      expiringSoon: agents.filter((a: any) => a.expiringSoon).length
    }
  };
});

export const saveAgentRegistryEntry = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, ["super_admin", "desk_manager"]);
  const input = sanitizeAgentRegistryInput(request.data);
  const ref = input.id ? db.collection("agentRegistry").doc(input.id) : db.collection("agentRegistry").doc();
  const { id: _, ...fields } = input;
  await db.runTransaction(async tx => {
    const existing = await tx.get(ref);
    tx.set(ref, {
      ...fields,
      ...(existing.exists ? {} : { createdAt: FieldValue.serverTimestamp(), createdBy: request.auth!.uid }),
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: request.auth!.uid,
      updatedByRole: role
    }, { merge: true });
    tx.create(db.collection("auditLogs").doc(), {
      action: existing.exists ? "agent_registry_updated" : "agent_registry_created",
      targetType: "agent_registry",
      targetId: ref.id,
      actorUid: request.auth!.uid,
      actorRole: role,
      changes: {
        fullName: fields.fullName,
        agentCategory: fields.agentCategory,
        verificationStatus: fields.verificationStatus,
        active: fields.active
      },
      createdAt: FieldValue.serverTimestamp()
    });
  });
  return { success: true, agentId: ref.id };
});

export const listWorkflowRules = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, ["super_admin", "desk_manager", "auditor"]);
  const [rulesSnap, usersSnap] = await Promise.all([
    db.collection("workflowRules").orderBy("createdAt", "desc").limit(100).get(),
    db.collection("users").where("active", "==", true).limit(200).get()
  ]);
  const rules = rulesSnap.docs.map(d => ({
    id: d.id,
    ...d.data(),
    createdAt: serializeTimestamp(d.data().createdAt),
    updatedAt: serializeTimestamp(d.data().updatedAt)
  }));
  const staff = usersSnap.docs.map(d => ({
    uid: d.id,
    name: String(d.data().displayName || d.data().email || d.id),
    department: String(d.data().department || ""),
    role: String(d.data().role || "")
  }));
  return { role, rules, staff };
});

export const saveWorkflowRule = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, ["super_admin", "desk_manager"]);
  const input = sanitizeWorkflowRuleInput(request.data);
  const ref = input.id ? db.collection("workflowRules").doc(input.id) : db.collection("workflowRules").doc();
  const { id: _, ...fields } = input;
  await db.runTransaction(async tx => {
    const existing = await tx.get(ref);
    tx.set(ref, {
      ...fields,
      ...(existing.exists ? {} : { createdAt: FieldValue.serverTimestamp(), createdBy: request.auth!.uid }),
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: request.auth!.uid,
      updatedByRole: role
    }, { merge: true });
    tx.create(db.collection("auditLogs").doc(), {
      action: existing.exists ? "workflow_rule_updated" : "workflow_rule_created",
      targetType: "workflow_rule",
      targetId: ref.id,
      actorUid: request.auth!.uid,
      actorRole: role,
      changes: {
        name: fields.name,
        triggerEvent: fields.triggerEvent,
        serviceId: fields.serviceId,
        active: fields.active
      },
      createdAt: FieldValue.serverTimestamp()
    });
  });
  return { success: true, ruleId: ref.id };
});

export const assignCRMLead = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, ["super_admin", "desk_manager", "registration_officer"]);
  const d = (request.data && typeof request.data === "object" ? request.data : {}) as Record<string, unknown>;
  const leadId = typeof d.leadId === "string" ? d.leadId.trim() : "";
  const assigneeUid = typeof d.assigneeUid === "string" ? d.assigneeUid.trim() : "";
  if (!/^[A-Za-z0-9]{10,40}$/.test(leadId)) throw new HttpsError("invalid-argument", "Invalid lead ID.");

  const leadRef = db.collection("crmLeads").doc(leadId);
  const leadSnap = await leadRef.get();
  if (!leadSnap.exists) throw new HttpsError("not-found", "Lead not found.");

  let assigneeName = "Unassigned";
  if (assigneeUid) {
    const staffSnap = await db.collection("users").doc(assigneeUid).get();
    if (!staffSnap.exists || staffSnap.data()?.active !== true) {
      throw new HttpsError("failed-precondition", "Choose an active staff member.");
    }
    assigneeName = String(staffSnap.data()?.displayName || staffSnap.data()?.email || assigneeUid);
  }

  await db.runTransaction(async tx => {
    tx.update(leadRef, {
      assignedToUid: assigneeUid || null,
      assignedToName: assigneeName,
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: request.auth!.uid
    });
    tx.create(db.collection("auditLogs").doc(), {
      action: "crm_lead_assigned",
      targetType: "crm_lead",
      targetId: leadId,
      actorUid: request.auth!.uid,
      actorRole: role,
      changes: { assignedToUid: assigneeUid || null, assignedToName: assigneeName },
      createdAt: FieldValue.serverTimestamp()
    });
  });
  return { success: true, assignedToName: assigneeName };
});

export const getAdminOperationalReport = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  await requireStaff(request.auth?.uid, ["super_admin", "desk_manager", "auditor"]);
  const [appsSnap, leadsSnap, tasksSnap, agentsSnap] = await Promise.all([
    db.collection("applications").orderBy("createdAt", "desc").limit(500).get(),
    db.collection("crmLeads").orderBy("createdAt", "desc").limit(500).get(),
    db.collection("operationsTasks").orderBy("createdAt", "desc").limit(500).get(),
    db.collection("agentRegistry").limit(300).get()
  ]);

  const apps = appsSnap.docs.map(d => d.data());
  const byService: Record<string, number> = {};
  const byAppStatus: Record<string, number> = {};
  let unassignedApps = 0;
  for (const a of apps) {
    const svc = String(a.serviceTitle || a.serviceId || "Other");
    byService[svc] = (byService[svc] || 0) + 1;
    const st = String(a.status || "submitted");
    byAppStatus[st] = (byAppStatus[st] || 0) + 1;
    if (!a.assignedTo) unassignedApps++;
  }

  const leadAnalytics = computeLeadConversionAnalytics(leadsSnap.docs.map(d => d.data()));
  const today = new Date().toISOString().slice(0, 10);
  const deptReport: Record<string, { total: number; open: number; overdue: number; completed: number }> = {};
  for (const tDoc of tasksSnap.docs) {
    const t = tDoc.data();
    const dept = String(t.department || "Operations");
    deptReport[dept] ||= { total: 0, open: 0, overdue: 0, completed: 0 };
    deptReport[dept].total++;
    if (t.status === "completed") deptReport[dept].completed++;
    else if (t.status !== "cancelled") {
      deptReport[dept].open++;
      if (String(t.dueDate || "") < today) deptReport[dept].overdue++;
    }
  }

  const agents = agentsSnap.docs.map(d => d.data());
  const agentHealth = {
    total: agents.length,
    verified: agents.filter(a => a.active === true && a.verificationStatus === "verified").length,
    pending: agents.filter(a => a.verificationStatus === "pending").length,
    suspendedOrExpired: agents.filter(a => a.verificationStatus === "suspended" || a.verificationStatus === "expired").length
  };

  return {
    generatedAt: new Date().toISOString(),
    applications: { total: apps.length, unassigned: unassignedApps, byService, byStatus: byAppStatus },
    leadAnalytics,
    departments: deptReport,
    agentHealth
  };
});

// Phase 23: Notification delivery monitor, manual retries, test dispatches, quotation-to-invoice & Paystack diagnostics.
export const listNotificationDeliveries = onCall({
  enforceAppCheck: true,
  region: "europe-west1",
  secrets: [sendgridApiKey, metaWhatsAppToken, smsApiKey]
}, async request => {
  const role = await requireStaff(request.auth?.uid, ["super_admin", "desk_manager", "registration_officer", "auditor"]);
  const snap = await db.collection("notificationDeliveries").orderBy("createdAt", "desc").limit(150).get();
  const deliveries = snap.docs.map(d => {
    const x = d.data();
    return {
      id: d.id,
      eventId: x.eventId || null,
      applicationId: x.applicationId || null,
      reference: x.reference || "",
      channel: String(x.channel || ""),
      status: String(x.status || ""),
      providerStatus: x.providerStatus || null,
      error: x.error || null,
      retryCount: Number(x.retryCount || 0),
      createdAt: serializeTimestamp(x.createdAt),
      updatedAt: serializeTimestamp(x.updatedAt)
    };
  });
  const providers = {
    emailConfigured: Boolean(sendgridApiKey.value() && sendgridFromEmail.value()),
    whatsappConfigured: Boolean(metaWhatsAppToken.value() && metaPhoneNumberId.value()),
    smsConfigured: Boolean(smsApiKey.value()),
    smsProvider: smsProvider.value()
  };
  const summary = {
    total: deliveries.length,
    sent: deliveries.filter(d => d.status === "sent").length,
    failed: deliveries.filter(d => d.status === "failed").length,
    exhausted: deliveries.filter(d => d.status === "exhausted").length
  };
  return { role, deliveries, providers, summary };
});

export const retryNotificationDelivery = onCall({
  enforceAppCheck: true,
  region: "europe-west1",
  secrets: [sendgridApiKey, metaWhatsAppToken, smsApiKey]
}, async request => {
  const role = await requireStaff(request.auth?.uid, ["super_admin", "desk_manager"]);
  const deliveryId = typeof request.data?.deliveryId === "string" ? request.data.deliveryId.trim() : "";
  if (!/^[A-Za-z0-9]{10,40}$/.test(deliveryId)) throw new HttpsError("invalid-argument", "Invalid delivery ID.");

  const ref = db.collection("notificationDeliveries").doc(deliveryId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Notification delivery log not found.");
  const row = snap.data()!;
  if (!row.applicationId || !row.eventId) {
    throw new HttpsError("failed-precondition", "Delivery record lacks application/event linkage for retry.");
  }

  const [appSnap, eventSnap] = await Promise.all([
    db.collection("applications").doc(String(row.applicationId)).get(),
    db.collection("applicationEvents").doc(String(row.eventId)).get()
  ]);
  if (!appSnap.exists || !eventSnap.exists) throw new HttpsError("not-found", "Source application or event not found.");
  const email = String(appSnap.data()?.answers?.email || "").trim().toLowerCase();
  const prefSnap = await db.collection("notificationPreferences").where("email", "==", email).limit(1).get();
  const prefs = prefSnap.empty ? null : prefSnap.docs[0].data();
  const message = String(eventSnap.data()?.publicDescription || "Update on your ONE UME application.").slice(0, 500);

  const res = await attemptSingleChannelSend({
    channel: row.channel,
    email,
    phone: String(prefs?.phone || ""),
    reference: String(row.reference || appSnap.data()?.reference || ""),
    message
  });
  const nextRetry = Number(row.retryCount || 0) + 1;
  await ref.update({
    status: res.ok ? "sent" : "failed",
    retryCount: nextRetry,
    providerStatus: res.providerStatus || null,
    error: res.error || null,
    updatedAt: FieldValue.serverTimestamp(),
    retriedBy: request.auth!.uid
  });
  await db.collection("auditLogs").add({
    action: "notification_delivery_retried",
    targetType: "notification_delivery",
    targetId: deliveryId,
    actorUid: request.auth!.uid,
    actorRole: role,
    changes: { channel: row.channel, ok: res.ok, providerStatus: res.providerStatus || null },
    createdAt: FieldValue.serverTimestamp()
  });
  return { success: res.ok, status: res.ok ? "sent" : "failed", providerStatus: res.providerStatus || null, error: res.error || null };
});

export const sendTestNotification = onCall({
  enforceAppCheck: true,
  region: "europe-west1",
  secrets: [sendgridApiKey, metaWhatsAppToken, smsApiKey]
}, async request => {
  const role = await requireStaff(request.auth?.uid, ["super_admin", "desk_manager"]);
  const d = (request.data && typeof request.data === "object" ? request.data : {}) as Record<string, unknown>;
  const channel = typeof d.channel === "string" ? d.channel.trim() as "email" | "whatsapp" | "sms" : "email";
  const destination = typeof d.destination === "string" ? d.destination.trim() : "";
  const message = typeof d.message === "string" && d.message.trim()
    ? d.message.trim().slice(0, 300)
    : "Staging integration verification message from ONE UNIVERSAL MARKETS.";
  if (!["email", "whatsapp", "sms"].includes(channel)) throw new HttpsError("invalid-argument", "Choose email, whatsapp or sms.");
  if (channel === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(destination)) {
    throw new HttpsError("invalid-argument", "Enter a valid destination email address.");
  }
  if ((channel === "whatsapp" || channel === "sms") && !/^\+[1-9]\d{7,14}$/.test(destination.replace(/[\s()-]/g, ""))) {
    throw new HttpsError("invalid-argument", "Enter a valid international phone number (+234...).");
  }

  const res = await attemptSingleChannelSend({
    channel,
    email: channel === "email" ? destination.toLowerCase() : undefined,
    phone: channel !== "email" ? destination.replace(/[\s()-]/g, "") : undefined,
    reference: "UME-STAGING-TEST",
    message
  });

  await db.collection("notificationDeliveries").add({
    channel,
    reference: "UME-STAGING-TEST",
    destinationHash: createHash("sha256").update(destination.toLowerCase()).digest("hex").slice(0, 24),
    status: res.ok ? "sent" : "failed",
    providerStatus: res.providerStatus || null,
    error: res.error || null,
    retryCount: 0,
    maxRetries: 0,
    isTest: true,
    createdAt: FieldValue.serverTimestamp()
  });
  await db.collection("auditLogs").add({
    action: "test_notification_dispatched",
    targetType: "notification_test",
    targetId: channel,
    actorUid: request.auth!.uid,
    actorRole: role,
    changes: { channel, ok: res.ok, providerStatus: res.providerStatus || null },
    createdAt: FieldValue.serverTimestamp()
  });
  return { success: res.ok, providerStatus: res.providerStatus || null, error: res.error || null };
});

export const convertQuotationToInvoice = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, ["super_admin", "desk_manager", "finance_officer"]);
  const quotationId = typeof request.data?.quotationId === "string" ? request.data.quotationId.trim() : "";
  if (!/^[A-Za-z0-9]{10,40}$/.test(quotationId)) throw new HttpsError("invalid-argument", "Invalid quotation ID.");

  const quoteRef = db.collection("quotations").doc(quotationId);
  const quoteSnap = await quoteRef.get();
  if (!quoteSnap.exists) throw new HttpsError("not-found", "Quotation not found.");
  const quote = quoteSnap.data()!;
  if (quote.status !== "accepted") {
    throw new HttpsError("failed-precondition", "Only client-accepted quotations can be converted into an invoice.");
  }

  const invoiceRef = db.collection("invoices").doc();
  const invoiceNumber = `UME-INV-${new Date().getFullYear()}-${invoiceRef.id.slice(0, 8).toUpperCase()}`;
  const totalKobo = Number(quote.totalKobo || 0);

  await db.runTransaction(async tx => {
    tx.create(invoiceRef, {
      invoiceNumber,
      quotationId,
      quotationNumber: quote.quotationNumber,
      applicationId: quote.applicationId,
      applicationReference: quote.applicationReference,
      serviceTitle: quote.serviceTitle,
      clientEmail: quote.clientEmail,
      clientName: quote.clientName,
      businessName: "",
      items: quote.items || [],
      breakdown: quote.breakdown || {},
      amountKobo: totalKobo,
      amountPaidKobo: 0,
      balanceKobo: totalKobo,
      currency: "NGN",
      status: "issued",
      dueDate: null,
      createdAt: FieldValue.serverTimestamp(),
      createdBy: request.auth!.uid,
      createdByRole: role,
      updatedAt: FieldValue.serverTimestamp()
    });
    tx.update(quoteRef, {
      status: "converted",
      invoiceId: invoiceRef.id,
      invoiceNumber,
      updatedAt: FieldValue.serverTimestamp()
    });
    tx.create(db.collection("applicationEvents").doc(), {
      applicationId: quote.applicationId,
      reference: quote.applicationReference || quote.applicationId,
      eventType: "invoice_issued",
      actorType: "staff",
      actorUid: request.auth!.uid,
      description: `Accepted quotation ${quote.quotationNumber} converted to invoice ${invoiceNumber}.`,
      publicDescription: `Invoice ${invoiceNumber} has been issued from your accepted quotation. Sign in to review and pay.`,
      createdAt: FieldValue.serverTimestamp()
    });
    tx.create(db.collection("auditLogs").doc(), {
      action: "quotation_converted_to_invoice",
      targetType: "invoice",
      targetId: invoiceRef.id,
      actorUid: request.auth!.uid,
      actorRole: role,
      changes: { quotationId, quotationNumber: quote.quotationNumber, invoiceNumber, totalKobo },
      createdAt: FieldValue.serverTimestamp()
    });
  });

  return { success: true, invoiceId: invoiceRef.id, invoiceNumber };
});

export const checkPaystackConnectivity = onCall({
  enforceAppCheck: true,
  region: "europe-west1",
  secrets: [paystackSecret]
}, async request => {
  await requireStaff(request.auth?.uid, ["super_admin", "desk_manager", "finance_officer", "auditor"]);
  const key = paystackSecret.value() || "";
  const callback = paystackCallbackUrl.value() || "";
  if (!key) {
    return { configured: false, mode: "unconfigured", reachable: false, callbackConfigured: Boolean(callback), message: "PAYSTACK_SECRET_KEY is not set in Firebase Secret Manager." };
  }
  const mode = key.startsWith("sk_live_") ? "live" : key.startsWith("sk_test_") ? "test" : "configured";
  try {
    const response = await fetch("https://api.paystack.co/bank?perPage=1", { headers: paystackHeaders() });
    return {
      configured: true,
      mode,
      reachable: response.ok,
      callbackConfigured: Boolean(callback),
      message: response.ok ? `Paystack ${mode} API reachable (HTTP ${response.status}).` : `Paystack responded with HTTP ${response.status}.`
    };
  } catch (err) {
    return { configured: true, mode, reachable: false, callbackConfigured: Boolean(callback), message: String(err).slice(0, 200) };
  }
});

// Phase 24: Security, NDPA Data Privacy, Retention, Audit Integrity & Production QA.
export const exportClientPersonalData = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const client = requireVerifiedClient(request);
  const [profileSnap, bizSnap, prefSnap, appsSnap, docsSnap, consentsSnap, invoicesSnap, instrumentsSnap] = await Promise.all([
    db.collection("clientProfiles").doc(client.uid).get(),
    db.collection("businessProfiles").where("ownerEmail", "==", client.email).limit(50).get(),
    db.collection("notificationPreferences").doc(client.uid).get(),
    db.collection("applications").where("answers.email", "==", client.email).limit(100).get(),
    db.collection("documents").where("clientEmail", "==", client.email).limit(200).get(),
    db.collection("applicationConsents").where("ownerEmail", "==", client.email).limit(100).get(),
    db.collection("invoices").where("clientEmail", "==", client.email).limit(100).get(),
    db.collection("executionInstruments").where("clientEmail", "==", client.email).limit(100).get()
  ]);

  await db.collection("auditLogs").add({
    action: "ndpa_personal_data_exported",
    targetType: "client_account",
    targetId: client.uid,
    actorUid: client.uid,
    actorRole: "client",
    changes: { applicationCount: appsSnap.size, businessProfileCount: bizSnap.size },
    createdAt: FieldValue.serverTimestamp()
  });

  return {
    exportedAt: new Date().toISOString(),
    dataController: "ONE UNIVERSAL MARKETS (Independent Business Registration & Regulation Desk)",
    ndpaNotice: "Export provided pursuant to Nigerian Data Protection Act (NDPA) data-portability rights. Statutory financial and regulatory evidence records remain subject to applicable retention laws.",
    account: { uid: client.uid, email: client.email },
    clientProfile: profileSnap.exists ? profileSnap.data() : null,
    notificationPreferences: prefSnap.exists ? prefSnap.data() : null,
    businessProfiles: bizSnap.docs.map(d => ({ id: d.id, ...d.data() })),
    applications: appsSnap.docs.map(d => {
      const x = d.data();
      return {
        id: d.id,
        reference: x.reference,
        serviceId: x.serviceId,
        serviceTitle: x.serviceTitle,
        status: x.status,
        answers: x.answers,
        createdAt: serializeTimestamp(x.createdAt)
      };
    }),
    documents: docsSnap.docs.map(d => ({
      id: d.id,
      applicationId: d.data().applicationId,
      fileName: d.data().fileName,
      category: d.data().category,
      status: d.data().status,
      createdAt: serializeTimestamp(d.data().createdAt)
    })),
    consents: consentsSnap.docs.map(d => ({
      id: d.id,
      purpose: d.data().purpose,
      signerName: d.data().signerName,
      signedAt: serializeTimestamp(d.data().signedAt)
    })),
    invoices: invoicesSnap.docs.map(d => ({
      id: d.id,
      invoiceNumber: d.data().invoiceNumber,
      amountKobo: d.data().amountKobo,
      amountPaidKobo: d.data().amountPaidKobo,
      balanceKobo: d.data().balanceKobo,
      status: d.data().status
    })),
    signedInstruments: instrumentsSnap.docs.map(d => ({
      id: d.id,
      instrumentReference: d.data().instrumentReference,
      title: d.data().title,
      status: d.data().status,
      evidenceHash: d.data().evidenceHash
    })),
    retentionSchedule: ndpaRetentionSchedule
  };
});

export const submitPrivacyRequest = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const client = requireVerifiedClient(request);
  await enforceEndpointRateLimit("submitPrivacyRequest", client.uid);
  const input = sanitizePrivacyRequestInput(request.data);

  const [appsSnap, invoicesSnap, filingsSnap, instSnap] = await Promise.all([
    db.collection("applications").where("answers.email", "==", client.email).limit(100).get(),
    db.collection("invoices").where("clientEmail", "==", client.email).limit(100).get(),
    db.collection("regulatoryFilings").where("clientEmail", "==", client.email).limit(100).get(),
    db.collection("executionInstruments").where("clientEmail", "==", client.email).limit(100).get()
  ]);

  const eligibility = assessDeletionEligibility({
    activeApplicationCount: appsSnap.docs.filter(d => !["completed", "rejected"].includes(String(d.data().status))).length,
    unpaidInvoiceCount: invoicesSnap.docs.filter(d => Number(d.data().balanceKobo || 0) > 0 && d.data().status !== "void").length,
    paidInvoiceCount: invoicesSnap.docs.filter(d => Number(d.data().amountPaidKobo || 0) > 0).length,
    activeFilingCount: filingsSnap.docs.length,
    executedInstrumentCount: instSnap.docs.filter(d => d.data().status === "executed").length
  });

  const ref = db.collection("privacyRequests").doc();
  const requestReference = `UME-NDPA-${new Date().getFullYear()}-${ref.id.slice(0, 6).toUpperCase()}`;

  await db.runTransaction(async tx => {
    tx.create(ref, {
      requestReference,
      clientUid: client.uid,
      clientEmail: client.email,
      requestType: input.requestType,
      reason: input.reason,
      status: "submitted",
      eligibilitySnapshot: eligibility,
      resolutionNote: "",
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
    tx.create(db.collection("auditLogs").doc(), {
      action: "ndpa_privacy_request_submitted",
      targetType: "privacy_request",
      targetId: ref.id,
      actorUid: client.uid,
      actorRole: "client",
      changes: { requestReference, requestType: input.requestType },
      createdAt: FieldValue.serverTimestamp()
    });
  });

  return { success: true, requestId: ref.id, requestReference, eligibility };
});

export const listClientPrivacyRequests = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const client = requireVerifiedClient(request);
  const snap = await db.collection("privacyRequests").where("clientEmail", "==", client.email).limit(50).get();
  const requests = snap.docs
    .map(d => ({
      id: d.id,
      ...d.data(),
      createdAt: serializeTimestamp(d.data().createdAt),
      updatedAt: serializeTimestamp(d.data().updatedAt)
    }))
    .sort((a: any, b: any) => (b.createdAt || "").localeCompare(a.createdAt || ""));
  return { requests, retentionSchedule: ndpaRetentionSchedule };
});

export const listSecurityPrivacyQA = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, ["super_admin", "auditor"]);
  const [privacySnap, rateSnap, auditSnap, drillsSnap] = await Promise.all([
    db.collection("privacyRequests").orderBy("createdAt", "desc").limit(100).get(),
    db.collection("endpointRateLimits").orderBy("updatedAt", "desc").limit(100).get(),
    db.collection("auditLogs").orderBy("createdAt", "desc").limit(200).get(),
    db.collection("securityQaChecks").orderBy("createdAt", "desc").limit(30).get()
  ]);

  const auditEntries = auditSnap.docs.map(d => {
    const x = d.data();
    return {
      id: d.id,
      action: String(x.action || ""),
      actorUid: String(x.actorUid || ""),
      targetType: String(x.targetType || ""),
      targetId: String(x.targetId || ""),
      actorRole: String(x.actorRole || ""),
      createdAt: serializeTimestamp(x.createdAt)
    };
  });

  const auditIntegrityDigest = computeAuditIntegrityDigest(auditEntries);

  return {
    role,
    privacyRequests: privacySnap.docs.map(d => ({
      id: d.id,
      ...d.data(),
      createdAt: serializeTimestamp(d.data().createdAt),
      updatedAt: serializeTimestamp(d.data().updatedAt)
    })),
    rateLimits: rateSnap.docs.map(d => ({
      id: d.id,
      endpoint: d.data().endpoint,
      count: d.data().count,
      updatedAt: serializeTimestamp(d.data().updatedAt)
    })),
    auditSummary: {
      sampledCount: auditEntries.length,
      integrityDigest: auditIntegrityDigest,
      latestEntries: auditEntries.slice(0, 15)
    },
    qaChecks: drillsSnap.docs.map(d => ({
      id: d.id,
      ...d.data(),
      createdAt: serializeTimestamp(d.data().createdAt)
    })),
    ratePolicies: Object.values(endpointRatePolicies),
    retentionSchedule: ndpaRetentionSchedule
  };
});

export const processPrivacyRequest = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, ["super_admin"]);
  const d = (request.data && typeof request.data === "object" ? request.data : {}) as Record<string, unknown>;
  const requestId = typeof d.requestId === "string" ? d.requestId.trim() : "";
  const status = typeof d.status === "string" ? d.status.trim() as typeof privacyRequestStatuses[number] : "in_review";
  const resolutionNote = typeof d.resolutionNote === "string" ? d.resolutionNote.trim().slice(0, 1000) : "";
  const executeProfileAnonymisation = d.executeProfileAnonymisation === true;

  if (!/^[A-Za-z0-9]{10,40}$/.test(requestId) || !privacyRequestStatuses.includes(status)) {
    throw new HttpsError("invalid-argument", "Invalid privacy request ID or status.");
  }

  const ref = db.collection("privacyRequests").doc(requestId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Privacy request not found.");
  const reqData = snap.data()!;

  if (executeProfileAnonymisation) {
    if (reqData.eligibilitySnapshot?.canAnonymiseProfile !== true) {
      throw new HttpsError("failed-precondition", "Cannot anonymise client profile while active applications or unpaid invoices exist.");
    }
    const clientUid = String(reqData.clientUid || "");
    const clientEmail = String(reqData.clientEmail || "");
    const batch = db.batch();
    if (clientUid) {
      batch.set(db.collection("clientProfiles").doc(clientUid), {
        fullName: "[ANONYMISED UNDER NDPA]",
        phone: "",
        address: "",
        state: "",
        anonymisedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      }, { merge: true });
      batch.set(db.collection("notificationPreferences").doc(clientUid), {
        emailEnabled: false,
        whatsappEnabled: false,
        smsEnabled: false,
        phone: null,
        updatedAt: FieldValue.serverTimestamp()
      }, { merge: true });
    }
    if (clientEmail) {
      const bizSnap = await db.collection("businessProfiles").where("ownerEmail", "==", clientEmail).limit(30).get();
      for (const b of bizSnap.docs) {
        batch.update(b.ref, { active: false, isDefault: false, updatedAt: FieldValue.serverTimestamp() });
      }
    }
    await batch.commit();
  }

  await db.runTransaction(async tx => {
    tx.update(ref, {
      status,
      resolutionNote,
      processedBy: request.auth!.uid,
      updatedAt: FieldValue.serverTimestamp()
    });
    tx.create(db.collection("auditLogs").doc(), {
      action: "ndpa_privacy_request_processed",
      targetType: "privacy_request",
      targetId: requestId,
      actorUid: request.auth!.uid,
      actorRole: role,
      changes: { status, executeProfileAnonymisation, resolutionNote },
      createdAt: FieldValue.serverTimestamp()
    });
  });

  return { success: true, status };
});

export const recordSecurityQaDrill = onCall({ enforceAppCheck: true, region: "europe-west1" }, async request => {
  const role = await requireStaff(request.auth?.uid, ["super_admin"]);
  const d = (request.data && typeof request.data === "object" ? request.data : {}) as Record<string, unknown>;
  const checkType = typeof d.checkType === "string" ? d.checkType.trim().slice(0, 60) : "";
  const environment = typeof d.environment === "string" ? d.environment.trim().slice(0, 40) : "staging";
  const outcome = d.outcome === "passed" || d.outcome === "issues_found" ? d.outcome : "passed";
  const notes = typeof d.notes === "string" ? d.notes.trim().slice(0, 1500) : "";
  if (!checkType || notes.length < 5) {
    throw new HttpsError("invalid-argument", "Select QA check type and record drill evidence notes.");
  }

  const ref = db.collection("securityQaChecks").doc();
  await db.runTransaction(async tx => {
    tx.create(ref, {
      checkType,
      environment,
      outcome,
      notes,
      recordedBy: request.auth!.uid,
      recordedByRole: role,
      createdAt: FieldValue.serverTimestamp()
    });
    tx.create(db.collection("auditLogs").doc(), {
      action: "security_qa_drill_recorded",
      targetType: "security_qa_check",
      targetId: ref.id,
      actorUid: request.auth!.uid,
      actorRole: role,
      changes: { checkType, environment, outcome },
      createdAt: FieldValue.serverTimestamp()
    });
  });
  return { success: true, checkId: ref.id };
});

export const getLaunchReadinessChecklist = onCall(
  {
    region: "europe-west1",
    enforceAppCheck: true,
    secrets: [cloudinaryApiSecret, paystackSecret, sendgridApiKey, metaWhatsAppToken, smsApiKey]
  },
  async (request) => {
    const role = await requireStaff(request.auth?.uid, ["super_admin", "auditor"]);
    const [staffSnap, catalogSnap, agentsSnap, qaSnap, acceptancesSnap, secretsSnap] = await Promise.all([
      db.collection("staffProfiles").get(),
      db.collection("serviceCatalog").get(),
      db.collection("agentRegistry").get(),
      db.collection("securityQaChecks").orderBy("createdAt", "desc").limit(50).get(),
      db.collection("launchAcceptances").orderBy("createdAt", "desc").limit(10).get(),
      db.collection("systemSecrets").get()
    ]);

    const storedSecrets: Record<string, Record<string, string>> = {};
    for (const doc of secretsSnap.docs) {
      storedSecrets[doc.id] = (doc.data() || {}) as Record<string, string>;
    }

    let activeStaffCount = 0;
    let superAdminCount = 0;
    for (const doc of staffSnap.docs) {
      const data = doc.data() || {};
      if (data.active !== false) activeStaffCount += 1;
      if (data.role === "super_admin" && data.active !== false) superAdminCount += 1;
    }

    let persistedCatalogCount = 0;
    let verifiedCatalogCount = 0;
    for (const doc of catalogSnap.docs) {
      persistedCatalogCount += 1;
      const data = doc.data() || {};
      if (data.verificationStatus === "verified") verifiedCatalogCount += 1;
    }

    let verifiedAgentCount = 0;
    for (const doc of agentsSnap.docs) {
      const data = doc.data() || {};
      if (data.status === "verified" || data.active === true) verifiedAgentCount += 1;
    }

    const passedDrillTypes = new Set<string>();
    for (const doc of qaSnap.docs) {
      const data = doc.data() || {};
      if (data.outcome === "passed" && typeof data.checkType === "string") {
        passedDrillTypes.add(data.checkType);
      }
    }

    const readiness = evaluateLaunchReadiness({
      activeStaffCount,
      superAdminCount,
      persistedCatalogCount,
      verifiedCatalogCount,
      verifiedAgentCount,
      cloudinaryConfigured: Boolean(
        (cloudinaryCloudName.value() && cloudinaryApiKey.value() && cloudinaryApiSecret.value()) ||
          (storedSecrets.cloudinary?.cloudName && storedSecrets.cloudinary?.apiKey && storedSecrets.cloudinary?.apiSecret)
      ),
      paystackConfigured: Boolean(
        (paystackSecret.value() && paystackCallbackUrl.value()) ||
          (storedSecrets.paystack?.secretKey && storedSecrets.paystack?.callbackUrl)
      ),
      emailConfigured: Boolean(
        (sendgridApiKey.value() && sendgridFromEmail.value()) ||
          (storedSecrets.sendgrid?.apiKey && storedSecrets.sendgrid?.fromEmail)
      ),
      whatsappConfigured: Boolean(
        (metaWhatsAppToken.value() && metaPhoneNumberId.value()) ||
          (storedSecrets.whatsapp?.token && storedSecrets.whatsapp?.phoneNumberId)
      ),
      smsConfigured: Boolean(smsApiKey.value() || storedSecrets.sms?.apiKey),
      passedDrillTypes: Array.from(passedDrillTypes)
    });

    return {
      role,
      readiness,
      recentAcceptances: acceptancesSnap.docs.map((doc) => ({
        id: doc.id,
        ...doc.data()
      }))
    };
  }
);

export const recordLaunchAcceptance = onCall(
  {
    region: "europe-west1",
    enforceAppCheck: true
  },
  async (request) => {
    const role = await requireStaff(request.auth?.uid, ["super_admin"]);
    const input = sanitizeLaunchAcceptanceInput(request.data || {});
    if (!input.signoffOwner) {
      throw new HttpsError("invalid-argument", "Sign-off owner is required.");
    }
    const ref = db.collection("launchAcceptances").doc();
    await db.runTransaction(async (tx) => {
      tx.set(ref, {
        ...input,
        recordedByUid: request.auth!.uid,
        recordedByRole: role,
        createdAt: FieldValue.serverTimestamp()
      });
      tx.set(db.collection("auditLogs").doc(), {
        action: "launch_acceptance_recorded",
        entityType: "launchAcceptance",
        entityId: ref.id,
        actorUid: request.auth!.uid,
        actorRole: role,
        changes: {
          targetEnvironment: input.targetEnvironment,
          signoffOwner: input.signoffOwner,
          releaseVersion: input.releaseVersion
        },
        createdAt: FieldValue.serverTimestamp()
      });
    });
    return { success: true, acceptanceId: ref.id };
  }
);

function maskSecret(val: unknown): string {
  const s = typeof val === "string" ? val.trim() : "";
  if (!s) return "";
  if (s.length <= 4) return "****";
  return `****${s.slice(-4)}`;
}

export const getProviderSecretsStatus = onCall(
  {
    region: "europe-west1",
    enforceAppCheck: true,
    secrets: [cloudinaryApiSecret, paystackSecret, sendgridApiKey, metaWhatsAppToken, smsApiKey]
  },
  async (request) => {
    await requireStaff(request.auth?.uid, ["super_admin"]);
    const snap = await db.collection("systemSecrets").get();
    const stored: Record<string, Record<string, unknown>> = {};
    for (const doc of snap.docs) {
      stored[doc.id] = doc.data() || {};
    }

    return {
      cloudinary: {
        configured: Boolean(
          (cloudinaryCloudName.value() && cloudinaryApiKey.value() && cloudinaryApiSecret.value()) ||
            (stored.cloudinary?.cloudName && stored.cloudinary?.apiKey && stored.cloudinary?.apiSecret)
        ),
        cloudName: String(stored.cloudinary?.cloudName || cloudinaryCloudName.value() || ""),
        apiKeyMask: maskSecret(stored.cloudinary?.apiKey || cloudinaryApiKey.value()),
        apiSecretMask: maskSecret(stored.cloudinary?.apiSecret || cloudinaryApiSecret.value())
      },
      imagekit: {
        configured: Boolean(stored.imagekit?.publicKey && stored.imagekit?.privateKey && stored.imagekit?.urlEndpoint),
        publicKeyMask: maskSecret(stored.imagekit?.publicKey),
        urlEndpoint: String(stored.imagekit?.urlEndpoint || "")
      },
      paystack: {
        configured: Boolean(
          (paystackSecret.value() && paystackCallbackUrl.value()) ||
            (stored.paystack?.secretKey && stored.paystack?.callbackUrl)
        ),
        secretKeyMask: maskSecret(stored.paystack?.secretKey || paystackSecret.value()),
        callbackUrl: String(stored.paystack?.callbackUrl || paystackCallbackUrl.value() || "")
      },
      sendgrid: {
        configured: Boolean(
          (sendgridApiKey.value() && sendgridFromEmail.value()) ||
            (stored.sendgrid?.apiKey && stored.sendgrid?.fromEmail)
        ),
        apiKeyMask: maskSecret(stored.sendgrid?.apiKey || sendgridApiKey.value()),
        fromEmail: String(stored.sendgrid?.fromEmail || sendgridFromEmail.value() || "")
      },
      whatsapp: {
        configured: Boolean(
          (metaWhatsAppToken.value() && metaPhoneNumberId.value()) ||
            (stored.whatsapp?.token && stored.whatsapp?.phoneNumberId)
        ),
        tokenMask: maskSecret(stored.whatsapp?.token || metaWhatsAppToken.value()),
        phoneNumberId: String(stored.whatsapp?.phoneNumberId || metaPhoneNumberId.value() || "")
      },
      sms: {
        configured: Boolean(smsApiKey.value() || stored.sms?.apiKey),
        provider: String(stored.sms?.provider || "termii"),
        apiKeyMask: maskSecret(stored.sms?.apiKey || smsApiKey.value()),
        senderId: String(stored.sms?.senderId || "")
      }
    };
  }
);

export const saveProviderSecrets = onCall(
  {
    region: "europe-west1",
    enforceAppCheck: true
  },
  async (request) => {
    const role = await requireStaff(request.auth?.uid, ["super_admin"]);
    const d = (request.data && typeof request.data === "object" ? request.data : {}) as Record<string, unknown>;
    const provider = typeof d.provider === "string" ? d.provider.trim() : "";
    const allowedProviders = ["cloudinary", "imagekit", "paystack", "sendgrid", "whatsapp", "sms", "bankTransfer"];
    if (!allowedProviders.includes(provider)) {
      throw new HttpsError("invalid-argument", "Unsupported provider.");
    }
    const rawFields = (d.fields && typeof d.fields === "object" ? d.fields : {}) as Record<string, unknown>;
    const cleanFields: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawFields)) {
      if (typeof v === "string" && v.trim().length > 0) {
        cleanFields[k] = v.trim().slice(0, 500);
      }
    }
    if (Object.keys(cleanFields).length === 0) {
      throw new HttpsError("invalid-argument", "Provide at least one non-empty credential field.");
    }

    const ref = db.collection("systemSecrets").doc(provider);
    await db.runTransaction(async (tx) => {
      tx.set(
        ref,
        {
          ...cleanFields,
          updatedByUid: request.auth!.uid,
          updatedAt: FieldValue.serverTimestamp()
        },
        { merge: true }
      );
      tx.set(db.collection("auditLogs").doc(), {
        action: "provider_secrets_updated",
        entityType: "systemSecret",
        entityId: provider,
        actorUid: request.auth!.uid,
        actorRole: role,
        changes: { provider, updatedKeys: Object.keys(cleanFields) },
        createdAt: FieldValue.serverTimestamp()
      });
    });

    return { success: true, provider };
  }
);

export const submitManualTransferProof = onCall(
  {
    region: "europe-west1",
    enforceAppCheck: true
  },
  async (request) => {
    if (!request.auth?.uid) {
      throw new HttpsError("unauthenticated", "Sign in to submit transfer proof.");
    }
    const d = (request.data && typeof request.data === "object" ? request.data : {}) as Record<string, unknown>;
    const invoiceId = typeof d.invoiceId === "string" ? d.invoiceId.trim() : "";
    const senderName = typeof d.senderName === "string" ? d.senderName.trim().slice(0, 120) : "";
    const transferReference = typeof d.transferReference === "string" ? d.transferReference.trim().slice(0, 120) : "";
    const notes = typeof d.notes === "string" ? d.notes.trim().slice(0, 500) : "";

    if (!invoiceId || !senderName || !transferReference) {
      throw new HttpsError("invalid-argument", "Invoice ID, sender name, and transfer reference are required.");
    }

    const invoiceRef = db.collection("invoices").doc(invoiceId);
    const invoiceSnap = await invoiceRef.get();
    if (!invoiceSnap.exists) {
      throw new HttpsError("not-found", "Invoice not found.");
    }
    const invoice = invoiceSnap.data() || {};
    if (invoice.clientUid && invoice.clientUid !== request.auth.uid) {
      throw new HttpsError("permission-denied", "You can only submit transfer proof for your own invoice.");
    }

    await db.runTransaction(async (tx) => {
      tx.set(
        invoiceRef,
        {
          status: "pending_verification",
          paymentMethod: "manual_transfer",
          manualTransferProof: {
            senderName,
            transferReference,
            notes,
            submittedByUid: request.auth!.uid,
            submittedAt: FieldValue.serverTimestamp()
          },
          updatedAt: FieldValue.serverTimestamp()
        },
        { merge: true }
      );
      tx.set(db.collection("auditLogs").doc(), {
        action: "manual_transfer_proof_submitted",
        entityType: "invoice",
        entityId: invoiceId,
        actorUid: request.auth!.uid,
        actorRole: "client",
        changes: { senderName, transferReference },
        createdAt: FieldValue.serverTimestamp()
      });
    });

    return { success: true, status: "pending_verification" };
  }
);

export const verifyManualTransfer = onCall(
  {
    region: "europe-west1",
    enforceAppCheck: true
  },
  async (request) => {
    const role = await requireStaff(request.auth?.uid, ["super_admin", "finance_officer", "ops_manager"]);
    const d = (request.data && typeof request.data === "object" ? request.data : {}) as Record<string, unknown>;
    const invoiceId = typeof d.invoiceId === "string" ? d.invoiceId.trim() : "";
    const approved = d.approved !== false;
    const verificationNote = typeof d.verificationNote === "string" ? d.verificationNote.trim().slice(0, 500) : "";

    if (!invoiceId) {
      throw new HttpsError("invalid-argument", "Invoice ID is required.");
    }

    const invoiceRef = db.collection("invoices").doc(invoiceId);
    const invoiceSnap = await invoiceRef.get();
    if (!invoiceSnap.exists) {
      throw new HttpsError("not-found", "Invoice not found.");
    }

    const newStatus = approved ? "paid" : "unpaid";
    await db.runTransaction(async (tx) => {
      tx.set(
        invoiceRef,
        {
          status: newStatus,
          verifiedByUid: request.auth!.uid,
          verifiedAt: FieldValue.serverTimestamp(),
          verificationNote,
          updatedAt: FieldValue.serverTimestamp()
        },
        { merge: true }
      );
      tx.set(db.collection("auditLogs").doc(), {
        action: approved ? "manual_transfer_verified" : "manual_transfer_rejected",
        entityType: "invoice",
        entityId: invoiceId,
        actorUid: request.auth!.uid,
        actorRole: role,
        changes: { status: newStatus, verificationNote },
        createdAt: FieldValue.serverTimestamp()
      });
    });

    return { success: true, status: newStatus };
  }
);

export const publishClientCertificate = onCall(
  {
    region: "europe-west1",
    enforceAppCheck: true
  },
  async (request) => {
    const role = await requireStaff(request.auth?.uid, [
      "super_admin",
      "ops_manager",
      "ops_officer",
      "ip_officer",
      "regulatory_officer"
    ]);
    const d = (request.data && typeof request.data === "object" ? request.data : {}) as Record<string, unknown>;
    const applicationId = typeof d.applicationId === "string" ? d.applicationId.trim() : "";
    const clientUid = typeof d.clientUid === "string" ? d.clientUid.trim() : "";
    const documentTitle = typeof d.documentTitle === "string" ? d.documentTitle.trim().slice(0, 160) : "";
    const documentUrl = typeof d.documentUrl === "string" ? d.documentUrl.trim().slice(0, 500) : "";
    const documentType =
      d.documentType === "certificate" || d.documentType === "filing_receipt"
        ? d.documentType
        : "registration_document";
    const notes = typeof d.notes === "string" ? d.notes.trim().slice(0, 500) : "";

    if (!clientUid || !documentTitle || !documentUrl) {
      throw new HttpsError("invalid-argument", "Client UID, document title, and document URL are required.");
    }

    const docRef = db.collection("clientDocuments").doc();
    const notifRef = db.collection("clientNotifications").doc();
    await db.runTransaction(async (tx) => {
      tx.set(docRef, {
        applicationId,
        clientUid,
        documentTitle,
        documentUrl,
        documentType,
        notes,
        uploadedByUid: request.auth!.uid,
        uploadedByRole: role,
        createdAt: FieldValue.serverTimestamp()
      });
      tx.set(notifRef, {
        clientUid,
        applicationId,
        title: "Registration Document Uploaded",
        message: `${documentTitle} has been uploaded to your Client Portal.`,
        channel: "in_app_push",
        read: false,
        createdAt: FieldValue.serverTimestamp()
      });
      tx.set(db.collection("auditLogs").doc(), {
        action: "client_certificate_published",
        entityType: "clientDocument",
        entityId: docRef.id,
        actorUid: request.auth!.uid,
        actorRole: role,
        changes: { clientUid, applicationId, documentTitle, documentType },
        createdAt: FieldValue.serverTimestamp()
      });
    });

    return { success: true, documentId: docRef.id, notificationId: notifRef.id };
  }
);
