"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { BadgeCheck, Ban, RefreshCw, Save, CalendarClock, History, CreditCard, ShieldAlert, ShieldOff, ShieldCheck } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { useApp } from "@/components/providers/app-provider";
import { apiFetch, apiGet } from "@/lib/offline";
import { PageHeader } from "@/components/ui/stat";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import { Field, Input, Select, FormRow } from "@/components/ui/field";

interface SchoolInfo {
  id: number; code: string; name_en: string; name_fr: string | null; name_ar: string | null;
  address: string | null; phone: string | null; email: string | null; status: string; created_at: string;
}
/** Upgrade 0005 — the subscription snapshot the Super Admin controls here. */
interface SubscriptionInfo {
  school_id: number; school_status: string;
  subscription_status: "active" | "inactive" | "suspended";
  license_state: string | null;
  setup_fee: number; annual_fee: number;
  expires_at: string | null; license_no: string | null;
  effective: string;
}
interface LicenseInfo {
  license_no: string; plan_code: string; plan_name: string; status: string; state: string;
  expires_at: string | null; grace_days: number; last_validated_at: string | null;
  usage: { kind: string; used: number; max: number }[];
}
interface UserRow { id: number; username: string; role: string; full_name: string; status: string; active: number; last_login_at: string | null; }
interface HistoryRow { id: number; action: string; note: string | null; created_at: string; old_plan: string | null; new_plan: string | null; actor: string | null; }
interface PlanRow { id: number; code: string; name: string; }

const STATE_TONES: Record<string, "green" | "amber" | "red" | "gray" | "violet"> = {
  active: "green", trial: "violet", grace: "amber", expired: "red", suspended: "gray",
};
/** Effective-subscription badge tones (upgrade 0005). */
const SUB_TONES: Record<string, "green" | "amber" | "red" | "gray" | "violet"> = {
  active: "green", trial: "violet", grace: "amber", inactive: "gray", expired: "red", suspended: "red",
};

