<?php
/**
 * GET /api/entitlement/pubkey
 *
 * Returns the backend's Ed25519 public key (SPKI PEM) so a fresh desktop
 * install can pin it on first contact (trust-on-first-use).
 */
declare(strict_types=1);
require __DIR__ . '/../lib.php';
$pubPem = file_get_contents($CFG['signing_public_key']);
json_out(['ok' => true, 'data' => ['publicKeyPem' => $pubPem]]);
