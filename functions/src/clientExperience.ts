import { HttpsError } from "firebase-functions/v2/https";

export const quotationCategories = [
  "government_fee",
  "professional_fee",
  "third_party_charge",
  "other_expense",
  "tax"
] as const;
export type QuotationCategory = (typeof quotationCategories)[number];

export const quotationStatuses = ["sent", "accepted", "declined", "expired", "converted"] as const;
export type QuotationStatus = (typeof quotationStatuses)[number];

export type OutstandingRequirementItem = {
  code: string;
  category: "document" | "authority" | "signature" | "quotation" | "payment" | "regulatory_query";
  title: string;
  detail: string;
  priority: "high" | "medium";
};

function cleanStr(val: unknown, max: number): string {
  return typeof val === "string" ? val.trim().slice(0, max) : "";
}

export function sanitizeClientProfileInput(raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new HttpsError("invalid-argument", "Profile payload must be an object.");
  }
  const d = raw as Record<string, unknown>;
  const fullName = cleanStr(d.fullName, 140);
  const phone = cleanStr(d.phone, 40);
  const address = cleanStr(d.address, 300);
  const state = cleanStr(d.state, 60);
  const preferredChannel = cleanStr(d.preferredChannel, 20) || "email";
  if (fullName.length < 2) {
    throw new HttpsError("invalid-argument", "Enter your full name.");
  }
  if (!["email", "whatsapp", "phone"].includes(preferredChannel)) {
    throw new HttpsError("invalid-argument", "Select a valid preferred communication channel.");
  }
  return { fullName, phone, address, state, preferredChannel };
}

export function sanitizeBusinessProfileInput(raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new HttpsError("invalid-argument", "Business profile payload must be an object.");
  }
  const d = raw as Record<string, unknown>;
  const id = cleanStr(d.id, 80);
  if (id && !/^[A-Za-z0-9_-]{4,80}$/.test(id)) {
    throw new HttpsError("invalid-argument", "Business profile ID is invalid.");
  }
  const businessName = cleanStr(d.businessName, 160);
  const entityType = cleanStr(d.entityType, 80) || "Limited liability company";
  const rcNumber = cleanStr(d.rcNumber, 60);
  const tin = cleanStr(d.tin, 60);
  const industry = cleanStr(d.industry, 100);
  const state = cleanStr(d.state, 60);
  const registeredAddress = cleanStr(d.registeredAddress, 300);
  const primaryContactName = cleanStr(d.primaryContactName, 140);
  const primaryContactPhone = cleanStr(d.primaryContactPhone, 40);
  const isDefault = d.isDefault === true;

  if (businessName.length < 2) {
    throw new HttpsError("invalid-argument", "Enter the business or organisation name.");
  }
  return {
    ...(id ? { id } : {}),
    businessName,
    entityType,
    rcNumber,
    tin,
    industry,
    state,
    registeredAddress,
    primaryContactName,
    primaryContactPhone,
    isDefault
  };
}

export function sanitizeQuotationInput(raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new HttpsError("invalid-argument", "Quotation payload must be an object.");
  }
  const d = raw as Record<string, unknown>;
  const applicationId = cleanStr(d.applicationId, 60);
  if (!/^[A-Za-z0-9]{10,40}$/.test(applicationId)) {
    throw new HttpsError("invalid-argument", "Choose a valid application.");
  }
  if (!Array.isArray(d.items) || d.items.length < 1 || d.items.length > 30) {
    throw new HttpsError("invalid-argument", "Add between 1 and 30 quotation line items.");
  }
  const items = d.items.map((rawItem: unknown) => {
    if (!rawItem || typeof rawItem !== "object") {
      throw new HttpsError("invalid-argument", "A quotation line item is invalid.");
    }
    const item = rawItem as Record<string, unknown>;
    const description = cleanStr(item.description, 180);
    const categoryRaw = cleanStr(item.category, 40);
    const amount = Number(item.amount);
    if (
      !description ||
      !quotationCategories.includes(categoryRaw as QuotationCategory) ||
      !Number.isFinite(amount) ||
      amount <= 0 ||
      amount > 100000000
    ) {
      throw new HttpsError(
        "invalid-argument",
        "Each quotation line needs a description, valid fee category and positive amount."
      );
    }
    const amountNaira = Math.round(amount * 100) / 100;
    const amountKobo = Math.round(amount * 100);
    return { description, category: categoryRaw as QuotationCategory, amountNaira, amountKobo };
  });

  const totalKobo = items.reduce((sum, x) => sum + x.amountKobo, 0);
  const validUntil = cleanStr(d.validUntil, 20);
  if (validUntil && !/^\d{4}-\d{2}-\d{2}$/.test(validUntil)) {
    throw new HttpsError("invalid-argument", "Valid-until date must use YYYY-MM-DD format.");
  }
  const scopeNote = cleanStr(d.scopeNote, 1500);

  const breakdown = Object.fromEntries(
    quotationCategories.map(cat => [
      cat,
      items.filter(x => x.category === cat).reduce((sum, x) => sum + x.amountKobo, 0)
    ])
  );

  return { applicationId, items, breakdown, totalKobo, validUntil: validUntil || null, scopeNote };
}

