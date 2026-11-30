"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowLeft, ClipboardList, Plus, GitBranch, CheckCircle2, RotateCcw, Clock3 } from "lucide-react";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000/api";
type Role = "admin" | "hr" | "manager" | "team_leader" | "employee";
type Person = { _id: string; employeeCode: string; firstName: string; lastName: string; department?: string; team?: string; accountRole?: string };
type Department = { _id: string; name: string; code: string };
type Team = { _id: string; name: string; code: string; department: string; primaryTeamLeader?: string | null };
type Assignment = {
  _id: string; title: string; description: string; department: Department | string; team: Team | string;
  parentAssignment?: { _id: string; title: string; status: string } | string | null;
  rootAssignment?: { _id: string; title: string } | string | null;
  delegationDepth: number; assignedBy: Person | string; assignedTo: Person | string; reviewer: Person | string;
  priority: "low" | "medium" | "high" | "urgent";
  status: "assigned" | "accepted" | "in_progress" | "on_hold" | "pending" | "submitted_for_review" | "rework_required" | "completed";
  history?: Array<{ action: string; actorEmployee: Person | string; fromStatus?: string | null; toStatus?: string | null; note?: string; createdAt: string }>;
  givenDays: number; dueDate: string; completionRemarks?: string; createdAt: string;
};
type Options = { departments: Department[]; teams: Team[]; employees: Person[] };
const statusLabels: Record<Assignment["status"], string> = {
  assigned: "Assigned", accepted: "Accepted", in_progress: "In Progress", on_hold: "On Hold",
  pending: "Pending", submitted_for_review: "Submitted for Review", rework_required: "Rework Required", completed: "Completed"
};
const inputClass = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-800 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100";
const buttonClass = "inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50";
const nameOf = (value: Person | string | null | undefined) =>
  value && typeof value !== "string" ? `${value.firstName} ${value.lastName} (${value.employeeCode})` : "—";
const idOf = (value: { _id: string } | string | null | undefined) =>
  value && typeof value === "object" ? value._id : value || "";
const dateOf = (value: string) => new Date(value).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });

export default function WorkAssignmentsPanel() {
  const [role, setRole] = useState<Role>("employee");
  const [employeeId, setEmployeeId] = useState("");
  const [items, setItems] = useState<Assignment[]>([]);
  const [options, setOptions] = useState<Options>({ departments: [], teams: [], employees: [] });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [department, setDepartment] = useState("");
  const [team, setTeam] = useState("");
  const [assignee, setAssignee] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [givenDays, setGivenDays] = useState("5");
  const [priority, setPriority] = useState<Assignment["priority"]>("medium");
  const [delegateId, setDelegateId] = useState("");
  const [delegateDays, setDelegateDays] = useState("3");
  const [delegateTitle, setDelegateTitle] = useState("");

  const token = () => sessionStorage.getItem("hrms_token") || "";
  const api = useCallback(async (path: string, init: RequestInit = {}) => {
    const response = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${token()}`, ...(init.body ? { "Content-Type": "application/json" } : {}), ...(init.headers || {}) },
      cache: "no-store",
    });
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.message || "Request failed");
    return result;
  }, []);

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const user = JSON.parse(sessionStorage.getItem("hrms_user") || "{}");
      setRole(user.role || "employee");
      setEmployeeId(user.employeeId || "");
      const [work, master] = await Promise.all([
        api("/work-assignments"),
        ["admin", "hr", "manager", "team_leader"].includes(user.role) ? api("/work-assignments/options") : Promise.resolve({ data: { departments: [], teams: [], employees: [] } })
      ]);
      setItems(work.data || []);
      setOptions(master.data || { departments: [], teams: [], employees: [] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load Work Flow");
    } finally { setLoading(false); }
  }, [api]);

  useEffect(() => { void load(); }, [load]);

  const filteredTeams = useMemo(() => options.teams.filter((item) => !department || item.department === department || idOf(item.department as unknown as string) === department), [options.teams, department]);
  const filteredEmployees = useMemo(() => options.employees.filter((item) => item.team === team), [options.employees, team]);
  const canCreate = ["admin", "hr", "manager"].includes(role);
  const canDelegate = role === "team_leader";
  const myItems = items;
  // Dashboard metrics intentionally count only work created/delegated by this Team Leader.
  const myDelegations = useMemo(
    () => items.filter((item) => idOf(item.assignedBy) === employeeId),
    [items, employeeId]
  );
  const trackingSummary = useMemo(() => ({
    total: myDelegations.length,
    pending: myDelegations.filter((item) => ["assigned", "accepted", "pending", "on_hold", "rework_required", "submitted_for_review"].includes(item.status)).length,
    inProgress: myDelegations.filter((item) => item.status === "in_progress").length,
    completed: myDelegations.filter((item) => item.status === "completed").length,
    overdue: myDelegations.filter((item) => item.status !== "completed" && new Date(item.dueDate) < new Date()).length
  }), [myDelegations]);
  const memberTracking = useMemo(() => {
    const groups = new Map<string, { person: Person | string; total: number; pending: number; inProgress: number; completed: number; overdue: number }>();
    myDelegations.forEach((item) => {
      const memberId = idOf(item.assignedTo);
      const current = groups.get(memberId) || { person: item.assignedTo, total: 0, pending: 0, inProgress: 0, completed: 0, overdue: 0 };
      current.total += 1;
      if (item.status === "completed") current.completed += 1;
      else if (item.status === "in_progress") current.inProgress += 1;
      else current.pending += 1;
      if (item.status !== "completed" && new Date(item.dueDate) < new Date()) current.overdue += 1;
      groups.set(memberId, current);
    });
    return Array.from(groups.values()).sort((a, b) => nameOf(a.person).localeCompare(nameOf(b.person)));
  }, [myDelegations]);

  const createWork = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const result = await api("/work-assignments", { method: "POST", body: JSON.stringify({ title, description, department, team, assignedTo: assignee, givenDays: Number(givenDays), priority }) });
      setNotice(result.message); setTitle(""); setDescription(""); setAssignee(""); setShowCreate(false); await load();
    } catch (err) { setError(err instanceof Error ? err.message : "Unable to assign work"); }
    finally { setBusy(false); }
  };

  const delegate = async (item: Assignment) => {
    if (!delegateId) { setError("Select a Team Member before delegating."); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await api(`/work-assignments/${item._id}/delegate`, { method: "POST", body: JSON.stringify({ assignedTo: delegateId, givenDays: Number(delegateDays), title: delegateTitle || item.title }) });
      setNotice(result.message); setDelegateId(""); setDelegateTitle(""); await load();
    } catch (err) { setError(err instanceof Error ? err.message : "Unable to delegate work"); }
    finally { setBusy(false); }
  };

  const updateStatus = async (item: Assignment, status: Assignment["status"]) => {
    const completionRemarks = status === "submitted_for_review"
      ? window.prompt("Completion remarks / work summary:")
      : "";
    if (completionRemarks === null) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await api(`/work-assignments/${item._id}/status`, { method: "PATCH", body: JSON.stringify({ status, completionRemarks: completionRemarks || "", note: "" }) });
      setNotice(result.message); await load();
    } catch (err) { setError(err instanceof Error ? err.message : "Unable to update work"); }
    finally { setBusy(false); }
  };

  const review = async (item: Assignment, decision: "approve" | "rework") => {
    const note = decision === "rework" ? window.prompt("Rework reason (required):") || "" : window.prompt("Review note (optional):") || "";
    if (decision === "rework" && !note.trim()) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await api(`/work-assignments/${item._id}/review`, { method: "PATCH", body: JSON.stringify({ decision, note }) });
      setNotice(result.message); await load();
    } catch (err) { setError(err instanceof Error ? err.message : "Unable to review work"); }
    finally { setBusy(false); }
  };


  return (
    <section id="work-assignment" className="w-full">
      <div className="mx-auto w-full max-w-7xl">
        <header className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
          <div className="flex min-w-0 items-start gap-3">
            <Link href="/helpdesk" className="mt-0.5 inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
              <ArrowLeft size={16} /> Back
            </Link>
            <div><h1 className="text-xl font-bold text-slate-900">Work Assignment &amp; Tracking</h1><p className="mt-1 text-sm text-slate-500">Assign, delegate, track progress and review completion.</p></div>
          </div>
          {canCreate && <button type="button" onClick={() => setShowCreate(!showCreate)} className={buttonClass}><Plus size={16}/>Assign Work</button>}
        </header>

        {error && <div role="alert" className="mb-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</div>}
        {notice && <div role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700">{notice}</div>}

        {showCreate && canCreate && <form onSubmit={createWork} className="mb-6 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="mb-4 text-lg font-bold text-slate-900">New Work Assignment</h2>
          <div className="grid gap-4 md:grid-cols-2">
            <label className="text-sm font-semibold text-slate-700 md:col-span-2">Work title<input required maxLength={180} className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Enter task / project title"/></label>
            <label className="text-sm font-semibold text-slate-700 md:col-span-2">Description<textarea maxLength={10000} rows={3} className={inputClass} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Scope, expected output and instructions"/></label>
            <label className="text-sm font-semibold text-slate-700">Department<select required className={inputClass} value={department} onChange={(e) => { setDepartment(e.target.value); setTeam(""); setAssignee(""); }}><option value="">Select department</option>{options.departments.map((d) => <option key={d._id} value={d._id}>{d.name}</option>)}</select></label>
            <label className="text-sm font-semibold text-slate-700">Team<select required className={inputClass} value={team} onChange={(e) => { setTeam(e.target.value); setAssignee(""); }}><option value="">Select team</option>{filteredTeams.map((t) => <option key={t._id} value={t._id}>{t.name}</option>)}</select></label>
            <label className="text-sm font-semibold text-slate-700">Assign to<select required className={inputClass} value={assignee} onChange={(e) => setAssignee(e.target.value)}><option value="">Select employee / team leader</option>{filteredEmployees.map((e) => <option key={e._id} value={e._id}>{e.firstName} {e.lastName} — {e.employeeCode}{e.accountRole === "team_leader" ? " (Team Leader)" : ""}</option>)}</select></label>
            <label className="text-sm font-semibold text-slate-700">Given days<input required type="number" min="1" max="3650" className={inputClass} value={givenDays} onChange={(e) => setGivenDays(e.target.value)}/></label>
            <label className="text-sm font-semibold text-slate-700">Priority<select className={inputClass} value={priority} onChange={(e) => setPriority(e.target.value as Assignment["priority"])}>{["low","medium","high","urgent"].map((p) => <option key={p} value={p}>{p.toUpperCase()}</option>)}</select></label>
          </div>
          <div className="mt-4 flex justify-end gap-2"><button type="button" onClick={() => setShowCreate(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm">Cancel</button><button disabled={busy} className={buttonClass}>Save Assignment</button></div>
        </form>}

        {canDelegate && !loading && <section aria-label="My team work tracking" className="mb-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-base font-bold text-slate-900">My Delegated Work Tracking</h2><p className="text-xs text-slate-500">Only tasks assigned or delegated by you are included in these team metrics.</p></div></div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {[
              ["Total", trackingSummary.total],
              ["Pending", trackingSummary.pending],
              ["In Progress", trackingSummary.inProgress],
              ["Completed", trackingSummary.completed],
              ["Overdue", trackingSummary.overdue]
            ].map(([label, value]) => <div key={label} className="rounded-lg border border-slate-200 bg-white px-3 py-3"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 text-xl font-bold tabular-nums text-slate-900">{value}</p></div>)}
          </div>
          {memberTracking.length > 0 && <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <div className="border-b border-slate-100 px-4 py-3"><h3 className="text-sm font-semibold text-slate-800">Member-wise Delegation Status</h3></div>
            <table className="w-full min-w-[620px] text-left text-xs">
              <thead className="bg-slate-50 text-slate-500"><tr><th className="px-4 py-3 font-semibold">Team Member</th><th className="px-3 py-3 font-semibold">Total</th><th className="px-3 py-3 font-semibold">Pending</th><th className="px-3 py-3 font-semibold">In Progress</th><th className="px-3 py-3 font-semibold">Completed</th><th className="px-3 py-3 font-semibold">Overdue</th></tr></thead>
              <tbody>{memberTracking.map((member, index) => <tr key={idOf(member.person) || index} className="border-t border-slate-100"><td className="px-4 py-3 font-medium text-slate-800">{nameOf(member.person)}</td><td className="px-3 py-3 tabular-nums">{member.total}</td><td className="px-3 py-3 tabular-nums">{member.pending}</td><td className="px-3 py-3 tabular-nums">{member.inProgress}</td><td className="px-3 py-3 tabular-nums">{member.completed}</td><td className="px-3 py-3 tabular-nums">{member.overdue}</td></tr>)}</tbody>
            </table>
          </div>}
        </section>}

        {loading ? <div className="rounded-lg border border-slate-200 bg-white p-5 text-center text-sm text-slate-500">Loading work assignments…</div>
          : myItems.length === 0 ? <div className="rounded-lg border border-dashed border-slate-300 bg-white p-6 text-center"><ClipboardList className="mx-auto mb-3 text-slate-400" size={30}/><h2 className="font-semibold text-slate-800">No work assignments yet</h2><p className="mt-1 text-sm text-slate-500">New work assigned to you or your permitted workspace will appear here.</p></div>
          : <div className="space-y-3">{myItems.map((item) => {
            const reviewerId = idOf(item.reviewer);
            const isReviewer = reviewerId === employeeId;
            const isAssignee = idOf(item.assignedTo) === employeeId;
            const canReview = isReviewer && item.status === "submitted_for_review";
            const canUpdate = isAssignee && !["completed", "submitted_for_review"].includes(item.status);
            const teamId = idOf(item.team);
            const isTeamTask = canDelegate && item.status !== "completed" && item.status !== "submitted_for_review" && isAssignee;
            const members = options.employees.filter((e) => e.team === teamId && e.accountRole === "employee");
            return <article key={item._id} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0"><div className="mb-2 flex flex-wrap items-center gap-2"><span className="rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700">{item.priority.toUpperCase()}</span><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">{statusLabels[item.status]}</span>{item.delegationDepth > 0 && <span className="inline-flex items-center gap-1 text-xs text-slate-500"><GitBranch size={13}/>Delegated · Level {item.delegationDepth}</span>}</div><h2 className="text-lg font-bold text-slate-900">{item.title}</h2><p className="mt-1 whitespace-pre-wrap text-sm text-slate-600">{item.description}</p></div>
                <div className="text-right text-xs text-slate-500"><p className="inline-flex items-center gap-1"><Clock3 size={13}/>Due {dateOf(item.dueDate)}</p><p className="mt-1">{item.givenDays} given days</p>{new Date(item.dueDate) < new Date() && item.status !== "completed" && <p className="mt-1 font-bold text-rose-600">Overdue</p>}</div>
              </div>
              <div className="mt-4 grid gap-2 border-t border-slate-100 pt-3 text-xs text-slate-600 sm:grid-cols-3"><p><b>Assigned by:</b> {nameOf(item.assignedBy)}</p><p><b>Assigned to:</b> {nameOf(item.assignedTo)}</p><p><b>Reviewer:</b> {nameOf(item.reviewer)}</p></div>
              {item.parentAssignment && typeof item.parentAssignment === "object" && <p className="mt-3 text-xs text-indigo-700">Parent work: {item.parentAssignment.title}</p>}
              {item.completionRemarks && <p className="mt-3 rounded-lg bg-slate-50 p-3 text-sm text-slate-600"><b>Completion remarks:</b> {item.completionRemarks}</p>}
              {!!item.history?.length && <details className="mt-3 border-t border-slate-100 pt-3"><summary className="cursor-pointer text-xs font-semibold text-slate-600">Assignment history ({item.history.length})</summary><ol className="mt-2 space-y-2">{item.history.map((entry) => <li key={entry.createdAt + entry.action} className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600"><span className="font-semibold text-slate-800">{entry.action.replaceAll("_", " ")}</span> · {nameOf(entry.actorEmployee)} · {new Date(entry.createdAt).toLocaleString("en-IN")}{entry.note ? <p className="mt-1">{entry.note}</p> : null}</li>)}</ol></details>}
              {(canUpdate || canReview || isTeamTask) && <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                {canUpdate && <>
                  {item.status === "assigned" && <button disabled={busy} onClick={() => void updateStatus(item,"accepted")} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold">Accept</button>}
                  {["assigned","accepted","in_progress","on_hold","pending","rework_required"].includes(item.status) && <button disabled={busy} onClick={() => void updateStatus(item,"in_progress")} className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700">Start / Continue</button>}
                  {["accepted","in_progress","on_hold"].includes(item.status) && <button disabled={busy} onClick={() => void updateStatus(item,"pending")} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold">Mark Pending</button>}
                  {["accepted","in_progress","pending"].includes(item.status) && <button disabled={busy} onClick={() => void updateStatus(item,"on_hold")} className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-700">On Hold</button>}
                  {item.status === "in_progress" && <button disabled={busy} onClick={() => void updateStatus(item,"submitted_for_review")} className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700">Submit for Review</button>}
                </>}
                {canReview && <><button disabled={busy} onClick={() => void review(item,"approve")} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white"><CheckCircle2 size={14}/>Approve &amp; Complete</button><button disabled={busy} onClick={() => void review(item,"rework")} className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700"><RotateCcw size={14}/>Return for Rework</button></>}
                {isTeamTask && <div className="flex w-full flex-wrap items-center gap-2 rounded-lg bg-indigo-50 p-3"><span className="text-xs font-semibold text-indigo-800">Delegate to team member</span><select className="min-w-[190px] flex-1 rounded-lg border border-indigo-200 bg-white px-3 py-2 text-xs" value={delegateId} onChange={(e) => setDelegateId(e.target.value)}><option value="">Select member</option>{members.map((m) => <option key={m._id} value={m._id}>{m.firstName} {m.lastName} — {m.employeeCode}</option>)}</select><input className="w-20 rounded-lg border border-indigo-200 px-2 py-2 text-xs" type="number" min="1" max="3650" value={delegateDays} onChange={(e) => setDelegateDays(e.target.value)} aria-label="Delegated given days"/><input className="min-w-[160px] flex-1 rounded-lg border border-indigo-200 px-3 py-2 text-xs" value={delegateTitle} onChange={(e) => setDelegateTitle(e.target.value)} placeholder="Subtask title (optional)"/><button disabled={busy || !delegateId} onClick={() => void delegate(item)} className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white">Delegate</button></div>}
              </div>}
            </article>;
          })}</div>}
      </div>
    </section>
  );
}

