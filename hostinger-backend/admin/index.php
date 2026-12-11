<?php
/**
 * GET /  → minimal HTML admin console for the Super Admin.
 *
 * Lists every provisioned user, lets the Super Admin create new ones and
 * toggle their status. All actions call the /admin/users API with the
 * X-Admin-Token header (the admin_token from config.php).
 */
declare(strict_types=1);
require __DIR__ . '/lib.php';
global $CFG;
$token = $CFG['admin_token'];
?>
<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<title>EduPilot — Hostinger Super Admin Console</title>
<style>
  body{font-family:system-ui,sans-serif;background:#0b1220;color:#e2e8f0;max-width:880px;margin:40px auto;padding:0 16px}
  h1{font-size:22px}h2{font-size:16px;margin-top:32px;color:#9fb3c8}
  code{background:#0c1526;padding:2px 6px;border-radius:4px}
  input,select,button{padding:8px;margin:2px;border-radius:6px;border:1px solid #24344f;background:#111b2e;color:#e2e8f0;font-size:13px}
  button{cursor:pointer;background:#10b981;color:#04231a;font-weight:700;border-color:#0d9668}
  button.danger{background:#ef4444;color:#fff;border-color:#dc2626}
  button.warn{background:#f59e0b;color:#1f1300;border-color:#d97706}
  table{width:100%;border-collapse:collapse;margin-top:12px}
  th,td{padding:8px 12px;text-align:left;border-bottom:1px solid #1f2a44;font-size:13px}
  th{color:#9fb3c8;font-weight:600}
  .badge{display:inline-block;padding:2px 8px;border-radius:12px;font-size:11px;font-weight:600}
  .badge.active{background:#10b981;color:#04231a}.badge.revoked{background:#ef4444;color:#fff}
  .badge.suspended{background:#f59e0b;color:#1f1300}.badge.inactive{background:#6b7280;color:#fff}
  pre{background:#0c1526;padding:12px;border-radius:8px;overflow:auto}
</style></head><body>
<h1>EduPilot — Hostinger Super Admin Console</h1>
<p>Provision desktop-app users and toggle their status. The token is read from <code>config.php</code>.</p>

<h2>Provision a new user</h2>
<form id="f">
  <input id="u" placeholder="username" required>
  <input id="p" placeholder="password" required>
  <select id="r"><option value="admin">admin</option><option value="teacher">teacher</option><option value="parent">parent</option></select>
  <input id="n" placeholder="full name">
  <input id="e" placeholder="email">
  <input id="s" type="number" value="1" title="school id" style="width:60px">
  <button type="submit">Create user</button>
</form>

<h2>Provisioned users</h2>
<table id="t"><thead><tr>
  <th>ID</th><th>Username</th><th>Role</th><th>Full name</th><th>Email</th>
  <th>School</th><th>Status</th><th>Last login</th><th>Actions</th>
</tr></thead><tbody></tbody></table>

<script>
const T = <?= json_encode($token) ?>;
async function refresh() {
  const r = await fetch('/admin/users', { headers: { 'X-Admin-Token': T } });
  const j = await r.json();
  const tb = document.querySelector('#t tbody');
  tb.innerHTML = '';
  for (const u of (j.data?.users || [])) {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td>${u.id}</td><td>${u.username}</td><td>${u.role}</td>
      <td>${u.full_name || ''}</td><td>${u.email || ''}</td>
      <td>${u.school_id}</td>
      <td><span class="badge ${u.status}">${u.status}</span></td>
      <td>${u.last_login_at || '—'}</td>
      <td>
        <button class="warn" onclick="setStatus('${u.username}','suspended')">Suspend</button>
        <button class="danger" onclick="setStatus('${u.username}','revoked')">Revoke</button>
        <button onclick="setStatus('${u.username}','active')">Activate</button>
      </td>`;
    tb.appendChild(tr);
  }
}
async function setStatus(username, status) {
  if (!confirm(`${username} → ${status}?`)) return;
  await fetch(`/admin/users/${encodeURIComponent(username)}/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Token': T },
    body: JSON.stringify({ status }),
  });
  refresh();
}
document.getElementById('f').onsubmit = async (e) => {
  e.preventDefault();
  await fetch('/admin/users', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Token': T },
    body: JSON.stringify({
      username: u.value, password: p.value, role: r.value,
      full_name: n.value || u.value, email: e.value || undefined,
      school_id: Number(s.value),
    }),
  });
  u.value = p.value = n.value = e.value = '';
  refresh();
};
refresh();
setInterval(refresh, 10000);
</script>
</body></html>
