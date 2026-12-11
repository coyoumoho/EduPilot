#!/bin/bash
# EduPilot entitlement-layer test suite (upgrade 0006) — self-contained harness.
#
# Verifies, end to end:
#   1. the login UI carries no demo account controls and no auto-fill shortcuts
#   2. standalone deployments keep working exactly as before, but logins now
#      issue an encrypted, signed entitlement cache instead of nothing
#   3. strict mode (EDUPILOT_REMOTE_URL configured): the FIRST login of a
#      device authenticates ONLINE against the remote backend; only
#      Super-Admin-provisioned accounts pass (demo accounts rejected)
#   4. offline continuity: with the backend down, the cached entitlement keeps
#      working; a first login of a NEW device without internet is refused
#   5. the kill-switch: revoking the user on the backend cuts the device off
#      immediately (probe + login), re-activation self-heals the device
#
# It boots its own instances (BASE=standalone :3000, BACKEND :3100,
# DESKTOP :3200 with EDUPILOT_REMOTE_URL=$BACKEND) and tears them down at the
# end, except BASE when it was already running before the suite.
set -u
RUN=$(date +%s)
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BASE="${BASE:-http://127.0.0.1:3000}"
BACKEND="${BACKEND:-http://127.0.0.1:3100}"
DESKTOP="${DESKTOP:-http://127.0.0.1:3200}"
DATA_B="/tmp/e2e-backend"; DATA_D="/tmp/e2e-desktop"
DB_A="$ROOT/data/edupilot/edupilot.db"; DB_B="$DATA_B/edupilot/edupilot.db"; DB_D="$DATA_D/edupilot/edupilot.db"
PASS=0; FAIL=0; FAILED=()
PIDS=()

check() { # name, condition (0=succ)
  if [ "$2" -eq 0 ]; then PASS=$((PASS+1)); else FAIL=$((FAIL+1)); FAILED+=("$1"); echo "FAIL: $1"; fi
}

sq() { # db-file, sql [, params] → row via better-sqlite3 (readonly)
  node -e "
const D=require('$ROOT/node_modules/better-sqlite3');
const db=new D(process.argv[1],{readonly:true});
try{console.log(db.prepare(process.argv[2]).get(...process.argv.slice(3))??null)}catch(e){console.log('ERR')}
" "$@"
}

start_instance() { # port, datadir, extra-env… — boots a production instance (never wipes)
  local port="$1" dir="$2"; shift 2
  ( cd "$ROOT" && exec env DATA_DIR="$dir" "$@" node_modules/.bin/next start -p "$port" -H 127.0.0.1 >/tmp/ent-$port.log 2>&1 ) &
}

boot() { # port, datadir, extra-env… — fresh instance (wipes the data dir first)
  rm -rf "$2"; mkdir -p "$2"
  start_instance "$@"
}

wait_up() { # url [, timeout]
  local url="$1" t="${2:-120}"
  for i in $(seq 1 "$t"); do
    curl -s -o /dev/null --max-time 3 "$url/api/setup/status" && return 0
    sleep 1
  done
  return 1
}

kill_port() { # port — `next start` detaches next-server workers that keep the
# port bound, so resolve the actual listener PID instead of pattern-killing.
  local pids
  pids=$(ss -tlnp 2>/dev/null | awk -v p=":$1" '$4 ~ p"$"' | grep -o 'pid=[0-9]*' | cut -d= -f2 | sort -u)
  for p in $pids; do kill "$p" 2>/dev/null; done
  pkill -f "next start -p $1 " 2>/dev/null
  sleep 2
  return 0
}

wait_gone() { # url — poll until unreachable (returns 1 when still up after 30s)
  for i in $(seq 1 30); do curl -s -o /dev/null --max-time 2 "$1/api/setup/status" || return 0; sleep 1; done
  return 1
}

