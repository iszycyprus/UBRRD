import { useEffect, useState } from "react";
import { Compass, X, ArrowRight, CheckCircle2 } from "lucide-react";

interface TourStep {
  title: string;
  description: string;
}

const PLATFORM_TOUR_STEPS: TourStep[] = [
  {
    title: "1. Admin & Operations Desk (/admin, /operations)",
    description: "Review incoming client applications, assign tasks, and monitor cross-department SLAs."
  },
  {
    title: "2. Service Catalogue & Pricing (/catalog)",
    description: "Super Admins & Ops Managers configure services, required documents, and Registration + Service Fee pricing."
  },
  {
    title: "3. IP Desk & Regulatory Filings (/ip, /filings)",
    description: "Manage IPO Nigeria trademarks, Nice Classification, patents, and 13 dedicated regulatory workflows."
  },
  {
    title: "4. Universal Signing & Finance (/signing, /finance)",
    description: "Execute signed PDF instruments with SHA-256 evidence and verify Paystack or Manual Bank Transfer payments."
  },
  {
    title: "5. Security, Privacy & Launch QA (/security-qa)",
    description: "Manage NDPA privacy requests, live provider keys, QA drills, and production launch acceptance."
  }
];

const OPERATION_TOURS: Record<string, { title: string; steps: TourStep[] }> = {
  "security-qa": {
    title: "First-Time Operation Guide: Security, Privacy & Launch QA",
    steps: [
      {
        title: "NDPA Privacy Requests",
        description: "Review client data export or anonymisation requests and record lawful retention decisions."
      },
      {
        title: "Live Provider Secrets",
        description: "Super Admins can save Paystack, ImageKit, Cloudinary, SendGrid, WhatsApp, SMS, and Bank Transfer details."
      },
      {
        title: "QA Drills & Launch Acceptance",
        description: "Log backup/restore drills, App Check verification, and final staging/production launch sign-off."
      }
    ]
  }
};

export function StaffTourModal({
  operationKey,
  enabled
}: {
  operationKey: string;
  enabled: boolean;
}) {
  const [mode, setMode] = useState<"platform" | "operation" | null>(null);
  const [stepIndex, setStepIndex] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    const platformSeen = localStorage.getItem("oneume_staff_platform_tour_seen");
    const opSeen = localStorage.getItem(`oneume_staff_op_tour_${operationKey}`);
    if (!platformSeen) {
      setMode("platform");
      setStepIndex(0);
    } else if (!opSeen && OPERATION_TOURS[operationKey]) {
      setMode("operation");
      setStepIndex(0);
    }
  }, [enabled, operationKey]);

  function closeTour() {
    if (mode === "platform") {
      localStorage.setItem("oneume_staff_platform_tour_seen", "1");
      const opSeen = localStorage.getItem(`oneume_staff_op_tour_${operationKey}`);
      if (!opSeen && OPERATION_TOURS[operationKey]) {
        setMode("operation");
        setStepIndex(0);
        return;
      }
    } else if (mode === "operation") {
      localStorage.setItem(`oneume_staff_op_tour_${operationKey}`, "1");
    }
    setMode(null);
  }

  if (!enabled || !mode) {
    return enabled ? (
      <button
        type="button"
        className="btn btn-outline"
        onClick={() => {
          setMode("platform");
          setStepIndex(0);
        }}
        style={{ marginBottom: "12px", display: "inline-flex", alignItems: "center", gap: "6px" }}
      >
        <Compass size={15} />
        <span>Replay Staff Platform Tour</span>
      </button>
    ) : null;
  }

  const steps = mode === "platform" ? PLATFORM_TOUR_STEPS : OPERATION_TOURS[operationKey]?.steps || [];
  const current = steps[stepIndex];
  const isLast = stepIndex >= steps.length - 1;

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(15, 23, 42, 0.55)",
        zIndex: 9998,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "16px"
      }}
    >
      <div
        style={{
          width: "min(480px, 100%)",
          background: "#ffffff",
          borderRadius: "14px",
          padding: "20px",
          boxShadow: "0 20px 45px rgba(15,23,42,0.28)"
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" }}>
          <strong style={{ fontSize: "15px" }}>
            {mode === "platform"
              ? "Welcome to ONE UME Staff Platform Tour"
              : OPERATION_TOURS[operationKey]?.title}
          </strong>
          <button type="button" onClick={closeTour} style={{ background: "transparent", border: "none", cursor: "pointer" }}>
            <X size={18} />
          </button>
        </div>

        {current && (
          <div style={{ background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: "10px", padding: "14px", marginBottom: "14px" }}>
            <div style={{ fontWeight: 700, marginBottom: "6px" }}>{current.title}</div>
            <div style={{ fontSize: "13px", color: "#334155" }}>{current.description}</div>
          </div>
        )}

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ fontSize: "12px", color: "#64748b" }}>
            Step {stepIndex + 1} of {steps.length}
          </span>
          <div style={{ display: "flex", gap: "8px" }}>
            <button type="button" className="btn btn-outline" onClick={closeTour}>
              Skip
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => (isLast ? closeTour() : setStepIndex(i => i + 1))}
              style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}
            >
              <span>{isLast ? "Finish" : "Next"}</span>
              {isLast ? <CheckCircle2 size={15} /> : <ArrowRight size={15} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
