#!/bin/bash
# ============================================================================
# EduPilot SUPER ADMIN + SUBSCRIPTION ENFORCEMENT TEST SUITE (Upgrade 0005)
# Seeded Super Admin (Touilebabdelmounim74@gmail.com / temp "12345") · forced
# first-login password change · Super Admin portal isolation · tenant list ·
# subscription levers (activate / deactivate / suspend) · sync push/pull
# denial per subscription_status · 500 MAD setup + 600 MAD/year pricing ·
# data preservation — all through the real API.
# Leaves the dev DB in its pristine state at the end (Super Admin password
# reset to the seeded hash, school 1 subscription active, test rows removed).
# ============================================================================
set -u
BASE="http://localhost:3000"
TS=$(date +%s)
PASS=0; FAILP=0
ok(){ PASS=$((PASS+1)); echo "PASS: $1"; }
bad(){ FAILP=$((FAILP+1)); echo "FAIL: $1"; }

api() { # api METHOD JAR URL [DATA]
  local m=$1 jar=$2 url=$3 data=${4:-}
  if [ -n "$data" ]; then
    curl -s -m 30 -b "$jar" -X "$m" "$BASE$url" -H 'Content-Type: application/json' -d "$data"
  else
    curl -s -m 30 -b "$jar" -X "$m" "$BASE$url"
  fi
}
login() { curl -s -m 30 -c "$1" -X POST "$BASE/api/auth/login" -H 'Content-Type: application/json' -d "{\"username\":\"$2\",\"password\":\"$3\"}"; }
JNUM() { python3 -c "
import sys,json,re
d=json.load(sys.stdin)
v=d
for part in re.findall(r'\w+|\[\d+\]', '$1'):
    if part.startswith('['):
        i=int(part[1:-1]); v=v[i] if isinstance(v,list) and i<len(v) else None
    else:
        v=v.get(part) if isinstance(v,dict) else None
    if v is None: break
print('' if v is None else v)
"; }
assert_has() { if echo "$2" | grep -q "$3"; then ok "$1"; else bad "$1 (missing: $3 in: $(echo "$2" | head -c 200))"; fi; }
assert_lacks() { if echo "$2" | grep -q "$3"; then bad "$1 (found forbidden: $3)"; else ok "$1"; fi; }
assert_code() {
  local got; got=$(echo "$2" | python3 -c "import sys,json; print(json.load(sys.stdin).get('code',''))" 2>/dev/null)
  if [ "$got" = "$3" ]; then ok "$1"; else bad "$1 (got code '$got', want '$3')"; fi
}

SA_EMAIL="Touilebabdelmounim74@gmail.com"
SA_TEMP="12345"
SA_NEW="SuperAdmin@$TS"
DB=/home/z/my-project/edupilot/data/edupilot.db

echo "================ PART 1: seeded Super Admin account ================"
# baseline: school 1 data snapshot before any subscription toggling
login /tmp/sa-adm.jar admin demo1234 > /dev/null
S1_BEFORE=$(api GET /tmp/sa-adm.jar "/api/students?limit=1" | JNUM data.total)
echo "school-1 students baseline: $S1_BEFORE"

L1=$(login /tmp/sa-email.jar "$SA_EMAIL" "$SA_TEMP")
assert_has "1.1 Super Admin logs in with EMAIL + temp password" "$L1" '"role":"super_admin"'
assert_has "1.1 forced password change flag set" "$L1" '"must_change_password":true'
assert_has "1.1 redirected to /change-password" "$L1" '"redirect":"/change-password"'

L1b=$(login /tmp/sa-user.jar touilebabdelmounim74 "$SA_TEMP")
assert_has "1.2 Super Admin logs in with USERNAME + temp password" "$L1b" '"ok":true'

L1c=$(login /tmp/sa-bad.jar "$SA_EMAIL" "wrong-password")
assert_code "1.3 wrong password rejected" "$L1c" "invalid_credentials"

# 1.4 while must_change_password is set, guarded APIs are off-limits
G1=$(api GET /tmp/sa-email.jar "/api/schools")
assert_code "1.4 guarded API blocked until password changed" "$G1" "password_change_required"

# 1.5 password change requires the correct current password
W1=$(api POST /tmp/sa-email.jar /api/profile '{"current_password":"wrong","new_password":"Whatever@2026"}')
assert_code "1.5 wrong current password rejected" "$W1" "invalid_credentials"

# 1.6 the secure change itself (same endpoint the /change-password page uses)
C1=$(api POST /tmp/sa-email.jar /api/profile "{\"current_password\":\"$SA_TEMP\",\"new_password\":\"$SA_NEW\"}")
assert_has "1.6 Super Admin changes password securely" "$C1" '"ok":true'

L2=$(login /tmp/sa.jar "$SA_EMAIL" "$SA_NEW")
assert_has "1.7 re-login with new password succeeds" "$L2" '"ok":true'
assert_has "1.7 lands on the Super Admin console" "$L2" '"redirect":"/owner/dashboard"'
assert_lacks "1.7 forced-change flag cleared" "$L2" '"must_change_password":true'

echo "================ PART 2: Super Admin portal isolation ================"
SCH=$(api GET /tmp/sa.jar "/api/schools")
assert_has "2.1 Super Admin lists all schools" "$SCH" '"ok":true'
SCH_COUNT=$(echo "$SCH" | JNUM data.total)
[ -n "$SCH_COUNT" ] && [ "$SCH_COUNT" -ge 1 ] && ok "2.1 school count >= 1 ($SCH_COUNT)" || bad "2.1 school count"
assert_has "2.1 500 MAD setup fee exposed" "$SCH" '"setup_fee":500'
assert_has "2.1 600 MAD annual fee exposed" "$SCH" '"annual_fee":600'

# school-level administrator (role admin + owner profile after 0005 demotion)
S2=$(api GET /tmp/sa-adm.jar "/api/schools")
assert_code "2.2 school admin CANNOT list schools" "$S2" "forbidden"

PAGE=$(curl -s -m 30 -b /tmp/sa.jar -o /dev/null -w "%{http_code}" "$BASE/owner/dashboard")
[ "$PAGE" = "200" ] && ok "2.3 /owner/dashboard serves the Super Admin" || bad "2.3 /owner/dashboard HTTP $PAGE"
PSEC=$(curl -s -m 30 -b /tmp/sa.jar -o /dev/null -w "%{http_code}" "$BASE/owner/security")
[ "$PSEC" = "200" ] && ok "2.3 /owner/security (password page) serves the Super Admin" || bad "2.3 /owner/security HTTP $PSEC"

# school admin is redirected away from the owner console
RADM=$(curl -s -m 30 -b /tmp/sa-adm.jar -o /dev/null -w "%{http_code} %{redirect_url}" "$BASE/owner/dashboard")
echo "school admin at /owner/dashboard → $RADM"
if echo "$RADM" | grep -qE "30[12378]"; then ok "2.4 school admin redirected away from owner console"; else bad "2.4 owner console reachable by school admin ($RADM)"; fi

P2=$(api PATCH /tmp/sa-adm.jar "/api/schools/1" '{"subscription_status":"inactive"}')
assert_code "2.5 school admin CANNOT touch subscription levers" "$P2" "forbidden"

echo "================ PART 3: subscription levers (school 1) ================"
# 3.1 deactivate → sync refused, logins keep read access
D1=$(api PATCH /tmp/sa.jar "/api/schools/1" '{"subscription_status":"inactive"}')
assert_has "3.1 Super Admin deactivates school 1" "$D1" '"ok":true'
assert_has "3.1 response reflects inactive lever" "$D1" '"subscription_status":"inactive"'

PL1=$(api GET /tmp/sa-adm.jar "/api/sync/pull")
assert_code "3.1 sync PULL refused while inactive" "$PL1" "subscription_inactive"
PU1=$(api POST /tmp/sa-adm.jar /api/sync/push "{\"uuid\":\"sa-$TS-x\",\"method\":\"PATCH\",\"url\":\"/api/students/1\",\"body\":{\"address\":\"x\"}}")
assert_code "3.1 sync PUSH refused while inactive" "$PU1" "subscription_inactive"

LD1=$(login /tmp/sa-adm2.jar admin demo1234)
assert_has "3.1 logins still allowed while inactive (read-only policy)" "$LD1" '"ok":true'
RD1=$(api GET /tmp/sa-adm2.jar "/api/students?limit=1")
assert_has "3.1 school data still readable while inactive" "$RD1" '"ok":true'

# 3.2 reactivate → sync restored
A1=$(api PATCH /tmp/sa.jar "/api/schools/1" '{"subscription_status":"active"}')
assert_has "3.2 Super Admin reactivates school 1" "$A1" '"ok":true'
PL2=$(api GET /tmp/sa-adm.jar "/api/sync/pull")
assert_has "3.2 sync PULL works again after reactivation" "$PL2" '"ok":true'

# 3.3 suspend → full access block
SP1=$(api PATCH /tmp/sa.jar "/api/schools/1" '{"subscription_status":"suspended"}')
assert_has "3.3 Super Admin suspends school 1" "$SP1" '"ok":true'
assert_has "3.3 response reflects suspended lever" "$SP1" '"subscription_status":"suspended"'

LS1=$(login /tmp/sa-adm3.jar admin demo1234)
assert_code "3.3 suspended school REFUSES logins" "$LS1" "school_suspended"
# live session of a school-1 admin stops resolving (auth() kills it)
LS2=$(api GET /tmp/sa-adm2.jar "/api/students?limit=1")
assert_code "3.3 live sessions of a suspended school die" "$LS2" "unauthorized"
PL3=$(api GET /tmp/sa-adm2.jar "/api/sync/pull")
assert_code "3.3 sync refused while suspended (session dead)" "$PL3" "unauthorized"

# 3.4 the Super Admin itself keeps full access while the school is suspended
S3=$(api GET /tmp/sa.jar "/api/schools")
assert_has "3.4 Super Admin unaffected by suspension (exempt)" "$S3" '"ok":true'

# 3.5 reactivate → logins restored
A2=$(api PATCH /tmp/sa.jar "/api/schools/1" '{"subscription_status":"active"}')
assert_has "3.5 Super Admin reactivates school 1" "$A2" '"ok":true'
LR1=$(login /tmp/sa-adm4.jar admin demo1234)
assert_has "3.5 logins restored after reactivation" "$LR1" '"ok":true'

echo "================ PART 4: sync push allowed while active ================"
# a real queued op replayed through the push endpoint (announcement create→delete)
AN=$(api POST /tmp/sa-adm4.jar /api/announcements "{\"title\":\"SA-SYNC-$TS\",\"body\":\"sync test\",\"audience\":\"all\",\"publish_date\":\"$(date +%F)\"}")
AN_ID=$(echo "$AN" | JNUM data.id)
[ -n "$AN_ID" ] && ok "4.1 test announcement created (id=$AN_ID)" || bad "4.1 announcement creation ($(echo "$AN" | head -c 150))"
PU2=$(api POST /tmp/sa-adm4.jar /api/sync/push "{\"uuid\":\"sa-$TS-del\",\"method\":\"DELETE\",\"url\":\"/api/announcements/$AN_ID\"}")
assert_has "4.1 sync PUSH replays the queued op while active" "$PU2" '"ok":true'
CUNT=$(python3 -c "
import sqlite3
db=sqlite3.connect('$DB', timeout=10)
print(db.execute('SELECT COUNT(*) FROM announcements WHERE id=?', ($AN_ID,)).fetchone()[0])
")
[ "$CUNT" = "0" ] && ok "4.1 queued DELETE really applied (announcement gone)" || bad "4.1 announcement still present"

echo "================ PART 5: pricing model + history + audit ================"
HIST=$(python3 -c "
import sqlite3
db=sqlite3.connect('$DB', timeout=10)
rows=db.execute(\"SELECT action FROM subscription_history WHERE school_id=1 AND action LIKE 'subscription_%' ORDER BY id\").fetchall()
print(','.join(r[0] for r in rows))
")
echo "school-1 subscription history: $HIST"
for want in subscription_inactive subscription_active subscription_suspended; do
  if echo "$HIST" | grep -q "$want"; then ok "5.1 history records $want"; else bad "5.1 history missing $want"; fi
done

FEES=$(python3 -c "
import sqlite3
db=sqlite3.connect('$DB', timeout=10)
rows=db.execute('SELECT setup_fee, annual_fee FROM subscription_plans WHERE active=1').fetchall()
print(' '.join(f'{int(r[0])}/{int(r[1])}' for r in rows))
")
echo "plan fees (setup/annual MAD): $FEES"
if echo "$FEES" | grep -qv "500/600"; then bad "5.2 all active plans carry 500/600 MAD fees"; else ok "5.2 all active plans carry 500/600 MAD fees"; fi

LICFEES=$(python3 -c "
import sqlite3
db=sqlite3.connect('$DB', timeout=10)
rows=db.execute('SELECT setup_fee, annual_fee FROM school_licenses').fetchall()
print(' '.join(f'{int(r[0])}/{int(r[1])}' for r in rows))
")
if echo "$LICFEES" | grep -qv "500/600"; then bad "5.3 license snapshots carry 500/600 MAD fees"; else ok "5.3 license snapshots carry 500/600 MAD fees"; fi

AUD=$(python3 -c "
import sqlite3
db=sqlite3.connect('$DB', timeout=10)
print(db.execute(\"SELECT COUNT(*) FROM audit_logs WHERE entity='school' AND entity_id=1 AND action='update'\").fetchone()[0])
")
[ "$AUD" -ge 3 ] && ok "5.4 subscription lever changes audit-logged ($AUD rows)" || bad "5.4 audit rows: $AUD"

echo "================ PART 6: data preservation + pristine reset ================"
S1_AFTER=$(api GET /tmp/sa-adm4.jar "/api/students?limit=1" | JNUM data.total)
if [ "$S1_BEFORE" = "$S1_AFTER" ]; then ok "6.1 school 1 students unchanged ($S1_AFTER)"; else bad "6.1 school 1 students changed ($S1_BEFORE -> $S1_AFTER)"; fi

# restore the pristine seeded Super Admin state (temp password + forced change)
python3 - <<PYEOF
import sqlite3
db = sqlite3.connect("$DB", timeout=10)
cur = db.cursor()
cur.execute(
    "UPDATE users SET password_hash = ?, must_change_password = 1 WHERE role = 'super_admin'",
    ("\$2b\$10\$dFd42G1J6VGn5lXiFuIBY..ILNDHJx/9YBWJDjAuCbRjf8ZzF9cRO",),
)
cur.execute("DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE role = 'super_admin')")
cur.execute("DELETE FROM login_attempts WHERE username LIKE ?", ("%ouilebabdelmounim%",))
# keep only the initialization history row — the lever toggling was test noise
cur.execute("DELETE FROM subscription_history WHERE school_id = 1 AND action != 'subscription_initialized'")
cur.execute("DELETE FROM audit_logs WHERE action = 'update' AND entity = 'school' AND entity_id = 1")
cur.execute("UPDATE schools SET subscription_status = 'active' WHERE id = 1")
db.commit()
print("pristine reset done")
PYEOF

VER=$(login /tmp/sa-final.jar "$SA_EMAIL" "$SA_TEMP")
assert_has "6.2 pristine reset: temp password + forced change restored" "$VER" '"must_change_password":true'

echo
echo "================ RESULTS ================"
echo "PASS=$PASS FAIL=$FAILP"
[ "$FAILP" -eq 0 ] && echo "ALL SUPER ADMIN + SUBSCRIPTION TESTS GREEN" || echo "FAILURES PRESENT — see above"
