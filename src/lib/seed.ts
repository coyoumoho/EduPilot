import { db, run, tx } from "./db";
import { hashPassword } from "./auth";
import { getSettings, setSettings, currentAcademicYearId } from "./settings";
import crypto from "crypto";

/**
 * Demo data generator — every row is flagged is_demo = 1 so that real school
 * records and demo records can never be mixed, and demo data can be wiped
 * safely. Deterministic RNG for reproducible datasets.
 */

function rngFactory(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

const AR_FIRST_M = ["محمد", "أحمد", "يوسف", "عمر", "ياسين", "إلياس", "رضا", "أنس", "حمزة", "زكرياء", "بلال", "أيوب", "مهدي", "خالد", "سفيان"];
const AR_FIRST_F = ["فاطمة الزهراء", "مريم", "خديجة", "سلمى", "نهيلة", "إيمان", "هاجر", "لينا", "أسماء", "سارة", "زينب", "شيماء", "رانيا", "ياسمين", "ملاك"];
const AR_LAST = ["العمراني", "بلمهدي", "الإدريسي", "الصقلي", "بناني", "الرامي", "الحسني", "أبركان", "الفاسي", "التازي", "المرابط", "الغزواني", "الشرقاوي", "بوعزة", "السباعي"];
const TR_LAST = ["El Amrani", "Belmehdi", "Idrissi", "Sebili", "Benani", "Rami", "El Hassani", "Abarkan", "El Fassi", "Tazi", "Mrabit", "El Ghazouani", "Cherkaoui", "Bouazza", "Sebbai"];
const TR_FIRST_M = ["Mohamed", "Ahmed", "Youssef", "Omar", "Yassine", "Ilyas", "Reda", "Anas", "Hamza", "Zakaria", "Bilal", "Ayoub", "Mehdi", "Khalid", "Sofiane"];
const TR_FIRST_F = ["Fatima Zahra", "Meriem", "Khadija", "Salma", "Nihal", "Imane", "Hajar", "Lina", "Asmae", "Sara", "Zineb", "Chaimae", "Rania", "Yasmine", "Malak"];

const SUBJECTS = [
  { code: "ARAB", en: "Arabic", fr: "Arabe", ar: "اللغة العربية", coef: 4 },
  { code: "FR", en: "French", fr: "Français", ar: "اللغة الفرنسية", coef: 4 },
  { code: "MATH", en: "Mathematics", fr: "Mathématiques", ar: "الرياضيات", coef: 4 },
  { code: "SCI", en: "Sciences", fr: "Sciences", ar: "العلوم", coef: 2 },
  { code: "SOC", en: "Social studies", fr: "Études sociales", ar: "الاجتماعيات", coef: 2 },
  { code: "ENG", en: "English", fr: "Anglais", ar: "اللغة الإنجليزية", coef: 2 },
  { code: "ISL", en: "Islamic education", fr: "Éducation islamique", ar: "التربية الإسلامية", coef: 2 },
  { code: "PE", en: "Physical education", fr: "Éducation physique", ar: "التربية البدنية", coef: 1 },
];

const TEACHERS = [
  { fn: "Rachid", ln: "Benjelloun", ar: "رشيد بنجلون", spec: "Arabic literature" },
  { fn: "Nadia", ln: "Alami", ar: "نادية العلمي", spec: "French language" },
  { fn: "Hassan", ln: "Ouazzani", ar: "حسن الوزاني", spec: "Mathematics" },
  { fn: "Samira", ln: "Bennis", ar: "سميرة بنيس", spec: "Natural sciences" },
  { fn: "Karim", ln: "Lahlou", ar: "كريم لحلو", spec: "History & geography" },
  { fn: "Oumaima", ln: "Chraibi", ar: "أميمة الشرايبي", spec: "English language" },
  { fn: "Abdellah", ln: "Moussaoui", ar: "عبد الله الموساوي", spec: "Islamic education" },
  { fn: "Jamal", ln: "Tahiri", ar: "جمال الطاهري", spec: "Physical education" },
];

export interface SeedResult {
  students: number;
  teachers: number;
  parents: number;
  classes: number;
  invoices: number;
  payments: number;
  attendance: number;
  grades: number;
  expenses: number;
}

export function isDemoDataPresent(): boolean {
  return (db.prepare("SELECT COUNT(*) n FROM students WHERE is_demo = 1").get() as { n: number }).n > 0;
}

export function seedDemo(): SeedResult {
  const rnd = rngFactory(20251210);
  const today = new Date();
  const counts = { students: 0, teachers: 0, parents: 0, classes: 0, invoices: 0, payments: 0, attendance: 0, grades: 0, expenses: 0 };

  tx(() => {
    // ---------------- academic structure ----------------
    const yearName = `${today.getFullYear()}-${today.getFullYear() + 1}`;
    run("INSERT INTO academic_years (name, start_date, end_date, is_current, is_demo) VALUES (?,?,?,?,1)", [
      yearName, `${today.getFullYear()}-09-01`, `${today.getFullYear() + 1}-06-30`, 1,
    ]);
    const yearId = Number((db.prepare("SELECT last_insert_rowid() id").get() as { id: number }).id);
    setSettings({
      current_academic_year_id: String(yearId),
      demo_mode: "1",
      setup_complete: "1",
      school_name_ar: "مدرسة النور الخاصة",
      school_name_fr: "École Privée Ennour",
      school_name_en: "Ennour Private School",
      address: "12 Rue des Écoles, Hay Riad, Rabat",
      phone: "+212 5 37 00 00 00",
      email: "contact@ennour.demo",
    });

    run("INSERT INTO terms (academic_year_id, name, start_date, end_date) VALUES (?,?,?,?)", [yearId, "T1", `${today.getFullYear()}-09-01`, `${today.getFullYear()}-12-20`]);
    run("INSERT INTO terms (academic_year_id, name, start_date, end_date) VALUES (?,?,?,?)", [yearId, "T2", `${today.getFullYear()}-12-21`, `${today.getFullYear() + 1}-03-20`]);
    const termRows = (db.prepare("SELECT id FROM terms WHERE academic_year_id = ?").all(yearId) as { id: number }[]).map((r) => r.id);
    const term1 = termRows[0];

    const LEVELS = [
      { name: "6e primaire", order: 6 },
      { name: "5e primaire", order: 5 },
      { name: "4e primaire", order: 4 },
      { name: "3e primaire", order: 3 },
      { name: "2e primaire", order: 2 },
      { name: "1e primaire", order: 1 },
    ];
    const levelIds: number[] = [];
    for (const lv of LEVELS) {
      run("INSERT INTO grade_levels (name, level_order, is_demo) VALUES (?,?,1)", [lv.name, lv.order]);
      levelIds.push(Number((db.prepare("SELECT last_insert_rowid() id").get() as { id: number }).id));
    }

    const subjectIds: Record<string, number> = {};
    for (const s of SUBJECTS) {
      run("INSERT INTO subjects (code, name_en, name_fr, name_ar, coefficient, is_demo) VALUES (?,?,?,?,?,1)", [s.code, s.en, s.fr, s.ar, s.coef]);
      subjectIds[s.code] = Number((db.prepare("SELECT last_insert_rowid() id").get() as { id: number }).id);
    }

    // ---------------- teachers ----------------
    const teacherIds: number[] = [];
    TEACHERS.forEach((t, i) => {
      const employeeNo = `T-${String(i + 1).padStart(3, "0")}`;
      run(
        "INSERT INTO teachers (employee_no, first_name, last_name, name_ar, gender, email, phone, specialization, hire_date, base_salary, is_demo) VALUES (?,?,?,?,?,?,?,?,?,?,1)",
        [employeeNo, t.fn, t.ln, t.ar, i % 3 === 1 ? "female" : "male", `${t.fn.toLowerCase()}.${t.ln.toLowerCase()}@edupilot.demo`, `06${String(10000000 + i * 373717).slice(0, 8)}`, t.spec, `20${15 + (i % 8)}-09-01`, 6500 + (i % 4) * 700]
      );
      teacherIds.push(Number((db.prepare("SELECT last_insert_rowid() id").get() as { id: number }).id));
    });
    counts.teachers = teacherIds.length;

    // ---------------- classes ----------------
    const CLASS_DEFS = [
      { name: "6A", level: 0, room: "B-201" },
      { name: "6B", level: 0, room: "B-202" },
      { name: "5A", level: 1, room: "B-101" },
      { name: "4A", level: 2, room: "A-12" },
      { name: "3A", level: 3, room: "A-9" },
      { name: "2A", level: 4, room: "A-3" },
    ];
    const classIds: number[] = [];
    CLASS_DEFS.forEach((c, i) => {
      run(
        "INSERT INTO classes (name, grade_level_id, academic_year_id, room, capacity, homeroom_teacher_id, is_demo) VALUES (?,?,?,?,?,?,1)",
        [c.name, levelIds[c.level], yearId, c.room, 28, teacherIds[(i * 3) % teacherIds.length]]
      );
      classIds.push(Number((db.prepare("SELECT last_insert_rowid() id").get() as { id: number }).id));
    });
    counts.classes = classIds.length;

    // teacher assignments: teacher i teaches subject i to ALL classes (one teacher per subject)
    SUBJECTS.forEach((s, si) => {
      for (const cid of classIds) {
        run("INSERT INTO teacher_assignments (teacher_id, class_id, subject_id, academic_year_id, is_demo) VALUES (?,?,?,?,1)", [teacherIds[si], cid, subjectIds[s.code], yearId]);
      }
    });

    // ---------------- timetable (Mon-Sat mornings + Mon-Thu afternoons) ----------------
    const SLOTS = [
      { day: 1, start: "08:00", end: "09:00" },
      { day: 1, start: "09:00", end: "10:00" },
      { day: 1, start: "10:15", end: "11:15" },
      { day: 1, start: "11:15", end: "12:15" },
      { day: 2, start: "08:00", end: "09:00" },
      { day: 2, start: "09:00", end: "10:00" },
      { day: 2, start: "10:15", end: "11:15" },
      { day: 3, start: "08:00", end: "09:00" },
      { day: 3, start: "09:00", end: "10:00" },
      { day: 3, start: "10:15", end: "11:15" },
      { day: 3, start: "14:00", end: "15:00" },
      { day: 4, start: "08:00", end: "09:00" },
      { day: 4, start: "09:00", end: "10:00" },
      { day: 4, start: "10:15", end: "11:15" },
      { day: 4, start: "11:15", end: "12:15" },
      { day: 5, start: "08:00", end: "09:00" },
      { day: 5, start: "09:00", end: "10:00" },
      { day: 6, start: "08:00", end: "09:00" },
      { day: 6, start: "09:00", end: "10:00" },
    ];
    // teacher-slot occupancy to avoid conflicts
    const teacherBusy = new Set<string>();
    const roomBusy = new Set<string>();
    const classBusy = new Set<string>();
    classIds.forEach((cid, ci) => {
      const room = CLASS_DEFS[ci].room;
      let subIdx = ci; // rotate starting subject per class
      for (const slot of SLOTS) {
        const subj = SUBJECTS[subIdx % SUBJECTS.length];
        const teacher = teacherIds[SUBJECTS.indexOf(subj)];
        const tKey = `${teacher}-${slot.day}-${slot.start}`;
        const rKey = `${room}-${slot.day}-${slot.start}`;
        const cKey = `${cid}-${slot.day}-${slot.start}`;
        if (!teacherBusy.has(tKey) && !roomBusy.has(rKey) && !classBusy.has(cKey)) {
          run(
            "INSERT INTO timetable_sessions (academic_year_id, term_id, class_id, subject_id, teacher_id, day_of_week, start_time, end_time, room, is_demo) VALUES (?,?,?,?,?,?,?,?,?,1)",
            [yearId, term1, cid, subjectIds[subj.code], teacher, slot.day, slot.start, slot.end, room]
          );
          teacherBusy.add(tKey);
          roomBusy.add(rKey);
          classBusy.add(cKey);
        }
        subIdx++;
      }
    });

    // ---------------- parents ----------------
    const parentIds: number[] = [];
    for (let i = 0; i < 44; i++) {
      const isFather = i % 3 !== 2;
      const first = isFather ? TR_FIRST_M[i % TR_FIRST_M.length] : TR_FIRST_F[i % TR_FIRST_F.length];
      const arFirst = isFather ? AR_FIRST_M[i % AR_FIRST_M.length] : AR_FIRST_F[i % AR_FIRST_F.length];
      const last = TR_LAST[i % TR_LAST.length];
      const lastAr = AR_LAST[i % AR_LAST.length];
      run(
        "INSERT INTO parents (code, first_name, last_name, name_ar, relationship, phone, email, address, occupation, is_demo) VALUES (?,?,?,?,?,?,?,?,?,1)",
        [
          `P-${String(i + 1).padStart(4, "0")}`,
          first,
          last,
          `${arFirst} ${lastAr}`,
          isFather ? "father" : "mother",
          `06${String(55000000 + i * 37191).slice(0, 8)}`,
          `parent${i + 1}@edupilot.demo`,
          "Hay Riad, Rabat",
          isFather ? "Employee" : ["Teacher", "Nurse", "Merchant", "Engineer"][i % 4],
        ]
      );
      parentIds.push(Number((db.prepare("SELECT last_insert_rowid() id").get() as { id: number }).id));
    }
    counts.parents = parentIds.length;

    // ---------------- students ----------------
    const students: { id: number; classId: number; name: string; nameAr: string; gender: string }[] = [];
    let studentCounter = 0;
    classIds.forEach((cid, ci) => {
      const n = 9 + (ci % 2 === 0 ? 1 : 0); // 9-10 per class
      for (let j = 0; j < n; j++) {
        studentCounter++;
        const isMale = (studentCounter + ci) % 5 < 3;
        const first = isMale ? TR_FIRST_M[studentCounter % TR_FIRST_M.length] : TR_FIRST_F[studentCounter % TR_FIRST_F.length];
        const arFirst = isMale ? AR_FIRST_M[studentCounter % AR_FIRST_M.length] : AR_FIRST_F[studentCounter % AR_FIRST_F.length];
        const last = TR_LAST[(studentCounter * 3 + ci) % TR_LAST.length];
        const lastAr = AR_LAST[(studentCounter * 3 + ci) % AR_LAST.length];
        const studentNo = `S-${String(studentCounter).padStart(4, "0")}`;
        const birthYear = today.getFullYear() - (6 + (ci % 5));
        run(
          "INSERT INTO students (student_no, first_name, last_name, name_ar, gender, birth_date, address, enrollment_date, grade_level_id, class_id, emergency_contact_name, emergency_contact_phone, medical_notes, status, is_demo) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'active',1)",
          [
            studentNo,
            first,
            last,
            `${arFirst} ${lastAr}`,
            isMale ? "male" : "female",
            `${birthYear}-${String(1 + (studentCounter % 12)).padStart(2, "0")}-${String(1 + (studentCounter % 28)).padStart(2, "0")}`,
            "Hay Riad, Rabat",
            `${today.getFullYear()}-09-05`,
            levelIds[CLASS_DEFS[ci].level],
            cid,
            `${first} (parent)`,
            `06${String(61000000 + studentCounter * 17317).slice(0, 8)}`,
            studentCounter % 11 === 0 ? "Asthma — carries inhaler" : null,
          ]
        );
        const sid = Number((db.prepare("SELECT last_insert_rowid() id").get() as { id: number }).id);
        students.push({ id: sid, classId: cid, name: `${first} ${last}`, nameAr: `${arFirst} ${lastAr}`, gender: isMale ? "male" : "female" });
        // link to parent(s): primary parent + sometimes second parent
        const p1 = parentIds[(studentCounter * 2) % parentIds.length];
        run("INSERT INTO student_parent_links (student_id, parent_id, is_primary, financial_responsibility, is_demo) VALUES (?,?,1,1,1)", [sid, p1]);
        if (studentCounter % 4 === 0) {
          const p2 = parentIds[(studentCounter * 2 + 1) % parentIds.length];
          if (p2 !== p1) run("INSERT INTO student_parent_links (student_id, parent_id, is_primary, financial_responsibility, is_demo) VALUES (?,?,0,0,1)", [sid, p2]);
        }
      }
    });
    counts.students = students.length;

    // ---------------- attendance: last 12 school days ----------------
    const days: string[] = [];
    for (let d = 1; days.length < 12 && d < 30; d++) {
      const dt = new Date(today.getFullYear(), today.getMonth(), today.getDate() - d);
      const dow = dt.getDay();
      if (dow === 0) continue; // Sunday off
      days.push(dt.toISOString().slice(0, 10));
    }
    for (const date of days) {
      for (const s of students) {
        const r = rnd();
        const status = r < 0.88 ? "present" : r < 0.93 ? "absent" : r < 0.97 ? "late" : "excused";
        run(
          "INSERT INTO attendance_records (student_id, class_id, date, status, reason, recorded_by, is_demo) VALUES (?,?,?,?,?,?,1)",
          [s.id, s.classId, date, status, status === "absent" ? "Illness" : null, null]
        );
        counts.attendance++;
      }
    }

    // ---------------- grade categories ----------------
    const cats: [string, string, string, string][] = [
      ["exam", "Exam", "Examen", "امتحان"],
      ["quiz", "Quiz", "Interrogation", "فرض قصير"],
      ["homework", "Homework", "Devoir", "واجب منزلي"],
      ["participation", "Participation", "Participation", "المشاركة"],
      ["project", "Project", "Projet", "مشروع"],
    ];
    const catIds: Record<string, number> = {};
    for (const [code, en, fr, ar] of cats) {
      run("INSERT INTO grade_categories (code, name_en, name_fr, name_ar, default_coefficient) VALUES (?,?,?,?,1)", [code, en, fr, ar]);
      catIds[code] = Number((db.prepare("SELECT last_insert_rowid() id").get() as { id: number }).id);
    }

    // ---------------- grades for term 1 ----------------
    for (const s of students) {
      const ability = 8 + rnd() * 8; // per-student base 8-16
      for (const subj of SUBJECTS) {
        const nAssess = subj.code === "PE" ? 1 : 2;
        for (let a = 0; a < nAssess; a++) {
          const score = Math.min(20, Math.max(2, ability + (rnd() - 0.5) * 6));
          run(
            "INSERT INTO grades (student_id, subject_id, class_id, term_id, category_id, title, score, max_score, coefficient, exam_date, graded_by, is_demo) VALUES (?,?,?,?,?,?,?,?,?,?,?,1)",
            [s.id, subjectIds[subj.code], s.classId, term1, catIds[a === 0 ? "exam" : "quiz"], a === 0 ? "Exam 1" : "Quiz", Math.round(score * 4) / 4, 20, a === 0 ? 2 : 1, `${today.getFullYear()}-11-${String(5 + a * 7).padStart(2, "0")}`, null]
          );
          counts.grades++;
        }
      }
    }

    // ---------------- fees, invoices, payments ----------------
    const y = today.getFullYear();
    const months = [`${y}-09`, `${y}-10`, `${y}-11`, `${y}-12`];
    let invoiceCounter = 0;
    let receiptCounter = 0;
    for (const s of students) {
      for (let m = 0; m < months.length; m++) {
        invoiceCounter++;
        const invNo = `INV-${y}${months[m].slice(5)}-${String(invoiceCounter).padStart(4, "0")}`;
        const total = 450 + (m % 2) * 150; // tuition + some months transport
        run(
          "INSERT INTO invoices (invoice_no, student_id, academic_year_id, period, issue_date, due_date, status, created_by, is_demo) VALUES (?,?,?,?,?,?,?,?,1)",
          [invNo, s.id, yearId, months[m], `${months[m]}-01`, `${months[m]}-10`, "unpaid", null]
        );
        const invId = Number((db.prepare("SELECT last_insert_rowid() id").get() as { id: number }).id);
        run("INSERT INTO invoice_items (invoice_id, label, amount) VALUES (?,?,?)", [invId, "Tuition (monthly)", 450]);
        if (m % 2 === 1) run("INSERT INTO invoice_items (invoice_id, label, amount) VALUES (?,?,?)", [invId, "Transportation", 150]);
        void total;
        counts.invoices++;

        // payments: earlier months mostly paid, current month partially
        const payBehavior = rnd();
        const shouldPay = m < months.length - 1 ? payBehavior < 0.8 : payBehavior < 0.35;
        if (shouldPay) {
          receiptCounter++;
          const full = rnd() < 0.82;
          const amount = full ? total : Math.round((total * (0.3 + rnd() * 0.3)) / 50) * 50;
          const payDate = `${months[m]}-${String(2 + Math.floor(rnd() * 8)).padStart(2, "0")}`;
          run(
            "INSERT INTO payments (receipt_no, student_id, amount, method, payment_date, reference, received_by, is_demo) VALUES (?,?,?,?,?,?,?,1)",
            [`RC-${String(receiptCounter).padStart(5, "0")}`, s.id, amount, ["cash", "cash", "transfer", "cheque"][receiptCounter % 4], payDate, `REF-${String(receiptCounter * 77).padStart(6, "0")}`, null]
          );
          const payId = Number((db.prepare("SELECT last_insert_rowid() id").get() as { id: number }).id);
          run("INSERT INTO payment_allocations (payment_id, invoice_id, amount) VALUES (?,?,?)", [payId, invId, amount]);
          run("UPDATE invoices SET status = ? WHERE id = ?", [amount >= total ? "paid" : "partial", invId]);
          counts.payments++;
        }
      }
    }

    // fee structures for reference
    run("INSERT INTO fee_structures (name, type, amount, academic_year_id, recurring, active, is_demo) VALUES ('Registration','registration',1500,?,0,1,1)", [yearId]);
    run("INSERT INTO fee_structures (name, type, amount, academic_year_id, recurring, active, is_demo) VALUES ('Monthly tuition','tuition',450,?,1,1,1)", [yearId]);
    run("INSERT INTO fee_structures (name, type, amount, academic_year_id, recurring, active, is_demo) VALUES ('Transportation','transport',150,?,1,1,1)", [yearId]);

    // ---------------- expenses ----------------
    const EXP = [
      { cat: "salary", desc: "Teaching & admin salaries", amount: 41000, day: "01" },
      { cat: "rent", desc: "Building rent", amount: 8500, day: "02" },
      { cat: "electricity", desc: "Electricity bill", amount: 1450, day: "05" },
      { cat: "water", desc: "Water bill", amount: 380, day: "05" },
      { cat: "supplies", desc: "Classroom supplies", amount: 950, day: "12" },
      { cat: "maintenance", desc: "Maintenance works", amount: 720, day: "18" },
      { cat: "transport", desc: "School bus fuel", amount: 1600, day: "20" },
    ];
    for (const m of months) {
      for (const e of EXP) {
        run(
          "INSERT INTO expenses (category, description, amount, expense_date, paid_to, reference, recorded_by, is_demo) VALUES (?,?,?,?,?,?,?,1)",
          [e.cat, e.desc, e.amount, `${m}-${e.day}`, e.cat === "salary" ? "Staff" : "Provider", `EXP-${m}${e.day}`, null]
        );
        counts.expenses++;
      }
    }

    // ---------------- announcements ----------------
    const ANNS = [
      { title: "Welcome to the new school year", body: "Classes resume on Monday. Please arrive 10 minutes early.", audience: "all", priority: "normal" },
      { title: "Parents' meeting — 6A & 6B", body: "Meeting with homeroom teachers on Thursday at 17:00 in room B-201.", audience: "class", priority: "urgent", classIdx: 0 },
      { title: "Photography day", body: "Individual photos will be taken next Tuesday during the morning.", audience: "parents", priority: "normal" },
      { title: "Staff training workshop", body: "Digital tools workshop for teachers, Saturday 9:00.", audience: "teachers", priority: "normal" },
      { title: "Book fair", body: "The annual book fair opens in the library this week.", audience: "all", priority: "normal" },
      { title: "Sports tournament", body: "Inter-class football tournament on Friday afternoon.", audience: "all", priority: "normal" },
    ];
    ANNS.forEach((a, i) => {
      run(
        "INSERT INTO announcements (title, body, audience, class_id, priority, author_id, publish_date, is_demo) VALUES (?,?,?,?,?,?,?,1)",
        [a.title, a.body, a.audience, a.audience === "class" ? classIds[(a as { classIdx?: number }).classIdx ?? 0] : null, a.priority, null, `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(1 + i * 2).padStart(2, "0")}`]
      );
    });

    // ---------------- QR credentials for all demo students ----------------
    // Each QR card holds ONLY a random token (no personal data inside the code).
    const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
    for (const s of students) {
      let chars = "";
      const buf = crypto.randomBytes ? crypto.randomBytes(12) : Buffer.from(Array.from({ length: 12 }, () => Math.floor(Math.random() * 256)));
      for (let i = 0; i < 12; i++) chars += ALPHABET[buf[i] % ALPHABET.length];
      const token = `EP1-${chars.slice(0, 8)}-${chars.slice(8)}`;
      const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
      run(
        `INSERT INTO student_qr_codes (student_id, token, token_hash, token_preview, status, is_demo) VALUES (?,?,?,?,'active',1)`,
        [s.id, token, tokenHash, token.slice(-4)]
      );
    }

    // ---------------- timetable generator constraints (demo defaults) ----------------
    run(
      "INSERT INTO timetable_constraints (academic_year_id, config, is_demo) VALUES (?,?,1)",
      [yearId, JSON.stringify({
        days: [1, 2, 3, 4, 5],
        dayStart: "08:00",
        dayEnd: "16:30",
        periodMinutes: 60,
        breaks: [{ start: "12:00", end: "13:00" }],
        maxTeacherPerDay: 6,
        maxClassPerDay: 7,
        maxSameSubjectPerDay: 2,
        teacherBusy: [],
        subjectHours: [],
      })]
    );

    // ---------------- demo accounts ----------------
    // Upgrade 0005: the demo `admin` is a SCHOOL owner (role admin, owner
    // profile) — the platform Super Admin console is the separate seeded
    // account Touilebabdelmounim74@gmail.com (migration 0005).
    const adminHash = hashPassword("demo1234");
    run(
      "INSERT INTO users (username, password_hash, role, full_name, email, active, is_demo, perm_profile) VALUES (?,?,?,?,?,1,1,'owner')",
      ["admin", adminHash, "admin", "Amina Bouzidi (demo)", "admin@edupilot.demo"]
    );
    const teacherUserId = Number((db.prepare("SELECT last_insert_rowid() id").get() as { id: number }).id);
    void teacherUserId;
    // demo teacher: teacher 0 (Arabic)
    const t0 = teacherIds[0];
    const t0Row = db.prepare("SELECT first_name, last_name, email FROM teachers WHERE id = ?").get(t0) as { first_name: string; last_name: string; email: string };
    run(
      "INSERT INTO users (username, password_hash, role, full_name, email, active, teacher_id, is_demo) VALUES (?,?,?,?,?,1,?,1)",
      ["teacher", adminHash, "teacher", `${t0Row.first_name} ${t0Row.last_name} (demo)`, t0Row.email, t0]
    );
    // demo parent: parent of student 1
    const pParent = parentIds[2 % parentIds.length];
    const pRow = db.prepare("SELECT first_name, last_name, email FROM parents WHERE id = ?").get(pParent) as { first_name: string; last_name: string; email: string };
    run(
      "INSERT INTO users (username, password_hash, role, full_name, email, active, parent_id, is_demo) VALUES (?,?,?,?,?,1,?,1)",
      ["parent", adminHash, "parent", `${pRow.first_name} ${pRow.last_name} (demo)`, pRow.email, pParent]
    );

    // pick a parent who actually has linked children for a better demo
    const parentWithKids = db.prepare("SELECT parent_id FROM student_parent_links WHERE is_demo = 1 GROUP BY parent_id ORDER BY COUNT(*) DESC LIMIT 1").get() as { parent_id: number };
    if (parentWithKids) {
      run("UPDATE users SET parent_id = ? WHERE username = 'parent' AND is_demo = 1", [parentWithKids.parent_id]);
      const p2 = db.prepare("SELECT first_name, last_name FROM parents WHERE id = ?").get(parentWithKids.parent_id) as { first_name: string; last_name: string };
      run("UPDATE users SET full_name = ? WHERE username = 'parent' AND is_demo = 1", [`${p2.first_name} ${p2.last_name} (demo)`]);
    }

    // ---------------- demo parent conversation + messages ----------------
    const demoParentRow = db.prepare("SELECT parent_id FROM users WHERE username = 'parent' AND is_demo = 1").get() as { parent_id: number } | undefined;
    if (demoParentRow?.parent_id) {
      const childRow = db.prepare("SELECT student_id FROM student_parent_links WHERE parent_id = ? LIMIT 1").get(demoParentRow.parent_id) as { student_id: number } | undefined;
      if (childRow) {
        const convRes = run(
          "INSERT INTO parent_conversations (student_id, parent_id, title, created_by, is_demo) VALUES (?,?,?,?,1)",
          [childRow.student_id, demoParentRow.parent_id, "", null]
        );
        const convId = Number(convRes.lastInsertRowid);
        const staffRow = db.prepare("SELECT id FROM users WHERE username = 'admin' AND is_demo = 1").get() as { id: number } | undefined;
        run(
          "INSERT INTO parent_messages (conversation_id, sender_type, sender_user_id, body, sent_at, delivered_at, read_at, is_demo) VALUES (?,?,?,?, datetime('now','-2 days'), datetime('now','-1 day'), datetime('now','-1 day'),1)",
          [convId, "staff", staffRow?.id ?? null, "Welcome to the parent communication center. We will use this channel for your child's school updates."]
        );
        run(
          "INSERT INTO parent_messages (conversation_id, sender_type, sender_user_id, body, sent_at, delivered_at, is_demo) VALUES (?,?,?,?, datetime('now','-1 day'), datetime('now'),1)",
          [convId, "parent", null, "Thank you — received. Looking forward to the updates."]
        );
        run(
          "UPDATE parent_conversations SET last_message_at = datetime('now'), last_message_preview = ?, updated_at = datetime('now') WHERE id = ?",
          ["Thank you — received…", convId]
        );
      }
    }
  });

  return counts;
}

/** Delete every demo row (safe reset). Real records are untouched. */
export function resetDemo(): void {
  tx(() => {
    const demoUserIds = (db.prepare("SELECT id FROM users WHERE is_demo = 1").all() as { id: number }[]).map((r) => r.id);
    for (const uid of demoUserIds) run("DELETE FROM sessions WHERE user_id = ?", [uid]);
    const demoStudentIds = (db.prepare("SELECT id FROM students WHERE is_demo = 1").all() as { id: number }[]).map((r) => r.id);
    // financial history of demo students is demo data: remove allocations→payments→invoices
    for (const sid of demoStudentIds) {
      const invs = (db.prepare("SELECT id FROM invoices WHERE student_id = ?").all(sid) as { id: number }[]).map((r) => r.id);
      for (const inv of invs) {
        const pays = (db.prepare("SELECT payment_id FROM payment_allocations WHERE invoice_id = ?").all(inv) as { payment_id: number }[]).map((r) => r.payment_id);
        run("DELETE FROM payment_allocations WHERE invoice_id = ?", [inv]);
        for (const pid of pays) run("DELETE FROM payments WHERE id = ?", [pid]);
      }
      run("DELETE FROM invoices WHERE student_id = ?", [sid]);
      run("DELETE FROM payments WHERE student_id = ?", [sid]);
    }
    run("DELETE FROM attendance_records WHERE is_demo = 1");
    run("DELETE FROM grades WHERE is_demo = 1");
    run("DELETE FROM observations WHERE is_demo = 1");
    // upgrade 0002 demo data
    run("DELETE FROM attendance_scans WHERE is_demo = 1");
    run("DELETE FROM student_qr_codes WHERE is_demo = 1");
    run("DELETE FROM message_attachments WHERE is_demo = 1");
    run("DELETE FROM parent_messages WHERE is_demo = 1");
    run("DELETE FROM parent_conversations WHERE is_demo = 1");
    run("DELETE FROM timetable_constraints WHERE is_demo = 1");
    run("DELETE FROM timetable_generations WHERE created_by IN (SELECT id FROM users WHERE is_demo = 1)");
    run("DELETE FROM student_progress_insights WHERE is_demo = 1");
    run("DELETE FROM financial_alerts WHERE is_demo = 1");
    run("DELETE FROM sync_conflicts WHERE user_id IN (SELECT id FROM users WHERE is_demo = 1)");
    run("DELETE FROM devices WHERE user_id IN (SELECT id FROM users WHERE is_demo = 1)");
    run("DELETE FROM assignment_submissions WHERE assignment_id IN (SELECT id FROM assignments WHERE is_demo = 1)");
    run("DELETE FROM assignment_attachments WHERE assignment_id IN (SELECT id FROM assignments WHERE is_demo = 1)");
    run("DELETE FROM assignments WHERE is_demo = 1");
    run("DELETE FROM notifications WHERE user_id IN (SELECT id FROM users WHERE is_demo = 1)");
    run("DELETE FROM announcements WHERE is_demo = 1");
    run("DELETE FROM expenses WHERE is_demo = 1");
    run("DELETE FROM fee_structures WHERE is_demo = 1");
    run("DELETE FROM users WHERE is_demo = 1");
    run("DELETE FROM student_parent_links WHERE is_demo = 1");
    run("DELETE FROM documents WHERE is_demo = 1");
    run("DELETE FROM students WHERE is_demo = 1");
    run("DELETE FROM parents WHERE is_demo = 1");
    run("DELETE FROM timetable_sessions WHERE is_demo = 1");
    run("DELETE FROM teacher_assignments WHERE is_demo = 1");
    run("DELETE FROM classes WHERE is_demo = 1");
    run("DELETE FROM teachers WHERE is_demo = 1");
    run("DELETE FROM terms WHERE academic_year_id IN (SELECT id FROM academic_years WHERE is_demo = 1)");
    run("DELETE FROM academic_years WHERE is_demo = 1");
    run("DELETE FROM subjects WHERE is_demo = 1");
    run("DELETE FROM grade_levels WHERE is_demo = 1");
    setSettings({ demo_mode: "0" });
    // if the current year was demo, clear the pointer
    const s = getSettings();
    const y = db.prepare("SELECT id FROM academic_years WHERE id = ?").get(Number(s.current_academic_year_id) || 0) as { id: number } | undefined;
    if (!y) setSettings({ current_academic_year_id: "" });
    void currentAcademicYearId;
  });
}
