<?php
/**
 * POST /api/sync/push
 *
 * Receives a batch of locally-applied mutations from a desktop EduPilot.exe
 * and upserts each one into MySQL. Idempotent: each mutation carries a
 * client_uuid; a replayed batch cannot create duplicates because the
 * sync_log table's PRIMARY KEY is client_uuid.
 *
 * Request body (JSON):
 *   { schoolId: 1, mutations: [ { clientUuid, entity, operation, payload, appliedAt, schoolId } ] }
 *
 * Response:
 *   { ok:true, applied: N, conflicts: [] }
 *   { ok:false, code:'unauthorized'|'bad_request'|'...' }
 */
declare(strict_types=1);
require __DIR__ . '/../lib.php';
require_sync_token();

$body = body();
if (!isset($body['mutations']) || !is_array($body['mutations'])) {
    json_out(['ok' => false, 'code' => 'bad_request'], 400);
}
$schoolId = (int)($body['schoolId'] ?? 0);
if ($schoolId <= 0) json_out(['ok' => false, 'code' => 'bad_request'], 400);

$pdo = db();
$applied = 0;
$conflicts = [];

// Upsert statements keyed by entity URL prefix. The desktop's `entity`
// field is the API URL (e.g. /api/payments), so we match on the table
// name encoded in the URL.
$upserts = [
    '/api/payments' => function (array $p) use ($pdo, $schoolId): void {
        $stmt = $pdo->prepare(
            "INSERT INTO payments (id, receipt_no, student_id, amount, method, payment_date, notes, client_uuid, school_id, updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,?)
             ON DUPLICATE KEY UPDATE
               receipt_no=VALUES(receipt_no), student_id=VALUES(student_id), amount=VALUES(amount),
               method=VALUES(method), payment_date=VALUES(payment_date), notes=VALUES(notes),
               school_id=VALUES(school_id), updated_at=VALUES(updated_at)"
        );
        $stmt->execute([
            $p['id'] ?? null, $p['receipt_no'] ?? null, $p['student_id'] ?? null,
            $p['amount'] ?? 0, $p['method'] ?? 'cash', $p['payment_date'] ?? null,
            $p['notes'] ?? null, $p['client_uuid'] ?? null, $p['school_id'] ?? $schoolId,
            $p['updated_at'] ?? date('c'),
        ]);
    },
    '/api/expenses' => function (array $p) use ($pdo, $schoolId): void {
        $stmt = $pdo->prepare(
            "INSERT INTO expenses (id, category, description, amount, expense_date, school_id, updated_at)
             VALUES (?,?,?,?,?,?,?)
             ON DUPLICATE KEY UPDATE
               category=VALUES(category), description=VALUES(description), amount=VALUES(amount),
               expense_date=VALUES(expense_date), school_id=VALUES(school_id), updated_at=VALUES(updated_at)"
        );
        $stmt->execute([
            $p['id'] ?? null, $p['category'] ?? 'other', $p['description'] ?? '',
            $p['amount'] ?? 0, $p['expense_date'] ?? null,
            $p['school_id'] ?? $schoolId, $p['updated_at'] ?? date('c'),
        ]);
    },
    '/api/invoices' => function (array $p) use ($pdo, $schoolId): void {
        $stmt = $pdo->prepare(
            "INSERT INTO invoices (id, invoice_no, student_id, period, issue_date, due_date, status, school_id, updated_at)
             VALUES (?,?,?,?,?,?,?,?,?)
             ON DUPLICATE KEY UPDATE
               invoice_no=VALUES(invoice_no), student_id=VALUES(student_id), period=VALUES(period),
               issue_date=VALUES(issue_date), due_date=VALUES(due_date), status=VALUES(status),
               school_id=VALUES(school_id), updated_at=VALUES(updated_at)"
        );
        $stmt->execute([
            $p['id'] ?? null, $p['invoice_no'] ?? null, $p['student_id'] ?? null,
            $p['period'] ?? null, $p['issue_date'] ?? null, $p['due_date'] ?? null,
            $p['status'] ?? 'unpaid', $p['school_id'] ?? $schoolId, $p['updated_at'] ?? date('c'),
        ]);
    },
    '/api/teachers' => function (array $p) use ($pdo, $schoolId): void {
        $stmt = $pdo->prepare(
            "INSERT INTO teachers (id, employee_no, first_name, last_name, name_ar, gender, email, phone, address, specialization, hire_date, base_salary, archived, school_id, updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
             ON DUPLICATE KEY UPDATE
               employee_no=VALUES(employee_no), first_name=VALUES(first_name), last_name=VALUES(last_name),
               name_ar=VALUES(name_ar), gender=VALUES(gender), email=VALUES(email), phone=VALUES(phone),
               address=VALUES(address), specialization=VALUES(specialization), hire_date=VALUES(hire_date),
               base_salary=VALUES(base_salary), archived=VALUES(archived), school_id=VALUES(school_id),
               updated_at=VALUES(updated_at)"
        );
        $stmt->execute([
            $p['id'] ?? null, $p['employee_no'] ?? null, $p['first_name'] ?? '', $p['last_name'] ?? '',
            $p['name_ar'] ?? null, $p['gender'] ?? null, $p['email'] ?? null, $p['phone'] ?? null,
            $p['address'] ?? null, $p['specialization'] ?? null, $p['hire_date'] ?? null,
            $p['base_salary'] ?? null, $p['archived'] ? 1 : 0,
            $p['school_id'] ?? $schoolId, $p['updated_at'] ?? date('c'),
        ]);
    },
    '/api/parents' => function (array $p) use ($pdo, $schoolId): void {
        $stmt = $pdo->prepare(
            "INSERT INTO parents (id, code, first_name, last_name, name_ar, relationship, phone, phone_2, email, address, occupation, custody_note, archived, school_id, updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
             ON DUPLICATE KEY UPDATE
               code=VALUES(code), first_name=VALUES(first_name), last_name=VALUES(last_name),
               name_ar=VALUES(name_ar), relationship=VALUES(relationship), phone=VALUES(phone),
               phone_2=VALUES(phone_2), email=VALUES(email), address=VALUES(address),
               occupation=VALUES(occupation), custody_note=VALUES(custody_note), archived=VALUES(archived),
               school_id=VALUES(school_id), updated_at=VALUES(updated_at)"
        );
        $stmt->execute([
            $p['id'] ?? null, $p['code'] ?? null, $p['first_name'] ?? '', $p['last_name'] ?? '',
            $p['name_ar'] ?? null, $p['relationship'] ?? 'father', $p['phone'] ?? null,
            $p['phone_2'] ?? null, $p['email'] ?? null, $p['address'] ?? null,
            $p['occupation'] ?? null, $p['custody_note'] ?? null, $p['archived'] ? 1 : 0,
            $p['school_id'] ?? $schoolId, $p['updated_at'] ?? date('c'),
        ]);
    },
    '/api/students' => function (array $p) use ($pdo, $schoolId): void {
        $stmt = $pdo->prepare(
            "INSERT INTO students (id, student_no, first_name, last_name, name_ar, gender, birth_date, class_id, status, medical_notes, school_id, updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
             ON DUPLICATE KEY UPDATE
               student_no=VALUES(student_no), first_name=VALUES(first_name), last_name=VALUES(last_name),
               name_ar=VALUES(name_ar), gender=VALUES(gender), birth_date=VALUES(birth_date),
               class_id=VALUES(class_id), status=VALUES(status), medical_notes=VALUES(medical_notes),
               school_id=VALUES(school_id), updated_at=VALUES(updated_at)"
        );
        $stmt->execute([
            $p['id'] ?? null, $p['student_no'] ?? null, $p['first_name'] ?? '', $p['last_name'] ?? '',
            $p['name_ar'] ?? null, $p['gender'] ?? null, $p['birth_date'] ?? null,
            $p['class_id'] ?? null, $p['status'] ?? 'active', $p['medical_notes'] ?? null,
            $p['school_id'] ?? $schoolId, $p['updated_at'] ?? date('c'),
        ]);
    },
    '/api/classes' => function (array $p) use ($pdo, $schoolId): void {
        $stmt = $pdo->prepare(
            "INSERT INTO classes (id, name, grade_level_id, academic_year_id, room, capacity, homeroom_teacher_id, archived, school_id, updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,?)
             ON DUPLICATE KEY UPDATE
               name=VALUES(name), grade_level_id=VALUES(grade_level_id), academic_year_id=VALUES(academic_year_id),
               room=VALUES(room), capacity=VALUES(capacity), homeroom_teacher_id=VALUES(homeroom_teacher_id),
               archived=VALUES(archived), school_id=VALUES(school_id), updated_at=VALUES(updated_at)"
        );
        $stmt->execute([
            $p['id'] ?? null, $p['name'] ?? '', $p['grade_level_id'] ?? null,
            $p['academic_year_id'] ?? null, $p['room'] ?? null, $p['capacity'] ?? 30,
            $p['homeroom_teacher_id'] ?? null, $p['archived'] ? 1 : 0,
            $p['school_id'] ?? $schoolId, $p['updated_at'] ?? date('c'),
        ]);
    },
    '/api/announcements' => function (array $p) use ($pdo, $schoolId): void {
        $stmt = $pdo->prepare(
            "INSERT INTO announcements (id, title, body, audience, class_id, priority, publish_date, expiry_date, author_id, school_id, updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?)
             ON DUPLICATE KEY UPDATE
               title=VALUES(title), body=VALUES(body), audience=VALUES(audience),
               class_id=VALUES(class_id), priority=VALUES(priority), publish_date=VALUES(publish_date),
               expiry_date=VALUES(expiry_date), author_id=VALUES(author_id), school_id=VALUES(school_id),
               updated_at=VALUES(updated_at)"
        );
        $stmt->execute([
            $p['id'] ?? null, $p['title'] ?? '', $p['body'] ?? '',
            $p['audience'] ?? 'all', $p['class_id'] ?? null, $p['priority'] ?? 'normal',
            $p['publish_date'] ?? null, $p['expiry_date'] ?? null, $p['author_id'] ?? null,
            $p['school_id'] ?? $schoolId, $p['updated_at'] ?? date('c'),
        ]);
    },
];

