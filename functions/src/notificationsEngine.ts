import { HttpsError } from "firebase-functions/v2/https";

export const smsProviders = ["termii", "twilio", "webhook"] as const;
export type SmsProvider = (typeof smsProviders)[number];

export function sanitizeNotificationPreferencesInput(raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new HttpsError("invalid-argument", "Notification preferences must be an object.");
  }
  const d = raw as Record<string, unknown>;
  const emailEnabled = d.emailEnabled === true;
  const whatsappEnabled = d.whatsappEnabled === true;
  const smsEnabled = d.smsEnabled === true;
  const phone = typeof d.phone === "string" ? d.phone.replace(/[\s()-]/g, "").slice(0, 24) : "";

  if ((whatsappEnabled || smsEnabled) && !/^\+[1-9]\d{7,14}$/.test(phone)) {
    throw new HttpsError(
      "invalid-argument",
      "Enter a mobile number in international format (e.g. +2348012345678) for WhatsApp or SMS updates."
    );
  }

  return {
    emailEnabled,
    whatsappEnabled,
    smsEnabled,
    phone: whatsappEnabled || smsEnabled ? phone : null
  };
}

export function computeRetryBackoffMinutes(retryCount: number): number {
  const safeCount = Math.max(0, Math.floor(retryCount));
  if (safeCount === 0) return 15;
  if (safeCount === 1) return 60;
  return 240;
}

export function buildSmsRequest(params: {
  provider: string;
  apiKey: string;
  senderId: string;
  to: string;
  message: string;
  customWebhookUrl?: string;
}): { url: string; headers: Record<string, string>; body: string } {
  const provider = (params.provider || "termii").trim().toLowerCase();
  const text = params.message.slice(0, 320);

  if (provider === "webhook" && params.customWebhookUrl) {
    return {
      url: params.customWebhookUrl,
      headers: {
        Authorization: `Bearer ${params.apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        to: params.to,
        from: params.senderId || "ONEUME",
        message: text
      })
    };
  }

  if (provider === "twilio") {
    const [accountSid, authToken] = params.apiKey.includes(":")
      ? params.apiKey.split(":", 2)
      : ["", params.apiKey];
    const encodedAuth = Buffer.from(`${accountSid}:${authToken}`).toString("base64");
    const form = new URLSearchParams({
      To: params.to,
      From: params.senderId || "ONEUME",
      Body: text
    });
    return {
      url: `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`,
      headers: {
        Authorization: `Basic ${encodedAuth}`,
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body: form.toString()
    };
  }

  // Default: Termii Nigeria SMS API
  return {
    url: params.customWebhookUrl || "https://api.ng.termii.com/api/sms/send",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      to: params.to.replace(/^\+/, ""),
      from: params.senderId || "ONEUME",
      sms: text,
      type: "plain",
      channel: "generic",
      api_key: params.apiKey
    })
  };
}

export function classifyInvoiceReminder(
  dueDateISO: string | null | undefined,
  balanceKobo: number,
  todayISO = new Date().toISOString().slice(0, 10)
): "overdue" | "due_soon" | "none" {
  if (!dueDateISO || balanceKobo <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(dueDateISO)) return "none";
  const dueMs = new Date(`${dueDateISO}T00:00:00.000Z`).getTime();
  const todayMs = new Date(`${todayISO}T00:00:00.000Z`).getTime();
  const diffDays = Math.floor((dueMs - todayMs) / 86400000);
  if (diffDays < 0) return "overdue";
  if (diffDays <= 3) return "due_soon";
  return "none";
}
