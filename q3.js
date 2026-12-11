const db = require('better-sqlite3')('/home/z/my-project/edupilot/data/edupilot/edupilot.db');
const r = db.prepare("SELECT id, school_id, status, must_change_password FROM users WHERE username='amal.admin'").get();
console.log(JSON.stringify(r));
