<?php
/**
 * POST /api/entitlement/check
 *
 * Re-check a cached entitlement token against the central MySQL users
 * table. The desktop app calls this on every launch / reconnect / 5-min
 * cycle. If the Super Admin revoked the account since the last check,
 * the response reports valid:false and the desktop kills the local
 * session + wipes the cached token.
 *
 * Request:  { token:'EDU1...' }
 * Response: { ok:true, data:{ valid:true, token?, status:'active' } }
 *           { ok:true, data:{ valid:false, status:'revoked'|'suspended'|... } }
 */
declare(strict_types=1);
require __DIR__ . '/../lib.php';

$body = body();
$token = $body['token'] ?? '';
$payload = verify_token((string)$token);
if (!$payload || !isset($payload['userId'])) {
    json_out(['ok' => true, 'data' => ['valid' => false, 'status' => 'entitlement_invalid']]);
}

$pdo = db();
$stmt = $pdo->prepare("SELECT status, must_change_password FROM users WHERE id = ? LIMIT 1");
$stmt->execute([(int)$payload['userId']]);
$user = $stmt->fetch();
if (!$user) {
    json_out(['ok' => true, 'data' => ['valid' => false, 'status' => 'revoked']]);
}
if ($user['status'] !== 'active') {
    json_out(['ok' => true, 'data' => ['valid' => false, 'status' => $user['status']]]);
}

// Refresh lastVerifiedAt: re-sign the token with a fresh timestamp so the
// desktop's encrypted cache reflects the most recent successful check.
$payload['lastVerifiedAt'] = date('c');
$refreshed = sign_token($payload);
json_out(['ok' => true, 'data' => ['valid' => true, 'token' => $refreshed, 'status' => 'active']]);
