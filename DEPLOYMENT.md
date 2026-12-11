# EduPilot — Deployment Guide (Super Admin Exclusive + Hostinger Sync + Standalone .exe)

This guide explains exactly how to deploy the rebuilt EduPilot platform with
the four strict modifications:

1. **Super Admin exclusive authorization** — no demos, no sample credentials,
   no pre-filled login cards. Only the Super Admin can provision users.
2. **Hybrid architecture** — first launch requires internet to authenticate
   against the central server; afterwards the app runs offline from a
   machine-bound encrypted cache. Central revocation is enforced on the
   next online connection.
3. **Centralized sync on Hostinger** — bidirectional sync between every
   desktop on every network and a single MySQL backend on Hostinger.
4. **Standalone `.exe`** — one double-clickable file launches the local
   server and opens the browser. No installers, no batch scripts, no
   multi-part archives.

---

## 1. Architecture at a glance

```
┌─────────────────────────────────────────────────────────────────────┐
│  Hostinger (central)                                                │
│  ┌──────────────────────────────────────────────────────────────┐  │
│  │  MySQL  ←→  PHP backend  (api.your-domain.tld)               │  │
│  │    /api/entitlement/{verify,check,pubkey}                    │  │
│  │    /api/sync/{push,pull}                                     │  │
│  │    /admin/users  (Super Admin HTML console)                  │  │
│  └──────────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────┘
            ▲                                        ▲
            │ HTTPS                                  │ HTTPS
            │                                        │
   ┌────────┴─────────┐                   ┌──────────┴──────────┐
   │ EduPilot.exe     │                   │ EduPilot.exe        │
   │  (Laptop A)      │                   │  (Laptop B)         │
   │  local SQLite    │                   │  local SQLite       │
   │  encrypted       │                   │  encrypted          │
   │  entitlement cache                   │  entitlement cache  │
   └──────────────────┘                   └─────────────────────┘
```

The desktop app is the **only** surface users touch. The Hostinger backend
is the **only** place the Super Admin provisions users, revokes access, and
sees every device's data converge to the same state.

---

## 2. Hostinger backend setup (5 minutes)

### 2.1 Create the MySQL database

In Hostinger hPanel:

1. **Databases → MySQL Databases → Create new**
   - Database name: `u123456789_edupilot` (Hostinger convention)
   - User: `u123456789_edupilot`
   - Password: a strong one — save it

2. **Databases → phpMyAdmin** → select your database → **Import** →
   choose `hostinger-backend/schema.sql` → **Go**

   This creates every table and seeds the platform Super Admin:
   - username: `superadmin`
   - password: `EduPilot@2026` (forced first-login change)
   - email: `superadmin@edupilot.local`

### 2.2 Generate the Ed25519 signing keypair

Open Hostinger's Terminal (hPanel → Advanced → Terminal) and run:

```bash
cd ~/domains/api.your-domain.tld/public_html
php -r '
  $k = sodium_crypto_sign_keypair();
  file_put_contents("signing_private.pem", $k);
  file_put_contents("signing_public.pem", sodium_crypto_sign_publickey($k));
'
chmod 600 signing_private.pem signing_public.pem
```

The private key never leaves Hostinger. The public key is what every
desktop pins (trust-on-first-use) to verify entitlement signatures
offline.

### 2.3 Generate strong tokens

```bash
php -r "echo 'sync_token:   ' . bin2hex(random_bytes(32)) . PHP_EOL;"
php -r "echo 'admin_token:  ' . bin2hex(random_bytes(32)) . PHP_EOL;"
```

Save both — they go into `config.php` and into every desktop's
`hostinger-token.txt` (one of them, the sync_token).

### 2.4 Configure and upload

1. Copy `hostinger-backend/config.example.php` → `config.php`.
2. Fill in: `db_host`, `db_name`, `db_user`, `db_pass`, `sync_token`,
   `admin_token`.
