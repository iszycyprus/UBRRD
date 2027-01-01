import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Bot, Send, Sparkles, X, Copy, Check, ArrowRight } from "lucide-react";
import { services as defaultServices, type Service } from "../data/services";

interface AssistantLink {
  label: string;
  to: string;
}

interface AssistantTemplate {
  title: string;
  description: string;
  content: string;
  applyTo?: string;
}

interface ChatMessage {
  id: string;
  sender: "super" | "user";
  text: string;
  links?: AssistantLink[];
  templates?: AssistantTemplate[];
}

const QUICK_PROMPTS = [
  "Guide me through CAC registration",
  "Show me templates",
  "Where do I track my request?",
  "How do I register a trademark?"
];

const TEMPLATES: AssistantTemplate[] = [
  {
    title: "CAC Business / Company Intake Checklist",
    description: "Standard details needed before starting a CAC Business Name or LLC application.",
    applyTo: "/apply/cac",
    content:
      "Proposed Name 1:\nProposed Name 2:\nBusiness Nature / Objects:\nRegistered Address:\nProprietor / Directors (Full Name, Email, Phone, NIN/ID):\nShareholding Split (%):"
  },
  {
    title: "IPO Nigeria Trademark Brief",
    description: "Prepare your mark name, Nice class, and owner details before filing.",
    applyTo: "/apply/trademark",
    content:
      "Trademark / Brand Name:\nLogo / Device Description (if applicable):\nNice Class (1-45):\nGoods / Services Description:\nApplicant / Owner Name & Address:"
  },
  {
    title: "NAFDAC / SON Product Compliance Brief",
    description: "Product dossier summary for NAFDAC or SONCAP/MANCAP readiness.",
    applyTo: "/apply/nafdac",
    content:
      "Product Name & Brand:\nManufacturer Name & Country:\nProduct Category (Food / Cosmetics / Drugs / Industrial):\nPackaging & Net Weight:\nAvailable Lab / Free Sale Certificates:"
  },
  {
    title: "Authorisation / Power of Attorney Note",
    description: "Standard instruction note for signing and filing authorisation.",
    applyTo: "/portal",
    content:
      "I authorise ONE UNIVERSAL MARKETS (independent private regulatory support desk) to prepare and submit administrative documentation for [Service Name] on behalf of [Business Name]."
  }
];

function findMatchingService(query: string): Service | undefined {
  const q = query.toLowerCase();
  return defaultServices.find(
    s =>
      q.includes(s.id.toLowerCase()) ||
      q.includes(s.acronym.toLowerCase()) ||
      q.includes(s.title.toLowerCase()) ||
      q.includes(s.authority.toLowerCase())
  );
}

function buildSuperReply(input: string): Omit<ChatMessage, "id" | "sender"> {
  const q = input.toLowerCase().trim();

  if (q.includes("template")) {
    return {
      text: "Here are ready-to-use registration & compliance templates. Copy any template below or jump directly to its application form:",
      templates: TEMPLATES,
      links: [
        { label: "Browse all services", to: "/#services" },
        { label: "Open Client Portal", to: "/portal" }
      ]
    };
  }

  if (q.includes("track") || q.includes("status")) {
    return {
      text: "You can check your application status using your tracking reference on the Track Request page, or sign in to the Client Portal for messages, quotations, and signed documents.",
      links: [
        { label: "Track Request", to: "/track" },
        { label: "Client Portal", to: "/portal" }
      ]
    };
  }

  if (q.includes("admin") || q.includes("staff") || q.includes("secret") || q.includes("team")) {
    return {
      text: "Staff and administrators can sign in at the Team Login portal. Super Admins can also manage live provider keys and launch readiness in Security & QA.",
      links: [
        { label: "Team Login (/admin)", to: "/admin" },
        { label: "Security & QA (/security-qa)", to: "/security-qa" }
      ]
    };
  }

  const matched = findMatchingService(q);
  if (matched) {
    const docs = matched.requiredDocuments
      .slice(0, 4)
      .map(d => (typeof d === "string" ? d : d.label))
      .join(", ");
    const stages = matched.workflowStages.join(" -> ");
    return {
      text: `${matched.title} (${matched.acronym}) — Authority: ${matched.authority}.\n\n• Overview: ${matched.summary}\n• Required documents: ${docs}\n• Workflow: ${stages}\n\nNote: ONE UNIVERSAL MARKETS is an independent private support desk, not a government agency, and statutory approvals remain with ${matched.authority}.`,
      links: [
        { label: `Start ${matched.acronym} Application`, to: `/apply/${matched.id}` },
        { label: "Client Portal", to: "/portal" }
      ]
    };
  }

  return {
    text: "Hi, I'm Super! I can guide you through any of our 18 regulatory registrations (CAC, NAFDAC, SON, SCUML, IPO Nigeria, Tax, NEPC, etc.), share intake templates, or take you straight to the right page.",
    links: [
      { label: "Explore Services", to: "/#services" },
      { label: "Track Request", to: "/track" },
      { label: "Client Portal", to: "/portal" },
      { label: "Team Login", to: "/admin" }
    ]
  };
}

