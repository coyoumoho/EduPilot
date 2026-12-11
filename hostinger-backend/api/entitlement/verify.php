<?php
/**
 * POST /api/entitlement/verify
 *
 * The desktop EduPilot.exe calls this on the FIRST login of a device when
 * a remote backend is configured. Verifies the credentials against the
 * central MySQL users table, refuses demo / suspended / revoked accounts,
 * and issues a signed entitlement token the device caches encrypted for
 * offline continuity.
 *
 * Request:  { username, password, deviceId }
 * Response: { ok:true, data:{ user:{...}, token:'EDU1...', publicKeyPem:'...' } }
 *           { ok:false, code:'invalid_credentials'|'account_revoked'|... }
 */
declare(strict_types=1);
require __DIR__ . '/../lib.php';

$body = body();
$username = trim($body['username'] ?? '');
$password = $body['password'] ?? '';
$deviceId = $body['deviceId'] ?? '';
if ($username === '' || $password === '') {
    json_out(['ok' => false, 'code' => 'bad_request'], 400);
}

// Look up by username OR (unambiguous) email.
$pdo = db();
$stmt = $pdo->prepare(
    "SELECT id, username, password_hash, role, full_name, email, active, status,
            must_change_password, school_id, is_demo, perm_profile
     FROM users WHERE username = ? LIMIT 1"
);
$stmt->execute([$username]);
$user = $stmt->fetch();
if (!$user) {
    $stmt = $pdo->prepare(
        "SELECT id, username, password_hash, role, full_name, email, active, status,
                must_change_password, school_id, is_demo, perm_profile
         FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1"
    );
    $stmt->execute([$username]);
    $user = $stmt->fetch();
}

if (!$user || !password_verify($password, $user['password_hash'])) {
    json_out(['ok' => false, 'code' => 'invalid_credentials'], 401);
}
// Demo accounts never receive an entitlement.
if ((int)$user['is_demo'] === 1) {
    json_out(['ok' => false, 'code' => 'demo_disabled'], 403);
}
if ((int)$user['active'] !== 1 || in_array($user['status'], ['suspended', 'inactive', 'revoked'], true)) {
    $code = $user['status'] === 'suspended' ? 'account_suspended'
          : ($user['status'] === 'revoked' ? 'account_revoked' : 'account_disabled');
    json_out(['ok' => false, 'code' => $code], 403);
}
if ($user['status'] === 'pending') {
    json_out(['ok' => false, 'code' => 'account_pending_activation'], 403);
}

// Issue the signed entitlement.
$now = date('c');
$token = sign_token([
    'v' => 1,
    'userId' => (int)$user['id'],
    'username' => $user['username'],
    'role' => $user['role'],
    'permProfile' => $user['perm_profile'],
    'schoolId' => (int)$user['school_id'],
    'status' => 'active',
    'deviceId' => $deviceId,
    'issuedAt' => $now,
    'lastVerifiedAt' => $now,
]);

$pubPem = file_get_contents($CFG['signing_public_key']);
json_out([
    'ok' => true,
    'data' => [
        'token' => $token,
        'publicKeyPem' => $pubPem,
        'user' => [
            'id' => (int)$user['id'],
            'username' => $user['username'],
            'role' => $user['role'],
            'full_name' => $user['full_name'],
            'email' => $user['email'],
            'school_id' => (int)$user['school_id'],
            'password_hash' => $user['password_hash'],
            'status' => $user['status'],
            'must_change_password' => (int)$user['must_change_password'],
            'is_demo' => (int)$user['is_demo'],
        ],
    ],
]);
