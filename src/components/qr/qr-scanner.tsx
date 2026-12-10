"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, CameraOff, QrCode, RefreshCw, CheckCircle2, XCircle, AlertTriangle, UserCheck } from "lucide-react";
import jsQR from "jsqr";
import { useLang } from "@/components/providers/lang-provider";
import { useApp } from "@/components/providers/app-provider";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Field, Input, Select } from "@/components/ui/field";
import { apiGet, apiFetch, OutboxQueuedError } from "@/lib/offline";

/**
 * QR attendance scanner.
 *
 * - Camera scanning (jsQR, entirely local decoding) + manual token entry.
 * - Online: identity validation happens server-side (/api/attendance/scan
 *   preview + confirm) — the authoritative check.
 * - Offline: the class roster (with token hashes only) is cached in
 *   localStorage; the scanned token is hashed locally and matched against the
 *   cached hashes, the identity is shown, and the confirmed attendance is
 *   queued in the offline outbox until reconnection. Nothing is claimed sent
 *   until the server confirms.
 */

interface RosterEntry {
  student_id: number;
  student_no: string;
  first_name: string;
  last_name: string;
  name_ar: string | null;
  class_id: number;
  class_name: string | null;
  token_hash: string | null;
  qr_status: string | null;
}

interface Manifest {
  class_id: number;
  class_name: string;
  generated_at: string;
  today: string;
  roster: RosterEntry[];
}

interface ScanResult {
  result: "matched" | "confirmed" | "duplicate" | "revoked" | "unknown" | "offline-queued" | "error";
  student?: {
    id: number;
    student_no: string;
    first_name: string;
    last_name: string;
    name_ar?: string | null;
    class_name?: string | null;
    academic_year?: string | null;
    photo_url?: string | null;
    gender?: string;
  };
  date?: string;
  existing?: { id: number; status: string; date: string } | null;
  message?: string;
}