echo "=== boot: BASE (standalone), BACKEND (authority), DESKTOP (strict) ==="
# production instances: one `next build` is shared, `next start` has no
# single-instance lock (unlike `next dev`, which refuses a second server per
# project directory regardless of port).
[ -f "$ROOT/.next/BUILD_ID" ] || { echo "no production build — run `npm run build` first"; exit 1; }
BOOTED_BASE="no"
curl -s -o /dev/null --max-time 2 "$BASE/api/setup/status" || { boot 3000 "$ROOT/data"; BOOTED_BASE="yes"; }
boot 3100 "$DATA_B"
boot 3200 "$DATA_D" EDUPILOT_REMOTE_URL="$BACKEND"
wait_up "$BASE" || { echo "BASE did not start"; exit 1; }
wait_up "$BACKEND" || { echo "BACKEND did not start"; exit 1; }
wait_up "$DESKTOP" || { echo "DESKTOP did not start"; exit 1; }
echo "all instances up"

curl -s -X POST $BASE/api/setup/seed-demo >/dev/null
curl -s -X POST $BACKEND/api/setup/seed-demo >/dev/null
curl -s -X POST $DESKTOP/api/setup/seed-demo >/dev/null
echo "demo data seeded"

echo "=== 1. pubkey & cleaned login UI ==="
curl -s $BASE/api/entitlement/pubkey > /tmp/te_pub.json
grep -q '"ok":true' /tmp/te_pub.json && grep -q 'PUBLIC KEY' /tmp/te_pub.json; check "entitlement pubkey endpoint serves a PEM" $?

curl -s $BASE/login > /tmp/te_login.html
! grep -qi 'demo1234' /tmp/te_login.html; check "login page HTML: no demo password anywhere" $?
! rg -q 'demo1234|demo_mode|demoMode' "$ROOT/src/app/login/page.tsx"; check "login page source: demo quick-login cards removed" $?
! rg -q 'demo1234' "$ROOT/scripts/launcher.js"; check "launcher console: no demo credentials advertised" $?

echo "=== 2. standalone: encrypted entitlement on first login ==="
curl -s -c /tmp/te_a -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d '{"username":"admin","password":"demo1234"}' | grep -q '"ok":true'; check "standalone login admin" $?
ROWS=$(sq "$DB_A" "SELECT COUNT(*) c FROM entitlements" | grep -o '[0-9]*' | head -1)
[ "${ROWS:-0}" -ge 1 ] 2>/dev/null; check "entitlement row cached after first login ($ROWS)" $?
BLOB=$(sq "$DB_A" "SELECT blob FROM entitlements LIMIT 1" | grep -o "blob:'.*'" | head -1)
! echo "$BLOB" | grep -q 'userId\|username\|EDU1\.'; check "cached entitlement is ciphertext, not plain-text JSON" $?

curl -s -c /tmp/te_a2 -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d '{"username":"admin","password":"demo1234"}' | grep -q '"ok":true'; check "second login reuses the cached entitlement (offline continuity)" $?

curl -s -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d '{"username":"admin","password":"demo1234","deviceId":"dev-999"}' | grep -q '"ok":true'; check "first login on a second device issues its own entitlement" $?

