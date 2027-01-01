import { useEffect, useState, type FormEvent } from "react";
import { httpsCallable } from "firebase/functions";
import { functions } from "../firebase";
import { services as defaultServices } from "../data/services";

const roleMatrix = [
  {
    role: "super_admin",
    scope: "Full platform governance",
    permissions: "Staff provisioning, catalogue publish, agent registry, workflow rules, finance, IP, signing, audit logs"
  },
  {
    role: "desk_manager",
    scope: "Operational leadership",
    permissions: "Catalogue publish, agent registry, workflow rules, task & lead assignment, filing review, reports"
  },
  {
    role: "registration_officer",
    scope: "Case & regulatory execution",
    permissions: "Application intake review, regulatory filings, IP desk, client messaging, quotations, signing countersignature"
  },
  {
    role: "document_reviewer",
    scope: "Document verification",
    permissions: "Client document approval/rejection, private downloads, client messaging"
  },
  {
    role: "finance_officer",
    scope: "Billing & settlements",
    permissions: "Invoices, quotations, expenses, Paystack reconciliation & refunds, financial reports"
  },
  {
    role: "auditor",
    scope: "Read-only compliance oversight",
    permissions: "Read-only access to applications, documents, audit logs, finance reports, operational reports"
  }
];

export function AdminOperationsEnhancements() {
  const [rules, setRules] = useState<any[]>([]);
  const [staff, setStaff] = useState<any[]>([]);
  const [report, setReport] = useState<any>(null);
  const [ruleForm, setRuleForm] = useState({
    id: "",
    name: "",
    active: true,
    triggerEvent: "application_submitted",
    serviceId: "*",
    targetDepartment: "Registration",
    assignmentMode: "least_loaded_in_department",
    assigneeUid: "",
    taskTitleTemplate: "Review {{reference}} ({{serviceTitle}})",
    taskPriority: "medium",
    slaDays: 2
  });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  async function loadAdminData() {
    if (!functions) return;
    try {
      const [rulesRes, reportRes] = await Promise.all([
        httpsCallable<{}, { role: string; rules: any[]; staff: any[] }>(
          functions,
          "listWorkflowRules"
        )({}),
        httpsCallable<{}, any>(functions, "getAdminOperationalReport")({})
      ]);
      setRules(rulesRes.data.rules || []);
      setStaff(rulesRes.data.staff || []);
      setReport(reportRes.data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load administrative analytics.");
    }
  }

  useEffect(() => {
    loadAdminData();
  }, []);

  async function saveRule(e: FormEvent) {
    e.preventDefault();
    if (!functions) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await httpsCallable(functions, "saveWorkflowRule")(ruleForm);
      setNotice(`Workflow rule "${ruleForm.name}" saved.`);
      setRuleForm({
        id: "",
        name: "",
        active: true,
        triggerEvent: "application_submitted",
        serviceId: "*",
        targetDepartment: "Registration",
        assignmentMode: "least_loaded_in_department",
        assigneeUid: "",
        taskTitleTemplate: "Review {{reference}} ({{serviceTitle}})",
        taskPriority: "medium",
        slaDays: 2
      });
      await loadAdminData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save workflow rule.");
    } finally {
      setBusy(false);
    }
  }

  function exportOperationalCsv() {
    if (!report) return;
    const rows: string[][] = [
      ["Section", "Key", "Metric 1", "Metric 2", "Metric 3"],
      ["Applications", "Total", String(report.applications?.total || 0), "Unassigned", String(report.applications?.unassigned || 0)],
      ["Leads", "Total", String(report.leadAnalytics?.total || 0), "Converted", String(report.leadAnalytics?.converted || 0)],
      ["Leads", "Conversion Rate %", String(report.leadAnalytics?.conversionRatePct || 0), "Unassigned", String(report.leadAnalytics?.unassigned || 0)],
      ["Agents", "Verified", String(report.agentHealth?.verified || 0), "Pending", String(report.agentHealth?.pending || 0)]
    ];
    for (const [dept, stats] of Object.entries<any>(report.departments || {})) {
      rows.push(["Department SLA", dept, `Open: ${stats.open}`, `Overdue: ${stats.overdue}`, `Completed: ${stats.completed}`]);
    }
    const csv = "\uFEFF" + rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `one-ume-operational-report-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <>
      {error && <div className="alert error">{error}</div>}
      {notice && <div className="alert success">{notice}</div>}

      <section className="document-review-section">
        <div className="admin-list-head">
          <div>
            <h2>Workflow Auto-Assignment Rules &amp; Triggers</h2>
            <p>Route incoming applications, verified authorities and accepted quotations automatically.</p>
          </div>
          <span>{rules.length} rule(s)</span>
        </div>

        <form className="review-fields" onSubmit={saveRule}>
          <label className="field">
            <span>Rule name</span>
            <input
              required
              value={ruleForm.name}
              onChange={e => setRuleForm(v => ({ ...v, name: e.target.value }))}
              placeholder="e.g. Auto-assign NAFDAC intake"
            />
          </label>
          <label className="field">
            <span>Trigger event</span>
            <select
              value={ruleForm.triggerEvent}
              onChange={e => setRuleForm(v => ({ ...v, triggerEvent: e.target.value }))}
            >
              <option value="application_submitted">Application submitted</option>
              <option value="authority_verified">Filing authority verified</option>
              <option value="quotation_accepted">Client quotation accepted</option>
              <option value="document_approved">Document approved</option>
              <option value="invoice_paid">Invoice paid</option>
            </select>
          </label>
          <label className="field">
            <span>Service scope</span>
            <select
              value={ruleForm.serviceId}
              onChange={e => setRuleForm(v => ({ ...v, serviceId: e.target.value }))}
            >
              <option value="*">All services (*)</option>
              {defaultServices.map(s => (
                <option key={s.id} value={s.id}>
                  {s.acronym} · {s.title}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Target department</span>
            <select
              value={ruleForm.targetDepartment}
              onChange={e => setRuleForm(v => ({ ...v, targetDepartment: e.target.value }))}
            >
              {["Registration", "Document Review", "Finance", "Compliance", "Client Services", "Operations", "Legal"].map(d => (
                <option key={d}>{d}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Assignment strategy</span>
            <select
              value={ruleForm.assignmentMode}
              onChange={e => setRuleForm(v => ({ ...v, assignmentMode: e.target.value }))}
            >
              <option value="least_loaded_in_department">Least-loaded active staff in department</option>
              <option value="pinned_staff">Pin to specific staff member</option>
            </select>
          </label>
          {ruleForm.assignmentMode === "pinned_staff" && (
            <label className="field">
              <span>Assigned staff member</span>
              <select
                required
                value={ruleForm.assigneeUid}
                onChange={e => setRuleForm(v => ({ ...v, assigneeUid: e.target.value }))}
              >
                <option value="">Select staff</option>
                {staff.map(s => (
                  <option key={s.uid} value={s.uid}>
                    {s.name} ({s.department || s.role})
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="field">
            <span>Task title template</span>
            <input
              value={ruleForm.taskTitleTemplate}
              onChange={e => setRuleForm(v => ({ ...v, taskTitleTemplate: e.target.value }))}
            />
          </label>
          <label className="field">
            <span>Priority / SLA (days)</span>
            <div className="admin-actions">
              <select
                value={ruleForm.taskPriority}
                onChange={e => setRuleForm(v => ({ ...v, taskPriority: e.target.value }))}
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
              <input
                type="number"
                min={1}
                max={30}
                value={ruleForm.slaDays}
                onChange={e => setRuleForm(v => ({ ...v, slaDays: Number(e.target.value) || 2 }))}
                style={{ width: 80 }}
              />
            </div>
          </label>
          <label className="inline-check">
            <input
              type="checkbox"
              checked={ruleForm.active}
              onChange={e => setRuleForm(v => ({ ...v, active: e.target.checked }))}
            />
            Rule active
          </label>
          <button className="btn btn-primary" disabled={busy}>
            {ruleForm.id ? "Update workflow rule" : "Save workflow rule"}
          </button>
        </form>

        {rules.length > 0 && (
          <div className="document-review-list">
            {rules.map(r => (
              <div className="crm-history-row" key={r.id}>
                <b>{r.name}</b>
                <span>
                  {r.triggerEvent} · {r.serviceId} → {r.targetDepartment} ({r.assignmentMode}) · SLA{" "}
                  {r.slaDays}d · {r.active ? "Active" : "Paused"}
                </span>
                <button
                  type="button"
                  className="table-action"
                  onClick={() =>
                    setRuleForm({
                      id: r.id,
                      name: r.name,
                      active: r.active === true,
                      triggerEvent: r.triggerEvent,
                      serviceId: r.serviceId,
                      targetDepartment: r.targetDepartment,
                      assignmentMode: r.assignmentMode,
                      assigneeUid: r.assigneeUid || "",
                      taskTitleTemplate: r.taskTitleTemplate,
                      taskPriority: r.taskPriority,
                      slaDays: r.slaDays || 2
                    })
                  }
                >
                  Edit
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {report && (
        <section className="document-review-section">
          <div className="admin-list-head">
            <div>
              <h2>Operational, SLA &amp; Lead Conversion Report</h2>
              <p>Generated {new Date(report.generatedAt).toLocaleString()}</p>
            </div>
            <button type="button" className="btn btn-outline" onClick={exportOperationalCsv}>
              Export CSV
            </button>
          </div>
          <div className="admin-kpis">
            <div>
              <small>Lead conversion rate</small>
              <b>{report.leadAnalytics?.conversionRatePct || 0}%</b>
              <small>
                {report.leadAnalytics?.converted || 0} / {report.leadAnalytics?.total || 0} leads
              </small>
            </div>
            <div>
              <small>Unassigned leads</small>
              <b>{report.leadAnalytics?.unassigned || 0}</b>
            </div>
            <div>
              <small>Unassigned applications</small>
              <b>{report.applications?.unassigned || 0}</b>
            </div>
            <div>
              <small>Verified external agents</small>
              <b>{report.agentHealth?.verified || 0}</b>
            </div>
          </div>

          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Department</th>
                  <th>Total tasks</th>
                  <th>Open</th>
                  <th>Overdue</th>
                  <th>Completed</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries<any>(report.departments || {}).map(([dept, stats]) => (
                  <tr key={dept}>
                    <td>
                      <b>{dept}</b>
                    </td>
                    <td>{stats.total}</td>
                    <td>{stats.open}</td>
                    <td>{stats.overdue}</td>
                    <td>{stats.completed}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="document-review-section">
        <div className="admin-list-head">
          <h2>Staff Role Permissions Matrix</h2>
          <span>6 enforced server-side roles</span>
        </div>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Role</th>
                <th>Primary Scope</th>
                <th>Authorised Capabilities</th>
              </tr>
            </thead>
            <tbody>
              {roleMatrix.map(row => (
                <tr key={row.role}>
                  <td>
                    <b>{row.role.replaceAll("_", " ")}</b>
                  </td>
                  <td>{row.scope}</td>
                  <td>{row.permissions}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
