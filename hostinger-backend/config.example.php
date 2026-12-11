<?php
/**
 * EduPilot — Hostinger backend configuration.
 *
 * Copy this file to `config.php` and fill in the values for your Hostinger
 * account. The EduPilot.exe desktop app talks to this backend through the
 * shared token below; the Super Admin uses the same token to provision
 * users and toggle their status.
 *
 * The MySQL credentials come from Hostinger → hPanel → Databases → MySQL.
 * Create a database named `u123456789_edupilot` (Hostinger convention),
 * create a user, grant ALL on that DB, and paste the values here.
 */

return [
    // Hostinger MySQL database (hPanel → Databases → MySQL)
    'db_host' => 'localhost',
    'db_name' => 'u123456789_edupilot',
    'db_user' => 'u123456789_edupilot',
    'db_pass' => 'change-me-db-password',

    // Shared secret between the desktop app and this backend.
    // Generate a strong one: `php -r "echo bin2hex(random_bytes(32));"`
    // The SAME value goes into <data>/hostinger-token.txt on every desktop.
    'sync_token' => 'change-me-sync-token',

    // Super Admin management API token (separate from sync_token — used by
    // the admin HTML console at /admin/). Generate another 32-byte hex.
    'admin_token' => 'change-me-admin-token',

    // Ed25519 keypair (PEM). Generate ONCE on the backend with:
    //   php -r "
    //     $k = sodium_crypto_sign_keypair();
    //     file_put_contents('signing_private.pem', $k);
    //     file_put_contents('signing_public.pem', sodium_crypto_sign_publickey($k));
    //   "
    // The PUBLIC key is what the desktop pins (trust-on-first-use) to
    // verify entitlement signatures offline.
    'signing_private_key' => __DIR__ . '/signing_private.pem',
    'signing_public_key'  => __DIR__ . '/signing_public.pem',

    // CORS — only the desktop app (running locally on 127.0.0.1) needs to
    // reach this backend, but the entitlement server's HTML admin console
    // is served from the same origin. Leave `*` for simplicity on shared
    // hosting; tighten to your admin domain in production.
    'cors_origin' => '*',
];
