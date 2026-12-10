import { NextResponse } from "next/server";
import { run, db, tx } from "@/lib/db";
import { hashPassword, auditLog } from "@/lib/auth";
import { setSettings, getSettings } from "@/lib/settings";

interface WizardPayload {
  school: { name_en: string; name_fr: string; name_ar: string; address: string; phone: string; email: string; logo?: string };
  defaults: { lang: "ar" | "fr" | "en"; currency: string; currency_symbol: string; tz: string };
  academic_year: { name: string; start_date: string; end_date: string };
  terms?: { name: string; start_date: string; end_date: string }[];
  grade_levels: { name: string; level_order: number }[];
  classes: { name: string; grade_level: string; room?: string; capacity?: number }[];
  subjects: { code: string; name_en: string; name_fr: string; name_ar: string; coefficient: number }[];
  admin: { full_name: string; username: string; password: string; email?: string };
  grade_categories?: boolean;
}

export async function POST(req: Request) {
  try {
    const p = (await req.json()) as WizardPayload;
    if (!p.school?.name_ar || !p.admin?.username || !p.admin?.password || !p.academic_year?.name) {
      return NextResponse.json({ ok: false, code: "bad_request" }, { status: 400 });
    }
    if (p.admin.password.length < 6) {
      return NextResponse.json({ ok: false, code: "weak_password" }, { status: 400 });
    }

    const existing = db.prepare("SELECT COUNT(*) n FROM users").get() as { n: number };
    if (existing.n > 0) {
      return NextResponse.json({ ok: false, code: "already_setup" }, { status: 409 });
    }

    tx(() => {
      setSettings({
        school_name_en: p.school.name_en || p.school.name_ar,
        school_name_fr: p.school.name_fr || p.school.name_ar,
        school_name_ar: p.school.name_ar,
        address: p.school.address ?? "",
        phone: p.school.phone ?? "",
        email: p.school.email ?? "",
        logo: p.school.logo ?? "",
        default_lang: p.defaults?.lang ?? "ar",
        currency: p.defaults?.currency || "MAD",
        currency_symbol: p.defaults?.currency_symbol || "DH",
        tz: p.defaults?.tz || "Africa/Casablanca",
        setup_complete: "1",
      });

      // academic year + terms
      run("INSERT INTO academic_years (name, start_date, end_date, is_current) VALUES (?,?,?,1)", [
        p.academic_year.name, p.academic_year.start_date, p.academic_year.end_date,
      ]);
      const yearId = Number((db.prepare("SELECT last_insert_rowid() id").get() as { id: number }).id);
      setSettings({ current_academic_year_id: String(yearId) });

      const termNames = p.terms?.length ? p.terms : [
        { name: "T1", start_date: p.academic_year.start_date, end_date: p.academic_year.end_date },
      ];
      for (const t of termNames) {
        run("INSERT INTO terms (academic_year_id, name, start_date, end_date) VALUES (?,?,?,?)", [yearId, t.name, t.start_date, t.end_date]);
      }

      // grade levels
      const levelIds = new Map<string, number>();
      for (const lv of p.grade_levels ?? []) {
        run("INSERT INTO grade_levels (name, level_order) VALUES (?,?)", [lv.name, lv.level_order]);
        levelIds.set(lv.name, Number((db.prepare("SELECT last_insert_rowid() id").get() as { id: number }).id));
      }

      // subjects
      for (const s of p.subjects ?? []) {
        run("INSERT INTO subjects (code, name_en, name_fr, name_ar, coefficient) VALUES (?,?,?,?,?)", [
          s.code, s.name_en, s.name_fr, s.name_ar, s.coefficient || 1,
        ]);
      }

      // classes
      for (const c of p.classes ?? []) {
        const levelId = levelIds.get(c.grade_level) ?? [...levelIds.values()][0] ?? 1;
        run("INSERT INTO classes (name, grade_level_id, academic_year_id, room, capacity) VALUES (?,?,?,?,?)", [
          c.name, levelId, yearId, c.room ?? null, c.capacity ?? 30,
        ]);
      }

      // default grade categories
      const cats: [string, string, string, string][] = [
        ["exam", "Exam", "Examen", "امتحان"],
        ["quiz", "Quiz", "Interrogation", "فرض قصير"],
        ["homework", "Homework", "Devoir", "واجب منزلي"],
        ["participation", "Participation", "Participation", "المشاركة"],
        ["project", "Project", "Projet", "مشروع"],
      ];
      for (const [code, en, fr, ar] of cats) {
        run("INSERT INTO grade_categories (code, name_en, name_fr, name_ar, default_coefficient) VALUES (?,?,?,?,1)", [code, en, fr, ar]);
      }

      // admin account — the school's owner (upgrade 0005: the platform
      // Super Admin is seeded separately by migration 0005, so the wizard
      // creates a school-level administrator with the owner profile)
      run("INSERT INTO users (username, password_hash, role, full_name, email, active, perm_profile) VALUES (?,?,?,?,?,1,'owner')", [
        p.admin.username, hashPassword(p.admin.password), "admin", p.admin.full_name || p.admin.username, p.admin.email ?? null,
      ]);
      const adminId = Number((db.prepare("SELECT last_insert_rowid() id").get() as { id: number }).id);
      auditLog(adminId, "setup_complete", "school", undefined, { school: p.school.name_ar });
    });

    return NextResponse.json({ ok: true, data: { setup_complete: true } });
  } catch (e) {
    console.error("setup error", e);
    return NextResponse.json({ ok: false, code: "server_error" }, { status: 500 });
  }
}
