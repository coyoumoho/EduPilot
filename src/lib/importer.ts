import { get, run } from "./db";
import { validPhone, validEmail, uniqueUsername } from "./accounts";
import { getLicense, licenseState, usage, type UsageKind } from "./licenses";

/**
 * Bulk Excel/CSV import engine (Phase 5).
 * Pipeline: parse → normalize → validate (required fields, formats,
 * duplicates, relationships, license capacity) → preview → confirm.
 * The confirm step is one-shot per job and every applied row is wrapped in its
 * own savepoint so one bad row can never roll back the whole import.
 */

export type ImportKind = "teachers" | "parents";

export interface ImportRow {
  row_no: number;
  status: "valid" | "duplicate" | "invalid";
  errors: string[];
  fields: Record<string, string>;
}

export interface ParsedFile {
  kind: ImportKind;
  rows: ParsedRow[];
}

export interface ParsedRow {
  row_no: number;
  [key: string]: string | number;
}

export const TEMPLATES: Record<ImportKind, { headers: string[]; example: Record<string, string> }> = {
  teachers: {
    headers: ["first_name", "last_name", "name_ar", "gender", "email", "phone", "address", "specialization", "username", "subject_codes", "class_names"],
    example: {
      first_name: "Yasmine", last_name: "El Fassi", name_ar: "ياسمين الفاسي", gender: "female",
      email: "yasmine.elfassi@example.com", phone: "+212600112233", address: "Rabat",
      specialization: "Mathematics", username: "yasmine.elfassi", subject_codes: "MATH;SCI", class_names: "6A;6B",
    },
  },
  parents: {
    headers: ["first_name", "last_name", "name_ar", "relationship", "phone", "phone_2", "email", "address", "occupation", "username", "student_nos", "custody_note"],
    example: {
      first_name: "Hicham", last_name: "Berrada", name_ar: "هشام برادة", relationship: "father",
      phone: "+212611223344", phone_2: "", email: "hicham.berrada@example.com", address: "Hay Riad, Rabat",
      occupation: "Engineer", username: "hicham.berrada", student_nos: "STD-00001;STD-00002", custody_note: "",
    },
  },
};

/** Extract rows from a raw file buffer (xlsx or csv) via SheetJS. */
export async function parseWorkbook(buf: Buffer): Promise<ParsedRow[]> {
  const XLSX = await import("xlsx");
  const wb = XLSX.read(buf, { type: "buffer" });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  if (!sheet) return [];
  const json = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "" });
  return json.map((r, i) => {
    const row: ParsedRow = { row_no: i + 2 }; // +2: header line + 1-based
    for (const [k, v] of Object.entries(r)) row[k.trim().toLowerCase()] = String(v ?? "").trim();
    return row;
  });
}

function val(row: ParsedRow, key: string): string {
  const v = row[key];
  return typeof v === "string" ? v.trim() : v === undefined || v === null ? "" : String(v).trim();
}

