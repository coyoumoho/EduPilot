<?php
/**
 * GET /api/sync/pull?since=ISO8601&schoolId=N
 *
 * Returns every domain row whose updated_at is newer than `since`, scoped
 * to schoolId. The desktop app upserts each row into its local SQLite via
 * the table's natural primary key, then advances its cursor to the
 * response's `cursor` field.
 *
 * Tables returned (in dependency order):
 *   subjects, classes, teachers, parents, students,
 *   invoices, payments, expenses, announcements
 *
 * Response:
 *   { ok:true, cursor:'2026-12-11T...', data: { teachers:[...], students:[...] } }
 */
declare(strict_types=1);
require __DIR__ . '/../lib.php';
require_sync_token();

$since   = $_GET['since']   ?? '1970-01-01T00:00:00Z';
$schoolId = (int)($_GET['schoolId'] ?? 0);
if ($schoolId <= 0) json_out(['ok' => false, 'code' => 'bad_request'], 400);

$pdo = db();
$data = [];

$tables = [
    'subjects'      => "SELECT id, code, name_en, name_fr, name_ar, coefficient, school_id, updated_at FROM subjects WHERE school_id = ? AND updated_at > ?",
    'classes'       => "SELECT id, name, grade_level_id, academic_year_id, room, capacity, homeroom_teacher_id, archived, school_id, updated_at FROM classes WHERE school_id = ? AND updated_at > ?",
    'teachers'      => "SELECT id, employee_no, first_name, last_name, name_ar, gender, email, phone, address, specialization, hire_date, base_salary, archived, school_id, updated_at FROM teachers WHERE school_id = ? AND updated_at > ?",
    'parents'       => "SELECT id, code, first_name, last_name, name_ar, relationship, phone, phone_2, email, address, occupation, custody_note, archived, school_id, updated_at FROM parents WHERE school_id = ? AND updated_at > ?",
    'students'      => "SELECT id, student_no, first_name, last_name, name_ar, gender, birth_date, class_id, status, medical_notes, school_id, updated_at FROM students WHERE school_id = ? AND updated_at > ?",
    'invoices'      => "SELECT id, invoice_no, student_id, period, issue_date, due_date, status, school_id, updated_at FROM invoices WHERE school_id = ? AND updated_at > ?",
    'payments'      => "SELECT id, receipt_no, student_id, amount, method, payment_date, notes, client_uuid, school_id, updated_at FROM payments WHERE school_id = ? AND updated_at > ?",
    'expenses'      => "SELECT id, category, description, amount, expense_date, school_id, updated_at FROM expenses WHERE school_id = ? AND updated_at > ?",
    'announcements' => "SELECT id, title, body, audience, class_id, priority, publish_date, expiry_date, author_id, school_id, updated_at FROM announcements WHERE school_id = ? AND updated_at > ?",
];

foreach ($tables as $name => $sql) {
    $stmt = $pdo->prepare($sql);
    $stmt->execute([$schoolId, $since]);
    $rows = $stmt->fetchAll();
    // Normalize: cast archived TINYINT to bool, NULLs to null, numbers to floats.
    foreach ($rows as &$r) {
        if (isset($r['archived'])) $r['archived'] = $r['archived'] ? true : false;
        if (isset($r['capacity'])) $r['capacity'] = (int)$r['capacity'];
        if (isset($r['coefficient'])) $r['coefficient'] = (float)$r['coefficient'];
        if (isset($r['amount'])) $r['amount'] = (float)$r['amount'];
        if (isset($r['base_salary'])) $r['base_salary'] = $r['base_salary'] !== null ? (float)$r['base_salary'] : null;
    }
    if ($rows) $data[$name] = $rows;
}

json_out([
    'ok'     => true,
    'cursor' => date('c'), // server "now" — desktop advances to this
    'data'   => $data,
]);
