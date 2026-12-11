const db = require('better-sqlite3')('/home/z/my-project/edupilot/data/edupilot/edupilot.db');
const u = db.prepare("SELECT username FROM users WHERE username='imane.bourkia'").get();
console.log(u ? u.username : 'NOT FOUND');
