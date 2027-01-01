import { createHash } from "node:crypto";
import { HttpsError } from "firebase-functions/v2/https";

export type StrokePoint = { x: number; y: number };
export type SignatureStrokes = StrokePoint[][];

export const instrumentTypes = [
  "letter_of_authorisation",
  "special_power_of_attorney",
  "regulatory_agent_appointment",
  "ip_authorisation_form_1",
  "client_service_engagement",
  "statutory_declaration"
] as const;
export type InstrumentType = (typeof instrumentTypes)[number];

export const instrumentStatuses = [
  "awaiting_client_signature",
  "awaiting_countersignature",
  "awaiting_notarisation",
  "executed",
  "revoked"
] as const;
export type InstrumentStatus = (typeof instrumentStatuses)[number];

export function sha256Hex(input: string | Buffer): string {
  return createHash("sha256").update(input).digest("hex");
}

export function sanitizeStrokes(raw: unknown, label = "Signature"): SignatureStrokes {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 150) {
    throw new HttpsError("invalid-argument", `${label} strokes are required.`);
  }
  const normalized: SignatureStrokes = [];
  let totalPoints = 0;
  for (const stroke of raw) {
    if (!Array.isArray(stroke) || stroke.length < 1 || stroke.length > 600) {
      throw new HttpsError("invalid-argument", `${label} stroke path is invalid.`);
    }
    const pts: StrokePoint[] = [];
    for (const pt of stroke) {
      if (!pt || typeof pt !== "object") throw new HttpsError("invalid-argument", `${label} point is invalid.`);
      const x = Number((pt as Record<string, unknown>).x);
      const y = Number((pt as Record<string, unknown>).y);
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) {
        throw new HttpsError("invalid-argument", `${label} coordinates must be normalized between 0 and 1.`);
      }
      pts.push({ x: Math.round(x * 10000) / 10000, y: Math.round(y * 10000) / 10000 });
      totalPoints++;
      if (totalPoints > 6000) {
        throw new HttpsError("invalid-argument", `${label} exceeds maximum complexity.`);
      }
    }
    normalized.push(pts);
  }
  return normalized;
}

export function computeEvidenceChainHash(parts: {
  documentBodyHash: string;
  clientEmail: string;
  signerName: string;
  clientSignatureHash: string;
  signedAtISO: string;
  witnessSignatureHash?: string | null;
  countersignatureHash?: string | null;
}): string {
  const canonical = JSON.stringify({
    documentBodyHash: parts.documentBodyHash,
    clientEmail: parts.clientEmail,
    signerName: parts.signerName,
    clientSignatureHash: parts.clientSignatureHash,
    signedAtISO: parts.signedAtISO,
    witnessSignatureHash: parts.witnessSignatureHash || null,
    countersignatureHash: parts.countersignatureHash || null
  });
  return sha256Hex(canonical);
}

