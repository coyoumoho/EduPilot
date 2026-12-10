import crypto from "crypto";
import { get, run, tx } from "./db";

/**
 * Student QR credential engine.
 *
 * Privacy rules:
 * - The QR payload contains ONLY a random opaque token ("EP1-XXXXXXXX-XXXX").
 *   No name, no student number, no class — nothing identifiable.
 * - Scanning validates the token against the authorized local database
 *   (student_qr_codes.token_hash, SHA-256) so attendance works offline.
 * - Revocation flips `status` to 'revoked'; a revoked token is refused at
 *   scan time and a fresh one can be rotated in its place.
 */

export interface QrCredential {
  id: number;
  student_id: number;
  token: string;
  token_hash: string;
  token_preview: string;
  status: "active" | "revoked";
  issued_at: string;
  revoked_at: string | null;
}

// Crockford-style alphabet without ambiguous chars (0/O, 1/I are dropped).
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

export function generateToken(): string {
  const bytes = crypto.randomBytes(12);
  let chars = "";
  for (let i = 0; i < 12; i++) chars += ALPHABET[bytes[i] % ALPHABET.length];
  return `EP1-${chars.slice(0, 8)}-${chars.slice(8)}`;
}

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token.trim().toUpperCase()).digest("hex");
}

/** Issue (or rotate) the active credential of a student. Returns the raw token ONCE. */
export function issueQr(studentId: number, issuedBy: number | null, isDemo: number): { token: string; preview: string } {
  return tx(() => {
    const current = get<QrCredential>(
      "SELECT * FROM student_qr_codes WHERE student_id = ? AND status = 'active'",
      [studentId]
    );
    const token = generateToken();
    const hash = hashToken(token);
    const preview = token.slice(-4);
    if (current) {
      // rotation: revoke the old credential, link the new one to it
      run("UPDATE student_qr_codes SET status = 'revoked', revoked_at = datetime('now') WHERE id = ?", [current.id]);
      run(
        `INSERT INTO student_qr_codes (student_id, token, token_hash, token_preview, status, issued_by, rotated_from, is_demo)
         VALUES (?,?,?,?,'active',?,?,1)`,
        [studentId, token, hash, preview, issuedBy, current.id]
      );
    } else {
      run(
        `INSERT INTO student_qr_codes (student_id, token, token_hash, token_preview, status, issued_by, is_demo)
         VALUES (?,?,?,?,'active',?,?)`,
        [studentId, token, hash, preview, issuedBy, isDemo]
      );
    }
    return { token, preview };
  });
}

/** Revoke the active credential (student keeps studying, QR stops working). */
export function revokeQr(studentId: number): boolean {
  const res = run(
    "UPDATE student_qr_codes SET status = 'revoked', revoked_at = datetime('now') WHERE student_id = ? AND status = 'active'",
    [studentId]
  );
  return res.changes > 0;
}

export interface QrLookup {
  qr: QrCredential;
  student: {
    id: number;
    student_no: string;
    first_name: string;
    last_name: string;
    name_ar: string | null;
    gender: string;
    photo_url: string | null;
    class_id: number;
    class_name: string | null;
    grade_level: string | null;
    academic_year_id: number | null;
    academic_year: string | null;
    status: string;
  };
}

/** Resolve a scanned token to the student it belongs to (or null). */
export function lookupToken(token: string): QrLookup | null {
  const hash = hashToken(token);
  const qr = get<QrCredential>("SELECT * FROM student_qr_codes WHERE token_hash = ?", [hash]);
  if (!qr) return null;
  const student = get<QrLookup["student"]>(
    `SELECT s.id, s.student_no, s.first_name, s.last_name, s.name_ar, s.gender, s.photo_url, s.status,
       s.class_id, c.name class_name, gl.name grade_level,
       c.academic_year_id academic_year_id, ay.name academic_year
     FROM students s
     LEFT JOIN classes c ON c.id = s.class_id
     LEFT JOIN grade_levels gl ON gl.id = s.grade_level_id
     LEFT JOIN academic_years ay ON ay.id = c.academic_year_id
     WHERE s.id = ?`,
    [qr.student_id]
  );
  if (!student) return null;
  return { qr, student };
}

/** Log a scan attempt (every attempt, including duplicates — audit trail). */
export function logScan(p: {
  token: string;
  studentId: number | null;
  classId: number | null;
  date: string;
  sessionId: number | null;
  result: "matched" | "confirmed" | "duplicate" | "revoked" | "unknown";
  attendanceRecordId: number | null;
  scannedBy: number | null;
  deviceId?: string | null;
  clientUuid?: string | null;
  isDemo?: number;
  detail?: string | null;
}): void {
  run(
    `INSERT INTO attendance_scans (token_hash, student_id, class_id, date, session_id, result, attendance_record_id, detail, scanned_by, device_id, client_uuid, is_demo)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      hashToken(p.token),
      p.studentId,
      p.classId,
      p.date,
      p.sessionId ?? null,
      p.result,
      p.attendanceRecordId,
      p.detail ?? null,
      p.scannedBy,
      p.deviceId ?? null,
      p.clientUuid ?? null,
      p.isDemo ?? 0,
    ]
  );
}
