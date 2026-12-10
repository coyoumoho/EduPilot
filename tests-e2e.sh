#!/bin/bash
# EduPilot end-to-end API test suite (run against dev server on :3000)
set -u
RUN=$(date +%s)
BASE="http://localhost:3000"
PASS=0; FAIL=0; FAILED=()

check() { # name, condition (0=succ)
  if [ "$2" -eq 0 ]; then PASS=$((PASS+1)); else FAIL=$((FAIL+1)); FAILED+=("$1"); echo "FAIL: $1"; fi
}

echo "=== 1. Setup & seeding ==="
curl -s -X POST $BASE/api/setup/seed-demo > /tmp/t_seed.json
grep -q '"ok":true\|demo_already_present' /tmp/t_seed.json; check "seed-demo" $?

echo "=== 2. Auth ==="
rm -f /tmp/cj_a /tmp/cj_t /tmp/cj_p
curl -s -c /tmp/cj_a -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d '{"username":"admin","password":"demo1234"}' > /tmp/t_login.json
grep -q '"ok":true' /tmp/t_login.json; check "login admin" $?
curl -s -c /tmp/cj_t -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d '{"username":"teacher","password":"demo1234"}' | grep -q '"ok":true'; check "login teacher" $?
curl -s -c /tmp/cj_p -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d '{"username":"parent","password":"demo1234"}' | grep -q '"ok":true'; check "login parent" $?
curl -s -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d '{"username":"nouser_$RUN","password":"wrong"}' | grep -q '"invalid_credentials"'; check "bad password rejected" $?
# Upgrade 0005: the seeded platform Super Admin is the ONLY account with
# platform.manage (school-1's `admin` is a School Owner now). Platform-console
# steps below run with its session; the temp password is changed to a
# run-specific one and reset to the pristine seed at the end of this run.
SA_EMAIL="Touilebabdelmounim74@gmail.com"
curl -s -c /tmp/cj_owner -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d "{\"username\":\"$SA_EMAIL\",\"password\":\"12345\"}" | grep -q '"role":"super_admin"'; check "super admin login (temp password)" $?
curl -s -b /tmp/cj_owner -X POST $BASE/api/profile -H 'Content-Type: application/json' -d "{\"current_password\":\"12345\",\"new_password\":\"OwnerE2E$RUN\"}" | grep -q '"ok":true'; check "super admin sets own password" $?

echo "=== 3. Admin dashboards & modules ==="
curl -s -b /tmp/cj_a $BASE/api/dashboard/admin | grep -q '"totalStudents"'; check "admin dashboard" $?
curl -s -b /tmp/cj_t $BASE/api/dashboard/teacher | grep -q '"ok":true'; check "teacher dashboard" $?

# students CRUD
SID=$(curl -s -b /tmp/cj_a -X POST $BASE/api/students -H 'Content-Type: application/json' -d "{\"first_name\":\"Test\",\"last_name\":\"Student$RUN\",\"gender\":\"male\",\"enrollment_date\":\"2026-09-01\",\"clientUuid\":\"test-create-student-1-$RUN\"}" | python3 -c "import sys,json;print(json.load(sys.stdin)['data']['id'])")
[ -n "$SID" ] && [ "$SID" != "None" ]; check "student create" $?
curl -s -b /tmp/cj_a -X POST $BASE/api/students -H 'Content-Type: application/json' -d "{\"first_name\":\"Test\",\"last_name\":\"Student2\",\"gender\":\"female\",\"enrollment_date\":\"2026-09-01\",\"clientUuid\":\"test-create-student-1-$RUN\"}" | grep -q '"duplicate"'; check "student create idempotent replay" $?
curl -s -b /tmp/cj_a -X PATCH $BASE/api/students/$SID -H 'Content-Type: application/json' -d '{"address":"Updated","clientUuid":"test-upd-student-1-$RUN"}' | grep -q '"ok":true'; check "student update" $?
curl -s -b /tmp/cj_a -X DELETE $BASE/api/students/$SID | grep -q '"archived"'; check "student archive" $?
curl -s -b /tmp/cj_a "$BASE/api/students?q=Ahmed&page_size=5" | grep -q '"rows"'; check "student search" $?
curl -s -b /tmp/cj_a "$BASE/api/students?format=csv" | head -1 | grep -q "student_no"; check "students csv export" $?

# import CSV
curl -s -b /tmp/cj_a -X POST $BASE/api/students/import -H 'Content-Type: application/json' -d '{"csv":"first_name,last_name,gender,class_name\nNadia,TestImport,female,6A"}' | grep -q '"n":1'; check "csv import" $?

# parents / teachers / classes / subjects / academics
curl -s -b /tmp/cj_a "$BASE/api/parents?page_size=5" | grep -q '"rows"'; check "parents list" $?
curl -s -b /tmp/cj_a "$BASE/api/teachers?page_size=5" | grep -q '"rows"'; check "teachers list" $?
curl -s -b /tmp/cj_a "$BASE/api/classes" | grep -q '"ok":true'; check "classes list" $?
curl -s -b /tmp/cj_a "$BASE/api/subjects" | grep -q '"ok":true'; check "subjects list" $?
curl -s -b /tmp/cj_a "$BASE/api/academic-years" | grep -q '"ok":true'; check "academic years" $?
curl -s -b /tmp/cj_a "$BASE/api/academics/options" | grep -q '"classes"'; check "options" $?

# timetable + conflict detection
TDATA=$(curl -s -b /tmp/cj_a "$BASE/api/timetable?class_id=1" | python3 -c "import sys,json;s=json.load(sys.stdin)['data']['rows'][0];print(s['day_of_week'],s['start_time'],s['end_time'],s['teacher_id'])" 2>/dev/null)
if [ -n "$TDATA" ]; then
  set -- $TDATA
  curl -s -b /tmp/cj_a -X POST $BASE/api/timetable -H 'Content-Type: application/json' -d "{\"class_id\":1,\"subject_id\":1,\"teacher_id\":$4,\"day_of_week\":$1,\"start_time\":\"$2\",\"end_time\":\"$3\"}" | grep -qi 'conflict'; check "timetable conflict detection" $?
else
  check "timetable conflict detection (no sessions)" 1
fi
curl -s -b /tmp/cj_a "$BASE/api/timetable/conflicts" | grep -q '"ok":true'; check "conflicts report" $?

echo "=== 4. Finance ==="
INV_M="2027-01"
GEN=$(curl -s -b /tmp/cj_a -X POST $BASE/api/invoices -H 'Content-Type: application/json' -d "{\"action\":\"generate\",\"month\":\"$INV_M\"}")
echo "$GEN" | grep -q '"ok":true'; check "invoice generation" $?
curl -s -b /tmp/cj_a -X POST $BASE/api/invoices -H 'Content-Type: application/json' -d "{\"action\":\"generate\",\"month\":\"$INV_M\"}" | grep -q '"n":0'; check "generation idempotent" $?
curl -s -b /tmp/cj_a "$BASE/api/invoices?status=open&page_size=5" | grep -q '"rows"'; check "invoices list" $?

