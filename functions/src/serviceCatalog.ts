import { HttpsError } from "firebase-functions/v2/https";

export type FieldType =
  | "text"
  | "email"
  | "tel"
  | "number"
  | "date"
  | "select"
  | "textarea"
  | "checkbox";

export type FieldCondition = {
  field: string;
  value?: string;
  oneOf?: string[];
};

export type Field = {
  name: string;
  label: string;
  type?: FieldType;
  required?: boolean;
  options?: string[];
  hint?: string;
  section?: string;
  maxLength?: number;
  showWhen?: FieldCondition;
};

export type OfficialSource = {
  label: string;
  url: string;
};

export type DocumentCategory =
  | "supporting_document"
  | "identity_document"
  | "business_document"
  | "regulatory_certificate"
  | "authority_instrument"
  | "other";

export type RequiredDocumentSpec = {
  code: string;
  label: string;
  category: DocumentCategory;
  required: boolean;
  notes?: string;
};

export type FeeStructure = {
  currency: "NGN";
  governmentFeeNote: string;
  professionalFeeNote: string;
  thirdPartyFeeNote?: string;
  estimatedProfessionalFeeRange?: string;
  billingModel: "quoted_after_assessment" | "fixed_professional_plus_statutory" | "custom_quote";
};

export type VerificationStatus = "verified" | "needs_verification" | "draft";

export type ServiceDefinition = {
  id: string;
  acronym: string;
  title: string;
  category: string;
  summary: string;
  details: string;
  authority: string;
  officialUrl: string;
  officialSources: OfficialSource[];
  lastVerified: string;
  verificationStatus: VerificationStatus;
  active: boolean;
  sortOrder: number;
  eligibility: string;
  feesNote: string;
  feeStructure: FeeStructure;
  authorityLevelRequired: 1 | 2 | 3;
  agentRequirements: string;
  workflowStages: string[];
  requirements: string[];
  requiredDocuments: RequiredDocumentSpec[];
  fields: Field[];
  disclaimer?: string;
  catalogVersion?: string;
};

const nigerianStates = [
  "Abia","Adamawa","Akwa Ibom","Anambra","Bauchi","Bayelsa","Benue","Borno",
  "Cross River","Delta","Ebonyi","Edo","Ekiti","Enugu","FCT","Gombe","Imo",
  "Jigawa","Kaduna","Kano","Katsina","Kebbi","Kogi","Kwara","Lagos",
  "Nasarawa","Niger","Ogun","Ondo","Osun","Oyo","Plateau","Rivers",
  "Sokoto","Taraba","Yobe","Zamfara"
];

export const commonFields: Field[] = [
  {
    name: "applicantType",
    label: "Applicant type",
    type: "select",
    required: true,
    section: "Applicant & Contact",
    options: [
      "Individual / Sole proprietor",
      "Registered business name",
      "Limited liability company",
      "Incorporated trustees",
      "Other"
    ]
  },
  { name: "businessName", label: "Business / organisation name", type: "text", required: true, section: "Applicant & Contact" },
  { name: "contactName", label: "Contact person's full name", type: "text", required: true, section: "Applicant & Contact" },
  { name: "email", label: "Email address", type: "email", required: true, section: "Applicant & Contact" },
  { name: "phone", label: "Phone number", type: "tel", required: true, section: "Applicant & Contact", hint: "Include country code where outside Nigeria, e.g. +234..." },
  { name: "state", label: "State of operation", type: "select", required: true, section: "Business Profile", options: nigerianStates },
  { name: "businessActivity", label: "Describe your business activity", type: "textarea", required: true, section: "Business Profile" }
];

const defaultWorkflow = [
  "Intake & eligibility assessment",
  "Document & authority verification",
  "Fee quotation & invoice settlement",
  "Application preparation & submission",
  "Regulator review / query resolution",
  "Certificate or outcome delivery"
];