export default function OwnerSchoolClient() {
  const { id } = useParams<{ id: string }>();
  const { t, fmtDate } = useLang();
  const { toast } = useApp();
  const [info, setInfo] = useState<SchoolInfo | null>(null);
  const [subscription, setSubscription] = useState<SubscriptionInfo | null>(null);
  const [license, setLicense] = useState<LicenseInfo | null>(null);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingInfo, setSavingInfo] = useState(false);
  const [extendDays, setExtendDays] = useState("30");
  const [newPlan, setNewPlan] = useState("");
  // pending subscription lever awaiting confirmation (null = no dialog open)
  const [pendingLever, setPendingLever] = useState<"inactive" | "suspended" | null>(null);
  const [leverBusy, setLeverBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const data = await apiGet<{ school: SchoolInfo; subscription: SubscriptionInfo | null; license: LicenseInfo | null; users: UserRow[]; history: HistoryRow[] }>(`/api/schools/${id}`);
    if (data) {
      setInfo(data.school);
      setSubscription(data.subscription ?? null);
      setLicense(data.license);
      setUsers(data.users ?? []);
      setHistory(data.history ?? []);
    }
    const pl = await apiGet<{ rows: PlanRow[] }>("/api/plans");
    if (pl) setPlans(pl.rows ?? []);
    setLoading(false);
  }, [id]);

  useEffect(() => { void load(); }, [load]);

  async function saveInfo() {
    if (!info) return;
    setSavingInfo(true);
    try {
      await apiFetch(`/api/schools/${id}`, {
        method: "PATCH",
        body: {
          name_en: info.name_en, name_fr: info.name_fr ?? "", name_ar: info.name_ar ?? "",
          address: info.address ?? "", phone: info.phone ?? "", email: info.email ?? "",
        },
      });
      toast("success", t("common.saved"));
    } catch { toast("error", t("common.error")); } finally { setSavingInfo(false); }
  }

  async function licenseAction(action: string, extra: Record<string, unknown> = {}) {
    try {
      await apiFetch(`/api/schools/${id}`, { method: "PATCH", body: { license: { action, ...extra } } });
      toast("success", t("common.saved"));
      void load();
    } catch { toast("error", t("common.error")); }
  }

  /** Upgrade 0005 — set the school's subscription lever (activate is immediate,
   * deactivate/suspend ask for confirmation first). */
  async function setLever(status: "active" | "inactive" | "suspended") {
    setLeverBusy(true);
    try {
      await apiFetch(`/api/schools/${id}`, { method: "PATCH", body: { subscription_status: status } });
      toast("success", t("common.saved"));
      setPendingLever(null);
      void load();
    } catch { toast("error", t("common.error")); } finally { setLeverBusy(false); }
  }

  if (loading || !info) return <div className="p-6 text-sm text-navy-500">{t("common.loading")}</div>;

  return (
    <div>
      <PageHeader title={info.name_en} subtitle={`${info.code} · ${t("schools.licenseNo")}: ${license?.license_no ?? "—"}`} />

      <div className="grid lg:grid-cols-2 gap-4 mb-4">
        {/* school info */}
        <Card>
          <h3 className="font-semibold text-navy-900 text-sm mb-3">{t("schools.info")}</h3>
          <FormRow>
            <Field label={t("schools.nameEn")} required><Input dir="ltr" value={info.name_en} onChange={(e) => setInfo({ ...info, name_en: e.target.value })} /></Field>
            <Field label={t("schools.nameFr")}><Input dir="ltr" value={info.name_fr ?? ""} onChange={(e) => setInfo({ ...info, name_fr: e.target.value })} /></Field>
            <Field label={t("schools.nameAr")}><Input value={info.name_ar ?? ""} onChange={(e) => setInfo({ ...info, name_ar: e.target.value })} /></Field>
            <Field label={t("common.phone")}><Input dir="ltr" value={info.phone ?? ""} onChange={(e) => setInfo({ ...info, phone: e.target.value })} /></Field>
            <Field label={t("common.email")}><Input dir="ltr" value={info.email ?? ""} onChange={(e) => setInfo({ ...info, email: e.target.value })} /></Field>
            <Field label={t("common.address")}><Input value={info.address ?? ""} onChange={(e) => setInfo({ ...info, address: e.target.value })} /></Field>
          </FormRow>
          <div className="flex items-center gap-2 mt-3">
            <Button size="sm" onClick={saveInfo} loading={savingInfo}><Save className="size-3.5" /> {t("common.save")}</Button>
            <Select
              value={info.status}
              onChange={(e) => {
                setInfo({ ...info, status: e.target.value });
                void apiFetch(`/api/schools/${id}`, { method: "PATCH", body: { status: e.target.value } }).then(() => toast("success", t("common.saved")));
              }}
            >
              <option value="active">{t("common.active")}</option>
              <option value="suspended">{t("schools.suspended")}</option>
              <option value="archived">{t("common.archived")}</option>
            </Select>
          </div>
        </Card>

        {/* subscription card (upgrade 0005) — the Super Admin's three levers */}
        <Card>
          <h3 className="font-semibold text-navy-900 text-sm mb-3 flex items-center gap-2">
            <CreditCard className="size-4 text-navy-400" /> {t("subscription.title")}
          </h3>
          {subscription ? (
            <>
              <div className="flex flex-wrap items-center gap-2 mb-3">
                <Badge tone={SUB_TONES[subscription.effective] ?? "gray"}>{t(`subscription.state_${subscription.effective}`)}</Badge>
                {subscription.subscription_status !== subscription.effective && (
                  <span className="text-[11px] text-navy-400">
                    {t("subscription.status")}: {t(`subscription.state_${subscription.subscription_status}`)}
                  </span>
                )}
                <span className="text-xs text-navy-500">{t("subscription.expiresAt")}: {subscription.expires_at ? fmtDate(subscription.expires_at) : "—"}</span>
              </div>
              <div className="grid grid-cols-2 gap-2 mb-3">
                <div className="rounded-lg bg-navy-50 px-3 py-2">
                  <p className="text-[11px] text-navy-500">{t("subscription.setupFee")}</p>
                  <p className="text-sm font-semibold text-navy-900" dir="ltr">{subscription.setup_fee} {t("subscription.madOnce")}</p>
                </div>
                <div className="rounded-lg bg-navy-50 px-3 py-2">
                  <p className="text-[11px] text-navy-500">{t("subscription.annualFee")}</p>
                  <p className="text-sm font-semibold text-navy-900" dir="ltr">{subscription.annual_fee} {t("subscription.madYear")}</p>
                </div>
              </div>
              {(subscription.effective === "inactive" || subscription.effective === "suspended" || subscription.effective === "expired") && (
                <p className="flex items-center gap-1.5 text-[11px] text-rose-600 mb-3">
                  <ShieldAlert className="size-3.5" /> {t("subscription.syncBlocked")}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" disabled={subscription.subscription_status === "active"} onClick={() => void setLever("active")}>
                  <ShieldCheck className="size-3.5" /> {t("subscription.activate")}
                </Button>
                <Button size="sm" variant="outline" disabled={subscription.subscription_status === "inactive"} onClick={() => setPendingLever("inactive")}>
                  <ShieldOff className="size-3.5" /> {t("subscription.deactivate")}
                </Button>
                <Button size="sm" variant="outline" disabled={subscription.subscription_status === "suspended"} onClick={() => setPendingLever("suspended")}>
                  <Ban className="size-3.5" /> {t("subscription.suspend")}
                </Button>
              </div>
            </>
          ) : (
            <p className="text-xs text-navy-400">{t("common.loading")}</p>
          )}
        </Card>

        {/* license card */}
        <Card>
          <h3 className="font-semibold text-navy-900 text-sm mb-3 flex items-center gap-2">
            <BadgeCheck className="size-4 text-teal-600" /> {t("schools.license")}
          </h3>
          {license ? (
            <>
              <div className="flex flex-wrap items-center gap-2 mb-3">
                <Badge tone={STATE_TONES[license.state] ?? "gray"}>{t(`license.state_${license.state}`)}</Badge>
                <Badge tone="navy">{license.plan_name}</Badge>
                <span className="text-xs text-navy-500">{t("schools.expiresAt")}: {license.expires_at ? fmtDate(license.expires_at) : "—"}</span>
                <span className="text-xs text-navy-400">· {t("schools.graceDays")}: {license.grace_days}</span>
              </div>
              <div className="space-y-2 mb-3">
                {license.usage.map((u) => (
                  <div key={u.kind}>
                    <div className="flex justify-between text-[11px] text-navy-600 mb-0.5">
                      <span>{t(`license.kind_${u.kind}`)}</span>
                      <span dir="ltr">{u.used} / {u.max}</span>
                    </div>
                    <div className="h-1.5 bg-navy-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full ${u.used >= u.max ? "bg-rose-500" : u.used / Math.max(1, u.max) > 0.8 ? "bg-amber-500" : "bg-teal-500"}`}
                        style={{ width: `${Math.min(100, (u.used / Math.max(1, u.max)) * 100)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-navy-400 mb-3">{t("license.lastValidated")}: {license.last_validated_at ? fmtDate(license.last_validated_at) : "—"}</p>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" onClick={() => licenseAction("renew")}><RefreshCw className="size-3.5" /> {t("license.renew")}</Button>
                <div className="flex items-center gap-1">
                  <Input dir="ltr" value={extendDays} onChange={(e) => setExtendDays(e.target.value)} className="w-20 h-8 text-xs" />
                  <Button size="sm" variant="outline" onClick={() => licenseAction("extend", { grace_days: Number(extendDays) || 30 })}><CalendarClock className="size-3.5" /> {t("license.extend")}</Button>
                </div>
                {license.state !== "suspended" ? (
                  <Button size="sm" variant="outline" onClick={() => licenseAction("suspend")}><Ban className="size-3.5" /> {t("license.suspend")}</Button>
                ) : (
                  <Button size="sm" variant="outline" onClick={() => licenseAction("activate")}><RefreshCw className="size-3.5" /> {t("license.activate")}</Button>
                )}
              </div>
              <div className="flex items-center gap-2 mt-3 pt-3 border-t border-navy-100">
                <Select value={newPlan} onChange={(e) => setNewPlan(e.target.value)} className="h-8 text-xs">
                  <option value="">{t("schools.selectPlan")}</option>
                  {plans.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}
                </Select>
                <Button size="sm" disabled={!newPlan} onClick={() => licenseAction("assign_plan", { plan_id: Number(newPlan) })}>{t("license.assignPlan")}</Button>
              </div>
            </>
          ) : (
            <div className="flex items-center gap-2">
              <Select value={newPlan} onChange={(e) => setNewPlan(e.target.value)} className="h-8 text-xs">
                <option value="">{t("schools.selectPlan")}</option>
                {plans.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}
              </Select>
              <Button size="sm" disabled={!newPlan} onClick={() => licenseAction("assign_plan", { plan_id: Number(newPlan) })}>{t("license.assignPlan")}</Button>
            </div>
          )}
        </Card>
      </div>

      {/* users of this school */}
      <Card>
        <h3 className="font-semibold text-navy-900 text-sm mb-3">{t("schools.users")} ({users.length})</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-start text-navy-500 border-b border-navy-100">
                <th className="text-start py-2 font-medium">{t("users.username")}</th>
                <th className="text-start py-2 font-medium">{t("users.role")}</th>
                <th className="text-start py-2 font-medium">{t("common.fullName")}</th>
                <th className="text-start py-2 font-medium">{t("common.status")}</th>
                <th className="text-start py-2 font-medium">{t("users.lastLogin")}</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} className="border-b border-navy-50 last:border-0">
                  <td className="py-2 font-mono text-navy-700" dir="ltr">{u.username}</td>
                  <td className="py-2 text-navy-600">{t(`users.role_${u.role}`)}</td>
                  <td className="py-2 text-navy-800">{u.full_name}</td>
                  <td className="py-2"><Badge tone={u.status === "active" ? "green" : u.status === "pending" ? "amber" : "gray"}>{t(`users.status_${u.status}`)}</Badge></td>
                  <td className="py-2 text-navy-400">{u.last_login_at ? fmtDate(u.last_login_at) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* subscription history */}
      <Card>
        <h3 className="font-semibold text-navy-900 text-sm mb-3 flex items-center gap-2"><History className="size-4 text-navy-400" /> {t("schools.subscriptionHistory")}</h3>
        {history.length === 0 ? (
          <p className="text-xs text-navy-400">{t("common.noData")}</p>
        ) : (
          <ul className="space-y-1.5">
            {history.map((h) => (
              <li key={h.id} className="flex items-center gap-2 text-xs text-navy-600">
                <span className="font-mono text-navy-400" dir="ltr">{fmtDate(h.created_at)}</span>
                <Badge tone="navy">{h.action}</Badge>
                {h.old_plan && h.new_plan && <span>{h.old_plan} → {h.new_plan}</span>}
                {h.note && <span className="text-navy-400">{h.note}</span>}
              </li>
            ))}
          </ul>
        )}
      </Card>
      {/* lever confirmation (upgrade 0005) — deactivate/suspend are destructive enough to double-check */}
      <Modal
        open={pendingLever !== null}
        onClose={() => setPendingLever(null)}
        title={pendingLever === "suspended" ? t("subscription.suspend") : t("subscription.deactivate")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setPendingLever(null)}>{t("common.cancel")}</Button>
            <Button
              variant={pendingLever === "suspended" ? "danger" : "primary"}
              loading={leverBusy}
              onClick={() => pendingLever && void setLever(pendingLever)}
            >
              {pendingLever === "suspended" ? t("subscription.suspend") : t("subscription.deactivate")}
            </Button>
          </>
        }
      >
        <p className="text-sm text-navy-700">
          {pendingLever === "suspended" ? t("subscription.confirmSuspend") : t("subscription.confirmDeactivate")}
        </p>
      </Modal>
    </div>
  );
}
