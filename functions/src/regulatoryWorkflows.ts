import { HttpsError } from "firebase-functions/v2/https";

export type WorkflowStepTemplate = {
  key: string;
  label: string;
  requiredForSubmit: boolean;
  helpText: string;
};

export type RegulatoryWorkflowTemplate = {
  workflowCode: string;
  serviceId: string;
  regulator: string;
  defaultFilingType: string;
  officialPortalUrl: string;
  authorityLevelRequired: 1 | 2 | 3;
  independentNotice: string;
  steps: WorkflowStepTemplate[];
};

export type FilingChecklistItem = WorkflowStepTemplate & {
  completed: boolean;
  completedAt: string | null;
  completedBy: string | null;
  note: string;
};

const standardDisclaimer =
  "ONE UNIVERSAL MARKETS is an independent private service provider, not affiliated with or acting as the statutory regulator. Final approval remains solely with the authority.";

export const regulatoryWorkflowTemplates: RegulatoryWorkflowTemplate[] = [
  {
    workflowCode: "WF-CAC-REG",
    serviceId: "cac",
    regulator: "Corporate Affairs Commission",
    defaultFilingType: "Entity Registration (BN / LTD / IT / LLP)",
    officialPortalUrl: "https://pre.cac.gov.ng/",
    authorityLevelRequired: 2,
    independentNotice: standardDisclaimer,
    steps: [
      { key: "cac_name_check", label: "Public name search & availability reservation", requiredForSubmit: true, helpText: "Verify proposed names against restricted/existing CAC entities." },
      { key: "cac_kyc_docs", label: "Directors / proprietors / trustees ID & signature verification", requiredForSubmit: true, helpText: "Confirm valid government IDs and clean signature specimens." },
      { key: "cac_objects_share", label: "Confirm object clauses, share capital / trustee constitution", requiredForSubmit: true, helpText: "Ensure CAMA-compliant objects and ownership split." },
      { key: "cac_fee_check", label: "Verify current CAC statutory & stamp duty schedule", requiredForSubmit: true, helpText: "Confirm official portal charges before payment." }
    ]
  },
  {
    workflowCode: "WF-CAC-POST",
    serviceId: "cac-post",
    regulator: "Corporate Affairs Commission",
    defaultFilingType: "Post-Incorporation / Annual Returns",
    officialPortalUrl: "https://post.cac.gov.ng/",
    authorityLevelRequired: 2,
    independentNotice: standardDisclaimer,
    steps: [
      { key: "cacp_status_check", label: "Confirm entity active status & annual returns standing", requiredForSubmit: true, helpText: "Check CAC public status and arrears before filing changes." },
      { key: "cacp_resolution", label: "Verify signed board / member / proprietor resolution", requiredForSubmit: true, helpText: "Ensure statutory resolution meets CAMA requirements." },
      { key: "cacp_officer_ids", label: "Validate incoming/affected officer IDs & particulars", requiredForSubmit: false, helpText: "Required where directors, trustees or proprietors change." }
    ]
  },
  {
    workflowCode: "WF-SMEDAN",
    serviceId: "smedan",
    regulator: "Small and Medium Enterprises Development Agency of Nigeria",
    defaultFilingType: "SMEDAN MSME Registration",
    officialPortalUrl: "https://smedan.gov.ng/",
    authorityLevelRequired: 1,
    independentNotice: standardDisclaimer,
    steps: [
      { key: "smedan_profile", label: "Verify enterprise classification, headcount & sector", requiredForSubmit: true, helpText: "Confirm micro, small or medium enterprise criteria." },
      { key: "smedan_owner_id", label: "Confirm promoter ID and business address details", requiredForSubmit: true, helpText: "Verify owner NIN/ID and operating state." }
    ]
  },
  {
    workflowCode: "WF-NAFDAC",
    serviceId: "nafdac",
    regulator: "National Agency for Food and Drug Administration and Control",
    defaultFilingType: "Product Registration / Listing",
    officialPortalUrl: "https://nafdac.gov.ng/",
    authorityLevelRequired: 3,
    independentNotice: standardDisclaimer,
    steps: [
      { key: "nafdac_pathway", label: "Confirm product risk class & local vs. imported pathway", requiredForSubmit: true, helpText: "Verify whether NAPAMS, Micro-Scale or full dossier applies." },
      { key: "nafdac_artwork", label: "Review product label artwork & Certificate of Analysis", requiredForSubmit: true, helpText: "Check mandatory NAFDAC labelling declarations." },
      { key: "nafdac_poa", label: "Verify notarised foreign Power of Attorney / Free Sale Certificate (if imported)", requiredForSubmit: false, helpText: "Mandatory for imported regulated products." },
      { key: "nafdac_facility", label: "Confirm manufacturing/warehouse readiness for GMP inspection", requiredForSubmit: true, helpText: "Verify facility readiness before dossier submission." }
    ]
  },
  {
    workflowCode: "WF-SCUML",
    serviceId: "scuml",
    regulator: "Special Control Unit Against Money Laundering (EFCC)",
    defaultFilingType: "DNFBP Compliance Registration",
    officialPortalUrl: "https://scuml.efcc.gov.ng/",
    authorityLevelRequired: 2,
    independentNotice: standardDisclaimer,
    steps: [
      { key: "scuml_dnfbp", label: "Confirm DNFBP applicability under Money Laundering Act", requiredForSubmit: true, helpText: "Verify business activity falls within regulated DNFBP scope." },
      { key: "scuml_cac_tin", label: "Validate CAC pack, TIN & beneficial ownership details", requiredForSubmit: true, helpText: "Ensure CAC status report and TIN match corporate bank records." },
      { key: "scuml_cco", label: "Verify designated Compliance Officer & AML policy readiness", requiredForSubmit: true, helpText: "Confirm appointed compliance officer particulars." }
    ]
  },
  {
    workflowCode: "WF-SON",
    serviceId: "son",
    regulator: "Standards Organisation of Nigeria",
    defaultFilingType: "SONCAP / MANCAP Conformity Assessment",
    officialPortalUrl: "https://son.gov.ng/",
    authorityLevelRequired: 2,
    independentNotice: standardDisclaimer,
    steps: [
      { key: "son_route", label: "Confirm SONCAP (import) vs. MANCAP (local manufacturing) pathway", requiredForSubmit: true, helpText: "Identify whether PC1/PC2/PC3/SC or MANCAP applies." },
      { key: "son_hs_specs", label: "Verify HS code, product specs & accredited lab test reports", requiredForSubmit: true, helpText: "Check conformity against applicable NIS/ISO standard." },
      { key: "son_form_m", label: "Check Proforma Invoice / Form M (for SONCAP shipments)", requiredForSubmit: false, helpText: "Required for import conformity certificates." }
    ]
  },
  {
    workflowCode: "WF-NEPC",
    serviceId: "nepc",
    regulator: "Nigerian Export Promotion Council",
    defaultFilingType: "NEPC Exporter Registration",
    officialPortalUrl: "https://nepc.gov.ng/",
    authorityLevelRequired: 2,
    independentNotice: standardDisclaimer,
    steps: [
      { key: "nepc_entity", label: "Confirm eligible corporate entity (LLC / Cooperative / NGO)", requiredForSubmit: true, helpText: "Business Names must check current NEPC eligibility rules." },
      { key: "nepc_docs", label: "Verify CAC Certificate, Status Report & e-registration details", requiredForSubmit: true, helpText: "Ensure corporate records match NEPC portal inputs." }
    ]
  },
  {
    workflowCode: "WF-FIRS",
    serviceId: "firs",
    regulator: "Federal Inland Revenue Service / relevant tax authority",
    defaultFilingType: "TIN / Tax Office Registration",
    officialPortalUrl: "https://www.firs.gov.ng/",
    authorityLevelRequired: 2,
    independentNotice: standardDisclaimer,
    steps: [
      { key: "firs_authority", label: "Confirm Federal (FIRS/NRS) vs. State IRS jurisdiction", requiredForSubmit: true, helpText: "Companies vs. sole proprietors/partnerships." },
      { key: "firs_ids", label: "Validate CAC / NIN / BVN and registered business address", requiredForSubmit: true, helpText: "Check existing JTB/FIRS TIN before new registration." }
    ]
  },
  {
    workflowCode: "WF-ITF",
    serviceId: "itf",
    regulator: "Industrial Training Fund",
    defaultFilingType: "ITF Employer Registration / Compliance",
    officialPortalUrl: "https://www.itf.gov.ng/",
    authorityLevelRequired: 2,
    independentNotice: standardDisclaimer,
    steps: [
      { key: "itf_threshold", label: "Confirm statutory employee/turnover applicability under ITF Act", requiredForSubmit: true, helpText: "Check current ITF employer thresholds." },
      { key: "itf_payroll", label: "Verify CAC pack, TIN & staff payroll schedule", requiredForSubmit: true, helpText: "Confirm staff count and contribution records." }
    ]
  },
  {
    workflowCode: "WF-NSITF",
    serviceId: "nsitf",
    regulator: "Nigeria Social Insurance Trust Fund",
    defaultFilingType: "Employees' Compensation Scheme (ECS) Registration",
    officialPortalUrl: "https://nsitf.gov.ng/",
    authorityLevelRequired: 2,
    independentNotice: standardDisclaimer,
    steps: [
      { key: "nsitf_cac", label: "Verify CAC registration & corporate tax details", requiredForSubmit: true, helpText: "Confirm employer legal particulars." },
      { key: "nsitf_payroll", label: "Validate employee roll & gross payroll assessment schedule", requiredForSubmit: true, helpText: "Confirm statutory ECS assessment basis." }
    ]
  },
  {
    workflowCode: "WF-PENCOM",
    serviceId: "pencom",
    regulator: "National Pension Commission",
    defaultFilingType: "Employer Pension Code / Clearance Support",
    officialPortalUrl: "https://www.pencom.gov.ng/",
    authorityLevelRequired: 2,
    independentNotice: standardDisclaimer,
    steps: [
      { key: "pencom_rsa", label: "Verify employee RSA PINs & licensed PFA schedule", requiredForSubmit: true, helpText: "Confirm active employee Retirement Savings Accounts." },
      { key: "pencom_remittance", label: "Validate remittance receipts & group life insurance (if PCC)", requiredForSubmit: true, helpText: "Check compliance certificate evidence where applicable." }
    ]
  },
  {
    workflowCode: "WF-COPYRIGHT",
    serviceId: "copyright",
    regulator: "Nigerian Copyright Commission",
    defaultFilingType: "Copyright Notification / Recordal",
    officialPortalUrl: "https://www.copyright.gov.ng/",
    authorityLevelRequired: 2,
    independentNotice: standardDisclaimer,
    steps: [
      { key: "copy_authorship", label: "Verify author / creator details & ownership chain", requiredForSubmit: true, helpText: "Confirm assignment if applicant is not the original author." },
      { key: "copy_deposit", label: "Check work deposit copies & publication details", requiredForSubmit: true, helpText: "Ensure clean copies match NCC category format." }
    ]
  },
  {
    workflowCode: "WF-NIPC",
    serviceId: "nipc",
    regulator: "Nigerian Investment Promotion Commission",
    defaultFilingType: "NIPC Business Registration / Incentive Support",
    officialPortalUrl: "https://nipc.gov.ng/",
    authorityLevelRequired: 2,
    independentNotice: standardDisclaimer,
    steps: [
      { key: "nipc_equity", label: "Confirm foreign equity participation & CAC share structure", requiredForSubmit: true, helpText: "Verify foreign shareholder particulars and capitalisation." },
      { key: "nipc_sector", label: "Validate pioneer-status / sector eligibility (if incentive request)", requiredForSubmit: false, helpText: "Check current NIPC Pioneer Status list." }
    ]
  }
];