export const defaultServiceCatalog: ServiceDefinition[] = [
  {
    id: "cac",
    acronym: "CAC",
    title: "Corporate Affairs Commission",
    category: "Business formation",
    summary: "Register a new business name, limited company, LLP or incorporated trustees in Nigeria.",
    details: "Choose the entity type or statutory filing you need. Our desk checks name availability, shareholding/trustee structure and current CAC portal requirements before preparing your submission.",
    authority: "Corporate Affairs Commission",
    officialUrl: "https://www.cac.gov.ng/",
    officialSources: [
      { label: "CAC Official Website", url: "https://www.cac.gov.ng/" },
      { label: "CAC Company Registration Portal", url: "https://pre.cac.gov.ng/" }
    ],
    lastVerified: "",
    verificationStatus: "needs_verification",
    active: true,
    sortOrder: 1,
    eligibility: "Nigerian or eligible foreign individuals, corporate bodies, partners or trustees meeting Companies and Allied Matters Act (CAMA) criteria.",
    feesNote: "Statutory CAC fees (including name reservation, registration and stamp duty where applicable) are separate from ONE UME professional fees and will be itemised after assessment.",
    feeStructure: {
      currency: "NGN",
      governmentFeeNote: "Official CAC registration, name reservation and FIRS stamp-duty charges apply according to entity type and share capital.",
      professionalFeeNote: "ONE UME preparation and coordination fee is quoted separately after reviewing the entity structure.",
      billingModel: "quoted_after_assessment"
    },
    authorityLevelRequired: 2,
    agentRequirements: "Regulated CAC submissions by a representative require an accredited CAC agent or duly authorised filing instruction under current CAMA / CAC portal rules.",
    workflowStages: defaultWorkflow,
    requirements: [
      "Two proposed entity names (in order of preference)",
      "Valid government-issued ID for all proprietors, directors, partners or trustees",
      "Registered office address, email and phone details",
      "Shareholding / ownership split or trustee constitution details"
    ],
    requiredDocuments: [
      { code: "id_docs", label: "Valid ID of proprietors / directors / trustees", category: "identity_document", required: true },
      { code: "passport_sig", label: "Signature specimens and passport photographs (where required)", category: "supporting_document", required: true },
      { code: "address_proof", label: "Registered office / residential address details", category: "business_document", required: false },
      { code: "authority_doc", label: "Signed Letter of Authorisation / Accredited Agent Instruction", category: "authority_instrument", required: true }
    ],
    fields: [
      ...commonFields,
      {
        name: "cacService",
        label: "CAC service required",
        type: "select",
        required: true,
        section: "CAC Registration Details",
        options: [
          "Business Name",
          "Private Company Limited by Shares",
          "Public Company",
          "Incorporated Trustees / NGO",
          "Limited Liability Partnership",
          "Post-incorporation change",
          "Annual returns"
        ]
      },
      {
        name: "proposedName1",
        label: "First proposed entity name",
        type: "text",
        required: true,
        section: "CAC Registration Details",
        showWhen: {
          field: "cacService",
          oneOf: [
            "Business Name",
            "Private Company Limited by Shares",
            "Public Company",
            "Incorporated Trustees / NGO",
            "Limited Liability Partnership"
          ]
        }
      },
      {
        name: "proposedName2",
        label: "Alternative proposed entity name",
        type: "text",
        required: false,
        section: "CAC Registration Details",
        showWhen: {
          field: "cacService",
          oneOf: [
            "Business Name",
            "Private Company Limited by Shares",
            "Public Company",
            "Incorporated Trustees / NGO",
            "Limited Liability Partnership"
          ]
        }
      },
      {
        name: "existingRcNumber",
        label: "Existing RC / BN / IT number",
        type: "text",
        required: true,
        section: "CAC Registration Details",
        showWhen: {
          field: "cacService",
          oneOf: ["Post-incorporation change", "Annual returns"]
        }
      },
      { name: "directors", label: "Number of directors / proprietors / trustees", type: "number", required: true, section: "CAC Registration Details" }
    ]
  },
  {
    id: "cac-post",
    acronym: "CAC+",
    title: "CAC Post-Incorporation Services",
    category: "Business formation",
    summary: "Support for statutory company and business record updates after incorporation.",
    details: "Tell us which post-incorporation change or statutory filing you need. The desk confirms up-to-date annual-return standing and current CAC requirements before quoting or preparing resolutions.",
    authority: "Corporate Affairs Commission",
    officialUrl: "https://www.cac.gov.ng/",
    officialSources: [
      { label: "CAC Official Website", url: "https://www.cac.gov.ng/" },
      { label: "CAC Company Registration Portal", url: "https://post.cac.gov.ng/" }
    ],
    lastVerified: "",
    verificationStatus: "needs_verification",
    active: true,
    sortOrder: 2,
    eligibility: "Registered Nigerian entities (Business Names, Companies, LLPs, Incorporated Trustees) with an active CAC registration number.",
    feesNote: "CAC statutory filing fees, penalty assessments (if any for late annual returns) and ONE UME fees are confirmed separately after a status check.",
    feeStructure: {
      currency: "NGN",
      governmentFeeNote: "Statutory CAC post-incorporation filing fees and any outstanding annual-return penalties apply per CAC schedule.",
      professionalFeeNote: "ONE UME administrative and resolution-preparation fee is quoted separately.",
      billingModel: "quoted_after_assessment"
    },
    authorityLevelRequired: 2,
    agentRequirements: "Requires company resolution / proprietor instruction and eligible accredited CAC representation where filing is submitted through an agent.",
    workflowStages: defaultWorkflow,
    requirements: [
      "Existing CAC registration number (RC, BN or IT)",
      "Description of the requested update or statutory filing",
      "Signed board/shareholder resolution or proprietor consent where required",
      "Annual returns status confirmation"
    ],
    requiredDocuments: [
      { code: "cac_cert", label: "Existing CAC Certificate / Status Report", category: "regulatory_certificate", required: true },
      { code: "resolution", label: "Signed board or member resolution", category: "business_document", required: true },
      { code: "id_docs", label: "Valid ID for incoming / affected officers", category: "identity_document", required: false },
      { code: "authority_doc", label: "Signed authorisation for post-incorporation filing", category: "authority_instrument", required: true }
    ],
    fields: [
      ...commonFields,
      {
        name: "cacPostService",
        label: "Post-incorporation service",
        type: "select",
        required: true,
        section: "Post-Incorporation Scope",
        options: [
          "Change of registered address",
          "Change of directors / proprietors",
          "Change of company name",
          "Share capital / allotment update",
          "Annual returns",
          "Other — please assess"
        ]
      },
      { name: "rcNumber", label: "CAC registration number", type: "text", required: true, section: "Post-Incorporation Scope", hint: "e.g. RC 1234567 or BN 1234567" },
      { name: "changeSummary", label: "Summary of requested change", type: "textarea", required: true, section: "Post-Incorporation Scope" }
    ]
  },
  {
    id: "smedan",
    acronym: "SMEDAN",
    title: "SMEDAN Registration",
    category: "Business support",
    summary: "MSME registration and enterprise profile preparation assistance.",
    details: "We help prepare accurate enterprise details for the relevant SMEDAN MSME registration process. Eligibility and current portal requirements are checked before submission.",
    authority: "Small and Medium Enterprises Development Agency of Nigeria",
    officialUrl: "https://smedan.gov.ng/",
    officialSources: [{ label: "SMEDAN Official Website", url: "https://smedan.gov.ng/" }],
    lastVerified: "",
    verificationStatus: "needs_verification",
    active: true,
    sortOrder: 3,
    eligibility: "Micro, small and medium enterprises operating in Nigeria across eligible sectors.",
    feesNote: "Any official portal charges (if applicable) and ONE UME documentation assistance fees are disclosed separately.",
    feeStructure: {
      currency: "NGN",
      governmentFeeNote: "Verify current SMEDAN portal fee policy directly on the official SMEDAN portal.",
      professionalFeeNote: "ONE UME charges only for independent intake, preparation and administrative support.",
      billingModel: "quoted_after_assessment"
    },
    authorityLevelRequired: 1,
    agentRequirements: "Level 1 administrative preparation support; client submits or confirms portal credentials directly where required.",
    workflowStages: defaultWorkflow,
    requirements: [
      "Business and owner contact information",
      "Sector, business activity and operating address",
      "Staff headcount and enterprise classification details"
    ],
    requiredDocuments: [
      { code: "owner_id", label: "Owner / promoter valid identification", category: "identity_document", required: true },
      { code: "cac_doc", label: "CAC certificate (if already registered)", category: "regulatory_certificate", required: false }
    ],
    fields: [
      ...commonFields,
      { name: "staffCount", label: "Number of employees", type: "select", required: true, section: "Enterprise Profile", options: ["0", "1–5", "6–10", "11–20", "21–50", "Above 50"] },
      { name: "hasCac", label: "Do you already have a CAC registration?", type: "select", required: true, section: "Enterprise Profile", options: ["Yes", "No", "In progress"] }
    ]
  },
  {
    id: "nafdac",
    acronym: "NAFDAC",
    title: "NAFDAC Registration & Approvals",
    category: "Product regulation",
    summary: "Pathway assessment and dossier coordination for food, drug, cosmetic, chemical and medical products.",
    details: "NAFDAC processes differ significantly by product category, risk class and whether the product is manufactured in Nigeria or imported. We first identify the exact regulatory pathway and inspection requirements.",
    authority: "National Agency for Food and Drug Administration and Control",
    officialUrl: "https://nafdac.gov.ng/",
    officialSources: [
      { label: "NAFDAC Official Website", url: "https://nafdac.gov.ng/" },
      { label: "NAFDAC Product Registration Guidelines", url: "https://nafdac.gov.ng/our-services/product-registration/" }
    ],
    lastVerified: "",
    verificationStatus: "needs_verification",
    active: true,
    sortOrder: 4,
    eligibility: "Manufacturers, brand owners or duly appointed Nigerian representatives/importers of regulated food, drugs, cosmetics, medical devices or chemicals.",
    feesNote: "NAFDAC statutory tariffs, laboratory analysis fees and inspection charges vary by product class and are strictly separate from ONE UME service fees.",
    feeStructure: {
      currency: "NGN",
      governmentFeeNote: "Official NAFDAC tariff, dossier processing, laboratory testing and GMP inspection fees are payable to NAFDAC per current guidelines.",
      professionalFeeNote: "ONE UME dossier compilation and coordination fee is quoted separately by pathway.",
      thirdPartyFeeNote: "Laboratory testing, artwork updates or foreign manufacturer notarisation costs may apply.",
      billingModel: "quoted_after_assessment"
    },
    authorityLevelRequired: 3,
    agentRequirements: "Imported products generally require a Power of Attorney / Contract Manufacturing Agreement from the foreign manufacturer, notarised as prescribed by NAFDAC.",
    workflowStages: [
      "Product classification & pathway assessment",
      "Facility / dossier readiness & POA verification",
      "Fee quotation & invoice settlement",
      "NAPAMS / portal submission & sample coordination",
      "Facility inspection & laboratory evaluation",
      "NAFDAC listing / registration outcome"
    ],
    requirements: [
      "Product brand name, composition and pack sizes",
      "Applicant corporate registration and facility address",
      "Draft product label artwork meeting NAFDAC labelling rules",
      "Power of Attorney / Free Sale Certificate (for imported products)"
    ],
    requiredDocuments: [
      { code: "cac_cert", label: "CAC incorporation certificate", category: "regulatory_certificate", required: true },
      { code: "label_artwork", label: "Product label artwork & packaging specification", category: "supporting_document", required: true },
      { code: "composition", label: "Certificate of Analysis / product composition", category: "supporting_document", required: true },
      { code: "poa_foreign", label: "Notarised Power of Attorney (if imported)", category: "authority_instrument", required: false, notes: "Mandatory for imported regulated products" }
    ],
    fields: [
      ...commonFields,
      { name: "productCategory", label: "Product category", type: "select", required: true, section: "Product & Pathway Details", options: ["Food / beverage", "Cosmetics", "Drug / medicine", "Medical device", "Chemicals / other regulated product"] },
      { name: "productOrigin", label: "Product source", type: "select", required: true, section: "Product & Pathway Details", options: ["Made in Nigeria", "Imported"] },
      { name: "manufacturerName", label: "Foreign manufacturer name & country", type: "text", required: true, section: "Product & Pathway Details", showWhen: { field: "productOrigin", value: "Imported" } },
      { name: "productName", label: "Product / brand name", type: "text", required: true, section: "Product & Pathway Details" },
      { name: "facilityStatus", label: "Manufacturing / storage facility status", type: "select", required: true, section: "Product & Pathway Details", options: ["Ready", "Being prepared", "Not applicable", "Need guidance"] }
    ]
  },
  {
    id: "scuml",
    acronym: "SCUML",
    title: "SCUML Compliance Guidance",
    category: "Compliance",
    summary: "Independent documentation support for businesses subject to DNFBP anti-money-laundering registration.",
    details: "SCUML applicability depends on the business activity under the Money Laundering (Prevention and Prohibition) Act. Official SCUML registration is handled exclusively by EFCC / SCUML. ONE UME provides independent documentation preparation only.",
    authority: "Special Control Unit Against Money Laundering (EFCC)",
    officialUrl: "https://scuml.efcc.gov.ng/",
    officialSources: [{ label: "SCUML Official Portal", url: "https://scuml.efcc.gov.ng/" }],
    lastVerified: "",
    verificationStatus: "needs_verification",
    active: true,
    sortOrder: 5,
    eligibility: "Designated Non-Financial Businesses and Professions (DNFBPs) including real estate, legal/accounting firms, dealers in precious metals/stones, NGOs, casinos, automotive dealers and others defined by law.",
    feesNote: "Verify current official SCUML filing terms directly. ONE UME charges only for independent documentation preparation and compliance readiness review.",
    feeStructure: {
      currency: "NGN",
      governmentFeeNote: "Official SCUML registration fees (if any under current EFCC/SCUML rules) are confirmed from the official portal.",
      professionalFeeNote: "ONE UME document-readiness and compliance support fee is quoted separately.",
      billingModel: "quoted_after_assessment"
    },
    authorityLevelRequired: 2,
    agentRequirements: "Requires verified corporate details, compliance officer designation and explicit client authorisation.",
    workflowStages: defaultWorkflow,
    requirements: [
      "CAC incorporation documents and tax identification (TIN)",
      "Details of directors, trustees, beneficial owners and compliance officer",
      "Bank account details and sector-specific professional licences where applicable"
    ],
    requiredDocuments: [
      { code: "cac_pack", label: "CAC Certificate and Status Report / MemArt", category: "regulatory_certificate", required: true },
      { code: "tin_doc", label: "Tax Identification Number (TIN) evidence", category: "business_document", required: true },
      { code: "id_docs", label: "Valid ID of directors / compliance officer", category: "identity_document", required: true },
      { code: "authority_doc", label: "Signed authorisation letter", category: "authority_instrument", required: true }
    ],
    fields: [
      ...commonFields,
      { name: "regulatedActivity", label: "Does your business carry out an activity listed under applicable DNFBP requirements?", type: "select", required: true, section: "SCUML Applicability", options: ["Yes", "No", "Not sure — please assess"] },
      {
        name: "dnfbpSector",
        label: "Sector / DNFBP category",
        type: "select",
        required: false,
        section: "SCUML Applicability",
        showWhen: { field: "regulatedActivity", oneOf: ["Yes", "Not sure — please assess"] },
        options: ["Real estate / property", "Non-profit / NGO / Charity", "Legal / Accounting / Consulting", "Construction", "Automotive / Luxury goods", "Precious metals / stones", "Other"]
      }
    ],
    disclaimer: "Fees, eligibility and current requirements must be confirmed directly against official SCUML guidance before publication or filing."
  },
  {
    id: "son",
    acronym: "SON / SONCAP",
    title: "Standards Organisation of Nigeria",
    category: "Product & import compliance",
    summary: "Product standards, MANCAP certification and SONCAP import conformity guidance.",
    details: "The appropriate SON pathway depends on whether goods are locally manufactured (MANCAP) or imported into Nigeria (SONCAP Product Certificate / SONCAP Certificate) and whether exemptions apply.",
    authority: "Standards Organisation of Nigeria",
    officialUrl: "https://son.gov.ng/",
    officialSources: [{ label: "SON Official Website", url: "https://son.gov.ng/" }],
    lastVerified: "",
    verificationStatus: "needs_verification",
    active: true,
    sortOrder: 6,
    eligibility: "Importers bringing regulated goods into Nigeria (SONCAP) or Nigerian manufacturers seeking mandatory conformity assessment (MANCAP).",
    feesNote: "Official SON / IAF inspection, testing and certificate fees depend on product category and shipment value and are separate from ONE UME fees.",
    feeStructure: {
      currency: "NGN",
      governmentFeeNote: "Official SON, MANCAP or accredited IAF SONCAP fees are confirmed per product and route.",
      professionalFeeNote: "ONE UME documentation and coordination fee is quoted separately.",
      billingModel: "quoted_after_assessment"
    },
    authorityLevelRequired: 2,
    agentRequirements: "Requires importer/manufacturer authorisation and product/shipment documentation.",
    workflowStages: defaultWorkflow,
    requirements: [
      "Detailed product description and HS code where available",
      "Manufacturer / supplier details and test reports",
      "Shipment documents (Proforma Invoice / Form M) for import pathways"
    ],
    requiredDocuments: [
      { code: "cac_cert", label: "CAC registration certificate", category: "regulatory_certificate", required: true },
      { code: "product_spec", label: "Product datasheet / test reports", category: "supporting_document", required: true },
      { code: "proforma", label: "Proforma invoice / Form M (for SONCAP)", category: "business_document", required: false }
    ],
    fields: [
      ...commonFields,
      { name: "sonService", label: "Service required", type: "select", required: true, section: "Product & Conformity Scope", options: ["SONCAP / import conformity", "MANCAP / locally manufactured product", "Product certification", "Not sure — assess my product"] },
      { name: "productOrigin", label: "Product origin", type: "select", required: true, section: "Product & Conformity Scope", options: ["Imported", "Manufactured in Nigeria"] },
      { name: "hsCode", label: "HS Code (if known)", type: "text", required: false, section: "Product & Conformity Scope", showWhen: { field: "sonService", value: "SONCAP / import conformity" } },
      { name: "productName", label: "Product name and description", type: "text", required: true, section: "Product & Conformity Scope" }
    ]
  },
  {
    id: "nepc",
    acronym: "NEPC",
    title: "NEPC Exporter Registration",
    category: "Trade & export",
    summary: "Exporter registration certificate preparation and export-readiness support.",
    details: "Required documents depend on applicant entity type (limited company, cooperative, or NGO where eligible) and current NEPC e-registration procedures.",
    authority: "Nigerian Export Promotion Council",
    officialUrl: "https://nepc.gov.ng/",
    officialSources: [{ label: "NEPC Official Website", url: "https://nepc.gov.ng/" }],
    lastVerified: "",
    verificationStatus: "needs_verification",
    active: true,
    sortOrder: 7,
    eligibility: "Registered Nigerian businesses (typically Limited Liability Companies or eligible cooperatives) intending to export goods or services.",
    feesNote: "NEPC statutory registration/renewal fees and ONE UME preparation fees are quoted separately.",
    feeStructure: {
      currency: "NGN",
      governmentFeeNote: "Official NEPC exporter registration fees apply per current NEPC schedule.",
      professionalFeeNote: "ONE UME preparation and filing-support fee is quoted separately.",
      billingModel: "quoted_after_assessment"
    },
    authorityLevelRequired: 2,
    agentRequirements: "Requires corporate authorisation and valid CAC/Tax records.",
    workflowStages: defaultWorkflow,
    requirements: [
      "CAC Certificate of Incorporation and Status Report / MemArt",
      "Tax clearance / TIN details where required",
      "Products and target export markets"
    ],
    requiredDocuments: [
      { code: "cac_cert", label: "CAC Certificate & Status Report", category: "regulatory_certificate", required: true },
      { code: "authority_doc", label: "Signed authorisation letter", category: "authority_instrument", required: true }
    ],
    fields: [
      ...commonFields,
      { name: "exportProducts", label: "Products / services to export", type: "textarea", required: true, section: "Export Activity" },
      { name: "exportMarkets", label: "Target export markets", type: "text", required: false, section: "Export Activity" }
    ]
  },
  {
    id: "trademark",
    acronym: "TM",
    title: "Trademark Registration",
    category: "Intellectual property",
    summary: "Trademark availability check coordination, Nice class review and filing support with IPO Nigeria.",
    details: "Trademark class selection and prior-mark clearance should be reviewed before filing. Statutory examination and acceptance remain exclusively with the Nigerian Trademarks Registry.",
    authority: "Nigerian Trademarks Registry (Commercial Law Department, FMITI)",
    officialUrl: "https://iponigeria.com/",
    officialSources: [{ label: "IPO Nigeria Portal", url: "https://iponigeria.com/" }],
    lastVerified: "",
    verificationStatus: "needs_verification",
    active: true,
    sortOrder: 8,
    eligibility: "Individuals, partnerships or corporate entities using or intending to use a distinctive trademark in Nigeria.",
    feesNote: "Official IPO Nigeria search, filing, publication and sealing fees are separate from ONE UME coordination and accredited agent/counsel fees.",
    feeStructure: {
      currency: "NGN",
      governmentFeeNote: "Statutory Trademarks Registry fees apply per class and filing stage (search, application, acceptance/journal, certificate).",
      professionalFeeNote: "Coordination and accredited agent/counsel fee is quoted separately per class.",
      billingModel: "quoted_after_assessment"
    },
    authorityLevelRequired: 3,
    agentRequirements: "Regulated filings at the Nigerian Trademarks Registry require an accredited agent / Power of Attorney (Form 1 / Authorisation of Agent).",
    workflowStages: [
      "Intake & Nice class scoping",
      "Availability search & registrability check",
      "Authorisation of Agent / POA verification",
      "Registry filing & acknowledgement",
      "Examination, journal publication & opposition window",
      "Certificate sealing & delivery"
    ],
    requirements: [
      "Clear representation of the mark (word or high-resolution logo)",
      "Applicant full legal name and address",
      "Description of goods or services and proposed Nice class(es)",
      "Executed Authorisation of Agent / Power of Attorney"
    ],
    requiredDocuments: [
      { code: "mark_artwork", label: "Trademark logo / wordmark representation", category: "supporting_document", required: true },
      { code: "applicant_id", label: "Applicant ID or CAC certificate", category: "business_document", required: true },
      { code: "poa_tm", label: "Signed Authorisation of Agent (Form 1 / POA)", category: "authority_instrument", required: true }
    ],
    fields: [
      ...commonFields,
      { name: "mark", label: "Trademark / brand name", type: "text", required: true, section: "Trademark Details" },
      { name: "markType", label: "Mark type", type: "select", required: true, section: "Trademark Details", options: ["Word mark", "Logo / device", "Word and logo"] },
      { name: "logoDescription", label: "Describe the logo / device elements", type: "textarea", required: true, section: "Trademark Details", showWhen: { field: "markType", oneOf: ["Logo / device", "Word and logo"] } },
      { name: "niceClassHint", label: "Proposed Nice class (if known, 1–45)", type: "text", required: false, section: "Trademark Details", hint: "Leave blank if you would like our desk to suggest the appropriate Nice class" },
      { name: "goodsServices", label: "Goods or services covered", type: "textarea", required: true, section: "Trademark Details" }
    ]
  },
  {
    id: "trademark-renewal",
    acronym: "TM↻",
    title: "Trademark Renewal & Portfolio Support",
    category: "Intellectual property",
    summary: "Renewal diary tracking, status verification and coordination with eligible trademark agents.",
    details: "Renewal dates, statutory grace periods, surcharge rules and filing requirements must be checked directly against the official register. This intake does not itself renew a mark.",
    authority: "Nigerian Trademarks Registry (Commercial Law Department, FMITI)",
    officialUrl: "https://iponigeria.com/",
    officialSources: [{ label: "IPO Nigeria Portal", url: "https://iponigeria.com/" }],
    lastVerified: "",
    verificationStatus: "needs_verification",
    active: true,
    sortOrder: 9,
    eligibility: "Current proprietors or authorised assignees of registered Nigerian trademarks due for renewal or restoration.",
    feesNote: "Official renewal fees (and any late-renewal surcharges) are separate from ONE UME and accredited agent fees.",
    feeStructure: {
      currency: "NGN",
      governmentFeeNote: "Statutory IPO Nigeria renewal fees and late surcharges (if past due) apply per mark/class.",
      professionalFeeNote: "Renewal coordination and accredited filing fee quoted separately.",
      billingModel: "quoted_after_assessment"
    },
    authorityLevelRequired: 3,
    agentRequirements: "Requires executed Authorisation of Agent / Power of Attorney and verification of current proprietor record.",
    workflowStages: defaultWorkflow,
    requirements: [
      "Trademark certificate or official filing number",
      "Registered class(es) and prior renewal/registration date",
      "Current proprietor details and Authorisation of Agent"
    ],
    requiredDocuments: [
      { code: "tm_cert", label: "Existing Trademark Certificate / Acknowledgement", category: "regulatory_certificate", required: true },
      { code: "poa_tm", label: "Signed Authorisation of Agent / POA", category: "authority_instrument", required: true }
    ],
    fields: [
      ...commonFields,
      { name: "mark", label: "Registered trademark", type: "text", required: true, section: "Portfolio Record" },
      { name: "registrationNumber", label: "Trademark registration / application number", type: "text", required: true, section: "Portfolio Record" },
      { name: "registrationDate", label: "Registration or last renewal date (if known)", type: "date", required: false, section: "Portfolio Record" },
      { name: "classes", label: "Registered class(es)", type: "text", required: false, section: "Portfolio Record" }
    ]
  },
  {
    id: "patent",
    acronym: "PAT",
    title: "Patent Application Coordination",
    category: "Intellectual property",
    summary: "Non-confidential invention intake and coordination with an eligible patent agent or IP counsel.",
    details: "Patentability, novelty, inventorship, claims drafting and agent eligibility require qualified professional assessment. ONE UNIVERSAL MARKETS does not claim to be an accredited patent agent; regulated filings are coordinated through eligible appointed professionals.",
    authority: "Patents & Designs Registry (Commercial Law Department, FMITI)",
    officialUrl: "https://iponigeria.com/",
    officialSources: [{ label: "IPO Nigeria Portal", url: "https://iponigeria.com/" }],
    lastVerified: "",
    verificationStatus: "needs_verification",
    active: true,
    sortOrder: 10,
    eligibility: "Inventors or assignees seeking patent protection in Nigeria or convention priority filing coordination.",
    feesNote: "Statutory Patents & Designs Registry fees and patent-attorney drafting/filing fees are separate and quoted upon scope review.",
    feeStructure: {
      currency: "NGN",
      governmentFeeNote: "Official Patents Registry filing and annuity fees apply per application.",
      professionalFeeNote: "Coordination and patent-counsel fees are quoted separately after non-confidential intake.",
      billingModel: "quoted_after_assessment"
    },
    authorityLevelRequired: 3,
    agentRequirements: "Requires Special Power of Attorney / Authorisation of Agent in favour of an eligible patent practitioner.",
    workflowStages: defaultWorkflow,
    requirements: [
      "Non-confidential initial invention summary",
      "Inventor(s) and assignee/applicant ownership details",
      "Prior public disclosure confirmation",
      "Signed confidentiality & agent authorisation documents before technical transfer"
    ],
    requiredDocuments: [
      { code: "nonconf_summary", label: "Non-confidential invention brief / drawings", category: "supporting_document", required: true },
      { code: "applicant_id", label: "Applicant / inventor identification", category: "identity_document", required: true },
      { code: "poa_pat", label: "Signed Patent Power of Attorney", category: "authority_instrument", required: true }
    ],
    fields: [
      ...commonFields,
      { name: "inventionTitle", label: "Invention title", type: "text", required: true, section: "Invention Intake" },
      { name: "inventionDescription", label: "Describe the invention and the problem it solves (non-confidential summary)", type: "textarea", required: true, section: "Invention Intake" },
      { name: "disclosureStatus", label: "Has the invention been publicly disclosed?", type: "select", required: true, section: "Invention Intake", options: ["No", "Yes", "Not sure"] },
      { name: "inventors", label: "Inventor(s) and ownership details", type: "textarea", required: true, section: "Invention Intake" }
    ],
    disclaimer: "Do not submit confidential enabling technical specifications or trade secrets until a suitable confidentiality arrangement is agreed."
  },
  {
    id: "industrial-design",
    acronym: "ID",
    title: "Industrial Design Registration",
    category: "Intellectual property",
    summary: "Design intake and coordination for protection of eligible product appearances and patterns.",
    details: "Novelty, visual representations, multiple-design rules and agent eligibility must be assessed against current official Patents & Designs rules prior to filing.",
    authority: "Patents & Designs Registry (Commercial Law Department, FMITI)",
    officialUrl: "https://iponigeria.com/",
    officialSources: [{ label: "IPO Nigeria Portal", url: "https://iponigeria.com/" }],
    lastVerified: "",
    verificationStatus: "needs_verification",
    active: true,
    sortOrder: 11,
    eligibility: "Creators, businesses or assignees of new ornamental or aesthetic industrial designs.",
    feesNote: "Official registry fees and eligible agent/counsel fees are quoted separately.",
    feeStructure: {
      currency: "NGN",
      governmentFeeNote: "Statutory Industrial Design filing fees apply per design.",
      professionalFeeNote: "Coordination and accredited agent fees quoted separately.",
      billingModel: "quoted_after_assessment"
    },
    authorityLevelRequired: 3,
    agentRequirements: "Requires Special Power of Attorney / Authorisation of Agent where filed via an accredited practitioner.",
    workflowStages: defaultWorkflow,
    requirements: [
      "Clear orthographic / perspective views of the design",
      "Designer and applicant ownership information",
      "Confirmation on prior public disclosure"
    ],
    requiredDocuments: [
      { code: "design_views", label: "Design drawings or photographs", category: "supporting_document", required: true },
      { code: "applicant_id", label: "Applicant ID or CAC certificate", category: "business_document", required: true },
      { code: "poa_id", label: "Signed Authorisation / POA", category: "authority_instrument", required: true }
    ],
    fields: [
      ...commonFields,
      { name: "designName", label: "Design / product name", type: "text", required: true, section: "Design Intake" },
      { name: "designDescription", label: "Describe the visual features of the design", type: "textarea", required: true, section: "Design Intake" },
      { name: "designDisclosure", label: "Has the design been publicly disclosed or sold?", type: "select", required: true, section: "Design Intake", options: ["No", "Yes", "Not sure"] }
    ],
    disclaimer: "Novelty and registrability must be reviewed by an eligible professional before filing."
  },
  {
    id: "copyright",
    acronym: "COPY",
    title: "Copyright Documentation & Guidance",
    category: "Intellectual property",
    summary: "Documentation preparation and notification/recordal assistance with the Nigerian Copyright Commission.",
    details: "Copyright arises automatically on qualifying original works fixed in a medium, while optional notification/recordal with the NCC follows specific procedures. This service provides independent documentation support and does not guarantee recordal or legal outcomes.",
    authority: "Nigerian Copyright Commission",
    officialUrl: "https://www.copyright.gov.ng/",
    officialSources: [{ label: "Nigerian Copyright Commission", url: "https://www.copyright.gov.ng/" }],
    lastVerified: "",
    verificationStatus: "needs_verification",
    active: true,
    sortOrder: 12,
    eligibility: "Authors, creators, software owners, producers and lawful rights-holders of eligible literary, musical, artistic, audiovisual or software works.",
    feesNote: "Official NCC notification fees and ONE UME preparation fees are quoted separately.",
    feeStructure: {
      currency: "NGN",
      governmentFeeNote: "Official NCC recordal/notification fees apply per work.",
      professionalFeeNote: "ONE UME documentation preparation fee quoted separately.",
      billingModel: "quoted_after_assessment"
    },
    authorityLevelRequired: 2,
    agentRequirements: "Requires author/rights-holder instruction and supporting ownership declaration.",
    workflowStages: defaultWorkflow,
    requirements: [
      "Title and category of the creative work",
      "Author(s) and rights-holder ownership details",
      "Two copies or digital deposit of the work via approved secure channel"
    ],
    requiredDocuments: [
      { code: "work_copy", label: "Copy / extract of the creative work", category: "supporting_document", required: true },
      { code: "author_id", label: "Author / rights-holder ID", category: "identity_document", required: true },
      { code: "authority_doc", label: "Signed authorisation / rights declaration", category: "authority_instrument", required: true }
    ],
    fields: [
      ...commonFields,
      { name: "workType", label: "Type of creative work", type: "select", required: true, section: "Creative Work Details", options: ["Literary work", "Musical work", "Sound recording", "Film / audiovisual work", "Artistic work", "Software / digital work", "Other"] },
      { name: "workTitle", label: "Title of work", type: "text", required: true, section: "Creative Work Details" },
      { name: "authorDetails", label: "Author(s) / creator(s) and ownership details", type: "textarea", required: true, section: "Creative Work Details" },
      { name: "publicationStatus", label: "Publication status", type: "select", required: true, section: "Creative Work Details", options: ["Unpublished", "Published", "Distributed online", "Other"] }
    ]
  },
  {
    id: "firs",
    acronym: "TAX",
    title: "Tax & TIN Registration Guidance",
    category: "Tax & employer compliance",
    summary: "Guidance on TIN validation, tax office registration and compliance documentation.",
    details: "The applicable tax authority (FIRS / NRS or relevant State Internal Revenue Service) depends on taxpayer type and tax head. This service does not replace certified tax or legal advice.",
    authority: "Federal Inland Revenue Service / relevant tax authority",
    officialUrl: "https://www.firs.gov.ng/",
    officialSources: [{ label: "FIRS Official Website", url: "https://www.firs.gov.ng/" }],
    lastVerified: "",
    verificationStatus: "needs_verification",
    active: true,
    sortOrder: 13,
    eligibility: "Registered companies, business names, NGOs and individuals requiring tax identification or tax-office onboarding.",
    feesNote: "Government tax registrations are generally statutory; ONE UME charges only for independent preparation and coordination.",
    feeStructure: {
      currency: "NGN",
      governmentFeeNote: "Verify statutory filing/stamp obligations directly with the relevant tax authority.",
      professionalFeeNote: "ONE UME administrative support fee quoted separately.",
      billingModel: "quoted_after_assessment"
    },
    authorityLevelRequired: 2,
    agentRequirements: "Requires corporate/taxpayer authorisation and valid CAC/identity records.",
    workflowStages: defaultWorkflow,
    requirements: [
      "CAC registration documents or personal NIN/BVN details as officially required",
      "Registered business address and nature of business",
      "Existing TIN if applying for validation or update"
    ],
    requiredDocuments: [
      { code: "cac_cert", label: "CAC Certificate & Status Report (for businesses)", category: "regulatory_certificate", required: false },
      { code: "id_doc", label: "Director / applicant valid ID", category: "identity_document", required: true },
      { code: "authority_doc", label: "Signed authorisation letter", category: "authority_instrument", required: true }
    ],
    fields: [
      ...commonFields,
      { name: "taxpayerType", label: "Taxpayer type", type: "select", required: true, section: "Tax Registration Scope", options: ["Individual", "Business name", "Limited company", "Other"] },
      { name: "taxServiceNeeded", label: "Assistance needed", type: "select", required: true, section: "Tax Registration Scope", options: ["New TIN / TaxPro-Max onboarding", "TIN validation / retrieval", "VAT / CIT registration guidance", "Tax Clearance Certificate (TCC) prep"] }
    ]
  },
  {
    id: "itf",
    acronym: "ITF",
    title: "ITF Employer Registration",
    category: "Tax & employer compliance",
    summary: "Employer registration and compliance documentation support with the Industrial Training Fund.",
    details: "Applicability and statutory contribution thresholds depend on employee headcount, annual turnover and current ITF Act requirements.",
    authority: "Industrial Training Fund",
    officialUrl: "https://www.itf.gov.ng/",
    officialSources: [{ label: "ITF Official Website", url: "https://www.itf.gov.ng/" }],
    lastVerified: "",
    verificationStatus: "needs_verification",
    active: true,
    sortOrder: 14,
    eligibility: "Employers operating in Nigeria meeting statutory ITF registration or compliance certificate thresholds.",
    feesNote: "Statutory ITF contributions and ONE UME preparation fees are strictly separate.",
    feeStructure: {
      currency: "NGN",
      governmentFeeNote: "Statutory ITF employer contributions/assessments are payable directly to ITF where applicable.",
      professionalFeeNote: "ONE UME documentation support fee quoted separately.",
      billingModel: "quoted_after_assessment"
    },
    authorityLevelRequired: 2,
    agentRequirements: "Requires employer authorisation letter and payroll/corporate records.",
    workflowStages: defaultWorkflow,
    requirements: [
      "CAC incorporation documents and TIN",
      "Employee schedule and payroll summary",
      "Company bank / remittance evidence where applicable"
    ],
    requiredDocuments: [
      { code: "cac_cert", label: "CAC Certificate & Status Report", category: "regulatory_certificate", required: true },
      { code: "staff_schedule", label: "Employee / payroll schedule", category: "business_document", required: true },
      { code: "authority_doc", label: "Signed employer authorisation", category: "authority_instrument", required: true }
    ],
    fields: [
      ...commonFields,
      { name: "employeeCount", label: "Number of employees", type: "number", required: true, section: "Employer Profile" }
    ]
  },
  {
    id: "nsitf",
    acronym: "NSITF",
    title: "NSITF / Employee Compensation",
    category: "Tax & employer compliance",
    summary: "Employer registration and Employees' Compensation Scheme compliance documentation.",
    details: "Employer obligations, contribution assessment and compliance certificate procedures are confirmed directly against current NSITF rules.",
    authority: "Nigeria Social Insurance Trust Fund",
    officialUrl: "https://nsitf.gov.ng/",
    officialSources: [{ label: "NSITF Official Website", url: "https://nsitf.gov.ng/" }],
    lastVerified: "",
    verificationStatus: "needs_verification",
    active: true,
    sortOrder: 15,
    eligibility: "Nigerian employers subject to the Employees' Compensation Act.",
    feesNote: "Statutory ECS contributions are separate from ONE UME documentation support fees.",
    feeStructure: {
      currency: "NGN",
      governmentFeeNote: "Statutory NSITF employer contributions apply per payroll assessment.",
      professionalFeeNote: "ONE UME documentation support fee quoted separately.",
      billingModel: "quoted_after_assessment"
    },
    authorityLevelRequired: 2,
    agentRequirements: "Requires employer authorisation and payroll/corporate documentation.",
    workflowStages: defaultWorkflow,
    requirements: [
      "CAC registration details and TIN",
      "Employer contact and payroll schedule",
      "Prior ECS registration number (if renewing)"
    ],
    requiredDocuments: [
      { code: "cac_cert", label: "CAC Certificate & Status Report", category: "regulatory_certificate", required: true },
      { code: "payroll", label: "Employee & payroll schedule", category: "business_document", required: true },
      { code: "authority_doc", label: "Signed employer authorisation", category: "authority_instrument", required: true }
    ],
    fields: [
      ...commonFields,
      { name: "employeeCount", label: "Number of employees", type: "number", required: true, section: "Employer Profile" }
    ]
  },
  {
    id: "pencom",
    acronym: "PENCOM",
    title: "Pension Compliance Guidance",
    category: "Tax & employer compliance",
    summary: "Employer pension registration and Pension Clearance Certificate documentation support.",
    details: "Applicability depends on employer headcount, PFA remittance history and current National Pension Commission (PenCom) rules.",
    authority: "National Pension Commission",
    officialUrl: "https://www.pencom.gov.ng/",
    officialSources: [{ label: "PenCom Official Website", url: "https://www.pencom.gov.ng/" }],
    lastVerified: "",
    verificationStatus: "needs_verification",
    active: true,
    sortOrder: 16,
    eligibility: "Employers subject to the Pension Reform Act seeking employer code setup or compliance certificate support.",
    feesNote: "Employee/employer pension remittances and group life insurance are paid directly to licensed PFAs/insurers; ONE UME charges only for preparation support.",
    feeStructure: {
      currency: "NGN",
      governmentFeeNote: "Statutory pension contributions are remitted to employees' Retirement Savings Accounts via licensed PFAs.",
      professionalFeeNote: "ONE UME documentation preparation fee quoted separately.",
      billingModel: "quoted_after_assessment"
    },
    authorityLevelRequired: 2,
    agentRequirements: "Requires employer authorisation, staff RSA PINs and remittance schedules.",
    workflowStages: defaultWorkflow,
    requirements: [
      "CAC incorporation documents",
      "Staff list with RSA PINs and PFA details",
      "Group life insurance / remittance evidence where applying for compliance certificate"
    ],
    requiredDocuments: [
      { code: "cac_cert", label: "CAC Certificate & Status Report", category: "regulatory_certificate", required: true },
      { code: "remittance_schedule", label: "Pension remittance / staff RSA schedule", category: "business_document", required: true },
      { code: "authority_doc", label: "Signed employer authorisation", category: "authority_instrument", required: true }
    ],
    fields: [
      ...commonFields,
      { name: "employeeCount", label: "Number of employees", type: "number", required: true, section: "Employer Profile" }
    ]
  },
  {
    id: "nipc",
    acronym: "NIPC",
    title: "NIPC Investment Facilitation",
    category: "Investment",
    summary: "Guidance for enterprises with foreign participation and pioneer-status / investment facilitation.",
    details: "Business registration with NIPC and any investment incentives depend on shareholding structure, sector eligibility and current statutory requirements.",
    authority: "Nigerian Investment Promotion Commission",
    officialUrl: "https://nipc.gov.ng/",
    officialSources: [{ label: "NIPC Official Website", url: "https://nipc.gov.ng/" }],
    lastVerified: "",
    verificationStatus: "needs_verification",
    active: true,
    sortOrder: 17,
    eligibility: "Nigerian companies with foreign equity participation or enterprises seeking eligible investment facilitation.",
    feesNote: "Official NIPC charges and ONE UME advisory/preparation fees are quoted separately.",
    feeStructure: {
      currency: "NGN",
      governmentFeeNote: "Official NIPC registration and incentive-application fees apply per current NIPC schedule.",
      professionalFeeNote: "ONE UME coordination fee quoted separately.",
      billingModel: "quoted_after_assessment"
    },
    authorityLevelRequired: 2,
    agentRequirements: "Requires corporate authorisation and verified incorporation/shareholding records.",
    workflowStages: defaultWorkflow,
    requirements: [
      "CAC incorporation and share-allotment documents",
      "Capitalisation and foreign-participation details",
      "Project / sector investment summary"
    ],
    requiredDocuments: [
      { code: "cac_cert", label: "CAC Certificate & Status Report", category: "regulatory_certificate", required: true },
      { code: "investment_brief", label: "Project & capitalisation brief", category: "business_document", required: true },
      { code: "authority_doc", label: "Signed corporate authorisation", category: "authority_instrument", required: true }
    ],
    fields: [
      ...commonFields,
      { name: "foreignParticipation", label: "Is there foreign ownership or investment participation?", type: "select", required: true, section: "Investment Profile", options: ["Yes", "No", "Proposed / pending"] },
      { name: "investmentScope", label: "Facilitation service required", type: "select", required: true, section: "Investment Profile", options: ["NIPC Business Registration Certificate", "Pioneer Status Incentive guidance", "General investment facilitation"] }
    ]
  },
  {
    id: "other",
    acronym: "+",
    title: "Other Registration or Licence",
    category: "Other services",
    summary: "Request assessment for another Nigerian business licence, permit or regulatory registration.",
    details: "Our desk reviews your request, identifies the applicable authority and confirms whether we can assist within our independent scope.",
    authority: "To be determined after intake",
    officialUrl: "https://www.nipc.gov.ng/",
    officialSources: [{ label: "NIPC Regulatory Reference", url: "https://www.nipc.gov.ng/" }],
    lastVerified: "",
    verificationStatus: "needs_verification",
    active: true,
    sortOrder: 18,
    eligibility: "Businesses or individuals seeking compliance guidance for a regulator not listed separately.",
    feesNote: "Any statutory fees and ONE UME service fees will be scoped and itemised separately after initial review.",
    feeStructure: {
      currency: "NGN",
      governmentFeeNote: "Applicable statutory fees are confirmed once the relevant authority is identified.",
      professionalFeeNote: "ONE UME service fee is quoted only after confirming scope and eligibility.",
      billingModel: "custom_quote"
    },
    authorityLevelRequired: 1,
    agentRequirements: "Authority level (1, 2 or 3) is determined once the target regulator is confirmed.",
    workflowStages: defaultWorkflow,
    requirements: [
      "Business and contact details",
      "Clear description of the licence, permit or regulator"
    ],
    requiredDocuments: [
      { code: "supporting_brief", label: "Supporting brief or existing correspondence", category: "supporting_document", required: false }
    ],
    fields: [
      ...commonFields,
      { name: "requestedRegistration", label: "Name of registration, licence or regulator (if known)", type: "text", required: false, section: "Custom Request" },
      { name: "requestDetails", label: "What do you need help with?", type: "textarea", required: true, section: "Custom Request" }
    ]
  }
];

