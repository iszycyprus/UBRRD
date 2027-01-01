import { HttpsError } from "firebase-functions/v2/https";

export const requiredQaDrillTypes = [
  "firestore_restore_drill",
  "app_check_enforcement_check",
  "role_security_matrix_test",
  "ndpa_privacy_review",
  "legal_esignature_review",
  "monitoring_alert_test"
] as const;

export type ReadinessCheckItem = {
  key: string;
  label: string;
  category: "infrastructure" | "integrations" | "governance" | "qa_signoff";
  passed: boolean;
  detail: string;
};

export function evaluateLaunchReadiness(params: {
  activeStaffCount: number;
  superAdminCount: number;
  persistedCatalogCount: number;
  verifiedCatalogCount: number;
  verifiedAgentCount: number;
  cloudinaryConfigured: boolean;
  paystackConfigured: boolean;
  emailConfigured: boolean;
  whatsappConfigured: boolean;
  smsConfigured: boolean;
  passedDrillTypes: string[];
}): {
  checks: ReadinessCheckItem[];
  passedCount: number;
  totalCount: number;
  readyForProductionSignoff: boolean;
} {
  const passedSet = new Set(params.passedDrillTypes);
  const checks: ReadinessCheckItem[] = [
    {
      key: "staff_provisioned",
      label: "Active staff & super_admin accounts provisioned",
      category: "infrastructure",
      passed: params.activeStaffCount >= 1 && params.superAdminCount >= 1,
      detail: `${params.activeStaffCount} active staff (${params.superAdminCount} super_admin)`
    },
    {
      key: "service_catalog_seeded",
      label: "Service catalogue persisted & regulator guidance verified",
      category: "governance",
      passed: params.persistedCatalogCount >= 1 && params.verifiedCatalogCount >= 1,
      detail: `${params.persistedCatalogCount} persisted, ${params.verifiedCatalogCount} verified against official sources`
    },
    {
      key: "agent_registry_ready",
      label: "Eligible external agents verified in registry",
      category: "governance",
      passed: params.verifiedAgentCount >= 1,
      detail: `${params.verifiedAgentCount} verified active agent(s)`
    },
    {
      key: "cloudinary_configured",
      label: "Cloudinary private document storage secrets set",
      category: "integrations",
      passed: params.cloudinaryConfigured,
      detail: params.cloudinaryConfigured ? "Configured" : "Missing CLOUDINARY_* configuration"
    },
    {
      key: "paystack_configured",
      label: "Paystack payment secret & callback configured",
      category: "integrations",
      passed: params.paystackConfigured,
      detail: params.paystackConfigured ? "Configured" : "Missing PAYSTACK_SECRET_KEY / callback"
    },
    {
      key: "notifications_configured",
      label: "Notification delivery provider(s) configured (SendGrid / WhatsApp / SMS)",
      category: "integrations",
      passed: params.emailConfigured || params.whatsappConfigured || params.smsConfigured,
      detail: `Email: ${params.emailConfigured ? "yes" : "no"} · WhatsApp: ${params.whatsappConfigured ? "yes" : "no"} · SMS: ${params.smsConfigured ? "yes" : "no"}`
    },
    ...requiredQaDrillTypes.map(drill => ({
      key: drill,
      label: `QA Sign-Off: ${drill.replaceAll("_", " ")}`,
      category: "qa_signoff" as const,
      passed: passedSet.has(drill),
      detail: passedSet.has(drill) ? "Passed drill recorded" : "Pending execution in /security-qa"
    }))
  ];

  const passedCount = checks.filter(c => c.passed).length;
  const totalCount = checks.length;
  return {
    checks,
    passedCount,
    totalCount,
    readyForProductionSignoff: passedCount === totalCount
  };
}

export function sanitizeLaunchAcceptanceInput(raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new HttpsError("invalid-argument", "Acceptance payload must be an object.");
  }
  const d = raw as Record<string, unknown>;
  const targetEnvironment = d.targetEnvironment === "production" ? "production" : "staging";
  const signoffOwner = typeof d.signoffOwner === "string" ? d.signoffOwner.trim().slice(0, 140) : "";
  const releaseVersion = typeof d.releaseVersion === "string" ? d.releaseVersion.trim().slice(0, 60) : "phase-25";
  const domainUrl = typeof d.domainUrl === "string" ? d.domainUrl.trim().slice(0, 240) : "";
  const notes = typeof d.notes === "string" ? d.notes.trim().slice(0, 1500) : "";
  if (signoffOwner.length < 3 || notes.length < 5) {
    throw new HttpsError("invalid-argument", "Provide sign-off owner name and acceptance notes.");
  }
  if (domainUrl && !/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(domainUrl)) {
    throw new HttpsError("invalid-argument", "Domain URL must be a valid http(s) URL.");
  }
  return { targetEnvironment, signoffOwner, releaseVersion, domainUrl, notes };
}