3. Upload the entire `hostinger-backend/` folder to your subdomain's
   document root (e.g. `~/domains/api.your-domain.tld/public_html/`).
4. Verify by visiting `https://api.your-domain.tld/` in a browser — you
   should see the Super Admin HTML console.

### 2.5 Provision users (Super Admin only)

In the HTML console at `https://api.your-domain.tld/`:

- **Create user** — pick username, temp password, role (admin / teacher /
  parent), full name, email, school id. The user is created with
  `status='active'` and `must_change_password=0` (you set the password;
  they can change it later from the desktop's Profile page).
- **Revoke / Suspend / Activate** — toggles the user's status. The next
  `/api/entitlement/check` call from that user's desktop returns
  `valid:false` and the desktop immediately kills the local session,
  wipes the cached entitlement, and forces them back to the login page
  with a clear "Your access has been revoked" message.

You can also drive the same operations programmatically via:

```bash
# List users
curl -H "X-Admin-Token: $ADMIN_TOKEN" https://api.your-domain.tld/admin/users

# Provision a teacher
curl -X POST -H "Content-Type: application/json" -H "X-Admin-Token: $ADMIN_TOKEN" \
  https://api.your-domain.tld/admin/users \
  -d '{"username":"james.teacher","password":"temp123","role":"teacher",
       "full_name":"James Atoyebi","email":"james@school.edu","school_id":1}'

# Revoke
curl -X POST -H "Content-Type: application/json" -H "X-Admin-Token: $ADMIN_TOKEN" \
  https://api.your-domain.tld/admin/users/james.teacher/status \
  -d '{"status":"revoked"}'
```

---

## 3. Build the standalone .exe

### 3.1 Prerequisites (build machine — your dev laptop, NOT Hostinger)

- **Node.js 22+** (download from <https://nodejs.org>)
- **npm 10+** (ships with Node)
- **Internet access** during `npm install` and during the build (the
  script downloads the matching Windows `node.exe` from nodejs.org so it
  can inject the blob into a real PE executable)

### 3.2 Build steps

```bash
cd edupilot/                    # the project root (this folder)
npm install                     # one-time; installs better-sqlite3 prebuilds
npm run build                   # produces .next/standalone (Next.js 16)

# Produce EduPilot.exe (Windows, single file) + EduPilot-linux-test (for
# verifying the pipeline on the build machine if it's Linux/macOS):
node scripts/build-exe.mjs

# Or, on a Windows build machine, skip the Linux test binary:
npm run package:win
```

After a successful build, you'll find:

```
.exe-build/
├── EduPilot.exe              ← 119 MB Windows standalone (single file)
├── EduPilot-linux-test       ← 160 MB Linux test binary (optional)
└── payload/                  ← the extracted app files (for inspection)
```

### 3.3 What the .exe does on double-click

1. Resolves `%LOCALAPPDATA%\EduPilot\` (creates it on first launch).
2. Extracts the bundled ~2 950 app files to `%LOCALAPPDATA%\EduPilot\app\`.
3. Seeds the SQLite database at `%LOCALAPPDATA%\EduPilot\data\edupilot\`
   from the bundled snapshot — already containing the renamed `superadmin`
   account.
4. Picks the first free port among 3000–3005 (or a random one).
5. Starts the Next.js standalone server in-process.
6. Opens the user's default browser at `http://127.0.0.1:<port>`.

The launcher is single-instance: a second double-click finds the running
instance via the lock file and just brings the browser to the foreground.

---

## 4. Configure the desktop to sync with Hostinger

On every desktop that should sync against your Hostinger backend, create
three text files in the data directory
(`%LOCALAPPDATA%\EduPilot\data\` on Windows):

| File                        | Content (one line, no trailing newline)        |
| --------------------------- | ---------------------------------------------- |
| `hostinger-url.txt`         | `https://api.your-domain.tld`                  |
| `hostinger-token.txt`       | the `sync_token` value from `config.php`       |
| `hostinger-school-id.txt`   | `1` (or the schoolId this desktop belongs to)  |

Alternatively, the Super Admin can configure these from inside the running
app:

```bash
# Login first to get a session cookie, then:
curl -b cookies.txt -X POST http://127.0.0.1:3000/api/sync/hostinger/configure \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://api.your-domain.tld","token":"<sync_token>","schoolId":1}'
```

Once configured, the desktop:

- **On every launch** → pings `/api/sync/hostinger/tick` (push + pull)
- **On every mutation** (attendance, payment, grade, message...) →
  queues it locally, then within ~10 seconds pushes to Hostinger
- **Every 5 minutes** → pulls remote changes from every other device
- **On regain of connectivity** → immediately push + pull
- **When the Super Admin revokes the user** → the next connectivity check
  kills the local session and forces a re-login

When Hostinger is NOT configured (the files are absent), the desktop
operates as its own backend — every existing offline workflow still
works, but data does NOT converge across devices.

---

## 5. First run on a fresh desktop (end-user view)

1. **Double-click `EduPilot.exe`** — a console window opens showing
   `[EduPilot] Starting EduPilot on http://127.0.0.1:3000 …`, then
   the default browser opens at that URL.
2. **The login page appears** — no demo cards, no sample credentials.
   The user types the username and password the Super Admin gave them.
3. **First-launch online check** — the desktop pings
   `https://api.your-domain.tld/api/entitlement/verify`. If the
   credentials match a Super-Admin-provisioned account, the backend
   issues a signed entitlement token (Ed25519) which the desktop caches
   **encrypted** with a machine-bound key (scrypt of hostname + platform
   + username + data dir). Copying the data directory to another machine
   does NOT decrypt the cache.
4. **Offline continuity** — once the entitlement is cached, the desktop
   works offline indefinitely. Every launch attempts a revocation re-check
   (`/api/entitlement/check`); if the network is down, the user keeps
   working. The moment connectivity returns, the recheck fires and a
   revoked account is killed.
5. **Forced password change** — if the Super Admin created the account
   with `must_change_password=1`, the user is sent to `/change-password`
   before they can access the portal.

---

## 6. Central revocation (kill-switch)

When the Super Admin clicks **Revoke** on a user in the Hostinger HTML
console (or calls `POST /admin/users/<username>/status` with
`{"status":"revoked"}`):

1. The user's `status` becomes `revoked` in MySQL.
2. On the user's desktop, the next launch / reconnect / 5-minute tick
   fires `POST /api/entitlement/check`.
3. The Hostinger backend responds `{valid:false, status:"revoked"}`.
4. The desktop's `applyRevocation()` runs immediately:
   - Sets the local user's `status` to `revoked`.
   - Deletes every live session for that user.
   - Deletes the cached encrypted entitlement.
5. The browser is redirected to `/login?revoked=1` showing
   *"Your access has been revoked by the administrator."*
6. The user can never log in again until the Super Admin reactivates
   them (`status:'active'`).

This is enforced server-side at every API route via `auth()`, which
refuses `revoked` / `suspended` / `inactive` accounts.

---

## 7. Sync behavior in detail

| Trigger                              | Push?  | Pull?  |
| ------------------------------------ | :----: | :----: |
| App launch                           |  yes   |  yes   |
| Regained connectivity (`online` event) | yes  |  yes   |
| User makes a mutation (outbox item)  |  yes (≤10s) |  no    |
| Background tick (every 5 min)        |  yes   |  yes   |
| Manual "Sync now" button (admin)     |  yes   |  yes   |
| Offline                              |  no (queued) |  no  |

Push is **idempotent**: every mutation carries a `clientUuid`; the
Hostinger `sync_log` table's PRIMARY KEY is `client_uuid`, so a replayed
batch can never create duplicates. Conflicts (the server row was updated
by another device in the meantime) are surfaced to the user via the
existing conflict-resolution UI.

Pull is **incremental**: the desktop sends `?since=<last cursor>` and
receives only rows whose `updated_at` is newer. The cursor is advanced
to the server's response timestamp after each successful pull.

---

## 8. Verifying everything works

After deploying, run these checks:

```bash
# 1. Hostinger is reachable
curl https://api.your-domain.tld/api/entitlement/pubkey
# → { "ok":true, "data":{"publicKeyPem":"-----BEGIN PUBLIC KEY-----\n..."} }

# 2. Demo routes are abolished (run against a running EduPilot.exe)
curl -X POST http://127.0.0.1:3000/api/setup/seed-demo
# → HTTP 410  { "ok":false, "code":"demo_abolished", ... }

curl -X POST http://127.0.0.1:3000/api/setup/reset-demo
# → HTTP 410

# 3. Super Admin login works (standalone, before Hostinger is configured)
curl -X POST http://127.0.0.1:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"superadmin","password":"EduPilot@2026","deviceId":"test"}'
# → { "ok":true, "data":{"role":"super_admin",
#                       "must_change_password":true,
#                       "redirect":"/change-password"} }

# 4. Hostinger sync status (after superadmin login)
curl -b cookies.txt http://127.0.0.1:3000/api/sync/hostinger/status
# → { "ok":true, "data":{"configured":true,
#                       "url":"https://api.your-domain.tld",
#                       "schoolId":1,
#                       "pendingPush":0,
#                       "lastPullCursor":"2026-12-11T..."} }
```

---

## 9. Troubleshooting

**The .exe doesn't open the browser.**
The launcher opens the browser via `start` (Windows) / `open` (macOS) /
`xdg-open` (Linux). If the browser doesn't appear, open
`http://127.0.0.1:3000` (or the port shown in the console window)
manually. Set `EDUPILOT_NO_BROWSER=1` to disable auto-open.

**Login says "internet_required".**
The desktop is in strict mode (Hostinger is configured) and could not
reach `/api/entitlement/verify`. Check `hostinger-url.txt` is correct
and reachable, and that the user is logging in for the first time on
this device. Once the entitlement is cached, offline login works.

**Login says "account_revoked".**
The Super Admin revoked this account on Hostinger. The desktop has
already killed the local session. The user must contact the Super
Admin to be reactivated.

**The .exe is 119 MB.**
That includes a full Node.js runtime + the Next.js standalone server +
the SQLite engine + all React/Recharts/xlsx dependencies. It's a
single self-contained file — no installer needed.

**The Hostinger push returns `school_mismatch`.**
The desktop's `hostinger-school-id.txt` says `1` but the mutation
targets a record owned by school `2`. Either fix the desktop's school
id, or have the Super Admin move the record to the correct school.

**The Hostinger pull returns HTTP 401.**
The `hostinger-token.txt` on the desktop doesn't match `sync_token`
in Hostinger's `config.php`. Re-copy the token and restart the .exe.

---

## 10. File layout of the deliverable

```
edupilot/
├── EduPilot.exe                      ← the standalone Windows executable
├── EduPilot-linux-test               ← Linux test binary (sandbox verification)
├── DEPLOYMENT.md                     ← this file
├── README.md                         ← original architecture documentation
├── ARCHITECTURE.md                   ← developer conventions
├── package.json
├── next.config.ts
├── tsconfig.json
│
├── src/                              ← the Next.js 16 application source
│   ├── app/                          ← App Router pages + API routes
│   │   ├── login/                    ← no demo cards (Super Admin only)
│   │   ├── setup/                    ← first-run wizard (creates school admin)
│   │   ├── admin/  teacher/  parent/ ← role-scoped portals
│   │   ├── owner/                    ← Super Admin console
│   │   └── api/
│   │       ├── auth/                 ← login/logout/me/activate
│   │       ├── entitlement/          ← verify / check / pubkey / recheck
│   │       ├── setup/                ← status / complete / seed-demo (410) / reset-demo (410)
│   │       ├── sync/
│   │       │   ├── push/  pull/      ← outbox replay + incremental pull
│   │       │   └── hostinger/        ← tick / status / configure  (NEW)
│   │       └── [students|teachers|parents|classes|...]
│   ├── lib/
│   │   ├── auth.ts                   ← session, bcrypt, rate-limit
│   │   ├── entitlement.ts            ← online-first auth + offline cache + kill-switch
│   │   ├── hostinger-sync.ts         ← bi-directional MySQL sync engine  (NEW)
│   │   ├── offline.ts                ← client outbox + apiFetch
│   │   └── [db|settings|permissions|...]
│   ├── db/migrations/
│   │   ├── 0001_init.sql
│   │   ├── 0002_upgrade.sql
│   │   ├── 0003_licenses.sql
│   │   ├── 0004_multitenant.sql
│   │   ├── 0005_superadmin.sql
│   │   ├── 0006_entitlements.sql
│   │   ├── 0007_rebrand_superadmin.sql  (NEW — renames super admin, abolishes demo)
│   │   └── 0008_hostinger_sync.sql      (NEW — hostinger_push_log table)
│   └── components/  i18n/  ...
│
├── hostinger-backend/                ← PHP + MySQL backend (deploy to Hostinger)
│   ├── .htaccess                     ← pretty URL routing + key protection
│   ├── config.example.php            ← copy to config.php, fill in
│   ├── lib.php                       ← PDO + JSON + signing helpers
│   ├── schema.sql                    ← run once in phpMyAdmin
│   ├── api/
│   │   ├── sync/
│   │   │   ├── push.php              ← desktop → MySQL (idempotent upserts)
│   │   │   └── pull.php              ← MySQL → desktop (incremental)
│   │   └── entitlement/
│   │       ├── verify.php            ← first-login online verification
│   │       ├── check.php             ← revocation probe
│   │       └── pubkey.php            ← trust-on-first-use key delivery
│   ├── admin/
│   │   ├── index.php                 ← HTML Super Admin console
│   │   └── users.php                 ← provision / revoke API
│   └── README.md                     ← Hostinger-specific setup guide
│
├── scripts/
│   ├── build-exe.mjs                 ← produces EduPilot.exe (single file)
│   ├── launcher.js                   ← the .exe's main script (Node SEA)
│   └── remote-auth-server.mjs        ← reference Node.js auth server (optional)
│
└── data/
    └── edupilot.db                   ← the seed SQLite (shipped inside the .exe)
                                       contains the renamed `superadmin` account
```

---

## 11. Quick start (TL;DR)

```bash
# On Hostinger (one-time)
1. Create MySQL DB → import hostinger-backend/schema.sql
2. Generate Ed25519 keypair (see §2.2)
3. Generate sync_token + admin_token (see §2.3)
4. Copy hostinger-backend/config.example.php → config.php, fill in
5. Upload hostinger-backend/ to your subdomain

# On your dev machine (one-time)
cd edupilot/
npm install
npm run build
node scripts/build-exe.mjs          # → .exe-build/EduPilot.exe (119 MB)

# Distribute EduPilot.exe to every desktop
# On each desktop, create:
#   %LOCALAPPDATA%\EduPilot\data\hostinger-url.txt     ← https://api.your-domain.tld
#   %LOCALAPPDATA%\EduPilot\data\hostinger-token.txt   ← sync_token
#   %LOCALAPPDATA%\EduPilot\data\hostinger-school-id.txt ← 1

# Or have the Super Admin configure via:
#   POST /api/sync/hostinger/configure { url, token, schoolId }

# End users:
1. Double-click EduPilot.exe → browser opens
2. Login with the credentials the Super Admin provisioned
3. First launch requires internet (online verification)
4. Afterwards, offline use is unlimited
5. Super Admin can revoke at any time → next online check kills the session
```
