import crypto from "crypto";
import { get, run, tx } from "./db";
import { auditLog, hashPassword, nextNumber, newToken } from "./auth";
import { checkLimit, type UsageKind, type LicenseDenial } from "./licenses";

/**
 * Direct account creation (Phases 2–4): the School Administrator registers
 * teachers and parents from the control panel — no self-registration needed.
 *
 * Activation methods:
 *   temp_password    — admin sets (or system generates) a temporary password;
 *                      the account is active immediately but must be changed at first login
 *   setup_link       — one-time secure link (/activate?token=…) the user opens to set a password
 *   invitation_code   — one-time code the user enters on /activate to set a password
 *   qr_card         — printable QR activation card (QR contains ONLY the activation URL + token)
 *
 * Passwords are bcrypt-hashed; plain passwords are never stored and never shown
 * to anyone other than the one-time display in the creation response.
 */

export type ActivationMethod = "temp_password" | "setup_link" | "invitation_code" | "qr_card";

export interface ActivationResult {
  method: ActivationMethod;
  username: string;
  tempPassword?: string;
  token?: string;
  url?: string;
  code?: string;
  expiresAt?: string;
}

const PASSWORD_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";

/** Generate a random temporary password (no ambiguous glyphs). */
export function genPassword(len = 10): string {
  const bytes = crypto.randomBytes(len);
  let out = "";
  for (let i = 0; i < len; i++) out += PASSWORD_ALPHABET[bytes[i] % PASSWORD_ALPHABET.length];
  return `Edu-${out}`;
}

const INVITE_TTL_DAYS = 7;

/** Create a one-time invitation for a user. */
export function createInvitation(
  userId: number,
  schoolId: number,
  kind: "setup_link" | "invitation_code" | "qr_card",
  createdBy: number
): { token: string; expiresAt: string } {
  const token = newToken();
  const expiresAt = new Date(Date.now() + INVITE_TTL_DAYS * 864e5).toISOString();
  run(
    "INSERT INTO invitations (school_id, user_id, token, kind, status, expires_at, created_by) VALUES (?,?,?,?, 'pending', ?, ?)",
    [schoolId, userId, token, kind, expiresAt, createdBy]
  );
  return { token, expiresAt };
}

/**
 * Public origin of a request, honoring proxy headers (x-forwarded-proto /
 * x-forwarded-host). Returns "" when no public host is known — callers then
 * get a relative URL the browser resolves itself.
 */
export function publicOrigin(headers: Headers): string {
  const host = (headers.get("x-forwarded-host") ?? headers.get("host") ?? "").split(",")[0].trim();
  if (!host) return "";
  const proto = (headers.get("x-forwarded-proto") ?? "").split(",")[0].trim() || (host.includes("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

/** Activation URL for a token (absolute when a public origin is known, relative otherwise). */
export function activationUrl(token: string, origin?: string): string {
  const base = origin ?? "";
  return `${base}/activate?token=${token}`;
}

/** 6-digit style human-usable code derived from an invitation token. */
export function invitationCode(token: string): string {
  const code = crypto.createHash("sha256").update(token).digest("hex").slice(0, 8).toUpperCase();
  return `EDU-${code.slice(0, 4)}-${code.slice(4)}`;
}

export interface CreateAccountOptions {
  username: string;
  role: "admin" | "teacher" | "parent";
  fullName: string;
  email?: string | null;
  phone?: string | null;
  teacherId?: number | null;
  parentId?: number | null;
  activation: ActivationMethod;
  password?: string;
  schoolId: number;
  permProfile?: string | null;
  createdBy: number;
  isDemo?: number;
}

export interface CreateAccountResult {
  userId: number;
  activation: ActivationResult;
}

/** License denial → JSON response body used by every creation route. */
export function licenseDenialResponse(d: LicenseDenial): { code: string; message: string; usage: { kind: UsageKind; used: number; max: number } } {
  if (d.state === "expired" || d.state === "grace") {
    return {
      code: "license_inactive",
      message: `license_${d.state}`,
      usage: { kind: d.kind, used: d.used, max: d.max },
    };
  }
  return {
    code: "license_limit",
    message: `license_limit_${d.kind}`,
    usage: { kind: d.kind, used: d.used, max: d.max },
  };
}

/** Create the login account for a person record (transactional). */
export function createAccount(opts: CreateAccountOptions): CreateAccountResult {
  return tx(() => {
    let activation: ActivationResult;
    let status: string;
    let passwordHash: string;

    if (opts.activation === "temp_password") {
      const pwd = opts.password && opts.password.length >= 6 ? opts.password : genPassword();
      passwordHash = hashPassword(pwd);
      status = "active";
      activation = { method: "temp_password", username: opts.username, tempPassword: pwd };
    } else {
      // no usable password until the user activates
      passwordHash = hashPassword(newToken());
      status = "pending";
      activation = { method: opts.activation, username: opts.username };
    }

    run(
      `INSERT INTO users (username, password_hash, role, full_name, email, phone, active, teacher_id, parent_id,
        must_change_password, is_demo, school_id, status, perm_profile, created_by)
       VALUES (?,?,?,?,?,?,1,?,?,1,?,?,?,?,?)`,
      [
        opts.username,
        passwordHash,
        opts.role,
        opts.fullName,
        opts.email ?? null,
        opts.phone ?? null,
        opts.teacherId ?? null,
        opts.parentId ?? null,
        opts.isDemo ? 1 : 0,
        opts.schoolId,
        status,
        opts.permProfile ?? null,
        opts.createdBy,
      ]
    );
    const userId = Number((get<{ id: number }>("SELECT last_insert_rowid() id") ?? { id: 0 }).id);

    if (opts.activation !== "temp_password") {
      const kind = opts.activation === "setup_link" ? "setup_link" : opts.activation === "invitation_code" ? "invitation_code" : "qr_card";
      const inv = createInvitation(userId, opts.schoolId, kind, opts.createdBy);
      activation.token = inv.token;
      activation.expiresAt = inv.expiresAt;
      if (kind === "invitation_code") activation.code = invitationCode(inv.token);
    }

    auditLog(opts.createdBy, "create", "user", userId, {
      username: opts.username,
      role: opts.role,
      activation: opts.activation,
      school_id: opts.schoolId,
    });
    return { userId, activation };
  });
}

/** Ensure a username is free; returns a suffixed variant when taken. */
export function uniqueUsername(base: string): string {
  let candidate = base;
  let i = 1;
  while (get("SELECT id FROM users WHERE username = ?", [candidate])) {
    candidate = `${base}${i++}`;
  }
  return candidate;
}

/** Validate a phone number (international-tolerant). */
export function validPhone(v: string | undefined | null): boolean {
  if (!v) return true;
  return /^\+?[0-9][0-9\s\-()]{7,17}$/.test(v.trim());
}

/** Validate an email address. */
export function validEmail(v: string | undefined | null): boolean {
  if (!v) return true;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());
}

/** License check helper that throws a typed error object for route handlers. */
export function assertLicense(schoolId: number, kind: UsageKind): void {
  const denial = checkLimit(schoolId, kind);
  if (denial) {
    throw Object.assign(new Error("license"), { denial: licenseDenialResponse(denial) });
  }
}

/** Record parent-student relationship changes (Phase 3 history requirement). */
export function logRelation(studentId: number, parentId: number, action: string, actorId: number, details?: unknown): void {
  run(
    "INSERT INTO relationship_history (student_id, parent_id, action, details, actor_id) VALUES (?,?,?,?,?)",
    [studentId, parentId, action, details ? JSON.stringify(details) : null, actorId]
  );
}