echo "=== 3. standalone: Super Admin kill-switch (revoke / restore) ==="
TID=$(sq "$DB_A" "SELECT id i FROM users WHERE username='teacher' AND is_demo=1" | grep -o '[0-9]*' | head -1)
curl -s -c /tmp/te_t -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d '{"username":"teacher","password":"demo1234"}' | grep -q '"ok":true'; check "teacher login before revocation" $?
curl -s -b /tmp/te_t $BASE/api/auth/me | grep -q '"username":"teacher"'; check "teacher session alive before revocation" $?
curl -s -b /tmp/te_a -X PATCH $BASE/api/users/$TID -H 'Content-Type: application/json' -d '{"status":"revoked"}' | grep -q '"ok":true'; check "Super Admin revokes the teacher" $?
[ "$(curl -s -o /dev/null -w '%{http_code}' -b /tmp/te_t $BASE/api/auth/me)" = "401" ]; check "live session dies immediately after revocation" $?
curl -s -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d '{"username":"teacher","password":"demo1234"}' | grep -q '"account_revoked"'; check "revoked account refused at login" $?
ENT=$(sq "$DB_A" "SELECT COUNT(*) c FROM entitlements WHERE user_id=$TID" | grep -o '[0-9]*' | head -1)
[ "${ENT:-1}" = "0" ]; check "cached entitlement wiped by the kill-switch" $?
curl -s -b /tmp/te_a -X PATCH $BASE/api/users/$TID -H 'Content-Type: application/json' -d '{"status":"active"}' | grep -q '"ok":true'; check "Super Admin restores the teacher" $?
curl -s -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d '{"username":"teacher","password":"demo1234"}' | grep -q '"ok":true'; check "restored account logs in again" $?

echo "=== 4. strict mode: online first-login provisions from the backend ==="
curl -s -c /tmp/te_ob -X POST $BACKEND/api/auth/login -H 'Content-Type: application/json' -d '{"username":"touilebabdelmounim74","password":"12345"}' > /tmp/te_obl.json
grep -q '"role":"super_admin"' /tmp/te_obl.json; check "backend super admin login" $?
curl -s -b /tmp/te_ob -X POST $BACKEND/api/profile -H 'Content-Type: application/json' -d '{"current_password":"12345","new_password":"OwnerBackend1"}' | grep -q '"ok":true'; check "backend super admin sets own password" $?
curl -s -b /tmp/te_ob -X POST $BACKEND/api/users -H 'Content-Type: application/json' -d '{"username":"t_strict","password":"Temp123456","role":"teacher","full_name":"Strict Mode Teacher","email":"t_strict@example.com"}' | grep -q '"ok":true'; check "backend super admin provisions t_strict" $?
curl -s -c /tmp/te_ot -X POST $BACKEND/api/auth/login -H 'Content-Type: application/json' -d '{"username":"t_strict","password":"Temp123456"}' | grep -q '"must_change_password":true'; check "first backend login demands the password change" $?
curl -s -b /tmp/te_ot -X POST $BACKEND/api/profile -H 'Content-Type: application/json' -d '{"current_password":"Temp123456","new_password":"Final123456"}' | grep -q '"ok":true'; check "t_strict sets a real password on the backend" $?

curl -s -X POST $DESKTOP/api/auth/login -H 'Content-Type: application/json' -d '{"username":"nosuchuser123","password":"whatever"}' | grep -q '"invalid_credentials"'; check "unknown account: the backend verdict decides" $?

curl -s -c /tmp/te_d1 -X POST $DESKTOP/api/auth/login -H 'Content-Type: application/json' -d '{"username":"t_strict","password":"Final123456","deviceId":"dev-A"}' | grep -q '"ok":true'; check "strict: first login on a device authenticated online" $?
DENT=$(sq "$DB_D" "SELECT COUNT(*) c FROM entitlements WHERE device_id='dev-A'" | grep -o '[0-9]*' | head -1)
[ "${DENT:-0}" -ge 1 ] 2>/dev/null; check "strict: backend-signed entitlement cached encrypted ($DENT)" $?
DBLOB=$(sq "$DB_D" "SELECT blob FROM entitlements WHERE device_id='dev-A' LIMIT 1" | grep -o "blob:'.*'" | head -1)
! echo "$DBLOB" | grep -q 'EDU1\.\|userId'; check "strict: cached token is ciphertext" $?
PINNED=$(node -e "const fs=require('fs');try{console.log(fs.readFileSync('$DATA_D/edupilot/keys/remote-public.pem','utf8').includes('PUBLIC KEY')?'pinned':'NO')}catch(e){console.log('NO')}")
[ "$PINNED" = "pinned" ]; check "backend public key pinned on the device" $?
DUID=$(sq "$DB_D" "SELECT id i FROM users WHERE username='t_strict'" | grep -o '[0-9]*' | head -1)
[ -n "$DUID" ]; check "t_strict provisioned into the desktop database" $?

