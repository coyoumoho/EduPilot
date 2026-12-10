"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  UserPlus, Users as UsersIcon, KeyRound, Search, ShieldCheck, Link2, QrCode,
  Download, Upload, FileSpreadsheet, BadgeCheck, UserCog, UserRound, GraduationCap, Shield,
} from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { useApp } from "@/components/providers/app-provider";
import { apiFetch, apiGet, ApiError } from "@/lib/offline";
import { PageHeader, StatCard } from "@/components/ui/stat";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { Field, Input, Select, FormRow } from "@/components/ui/field";

type Role = "super_admin" | "admin" | "teacher" | "parent";

interface UserRow {
  id: number;
  username: string;
  role: Role;
  full_name: string;
  email: string | null;
  phone: string | null;
  active: number;
  teacher_id: number | null;
  parent_id: number | null;
  must_change_password: boolean;
  last_login_at: string | null;
  is_demo: number;
  school_id: number;
  status: string;
  perm_profile: string | null;
  teacher_name: string | null;
  parent_name: string | null;
  children_count: number;
}

interface LicenseInfo {
  license_no: string;
  plan_code: string;
  plan_name: string;
  state: string;
  expires_at: string | null;
  grace_days: number;
  last_validated_at: string | null;
  usage: { kind: string; used: number; max: number }[];
}

interface Option { id: number; label: string }
interface StudentOption { id: number; label: string; student_no: string }

interface ImportPreview {
  job_id: number;
  kind: "teachers" | "parents";
  filename: string;
  summary: { total: number; valid: number; duplicates: number; invalid: number };
  rows: { row_no: number; status: string; errors: string[]; fields: Record<string, string> }[];
}

interface ImportReport {
  total: number; imported: number; duplicates: number; invalid: number; failed: number;
  credentials: { row_no: number; username: string; password: string }[];
}

const ROLE_TONES: Record<Role, "violet" | "navy" | "teal" | "amber"> = {
  super_admin: "violet",
  admin: "navy",
  teacher: "teal",
  parent: "amber",
};

const ACTIVATIONS = [
  { value: "temp_password", labelKey: "activation.tempPassword" },
  { value: "setup_link", labelKey: "activation.setupLink" },
  { value: "invitation_code", labelKey: "activation.invitationCode" },
  { value: "qr_card", labelKey: "activation.qrCard" },
] as const;

const EMPTY_TEACHER = {
  first_name: "", last_name: "", name_ar: "", gender: "", email: "", phone: "", address: "",
  specialization: "", hire_date: "", base_salary: "", username: "", activation: "temp_password", password: "",
};
const EMPTY_PARENT = {
  first_name: "", last_name: "", name_ar: "", relationship: "father", phone: "", phone_2: "", email: "",
  address: "", occupation: "", username: "", activation: "temp_password", password: "", custody_note: "",
};

// create-admin state (Phase 3 — School Owner / platform only; enforced server-side)
const EMPTY_ADMIN = {
  full_name: "", username: "", email: "", phone: "", perm_profile: "", password: "",
};

function roleLabel(role: Role, t: (key: string) => string): string {
  return t(`users.role_${role}`);
}