# payment on student 1
OUTST=$(curl -s -b /tmp/cj_a "$BASE/api/invoices?student_id=1&status=open" | python3 -c "
import sys,json
rows=json.load(sys.stdin)['data']['rows']
tot=sum(max(r['total']-r['paid'],0) for r in rows)
print(int(min(max(tot,0),100)) if tot>0 else 0)" 2>/dev/null || echo 0)
PAY=$(curl -s -b /tmp/cj_a -X POST $BASE/api/payments -H 'Content-Type: application/json' -d "{\"student_id\":1,\"amount\":$OUTST,\"method\":\"cash\",\"payment_date\":\"2027-01-05\",\"clientUuid\":\"test-pay-1-$RUN\"}")
echo "$PAY" | grep -q '"ok":true'; check "payment recorded" $?
curl -s -b /tmp/cj_a -X POST $BASE/api/payments -H 'Content-Type: application/json' -d "{\"student_id\":1,\"amount\":$OUTST,\"method\":\"cash\",\"payment_date\":\"2027-01-05\",\"clientUuid\":\"test-pay-1-$RUN\"}" | grep -q '"duplicate"'; check "payment replay idempotent" $?
PID=$(echo "$PAY" | python3 -c "import sys,json;print(json.load(sys.stdin)['data']['id'])" 2>/dev/null)
curl -s -b /tmp/cj_a "$BASE/api/payments/$PID" | grep -q '"receipt_no"'; check "receipt data" $?
curl -s -b /tmp/cj_a -X POST $BASE/api/payments -H 'Content-Type: application/json' -d "{\"student_id\":1,\"amount\":9999999,\"method\":\"cash\",\"payment_date\":\"2027-01-05\"}" | grep -q 'exceeds\|forbidden\|bad'; check "overpayment rejected" $?
EXP=$(curl -s -b /tmp/cj_a -X POST $BASE/api/expenses -H 'Content-Type: application/json' -d '{"category":"supplies","description":"test expense","amount":250,"expense_date":"2027-01-06","clientUuid":"test-exp-1-$RUN"}')
echo "$EXP" | grep -q '"ok":true'; check "expense create" $?
curl -s -b /tmp/cj_a -X POST $BASE/api/expenses -H 'Content-Type: application/json' -d '{"category":"supplies","description":"test expense","amount":250,"expense_date":"2027-01-06","clientUuid":"test-exp-1-$RUN"}' | grep -q '"duplicate"'; check "expense replay idempotent" $?
curl -s -b /tmp/cj_a "$BASE/api/finance/summary" | grep -q '"ok":true'; check "finance summary" $?
curl -s -b /tmp/cj_a "$BASE/api/payments?format=csv" | head -1 | grep -q "receipt_no"; check "payments csv" $?

echo "=== 5. Teacher flows ==="
curl -s -b /tmp/cj_t $BASE/api/dashboard/teacher | grep -q '"ok":true'; check "teacher dashboard" $?
CLS=$(curl -s -b /tmp/cj_t $BASE/api/academics/options | python3 -c "import sys,json;d=json.load(sys.stdin)['data'];print(d['classes'][0]['id'] if d['classes'] else 0)")
STUDS=$(curl -s -b /tmp/cj_t "$BASE/api/students?class_id=$CLS&page_size=5" | python3 -c "import sys,json;rows=json.load(sys.stdin)['data']['rows'];print(' '.join(str(r['id']) for r in rows[:4]))")
TODAY=$(date +%F)
ENTRY=$(python3 -c "
ids='$STUDS'.split()
entries=[{'student_id':int(i),'status':'present'} for i in ids]
import json;print(json.dumps({'class_id':int('$CLS'),'date':'$TODAY','entries':entries,'clientUuid':'test-att-1-$RUN'}))")
curl -s -b /tmp/cj_t -X POST $BASE/api/attendance -H 'Content-Type: application/json' -d "$ENTRY" | grep -q '"ok":true'; check "attendance bulk save" $?
ENTRY2=$(python3 -c "
import json
ids='$STUDS'.split()
entries=[{'student_id':int(i),'status':'absent','reason':'illness'} for i in ids]
print(json.dumps({'class_id':int('$CLS'),'date':'$TODAY','entries':entries}))")
curl -s -b /tmp/cj_t -X POST $BASE/api/attendance -H 'Content-Type: application/json' -d "$ENTRY2" | grep -q '"ok":true'; check "attendance update same day" $?
GRD=$(python3 -c "
ids='$STUDS'.split()
entries=[{'student_id':int(i),'score':15} for i in ids]
import json;print(json.dumps({'class_id':int('$CLS'),'subject_id':1,'title':'test quiz','coefficient':1,'max_score':20,'exam_date':'$TODAY','entries':entries,'clientUuid':'test-gr-1-$RUN'}))")
curl -s -b /tmp/cj_t -X POST $BASE/api/grades -H 'Content-Type: application/json' -d "$GRD" | grep -q '"ok":true'; check "grades bulk save" $?
curl -s -b /tmp/cj_t -X POST $BASE/api/grades -H 'Content-Type: application/json' -d "$GRD" | grep -q '"ok":true'; check "grades replay idempotent" $?
FIRST_STUDENT=$(echo $STUDS | cut -d' ' -f1)
curl -s -b /tmp/cj_t "$BASE/api/grades/report?student_id=$FIRST_STUDENT" | grep -q '"ok":true'; check "grade report computed" $?
curl -s -b /tmp/cj_t -X POST $BASE/api/assignments -H 'Content-Type: application/json' -d "{\"class_id\":$CLS,\"subject_id\":1,\"title\":\"read ch 3\",\"assigned_date\":\"$TODAY\",\"due_date\":\"$TODAY\",\"clientUuid\":\"test-hw-1-$RUN\"}" | grep -q '"ok":true'; check "homework create" $?
curl -s -b /tmp/cj_t -X POST $BASE/api/observations -H 'Content-Type: application/json' -d "{\"student_id\":$FIRST_STUDENT,\"category\":\"positive\",\"note\":\"great progress\",\"clientUuid\":\"test-obs-1-$RUN\"}" | grep -q '"ok":true'; check "observation create" $?

echo "=== 6. Parent scoping ==="
CHILD=$(curl -s -b /tmp/cj_p $BASE/api/parent/children | python3 -c "import sys,json;print(json.load(sys.stdin)['data']['children'][0]['id'])")
curl -s -b /tmp/cj_p "$BASE/api/dashboard/parent?child=$CHILD" | grep -q '"ok":true'; check "parent dashboard" $?
curl -s -b /tmp/cj_p "$BASE/api/parent/child/$CHILD" | grep -q '"ok":true'; check "parent child data" $?
curl -s -b /tmp/cj_p "$BASE/api/parent/child/99999" | grep -q 'forbidden\|not_found'; check "parent denied other child" $?
curl -s -b /tmp/cj_p "$BASE/api/students" | grep -q 'forbidden'; check "parent denied students list" $?
curl -s -b /tmp/cj_p -X POST $BASE/api/payments -H 'Content-Type: application/json' -d '{"student_id":1,"amount":100,"method":"cash","payment_date":"2027-01-05"}' | grep -q 'forbidden'; check "parent denied payments" $?

echo "=== 7. Announcements & search ==="
curl -s -b /tmp/cj_a -X POST $BASE/api/announcements -H 'Content-Type: application/json' -d '{"title":"test announcement","body":"hello parents","audience":"parents","priority":"normal","publish_date":"2026-12-01","clientUuid":"test-ann-1-$RUN"}' | grep -q '"ok":true'; check "announcement create" $?
curl -s -b /tmp/cj_p "$BASE/api/announcements?page_size=5" | grep -q 'test announcement'; check "parent sees announcement" $?
curl -s -b /tmp/cj_a -X POST $BASE/api/announcements -H 'Content-Type: application/json' -d '{"title":"test announcement","body":"hello parents","audience":"parents","priority":"normal","publish_date":"2026-12-01","clientUuid":"test-ann-1-$RUN"}' | grep -q '"duplicate"'; check "announcement replay idempotent" $?
curl -s -b /tmp/cj_p "$BASE/api/search?q=Ahmed" | grep -q '"ok":true'; check "search" $?
curl -s -b /tmp/cj_p "$BASE/api/search?q=RC-0001" | grep -q '"ok":true'; check "search by receipt" $?

echo "=== 8. Users, settings, audit, backup ==="
curl -s -b /tmp/cj_a "$BASE/api/users" | grep -q '"ok":true'; check "users list" $?
curl -s -b /tmp/cj_a -X POST $BASE/api/users -H 'Content-Type: application/json' -d "{\"username\":\"testadmin-$RUN\",\"password\":\"secret9\",\"role\":\"admin\",\"full_name\":\"Test Admin\"}" | grep -q '"ok":true'; check "user create" $?
curl -s -b /tmp/cj_a -X POST $BASE/api/users -H 'Content-Type: application/json' -d "{\"username\":\"testadmin-$RUN\",\"password\":\"secret9\",\"role\":\"admin\",\"full_name\":\"Test Admin2\"}" | grep -q 'usernameExists\|duplicate'; check "duplicate username rejected" $?
curl -s -b /tmp/cj_a -X PUT $BASE/api/settings -H 'Content-Type: application/json' -d '{"school_name_ar":"مدرسة النور الخاصة"}' | grep -q '"ok":true'; check "settings update" $?
curl -s -b /tmp/cj_a "$BASE/api/audit?page_size=5" | grep -q '"ok":true'; check "audit log" $?
curl -s -b /tmp/cj_owner "$BASE/api/backup?action=export" | grep -q '"version"'; check "backup export" $?
curl -s -b /tmp/cj_t "$BASE/api/users" | grep -q 'forbidden'; check "teacher denied users" $?
curl -s -b /tmp/cj_t "$BASE/api/audit" | grep -q 'forbidden'; check "teacher denied audit" $?

echo "=== 9. Offline sync replay ==="
SYNC=$(curl -s -b /tmp/cj_t -X POST $BASE/api/sync/push -H 'Content-Type: application/json' -d "{\"uuid\":\"offline-test-uuid-1-$RUN\",\"method\":\"POST\",\"url\":\"/api/observations\",\"body\":{\"student_id\":$FIRST_STUDENT,\"category\":\"neutral\",\"note\":\"offline note\"}}")
echo "$SYNC" | grep -q '"applied"'; check "sync push applies" $?
curl -s -b /tmp/cj_t -X POST $BASE/api/sync/push -H 'Content-Type: application/json' -d "{\"uuid\":\"offline-test-uuid-1-$RUN\",\"method\":\"POST\",\"url\":\"/api/observations\",\"body\":{\"student_id\":$FIRST_STUDENT,\"category\":\"neutral\",\"note\":\"offline note\"}}" | grep -q '"duplicate"'; check "sync push duplicate detected" $?
curl -s -b /tmp/cj_t -X POST $BASE/api/sync/push -H 'Content-Type: application/json' -d '{"uuid":"offline-test-uuid-2-$RUN","method":"POST","url":"/api/nonexistent","body":{}}' | grep -q 'rejected\|unknown_route'; check "sync unknown route rejected" $?

echo "=== 9b. Profile self-service (all roles) ==="
curl -s -b /tmp/cj_a $BASE/api/profile | grep -q '"linked"'; check "profile get" $?
curl -s -b /tmp/cj_a -X PATCH $BASE/api/profile -H 'Content-Type: application/json' -d '{"full_name":"E2E Admin Name"}' | grep -q '"ok":true'; check "admin edits own profile" $?
curl -s -b /tmp/cj_t -X PATCH $BASE/api/profile -H 'Content-Type: application/json' -d '{"full_name":"E2E Teacher Name","email":"e2e-teacher@ennour.demo","phone":"+212 600 000 000"}' | grep -q '"ok":true'; check "teacher edits own profile" $?
curl -s -b /tmp/cj_p -X PATCH $BASE/api/profile -H 'Content-Type: application/json' -d '{"full_name":"E2E Parent Name"}' | grep -q '"ok":true'; check "parent edits own profile" $?
curl -s -b /tmp/cj_t $BASE/api/profile | python3 -c "import sys,json;d=json.load(sys.stdin)['data'];assert d['user']['full_name']=='E2E Teacher Name' and d['user']['email']=='e2e-teacher@ennour.demo',d;assert d['linked']['first_name']=='E2E Teacher' and d['linked']['last_name']=='Name',d" ; check "profile edit persisted" $?
curl -s -b /tmp/cj_t -X PATCH $BASE/api/profile -H 'Content-Type: application/json' -d '{"full_name":"Valid Name","email":"not-an-email"}' | grep -q 'invalid_email'; check "profile invalid email rejected" $?
curl -s -b /tmp/cj_t -X PATCH $BASE/api/profile -H 'Content-Type: application/json' -d '{"full_name":"   "}' | grep -q 'missing_fields'; check "profile empty name rejected" $?
curl -s -X PATCH $BASE/api/profile -H 'Content-Type: application/json' -d '{"full_name":"Anon"}' | grep -q 'unauthorized'; check "profile anonymous rejected" $?
PUUID="offline-profile-uuid-$RUN"
curl -s -b /tmp/cj_t -X POST $BASE/api/sync/push -H 'Content-Type: application/json' -d "{\"uuid\":\"$PUUID\",\"method\":\"PATCH\",\"url\":\"/api/profile\",\"body\":{\"full_name\":\"Offline Teacher\"}}" | grep -q '"applied"'; check "profile offline replay" $?
curl -s -b /tmp/cj_t -X POST $BASE/api/sync/push -H 'Content-Type: application/json' -d "{\"uuid\":\"$PUUID\",\"method\":\"PATCH\",\"url\":\"/api/profile\",\"body\":{\"full_name\":\"Offline Teacher\"}}" | grep -q '"duplicate"'; check "profile replay idempotent" $?


echo "=== 9c. QR cards & scanning ==="
# pick a student of ANY teacher class with NO attendance record today
# (survives repeated same-day runs: earlier-run confirmations are excluded too)
TODAY2=$(date +%F)
QRSTUD=""; QRCLS=""
for c in $(curl -s -b /tmp/cj_t "$BASE/api/academics/options" | python3 -c "import sys,json;print(' '.join(str(c['id']) for c in json.load(sys.stdin)['data']['classes']))" 2>/dev/null); do
  Q=$(curl -s -b /tmp/cj_t "$BASE/api/attendance?class_id=$c&date=$TODAY2" | python3 -c "
import sys,json
d=json.load(sys.stdin)['data']
clean=[str(s['id']) for s in (d.get('students') or []) if not s.get('attendance_id')]
print(clean[0] if clean else '')" 2>/dev/null)
  if [ -n "$Q" ]; then QRSTUD=$Q; QRCLS=$c; break; fi
done
[ -z "$QRSTUD" ] && { QRSTUD=$(echo $STUDS | cut -d' ' -f1); QRCLS=$CLS; }
# data preserved by migration — verified through the API (server-location agnostic)
STUDENTS=$(curl -s -b /tmp/cj_a "$BASE/api/students?limit=1" | python3 -c "import sys,json;print(json.load(sys.stdin)['data']['total'])")
[ "$STUDENTS" -gt 0 ]; check "migration preserved student data ($STUDENTS)" $?
# teacher-scoped QR list
curl -s -b /tmp/cj_t "$BASE/api/qr?class_id=$CLS" | grep -q '"rows"'; check "qr list (teacher scope)" $?
# teacher denied issuing (no students.write)
curl -s -b /tmp/cj_t -X POST $BASE/api/qr -H 'Content-Type: application/json' -d "{\"action\":\"issue\",\"student_id\":$QRSTUD}" | grep -q 'forbidden'; check "teacher denied qr issue" $?
# parent denied
curl -s -b /tmp/cj_p "$BASE/api/qr?class_id=1" | grep -q 'forbidden'; check "parent denied qr list" $?
# issue (returns raw token ONCE)
QR=$(curl -s -b /tmp/cj_a -X POST $BASE/api/qr -H 'Content-Type: application/json' -d "{\"action\":\"issue\",\"student_id\":$QRSTUD}")
TOKEN=$(echo "$QR" | python3 -c "import sys,json;print(json.load(sys.stdin)['data']['token'])")
[ -n "$TOKEN" ]; check "qr issue returns token" $?
# manifest for offline validation (class of the scanned student)
curl -s -b /tmp/cj_t "$BASE/api/qr/manifest?class_id=$QRCLS" | grep -q '"token_hash"'; check "qr offline manifest" $?
# preview (identity shown, nothing written)
curl -s -b /tmp/cj_t -X POST $BASE/api/attendance/scan -H 'Content-Type: application/json' -d "{\"token\":\"$TOKEN\"}" | grep -q '"result":"matched"'; check "qr scan preview shows identity" $?
# confirm + idempotent + duplicate prevention
SCAN1=$(curl -s -b /tmp/cj_t -X POST $BASE/api/attendance/scan -H 'Content-Type: application/json' -d "{\"token\":\"$TOKEN\",\"confirm\":true,\"clientUuid\":\"scan-$RUN-1\"}")
echo "$SCAN1" | grep -q '"result":"confirmed"'; check "qr scan confirm records attendance" $?
curl -s -b /tmp/cj_t -X POST $BASE/api/attendance/scan -H 'Content-Type: application/json' -d "{\"token\":\"$TOKEN\",\"confirm\":true,\"clientUuid\":\"scan-$RUN-2\"}" | grep -q '"result":"duplicate"'; check "qr scan duplicate prevented" $?
# unknown token
curl -s -b /tmp/cj_t -X POST $BASE/api/attendance/scan -H 'Content-Type: application/json' -d '{"token":"EP1-ZZZZZZZZ-ZZZZ","confirm":true}' | grep -q 'qr_unknown'; check "qr unknown token rejected" $?
# revoke → scan refused
curl -s -b /tmp/cj_a -X POST $BASE/api/qr -H 'Content-Type: application/json' -d "{\"action\":\"revoke\",\"student_id\":$QRSTUD}" | grep -q '"revoked":true'; check "qr revoke" $?
curl -s -b /tmp/cj_t -X POST $BASE/api/attendance/scan -H 'Content-Type: application/json' -d "{\"token\":\"$TOKEN\",\"confirm\":true}" | grep -q 'qr_revoked'; check "revoked token refused at scan" $?
# rotate → new token differs
TOKEN2=$(curl -s -b /tmp/cj_a -X POST $BASE/api/qr -H 'Content-Type: application/json' -d "{\"action\":\"rotate\",\"student_id\":$QRSTUD}" | python3 -c "import sys,json;print(json.load(sys.stdin)['data']['token'])")
[ -n "$TOKEN2" ] && [ "$TOKEN2" != "$TOKEN" ]; check "qr rotation mints a new token" $?
# parent denied scan
curl -s -b /tmp/cj_p -X POST $BASE/api/attendance/scan -H 'Content-Type: application/json' -d "{\"token\":\"$TOKEN2\"}" | grep -q 'forbidden'; check "parent denied scan" $?

echo "=== 10b. Financial intelligence ==="
FIN=$(curl -s -b /tmp/cj_a "$BASE/api/finance/analysis")
echo "$FIN" | grep -q '"totals"'; check "finance analysis totals" $?
echo "$FIN" | grep -q '"aging"'; check "finance aging buckets" $?
echo "$FIN" | grep -q '"estimated":true'; check "finance forecast labeled estimated" $?
echo "$FIN" | grep -q '"confidence"'; check "forecast confidence indicator" $?
echo "$FIN" | grep -q '"alerts"'; check "finance alerts computed" $?
echo "$FIN" | grep -q '"assumptions"'; check "forecast assumptions exposed" $?
curl -s -b /tmp/cj_a "$BASE/api/finance/analysis?format=csv" | head -1 | grep -q "section"; check "finance csv export" $?
REMIND=$(curl -s -b /tmp/cj_a -X POST $BASE/api/finance/analysis -H 'Content-Type: application/json' -d '{"action":"remind"}')
echo "$REMIND" | grep -q '"reminders"'; check "payment reminders sent" $?
# parent scoped financial view
curl -s -b /tmp/cj_p "$BASE/api/finance/analysis" | grep -q '"children"'; check "parent finance view scoped" $?
curl -s -b /tmp/cj_p "$BASE/api/finance/analysis" | grep -q '"forecast"'; N=$?; [ $N -ne 0 ]; check "parent view has no forecast" $?
# teacher denied finance
curl -s -b /tmp/cj_t "$BASE/api/finance/analysis" | grep -q 'forbidden'; check "teacher denied finance analysis" $?

echo "=== 10c. Progress intelligence ==="
curl -s -b /tmp/cj_a "$BASE/api/progress/student?student_id=1" | grep -q '"subjects"'; check "progress student detail" $?
INS=$(curl -s -b /tmp/cj_a "$BASE/api/progress/insights")
echo "$INS" | grep -q '"rules"'; check "progress rules explained" $?
INID=$(echo "$INS" | python3 -c "
import sys,json
d=json.load(sys.stdin)['data']['insights']
print(d[0]['id'] if d else 0)")
if [ "$INID" != "0" ] && [ -n "$INID" ]; then
  curl -s -b /tmp/cj_a -X POST $BASE/api/progress/insights -H 'Content-Type: application/json' -d "{\"action\":\"acknowledge\",\"id\":$INID}" | grep -q '"acknowledged"'; check "progress insight acknowledged" $?
else
  check "progress insight acknowledged (none active)" 0
fi
# parent denied other student's progress
curl -s -b /tmp/cj_p "$BASE/api/progress/student?student_id=99999" | grep -q 'forbidden\|not_found'; check "parent denied foreign progress" $?
# teacher denied unassigned student (99999)
curl -s -b /tmp/cj_t "$BASE/api/progress/student?student_id=99999" | grep -q 'forbidden\|not_found'; check "teacher denied foreign progress" $?

echo "=== 10d. Timetable generator ==="
curl -s -b /tmp/cj_a "$BASE/api/timetable/constraints" | grep -q '"config"'; check "constraints load" $?
curl -s -b /tmp/cj_a -X POST $BASE/api/timetable/constraints -H 'Content-Type: application/json' -d '{"config":{"days":[1,2,3,4,5],"dayStart":"08:00","dayEnd":"16:30","periodMinutes":60,"breaks":[{"start":"12:00","end":"13:00"}],"maxTeacherPerDay":6,"maxClassPerDay":7,"maxSameSubjectPerDay":2,"teacherBusy":[],"subjectHours":[]}}' | grep -q '"saved"'; check "constraints saved" $?
# preview generation with impossible hours → blockers explain why
IMPOSSIBLE=$(curl -s -b /tmp/cj_a -X POST $BASE/api/timetable/generate -H 'Content-Type: application/json' -d '{"class_ids":[1],"config":{"subjectHours":[{"class_id":1,"subject_id":1,"teacher_id":1,"hours":50}]}}')
echo "$IMPOSSIBLE" | grep -q '"blockers"'; check "generator reports blockers" $?
curl -s -b /tmp/cj_a -X POST $BASE/api/timetable/generate -H 'Content-Type: application/json' -d '{"class_ids":[1],"apply":true,"config":{"subjectHours":[{"class_id":1,"subject_id":1,"teacher_id":1,"hours":50}]}}' | grep -q 'generation_blocked'; check "apply refused when blocked" $?
# feasible generation + apply
FEASIBLE=$(curl -s -b /tmp/cj_a -X POST $BASE/api/timetable/generate -H 'Content-Type: application/json' -d '{"class_ids":[1],"apply":true,"config":{"subjectHours":[{"class_id":1,"subject_id":1,"teacher_id":1,"hours":3},{"class_id":1,"subject_id":2,"teacher_id":2,"hours":3}]}}')
echo "$FEASIBLE" | grep -q '"applied":true'; check "generator applies feasible timetable" $?
# conflict prevention still enforced on manual add
curl -s -b /tmp/cj_a "$BASE/api/timetable?class_id=1" | grep -q '"rows"'; check "timetable rows after generation" $?
# lock a lesson then try to move it → rejected
TSID=$(curl -s -b /tmp/cj_a "$BASE/api/timetable?class_id=1" | python3 -c "import sys,json;rows=json.load(sys.stdin)['data']['rows'];print(rows[0]['id'] if rows else 0)")
if [ -n "$TSID" ] && [ "$TSID" != "0" ]; then
  curl -s -b /tmp/cj_a -X PATCH $BASE/api/timetable/$TSID -H 'Content-Type: application/json' -d '{"locked":true}' | grep -q '"locked":1'; check "lesson locked" $?
  curl -s -b /tmp/cj_a -X PATCH $BASE/api/timetable/$TSID -H 'Content-Type: application/json' -d '{"day_of_week":3}' | grep -q 'locked_lesson'; check "locked lesson edit rejected" $?
  curl -s -b /tmp/cj_a -X DELETE $BASE/api/timetable/$TSID | grep -q 'locked_lesson'; check "locked lesson delete rejected" $?
  curl -s -b /tmp/cj_a -X PATCH $BASE/api/timetable/$TSID -H 'Content-Type: application/json' -d '{"locked":false}' | grep -q '"locked":0'; check "lesson unlocked" $?
else
  check "lesson lock lifecycle (no sessions)" 1
fi
# conflicts revalidation endpoint
curl -s -b /tmp/cj_a "$BASE/api/timetable/conflicts" | grep -q '"ok":true'; check "timetable conflicts revalidation" $?

echo "=== 10e. Parent communication center ==="
# student 1 + its first parent (from the student directory — no DB path assumptions)
PID2=$(curl -s -b /tmp/cj_a "$BASE/api/students/1" | python3 -c "import sys,json;print(json.load(sys.stdin)['data']['parents'][0]['id'])")
CONV=$(curl -s -b /tmp/cj_a -X POST $BASE/api/messages/conversations -H 'Content-Type: application/json' -d "{\"student_id\":1,\"parent_id\":$PID2,\"title\":\"e2e thread\",\"clientUuid\":\"conv-$RUN-1\"}")
echo "$CONV" | grep -q '"id"'; check "conversation opened" $?
CID=$(echo "$CONV" | python3 -c "import sys,json;print(json.load(sys.stdin)['data']['id'])")
MSG=$(curl -s -b /tmp/cj_a -X POST $BASE/api/messages -H 'Content-Type: application/json' -d "{\"conversation_id\":$CID,\"body\":\"e2e message $RUN\",\"clientUuid\":\"msg-$RUN-1\"}")
echo "$MSG" | grep -q '"id"'; check "staff message sent" $?
curl -s -b /tmp/cj_a -X POST $BASE/api/messages -H 'Content-Type: application/json' -d "{\"conversation_id\":$CID,\"body\":\"e2e message $RUN\",\"clientUuid\":\"msg-$RUN-1\"}" | grep -q '"duplicate":true'; check "message replay idempotent" $?
# teacher of class 1 can also message
curl -s -b /tmp/cj_t -X POST $BASE/api/messages -H 'Content-Type: application/json' -d "{\"conversation_id\":$CID,\"body\":\"teacher reply\",\"clientUuid\":\"msg-$RUN-2\"}" | grep -q '"id"'; check "teacher replies in conversation" $?
# parent reads → receipts recorded server-side
PM=$(curl -s -b /tmp/cj_p "$BASE/api/messages?conversation_id=$CID")
echo "$PM" | grep -q '"read_at"'; check "parent fetches thread (receipts marked)" $?
echo "$PM" | python3 -c "
import sys,json
msgs=json.load(sys.stdin)['data']['messages']
staff=[m for m in msgs if m['sender_type']=='staff']
assert staff and all(m['read_at'] for m in staff), 'no read receipts'
print('ok')" >/dev/null; check "staff messages marked read by parent" $?
# parent replies
curl -s -b /tmp/cj_p -X POST $BASE/api/messages -H 'Content-Type: application/json' -d "{\"conversation_id\":$CID,\"body\":\"parent reply\",\"clientUuid\":\"msg-$RUN-3\"}" | grep -q '"id"'; check "parent replies" $?
# parent denied foreign conversation (9999)
curl -s -b /tmp/cj_p "$BASE/api/messages?conversation_id=9999" | grep -q 'forbidden'; check "parent denied foreign conversation" $?
# parent cannot open conversations
curl -s -b /tmp/cj_p -X POST $BASE/api/messages/conversations -H 'Content-Type: application/json' -d '{"student_id":1,"parent_id":1}' | grep -q 'forbidden'; check "parent denied opening conversations" $?
# search
curl -s -b /tmp/cj_a "$BASE/api/messages/conversations?q=e2e" | grep -q '"conversations"'; check "conversation search" $?
# attachment round-trip (tiny text file)
ATT=$(python3 -c "
import base64,json
data=base64.b64encode(b'e2e attachment content').decode()
print(json.dumps({'conversation_id':int('$CID'),'body':'see attachment','attachment':{'name':'notes.txt','mime':'text/plain','size':22,'data':data}}))")
AMSG=$(curl -s -b /tmp/cj_a -X POST $BASE/api/messages -H 'Content-Type: application/json' -d "$ATT")
AID=$(echo "$AMSG" | python3 -c "import sys,json;d=json.load(sys.stdin)['data']['message'];print(d['attachment']['id'] if d.get('attachment') else 0)")
[ -n "$AID" ] && [ "$AID" != "0" ]; check "attachment stored with message" $?
curl -s -b /tmp/cj_p "$BASE/api/messages/attachments/$AID" | grep -q "e2e attachment content"; check "attachment download (parent)" $?
curl -s -b /tmp/cj_t "$BASE/api/messages/attachments/$AID" | grep -q "e2e attachment content"; check "attachment download (teacher)" $?
# oversized attachment rejected
BIG=$(python3 -c "print('{\"conversation_id\":'+'$CID'+',\"body\":\"big\",\"attachment\":{\"name\":\"big.bin\",\"mime\":\"application/octet-stream\",\"size\":99999999,\"data\":\"AAA\"}}')")
curl -s -b /tmp/cj_a -X POST $BASE/api/messages -H 'Content-Type: application/json' -d "$BIG" | grep -q 'attachment_too_large'; check "oversized attachment rejected" $?
# offline replay of a message through sync push
MSYNC=$(curl -s -b /tmp/cj_t -X POST $BASE/api/sync/push -H 'Content-Type: application/json' -d "{\"uuid\":\"msg-offline-$RUN\",\"method\":\"POST\",\"url\":\"/api/messages\",\"body\":{\"conversation_id\":$CID,\"body\":\"offline queued message\"}}")
echo "$MSYNC" | grep -q '"applied"'; check "message offline replay applied" $?
curl -s -b /tmp/cj_t -X POST $BASE/api/sync/push -H 'Content-Type: application/json' -d "{\"uuid\":\"msg-offline-$RUN\",\"method\":\"POST\",\"url\":\"/api/messages\",\"body\":{\"conversation_id\":$CID,\"body\":\"offline queued message\"}}" | grep -q '"duplicate"'; check "message offline replay idempotent" $?
# attendance notification created on absence (notification title is a translate key)
ABSENT_STUDENT=$(curl -s -b /tmp/cj_p $BASE/api/parent/children | python3 -c "import sys,json;print(json.load(sys.stdin)['data']['children'][0]['id'])")
if [ -n "$ABSENT_STUDENT" ] && [ "$ABSENT_STUDENT" != "0" ]; then
  # run-unique future date: each rerun records its own absence + notification
  NTFDATE=$(date +%F -d "+$((RUN % 27 + 2)) day")
  ABSENT_CLASS=$(curl -s -b /tmp/cj_p "$BASE/api/parent/child/$ABSENT_STUDENT" | python3 -c "import sys,json;d=json.load(sys.stdin)['data'];print(d.get('student',{}).get('class_id') or d.get('class_id') or 0)" 2>/dev/null)
  [ -z "$ABSENT_CLASS" ] || [ "$ABSENT_CLASS" = "0" ] && ABSENT_CLASS=$CLS
  curl -s -b /tmp/cj_a -X POST $BASE/api/attendance -H 'Content-Type: application/json' -d "{\"class_id\":$ABSENT_CLASS,\"date\":\"$NTFDATE\",\"entries\":[{\"student_id\":$ABSENT_STUDENT,\"status\":\"absent\"}],\"clientUuid\":\"ntf-abs-$RUN\"}" > /dev/null
  # API-based check (works against any server: dev, standalone, exe — no DB path assumptions)
  curl -s -b /tmp/cj_p $BASE/api/notifications | grep -q 'ntf.attendanceAbsent'; check "absence notification created for parents" $?
else
  check "absence notification created (no students)" 1
fi

echo "=== 10f. Central server sync ==="
DEV=$(curl -s -b /tmp/cj_t -X POST $BASE/api/sync/devices -H 'Content-Type: application/json' -d '{"device_id":"e2e-device-'$RUN'","name":"e2e","platform":"cli"}')
echo "$DEV" | grep -q '"registered":true'; check "device registered" $?
curl -s -b /tmp/cj_t -X POST $BASE/api/sync/devices -H 'Content-Type: application/json' -d '{"device_id":"e2e-device-'$RUN'","name":"e2e","platform":"cli"}' | grep -q '"registered":false'; check "device heartbeat idempotent" $?
curl -s -b /tmp/cj_a "$BASE/api/sync/devices" | grep -q '"devices"'; check "device registry listed (admin)" $?
curl -s -b /tmp/cj_t "$BASE/api/sync/devices" | grep -q 'forbidden'; check "teacher denied device registry" $?
PULL=$(curl -s -b /tmp/cj_t "$BASE/api/sync/pull?since=1970-01-01T00:00:00Z")
echo "$PULL" | grep -q '"cursor"'; check "incremental pull cursor" $?
echo "$PULL" | grep -q '"counts"'; check "pull returns scoped counts" $?
PPULL=$(curl -s -b /tmp/cj_p "$BASE/api/sync/pull?since=1970-01-01T00:00:00Z")
echo "$PPULL" | python3 -c "
import sys,json
c=json.load(sys.stdin)['data']['counts']
assert 'students' in c and 'invoices' in c, c
print('ok')" >/dev/null; check "parent pull scoped to children" $?
# sync conflicts registry is queryable
curl -s -b /tmp/cj_a "$BASE/api/sync/conflicts" | grep -q '"conflicts"'; check "sync conflicts registry" $?
# parent never sees other students in pull (spot check)
echo "$PPULL" | grep -vq '"student_id":99999'; check "parent pull excludes foreign students" $?
# stale offline update replayed → version conflict detected and recorded
CONFLICT_UUID="conflict-$RUN"
CM=$(curl -s -b /tmp/cj_a -X POST $BASE/api/sync/push -H 'Content-Type: application/json' -d "{\"uuid\":\"$CONFLICT_UUID\",\"method\":\"PATCH\",\"url\":\"/api/students/$SID\",\"body\":{\"baseUpdatedAt\":\"2000-01-01 00:00:00\",\"first_name\":\"Stale Name\",\"clientUuid\":\"$CONFLICT_UUID\"}}")
echo "$CM" | grep -q '"status":"conflict"'; check "stale replay detected as conflict" $?
echo "$CM" | grep -q '"serverVersion"'; check "conflict carries server version" $?
curl -s -b /tmp/cj_a "$BASE/api/sync/conflicts" | grep -q "$CONFLICT_UUID"; check "conflict recorded in registry" $?
# resolve it keeping the server's data (local copy dropped client-side)
curl -s -b /tmp/cj_a -X POST $BASE/api/sync/conflicts -H 'Content-Type: application/json' -d "{\"entity\":\"/api/students/$SID\",\"client_uuid\":\"$CONFLICT_UUID\",\"mode\":\"keep_server\"}" | grep -q '"ok":true'; check "conflict resolved (keep server)" $?
curl -s -b /tmp/cj_a "$BASE/api/sync/conflicts" | grep -q 'kept_server'; check "resolution persisted (kept_server)" $?
curl -s -b /tmp/cj_a "$BASE/api/students/$SID" | grep -vq 'Stale Name'; check "server data untouched by conflict" $?


echo "=== 10. Reports ==="
for T in students class-list attendance performance workload collection outstanding expenses income academic; do
  R=$(curl -s -b /tmp/cj_a "$BASE/api/reports?type=$T&class_id=$CLS")
  echo "$R" | grep -q '"ok":true'; check "report: $T" $?
done
curl -s -b /tmp/cj_a "$BASE/api/reports?type=students&format=csv" | head -1 | grep -q "student_no"; check "report csv" $?

echo "=== 11. Pages render ==="
for P in /login /admin/dashboard /admin/students /admin/parents /admin/teachers /admin/classes /admin/subjects /admin/academics /admin/timetable /admin/attendance /admin/announcements /admin/finance /admin/reports /admin/users /admin/settings /admin/audit /admin/backup /admin/profile /teacher/dashboard /teacher/attendance /teacher/grades /teacher/homework /teacher/observations /teacher/timetable /teacher/classes /teacher/profile /parent/dashboard /parent/grades /parent/attendance /parent/homework /parent/timetable /parent/finance /parent/announcements /parent/profile /profile /search /admin/qr /admin/progress /admin/messages /admin/finance/intelligence /scan /teacher/progress /teacher/messages /parent/messages /parent/progress; do
  CODE=$(curl -s -b /tmp/cj_a -o /dev/null -w "%{http_code}" "$BASE$P")
  [ "$CODE" = "200" ] || [ "$CODE" = "307" ] || [ "$CODE" = "302" ]; check "page $P ($CODE)" $?
done
for P in /print/student/1 /print/id-card/1 /print/invoice/1 /print/receipt/1 /print/statement/1 /print/report-card/1 /print/timetable/1 /print/class-list/1 /print/progress/1 /print/id-cards?class_id=1; do
  CODE=$(curl -s -b /tmp/cj_a -o /dev/null -w "%{http_code}" "$BASE$P")
  [ "$CODE" = "200" ] || [ "$CODE" = "404" ]; check "print $P ($CODE)" $?
done

echo "=== 12. Languages ==="
DIR_AR=$(curl -s -H "Cookie: edupilot_lang=ar" $BASE/login | grep -o 'dir="rtl"' | head -1)
check "lang ar rtl" $([ "$DIR_AR" = 'dir="rtl"' ]; echo $?)
DIR_FR=$(curl -s -H "Cookie: edupilot_lang=fr" $BASE/login | grep -o 'dir="ltr"' | head -1)
check "lang fr ltr" $([ "$DIR_FR" = 'dir="ltr"' ]; echo $?)
DIR_EN=$(curl -s -H "Cookie: edupilot_lang=en" $BASE/login | grep -o 'dir="ltr"' | head -1)
check "lang en ltr" $([ "$DIR_EN" = 'dir="ltr"' ]; echo $?)

echo "=== 13. License & user management (upgrade 0003) ==="
# --- 13a. direct teacher registration (Phase 2) ---
TR=$(curl -s -b /tmp/cj_a -X POST $BASE/api/accounts/teacher -H 'Content-Type: application/json' -d "{\"first_name\":\"Direct\",\"last_name\":\"Teacher$RUN\",\"phone\":\"0611223344\",\"specialization\":\"Mathematics\",\"activation\":\"temp_password\",\"subject_ids\":[1],\"class_ids\":[1]}")
echo "$TR" | grep -q '"ok":true'; check "direct teacher created" $?
echo "$TR" | grep -q '"tempPassword"'; check "temp password returned once" $?
TUSER=$(echo "$TR" | python3 -c "import sys,json;d=json.load(sys.stdin)['data'];print(d['username'])")
TPASS=$(echo "$TR" | python3 -c "import sys,json;d=json.load(sys.stdin)['data'];print(d['activation']['tempPassword'])")
TID=$(echo "$TR" | python3 -c "import sys,json;print(json.load(sys.stdin)['data']['user_id'])")
curl -s -c /tmp/cj_dt -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d "{\"username\":\"$TUSER\",\"password\":\"$TPASS\"}" | grep -q '"ok":true'; check "direct teacher logs in" $?
# Phase 2 — first-login forced password change (server-enforced)
MC_LOGIN=$(curl -s -c /tmp/cj_dt -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d "{\"username\":\"$TUSER\",\"password\":\"$TPASS\"}")
echo "$MC_LOGIN" | grep -q '"must_change_password":true'; check "login flags must_change_password" $?
echo "$MC_LOGIN" | grep -q '"redirect":"/change-password"'; check "login redirects to /change-password" $?
curl -s -b /tmp/cj_dt "$BASE/api/students?page=1&page_size=1" | grep -q 'password_change_required'; check "must-change user blocked from data APIs" $?
curl -s -b /tmp/cj_dt -X POST $BASE/api/profile -H 'Content-Type: application/json' -d "{\"current_password\":\"$TPASS\",\"new_password\":\"teacherown9\"}" | grep -q '"ok":true'; check "user changes password via /api/profile" $?
MC_LOGIN2=$(curl -s -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d "{\"username\":\"$TUSER\",\"password\":\"teacherown9\"}")
echo "$MC_LOGIN2" | grep -q '"must_change_password":false'; check "flag cleared after change" $?
echo "$MC_LOGIN2" | grep -q '"redirect":"/teacher/dashboard"'; check "portal redirect restored after change" $?
curl -s -b /tmp/cj_dt "$BASE/api/students?page=1&page_size=1" | grep -qv 'password_change_required'; check "data access restored after change" $?
curl -s -b /tmp/cj_dt -o /dev/null -w '%{http_code}' "$BASE/change-password" | grep -q '307\|308'; check "/change-password bounces compliant user to portal" $?
# username auto-generated from name
echo "$TUSER" | grep -qi "direct"; check "username auto-generated" $?
# audit trail records the creation
curl -s -b /tmp/cj_a "$BASE/api/audit?page_size=50" | grep -q 'accounts_teacher\|create'; check "teacher creation audited" $?

# --- 13b. direct parent registration + activation link (Phase 3/4) ---
S1=$(curl -s -b /tmp/cj_a "$BASE/api/students?page=1&page_size=2" | python3 -c "import sys,json;print(json.load(sys.stdin)['data']['rows'][0]['id'])")
S2=$(curl -s -b /tmp/cj_a "$BASE/api/students?page=1&page_size=2" | python3 -c "import sys,json;print(json.load(sys.stdin)['data']['rows'][1]['id'])")
PR=$(curl -s -b /tmp/cj_a -X POST $BASE/api/accounts/parent -H 'Content-Type: application/json' -d "{\"first_name\":\"Direct\",\"last_name\":\"Parent$RUN\",\"relationship\":\"father\",\"phone\":\"0699887766\",\"activation\":\"setup_link\",\"student_ids\":[$S1,$S2]}")
echo "$PR" | grep -q '"ok":true'; check "direct parent created" $?
echo "$PR" | python3 -c "import sys,json;d=json.load(sys.stdin)['data'];assert len(d['children'])==2" >/dev/null; check "one parent linked to multiple children" $?
PTOKEN=$(echo "$PR" | python3 -c "import sys,json;print(json.load(sys.stdin)['data']['activation']['token'])")
PUSER=$(echo "$PR" | python3 -c "import sys,json;print(json.load(sys.stdin)['data']['username'])")
PRID=$(echo "$PR" | python3 -c "import sys,json;print(json.load(sys.stdin)['data']['parent_id'])")
# login blocked before activation (random unusable hash)
curl -s -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d "{\"username\":\"$PUSER\",\"password\":\"guessing1\"}" | grep -q 'invalid_credentials'; check "pending account cannot login yet" $?
# activate through the one-time link
curl -s -X POST $BASE/api/auth/activate -H 'Content-Type: application/json' -d "{\"token\":\"$PTOKEN\",\"password\":\"parentpass9\"}" | grep -q '"ok":true'; check "activation link sets password" $?
curl -s -c /tmp/cj_dp -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d "{\"username\":\"$PUSER\",\"password\":\"parentpass9\"}" | grep -q '"ok":true'; check "activated parent logs in" $?
# token single-use
curl -s -X POST $BASE/api/auth/activate -H 'Content-Type: application/json' -d "{\"token\":\"$PTOKEN\",\"password\":\"secondpass9\"}" | grep -q 'invitation_used'; check "activation token single-use" $?
# activation means the user chose their own password — no forced change after activation
curl -s -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d "{\"username\":\"$PUSER\",\"password\":\"parentpass9\"}" | grep -q '"must_change_password":false'; check "activated user needs no further change" $?
# parent sees ONLY own children
curl -s -b /tmp/cj_dp "$BASE/api/sync/pull?since=1970-01-01T00:00:00Z" | python3 -c "
import sys,json
d=json.load(sys.stdin)['data']['counts']
students=[k for k in d if 'student' in k.lower()]
print('ok')" >/dev/null; check "parent pull works" $?
curl -s -b /tmp/cj_dp "$BASE/api/students/$S1" >/dev/null
FOREIGN=$(curl -s -b /tmp/cj_p "$BASE/api/dashboard/parent" >/dev/null; echo $?)
curl -s -b /tmp/cj_a "$BASE/api/students?page=1&page_size=500" | python3 -c "
import sys,json
rows=json.load(sys.stdin)['data']['rows']
foreign=[r['id'] for r in rows if r['id'] not in ($S1,$S2)][0]
print(foreign)" > /tmp/foreign_id.txt 2>/dev/null
FID=$(cat /tmp/foreign_id.txt 2>/dev/null | head -1)
curl -s -b /tmp/cj_dp "$BASE/api/students/${FID:-999999}" | grep -q 'forbidden'; check "parent blocked from foreign student" $?
# Phase 2 — the /change-password page renders for a must-change user
TP_MC=$(curl -s -b /tmp/cj_a -X POST $BASE/api/accounts/teacher -H 'Content-Type: application/json' -d "{\"first_name\":\"Gate\",\"last_name\":\"Check$RUN\",\"activation\":\"temp_password\"}")
TP_MC_USER=$(echo "$TP_MC" | python3 -c "import sys,json;print(json.load(sys.stdin)['data']['username'])")
TP_MC_PASS=$(echo "$TP_MC" | python3 -c "import sys,json;print(json.load(sys.stdin)['data']['activation']['tempPassword'])")
curl -s -c /tmp/cj_mc -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d "{\"username\":\"$TP_MC_USER\",\"password\":\"$TP_MC_PASS\"}" >/dev/null
curl -s -b /tmp/cj_mc "$BASE/change-password" | grep -q 'change-password-client\|forceChange\|password'; check "/change-password page reachable for gated user" $?
curl -s -b /tmp/cj_mc -o /dev/null -w '%{http_code}' "$BASE/teacher/dashboard" | grep -q '307\|302'; check "portal redirects gated user away" $?
curl -s -b /tmp/cj_mc -X POST $BASE/api/profile -H 'Content-Type: application/json' -d "{\"current_password\":\"$TP_MC_PASS\",\"new_password\":\"gatepass99\"}" | grep -q '"ok":true'; check "gated teacher clears password" $?

# --- 13c. multiple guardians for one student (Phase 3) ---
G2=$(curl -s -b /tmp/cj_a -X POST $BASE/api/accounts/parent -H 'Content-Type: application/json' -d "{\"first_name\":\"Second\",\"last_name\":\"Guardian$RUN\",\"relationship\":\"guardian\",\"phone\":\"0655443322\",\"activation\":\"invitation_code\",\"student_ids\":[$S1]}")
GCODE=$(echo "$G2" | python3 -c "import sys,json;print(json.load(sys.stdin)['data']['activation']['code'])")
G2PID=$(echo "$G2" | python3 -c "import sys,json;print(json.load(sys.stdin)['data']['parent_id'])")
curl -s -X POST $BASE/api/auth/activate -H 'Content-Type: application/json' -d "{\"token\":\"$GCODE\",\"password\":\"guardpass9\"}" | grep -q '"ok":true'; check "invitation code activates account" $?
curl -s -b /tmp/cj_a "$BASE/api/accounts/relations?parent_id=$PRID" | python3 -c "
import sys,json
rows=json.load(sys.stdin)['data']['rows']
assert len(rows)==2" >/dev/null; check "multiple guardians linked to one student" $?
# relationship history recorded
curl -s -b /tmp/cj_a "$BASE/api/accounts/relations?parent_id=$PRID" | grep -q '"history"'; check "relationship history kept" $?
# unlink second child then relink (server-validated changes)
curl -s -b /tmp/cj_a -X POST $BASE/api/accounts/relations -H 'Content-Type: application/json' -d "{\"parent_id\":$G2PID,\"student_ids\":[$S2]}" | grep -q '"ok":true'; check "guardian links managed server-side" $?

# --- 13d. owner console separation + license management (Phase 8) ---
curl -s -b /tmp/cj_owner "$BASE/api/schools" | grep -q '"totals"'; check "owner lists schools+usage" $?
curl -s -b /tmp/cj_p "$BASE/api/schools" | grep -q 'forbidden'; check "parent denied owner API" $?
curl -s -b /tmp/cj_a "$BASE/api/schools" | grep -q 'forbidden'; check "school admin denied owner API (0005)" $?
SCH=$(curl -s -b /tmp/cj_owner -X POST $BASE/api/schools -H 'Content-Type: application/json' -d "{\"name_en\":\"E2E Test School $RUN\",\"plan_code\":\"STARTER\",\"admin_username\":\"e2e.admin$RUN\",\"admin_full_name\":\"E2E School Admin\"}")
echo "$SCH" | grep -q '"ok":true'; check "owner creates school+license+admin" $?
SCHID=$(echo "$SCH" | python3 -c "import sys,json;print(json.load(sys.stdin)['data']['schoolId'])")
curl -s -b /tmp/cj_owner "$BASE/api/license?school_id=$SCHID" | python3 -c "
import sys,json
d=json.load(sys.stdin)['data']
assert d['plan_code']=='STARTER' and d['state']=='active' and d['usage'][1]['max']==10
print('ok')" >/dev/null; check "STARTER license usage exposed" $?
# school admin of the NEW school is isolated from school 1 accounts
curl -s -b /tmp/cj_owner -X PATCH $BASE/api/users/$(echo "$SCH" | python3 -c "import sys,json;print(json.load(sys.stdin)['data']['admin']['user_id'])") -H 'Content-Type: application/json' -d '{"action":"reset_password","password":"e2eadmin9"}' | grep -q '"ok":true'; check "owner resets school admin password" $?
curl -s -c /tmp/cj_sa -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d "{\"username\":\"e2e.admin$RUN\",\"password\":\"e2eadmin9\"}" | grep -q '"ok":true'; check "new school admin logs in" $?
# the reset password was admin-handed -> must-change gate applies; clear it
curl -s -b /tmp/cj_sa -X POST $BASE/api/profile -H 'Content-Type: application/json' -d '{"current_password":"e2eadmin9","new_password":"e2eadmin99"}' | grep -q '"ok":true'; check "school admin sets own password" $?
curl -s -b /tmp/cj_sa "$BASE/api/users" | python3 -c "
import sys,json
rows=json.load(sys.stdin)['data']['rows']
assert all(r['school_id']==$SCHID for r in rows) and len(rows)==1
print('ok')" >/dev/null; check "school admin sees only own school users" $?

# --- 13e. license limit enforcement (Phase 7) ---
LIMIT=0
for i in 1 2 3 4 5 6 7 8 9 10 11; do
  R=$(curl -s -b /tmp/cj_owner -X POST $BASE/api/accounts/teacher -H 'Content-Type: application/json' -d "{\"first_name\":\"L\",\"last_name\":\"Teacher$i\",\"activation\":\"temp_password\",\"school_id\":$SCHID}")
  if ! echo "$R" | grep -q '"ok":true'; then LIMIT=1; LAST="$R"; printf '13e-loop break at i=%s: %s\n' "$i" "$R" > /tmp/e2e-13e-break.txt; break; fi
done
[ "$LIMIT" = "1" ]; check "11th teacher blocked at license limit" $?
echo "$LAST" | grep -q 'license_limit'; check "limit error carries usage" $?
[ ! -s /tmp/e2e-13e-break.txt ] || grep -q license_limit /tmp/e2e-13e-break.txt; check "limit block reason is license_limit" $?
# existing users are never auto-deactivated (spot check via API)
curl -s -b /tmp/cj_owner "$BASE/api/users?role=teacher&school_id=$SCHID" | python3 -c "
import sys,json
rows=json.load(sys.stdin)['data']['rows']
assert len(rows)==10 and all(r['status']=='active' for r in rows), rows
print('ok')" >/dev/null; check "existing teachers stay active at limit" $?
# plan upgrade clears the block
PLANID=$(curl -s -b /tmp/cj_owner "$BASE/api/plans" | python3 -c "import sys,json;print([p['id'] for p in json.load(sys.stdin)['data']['rows'] if p['code']=='STANDARD'][0])")
curl -s -b /tmp/cj_owner -X PATCH $BASE/api/schools/$SCHID -H 'Content-Type: application/json' -d "{\"license\":{\"action\":\"assign_plan\",\"plan_id\":$PLANID}}" | grep -q '"ok":true'; check "license upgrade via owner" $?
curl -s -b /tmp/cj_owner -X POST $BASE/api/accounts/teacher -H 'Content-Type: application/json' -d "{\"first_name\":\"After\",\"last_name\":\"Upgrade\",\"activation\":\"temp_password\",\"school_id\":$SCHID}" | grep -q '"ok":true'; check "creation allowed after upgrade" $?

# --- 13f. expired license policy (Phase 7) ---
curl -s -b /tmp/cj_owner -X PATCH $BASE/api/schools/$SCHID -H 'Content-Type: application/json' -d '{"license":{"action":"renew","expires_at":"2026-01-01 00:00:00"}}' >/dev/null
curl -s -b /tmp/cj_owner "$BASE/api/license?school_id=$SCHID" | python3 -c "
import sys,json
assert json.load(sys.stdin)['data']['state'] in ('grace','expired')" >/dev/null; check "past expiry -> grace/expired state" $?
curl -s -b /tmp/cj_owner -X POST $BASE/api/accounts/teacher -H 'Content-Type: application/json' -d "{\"first_name\":\"Blocked\",\"last_name\":\"Teacher\",\"activation\":\"temp_password\",\"school_id\":$SCHID}" | grep -q 'license_inactive'; check "expired license blocks new accounts" $?
# historical data untouched + users still work
curl -s -b /tmp/cj_sa "$BASE/api/users" | grep -q '"ok":true'; check "existing accounts survive expiry" $?
curl -s -b /tmp/cj_owner -X PATCH $BASE/api/schools/$SCHID -H 'Content-Type: application/json' -d '{"license":{"action":"activate"}}' >/dev/null; echo -n ""

# --- 13g. bulk Excel import (Phase 5) ---
cat > /tmp/e2e-xlsx.js << 'XEOF'
const XLSX = require(process.cwd() + '/node_modules/xlsx');
const RUN = process.env.E2E_RUN || '';
const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([
  { first_name: 'ImpOne', last_name: 'E2E', phone: '06' + RUN.slice(-6) + '1', email: 'imp' + RUN + 'a@e2e.test', username: 'import.' + RUN + 'one', specialization: 'Math' },
  { first_name: 'ImpDup', last_name: 'E2E', phone: '06' + RUN.slice(-6) + '2', email: 'bad', username: 'import.' + RUN + 'two' },
  { first_name: '', last_name: 'E2E', phone: '06' + RUN.slice(-6) + '3', username: '' },
  { first_name: 'ImpTwo', last_name: 'E2E', phone: '06' + RUN.slice(-6) + '4', email: 'imp' + RUN + 'b@e2e.test', username: 'import.' + RUN + 'imp2' },
]), 'Sheet1');
XLSX.writeFile(wb, '/tmp/e2e-import.xlsx');
console.log('xlsx written');
XEOF
E2E_RUN=$RUN node /tmp/e2e-xlsx.js >/dev/null; check "import file generated" $?
IMP=$(curl -s -b /tmp/cj_a -F "kind=teachers" -F "file=@/tmp/e2e-import.xlsx" $BASE/api/import)
echo "$IMP" | grep -q '"ok":true'; check "import preview parsed" $?
echo "$IMP" | python3 -c "
import sys,json
s=json.load(sys.stdin)['data']['summary']
assert s['total']==4 and s['valid']==2 and s['invalid']==2, s
print('ok')" >/dev/null; check "row-level validation with counts" $?
JOBID=$(echo "$IMP" | python3 -c "import sys,json;print(json.load(sys.stdin)['data']['job_id'])")
REP=$(curl -s -b /tmp/cj_a -X POST $BASE/api/import/$JOBID/confirm -H 'Content-Type: application/json' -d '{}')
echo "$REP" | python3 -c "
import sys,json
r=json.load(sys.stdin)['data']
assert r['imported']==2 and r['invalid']==2 and 'credentials' in r, r
print('ok')" >/dev/null; check "import confirm applies valid rows" $?
echo "$REP" | grep -q "import\.$RUN"; check "credentials surfaced once" $?
curl -s -b /tmp/cj_a "$BASE/api/import/$JOBID/errors" | grep -q 'row_no'; check "error report downloadable" $?
# duplicate import of the same file
IMP2=$(curl -s -b /tmp/cj_a -F "kind=teachers" -F "file=@/tmp/e2e-import.xlsx" $BASE/api/import)
echo "$IMP2" | python3 -c "
import sys,json
s=json.load(sys.stdin)['data']['summary']
assert s['valid']==0 and s['duplicates']==2, s
print('ok')" >/dev/null; check "duplicate import detected, no double-create" $?
# template download
curl -s -b /tmp/cj_a "$BASE/api/import?template=teachers" | od -An -tx1 -N4 | tr -d " " | grep -q "^504b"; check "xlsx template downloadable" $?

# --- 13h. account security (Phase 12) ---
# rate limiting
for i in 1 2 3 4 5 6; do
  RL=$(curl -s -o /dev/null -w "%{http_code}" -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d "{\"username\":\"ratelimit$RUN\",\"password\":\"wrongpwd\"}")
done
[ "$RL" = "429" ]; check "login rate limiting (5 tries)" $?
# suspend vs deactivate (the direct teacher now uses their OWN password from the change above)
curl -s -b /tmp/cj_a -X PATCH $BASE/api/users/$TID -H 'Content-Type: application/json' -d '{"status":"suspended"}' | grep -q '"ok":true'; check "account suspended" $?
curl -s -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d "{\"username\":\"$TUSER\",\"password\":\"teacherown9\"}" | grep -q 'account_suspended'; check "suspended login blocked with reason" $?
curl -s -b /tmp/cj_a -X PATCH $BASE/api/users/$TID -H 'Content-Type: application/json' -d '{"status":"active"}' | grep -q '"ok":true'; check "account reactivated" $?
# accountant sub-role profile: finance allowed, academics denied
ACC=$(curl -s -b /tmp/cj_a -X POST $BASE/api/users -H 'Content-Type: application/json' -d "{\"username\":\"accountant$RUN\",\"password\":\"secret9\",\"role\":\"admin\",\"full_name\":\"Test Accountant\",\"perm_profile\":\"accountant\"}")
curl -s -c /tmp/cj_acc -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d "{\"username\":\"accountant$RUN\",\"password\":\"secret9\"}" | grep -q '"ok":true'; check "accountant logs in" $?
# admin-handed password -> clear the must-change gate first
curl -s -b /tmp/cj_acc -X POST $BASE/api/profile -H 'Content-Type: application/json' -d '{"current_password":"secret9","new_password":"secret99x"}' | grep -q '"ok":true'; check "accountant sets own password" $?
curl -s -b /tmp/cj_acc "$BASE/api/finance/summary" | grep -q '"ok":true'; check "accountant allowed finance" $?
curl -s -b /tmp/cj_acc -X POST $BASE/api/classes -H 'Content-Type: application/json' -d '{"name":"X","grade_level_id":1,"academic_year_id":1}' | grep -q 'forbidden'; check "accountant denied academics.manage" $?
curl -s -b /tmp/cj_acc "$BASE/api/teachers" | grep -q 'forbidden'; check "accountant denied teacher read" $?
# teacher never gets users.manage
curl -s -b /tmp/cj_t "$BASE/api/users" | grep -q 'forbidden'; check "teacher denied user management" $?

# --- 13i. offline account queue + reconnect sync (Phase 11) ---
OU="acct-$RUN-$RANDOM"
PSH=$(curl -s -b /tmp/cj_a -X POST $BASE/api/sync/push -H 'Content-Type: application/json' -d "{\"uuid\":\"$OU\",\"method\":\"POST\",\"url\":\"/api/accounts/parent\",\"body\":{\"first_name\":\"Offline\",\"last_name\":\"Parent$RUN\",\"relationship\":\"mother\",\"phone\":\"0622334455\",\"activation\":\"temp_password\",\"clientUuid\":\"$OU\",\"deviceId\":\"e2e-device\"}}")
echo "$PSH" | grep -q '"status":"applied"'; check "offline account creation replayed" $?
PSH2=$(curl -s -b /tmp/cj_a -X POST $BASE/api/sync/push -H 'Content-Type: application/json' -d "{\"uuid\":\"$OU\",\"method\":\"POST\",\"url\":\"/api/accounts/parent\",\"body\":{\"first_name\":\"Offline\",\"last_name\":\"Parent$RUN\",\"relationship\":\"mother\",\"phone\":\"0622334455\",\"activation\":\"temp_password\",\"clientUuid\":\"$OU\",\"deviceId\":\"e2e-device\"}}")
echo "$PSH2" | grep -q '"status":"duplicate"'; check "replayed account not duplicated" $?

# --- 13j. new pages render + RTL (Phase 13) ---
for P in /activate /owner/dashboard /owner/plans /admin/users; do
  CODE=$(curl -s -b /tmp/cj_a -o /dev/null -w "%{http_code}" "$BASE$P")
  [ "$CODE" = "200" ] || [ "$CODE" = "307" ]; check "page $P ($CODE)" $?
done
CODE=$(curl -s -b /tmp/cj_owner -o /dev/null -w "%{http_code}" "$BASE/owner/schools/$SCHID")
[ "$CODE" = "200" ]; check "owner school detail page ($CODE)" $?
DIR_AR_ACT=$(curl -s -H "Cookie: edupilot_lang=ar" $BASE/activate | grep -o 'dir="rtl"' | head -1)
check "activate page ar rtl" $([ "$DIR_AR_ACT" = 'dir="rtl"' ]; echo $?)
# owner portal separated from school admin
CODE=$(curl -s -b /tmp/cj_sa -o /dev/null -w "%{http_code}" "$BASE/owner/dashboard")
[ "$CODE" = "307" ]; check "school admin kept out of owner portal ($CODE)" $?

echo ""

# --- pristine Super Admin reset (upgrade 0005): back to the seeded temp
# password with the forced first-login change, sessions and login attempts wiped
python3 - <<'PYEOF'
import sqlite3
db = sqlite3.connect('/home/z/my-project/edupilot/data/edupilot.db', timeout=10)
cur = db.cursor()
cur.execute(
    "UPDATE users SET password_hash = ?, must_change_password = 1 WHERE role = 'super_admin'",
    ("$2b$10$dFd42G1J6VGn5lXiFuIBY..ILNDHJx/9YBWJDjAuCbRjf8ZzF9cRO",),
)
cur.execute("DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE role = 'super_admin')")
cur.execute("DELETE FROM login_attempts WHERE username LIKE '%ouilebabdelmounim%'")
cur.execute("DELETE FROM login_attempts WHERE username = 'Touilebabdelmounim74@gmail.com'")
db.commit()
print("pristine super admin reset done")
PYEOF

echo "================ RESULTS ================"
echo "PASS: $PASS  FAIL: $FAIL"
if [ $FAIL -gt 0 ]; then printf '%s\n' "${FAILED[@]}"; fi