export function buildInstrumentDocument(params: {
  instrumentType: InstrumentType;
  applicationReference: string;
  serviceTitle: string;
  authority: string;
  authorityLevel: 1 | 2 | 3;
  clientName: string;
  businessName: string;
  clientEmail: string;
  agentName?: string;
  agentRegistrationNumber?: string;
  customClause?: string;
}): { title: string; bodyText: string; documentBodyHash: string } {
  const titleMap: Record<InstrumentType, string> = {
    letter_of_authorisation: "Letter of Authorisation (Administrative & Coordination)",
    special_power_of_attorney: "Special Power of Attorney (Transaction-Specific)",
    regulatory_agent_appointment: "Regulatory Agent Appointment & Filing Instruction",
    ip_authorisation_form_1: "IPO Nigeria Authorisation of Agent (Form 1 Instruction)",
    client_service_engagement: "Independent Service Engagement & Fee Acknowledgement",
    statutory_declaration: "Applicant Declaration & Accuracy Confirmation"
  };
  const title = titleMap[params.instrumentType];
  const lines = [
    `ONE UNIVERSAL MARKETS — BUSINESS REGISTRATION & REGULATION DESK`,
    `INSTRUMENT: ${title.toUpperCase()}`,
    `Application Reference: ${params.applicationReference}`,
    `Service: ${params.serviceTitle}`,
    `Relevant Authority: ${params.authority}`,
    `Authority Level: Level ${params.authorityLevel}`,
    ``,
    `1. GRANTOR / CLIENT DETAILS`,
    `Name / Authorised Representative: ${params.clientName}`,
    `Business / Organisation: ${params.businessName || params.clientName}`,
    `Verified Contact Email: ${params.clientEmail}`,
    ``,
    `2. SCOPE OF INSTRUCTION`,
    params.instrumentType === "special_power_of_attorney"
      ? `The Grantor hereby authorises the designated representative${params.agentName ? ` (${params.agentName}, Reg: ${params.agentRegistrationNumber || "On file"})` : ""} strictly for the transaction referenced above (${params.applicationReference} — ${params.serviceTitle}) before ${params.authority}, subject to applicable statutory and regulatory requirements.`
      : params.instrumentType === "ip_authorisation_form_1"
      ? `The Applicant hereby instructs and authorises the eligible accredited IP agent/counsel${params.agentName ? ` (${params.agentName}, Reg: ${params.agentRegistrationNumber || "On file"})` : ""} to prepare, search, file and prosecute the specified intellectual property matter before the Commercial Law Department (IPO Nigeria) for application ${params.applicationReference}.`
      : params.instrumentType === "regulatory_agent_appointment"
      ? `The Client appoints the named accredited representative${params.agentName ? ` (${params.agentName}, Reg: ${params.agentRegistrationNumber || "On file"})` : ""} solely for ${params.serviceTitle} (${params.applicationReference}) in accordance with prescribed regulatory agent rules.`
      : `The Client instructs ONE UNIVERSAL MARKETS to provide independent documentation support, preparation and administrative coordination for ${params.serviceTitle} (${params.applicationReference}).`,
    ...(params.customClause ? [``, `3. SPECIFIC TRANSACTION TERMS`, params.customClause] : []),
    ``,
    `4. REGULATORY & LEGAL SAFEGUARDS`,
    `- ONE UNIVERSAL MARKETS is an independent private business service provider, NOT a government agency, statutory regulator or official agent by default.`,
    `- Statutory approvals, examinations, certificates and processing timelines remain solely within the authority of ${params.authority}.`,
    `- This electronic execution record documents consent and cryptographic integrity; where wet-ink execution, physical witnesses or notarisation before a Notary Public / Commissioner for Oaths is prescribed by law or regulator rules, execution is not complete until the notarised instrument is verified.`
  ];
  const bodyText = lines.join("\n");
  return { title, bodyText, documentBodyHash: sha256Hex(bodyText) };
}

function toPdfAscii(text: string): string {
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u20A6/g, "NGN ")
    .replace(/\u2022/g, "*")
    .replace(/[^\x20-\x7E]/g, " ");
}

