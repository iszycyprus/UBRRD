import { useState } from "react";
import { httpsCallable } from "firebase/functions";
import { functions } from "../firebase";

export function FinanceIntegrationPanel({
  onRefresh,
  canEdit
}: {
  onRefresh: () => Promise<void>;
  canEdit: boolean;
}) {
  const [paystackCheck, setPaystackCheck] = useState<any>(null);
  const [quotationId, setQuotationId] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function runPaystackCheck() {
    if (!functions) return;
    setBusy(true);
    setError("");
    try {
      const res = await httpsCallable<{}, any>(functions, "checkPaystackConnectivity")({});
      setPaystackCheck(res.data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not check Paystack connectivity.");
    } finally {
      setBusy(false);
    }
  }

  async function convertQuote() {
    if (!functions || !quotationId.trim()) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await httpsCallable<{ quotationId: string }, { invoiceNumber: string }>(
        functions,
        "convertQuotationToInvoice"
      )({ quotationId: quotationId.trim() });
      setMessage(`Converted quotation to invoice ${res.data.invoiceNumber}.`);
      setQuotationId("");
      await onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Quotation could not be converted.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="review-panel">
      <div className="admin-list-head">
        <div>
          <h2>Paystack Gateway Readiness &amp; Quotation Conversion</h2>
          <p>Verify test/live Paystack secret &amp; callback readiness or convert an accepted quotation into an invoice.</p>
        </div>
        <button type="button" className="btn btn-outline" disabled={busy} onClick={runPaystackCheck}>
          Check Paystack connectivity
        </button>
      </div>
      {error && <div className="alert error">{error}</div>}
      {message && <div className="alert success">{message}</div>}
      {paystackCheck && (
        <div className={`alert ${paystackCheck.reachable ? "success" : "error"}`}>
          Mode: <b>{paystackCheck.mode}</b> · Callback configured:{" "}
          <b>{paystackCheck.callbackConfigured ? "Yes" : "No"}</b> · {paystackCheck.message}
        </div>
      )}
      {canEdit && (
        <div className="queue-tools" style={{ marginTop: 12 }}>
          <input
            value={quotationId}
            onChange={e => setQuotationId(e.target.value)}
            placeholder="Accepted quotation document ID"
          />
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || quotationId.trim().length < 10}
            onClick={convertQuote}
          >
            Convert accepted quotation to invoice
          </button>
        </div>
      )}
    </section>
  );
}