export function getWorkflowTemplateForService(
  serviceId: string,
  regulatorHint = ""
): RegulatoryWorkflowTemplate {
  const normalizedId = (serviceId || "").trim().toLowerCase();
  const byId = regulatoryWorkflowTemplates.find(t => t.serviceId === normalizedId);
  if (byId) return byId;

  const reg = (regulatorHint || "").trim().toLowerCase();
  const byReg = regulatoryWorkflowTemplates.find(
    t =>
      reg &&
      (t.regulator.toLowerCase().includes(reg) || reg.includes(t.serviceId))
  );
  if (byReg) return byReg;

  return {
    workflowCode: "WF-GENERAL",
    serviceId: normalizedId || "other",
    regulator: regulatorHint || "Relevant Regulatory Authority",
    defaultFilingType: "General Regulatory Filing",
    officialPortalUrl: "https://www.nipc.gov.ng/",
    authorityLevelRequired: 1,
    independentNotice: standardDisclaimer,
    steps: [
      { key: "gen_scope", label: "Confirm applicable regulator & official filing pathway", requiredForSubmit: true, helpText: "Identify authority and statutory prerequisites." },
      { key: "gen_docs", label: "Verify supporting documents & client instruction", requiredForSubmit: true, helpText: "Confirm all intake documents are approved." }
    ]
  };
}

export function buildInitialChecklist(template: RegulatoryWorkflowTemplate): FilingChecklistItem[] {
  return template.steps.map(step => ({
    ...step,
    completed: false,
    completedAt: null,
    completedBy: null,
    note: ""
  }));
}

export function assertFilingReadyForSubmission(params: {
  checklistItems: FilingChecklistItem[];
  officialSourceVerified: boolean;
  authorityLevelRequired: number;
  hasVerifiedAuthority: boolean;
}) {
  const incompleteRequired = (params.checklistItems || []).filter(
    item => item.requiredForSubmit && item.completed !== true
  );
  if (incompleteRequired.length > 0) {
    throw new HttpsError(
      "failed-precondition",
      `Complete required workflow checklist step(s) before marking as submitted: ${incompleteRequired.map(x => x.label).join("; ")}`
    );
  }
  if (!params.officialSourceVerified) {
    throw new HttpsError(
      "failed-precondition",
      "Verify and record the current official authority source URL before marking a filing as submitted."
    );
  }
  if (params.authorityLevelRequired >= 2 && !params.hasVerifiedAuthority) {
    throw new HttpsError(
      "failed-precondition",
      `This service requires a verified Level ${params.authorityLevelRequired} filing authority before submission.`
    );
  }
}
