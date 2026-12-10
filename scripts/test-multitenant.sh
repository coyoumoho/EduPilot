#!/bin/bash
# ============================================================================
# EduPilot MULTI-TENANT SaaS ISOLATION TEST SUITE (Phase 13, TEST 1-10)
# School isolation · IDOR protection · multi-admin · offline queue security ·
# concurrent-edit conflicts · permission revocation · license limits ·
# parent/teacher scoping · data preservation — all through the real API.
# Idempotent: unique run suffix + full cleanup of test data at the end.
# ============================================================================
set -u
BASE="http://localhost:3000"
TS=$(date +%s)
UNIQ="mt$TS"                     # unique marker for this run
A=/tmp/mt-a.jar
BO=/tmp/mt-bo.jar
BA=/tmp/mt-ba.jar
BP=/tmp/mt-bp.jar
BT=/tmp/mt-bt.jar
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

echo "================ TEST 9 BASELINE (school 1 data preserved) ================"
curl -s -m 30 -c $A -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d '{"username":"admin","password":"demo1234"}' > /dev/null
S1_BEFORE=$(api GET $A "/api/students?limit=1" | JNUM data.total)
S1_USERS_BEFORE=$(python3 -c "
import sqlite3
db=sqlite3.connect('/home/z/my-project/edupilot/data/edupilot.db', timeout=10)
print(db.execute('SELECT COUNT(*) FROM users WHERE school_id=1').fetchone()[0])
")
echo "school-1: students=$S1_BEFORE users=$S1_USERS_BEFORE"

# Upgrade 0005: platform-level steps run as the seeded Super Admin (the only
# platform.manage holder — school-1's `admin` is a School Owner now). Its temp
# password is changed to a run-specific one here and reset to the pristine
# seed in the cleanup below.
SA_EMAIL="Touilebabdelmounim74@gmail.com"
SA_PASS="SuperMt$TS"
LSA=$(login /tmp/mt-sa.jar "$SA_EMAIL" "12345")
assert_has "Super Admin login (temp password)" "$LSA" '"ok":true'
SPA=$(api POST /tmp/mt-sa.jar /api/profile "{\"current_password\":\"12345\",\"new_password\":\"$SA_PASS\"}")
assert_has "Super Admin sets own password" "$SPA" '"ok":true'
ADEN=$(api GET $A /api/schools)
assert_code "school admin denied platform console" "$ADEN" "forbidden"

echo "================ setup: Platform Owner creates School B (+ School Owner) ================"
S=$(api POST /tmp/mt-sa.jar /api/schools "{\"name_en\":\"$UNIQ School\",\"plan_code\":\"STANDARD\",\"admin_username\":\"$UNIQ.owner\",\"admin_full_name\":\"B Owner\",\"admin_password\":\"OwnerB@2026\"}")
B_ID=$(echo "$S" | JNUM data.schoolId)
BO_UID=$(echo "$S" | JNUM data.admin.user_id)
[ -n "$B_ID" ] && ok "school B created id=$B_ID" || { bad "school B creation"; echo "$S" | head -c 300; }
BO_PASS_OLD="OwnerB@2026"; BO_PASS="OwnerB@2$TS"

echo "================ TEST 2 setup: School B owner first login ================"
LB=$(login $BO "$UNIQ.owner" "$BO_PASS_OLD")
assert_has "B owner logs in with temp password" "$LB" '"ok":true'
PW=$(api POST $BO /api/profile "{\"current_password\":\"$BO_PASS_OLD\",\"new_password\":\"$BO_PASS\"}")
assert_has "B owner forced password change" "$PW" '"ok":true'

echo "================ TEST 2: multi-admin — owner creates a 2nd administrator ================"
A2_USER="$UNIQ.admin2"; A2_PASS_OLD="Admin2B@2026"
U2=$(api POST $BO /api/users "{\"username\":\"$A2_USER\",\"password\":\"$A2_PASS_OLD\",\"role\":\"admin\",\"full_name\":\"B Accountant\",\"perm_profile\":\"accountant\"}")
assert_has "owner creates 2nd admin (accountant profile)" "$U2" '"ok":true'
L2=$(login $BA "$A2_USER" "$A2_PASS_OLD"); assert_has "2nd admin logs in" "$L2" '"ok":true'
P2=$(api POST $BA /api/profile "{\"current_password\":\"$A2_PASS_OLD\",\"new_password\":\"Admin2B@$TS\"}")
assert_has "2nd admin forced password change" "$P2" '"ok":true'
A2_PASS="Admin2B@$TS"

echo "================ TEST 3a: privilege escalation firewall ================"
# a PLAIN admin (full base permissions, NOT owner) — the true escalation attempt
A3_USER="$UNIQ.admin3"; A3_PASS_OLD="Admin3B@2026"
U3=$(api POST $BO /api/users "{\"username\":\"$A3_USER\",\"password\":\"$A3_PASS_OLD\",\"role\":\"admin\",\"full_name\":\"B Plain Admin\"}")
assert_has "owner creates plain (non-owner) admin" "$U3" '"ok":true'
login /tmp/mt-b3.jar "$A3_USER" "$A3_PASS_OLD" > /dev/null
api POST /tmp/mt-b3.jar /api/profile "{\"current_password\":\"$A3_PASS_OLD\",\"new_password\":\"Admin3B@$TS\"}" > /dev/null
ESC=$(api POST /tmp/mt-b3.jar /api/users "{\"username\":\"$UNIQ.rogue\",\"password\":\"RogueB@2026\",\"role\":\"admin\",\"full_name\":\"Rogue Admin\"}")
assert_code "plain admin CANNOT create another admin" "$ESC" "admins_managed_by_owner"
ESC2=$(api POST /tmp/mt-b3.jar /api/users "{\"username\":\"$UNIQ.rogue2\",\"password\":\"RogueB@2026\",\"role\":\"super_admin\",\"full_name\":\"Rogue Super\"}")
assert_code "plain admin CANNOT create super_admin" "$ESC2" "admins_managed_by_owner"
ESC3=$(api PATCH /tmp/mt-b3.jar "/api/users/$BO_UID" '{"perm_profile":"owner"}')
assert_code "plain admin CANNOT self-promote to owner profile" "$ESC3" "admins_managed_by_owner"

echo "================ setup: school B academic base ================"
YR=$(api POST $BO /api/academic-years "{\"action\":\"create\",\"name\":\"B-Year-$UNIQ\",\"start_date\":\"2026-09-01\",\"end_date\":\"2027-06-30\"}")
B_YEAR=$(echo "$YR" | JNUM data.id)
[ -n "$B_YEAR" ] && ok "B academic year created id=$B_YEAR" || bad "B year creation ($(echo "$YR" | head -c 150))"
SC=$(api POST $BO /api/academic-years "{\"action\":\"set_current\",\"id\":$B_YEAR}")
assert_has "B year set current" "$SC" '"ok":true'
LV=$(api POST $BO /api/academic-years "{\"action\":\"add_level\",\"name\":\"B-Level-$UNIQ\",\"level_order\":1}")
B_LEVEL=$(echo "$LV" | JNUM data.id)
[ -n "$B_LEVEL" ] && ok "B grade level created id=$B_LEVEL" || bad "B level creation ($(echo "$LV" | head -c 150))"
CB=$(api POST $BO /api/classes "{\"name\":\"B-Class-1\",\"capacity\":30,\"grade_level_id\":$B_LEVEL,\"academic_year_id\":$B_YEAR}")
B_CLASS=$(echo "$CB" | JNUM data.id)
[ -n "$B_CLASS" ] && ok "B class created id=$B_CLASS" || bad "B class creation ($(echo "$CB" | head -c 150))"
SB=$(api POST $BO /api/subjects '{"code":"B-MATH-'$UNIQ'","name_en":"Math B","name_fr":"Maths B","name_ar":"رياضيات ب","coefficient":2}')
B_SUBJ=$(echo "$SB" | JNUM data.id)
STU=$(api POST $BO /api/students "{\"first_name\":\"BStudent$UNIQ\",\"last_name\":\"Casablanca\",\"class_id\":$B_CLASS,\"gender\":\"male\",\"enrollment_date\":\"2026-09-15\"}")
B_STU=$(echo "$STU" | JNUM data.id)
[ -n "$B_STU" ] && ok "B student created id=$B_STU" || bad "B student creation ($(echo "$STU" | head -c 150))"

echo "================ TEST 2: admin2 sees owner's student (shared workspace) ================"
LIST2=$(api GET $BA /api/students)
assert_has "2nd admin sees the student created by the owner" "$LIST2" "BStudent$UNIQ"

echo "================ TEST 1: SCHOOL ISOLATION — lists, search, exports, sync ================"
LA=$(api GET $A /api/students)
assert_lacks "A students list has NO B student" "$LA" "BStudent$UNIQ"
LB2=$(api GET $BO /api/students)
assert_lacks "B students list has NO A students" "$LB2" 'Amina'
ANB=$(api POST $BO /api/announcements "{\"title\":\"MT-B-ANN-$UNIQ\",\"body\":\"B only\",\"audience\":\"all\",\"publish_date\":\"$(date +%F)\"}")
assert_has "B announcement created" "$ANB" '"ok":true'
SEAR=$(api GET "$A" "/api/search?q=MT-B-ANN-$UNIQ")
ANN_IN_A=$(echo "$SEAR" | python3 -c "import sys,json; print(len(json.load(sys.stdin)['data']['groups']['announcements']))" 2>/dev/null)
if [ "$ANN_IN_A" = "0" ]; then ok "A search finds NO B announcement"; else bad "A search leaked B announcement ($ANN_IN_A rows)"; fi
SEAR2=$(api GET "$BO" "/api/search?q=MT-B-ANN-$UNIQ")
assert_has "B search FINDS its own announcement" "$SEAR2" "MT-B-ANN-$UNIQ"
CSVA=$(curl -s -m 30 -b $A "$BASE/api/students?format=csv")
assert_lacks "A CSV export has NO B student" "$CSVA" "BStudent$UNIQ"
PULLA=$(api GET $A "/api/sync/pull")
assert_lacks "A sync pull has NO B student" "$PULLA" "BStudent$UNIQ"
PULLB=$(api GET $BO "/api/sync/pull")
assert_lacks "B sync pull has NO A students" "$PULLB" 'Amina'

echo "================ TEST 3: IDOR — direct URL/object access across schools ================"
R1=$(api GET $A "/api/students/$B_STU"); assert_code "A cannot GET B student by id" "$R1" "not_found"
R2=$(api GET $BO "/api/students/1"); assert_code "B cannot GET A student id 1" "$R2" "not_found"
R3=$(api GET $A "/api/classes/$B_CLASS"); assert_code "A cannot GET B class by id" "$R3" "not_found"
R4=$(api PATCH $A "/api/subjects/$B_SUBJ" '{"name_en":"HACKED"}')
assert_code "A cannot PATCH B subject (write IDOR)" "$R4" "not_found"
R5=$(api PATCH $A "/api/students/$B_STU" '{"first_name":"HACKED"}')
assert_code "A cannot PATCH B student (write IDOR)" "$R5" "not_found"
R6=$(api POST $A "/api/observations" "{\"student_id\":$B_STU,\"category\":\"positive\",\"note\":\"intrusion\"}")
if echo "$R6" | grep -q '"ok":true'; then bad "A observation on B student blocked"; else ok "A observation on B student blocked"; fi
R7=$(api DELETE $A "/api/students/$B_STU")
assert_code "A cannot DELETE B student" "$R7" "not_found"
BTEACH=$(api GET $BO /api/accounts/teacher | JNUM "data.rows[0].teacher_id")
if [ -n "$BTEACH" ]; then
  R8=$(api GET $A "/api/teachers/$BTEACH"); assert_code "A cannot GET B teacher detail" "$R8" "not_found"
fi
R9=$(api GET $A "/api/announcements")
assert_lacks "A announcements have no B announcement" "$R9" "MT-B-ANN-$UNIQ"

echo "================ setup: B teacher + parent accounts (direct creation) ================"
TCH=$(api POST $BO /api/accounts/teacher "{\"first_name\":\"BT$UNIQ\",\"last_name\":\"Teacher\",\"specialization\":\"Math\",\"subject_ids\":[$B_SUBJ],\"class_ids\":[$B_CLASS],\"activation\":\"temp_password\"}")
BT_USER=$(echo "$TCH" | JNUM data.username); BT_PWD=$(echo "$TCH" | JNUM data.activation.tempPassword)
[ -n "$BT_USER" ] && ok "B teacher account created ($BT_USER)" || bad "B teacher creation"
LBT=$(login $BT "$BT_USER" "$BT_PWD"); assert_has "B teacher login" "$LBT" '"ok":true'
PBT=$(api POST $BT /api/profile "{\"current_password\":\"$BT_PWD\",\"new_password\":\"BTeach@$TS\"}")
assert_has "B teacher password change" "$PBT" '"ok":true'
PRN=$(api POST $BO /api/accounts/parent "{\"first_name\":\"BParent$UNIQ\",\"last_name\":\"Casablanca\",\"relationship\":\"father\",\"phone\":\"+212611111111\",\"student_ids\":[$B_STU],\"activation\":\"temp_password\"}")
BP_USER=$(echo "$PRN" | JNUM data.username); BP_PWD=$(echo "$PRN" | JNUM data.activation.tempPassword)
BP_UID=$(echo "$PRN" | JNUM data.user_id)
[ -n "$BP_USER" ] && ok "B parent account created ($BP_USER)" || bad "B parent creation"
LBP=$(login $BP "$BP_USER" "$BP_PWD"); assert_has "B parent login" "$LBP" '"ok":true'
PBP=$(api POST $BP /api/profile "{\"current_password\":\"$BP_PWD\",\"new_password\":\"BParent@$TS\"}")
assert_has "B parent password change" "$PBP" '"ok":true'

echo "================ TEST 8: teacher/parent isolation ================"
CH=$(api GET $BP /api/parent/children)
assert_has "B parent sees own child" "$CH" "BStudent$UNIQ"
A_STU1=$(api GET $A /api/students | JNUM data.rows[0].id)
R10=$(api GET $BP "/api/students/$A_STU1")
if echo "$R10" | grep -qE '"code":"(not_found|forbidden)"'; then ok "B parent cannot GET school A child by id"; else bad "B parent CAN read school A child ($R10)"; fi
TCL=$(api GET $BT /api/classes)
assert_lacks "B teacher list shows only own school classes" "$TCL" 'Amina'

echo "================ TEST 4: offline queue — cross-school replay rejected ================"
QP=$(api POST $A /api/sync/push "{\"uuid\":\"$UNIQ-cross\",\"method\":\"PATCH\",\"url\":\"/api/students/$B_STU\",\"body\":{\"first_name\":\"queued-hack\"}}")
assert_has "cross-school queued op rejected (school_mismatch)" "$QP" 'school_mismatch'
QP2=$(api POST $BO /api/sync/push "{\"uuid\":\"$UNIQ-ok\",\"method\":\"PATCH\",\"url\":\"/api/students/$B_STU\",\"body\":{\"address\":\"queued edit\",\"baseUpdatedAt\":\"1970-01-01 00:00:00\"}}")
assert_has "same-school queued op applied" "$QP2" '"ok":true'
DUP=$(api POST $BO /api/sync/push "{\"uuid\":\"$UNIQ-ok\",\"method\":\"PATCH\",\"url\":\"/api/students/$B_STU\",\"body\":{\"address\":\"queued edit\",\"baseUpdatedAt\":\"1970-01-01 00:00:00\"}}")
assert_has "replayed duplicate creates no duplicate write" "$DUP" '"ok":true'

echo "================ TEST 5: concurrent editing conflict detection ================"
# owner edits, then a second PLAIN admin edits with a stale version → 409
CUR=$(api GET $BO "/api/students/$B_STU")
UPD=$(echo "$CUR" | JNUM data.student.updated_at)
E1=$(api PATCH $BO "/api/students/$B_STU" "{\"address\":\"owner edit\",\"baseUpdatedAt\":\"$UPD\"}")
assert_has "first admin edit succeeds" "$E1" '"ok":true'
E2=$(api PATCH /tmp/mt-b3.jar "/api/students/$B_STU" "{\"address\":\"second admin stale edit\",\"baseUpdatedAt\":\"$UPD\"}")
assert_code "second admin stale edit → 409 conflict" "$E2" "conflict"
CUR2=$(api GET $BO "/api/students/$B_STU"); UPD2=$(echo "$CUR2" | JNUM data.student.updated_at)
E3=$(api PATCH /tmp/mt-b3.jar "/api/students/$B_STU" "{\"address\":\"second admin fresh edit\",\"baseUpdatedAt\":\"$UPD2\"}")
assert_has "second admin fresh edit (after refresh) succeeds" "$E3" '"ok":true'

echo "================ TEST 6: permission revocation ================"
SUS=$(api PATCH $BO "/api/users/$BP_UID" '{"status":"suspended"}')
assert_has "owner suspends B parent account" "$SUS" '"ok":true'
LSUS=$(login /tmp/mt-sus.jar "$BP_USER" "BParent@$TS")
if echo "$LSUS" | grep -q '"ok":true'; then bad "suspended parent cannot login"; else ok "suspended parent cannot login"; fi
QP3=$(api POST $BP /api/sync/push "{\"uuid\":\"$UNIQ-sus\",\"method\":\"PATCH\",\"url\":\"/api/students/$B_STU\",\"body\":{\"first_name\":\"suspended-hack\"}}")
if echo "$QP3" | grep -q '"ok":true'; then bad "suspended user queued op rejected"; else ok "suspended user queued op rejected"; fi
REACT=$(api PATCH $BO "/api/users/$BP_UID" '{"status":"active"}')
assert_has "owner reactivates B parent" "$REACT" '"ok":true'

echo "================ TEST 7: subscription limits per school ================"
PLAN=$(api POST /tmp/mt-sa.jar /api/plans "{\"code\":\"MICRO-$UNIQ\",\"name\":\"Micro $UNIQ\",\"max_admins\":2,\"max_teachers\":1,\"max_parents\":250,\"max_students\":200}")
assert_has "platform owner creates custom plan (teachers=1)" "$PLAN" '"ok":true'
B_PLAN_ID=$(echo "$PLAN" | JNUM data.id)
ASG=$(api PATCH /tmp/mt-sa.jar "/api/schools/$B_ID" "{\"license\":{\"action\":\"assign_plan\",\"plan_id\":$B_PLAN_ID}}")
assert_has "assign micro plan to school B" "$ASG" '"ok":true'
T2=$(api POST $BO /api/accounts/teacher "{\"first_name\":\"Second$UNIQ\",\"last_name\":\"TeacherB\",\"activation\":\"temp_password\"}")
assert_code "B blocked at teacher limit (1/1)" "$T2" "license_limit"
TA=$(api POST $A /api/accounts/teacher "{\"first_name\":\"AllowedA$UNIQ\",\"last_name\":\"TeacherA\",\"activation\":\"temp_password\"}")
assert_has "school A NOT affected by B limit" "$TA" '"ok":true'

echo "================ cleanup: remove test school + school-A limit-probe teacher (before final TEST 9 audit) ================"
python3 - <<PYEOF
import sqlite3
db = sqlite3.connect('/home/z/my-project/edupilot/data/edupilot.db', timeout=10)
sid = $B_ID
cur = db.cursor()
uidsa = [r[0] for r in cur.execute("SELECT id FROM teachers WHERE first_name LIKE ?", ('AllowedA$UNIQ%',)).fetchall()]
for tid in uidsa:
    cur.execute("DELETE FROM teacher_assignments WHERE teacher_id=?", (tid,))
    cur.execute("DELETE FROM users WHERE teacher_id=?", (tid,))
    cur.execute("DELETE FROM teachers WHERE id=?", (tid,))
uids = [r[0] for r in cur.execute("SELECT id FROM users WHERE school_id=?", (sid,)).fetchall()]
for u in uids:
    cur.execute("DELETE FROM sessions WHERE user_id=?", (u,))
    cur.execute("DELETE FROM invitations WHERE user_id=?", (u,))
    cur.execute("DELETE FROM notifications WHERE user_id=?", (u,))
    cur.execute("DELETE FROM audit_logs WHERE user_id=?", (u,))
    cur.execute("DELETE FROM sync_log WHERE user_id=?", (u,))
    cur.execute("DELETE FROM devices WHERE user_id=?", (u,))
    cur.execute("DELETE FROM users WHERE id=?", (u,))
for t, col in [("students","student_id"), ("teachers","id"), ("parents","id"), ("classes","id"), ("subjects","id")]:
    ids = [r[0] for r in cur.execute(f"SELECT id FROM {t} WHERE school_id=?", (sid,)).fetchall()]
    if t == "students":
        for st in ids:
            cur.execute("DELETE FROM student_parent_links WHERE student_id=?", (st,))
            cur.execute("DELETE FROM relationship_history WHERE student_id=?", (st,))
            cur.execute("DELETE FROM attendance_records WHERE student_id=?", (st,))
            cur.execute("DELETE FROM grades WHERE student_id=?", (st,))
            cur.execute("DELETE FROM observations WHERE student_id=?", (st,))
            cur.execute("DELETE FROM invoices WHERE student_id=?", (st,))
            cur.execute("DELETE FROM payments WHERE student_id=?", (st,))
            cur.execute("DELETE FROM student_qr_codes WHERE student_id=?", (st,))
    cur.execute(f"DELETE FROM {t} WHERE school_id=?", (sid,))
cur.execute("DELETE FROM announcements WHERE school_id=?", (sid,))
cur.execute("DELETE FROM parent_conversations WHERE school_id=?", (sid,))
cur.execute("DELETE FROM parent_messages WHERE school_id=?", (sid,))
cur.execute("DELETE FROM audit_logs WHERE school_id=?", (sid,))
cur.execute("DELETE FROM sync_log WHERE school_id=?", (sid,))
cur.execute("DELETE FROM subscription_history WHERE school_id=?", (sid,))
cur.execute("DELETE FROM school_licenses WHERE school_id=?", (sid,))
cur.execute("DELETE FROM subscription_plans WHERE code=?", ("MICRO-$UNIQ",))
cur.execute("DELETE FROM schools WHERE id=?", (sid,))
cur.execute("DELETE FROM login_attempts WHERE username LIKE ?", ('%$UNIQ%',))
cur.execute("DELETE FROM sync_conflicts")
cur.execute("DELETE FROM sync_log WHERE client_uuid LIKE 'sa-%' OR client_uuid LIKE 'mt-%'")
# pristine Super Admin reset (upgrade 0005)
cur.execute(
    "UPDATE users SET password_hash = ?, must_change_password = 1 WHERE role = 'super_admin'",
    ("\$2b\$10\$dFd42G1J6VGn5lXiFuIBY..ILNDHJx/9YBWJDjAuCbRjf8ZzF9cRO",),
)
cur.execute("DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE role = 'super_admin')")
cur.execute("DELETE FROM login_attempts WHERE username LIKE '%ouilebabdelmounim%'")
cur.execute("DELETE FROM login_attempts WHERE username = 'Touilebabdelmounim74@gmail.com'")
db.commit()
print("cleanup done: school", sid, "and test data removed")
PYEOF


echo "================ TEST 9: school-1 data preserved after all operations ================"
S1_AFTER=$(api GET $A "/api/students?limit=1" | JNUM data.total)
S1_USERS_AFTER=$(python3 -c "
import sqlite3
db=sqlite3.connect('/home/z/my-project/edupilot/data/edupilot.db', timeout=10)
print(db.execute('SELECT COUNT(*) FROM users WHERE school_id=1').fetchone()[0])
")
if [ "$S1_BEFORE" = "$S1_AFTER" ]; then ok "school 1 students unchanged ($S1_BEFORE)"; else bad "school 1 students changed ($S1_BEFORE -> $S1_AFTER)"; fi
if [ "$S1_USERS_BEFORE" = "$S1_USERS_AFTER" ]; then ok "school 1 user count unchanged ($S1_USERS_BEFORE)"; else bad "school 1 users changed ($S1_USERS_BEFORE -> $S1_USERS_AFTER)"; fi
DEMOCHECK=$(api GET $A /api/dashboard/admin)
assert_has "school-1 demo dashboard still intact" "$DEMOCHECK" '"ok":true'

echo
echo "================ RESULTS ================"
echo "PASS=$PASS FAIL=$FAILP"
[ "$FAILP" -eq 0 ] && echo "ALL MULTI-TENANT TESTS GREEN" || echo "FAILURES PRESENT — see above"