export default function UsersClient() {
  const { t, fmtDate } = useLang();
  const { toast } = useApp();
  const [rows, setRows] = useState<UserRow[]>([]);
  const [license, setLicense] = useState<LicenseInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [roleFilter, setRoleFilter] = useState<"" | Role>("");
  const [statusFilter, setStatusFilter] = useState<"" | "active" | "suspended" | "pending" | "inactive">("");
  const [q, setQ] = useState("");

  const [stats, setStats] = useState<{ students: number; teachers: number; parents: number; active: number; suspended: number; pending: number } | null>(null);

  // create-teacher state
  const [teacherOpen, setTeacherOpen] = useState(false);
  const [teacherForm, setTeacherForm] = useState(EMPTY_TEACHER);
  const [teacherSubjects, setTeacherSubjects] = useState<number[]>([]);
  const [teacherClasses, setTeacherClasses] = useState<number[]>([]);
  const [savingTeacher, setSavingTeacher] = useState(false);
  const [teacherError, setTeacherError] = useState("");

  // create-parent state
  const [parentOpen, setParentOpen] = useState(false);
  const [parentForm, setParentForm] = useState(EMPTY_PARENT);
  const [parentChildren, setParentChildren] = useState<number[]>([]);
  const [savingParent, setSavingParent] = useState(false);
  const [parentError, setParentError] = useState("");

  // create-admin state (owner/super_admin only)
  const [adminOpen, setAdminOpen] = useState(false);
  const [adminForm, setAdminForm] = useState(EMPTY_ADMIN);
  const [savingAdmin, setSavingAdmin] = useState(false);
  const [adminError, setAdminError] = useState("");
  const [me, setMe] = useState<{ role: string; perm_profile: string | null } | null>(null);
  const canManageAdmins =
    !!me && (me.role === "super_admin" || (me.role === "admin" && me.perm_profile === "owner"));

  useEffect(() => {
    apiGet<{ user: { role: string; perm_profile: string | null } } | { role: string; perm_profile: string | null }>("/api/auth/me").then((d) => {
      const u = (d as { user?: { role: string; perm_profile: string | null } })?.user ?? (d as { role: string; perm_profile: string | null });
      if (u?.role) setMe({ role: u.role, perm_profile: u.perm_profile ?? null });
    });
  }, []);

  // credentials / activation result modal
  const [created, setCreated] = useState<{
    kind: string;
    username: string;
    tempPassword?: string;
    url?: string;
    token?: string;
    code?: string;
    expiresAt?: string;
    children?: { id: number; student_no: string }[];
  } | null>(null);

  // reset password
  const [resetTarget, setResetTarget] = useState<UserRow | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [resetting, setResetting] = useState(false);

  // manage links modal
  const [linksTarget, setLinksTarget] = useState<UserRow | null>(null);
  const [linksChildren, setLinksChildren] = useState<{ id: number; student_no: string; first_name: string; last_name: string; class_name: string | null }[]>([]);
  const [linkStudents, setLinkStudents] = useState<number[]>([]);
  const [linksSaving, setLinksSaving] = useState(false);

  // import
  const fileRef = useRef<HTMLInputElement>(null);
  const [importKind, setImportKind] = useState<"teachers" | "parents">("teachers");
  const [importing, setImporting] = useState(false);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [reportJobId, setReportJobId] = useState<number | null>(null);

  // options
  const [subjects, setSubjects] = useState<Option[]>([]);
  const [classes, setClasses] = useState<Option[]>([]);
  const [students, setStudents] = useState<StudentOption[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams();
    if (roleFilter) params.set("role", roleFilter);
    if (statusFilter) params.set("status", statusFilter);
    const data = await apiGet<{ rows: UserRow[] }>(`/api/users${params.toString() ? `?${params}` : ""}`);
    setRows(data?.rows ?? []);
    setLoading(false);
    void refreshStats();
  }, [roleFilter, statusFilter]);

  const refreshStats = useCallback(async () => {
    const lic = await apiGet<LicenseInfo>("/api/license");
    if (lic) {
      setLicense(lic);
      // offline-first (Phase 11): cache the last validated license snapshot so
      // the usage panel stays informative with the last validation time while offline
      try { localStorage.setItem("edupilot_license_cache", JSON.stringify(lic)); } catch {}
    } else {
      // offline fallback to the cached snapshot
      try {
        const cached = localStorage.getItem("edupilot_license_cache");
        if (cached) setLicense(JSON.parse(cached) as LicenseInfo);
      } catch {}
    }
    const counts: Record<string, number> = {};
    for (const u of lic?.usage ?? []) counts[u.kind] = u.used;
    setStats({
      teachers: counts.teachers ?? 0,
      parents: counts.parents ?? 0,
      students: counts.students ?? 0,
      active: 0, suspended: 0, pending: 0,
    });
  }, []);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    apiGet<{ subjects: { id: number; name_ar: string; name_en: string; name_fr: string }[] }>("/api/academics/options").then((d) => {
      if (d?.subjects) setSubjects(d.subjects.map((s) => ({ id: s.id, label: s.name_en })));
    });
    apiGet<{ classes: { id: number; name: string }[] }>("/api/academics/options").then((d) => {
      if (d?.classes) setClasses(d.classes.map((c) => ({ id: c.id, label: c.name })));
    });
    apiGet<{ rows: { id: number; student_no: string; first_name: string; last_name: string }[] }>("/api/students?page=1&page_size=500").then((d) => {
      if (d?.rows) setStudents(d.rows.map((s) => ({ id: s.id, label: `${s.first_name} ${s.last_name}`, student_no: s.student_no })));
    });
  }, []);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter((r) =>
      r.username.toLowerCase().includes(needle) || r.full_name.toLowerCase().includes(needle) ||
      (r.teacher_name ?? "").toLowerCase().includes(needle) || (r.parent_name ?? "").toLowerCase().includes(needle) ||
      (r.email ?? "").toLowerCase().includes(needle) || (r.phone ?? "").includes(needle)
    );
  }, [rows, q]);

  function toastError(err: unknown, fallback?: string) {
    const e = err as ApiError;
    const known: Record<string, string> = {
      "users.cannotDeactivateSelf": t("users.cannotDeactivateSelf"),
      "users.usernameExists": t("users.usernameExists"),
      admins_managed_by_owner: t("users.adminsManagedByOwner"),
      owners_created_by_platform: t("users.ownersCreatedByPlatform"),
      platform_managed: t("users.platformManaged"),
      weak_password: t("users.weakPassword"),
      forbidden: t("common.notAuthorized"),
      license_limit: t("license.limitReached"),
      license_inactive: t("license.inactive"),
      license_expired: t("license.state_expired"),
      license_grace: t("license.state_grace"),
    };
    toast("error", known[e.code ?? ""] ?? fallback ?? t("common.error"));
  }

  async function toggleActive(r: UserRow) {
    try {
      await apiFetch(`/api/users/${r.id}`, { method: "PATCH", body: { active: !r.active } });
      toast("success", t("common.saved"));
      void load();
    } catch (err) {
      if (err instanceof Error && err.message === "queued-offline") toast("offline", t("att.savedOffline"));
      else toastError(err);
    }
  }

  async function setStatus(r: UserRow, status: "active" | "suspended" | "inactive") {
    try {
      await apiFetch(`/api/users/${r.id}`, { method: "PATCH", body: { status } });
      toast("success", t("common.saved"));
      void load();
    } catch (err) { toastError(err); }
  }

  // ---------------- direct teacher creation (Phase 2) ----------------
  async function createTeacher() {
    if (!teacherForm.first_name.trim() || !teacherForm.last_name.trim()) { setTeacherError(t("common.validation")); return; }
    if (teacherForm.password && teacherForm.password.length < 6) { setTeacherError(t("users.weakPassword")); return; }
    setSavingTeacher(true);
    setTeacherError("");
    try {
      const res = await apiFetch<{
        teacher_id: number; user_id: number; username: string;
        activation: { method: string; username: string; tempPassword?: string; url?: string; token?: string; code?: string; expiresAt?: string };
      }>("/api/accounts/teacher", {
        method: "POST",
        body: {
          first_name: teacherForm.first_name, last_name: teacherForm.last_name,
          name_ar: teacherForm.name_ar || undefined, gender: teacherForm.gender || undefined,
          email: teacherForm.email || undefined, phone: teacherForm.phone || undefined,
          address: teacherForm.address || undefined, specialization: teacherForm.specialization || undefined,
          hire_date: teacherForm.hire_date || undefined,
          base_salary: teacherForm.base_salary ? Number(teacherForm.base_salary) : undefined,
          username: teacherForm.username || undefined,
          activation: teacherForm.activation,
          password: teacherForm.password || undefined,
          subject_ids: teacherSubjects, class_ids: teacherClasses,
        },
      });
      setTeacherOpen(false);
      setTeacherForm(EMPTY_TEACHER);
      setTeacherSubjects([]);
      setTeacherClasses([]);
      setCreated({
        kind: "teacher",
        username: res.username,
        tempPassword: res.activation.tempPassword,
        url: res.activation.url || (res.activation.token ? `/activate?token=${res.activation.token}` : undefined),
        token: res.activation.token,
        code: res.activation.code,
        expiresAt: res.activation.expiresAt,
      });
      void load();
    } catch (err) { toastError(err); } finally { setSavingTeacher(false); }
  }

  // ---------------- direct parent creation (Phase 3) ----------------
  async function createParent() {
    if (!parentForm.first_name.trim() || !parentForm.last_name.trim() || !parentForm.phone.trim()) { setParentError(t("common.validation")); return; }
    if (parentForm.password && parentForm.password.length < 6) { setParentError(t("users.weakPassword")); return; }
    setSavingParent(true);
    setParentError("");
    try {
      const res = await apiFetch<{
        parent_id: number; user_id: number; username: string;
        activation: { method: string; username: string; tempPassword?: string; token?: string; code?: string; expiresAt?: string };
        children: { id: number; student_no: string }[];
      }>("/api/accounts/parent", {
        method: "POST",
        body: {
          first_name: parentForm.first_name, last_name: parentForm.last_name,
          name_ar: parentForm.name_ar || undefined, relationship: parentForm.relationship,
          phone: parentForm.phone, phone_2: parentForm.phone_2 || undefined,
          email: parentForm.email || undefined, address: parentForm.address || undefined,
          occupation: parentForm.occupation || undefined,
          username: parentForm.username || undefined,
          activation: parentForm.activation,
          password: parentForm.password || undefined,
          student_ids: parentChildren,
          custody_note: parentForm.custody_note || undefined,
        },
      });
      setParentOpen(false);
      setParentForm(EMPTY_PARENT);
      setParentChildren([]);
      setCreated({
        kind: "parent",
        username: res.username,
        tempPassword: res.activation.tempPassword,
        url: res.activation.token ? `/activate?token=${res.activation.token}` : undefined,
        token: res.activation.token,
        code: res.activation.code,
        expiresAt: res.activation.expiresAt,
        children: res.children,
      });
      void load();
    } catch (err) { toastError(err); } finally { setSavingParent(false); }
  }

  // ---------------- direct admin creation (Phase 3) ----------------
  async function createAdmin() {
    if (!adminForm.full_name.trim()) { setAdminError(t("common.validation")); return; }
    const pwd = adminForm.password || `Edu-${crypto.randomUUID().slice(0, 10)}`;
    if (pwd.length < 6) { setAdminError(t("users.weakPassword")); return; }
    setSavingAdmin(true);
    setAdminError("");
    try {
      const res = await apiFetch<{ id: number; username: string }>("/api/users", {
        method: "POST",
        body: {
          username: adminForm.username || adminForm.full_name.trim().toLowerCase().replace(/[^a-z0-9._-]/g, ""),
          password: pwd,
          role: "admin",
          full_name: adminForm.full_name,
          email: adminForm.email || undefined,
          phone: adminForm.phone || undefined,
          perm_profile: adminForm.perm_profile || undefined,
        },
      });
      setAdminOpen(false);
      setAdminForm(EMPTY_ADMIN);
      setCreated({ kind: "admin", username: res.username, tempPassword: pwd });
      void load();
    } catch (err) { toastError(err); } finally { setSavingAdmin(false); }
  }

  async function resetPassword() {
    if (!resetTarget) return;
    if (newPassword.length < 6) return;
    setResetting(true);
    try {
      await apiFetch(`/api/users/${resetTarget.id}`, { method: "PATCH", body: { action: "reset_password", password: newPassword } });
      toast("success", t("auth.passwordChanged"));
      setResetTarget(null);
      setNewPassword("");
    } catch (err) { toastError(err); } finally { setResetting(false); }
  }

  async function issueSetupLink(r: UserRow, kind: "setup_link" | "invitation_code" | "qr_card" = "setup_link") {
    try {
      const res = await apiFetch<{ token: string; code?: string; url: string; expires_at: string }>(`/api/users/${r.id}`, {
        method: "PATCH",
        body: { action: kind },
      });
      setCreated({ kind: `${r.role}:${kind}`, username: r.username, url: res.url, token: res.token, code: res.code, expiresAt: res.expires_at });
    } catch (err) { toastError(err); }
  }

  async function openLinks(r: UserRow) {
    if (!r.parent_id) return;
    setLinksTarget(r);
    const data = await apiGet<{ rows: { id: number; student_no: string; first_name: string; last_name: string; class_name: string | null }[] }>(`/api/accounts/relations?parent_id=${r.parent_id}`);
    setLinksChildren(data?.rows ?? []);
    setLinkStudents((data?.rows ?? []).map((c) => c.id));
  }

  async function saveLinks() {
    if (!linksTarget?.parent_id) return;
    setLinksSaving(true);
    try {
      const current = new Set(linksChildren.map((c) => c.id));
      const wanted = new Set(linkStudents);
      const toLink = linkStudents.filter((sid) => !current.has(sid));
      const toUnlink = [...current].filter((sid) => !wanted.has(sid));
      await apiFetch("/api/accounts/relations", {
        method: "POST",
        body: { parent_id: linksTarget.parent_id, student_ids: toLink, unlink_student_ids: toUnlink },
      });
      toast("success", t("common.saved"));
      setLinksTarget(null);
      void load();
    } catch (err) { toastError(err); } finally { setLinksSaving(false); }
  }

  // ---------------- bulk import (Phase 5) ----------------
  async function uploadImport(file: File) {
    setImporting(true);
    setPreview(null);
    setReport(null);
    try {
      const fd = new FormData();
      fd.set("kind", importKind);
      fd.set("file", file);
      const res = await fetch("/api/import", { method: "POST", body: fd });
      const json = (await res.json()) as { ok: boolean; data?: ImportPreview; code?: string };
      if (!json.ok || !json.data) {
        toast("error", t(`import.${json.code ?? "failed"}`) !== `import.${json.code ?? "failed"}` ? t(`import.${json.code ?? "failed"}`) : t("common.error"));
        return;
      }
      setPreview(json.data);
    } catch {
      toast("error", t("common.error"));
    } finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function confirmImport() {
    if (!preview) return;
    setImporting(true);
    try {
      const res = await fetch(`/api/import/${preview.job_id}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const json = (await res.json()) as { ok: boolean; data?: ImportReport };
      if (json.ok && json.data) {
        setReport(json.data);
        setReportJobId(preview.job_id);
        setPreview(null);
        void load();
      } else toast("error", t("common.error"));
    } catch {
      toast("error", t("common.error"));
    } finally { setImporting(false); }
  }

  const columns: Column<UserRow>[] = [
    { key: "username", header: t("users.username"), render: (r) => <span className="font-mono text-xs text-navy-700">{r.username}</span>, sortValue: (r) => r.username },
    { key: "role", header: t("users.role"), render: (r) => (
      <span className="flex items-center gap-1">
        <Badge tone={ROLE_TONES[r.role]}>{roleLabel(r.role, t)}</Badge>
        {r.perm_profile && <Badge tone="sky">{t(`users.profile_${r.perm_profile}`)}</Badge>}
      </span>
    ), sortValue: (r) => r.role },
    { key: "name", header: t("common.fullName"), render: (r) => <span className="text-xs font-medium text-navy-900">{r.full_name}</span>, sortValue: (r) => r.full_name },
    { key: "children", header: t("users.children"), render: (r) => r.role === "parent" ? <Badge tone="amber">{r.children_count}</Badge> : <span className="text-xs text-navy-400">—</span>, sortValue: (r) => r.children_count },
    { key: "last_login", header: t("users.lastLogin"), render: (r) => <span className="text-xs text-navy-500">{r.last_login_at ? fmtDate(r.last_login_at) : "—"}</span>, sortValue: (r) => r.last_login_at ?? "" },
    { key: "status", header: t("common.status"), render: (r) => (
      <Badge tone={r.status === "active" ? "green" : r.status === "pending" ? "amber" : r.status === "suspended" ? "red" : "gray"}>
        {t(`users.status_${r.status}`)}
      </Badge>
    ), sortValue: (r) => r.status },
    { key: "actions", header: t("common.actions"), render: (r) => (
      <div className="flex items-center gap-0.5 flex-wrap">
        <Button size="sm" variant="ghost" title={r.status === "suspended" ? t("users.activate") : t("users.suspend")} onClick={() => setStatus(r, r.status === "suspended" ? "active" : "suspended")}>
          <ShieldCheck className={`size-3.5 ${r.status === "active" ? "text-emerald-600" : "text-navy-300"}`} />
        </Button>
        <Button size="sm" variant="ghost" title={t("users.resetPassword")} onClick={() => { setResetTarget(r); setNewPassword(""); }}>
          <KeyRound className="size-3.5" />
        </Button>
        <Button size="sm" variant="ghost" title={t("activation.setupLink")} onClick={() => issueSetupLink(r, "setup_link")}>
          <Link2 className="size-3.5" />
        </Button>
        {r.role !== "parent" && (
          <Button size="sm" variant="ghost" title={t("activation.qrCard")} onClick={() => issueSetupLink(r, "qr_card")}>
            <QrCode className="size-3.5" />
          </Button>
        )}
        {r.role === "parent" && (
          <Button size="sm" variant="ghost" title={t("users.manageLinks")} onClick={() => openLinks(r)}>
            <UserRound className="size-3.5" />
          </Button>
        )}
        {r.role === "parent" && r.parent_id && (
          <a href={`/print/activation/${r.id}`} target="_blank" className="text-navy-400 hover:text-teal-600 ms-1" title={t("activation.printCard")}>
            <QrCode className="size-3.5" />
          </a>
        )}
      </div>
    ) },
  ];

  const licenseTone = (state: string): "green" | "amber" | "red" | "gray" | "violet" =>
    state === "active" ? "green" : state === "trial" ? "violet" : state === "grace" ? "amber" : state === "expired" ? "red" : "gray";

  return (
    <div>
      <PageHeader
        title={t("users.title")}
        subtitle={t("users.count", { n: rows.length })}
        actions={
          <>
            {canManageAdmins && (
              <Button size="md" variant="outline" onClick={() => { setAdminForm(EMPTY_ADMIN); setAdminError(""); setAdminOpen(true); }}>
                <Shield className="size-3.5" /> {t("users.addAdmin")}
              </Button>
            )}
            <Button size="md" onClick={() => { setTeacherForm(EMPTY_TEACHER); setTeacherError(""); setTeacherOpen(true); }}>
              <UserCog className="size-3.5" /> {t("users.addTeacher")}
            </Button>
            <Button size="md" variant="outline" onClick={() => { setParentForm(EMPTY_PARENT); setParentError(""); setParentOpen(true); }}>
              <UserRound className="size-3.5" /> {t("users.addParent")}
            </Button>
            <a href="/api/users?format=csv" className="inline-flex items-center justify-center h-9 px-3.5 rounded-lg border border-navy-200 text-xs font-medium text-navy-700 hover:bg-navy-50">
              <Download className="size-3.5 me-1" /> {t("users.exportCsv")}
            </a>
          </>
        }
      />

      {/* stats + license usage */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        <StatCard icon={<UserCog className="size-4" />} label={t("nav.teachers")} value={stats?.teachers ?? "—"} tone="teal" />
        <StatCard icon={<UserRound className="size-4" />} label={t("nav.parents")} value={stats?.parents ?? "—"} tone="navy" />
        <StatCard icon={<GraduationCap className="size-4" />} label={t("nav.students")} value={stats?.students ?? "—"} tone="green" />
        <Card>
          <div className="flex items-start gap-3">
            <div className="size-11 rounded-xl bg-navy-100 text-navy-700 grid place-items-center shrink-0">
              <BadgeCheck className="size-5" />
            </div>
            <div className="text-xs leading-relaxed">
              <p className="font-semibold text-navy-800">{license ? `${license.plan_name}` : t("license.none")}</p>
              {license && (
                <>
                  <p className="mt-0.5 flex items-center gap-1.5">
                    <Badge tone={licenseTone(license.state)}>{t(`license.state_${license.state}`)}</Badge>
                    <span className="text-navy-400 font-mono" dir="ltr">{license.license_no}</span>
                  </p>
                  <p className="text-navy-400 mt-0.5" dir="ltr">
                    {t("license.expires")}: {license.expires_at ? fmtDate(license.expires_at) : "—"}
                    {license.last_validated_at ? ` · ${t("license.lastValidated")}: ${fmtDate(license.last_validated_at)}` : ""}
                  </p>
                  <p className="text-navy-500 mt-1" dir="ltr">
                    {license.usage.map((u) => `${t(`license.kind_${u.kind}`)}: ${u.used}/${u.max}`).join(" · ")}
                  </p>
                </>
              )}
            </div>
          </div>
        </Card>
      </div>

      {/* import card */}
      <Card>
        <div className="flex flex-wrap items-center gap-2">
          <FileSpreadsheet className="size-4 text-teal-600" />
          <span className="text-sm font-semibold text-navy-900">{t("import.title")}</span>
          <Select value={importKind} onChange={(e) => setImportKind(e.target.value as "teachers" | "parents")} className="h-8 text-xs w-auto">
            <option value="teachers">{t("nav.teachers")}</option>
            <option value="parents">{t("nav.parents")}</option>
          </Select>
          <a href={`/api/import?template=${importKind}`} className="text-xs font-medium text-teal-700 hover:underline">
            {t("import.downloadTemplate")}
          </a>
          <input ref={fileRef} type="file" accept=".xlsx,.csv" className="hidden" onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void uploadImport(f);
          }} />
          <Button size="sm" variant="outline" loading={importing} onClick={() => fileRef.current?.click()}>
            <Upload className="size-3.5" /> {t("import.upload")}
          </Button>
          <span className="text-[11px] text-navy-400">{t("import.hint")}</span>
        </div>
      </Card>

      <div className="h-4" />

      {/* users table */}
      <Card>
        <DataTable
          rows={filtered}
          columns={columns}
          loading={loading}
          emptyMessage={t("users.noUsers")}
          toolbar={
            <>
              <div className="relative grow max-w-xs">
                <Search className="absolute start-3 top-1/2 -translate-y-1/2 size-3.5 text-navy-300" />
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder={t("common.search")}
                  className="w-full h-9 rounded-lg border border-navy-200 ps-9 pe-3 text-xs outline-none focus:border-teal-400"
                />
              </div>
              <div className="flex items-center gap-1 flex-wrap">
                {(["", "super_admin", "admin", "teacher", "parent"] as const).map((r) => (
                  <button
                    key={r || "all"}
                    onClick={() => setRoleFilter(r)}
                    className={`h-8 px-3 rounded-full text-xs font-medium border transition-colors ${
                      roleFilter === r ? "bg-navy-900 text-white border-navy-900" : "border-navy-200 text-navy-600 hover:bg-navy-50"
                    }`}
                  >
                    {r === "" ? t("common.allItems") : roleLabel(r, t)}
                  </button>
                ))}
                {(["", "active", "pending", "suspended", "inactive"] as const).map((s) => (
                  <button
                    key={s || "any"}
                    onClick={() => setStatusFilter(s)}
                    className={`h-8 px-3 rounded-full text-xs font-medium border transition-colors ${
                      statusFilter === s ? "bg-teal-600 text-white border-teal-600" : "border-navy-200 text-navy-500 hover:bg-navy-50"
                    }`}
                  >
                    {s === "" ? t("users.anyStatus") : t(`users.status_${s}`)}
                  </button>
                ))}
              </div>
            </>
          }
        />
      </Card>

      {/* ---------------- create admin modal (Phase 3) ---------------- */}
      <Modal
        open={adminOpen}
        onClose={() => setAdminOpen(false)}
        title={t("users.addAdmin")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setAdminOpen(false)}>{t("common.cancel")}</Button>
            <Button onClick={createAdmin} loading={savingAdmin}>{t("common.create")}</Button>
          </>
        }
      >
        <FormRow>
          <Field label={t("common.fullName")} required><Input value={adminForm.full_name} onChange={(e) => setAdminForm({ ...adminForm, full_name: e.target.value })} /></Field>
          <Field label={t("users.username")} hint={t("users.autoUsername")}>
            <Input dir="ltr" value={adminForm.username} onChange={(e) => setAdminForm({ ...adminForm, username: e.target.value })} />
          </Field>
          <Field label={t("common.email")}><Input dir="ltr" value={adminForm.email} onChange={(e) => setAdminForm({ ...adminForm, email: e.target.value })} /></Field>
          <Field label={t("common.phone")}><Input dir="ltr" value={adminForm.phone} onChange={(e) => setAdminForm({ ...adminForm, phone: e.target.value })} /></Field>
          <Field label={t("users.permProfile")}>
            <Select value={adminForm.perm_profile} onChange={(e) => setAdminForm({ ...adminForm, perm_profile: e.target.value })}>
              <option value="">{t("users.profile_admin")}</option>
              <option value="accountant">{t("users.profile_accountant")}</option>
              <option value="receptionist">{t("users.profile_receptionist")}</option>
              {me?.role === "super_admin" && <option value="owner">{t("users.profile_owner")}</option>}
            </Select>
          </Field>
          <Field label={t("auth.password")} hint={t("activation.autoPassword")}>
            <Input dir="ltr" type="password" value={adminForm.password} onChange={(e) => setAdminForm({ ...adminForm, password: e.target.value })} />
          </Field>
        </FormRow>
        {adminError && <p className="mt-3 text-xs text-rose-600">{adminError}</p>}
      </Modal>

      {/* ---------------- create teacher modal (Phase 2) ---------------- */}
      <Modal
        open={teacherOpen}
        onClose={() => setTeacherOpen(false)}
        title={t("users.addTeacher")}
        wide
        footer={
          <>
            <Button variant="ghost" onClick={() => setTeacherOpen(false)}>{t("common.cancel")}</Button>
            <Button onClick={createTeacher} loading={savingTeacher}>{t("common.create")}</Button>
          </>
        }
      >
        <FormRow>
          <Field label={t("common.firstName")} required><Input value={teacherForm.first_name} onChange={(e) => setTeacherForm({ ...teacherForm, first_name: e.target.value })} /></Field>
          <Field label={t("common.lastName")} required><Input value={teacherForm.last_name} onChange={(e) => setTeacherForm({ ...teacherForm, last_name: e.target.value })} /></Field>
          <Field label={t("students.nameAr")}><Input value={teacherForm.name_ar} onChange={(e) => setTeacherForm({ ...teacherForm, name_ar: e.target.value })} /></Field>
          <Field label={t("common.gender")}>
            <Select value={teacherForm.gender} onChange={(e) => setTeacherForm({ ...teacherForm, gender: e.target.value })}>
              <option value="">{t("common.select")}</option>
              <option value="male">{t("common.male")}</option>
              <option value="female">{t("common.female")}</option>
            </Select>
          </Field>
          <Field label={t("common.phone")}><Input dir="ltr" value={teacherForm.phone} onChange={(e) => setTeacherForm({ ...teacherForm, phone: e.target.value })} /></Field>
          <Field label={t("common.email")}><Input dir="ltr" value={teacherForm.email} onChange={(e) => setTeacherForm({ ...teacherForm, email: e.target.value })} /></Field>
          <Field label={t("teachers.specialization")}><Input value={teacherForm.specialization} onChange={(e) => setTeacherForm({ ...teacherForm, specialization: e.target.value })} /></Field>
          <Field label={t("teachers.hireDate")}><Input dir="ltr" type="date" value={teacherForm.hire_date} onChange={(e) => setTeacherForm({ ...teacherForm, hire_date: e.target.value })} /></Field>
          <Field label={t("common.address")}><Input value={teacherForm.address} onChange={(e) => setTeacherForm({ ...teacherForm, address: e.target.value })} /></Field>
          <Field label={t("users.username")} hint={t("users.autoUsername")}>
            <Input dir="ltr" value={teacherForm.username} onChange={(e) => setTeacherForm({ ...teacherForm, username: e.target.value })} />
          </Field>
          <Field label={t("activation.method")} required>
            <Select value={teacherForm.activation} onChange={(e) => setTeacherForm({ ...teacherForm, activation: e.target.value })}>
              {ACTIVATIONS.map((a) => <option key={a.value} value={a.value}>{t(a.labelKey)}</option>)}
            </Select>
          </Field>
          {teacherForm.activation === "temp_password" && (
            <Field label={t("auth.password")} hint={t("activation.autoPassword")}>
              <Input dir="ltr" type="password" value={teacherForm.password} onChange={(e) => setTeacherForm({ ...teacherForm, password: e.target.value })} />
            </Field>
          )}
          <Field label={t("users.subjectsTaught")}>
            <div className="flex flex-wrap gap-1.5 border border-navy-200 rounded-lg p-2 max-h-28 overflow-y-auto">
              {subjects.map((s) => (
                <label key={s.id} className="flex items-center gap-1 text-xs text-navy-700">
                  <input type="checkbox" checked={teacherSubjects.includes(s.id)} onChange={(e) =>
                    setTeacherSubjects(e.target.checked ? [...teacherSubjects, s.id] : teacherSubjects.filter((x) => x !== s.id))
                  } />
                  {s.label}
                </label>
              ))}
            </div>
          </Field>
          <Field label={t("users.assignedClasses")}>
            <div className="flex flex-wrap gap-1.5 border border-navy-200 rounded-lg p-2 max-h-28 overflow-y-auto">
              {classes.map((c) => (
                <label key={c.id} className="flex items-center gap-1 text-xs text-navy-700">
                  <input type="checkbox" checked={teacherClasses.includes(c.id)} onChange={(e) =>
                    setTeacherClasses(e.target.checked ? [...teacherClasses, c.id] : teacherClasses.filter((x) => x !== c.id))
                  } />
                  {c.label}
                </label>
              ))}
            </div>
          </Field>
        </FormRow>
        <p className="mt-2 text-[11px] text-navy-400">{t("users.scheduleHint")}</p>
        {teacherError && <p className="mt-3 text-xs text-rose-600">{teacherError}</p>}
      </Modal>

      {/* ---------------- create parent modal (Phase 3) ---------------- */}
      <Modal
        open={parentOpen}
        onClose={() => setParentOpen(false)}
        title={t("users.addParent")}
        wide
        footer={
          <>
            <Button variant="ghost" onClick={() => setParentOpen(false)}>{t("common.cancel")}</Button>
            <Button onClick={createParent} loading={savingParent}>{t("common.create")}</Button>
          </>
        }
      >
        <FormRow>
          <Field label={t("common.firstName")} required><Input value={parentForm.first_name} onChange={(e) => setParentForm({ ...parentForm, first_name: e.target.value })} /></Field>
          <Field label={t("common.lastName")} required><Input value={parentForm.last_name} onChange={(e) => setParentForm({ ...parentForm, last_name: e.target.value })} /></Field>
          <Field label={t("students.nameAr")}><Input value={parentForm.name_ar} onChange={(e) => setParentForm({ ...parentForm, name_ar: e.target.value })} /></Field>
          <Field label={t("parents.relationship")} required>
            <Select value={parentForm.relationship} onChange={(e) => setParentForm({ ...parentForm, relationship: e.target.value })}>
              <option value="father">{t("parents.relFather")}</option>
              <option value="mother">{t("parents.relMother")}</option>
              <option value="guardian">{t("parents.relGuardian")}</option>
            </Select>
          </Field>
          <Field label={t("common.phone")} required><Input dir="ltr" value={parentForm.phone} onChange={(e) => setParentForm({ ...parentForm, phone: e.target.value })} /></Field>
          <Field label={t("parents.phone2")}><Input dir="ltr" value={parentForm.phone_2} onChange={(e) => setParentForm({ ...parentForm, phone_2: e.target.value })} /></Field>
          <Field label={t("common.email")}><Input dir="ltr" value={parentForm.email} onChange={(e) => setParentForm({ ...parentForm, email: e.target.value })} /></Field>
          <Field label={t("common.address")}><Input value={parentForm.address} onChange={(e) => setParentForm({ ...parentForm, address: e.target.value })} /></Field>
          <Field label={t("parents.occupation")}><Input value={parentForm.occupation} onChange={(e) => setParentForm({ ...parentForm, occupation: e.target.value })} /></Field>
          <Field label={t("users.username")} hint={t("users.autoUsername")}>
            <Input dir="ltr" value={parentForm.username} onChange={(e) => setParentForm({ ...parentForm, username: e.target.value })} />
          </Field>
          <Field label={t("activation.method")} required>
            <Select value={parentForm.activation} onChange={(e) => setParentForm({ ...parentForm, activation: e.target.value })}>
              {ACTIVATIONS.map((a) => <option key={a.value} value={a.value}>{t(a.labelKey)}</option>)}
            </Select>
          </Field>
          {parentForm.activation === "temp_password" && (
            <Field label={t("auth.password")} hint={t("activation.autoPassword")}>
              <Input dir="ltr" type="password" value={parentForm.password} onChange={(e) => setParentForm({ ...parentForm, password: e.target.value })} />
            </Field>
          )}
          <Field label={t("users.linkChildren")} hint={t("users.multiChildren")}>
            <div className="flex flex-wrap gap-1.5 border border-navy-200 rounded-lg p-2 max-h-32 overflow-y-auto">
              {students.map((s) => (
                <label key={s.id} className="flex items-center gap-1 text-xs text-navy-700">
                  <input type="checkbox" checked={parentChildren.includes(s.id)} onChange={(e) =>
                    setParentChildren(e.target.checked ? [...parentChildren, s.id] : parentChildren.filter((x) => x !== s.id))
                  } />
                  <span>{s.label}</span>
                  <span className="font-mono text-[10px] text-navy-400" dir="ltr">{s.student_no}</span>
                </label>
              ))}
            </div>
          </Field>
          <Field label={t("users.custodyNote")}><Input value={parentForm.custody_note} onChange={(e) => setParentForm({ ...parentForm, custody_note: e.target.value })} /></Field>
        </FormRow>
        {parentError && <p className="mt-3 text-xs text-rose-600">{parentError}</p>}
      </Modal>

      {/* ---------------- credentials / activation result ---------------- */}
      <Modal open={!!created} onClose={() => setCreated(null)} title={t("activation.resultTitle")} footer={<Button onClick={() => setCreated(null)}>{t("common.close")}</Button>}>
        {created && (
          <div className="space-y-3 text-sm">
            <p className="text-navy-600">{t("activation.accountCreated")} <span className="font-mono text-navy-900" dir="ltr">{created.username}</span></p>
            {created.tempPassword && (
              <div className="rounded-lg bg-amber-50 border border-amber-200 p-3">
                <p className="text-xs text-amber-700 font-medium mb-1">{t("activation.tempPasswordOnce")}</p>
                <p className="font-mono text-lg tracking-wide text-navy-900" dir="ltr">{created.tempPassword}</p>
                <p className="text-[11px] text-amber-600 mt-1">{t("activation.mustChange")}</p>
              </div>
            )}
            {created.code && (
              <div className="rounded-lg bg-teal-50 border border-teal-200 p-3">
                <p className="text-xs text-teal-700 font-medium mb-1">{t("activation.invitationCode")}</p>
                <p className="font-mono text-lg text-navy-900" dir="ltr">{created.code}</p>
              </div>
            )}
            {created.token && (
              <div className="rounded-lg bg-navy-50 border border-navy-200 p-3 break-all">
                <p className="text-xs text-navy-600 font-medium mb-1">{t("activation.setupUrl")}</p>
                <p className="text-xs font-mono text-navy-800" dir="ltr">{created.url ?? `/activate?token=${created.token}`}</p>
                {created.expiresAt && <p className="text-[11px] text-navy-400 mt-1">{t("activation.expiresAt")}: {fmtDate(created.expiresAt)}</p>}
              </div>
            )}
            {created.token && (
              <div className="flex items-center gap-2">
                <a href={`/print/activation/${rows.find((r) => r.username === created.username)?.id ?? ""}`} target="_blank" className="text-xs font-medium text-teal-700 hover:underline">
                  {t("activation.printCard")}
                </a>
                <button
                  className="text-xs font-medium text-navy-500 hover:text-navy-800"
                  onClick={() => { const u = created.url ?? `/activate?token=${created.token}`; void navigator.clipboard?.writeText(u.startsWith("http") ? u : `${window.location.origin}${u}`); toast("success", t("activation.copied")); }}
                >
                  {t("activation.copyLink")}
                </button>
              </div>
            )}
            {created.children && created.children.length > 0 && (
              <p className="text-xs text-navy-500">{t("activation.linkedChildren")}: {created.children.map((c) => c.student_no).join(", ")}</p>
            )}
          </div>
        )}
      </Modal>

      {/* ---------------- reset password modal ---------------- */}
      <Modal
        open={!!resetTarget}
        onClose={() => setResetTarget(null)}
        title={t("users.resetPassword")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setResetTarget(null)}>{t("common.cancel")}</Button>
            <Button onClick={resetPassword} loading={resetting} disabled={newPassword.length < 6}>{t("common.confirm")}</Button>
          </>
        }
      >
        <Field label={t("auth.newPassword")} required hint={t("users.weakPassword")}>
          <Input dir="ltr" type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
        </Field>
      </Modal>

      {/* ---------------- manage children links modal ---------------- */}
      <Modal
        open={!!linksTarget}
        onClose={() => setLinksTarget(null)}
        title={t("users.manageLinks")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setLinksTarget(null)}>{t("common.cancel")}</Button>
            <Button onClick={saveLinks} loading={linksSaving}>{t("common.save")}</Button>
          </>
        }
      >
        {linksTarget && (
          <>
            <p className="text-xs text-navy-500 mb-2">{linksTarget.full_name}</p>
            <div className="flex flex-wrap gap-1.5 border border-navy-200 rounded-lg p-2 max-h-48 overflow-y-auto">
              {students.map((s) => (
                <label key={s.id} className="flex items-center gap-1 text-xs text-navy-700">
                  <input type="checkbox" checked={linkStudents.includes(s.id)} onChange={(e) =>
                    setLinkStudents(e.target.checked ? [...linkStudents, s.id] : linkStudents.filter((x) => x !== s.id))
                  } />
                  <span>{s.label}</span>
                  <span className="font-mono text-[10px] text-navy-400" dir="ltr">{s.student_no}</span>
                </label>
              ))}
            </div>
          </>
        )}
      </Modal>

      {/* ---------------- import preview modal ---------------- */}
      <Modal
        open={!!preview}
        onClose={() => setPreview(null)}
        title={t("import.previewTitle")}
        wide
        footer={
          <>
            <Button variant="ghost" onClick={() => setPreview(null)}>{t("common.cancel")}</Button>
            <Button onClick={confirmImport} loading={importing} disabled={!preview || preview.summary.valid === 0}>
              {t("import.confirm")} ({preview?.summary.valid ?? 0})
            </Button>
          </>
        }
      >
        {preview && (
          <div className="space-y-3">
            <p className="text-xs text-navy-600">{preview.filename} — {t("import.summaryLine", { total: preview.summary.total, valid: preview.summary.valid, dup: preview.summary.duplicates, invalid: preview.summary.invalid })}</p>
            <div className="max-h-72 overflow-y-auto border border-navy-100 rounded-lg">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-navy-50">
                  <tr className="text-navy-500">
                    <th className="text-start p-2 font-medium">#</th>
                    <th className="text-start p-2 font-medium">{t("common.fullName")}</th>
                    <th className="text-start p-2 font-medium">{t("users.username")}</th>
                    <th className="text-start p-2 font-medium">{t("common.status")}</th>
                    <th className="text-start p-2 font-medium">{t("import.errors")}</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map((r) => (
                    <tr key={r.row_no} className="border-t border-navy-50">
                      <td className="p-2 text-navy-400">{r.row_no}</td>
                      <td className="p-2 text-navy-800">{r.fields.first_name} {r.fields.last_name}</td>
                      <td className="p-2 font-mono text-navy-600" dir="ltr">{r.fields.username}</td>
                      <td className="p-2">
                        <Badge tone={r.status === "valid" ? "green" : r.status === "duplicate" ? "amber" : "red"}>
                          {t(`import.status_${r.status}`)}
                        </Badge>
                      </td>
                      <td className="p-2 text-rose-600 text-[11px]">{r.errors.map((e) => t(`import.err_${e.split(":")[0]}`)).filter((v, i, a) => a.indexOf(v) === i).join(" · ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Modal>

      {/* ---------------- import report modal ---------------- */}
      <Modal open={!!report} onClose={() => setReport(null)} title={t("import.reportTitle")} footer={<Button onClick={() => setReport(null)}>{t("common.close")}</Button>}>
        {report && (
          <div className="space-y-3">
            <div className="grid grid-cols-5 gap-2 text-center">
              {[
                ["total", report.total, "navy"],
                ["imported", report.imported, "green"],
                ["duplicates", report.duplicates, "amber"],
                ["invalid", report.invalid, "red"],
                ["failed", report.failed, "gray"],
              ].map(([k, v, tone]) => (
                <div key={k as string} className="rounded-lg border border-navy-100 p-2">
                  <p className="text-lg font-bold text-navy-900">{v as number}</p>
                  <p className="text-[10px] text-navy-500">{t(`import.${k}`)}</p>
                </div>
              ))}
            </div>
            {report.credentials.length > 0 && (
              <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 max-h-40 overflow-y-auto">
                <p className="text-xs text-amber-700 font-medium mb-1">{t("import.credentialsOnce")}</p>
                {report.credentials.map((c) => (
                  <p key={c.row_no} className="text-xs font-mono text-navy-800" dir="ltr">
                    {c.username} — {c.password}
                  </p>
                ))}
              </div>
            )}
            {reportJobId && <a href={`/api/import/${reportJobId}/errors`} className="text-xs font-medium text-teal-700 hover:underline">{t("import.errorReport")}</a>}
          </div>
        )}
      </Modal>
    </div>
  );
}