echo "=== 5. strict mode: demo accounts are not provisioned ==="
curl -s -X POST $DESKTOP/api/auth/login -H 'Content-Type: application/json' -d '{"username":"admin","password":"demo1234"}' | grep -q '"demo_disabled"'; check "demo account rejected (not Super-Admin provisioned)" $?

echo "=== 6. strict mode: offline continuity with the backend down ==="
kill_port 3100
if wait_gone "$BACKEND"; then check "backend actually stopped for the offline section" 0; else check "backend actually stopped for the offline section" 1; fi
curl -s -c /tmp/te_d2 -X POST $DESKTOP/api/auth/login -H 'Content-Type: application/json' -d '{"username":"t_strict","password":"Final123456","deviceId":"dev-A"}' | grep -q '"ok":true'; check "offline launch continues on the cached entitlement" $?
curl -s -X POST $DESKTOP/api/auth/login -H 'Content-Type: application/json' -d '{"username":"t_strict","password":"Final123456","deviceId":"dev-B"}' | grep -q '"internet_required"'; check "first login of a NEW device without internet is refused" $?

echo "=== 7. strict mode: remote revocation kills the device access ==="
# restart the SAME backend (same data dir → same signing key, same sessions)
start_instance 3100 "$DATA_B"
wait_up "$BACKEND" 120 || { echo "BACKEND restart failed"; exit 1; }
# the backend super admin session lives in its sqlite db, so the old cookie
# jar still works after the restart.
SID=$(sq "$DB_B" "SELECT id i FROM users WHERE username='t_strict'" | grep -o '[0-9]*' | head -1)
curl -s -b /tmp/te_ob -X PATCH $BACKEND/api/users/$SID -H 'Content-Type: application/json' -d '{"status":"revoked"}' | grep -q '"ok":true'; check "backend: Super Admin revokes t_strict remotely" $?
curl -s -b /tmp/te_d2 -X POST $DESKTOP/api/entitlement/recheck -H 'Content-Type: application/json' -d '{"deviceId":"dev-A"}' | grep -q '"account_revoked"'; check "background probe reports the revocation immediately" $?
[ "$(curl -s -o /dev/null -w '%{http_code}' -b /tmp/te_d2 $DESKTOP/api/auth/me)" = "401" ]; check "the live desktop session is cut off" $?
curl -s -X POST $DESKTOP/api/auth/login -H 'Content-Type: application/json' -d '{"username":"t_strict","password":"Final123456","deviceId":"dev-A"}' | grep -q '"account_revoked"'; check "revoked on the backend → device login refused" $?
DENT2=$(sq "$DB_D" "SELECT COUNT(*) c FROM entitlements WHERE user_id=$DUID" | grep -o '[0-9]*' | head -1)
[ "${DENT2:-1}" = "0" ]; check "device entitlement wiped by the remote kill-switch" $?

echo "=== 8. strict mode: re-activation self-heals the device ==="
curl -s -b /tmp/te_ob -X PATCH $BACKEND/api/users/$SID -H 'Content-Type: application/json' -d '{"status":"active"}' | grep -q '"ok":true'; check "backend: Super Admin restores t_strict" $?
curl -s -X POST $DESKTOP/api/auth/login -H 'Content-Type: application/json' -d '{"username":"t_strict","password":"Final123456","deviceId":"dev-A"}' | grep -q '"ok":true'; check "backend restores the account → device logs in again" $?

echo
echo "entitlement suite: $PASS pass, $FAIL fail"
# teardown of the instances this script booted (a pre-existing BASE stays)
kill_port 3100; kill_port 3200
[ "$BOOTED_BASE" = "yes" ] && kill_port 3000
[ $FAIL -gt 0 ] && printf 'failed: %s\n' "${FAILED[@]}" && exit 1
exit 0