export function isFieldVisible(field: Field, answers: Record<string, string>): boolean {
  if (!field.showWhen) return true;
  const current = answers[field.showWhen.field] || "";
  if (Array.isArray(field.showWhen.oneOf) && field.showWhen.oneOf.length > 0) {
    return field.showWhen.oneOf.includes(current);
  }
  if (typeof field.showWhen.value === "string") {
    return current === field.showWhen.value;
  }
  return true;
}

export function validateServiceAnswers(
  service: Pick<ServiceDefinition, "fields">,
  rawAnswers: unknown
): Record<string, string> {
  if (!rawAnswers || typeof rawAnswers !== "object" || Array.isArray(rawAnswers)) {
    throw new HttpsError("invalid-argument", "Application answers must be an object.");
  }
  const entries = Object.entries(rawAnswers as Record<string, unknown>);
  if (entries.length > 60) {
    throw new HttpsError("invalid-argument", "Too many application fields.");
  }

  const parsed: Record<string, string> = {};
  for (const [key, item] of entries) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,59}$/.test(key) || typeof item !== "string" || item.length > 5000) {
      throw new HttpsError("invalid-argument", "An application field is invalid or too long.");
    }
    parsed[key] = key === "email" ? item.trim().toLowerCase() : item.trim();
  }

  const fieldMap = new Map(service.fields.map(f => [f.name, f]));
  const cleaned: Record<string, string> = {};

  for (const field of service.fields) {
    if (!isFieldVisible(field, parsed)) continue;
    const value = parsed[field.name] ?? "";
    if (field.required) {
      if (!value || (field.type === "checkbox" && value !== "true" && value !== "yes")) {
        throw new HttpsError("invalid-argument", `Please complete ${field.label}.`);
      }
    }
    if (value) {
      if (field.maxLength && value.length > field.maxLength) {
        throw new HttpsError("invalid-argument", `${field.label} exceeds maximum length.`);
      }
      if (field.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
        throw new HttpsError("invalid-argument", "Please provide a valid email address.");
      }
      if (field.type === "number" && !Number.isFinite(Number(value))) {
        throw new HttpsError("invalid-argument", `${field.label} must be a valid number.`);
      }
      if (field.type === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw new HttpsError("invalid-argument", `${field.label} must be a valid date (YYYY-MM-DD).`);
      }
      if (field.type === "select" && Array.isArray(field.options) && field.options.length > 0 && !field.options.includes(value)) {
        throw new HttpsError("invalid-argument", `Please select a valid option for ${field.label}.`);
      }
      cleaned[field.name] = value;
    }
  }

  // Always preserve and enforce baseline applicant contact keys even if a custom service omits them.
  for (const baseline of ["businessName", "contactName", "email", "phone"]) {
    if (!fieldMap.has(baseline)) {
      const val = parsed[baseline] || "";
      if (!val) throw new HttpsError("invalid-argument", `Please complete ${baseline}.`);
      cleaned[baseline] = val;
    }
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned.email || "")) {
    throw new HttpsError("invalid-argument", "Please provide a valid email address.");
  }

  return cleaned;
}

