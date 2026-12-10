#!/bin/bash
# Verify the admin "direct account creation" flow (P2/P3)
set -e
BASE="http://localhost:3000"
J=/tmp/admin-test-cookies.txt
rm -f $J
PASS=0; FAILP=0
ok(){ PASS=$((PASS+1)); echo "PASS: $1"; }
bad(){ FAILP=$((FAILP+1)); echo "FAIL: $1"; }

# 1) login as school admin
LOGIN=$(curl -s -c $J -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d '{"username":"admin","password":"demo1234"}')
echo "$LOGIN" | grep -q '"ok":true' && ok "admin login" || bad "admin login"

# 2) pick a student to link the parent to
STU=$(curl -s -b $J "$BASE/api/students?limit=1")
SID=$(echo "$STU" | python3 -c "import sys,json; d=json.load(sys.stdin); rows=(d.get('data') or {}).get('rows') or d.get('rows') or []; print(rows[0]['id'] if rows else '')" 2>/dev/null)
[ -n "$SID" ] && ok "student found id=$SID" || bad "student lookup"

# 3) create a TEACHER directly (temp password)
T=$(curl -s -b $J -X POST $BASE/api/accounts/teacher -H 'Content-Type: application/json' \
  -d "{\"first_name\":\"Test\",\"last_name\":\"Teacher\",\"specialization\":\"Mathematics\",\"phone\":\"+212600000001\",\"activation\":\"temp_password\"}")
echo "TEACHER_RESP: $(echo $T | head -c 400)"
TUSER=$(echo "$T" | python3 -c "import sys,json; print(json.load(sys.stdin)['data']['username'])" 2>/dev/null)
TPWD=$(echo "$T" | python3 -c "import sys,json; print(json.load(sys.stdin)['data']['activation']['tempPassword'])" 2>/dev/null)
[ -n "$TUSER" ] && ok "teacher account created: $TUSER" || bad "teacher creation"

# 3b) login as the new teacher, must_change_password should be flagged
TL=$(curl -s -c /tmp/t.txt -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d "{\"username\":\"$TUSER\",\"password\":\"$TPWD\"}")
echo "$TL" | grep -q '"ok":true' && ok "new teacher can login with temp password" || bad "teacher temp login"
# clear the forced first-login change (guard() blocks guarded APIs until then)
PC=$(curl -s -b /tmp/t.txt -X POST $BASE/api/profile -H 'Content-Type: application/json' -d "{\"current_password\":\"$TPWD\",\"new_password\":\"TeacherOwn9\"}")
echo "$PC" | grep -q '"ok":true' && ok "teacher sets own password" || bad "teacher password change"

# 3c) teacher cannot access users management (RBAC block)
RBAC=$(curl -s -b /tmp/t.txt -X POST $BASE/api/accounts/teacher -H 'Content-Type: application/json' -d '{"first_name":"X","last_name":"Y"}')
echo "$RBAC" | grep -q 'forbidden' && ok "RBAC: teacher cannot create accounts" || bad "RBAC teacher block"

# 4) create a PARENT directly linked to the student
P=$(curl -s -b $J -X POST $BASE/api/accounts/parent -H 'Content-Type: application/json' \
  -d "{\"first_name\":\"Test\",\"last_name\":\"Parent\",\"relationship\":\"father\",\"phone\":\"+212600000002\",\"student_ids\":[$SID],\"activation\":\"temp_password\"}")
echo "PARENT_RESP: $(echo $P | head -c 400)"
PUSER=$(echo "$P" | python3 -c "import sys,json; print(json.load(sys.stdin)['data']['username'])" 2>/dev/null)
PPWD=$(echo "$P" | python3 -c "import sys,json; print(json.load(sys.stdin)['data']['activation']['tempPassword'])" 2>/dev/null)
[ -n "$PUSER" ] && ok "parent account created: $PUSER" || bad "parent creation"

# 4b) parent login and sees the child
PL=$(curl -s -c /tmp/p.txt -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d "{\"username\":\"$PUSER\",\"password\":\"$PPWD\"}")
echo "$PL" | grep -q '"ok":true' && ok "new parent can login" || bad "parent login"
CH=$(curl -s -b /tmp/p.txt "$BASE/api/parent/children")
echo "$CH" | grep -q "\"id\":$SID" && ok "parent sees linked child" || bad "parent child link ($(echo $CH | head -c 200))"

# 5) setup_link activation method creates invitation
L=$(curl -s -b $J -X POST $BASE/api/accounts/teacher -H 'Content-Type: application/json' \
  -d '{"first_name":"Link","last_name":"Invite","activation":"setup_link"}')
LTOKEN=$(echo "$L" | python3 -c "import sys,json; print(json.load(sys.stdin)['data']['activation'].get('token',''))" 2>/dev/null)
[ -n "$LTOKEN" ] && ok "setup_link invitation token created" || bad "setup_link token"

echo "----"
echo "PASS=$PASS FAIL=$FAILP"