foreach ($body['mutations'] as $m) {
    $entity = $m['entity'] ?? '';
    $payload = is_array($m['payload'] ?? null) ? $m['payload'] : [];
    $clientUuid = $m['clientUuid'] ?? '';
    $opSchoolId = (int)($m['schoolId'] ?? $schoolId);
    if ($opSchoolId !== $schoolId) {
        $conflicts[] = ['clientUuid' => $clientUuid, 'code' => 'school_mismatch'];
        continue;
    }
    // Idempotency: skip if we've already received this clientUuid.
    $check = $pdo->prepare("SELECT 1 FROM sync_log WHERE client_uuid = ? AND status = 'applied'");
    $check->execute([$clientUuid]);
    if ($check->fetchColumn()) { $applied++; continue; }

    // Match the entity URL to an upsert. The URL may end with /<id> for
    // updates — strip it before matching.
    $prefix = preg_replace('/\/\d+$/', '', $entity);
    if (isset($upserts[$prefix])) {
        try {
            $upserts[$prefix]($payload);
            $applied++;
        } catch (Throwable $e) {
            $conflicts[] = ['clientUuid' => $clientUuid, 'code' => 'upsert_error', 'message' => $e->getMessage()];
        }
    }
    // Record the mutation in sync_log for idempotency.
    $log = $pdo->prepare(
        "INSERT IGNORE INTO sync_log (client_uuid, entity, operation, payload, status, school_id)
         VALUES (?,?,?,?, 'applied', ?)"
    );
    $log->execute([
        $clientUuid, $entity, $m['operation'] ?? 'create',
        json_encode($payload), $schoolId,
    ]);
}

json_out(['ok' => true, 'applied' => $applied, 'conflicts' => $conflicts]);