async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text.trim().toUpperCase());
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function QrScanner({ classes }: { classes: { id: number; name: string }[] }) {
  const { t } = useLang();
  const { online, pending } = useApp();

  const [classId, setClassId] = useState<number>(classes[0]?.id ?? 0);
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [manLoading, setManLoading] = useState(false);
  const [camOn, setCamOn] = useState(false);
  const [camError, setCamError] = useState<string | null>(null);
  const [manualToken, setManualToken] = useState("");
  const [result, setResult] = useState<ScanResult | null>(null);
  const [busy, setBusy] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastScannedRef = useRef<{ token: string; at: number } | null>(null);
  const dateRef = useRef<string>("");

  // date is computed once per mount (scanner used during one session/day)
  useEffect(() => {
    dateRef.current = new Date().toISOString().slice(0, 10);
  }, []);

  // ---- token validation ----
  const handleTokenRef = useRef<(token: string) => Promise<void>>(async () => {});

  // ---- roster cache (offline validation) ----
  const loadManifest = useCallback(async (cid: number, force = false) => {
    if (!cid) return;
    const key = `edupilot_qr_manifest_${cid}`;
    if (!force) {
      try {
        const cached = localStorage.getItem(key);
        if (cached) {
          const m = JSON.parse(cached) as Manifest;
          if (m.roster?.length) {
            setManifest(m);
            return;
          }
        }
      } catch {}
    }
    setManLoading(true);
    const m = await apiGet<Manifest>(`/api/qr/manifest?class_id=${cid}`);
    setManLoading(false);
    if (m && m.roster) {
      setManifest(m);
      try {
        localStorage.setItem(key, JSON.stringify(m));
      } catch {}
    }
  }, []);

  useEffect(() => {
    if (classId) void loadManifest(classId);
  }, [classId, loadManifest]);

  // ---- camera lifecycle ----
  const stopCamera = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;
    setCamOn(false);
  }, []);

  const tick = useCallback(() => {
    const video = videoRef.current;
    if (!video || video.readyState !== video.HAVE_ENOUGH_DATA) {
      rafRef.current = requestAnimationFrame(tick);
      return;
    }
    const w = 320;
    const h = Math.max(1, Math.round((video.videoHeight / (video.videoWidth || 1)) * w)) || 240;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, w, h);
    const img = ctx.getImageData(0, 0, w, h);
    const code = jsQR(img.data, img.width, img.height, { inversionAttempts: "dontInvert" });
    if (code && code.data) {
      const now = Date.now();
      const same = lastScannedRef.current && lastScannedRef.current.token === code.data && now - lastScannedRef.current.at < 2500;
      if (!same) {
        lastScannedRef.current = { token: code.data, at: now };
        stopCamera();
        void handleTokenRef.current(code.data);
        return;
      }
    }
    rafRef.current = requestAnimationFrame(tick);
  }, [stopCamera]);

  const startCamera = useCallback(async () => {
    setCamError(null);
    setResult(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
        audio: false,
      });
      streamRef.current = stream;
      setCamOn(true);
      // wait for the <video> element to mount with the new stream
      window.setTimeout(() => {
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          void video.play().catch(() => {});
          rafRef.current = requestAnimationFrame(tick);
        }
      }, 80);
    } catch (err) {
      const name = (err as { name?: string }).name;
      setCamError(name === "NotAllowedError" ? "perm" : "none");
      setCamOn(false);
    }
  }, [tick]);

  useEffect(() => stopCamera, [stopCamera]);

  // ---- token validation ----
  const handleToken = useCallback(
    async (rawToken: string) => {
      const token = rawToken.trim().toUpperCase();
      setBusy(true);
      setResult(null);
      const offlineLookup = async () => {
        // offline: hash locally and match against the cached roster
        const hash = await sha256Hex(token);
        const entry = manifest?.roster.find((r) => r.token_hash === hash);
        if (!entry) {
          setResult({ result: manifest ? "unknown" : "error", message: manifest ? undefined : "no-roster" });
        } else if (entry.qr_status !== "active") {
          setResult({ result: "revoked" });
        } else {
          setResult({
            result: "matched",
            student: {
              id: entry.student_id,
              student_no: entry.student_no,
              first_name: entry.first_name,
              last_name: entry.last_name,
              name_ar: entry.name_ar,
              class_name: entry.class_name,
            },
          });
        }
      };
      try {
        if (online) {
          // authoritative server validation (identity preview);
          // when the server cannot be reached (e.g. Wi-Fi without backhaul,
          // navigator.onLine can still be true) fall back to the cached roster.
          try {
            const res = await apiFetch<ScanResult>("/api/attendance/scan", {
              method: "POST",
              body: { token, date: dateRef.current },
            });
            setResult(res);
          } catch (err) {
            if (err instanceof OutboxQueuedError) {
              // preview was queued: it only logs a lookup when replayed —
              // validate locally right away instead of waiting for the replay
              await offlineLookup();
            } else {
              throw err;
            }
          }
        } else {
          await offlineLookup();
        }
      } catch {
        setResult({ result: "error", message: "network" });
      } finally {
        setBusy(false);
      }
    },
    [online, manifest]
  );
  handleTokenRef.current = handleToken;

  // ---- confirm attendance ----
  const confirmAttendance = useCallback(async () => {
    if (!result?.student) return;
    const token = lastScannedRef.current?.token ?? manualToken.trim().toUpperCase();
    setBusy(true);
    try {
      const res = await apiFetch<ScanResult>("/api/attendance/scan", {
        method: "POST",
        body: { token, date: dateRef.current, confirm: true },
      });
      setResult(res);
    } catch (err) {
      if (err instanceof OutboxQueuedError) {
        setResult({ result: "offline-queued", student: result.student });
      } else {
        setResult({ result: "error", message: (err as { code?: string })?.code ?? "error" });
      }
    } finally {
      setBusy(false);
    }
  }, [result, manualToken]);

  const students = manifest?.roster.length ?? 0;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
      {/* ---------------- scanner side ---------------- */}
      <Card>
        <CardHeader
          title={t("qr.camera")}
          subtitle={t("qr.scanSubtitle")}
          actions={
            <Button size="sm" variant={camOn ? "outline" : "primary"} onClick={() => (camOn ? stopCamera() : void startCamera())}>
              {camOn ? <CameraOff className="size-3.5" /> : <Camera className="size-3.5" />}
              {camOn ? t("qr.stopCamera") : t("qr.startCamera")}
            </Button>
          }
        />
        <div className="px-4 pb-4 space-y-3">
          <div className="relative rounded-xl overflow-hidden bg-navy-900 aspect-video flex items-center justify-center">
            {camOn ? (
              <video ref={videoRef} className="size-full object-cover" muted playsInline />
            ) : (
              <div className="text-navy-300 text-center px-6">
                <QrCode className="size-10 mx-auto mb-2 opacity-60" />
                <p className="text-xs">{camError ? t(camError === "perm" ? "qr.cameraPerm" : "qr.noCamera") : t("qr.startCamera")}</p>
              </div>
            )}
            {camOn && <div className="absolute inset-0 pointer-events-none border-2 border-teal-400/40 m-6 rounded-lg animate-pulse" />}
          </div>

          <Field label={t("qr.manualEntry")}>
            <div className="flex gap-2">
              <Input
                value={manualToken}
                onChange={(e) => setManualToken(e.target.value)}
                placeholder="EP1-XXXXXXXX-XXXX"
                className="font-mono"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && manualToken.trim()) void handleToken(manualToken);
                }}
              />
              <Button size="sm" onClick={() => void handleToken(manualToken)} disabled={busy || !manualToken.trim()}>
                <QrCode className="size-3.5" /> {t("qr.lookup")}
              </Button>
            </div>
          </Field>
        </div>
      </Card>

      {/* ---------------- result side ---------------- */}
      <div className="space-y-4">
        <Card>
          <CardHeader title={t("qr.identity")} actions={!online ? <Badge tone="amber">{t("qr.offlineValidation")}</Badge> : undefined} />
          <div className="px-4 pb-4">
            {!result && <p className="text-xs text-navy-400 py-6 text-center">{t("qr.scanning")}</p>}

            {result?.result === "matched" && result.student && (
              <div className="space-y-4">
                <div className="flex items-center gap-4">
                  <div className="size-16 rounded-xl bg-navy-100 text-navy-600 flex items-center justify-center text-xl font-semibold shrink-0">
                    {result.student.first_name?.[0]}
                    {result.student.last_name?.[0]}
                  </div>
                  <div className="min-w-0">
                    <p className="font-semibold text-navy-900">
                      {result.student.first_name} {result.student.last_name}
                    </p>
                    {result.student.name_ar && <p dir="rtl" className="text-xs text-navy-500">{result.student.name_ar}</p>}
                    <p className="text-xs text-navy-400 font-mono">{result.student.student_no}</p>
                  </div>
                  <div className="ms-auto text-end">
                    <Badge tone="green">
                      <CheckCircle2 className="size-3" /> {t("qr.active")}
                    </Badge>
                    <p className="text-xs text-navy-500 mt-1">{result.student.class_name ?? manifest?.class_name}</p>
                    {result.student.academic_year && <p className="text-[10px] text-navy-400">{result.student.academic_year}</p>}
                  </div>
                </div>
                <Button onClick={() => void confirmAttendance()} disabled={busy} className="w-full">
                  <UserCheck className="size-4" /> {t("qr.confirmAttendance")}
                </Button>
              </div>
            )}

            {result?.result === "confirmed" && (
              <div className="py-6 text-center space-y-2">
                <CheckCircle2 className="size-10 mx-auto text-emerald-500" />
                <p className="text-sm font-medium text-navy-900">{t("qr.attendanceSaved")}</p>
                {result.student && (
                  <p className="text-xs text-navy-400">
                    {result.student.first_name} {result.student.last_name} · {result.date}
                  </p>
                )}
              </div>
            )}

            {result?.result === "duplicate" && (
              <div className="py-6 text-center space-y-2">
                <AlertTriangle className="size-10 mx-auto text-amber-500" />
                <p className="text-sm font-medium text-navy-900">{t("qr.duplicate")}</p>
                {result.existing && (
                  <p className="text-xs text-navy-400">
                    {result.existing.status} · {result.existing.date} · #{result.existing.id}
                  </p>
                )}
              </div>
            )}

            {result?.result === "offline-queued" && result.student && (
              <div className="py-6 text-center space-y-2">
                <RefreshCw className="size-10 mx-auto text-amber-500" />
                <p className="text-sm font-medium text-navy-900">{t("qr.offlineQueued")}</p>
                <p className="text-xs text-navy-400">{t("msg.pendingHint")}</p>
              </div>
            )}

            {(result?.result === "unknown" || result?.result === "revoked") && (
              <div className="py-6 text-center space-y-2">
                <XCircle className={`size-10 mx-auto ${result.result === "revoked" ? "text-rose-500" : "text-navy-300"}`} />
                <p className="text-sm font-medium text-navy-900">{t(result.result === "revoked" ? "qr.revokedMsg" : "qr.unknown")}</p>
              </div>
            )}

            {result?.result === "error" && (
              <div className="py-6 text-center">
                <XCircle className="size-10 mx-auto text-rose-500" />
                <p className="text-sm font-medium text-navy-900 mt-2">{t("common.error")}</p>
              </div>
            )}
          </div>
        </Card>

        <Card>
          <CardHeader
            title={t("qr.rosterCached", { n: students })}
            subtitle={manifest ? `${manifest.class_name} · ${manifest.generated_at.slice(0, 10)}` : undefined}
            actions={
              <Button
                size="sm"
                variant="outline"
                onClick={() => classId && void loadManifest(classId, true)}
                disabled={manLoading || !classId}
              >
                <RefreshCw className="size-3.5" /> {t("qr.refreshRoster")}
              </Button>
            }
          />
          <div className="px-4 pb-4">
            <Field label={t("common.class")}>
              <Select value={String(classId)} onChange={(e) => setClassId(Number(e.target.value))}>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
            <p className="text-[10px] text-navy-400 mt-3">{t("qr.privacyNote")}</p>
            {pending > 0 && <p className="text-[11px] text-amber-600 mt-2">{t("sync.pending", { n: pending })}</p>}
          </div>
        </Card>
      </div>
    </div>
  );
}
