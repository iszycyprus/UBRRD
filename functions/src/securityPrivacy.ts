import { createHash } from "node:crypto";
import { HttpsError } from "firebase-functions/v2/https";

export type RateLimitPolicy = {
  endpoint: string;
  maxRequests: number;
  windowMs: number;
  scope: "ip" | "uid";
};

export const endpointRatePolicies: Record<string, RateLimitPolicy> = {
  submitApplication: { endpoint: "submitApplication", maxRequests: 5, windowMs: 3600000, scope: "ip" },
  trackApplication: { endpoint: "trackApplication", maxRequests: 20, windowMs: 900000, scope: "ip" },
  verifyDocumentHash: { endpoint: "verifyDocumentHash", maxRequests: 30, windowMs: 900000, scope: "ip" },
  requestIpSearch: { endpoint: "requestIpSearch", maxRequests: 15, windowMs: 3600000, scope: "uid" },
  sendApplicationMessage: { endpoint: "sendApplicationMessage", maxRequests: 40, windowMs: 3600000, scope: "uid" },
  signExecutionInstrument: { endpoint: "signExecutionInstrument", maxRequests: 15, windowMs: 3600000, scope: "uid" },
  initializeInvoicePayment: { endpoint: "initializeInvoicePayment", maxRequests: 20, windowMs: 3600000, scope: "uid" },
  submitPrivacyRequest: { endpoint: "submitPrivacyRequest", maxRequests: 5, windowMs: 86400000, scope: "uid" }
};

export function buildRateLimitKey(endpoint: string, identifier: string): string {
  const safeEndpoint = endpoint.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 40);
  const digest = createHash("sha256").update(identifier || "unknown").digest("hex").slice(0, 32);
  return `${safeEndpoint}_${digest}`;
}

export function evaluateRateLimitWindow(params: {
  previousWindowStart?: number | null;
  previousCount?: number | null;
  nowMs: number;
  windowMs: number;
  maxRequests: number;
}): { allowed: boolean; nextWindowStart: number; nextCount: number; remaining: number } {
  const prevStart = typeof params.previousWindowStart === "number" ? params.previousWindowStart : params.nowMs;
  const expired = params.nowMs - prevStart >= params.windowMs;
  const currentCount = expired ? 0 : Math.max(0, Number(params.previousCount || 0));
  if (currentCount >= params.maxRequests) {
    return {
      allowed: false,
      nextWindowStart: prevStart,
      nextCount: currentCount,
      remaining: 0
    };
  }
  const nextCount = currentCount + 1;
  return {
    allowed: true,
    nextWindowStart: expired ? params.nowMs : prevStart,
    nextCount,
    remaining: Math.max(0, params.maxRequests - nextCount)
  };
}

export const privacyRequestTypes = [
  "data_export",
  "rectification",
  "erasure_anonymisation",
  "consent_withdrawal",
  "processing_restriction"
] as const;
export type PrivacyRequestType = (typeof privacyRequestTypes)[number];

export const privacyRequestStatuses = [
  "submitted",
  "in_review",
  "fulfilled",
  "partially_retained_by_law",
  "rejected"
] as const;
export type PrivacyRequestStatus = (typeof privacyRequestStatuses)[number];

export type RetentionPolicyRecord = {
  recordGroup: string;
  collection: string;
  retentionDays: number;
  legalBasis: string;
  erasureStrategy: "delete" | "anonymise_after_retention" | "immutable_statutory";
};

export const ndpaRetentionSchedule: RetentionPolicyRecord[] = [
  {
    recordGroup: "Client Personal & Business Profiles",
    collection: "clientProfiles / businessProfiles",
    retentionDays: 1095,
    legalBasis: "Contractual service delivery & NDPA consent",
    erasureStrategy: "delete"
  },
  {
    recordGroup: "Applications, Filings & Regulatory Instruments",
    collection: "applications / regulatoryFilings / executionInstruments",
    retentionDays: 2190,
    legalBasis: "Statutory limitation & regulatory evidence (6 years)",
    erasureStrategy: "anonymise_after_retention"
  },
  {
    recordGroup: "Invoices, Payments & Tax Records",
    collection: "invoices / payments / expenses / refundRequests",
    retentionDays: 2190,
    legalBasis: "Nigerian tax & financial recordkeeping laws (6 years)",
    erasureStrategy: "immutable_statutory"
  },
  {
    recordGroup: "Security & Audit Logs",
    collection: "auditLogs / signingEvidence",
    retentionDays: 2555,
    legalBasis: "Security accountability & non-repudiation (7 years)",
    erasureStrategy: "immutable_statutory"
  },
  {
    recordGroup: "Endpoint Rate-Limit Windows",
    collection: "endpointRateLimits / submissionLimits",
    retentionDays: 7,
    legalBasis: "Abuse prevention & legitimate security interest",
    erasureStrategy: "delete"
  }
];

export function sanitizePrivacyRequestInput(raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new HttpsError("invalid-argument", "Privacy request payload must be an object.");
  }
  const d = raw as Record<string, unknown>;
  const requestType = typeof d.requestType === "string" ? d.requestType.trim() as PrivacyRequestType : "data_export";
  const reason = typeof d.reason === "string" ? d.reason.trim().slice(0, 1500) : "";
  if (!privacyRequestTypes.includes(requestType)) {
    throw new HttpsError("invalid-argument", "Choose a valid NDPA data-subject request type.");
  }
  if (requestType !== "data_export" && reason.length < 5) {
    throw new HttpsError("invalid-argument", "Provide brief details or scope for your privacy request.");
  }
  return { requestType, reason };
}

export function assessDeletionEligibility(params: {
  activeApplicationCount: number;
  unpaidInvoiceCount: number;
  paidInvoiceCount: number;
  activeFilingCount: number;
  executedInstrumentCount: number;
}): {
  canHardDeleteAll: boolean;
  canAnonymiseProfile: boolean;
  retainedReasons: string[];
} {
  const retainedReasons: string[] = [];
  if (params.activeApplicationCount > 0) {
    retainedReasons.push(`${params.activeApplicationCount} active/open application(s) still in progress.`);
  }
  if (params.unpaidInvoiceCount > 0) {
    retainedReasons.push(`${params.unpaidInvoiceCount} invoice(s) with outstanding balance.`);
  }
  if (params.paidInvoiceCount > 0) {
    retainedReasons.push(`${params.paidInvoiceCount} paid financial record(s) subject to 6-year statutory tax retention.`);
  }
  if (params.activeFilingCount > 0) {
    retainedReasons.push(`${params.activeFilingCount} regulatory filing record(s) subject to regulatory audit retention.`);
  }
  if (params.executedInstrumentCount > 0) {
    retainedReasons.push(`${params.executedInstrumentCount} executed legal instrument(s) retained for evidentiary integrity.`);
  }

  return {
    canHardDeleteAll: retainedReasons.length === 0,
    canAnonymiseProfile: params.activeApplicationCount === 0 && params.unpaidInvoiceCount === 0,
    retainedReasons
  };
}

export function computeAuditIntegrityDigest(entries: Array<{ id: string; action: string; actorUid: string; targetType: string; targetId: string }>): string {
  const canonical = entries.map(e => `${e.id}|${e.action}|${e.actorUid}|${e.targetType}|${e.targetId}`).join("\n");
  return createHash("sha256").update(canonical).digest("hex");
}
