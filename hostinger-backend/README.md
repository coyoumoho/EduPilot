# EduPilot — Hostinger Backend (PHP + MySQL)

This is the **central backend** that the EduPilot.exe desktop app talks to
for: (1) online-first authentication & entitlement issuance, (2) Super Admin
user provisioning, and (3) bi-directional data sync between every device
on every network.

## Files

```
hostinger-backend/
├── .htaccess                  ← pretty-URL routing + key protection
├── config.example.php         ← copy to config.php, fill in values
├── lib.php                    ← bootstrap (MySQL PDO, JSON, signing helpers)
├── schema.sql                 ← run once in phpMyAdmin
├── api/
│   ├── sync/
│   │   ├── push.php           ← POST /api/sync/push  — desktop → MySQL
│   │   └── pull.php           ← GET  /api/sync/pull  — MySQL → desktop
│   └── entitlement/
│       ├── verify.php         ← POST /api/entitlement/verify
│       ├── check.php          ← POST /api/entitlement/check
│       └── pubkey.php         ← GET  /api/entitlement/pubkey
└── admin/
    ├── index.php              ← HTML Super Admin console (GET /)
    └── users.php              ← GET/POST /admin/users
```

## Setup on Hostinger (5 minutes)

1. **Create the database** — hPanel → Databases → MySQL Databases →
   Create a new database, e.g. `u123456789_edupilot`. Create a user,
   grant ALL privileges, copy the password.

2. **Import the schema** — hPanel → phpMyAdmin → select your database →
   Import → choose `schema.sql` from this folder → Go. This creates every
   table and seeds the platform Super Admin (`superadmin` /
   `EduPilot@2026`, forced first-login change).

3. **Generate the signing keypair** — SSH into Hostinger (or use the
   Terminal in hPanel) and run:
   ```bash
   cd ~/domains/your-domain/public_html/edupilot-backend
   php -r '
     $k = sodium_crypto_sign_keypair();
     file_put_contents("signing_private.pem", $k);
     file_put_contents("signing_public.pem", sodium_crypto_sign_publickey($k));
   '
   chmod 600 signing_private.pem signing_public.pem
   ```
   The public key is what desktop apps pin (trust-on-first-use) to verify
   entitlement signatures offline.

4. **Generate strong tokens** — run twice (one for sync, one for admin):
   ```bash
   php -r "echo bin2hex(random_bytes(32)) . PHP_EOL;"
   ```

5. **Copy `config.example.php` to `config.php`** and fill in:
   - `db_host` (Hostinger: `localhost`)
   - `db_name`, `db_user`, `db_pass`
   - `sync_token` (one of the hex strings you just generated)
   - `admin_token` (the other hex string)

6. **Upload** the entire `hostinger-backend/` folder to your domain, e.g.
   `~/domains/api.your-domain.tld/public_html/`. The `.htaccess` takes
   care of routing.

7. **Verify** — visit `https://api.your-domain.tld/` in a browser. You
   should see the Super Admin HTML console. Try creating a user (it will
   ask for the admin_token via the X-Admin-Token header — the HTML console
   sends it automatically from `config.php`).

## Configuring the desktop app

On each desktop that should sync against this backend, create three files
in the EduPilot data directory (`%LOCALAPPDATA%\EduPilot\data\` on
Windows, `~/.edupilot/data/` on Linux/macOS):

| File                       | Content                                       |
| -------------------------- | --------------------------------------------- |
| `hostinger-url.txt`        | `https://api.your-domain.tld`                 |
| `hostinger-token.txt`      | the `sync_token` from `config.php`            |
| `hostinger-school-id.txt`  | `1` (or the schoolId this desktop belongs to) |

The Super Admin can also configure these from inside the app via
`POST /api/sync/hostinger/configure` (Super Admin only).

## API contract

### `POST /api/sync/push`

```jsonc
// request
{ "schoolId": 1,
  "mutations": [
    { "clientUuid": "uuid-1", "entity": "/api/payments",
      "operation": "create", "payload": { /* full row */ },
      "appliedAt": "2026-12-11T...", "schoolId": 1 }
  ] }

// response
{ "ok": true, "applied": 1, "conflicts": [] }
```

### `GET /api/sync/pull?since=ISO8601&schoolId=1`

```jsonc
{ "ok": true, "cursor": "2026-12-11T...",
  "data": {
    "teachers": [ { "id": 1, ... }, ... ],
    "students": [ ... ],
    "payments": [ ... ]
  } }
```

### `POST /api/entitlement/verify`

```jsonc
// request
{ "username": "james.teacher", "password": "...", "deviceId": "uuid" }
// response
{ "ok": true,
  "data": { "token": "EDU1.<b64>.<b64>",
            "publicKeyPem": "-----BEGIN PUBLIC KEY-----\n...",
            "user": { "id": 1, "username": "james.teacher", "role": "teacher",
                      "password_hash": "$2b$10$...", "school_id": 1, ... } } }
```

### `POST /api/entitlement/check`

```jsonc
// request  { "token": "EDU1...." }
// response { "ok": true, "data": { "valid": true, "token": "<refreshed>", "status": "active" } }
//        or { "ok": true, "data": { "valid": false, "status": "revoked" } }
```

### Super Admin management API (X-Admin-Token header)

```
GET  /admin/users                       — list every user
POST /admin/users                       — provision a new user
POST /admin/users/<username>/status     — set status: active|suspended|revoked|inactive
```

## Security model

- **Only Super-Admin-provisioned users** can authenticate. There is no
  self-signup; the desktop app refuses to bootstrap any account that the
  Hostinger backend has not verified.
- **Demo accounts are abolished.** The desktop's `/api/setup/seed-demo`
  route returns `410 Gone`. The `is_demo=1` flag still exists in the
  schema for backwards compatibility but no row is ever created with it.
- **Revocation is instant.** When the Super Admin sets a user's status to
  `revoked` on Hostinger, the next `/api/entitlement/check` call from
  that user's desktop returns `valid:false` and the desktop immediately
  kills the local session, wipes the cached entitlement, and forces the
  user back to the login page.
- **Shared secret.** Both `sync_token` and `admin_token` are 256-bit hex
  strings; rotate them by editing `config.php` and every desktop's
  `hostinger-token.txt`.
- **Signing keypair.** The Ed25519 private key never leaves Hostinger.
  Desktops pin the public key on first contact and verify every
  entitlement signature offline.