const allowedFieldTypes: FieldType[] = ["text", "email", "tel", "number", "date", "select", "textarea", "checkbox"];
const allowedDocCategories: DocumentCategory[] = [
  "supporting_document",
  "identity_document",
  "business_document",
  "regulatory_certificate",
  "authority_instrument",
  "other"
];

function cleanStr(val: unknown, max: number): string {
  return typeof val === "string" ? val.trim().slice(0, max) : "";
}

function assertHttpUrl(url: string, label: string): string {
  if (!/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(url)) {
    throw new HttpsError("invalid-argument", `${label} must be a valid http(s) URL.`);
  }
  return url;
}

export function sanitizeServiceCatalogInput(raw: unknown): ServiceDefinition {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new HttpsError("invalid-argument", "Service payload must be an object.");
  }
  const d = raw as Record<string, unknown>;
  const id = cleanStr(d.id, 50).toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{1,49}$/.test(id)) {
    throw new HttpsError("invalid-argument", "Service ID must be 2–50 lowercase letters, numbers or hyphens.");
  }
  const acronym = cleanStr(d.acronym, 16);
  const title = cleanStr(d.title, 140);
  const category = cleanStr(d.category, 80);
  const summary = cleanStr(d.summary, 400);
  const details = cleanStr(d.details, 2000);
  const authority = cleanStr(d.authority, 180);
  const officialUrl = assertHttpUrl(cleanStr(d.officialUrl, 300), "Official URL");
  if (!acronym || !title || !category || !summary || !authority) {
    throw new HttpsError("invalid-argument", "Acronym, title, category, summary and regulatory authority are required.");
  }

  const verificationStatusRaw = cleanStr(d.verificationStatus, 30) || "needs_verification";
  if (!["verified", "needs_verification", "draft"].includes(verificationStatusRaw)) {
    throw new HttpsError("invalid-argument", "Verification status is invalid.");
  }
  const verificationStatus = verificationStatusRaw as VerificationStatus;
  const lastVerified = cleanStr(d.lastVerified, 20);
  if (lastVerified && !/^\d{4}-\d{2}-\d{2}$/.test(lastVerified)) {
    throw new HttpsError("invalid-argument", "Last verified date must use YYYY-MM-DD format.");
  }
  if (verificationStatus === "verified" && !lastVerified) {
    throw new HttpsError("invalid-argument", "Provide a last-verified date when marking a service as verified.");
  }

  const officialSourcesRaw = Array.isArray(d.officialSources) ? d.officialSources : [{ label: authority, url: officialUrl }];
  const officialSources: OfficialSource[] = officialSourcesRaw.slice(0, 10).map((s: unknown) => {
    const src = (s && typeof s === "object" ? s : {}) as Record<string, unknown>;
    const label = cleanStr(src.label, 120) || "Official reference";
    const url = assertHttpUrl(cleanStr(src.url, 300), `Source URL (${label})`);
    return { label, url };
  });

  const feeRaw = (d.feeStructure && typeof d.feeStructure === "object" ? d.feeStructure : {}) as Record<string, unknown>;
  const billingModelRaw = cleanStr(feeRaw.billingModel, 40) || "quoted_after_assessment";
  if (!["quoted_after_assessment", "fixed_professional_plus_statutory", "custom_quote"].includes(billingModelRaw)) {
    throw new HttpsError("invalid-argument", "Billing model is invalid.");
  }
  const feeStructure: FeeStructure = {
    currency: "NGN",
    governmentFeeNote: cleanStr(feeRaw.governmentFeeNote, 500) || "Official statutory charges apply per current regulator schedule.",
    professionalFeeNote: cleanStr(feeRaw.professionalFeeNote, 500) || "ONE UME service fee is quoted separately after review.",
    thirdPartyFeeNote: cleanStr(feeRaw.thirdPartyFeeNote, 400) || undefined,
    estimatedProfessionalFeeRange: cleanStr(feeRaw.estimatedProfessionalFeeRange, 120) || undefined,
    billingModel: billingModelRaw as FeeStructure["billingModel"]
  };

  const authorityLevelNum = Number(d.authorityLevelRequired);
  const authorityLevelRequired: 1 | 2 | 3 = authorityLevelNum === 3 ? 3 : authorityLevelNum === 2 ? 2 : 1;

  const requirements = (Array.isArray(d.requirements) ? d.requirements : [])
    .map(x => cleanStr(x, 240))
    .filter(Boolean)
    .slice(0, 30);

  const workflowStages = (Array.isArray(d.workflowStages) ? d.workflowStages : defaultWorkflow)
    .map(x => cleanStr(x, 120))
    .filter(Boolean)
    .slice(0, 15);

  const requiredDocuments: RequiredDocumentSpec[] = (Array.isArray(d.requiredDocuments) ? d.requiredDocuments : [])
    .slice(0, 30)
    .map((item: unknown, idx: number) => {
      const docItem = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
      const code = cleanStr(docItem.code, 40).replace(/[^a-zA-Z0-9_-]/g, "_") || `doc_${idx + 1}`;
      const label = cleanStr(docItem.label, 180);
      const categoryVal = cleanStr(docItem.category, 40) as DocumentCategory;
      if (!label || !allowedDocCategories.includes(categoryVal)) {
        throw new HttpsError("invalid-argument", `Required document #${idx + 1} needs a label and valid category.`);
      }
      const notes = cleanStr(docItem.notes, 240);
      return { code, label, category: categoryVal, required: docItem.required === true, ...(notes ? { notes } : {}) };
    });

  const fieldsRaw = Array.isArray(d.fields) && d.fields.length ? d.fields : commonFields;
  if (fieldsRaw.length > 50) throw new HttpsError("invalid-argument", "Maximum 50 dynamic fields allowed per service.");
  const fields: Field[] = fieldsRaw.map((rawField: unknown, idx: number) => {
    const f = (rawField && typeof rawField === "object" ? rawField : {}) as Record<string, unknown>;
    const name = cleanStr(f.name, 60);
    const label = cleanStr(f.label, 180);
    const type = (cleanStr(f.type, 20) || "text") as FieldType;
    if (!/^[A-Za-z][A-Za-z0-9_]{0,59}$/.test(name) || !label || !allowedFieldTypes.includes(type)) {
      throw new HttpsError("invalid-argument", `Form field #${idx + 1} has an invalid name, label or type.`);
    }
    const out: Field = { name, label, type, required: f.required === true };
    const section = cleanStr(f.section, 80);
    if (section) out.section = section;
    const hint = cleanStr(f.hint, 240);
    if (hint) out.hint = hint;
    if (typeof f.maxLength === "number" && f.maxLength > 0 && f.maxLength <= 5000) out.maxLength = Math.floor(f.maxLength);
    if (type === "select") {
      const options = (Array.isArray(f.options) ? f.options : []).map(o => cleanStr(o, 160)).filter(Boolean).slice(0, 60);
      if (!options.length) throw new HttpsError("invalid-argument", `Select field "${label}" must provide at least one option.`);
      out.options = options;
    }
    if (f.showWhen && typeof f.showWhen === "object" && !Array.isArray(f.showWhen)) {
      const sw = f.showWhen as Record<string, unknown>;
      const swField = cleanStr(sw.field, 60);
      if (/^[A-Za-z][A-Za-z0-9_]{0,59}$/.test(swField)) {
        const oneOf = Array.isArray(sw.oneOf) ? sw.oneOf.map(x => cleanStr(x, 160)).filter(Boolean).slice(0, 20) : undefined;
        const val = typeof sw.value === "string" ? cleanStr(sw.value, 160) : undefined;
        if (oneOf && oneOf.length > 0) out.showWhen = { field: swField, oneOf };
        else if (val !== undefined) out.showWhen = { field: swField, value: val };
      }
    }
    return out;
  });

  const disclaimer = cleanStr(d.disclaimer, 600);
  const sortOrder = typeof d.sortOrder === "number" && Number.isFinite(d.sortOrder) ? Math.max(1, Math.min(999, Math.round(d.sortOrder))) : 99;

  return {
    id,
    acronym,
    title,
    category,
    summary,
    details: details || summary,
    authority,
    officialUrl,
    officialSources,
    lastVerified,
    verificationStatus,
    active: d.active !== false,
    sortOrder,
    eligibility: cleanStr(d.eligibility, 600) || "To be assessed against current official authority criteria.",
    feesNote: cleanStr(d.feesNote, 600) || `${feeStructure.governmentFeeNote} ${feeStructure.professionalFeeNote}`,
    feeStructure,
    authorityLevelRequired,
    agentRequirements: cleanStr(d.agentRequirements, 600) || "Representation requirements are verified per service before regulated filing.",
    workflowStages,
    requirements,
    requiredDocuments,
    fields,
    ...(disclaimer ? { disclaimer } : {}),
    catalogVersion: cleanStr(d.catalogVersion, 40) || new Date().toISOString().slice(0, 10)
  };
}