function escapePdfText(text: string): string {
  return toPdfAscii(text)
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

function wrapText(text: string, maxChars = 88): string[] {
  const out: string[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = toPdfAscii(rawLine);
    if (!line.trim()) {
      out.push("");
      continue;
    }
    const words = line.split(/\s+/);
    let current = "";
    for (const word of words) {
      if (!current) {
        current = word;
      } else if (current.length + 1 + word.length <= maxChars) {
        current += ` ${word}`;
      } else {
        out.push(current);
        current = word;
      }
    }
    if (current) out.push(current);
  }
  return out;
}

function drawSignatureBoxOps(params: {
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
  signerName: string;
  timestamp: string;
  digest: string;
  strokes?: SignatureStrokes | null;
}): string[] {
  const ops: string[] = [];
  const { x, y, width, height, strokes } = params;
  ops.push("q");
  ops.push("0.82 0.85 0.90 RG 0.8 w");
  ops.push(`${x} ${y} ${width} ${height} re S`);

  ops.push("BT /F2 9 Tf 0.09 0.16 0.26 rg");
  ops.push(`1 0 0 1 ${x + 10} ${y + height - 15} Tm (${escapePdfText(params.label)}) Tj ET`);

  if (strokes && strokes.length > 0) {
    const padX = x + 12;
    const padY = y + 30;
    const boxW = width - 24;
    const boxH = height - 52;
    ops.push("0.09 0.16 0.26 RG 1.4 w 1 J 1 j");
    for (const stroke of strokes) {
      if (stroke.length === 1) {
        const px = (padX + stroke[0].x * boxW).toFixed(2);
        const py = (padY + (1 - stroke[0].y) * boxH).toFixed(2);
        ops.push(`${px} ${py} m ${(Number(px) + 0.5).toFixed(2)} ${py} l S`);
      } else {
        stroke.forEach((pt, idx) => {
          const px = (padX + pt.x * boxW).toFixed(2);
          const py = (padY + (1 - pt.y) * boxH).toFixed(2);
          ops.push(`${px} ${py} ${idx === 0 ? "m" : "l"}`);
        });
        ops.push("S");
      }
    }
  }

  ops.push("BT /F1 8 Tf 0.30 0.36 0.45 rg");
  ops.push(`1 0 0 1 ${x + 10} ${y + 18} Tm (${escapePdfText(`Signed by: ${params.signerName} | ${params.timestamp}`)}) Tj ET`);
  ops.push(`BT /F1 7 Tf 0.45 0.50 0.58 rg 1 0 0 1 ${x + 10} ${y + 8} Tm (${escapePdfText(`SHA-256: ${params.digest.slice(0, 44)}...`)}) Tj ET`);
  ops.push("Q");
  return ops;
}

export type SignedPdfInput = {
  instrumentReference: string;
  title: string;
  status: string;
  bodyText: string;
  documentBodyHash: string;
  evidenceHash: string;
  clientSigner?: { name: string; email: string; signedAt: string; hash: string; strokes: SignatureStrokes } | null;
  witnessSigner?: { name: string; email: string; relationship?: string; signedAt: string; hash: string; strokes: SignatureStrokes } | null;
  countersigner?: { name: string; roleTitle: string; signedAt: string; hash: string; strokes: SignatureStrokes } | null;
  notarisation?: { required: boolean; status: string; notaryName?: string; notaryLicenseNumber?: string; notarisedDate?: string } | null;
};

export function generateSignedPdfBuffer(input: SignedPdfInput): { buffer: Buffer; pdfSha256: string } {
  const pageWidth = 595;
  const pageHeight = 842;
  const marginX = 48;
  const pagesOps: string[][] = [[]];
  let pageIdx = 0;
  let cursorY = 790;

  const pushOp = (op: string) => {
    pagesOps[pageIdx].push(op);
  };
  const newPage = () => {
    pagesOps.push([]);
    pageIdx++;
    cursorY = 790;
  };
  const ensureSpace = (needed: number) => {
    if (cursorY - needed < 56) newPage();
  };

  // Header banner
  pushOp("q 0.08 0.14 0.24 rg 48 776 499 36 re f Q");
  pushOp(`BT /F2 11 Tf 0.90 0.74 0.45 rg 1 0 0 1 60 796 Tm (${escapePdfText("ONE UNIVERSAL MARKETS — SIGNED LEGAL EXECUTION RECORD")}) Tj ET`);
  pushOp(`BT /F1 8 Tf 0.85 0.88 0.94 rg 1 0 0 1 60 783 Tm (${escapePdfText(`Ref: ${input.instrumentReference} | Status: ${input.status.toUpperCase()}`)}) Tj ET`);
  cursorY = 752;

  pushOp(`BT /F2 13 Tf 0.09 0.16 0.26 rg 1 0 0 1 ${marginX} ${cursorY} Tm (${escapePdfText(input.title)}) Tj ET`);
  cursorY -= 22;

  const lines = wrapText(input.bodyText, 90);
  for (const line of lines) {
    ensureSpace(16);
    if (line === "") {
      cursorY -= 8;
      continue;
    }
    const isHeading = /^[0-9]+\.\s+[A-Z]/.test(line) || line.startsWith("ONE UNIVERSAL MARKETS");
    pushOp(
      `BT ${isHeading ? "/F2 9.5" : "/F1 9.5"} Tf 0.15 0.20 0.28 rg 1 0 0 1 ${marginX} ${cursorY} Tm (${escapePdfText(line)}) Tj ET`
    );
    cursorY -= 13;
  }

  cursorY -= 14;
  ensureSpace(120);
  pushOp(`BT /F2 10.5 Tf 0.09 0.16 0.26 rg 1 0 0 1 ${marginX} ${cursorY} Tm (EXECUTION SIGNATURES & CRYPTOGRAPHIC EVIDENCE) Tj ET`);
  cursorY -= 14;

  if (input.clientSigner) {
    ensureSpace(115);
    const boxY = cursorY - 102;
    drawSignatureBoxOps({
      x: marginX,
      y: boxY,
      width: 242,
      height: 100,
      label: `PRIMARY SIGNER (${input.clientSigner.email})`,
      signerName: input.clientSigner.name,
      timestamp: input.clientSigner.signedAt,
      digest: input.clientSigner.hash,
      strokes: input.clientSigner.strokes
    }).forEach(pushOp);

    if (input.witnessSigner) {
      drawSignatureBoxOps({
        x: marginX + 257,
        y: boxY,
        width: 242,
        height: 100,
        label: `WITNESS (${input.witnessSigner.relationship || input.witnessSigner.email})`,
        signerName: input.witnessSigner.name,
        timestamp: input.witnessSigner.signedAt,
        digest: input.witnessSigner.hash,
        strokes: input.witnessSigner.strokes
      }).forEach(pushOp);
    }
    cursorY = boxY - 14;
  }

  if (input.countersigner) {
    ensureSpace(115);
    const boxY = cursorY - 102;
    drawSignatureBoxOps({
      x: marginX,
      y: boxY,
      width: 499,
      height: 100,
      label: `COUNTERSIGNATURE (${input.countersigner.roleTitle})`,
      signerName: input.countersigner.name,
      timestamp: input.countersigner.signedAt,
      digest: input.countersigner.hash,
      strokes: input.countersigner.strokes
    }).forEach(pushOp);
    cursorY = boxY - 14;
  }

  if (input.notarisation?.required) {
    ensureSpace(48);
    pushOp(
      `BT /F2 9 Tf 0.09 0.16 0.26 rg 1 0 0 1 ${marginX} ${cursorY} Tm (${escapePdfText(
        `NOTARISATION: ${input.notarisation.status.toUpperCase()}${
          input.notarisation.notaryName
            ? ` | Notary: ${input.notarisation.notaryName} (${input.notarisation.notaryLicenseNumber || "Reg on file"}) on ${input.notarisation.notarisedDate || ""}`
            : ""
        }`
      )}) Tj ET`
    );
    cursorY -= 16;
  }

  ensureSpace(46);
  pushOp("q 0.85 0.88 0.92 RG 0.6 w 48 " + (cursorY - 2) + " m 547 " + (cursorY - 2) + " l S Q");
  cursorY -= 14;
  pushOp(
    `BT /F1 7.5 Tf 0.35 0.40 0.48 rg 1 0 0 1 ${marginX} ${cursorY} Tm (${escapePdfText(
      `Document Body SHA-256: ${input.documentBodyHash}`
    )}) Tj ET`
  );
  cursorY -= 11;
  pushOp(
    `BT /F1 7.5 Tf 0.35 0.40 0.48 rg 1 0 0 1 ${marginX} ${cursorY} Tm (${escapePdfText(
      `Evidence Chain SHA-256: ${input.evidenceHash}`
    )}) Tj ET`
  );

  // Assemble PDF objects
  const objects: string[] = [];
  const addObj = (body: string) => {
    objects.push(body);
    return objects.length;
  };

  const fontRegularId = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const fontBoldId = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>");
  const pagesObjId = addObj(""); // placeholder

  const pageIds: number[] = [];
  for (const ops of pagesOps) {
    const stream = ops.join("\n");
    const streamLen = Buffer.byteLength(stream, "latin1");
    const contentId = addObj(`<< /Length ${streamLen} >>\nstream\n${stream}\nendstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesObjId} 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  }
  objects[pagesObjId - 1] = `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;
  const catalogId = addObj(`<< /Type /Catalog /Pages ${pagesObjId} 0 R >>`);

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  const buffer = Buffer.from(pdf, "latin1");
  return { buffer, pdfSha256: sha256Hex(buffer) };
}