export function SuperAssistant() {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [copiedTitle, setCopiedTitle] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      sender: "super",
      text: "Hi! I'm Super, your ONE UME registration assistant. Ask me about any registration (CAC, NAFDAC, Trademark, SON, Tax), request templates, or ask for a direct link.",
      links: [
        { label: "Client Portal", to: "/portal" },
        { label: "Track Request", to: "/track" }
      ]
    }
  ]);

  function sendMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed) return;
    const userMsg: ChatMessage = { id: `u-${Date.now()}`, sender: "user", text: trimmed };
    const reply = buildSuperReply(trimmed);
    const superMsg: ChatMessage = { id: `s-${Date.now() + 1}`, sender: "super", ...reply };
    setMessages(prev => [...prev, userMsg, superMsg]);
    setInput("");
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    sendMessage(input);
  }

  async function copyTemplate(tpl: AssistantTemplate) {
    try {
      await navigator.clipboard.writeText(tpl.content);
      setCopiedTitle(tpl.title);
      setTimeout(() => setCopiedTitle(""), 2000);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  }

  return (
    <div style={{ position: "fixed", bottom: "20px", right: "20px", zIndex: 9999 }}>
      {!open ? (
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setOpen(true)}
          aria-label="Open Super AI Assistant"
          style={{
            borderRadius: "999px",
            padding: "12px 18px",
            display: "flex",
            alignItems: "center",
            gap: "8px",
            boxShadow: "0 10px 25px rgba(0,0,0,0.2)"
          }}
        >
          <Sparkles size={18} />
          <span>Ask Super</span>
        </button>
      ) : (
        <div
          style={{
            width: "min(380px, calc(100vw - 32px))",
            height: "min(540px, calc(100vh - 48px))",
            background: "#ffffff",
            border: "1px solid #e2e8f0",
            borderRadius: "16px",
            boxShadow: "0 18px 40px rgba(15,23,42,0.22)",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden"
          }}
        >
          <div
            style={{
              background: "#0f172a",
              color: "#ffffff",
              padding: "12px 16px",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between"
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <Bot size={18} />
              <div>
                <div style={{ fontWeight: 700, fontSize: "14px" }}>Super · ONE UME AI</div>
                <div style={{ fontSize: "11px", opacity: 0.8 }}>Registration &amp; Navigation Guide</div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close Super AI Assistant"
              style={{ background: "transparent", border: "none", color: "#fff", cursor: "pointer" }}
            >
              <X size={18} />
            </button>
          </div>

          <div style={{ flex: 1, overflowY: "auto", padding: "12px", display: "flex", flexDirection: "column", gap: "10px" }}>
            {messages.map(m => (
              <div
                key={m.id}
                style={{
                  alignSelf: m.sender === "user" ? "flex-end" : "flex-start",
                  maxWidth: "88%",
                  background: m.sender === "user" ? "#0f172a" : "#f1f5f9",
                  color: m.sender === "user" ? "#ffffff" : "#0f172a",
                  padding: "10px 12px",
                  borderRadius: "12px",
                  fontSize: "13px",
                  whiteSpace: "pre-line"
                }}
              >
                <div>{m.text}</div>

                {m.links && m.links.length > 0 && (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginTop: "8px" }}>
                    {m.links.map(l => (
                      <Link
                        key={l.to + l.label}
                        to={l.to}
                        onClick={() => setOpen(false)}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "4px",
                          fontSize: "12px",
                          padding: "4px 8px",
                          borderRadius: "6px",
                          background: "#ffffff",
                          color: "#0f172a",
                          border: "1px solid #cbd5e1",
                          textDecoration: "none",
                          fontWeight: 600
                        }}
                      >
                        <span>{l.label}</span>
                        <ArrowRight size={12} />
                      </Link>
                    ))}
                  </div>
                )}

                {m.templates && m.templates.length > 0 && (
                  <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginTop: "8px" }}>
                    {m.templates.map(t => (
                      <div
                        key={t.title}
                        style={{
                          background: "#ffffff",
                          border: "1px solid #cbd5e1",
                          borderRadius: "8px",
                          padding: "8px",
                          fontSize: "12px"
                        }}
                      >
                        <div style={{ fontWeight: 700 }}>{t.title}</div>
                        <div style={{ color: "#475569", marginBottom: "6px" }}>{t.description}</div>
                        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                          <button
                            type="button"
                            onClick={() => void copyTemplate(t)}
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "4px",
                              fontSize: "11px",
                              padding: "4px 8px",
                              borderRadius: "6px",
                              border: "1px solid #cbd5e1",
                              background: "#f8fafc",
                              cursor: "pointer"
                            }}
                          >
                            {copiedTitle === t.title ? <Check size={12} /> : <Copy size={12} />}
                            <span>{copiedTitle === t.title ? "Copied" : "Copy template"}</span>
                          </button>
                          {t.applyTo && (
                            <Link
                              to={t.applyTo}
                              onClick={() => setOpen(false)}
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: "4px",
                                fontSize: "11px",
                                padding: "4px 8px",
                                borderRadius: "6px",
                                background: "#0f172a",
                                color: "#ffffff",
                                textDecoration: "none"
                              }}
                            >
                              <span>Use form</span>
                              <ArrowRight size={11} />
                            </Link>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>

          <div style={{ padding: "6px 12px", display: "flex", gap: "6px", overflowX: "auto", borderTop: "1px solid #e2e8f0" }}>
            {QUICK_PROMPTS.map(p => (
              <button
                key={p}
                type="button"
                onClick={() => sendMessage(p)}
                style={{
                  whiteSpace: "nowrap",
                  fontSize: "11px",
                  padding: "4px 8px",
                  borderRadius: "999px",
                  border: "1px solid #cbd5e1",
                  background: "#f8fafc",
                  cursor: "pointer"
                }}
              >
                {p}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} style={{ display: "flex", gap: "6px", padding: "10px 12px", borderTop: "1px solid #e2e8f0" }}>
            <input
              value={input}
              onChange={e => setInput(e.target.value)}
              placeholder="Ask Super anything..."
              style={{
                flex: 1,
                padding: "8px 10px",
                borderRadius: "8px",
                border: "1px solid #cbd5e1",
                fontSize: "13px"
              }}
            />
            <button type="submit" className="btn btn-primary" aria-label="Send to Super" style={{ padding: "8px 12px" }}>
              <Send size={15} />
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
