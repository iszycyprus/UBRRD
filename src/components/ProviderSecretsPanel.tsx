import { useEffect, useState, type FormEvent } from "react";
import { httpsCallable } from "firebase/functions";
import { functions } from "../firebase";

export function ProviderSecretsPanel({ onUpdated }: { onUpdated?: () => void }) {
  const [status, setStatus] = useState<any>(null);
  const [provider, setProvider] = useState<"cloudinary" | "imagekit" | "paystack" | "sendgrid" | "whatsapp" | "sms" | "bankTransfer">("paystack");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  async function loadStatus() {
    if (!functions) return;
    try {
      const res = await httpsCallable<{}, any>(functions, "getProviderSecretsStatus")({});
      setStatus(res.data);
    } catch {
      // Fallback for Firebase Spark plan when Cloud Functions are not deployed
      setStatus({
        cloudinary: { configured: false, cloudName: "Spark-plan fallback", apiKeyMask: "-" },
        paystack: { configured: false, secretKeyMask: "-", callbackUrl: "Spark-plan fallback" },
        sendgrid: { configured: false, apiKeyMask: "-", fromEmail: "Spark-plan fallback" },
        whatsapp: { configured: false, tokenMask: "-", phoneNumberId: "Spark-plan fallback" },
        sms: { configured: false, provider: "termii", apiKeyMask: "-" }
      });
    }
  }

  useEffect(() => {
    void loadStatus();
  }, []);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!functions) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await httpsCallable(functions, "saveProviderSecrets")({ provider, fields });
      setNotice(`Saved ${provider} credentials securely to server-only storage.`);
      setFields({});
      await loadStatus();
      onUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save provider credentials.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="document-review-section">
      <div className="admin-list-head">
        <h2>Live Provider Secret Keys (Server-Only)</h2>
        <span>Super Admin only · Masked status</span>
      </div>
      <p className="muted">
        Keys saved here are stored in a deny-by-default server-only collection (`systemSecrets`) and are never
        exposed back to the browser.
      </p>

      {notice && <p className="success-banner">{notice}</p>}
      {error && <p className="error-banner">{error}</p>}

      {status && (
        <div className="document-review-list">
          <div className="crm-history-row">
            <b>ImageKit</b>
            <span>
              {status.imagekit?.configured ? "Configured" : "Pending"} · Endpoint: {status.imagekit?.urlEndpoint || "-"} · Public Key:{" "}
              {status.imagekit?.publicKeyMask || "-"}
            </span>
          </div>
          <div className="crm-history-row">
            <b>Cloudinary</b>
            <span>
              {status.cloudinary?.configured ? "Configured" : "Pending"} · Cloud: {status.cloudinary?.cloudName || "-"} · Key:{" "}
              {status.cloudinary?.apiKeyMask || "-"}
            </span>
          </div>
          <div className="crm-history-row">
            <b>Paystack</b>
            <span>
              {status.paystack?.configured ? "Configured" : "Pending"} · Secret: {status.paystack?.secretKeyMask || "-"} · Callback:{" "}
              {status.paystack?.callbackUrl || "-"}
            </span>
          </div>
          <div className="crm-history-row">
            <b>SendGrid</b>
            <span>
              {status.sendgrid?.configured ? "Configured" : "Pending"} · Key: {status.sendgrid?.apiKeyMask || "-"} · From:{" "}
              {status.sendgrid?.fromEmail || "-"}
            </span>
          </div>
          <div className="crm-history-row">
            <b>Meta WhatsApp</b>
            <span>
              {status.whatsapp?.configured ? "Configured" : "Pending"} · Token: {status.whatsapp?.tokenMask || "-"} · Phone ID:{" "}
              {status.whatsapp?.phoneNumberId || "-"}
            </span>
          </div>
          <div className="crm-history-row">
            <b>SMS Provider</b>
            <span>
              {status.sms?.configured ? "Configured" : "Pending"} · {status.sms?.provider || "termii"} · Key:{" "}
              {status.sms?.apiKeyMask || "-"}
            </span>
          </div>
        </div>
      )}

      <form className="review-fields" onSubmit={handleSave}>
        <label className="field">
          <span>Provider</span>
          <select
            value={provider}
            onChange={e => {
              setProvider(e.target.value as any);
              setFields({});
            }}
          >
            <option value="paystack">Paystack</option>
            <option value="bankTransfer">Manual Bank Transfer Account</option>
            <option value="imagekit">ImageKit</option>
            <option value="cloudinary">Cloudinary</option>
            <option value="sendgrid">SendGrid (Email)</option>
            <option value="whatsapp">Meta WhatsApp</option>
            <option value="sms">SMS (Termii / Twilio / Webhook)</option>
          </select>
        </label>

        {provider === "paystack" && (
          <>
            <label className="field">
              <span>Paystack Secret Key</span>
              <input
                type="password"
                placeholder="sk_live_..."
                value={fields.secretKey || ""}
                onChange={e => setFields(v => ({ ...v, secretKey: e.target.value }))}
              />
            </label>
            <label className="field">
              <span>Paystack Callback URL</span>
              <input
                placeholder="https://your-domain.com/portal"
                value={fields.callbackUrl || ""}
                onChange={e => setFields(v => ({ ...v, callbackUrl: e.target.value }))}
              />
            </label>
          </>
        )}

        {provider === "bankTransfer" && (
          <>
            <label className="field">
              <span>Bank Name</span>
              <input
                placeholder="e.g. Zenith Bank / GTBank"
                value={fields.bankName || ""}
                onChange={e => setFields(v => ({ ...v, bankName: e.target.value }))}
              />
            </label>
            <label className="field">
              <span>Account Name</span>
              <input
                placeholder="ONE UNIVERSAL MARKETS"
                value={fields.accountName || ""}
                onChange={e => setFields(v => ({ ...v, accountName: e.target.value }))}
              />
            </label>
            <label className="field">
              <span>Account Number</span>
              <input
                placeholder="10-digit NUBAN"
                value={fields.accountNumber || ""}
                onChange={e => setFields(v => ({ ...v, accountNumber: e.target.value }))}
              />
            </label>
          </>
        )}

        {provider === "imagekit" && (
          <>
            <label className="field">
              <span>ImageKit URL Endpoint</span>
              <input
                placeholder="https://ik.imagekit.io/your_id"
                value={fields.urlEndpoint || ""}
                onChange={e => setFields(v => ({ ...v, urlEndpoint: e.target.value }))}
              />
            </label>
            <label className="field">
              <span>Public Key</span>
              <input
                placeholder="public_..."
                value={fields.publicKey || ""}
                onChange={e => setFields(v => ({ ...v, publicKey: e.target.value }))}
              />
            </label>
            <label className="field">
              <span>Private Key</span>
              <input
                type="password"
                placeholder="private_..."
                value={fields.privateKey || ""}
                onChange={e => setFields(v => ({ ...v, privateKey: e.target.value }))}
              />
            </label>
          </>
        )}

        {provider === "cloudinary" && (
          <>
            <label className="field">
              <span>Cloud Name</span>
              <input
                placeholder="my-cloud-name"
                value={fields.cloudName || ""}
                onChange={e => setFields(v => ({ ...v, cloudName: e.target.value }))}
              />
            </label>
            <label className="field">
              <span>API Key</span>
              <input
                type="password"
                value={fields.apiKey || ""}
                onChange={e => setFields(v => ({ ...v, apiKey: e.target.value }))}
              />
            </label>
            <label className="field">
              <span>API Secret</span>
              <input
                type="password"
                value={fields.apiSecret || ""}
                onChange={e => setFields(v => ({ ...v, apiSecret: e.target.value }))}
              />
            </label>
          </>
        )}

        {provider === "sendgrid" && (
          <>
            <label className="field">
              <span>SendGrid API Key</span>
              <input
                type="password"
                placeholder="SG...."
                value={fields.apiKey || ""}
                onChange={e => setFields(v => ({ ...v, apiKey: e.target.value }))}
              />
            </label>
            <label className="field">
              <span>Verified From Email</span>
              <input
                type="email"
                placeholder="desk@oneume.com"
                value={fields.fromEmail || ""}
                onChange={e => setFields(v => ({ ...v, fromEmail: e.target.value }))}
              />
            </label>
          </>
        )}

        {provider === "whatsapp" && (
          <>
            <label className="field">
              <span>Meta WhatsApp Token</span>
              <input
                type="password"
                value={fields.token || ""}
                onChange={e => setFields(v => ({ ...v, token: e.target.value }))}
              />
            </label>
            <label className="field">
              <span>Meta Phone Number ID</span>
              <input
                value={fields.phoneNumberId || ""}
                onChange={e => setFields(v => ({ ...v, phoneNumberId: e.target.value }))}
              />
            </label>
          </>
        )}

        {provider === "sms" && (
          <>
            <label className="field">
              <span>SMS Provider</span>
              <select
                value={fields.provider || "termii"}
                onChange={e => setFields(v => ({ ...v, provider: e.target.value }))}
              >
                <option value="termii">Termii</option>
                <option value="twilio">Twilio</option>
                <option value="webhook">Custom Webhook</option>
              </select>
            </label>
            <label className="field">
              <span>SMS API Key / Token</span>
              <input
                type="password"
                value={fields.apiKey || ""}
                onChange={e => setFields(v => ({ ...v, apiKey: e.target.value }))}
              />
            </label>
            <label className="field">
              <span>Sender ID</span>
              <input
                placeholder="ONEUME"
                value={fields.senderId || ""}
                onChange={e => setFields(v => ({ ...v, senderId: e.target.value }))}
              />
            </label>
          </>
        )}

        <button className="btn btn-primary" disabled={busy}>
          Save {provider} keys
        </button>
      </form>
    </section>
  );
}