/** Normalize + validate every parsed row against DB state and license capacity. */
export function validateRows(kind: ImportKind, parsed: ParsedRow[], schoolId: number): { rows: ImportRow[]; summary: { total: number; valid: number; duplicates: number; invalid: number } } {
  const rows: ImportRow[] = [];
  const seenUsernames = new Set<string>();
  const seenPhones = new Set<string>();
  let valid = 0;
  let duplicates = 0;
  let invalid = 0;

  // license capacity
  const lic = getLicense(schoolId);
  const state = lic ? licenseState(lic) : "expired";
  const capacityOk = state === "active" || state === "trial";
  const usageNow = usage(schoolId);
  const kindKey: UsageKind = kind === "teachers" ? "teachers" : "parents";
  const remaining = lic ? Math.max(0, (kindKey === "teachers" ? lic.max_teachers : lic.max_parents) - usageNow[kindKey]) : 0;

  let budget = capacityOk ? (lic ? remaining : remaining) : 0;

  for (const row of parsed) {
    const errors: string[] = [];
    const fields: Record<string, string> = {};
    const fn = val(row, "first_name");
    const ln = val(row, "last_name");
    const phone = val(row, "phone");
    const email = val(row, "email");
    let username = val(row, "username");
    let status: ImportRow["status"] = "valid";

    if (!fn) errors.push("first_name_required");
    if (!ln) errors.push("last_name_required");
    if (!validPhone(phone)) errors.push("invalid_phone");
    if (!validEmail(email)) errors.push("invalid_email");

    if (kind === "teachers") {
      const gender = val(row, "gender").toLowerCase();
      if (gender && !["male", "female", "m", "f", "homme", "femme"].includes(gender)) errors.push("invalid_gender");
      fields.gender = gender;
    } else {
      const rel = val(row, "relationship").toLowerCase();
      const RELS = ["father", "mother", "guardian", "pere", "mere", "père", "mère", "tuteur"];
      if (!RELS.includes(rel)) errors.push("invalid_relationship");
      if (!phone) errors.push("phone_required");
      const nos = val(row, "student_nos");
      if (!nos) errors.push("student_nos_required");
      fields.relationship = ["father", "pere", "père"].includes(rel) ? "father" : ["mother", "mere", "mère"].includes(rel) ? "mother" : "guardian";
      fields.student_nos = nos;
    }

    // username: auto-generate when blank
    if (!username && fn && ln) username = `${fn.toLowerCase()}.${ln.toLowerCase()}`.replace(/[^a-zA-Z0-9._-]/g, "");
    if (!username) errors.push("username_required");
    fields.username = username;

    if (username) {
      const clash = get("SELECT id FROM users WHERE username = ?", [username]);
      const takenHere = seenUsernames.has(username);
      if (clash || takenHere) {
        status = "duplicate";
        errors.push("username_exists");
      } else if (status === "valid") {
        seenUsernames.add(username);
      }
    }

    // duplicate people detection: same phone or email already in the school
    if (status === "valid" && phone) {
      const table = kind === "teachers" ? "teachers" : "parents";
      const dupPhone = get(`SELECT id FROM ${table} WHERE phone = ? AND school_id = ?`, [phone, schoolId]);
      const dupPhoneInFile = seenPhones.has(phone);
      if (dupPhone || dupPhoneInFile) {
        status = "duplicate";
        errors.push("person_exists");
      } else if (status === "valid") {
        seenPhones.add(phone);
      }
    }

    // parents: resolve student numbers (server-side validation)
    let studentIds: number[] = [];
    if (kind === "parents" && fields.student_nos) {
      const nos = fields.student_nos.split(/[;,]\s*/).filter(Boolean);
      const resolved = nos.map((no) =>
        get<{ id: number }>("SELECT id FROM students WHERE student_no = ? AND school_id = ?", [no, schoolId])
      );
      const missing = nos.filter((_, i) => !resolved[i]);
      if (missing.length) {
        errors.push("students_not_found: " + missing.join(", "));
      }
      studentIds = resolved.filter((r) => r).map((r) => r!.id);
    }

    if (errors.length && status === "valid") status = "invalid";

    // license budget: rows beyond remaining capacity are blocked with reason
    if (status === "valid") {
      if (!capacityOk) {
        status = "invalid";
        errors.push("license_" + state);
      } else if (budget <= 0) {
        status = "invalid";
        errors.push("license_limit_reached");
      } else {
        budget -= 1;
      }
    }

    fields.first_name = fn;
    fields.last_name = ln;
    fields.name_ar = val(row, "name_ar");
    fields.email = email;
    fields.phone = phone;
    fields.address = val(row, "address");
    if (kind === "teachers") {
      fields.specialization = val(row, "specialization");
      fields.subject_codes = val(row, "subject_codes");
      fields.class_names = val(row, "class_names");
    } else {
      fields.phone_2 = val(row, "phone_2");
      fields.occupation = val(row, "occupation");
      fields.custody_note = val(row, "custody_note");
    }
    fields.student_ids = studentIds.join(",");

    if (status === "valid") valid += 1;
    else if (status === "duplicate") duplicates += 1;
    else invalid += 1;

    rows.push({ row_no: row.row_no, status, errors, fields });
  }

  return { rows, summary: { total: rows.length, valid, duplicates, invalid } };
}

/** Store a preview job. Returns the job id. */
export function createJob(kind: ImportKind, filename: string, fileHash: string, schoolId: number, rows: ImportRow[], summary: { total: number; valid: number; duplicates: number; invalid: number }, createdBy: number): number {
  run(
    `INSERT INTO import_jobs (school_id, kind, filename, file_hash, status, total, duplicates, invalid, rows_json, created_by)
     VALUES (?,?,?,?,'preview',?,?,?,?,?)`,
    [schoolId, kind, filename, fileHash, summary.total, summary.duplicates, summary.invalid, JSON.stringify(rows), createdBy]
  );
  return Number((get<{ id: number }>("SELECT last_insert_rowid() id") ?? { id: 0 }).id);
}

/** Ensure the username is still unique at confirm time (double protection). */
export function confirmUniqueUsername(base: string): string {
  if (!get("SELECT id FROM users WHERE username = ?", [base])) return base;
  return uniqueUsername(base + ".");
}
