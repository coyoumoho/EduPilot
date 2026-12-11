<?php
/**
 * EduPilot — Hostinger backend bootstrap.
 *
 * Loads config, opens the MySQL connection, enforces the shared-token
 * auth header, sets CORS, and parses JSON bodies. Every API endpoint
 * under /api/ starts with `require __DIR__ . '/../lib.php';`.
 */

declare(strict_types=1);

$config_path = __DIR__ . '/config.php';
if (!file_exists($config_path)) {
    http_response_code(500);
    header('Content-Type: application/json');
    echo json_encode(['ok' => false, 'code' => 'config_missing',
                      'message' => 'Copy config.example.php to config.php and fill in values.']);
    exit;
}
$CFG = require $config_path;

// CORS — the desktop app runs locally (127.0.0.1) and does not need CORS,
// but the admin HTML console is served from the same origin. Allow the
// configured origin so a future web admin can call the API from the browser.
header('Access-Control-Allow-Origin: ' . ($CFG['cors_origin'] ?? '*'));
header('Access-Control-Allow-Headers: Content-Type, X-Hostinger-Token, X-Admin-Token');
header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
header('Content-Type: application/json; charset=utf-8');
if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') { http_response_code(204); exit; }

// MySQL connection (Hostinger: localhost + the credentials from hPanel).
function db(): PDO {
    global $CFG;
    static $pdo = null;
    if ($pdo === null) {
        $dsn = "mysql:host={$CFG['db_host']};dbname={$CFG['db_name']};charset=utf8mb4";
        $pdo = new PDO($dsn, $CFG['db_user'], $CFG['db_pass'], [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
        ]);
    }
    return $pdo;
}

// JSON body parser — works for both POST and GET (no body).
function body(): array {
    $raw = file_get_contents('php://input');
    if (!$raw) return [];
    $j = json_decode($raw, true);
    return is_array($j) ? $j : [];
}

function json_out($obj, int $code = 200): void {
    http_response_code($code);
    echo json_encode($obj);
    exit;
}

// Shared-token guard. Every desktop request carries X-Hostinger-Token.
function require_sync_token(): void {
    global $CFG;
    $token = $_SERVER['HTTP_X_HOSTINGER_TOKEN'] ?? '';
    if (!hash_equals($CFG['sync_token'], $token)) {
        json_out(['ok' => false, 'code' => 'unauthorized'], 401);
    }
}

// Admin-token guard (Super Admin management API).
function require_admin_token(): void {
    global $CFG;
    $token = $_SERVER['HTTP_X_ADMIN_TOKEN'] ?? '';
    if (!hash_equals($CFG['admin_token'], $token)) {
        json_out(['ok' => false, 'code' => 'unauthorized'], 401);
    }
}

// Ed25519 signing helpers (libsodium).
function sign_token(array $payload): string {
    global $CFG;
    $priv = file_get_contents($CFG['signing_private_key']);
    $body = base64url_encode(json_encode($payload));
    $sig = sodium_crypto_sign_detached($body, $priv);
    return 'EDU1.' . $body . '.' . base64url_encode($sig);
}

function verify_token(string $token): ?array {
    global $CFG;
    $parts = explode('.', $token);
    if (count($parts) !== 3 || $parts[0] !== 'EDU1') return null;
    $pub = file_get_contents($CFG['signing_public_key']);
    $ok = sodium_crypto_sign_verify_detached(
        base64url_decode($parts[2]), $parts[1], $pub
    );
    if (!$ok) return null;
    $p = json_decode(base64url_decode($parts[1]), true);
    return is_array($p) ? $p : null;
}

function base64url_encode(string $s): string {
    return rtrim(strtr(base64_encode($s), '+/', '-_'), '=');
}
function base64url_decode(string $s): string {
    return base64_decode(strtr($s, '-_', '+/'));
}
