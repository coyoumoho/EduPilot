<?php
/**
 * GET  /admin/users            → roster (array of {id, username, role, status, ...})
 * POST /admin/users            → provision a new user
 *        body: { username, password, role, full_name, email, school_id }
 * POST /admin/users/:username/status → set status (active|suspended|revoked|inactive)
 *        body: { status }
 *
 * All routes require the X-Admin-Token header (separate from sync_token;
 * configured in config.php).
 */
declare(strict_types=1);
require __DIR__ . '/../lib.php';
require_admin_token();

$pdo = db();
$method = $_SERVER['REQUEST_METHOD'];
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
// Normalize: strip leading /admin prefix and trailing slashes.
$path = trim($path, '/');
$parts = explode('/', $parts);
// We expect: admin/users, admin/users/<username>/status
if (count($parts) >= 2 && $parts[0] === 'admin' && $parts[1] === 'users') {

    // GET /admin/users — list
    if ($method === 'GET' && count($parts) === 2) {
        $rows = $pdo->query(
            "SELECT id, username, role, full_name, email, school_id, status, active, must_change_password, last_login_at
             FROM users ORDER BY id"
        )->fetchAll();
        json_out(['ok' => true, 'data' => ['users' => $rows]]);
    }

    // POST /admin/users — provision
    if ($method === 'POST' && count($parts) === 2) {
        $b = body();
        $username = trim($b['username'] ?? '');
        $password = $b['password'] ?? '';
        $role = $b['role'] ?? '';
        $fullName = $b['full_name'] ?? $username;
        $email = $b['email'] ?? ($username . '@edupilot.remote');
        $schoolId = (int)($b['school_id'] ?? 1);
        if ($username === '' || $password === '' || !in_array($role, ['admin', 'teacher', 'parent'], true)) {
            json_out(['ok' => false, 'code' => 'bad_request'], 400);
        }
        // Check for existing user.
        $chk = $pdo->prepare("SELECT id FROM users WHERE username = ? OR LOWER(email) = LOWER(?) LIMIT 1");
        $chk->execute([$username, $email]);
        if ($chk->fetch()) {
            json_out(['ok' => false, 'code' => 'user_exists'], 409);
        }
        $hash = password_hash($password, PASSWORD_BCRYPT);
        $stmt = $pdo->prepare(
            "INSERT INTO users (username, password_hash, role, full_name, email, school_id, status, active, must_change_password, is_demo)
             VALUES (?,?,?,?,?,?,'active',1,0,0)"
        );
        $stmt->execute([$username, $hash, $role, $fullName, $email, $schoolId]);
        $id = (int)$pdo->lastInsertId();
        json_out(['ok' => true, 'data' => ['user' => [
            'id' => $id, 'username' => $username, 'role' => $role,
            'full_name' => $fullName, 'email' => $email, 'school_id' => $schoolId,
            'status' => 'active',
        ]]]);
    }

    // POST /admin/users/<username>/status — set status
    if ($method === 'POST' && count($parts) === 4 && $parts[3] === 'status') {
        $username = urldecode($parts[2]);
        $b = body();
        $status = $b['status'] ?? 'revoked';
        if (!in_array($status, ['active', 'suspended', 'revoked', 'inactive'], true)) {
            json_out(['ok' => false, 'code' => 'bad_request'], 400);
        }
        $stmt = $pdo->prepare("UPDATE users SET status = ?, active = ?, updated_at = NOW() WHERE username = ?");
        $active = $status === 'active' ? 1 : 0;
        $stmt->execute([$status, $active, $username]);
        if ($stmt->rowCount() === 0) {
            json_out(['ok' => false, 'code' => 'not_found'], 404);
        }
        json_out(['ok' => true, 'data' => ['username' => $username, 'status' => $status]]);
    }
}

json_out(['ok' => false, 'code' => 'not_found'], 404);