export function computeOutstandingRequirements(params: {
  requiredDocuments: Array<{ code?: string; label: string; category: string; required?: boolean }>;
  uploadedDocuments: Array<{ category: string; status: string; fileName?: string }>;
  authorityLevelRequired: number;
  representationRequested: boolean;
  authorities: Array<{ level: number; status: string }>;
  instruments: Array<{ instrumentReference: string; title: string; status: string }>;
  quotations: Array<{ quotationNumber: string; status: string }>;
  invoices: Array<{ invoiceNumber: string; balanceKobo: number }>;
  openQueries: Array<{ title: string; dueDate?: string }>;
}): OutstandingRequirementItem[] {
  const items: OutstandingRequirementItem[] = [];

  for (const reqDoc of params.requiredDocuments) {
    if (reqDoc.required === false) continue;
    const matching = params.uploadedDocuments.filter(d => d.category === reqDoc.category);
    const hasAcceptedOrPending = matching.some(
      d => d.status === "approved" || d.status === "pending_review"
    );
    if (!hasAcceptedOrPending) {
      const needsFix = matching.some(
        d => d.status === "rejected" || d.status === "replacement_requested"
      );
      items.push({
        code: `doc_${reqDoc.code || reqDoc.category}`,
        category: "document",
        title: needsFix ? `Replace document: ${reqDoc.label}` : `Upload required document: ${reqDoc.label}`,
        detail: needsFix
          ? "A previous upload was rejected or flagged for replacement. Check staff notes and re-upload."
          : `Upload under category "${reqDoc.category.replaceAll("_", " ")}".`,
        priority: "high"
      });
    }
  }

  if (params.authorityLevelRequired >= 2 || params.representationRequested) {
    const verifiedAuth = params.authorities.some(
      a => a.status === "verified" && Number(a.level || 1) >= Math.max(2, params.authorityLevelRequired)
    );
    if (!verifiedAuth) {
      items.push({
        code: "filing_authority",
        category: "authority",
        title: `Complete Level ${Math.max(2, params.authorityLevelRequired)} filing authority`,
        detail: "Upload a signed authority instrument and submit a filing authority request for desk verification.",
        priority: "high"
      });
    }
  }

  for (const inst of params.instruments) {
    if (inst.status === "awaiting_client_signature") {
      items.push({
        code: `sig_${inst.instrumentReference}`,
        category: "signature",
        title: `Sign instrument: ${inst.title} (${inst.instrumentReference})`,
        detail: "Use the Universal Signature Pad in your workspace to execute this document.",
        priority: "high"
      });
    } else if (inst.status === "awaiting_notarisation") {
      items.push({
        code: `notary_${inst.instrumentReference}`,
        category: "signature",
        title: `Notarisation pending: ${inst.title} (${inst.instrumentReference})`,
        detail: "Upload the notarised copy so staff can complete verification.",
        priority: "medium"
      });
    }
  }

  for (const quote of params.quotations) {
    if (quote.status === "sent") {
      items.push({
        code: `quote_${quote.quotationNumber}`,
        category: "quotation",
        title: `Review quotation ${quote.quotationNumber}`,
        detail: "Accept or decline the itemised fee quotation to proceed.",
        priority: "high"
      });
    }
  }

  for (const inv of params.invoices) {
    if (Number(inv.balanceKobo || 0) > 0) {
      items.push({
        code: `inv_${inv.invoiceNumber}`,
        category: "payment",
        title: `Outstanding invoice balance (${inv.invoiceNumber})`,
        detail: `Balance due: NGN ${(Number(inv.balanceKobo) / 100).toLocaleString("en-NG", { minimumFractionDigits: 2 })}.`,
        priority: "high"
      });
    }
  }

  for (const q of params.openQueries) {
    items.push({
      code: `query_${q.title.slice(0, 20)}`,
      category: "regulatory_query",
      title: `Regulatory query: ${q.title}`,
      detail: q.dueDate ? `Response deadline: ${q.dueDate}` : "Action or supporting details required.",
      priority: "high"
    });
  }

  return items;
}
