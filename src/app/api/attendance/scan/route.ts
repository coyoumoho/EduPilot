import { NextRequest } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail } from "@/lib/permissions";
import { get, run } from "@/lib/db";
import { lookupToken, logScan, hashToken } from "@/lib/qr";
import { teacherClassIds } from "@/lib/permissions";
import { schoolToday } from "@/lib/settings";
import { schoolIdOf } from "@/lib/licenses";

/**
 * POST /api/attendance/scan — QR attendance, two steps:
 *
 *  1) preview: { token, date?, session_id? } → validates the credential and
 *     returns the student identity (name, class, photo) WITHOUT writing
 *     attendance. The UI shows this before the teacher confirms.
 *  2) confirm: { token, date?, session_id?, confirm: true, clientUuid } →
 *     records status 'present'. Duplicate-safe: one attendance row per
 *     (student, date, session) — a second scan of the same student on the
 *     same day returns result 'duplicate' with the existing record.
 *
 * Offline: the scanner caches /api/qr/manifest in localStorage, validates the
 * scanned token locally against the manifest, and queues the confirm mutation
 * in the offline outbox; replay is idempotent (clientUuid + sync_log).
 * Roles: teacher (own classes), admin.
 */
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  if (user.role !== "teacher" && user.role !== "admin" && user.role !== "super_admin") {
    return fail("forbidden", 403);
  }
  const SID = schoolIdOf(user);

  const body = (await req.json().catch(() => null)) as
    | {
        token?: string;
        date?: string;
        session_id?: number | null;
        confirm?: boolean;
        clientUuid?: string;
        deviceId?: string;
      }
    | null;
  const token = (body?.token ?? "").trim();
  if (!token) return fail("bad_request", 400, "missing_token");
  const date = body?.date && DATE_RE.test(body.date) ? body.date : schoolToday(SID);
  const sessionId = body?.session_id ? Number(body.session_id) : null;
  const isDemo = user.is_demo ? 1 : 0;

  // ---- credential validation (server-side, authoritative when online)
  const hit = lookupToken(token);

  if (!hit) {
    logScan({ token, studentId: null, classId: null, date, sessionId, result: "unknown", attendanceRecordId: null, scannedBy: user.id, deviceId: body?.deviceId, clientUuid: body?.clientUuid, isDemo });
    auditLog(user.id, "scan", "attendance_scan", undefined, { result: "unknown" });
    return fail("qr_unknown", 404, "unknown_token");
  }
  const { qr, student } = hit;

  // ---- tenant scope: the scanned student must belong to the acting school;
  // a foreign-school credential behaves exactly like an unknown token (its
  // existence is never confirmed)
  const own = get<{ x: number }>("SELECT 1 AS x FROM students WHERE id = ? AND school_id = ?", [student.id, SID]);
  if (!own) {
    logScan({ token, studentId: null, classId: null, date, sessionId, result: "unknown", attendanceRecordId: null, scannedBy: user.id, deviceId: body?.deviceId, clientUuid: body?.clientUuid, isDemo });
    auditLog(user.id, "scan", "attendance_scan", undefined, { result: "unknown" });
    return fail("qr_unknown", 404, "unknown_token");
  }

  if (qr.status !== "active") {
    logScan({ token, studentId: student.id, classId: student.class_id, date, sessionId, result: "revoked", attendanceRecordId: null, scannedBy: user.id, deviceId: body?.deviceId, clientUuid: body?.clientUuid, isDemo });
    auditLog(user.id, "scan", "attendance_scan", student.id, { result: "revoked" });
    return fail("qr_revoked", 409, "revoked_token");
  }

  // ---- teacher scope: student's class must be among the teacher's classes
  if (user.role === "teacher") {
    const ids = teacherClassIds(user);
    if (!ids.includes(student.class_id)) return fail("forbidden", 403, "not_your_class");
  }

  // ---- preview step: identity only, no write
  if (!body?.confirm) {
    logScan({ token, studentId: student.id, classId: student.class_id, date, sessionId, result: "matched", attendanceRecordId: null, scannedBy: user.id, deviceId: body?.deviceId, clientUuid: body?.clientUuid, isDemo });
    return ok({
      result: "matched",
      student: {
        id: student.id,
        student_no: student.student_no,
        first_name: student.first_name,
        last_name: student.last_name,
        name_ar: student.name_ar,
        photo_url: student.photo_url,
        class_id: student.class_id,
        class_name: student.class_name,
        academic_year: student.academic_year,
        gender: student.gender,
      },
      date,
    });
  }

  // ---- confirm step: idempotent duplicate-safe attendance write
  const existing = get<{ id: number; status: string; date: string; session_id: number | null }>(
    "SELECT id, status, date, session_id FROM attendance_records WHERE student_id = ? AND date = ? AND COALESCE(session_id, 0) = COALESCE(?, 0) AND school_id = ?",
    [student.id, date, sessionId, SID]
  );
  if (existing) {
    logScan({ token, studentId: student.id, classId: student.class_id, date, sessionId, result: "duplicate", attendanceRecordId: existing.id, scannedBy: user.id, deviceId: body?.deviceId, clientUuid: body?.clientUuid, isDemo });
    return ok({
      result: "duplicate",
      existing: { id: existing.id, status: existing.status, date: existing.date },
      student: {
        id: student.id,
        first_name: student.first_name,
        last_name: student.last_name,
        class_name: student.class_name,
        student_no: student.student_no,
      },
      date,
    });
  }

  const res = run(
    `INSERT INTO attendance_records (student_id, class_id, session_id, subject_id, date, status, recorded_by, client_uuid, is_demo, school_id)
     VALUES (?,?,?,?,?,'present',?,?,?,?)`,
    [student.id, student.class_id, sessionId, null, date, user.id, body?.clientUuid ?? null, isDemo, SID]
  );
  logScan({ token, studentId: student.id, classId: student.class_id, date, sessionId, result: "confirmed", attendanceRecordId: Number(res.lastInsertRowid), scannedBy: user.id, deviceId: body?.deviceId, clientUuid: body?.clientUuid, isDemo, detail: "status=present via QR scan" });
  auditLog(user.id, "create", "attendance_records", Number(res.lastInsertRowid), { via: "qr_scan", student_id: student.id, date });
  return ok({
    result: "confirmed",
    attendance: { id: Number(res.lastInsertRowid), status: "present", date },
    student: {
      id: student.id,
      first_name: student.first_name,
      last_name: student.last_name,
      class_name: student.class_name,
      student_no: student.student_no,
    },
    date,
  });
}
