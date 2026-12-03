/**
 * LOCKED IN – Google Apps Script backend (bound to the Google Sheet used as database).
 * Deploy as Web app: Execute as = Me, Who has access = Anyone. Access control is done HERE with session tokens.
 * Secrets live only in Script Properties (PEPPER is auto-generated, FCM_SERVICE_ACCOUNT is pasted by you).
 * Plain passwords are never received or stored: the browser sends a PBKDF2-derived key, we store HMAC(pepper, salt + key).
 */
const TZ = 'Asia/Bangkok';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const HEAD = {
  Users: ['userId', 'email', 'name', 'salt', 'hash', 'createdAt'],
  Sessions: ['tokenHash', 'userId', 'expiresAt'],
  Activities: ['userId', 'activityId', 'activityName', 'category', 'icon', 'createdAt', 'target', 'active', 'deleted'],
  CheckIns: ['userId', 'checkinId', 'activityId', 'checkinDate', 'checkinTime', 'completed'],
  Settings: ['userId', 'language', 'theme', 'timezone', 'username', 'startHour', 'quietOn', 'quietFrom', 'quietTo', 'updatedAt'],
  Reminders: ['reminderId', 'userId', 'activityId', 'reminderTitle', 'reminderMessage', 'reminderTime', 'repeatType', 'selectedDays', 'enabled', 'skipIfDone', 'snoozeUntil', 'lastSent', 'snoozeDone'],
  PushTokens: ['userId', 'fcmToken', 'createdAt']
};

/* ---------- one-time setup (run from the editor) ---------- */
function setup() {
  Object.keys(HEAD).forEach(db);
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'sendDueReminders').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('sendDueReminders').timeBased().everyMinutes(1).create();   // backend scheduler for closed-site push
  pepper();
}

/* ---------- sheet helpers ---------- */
function db(n) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let s = ss.getSheetByName(n);
  if (!s) {
    s = ss.insertSheet(n);
    s.getRange(1, 1, 1, HEAD[n].length).setValues([HEAD[n]]).setFontWeight('bold');
    s.getRange(1, 1, s.getMaxRows(), HEAD[n].length).setNumberFormat('@');   // text: keep dates/times as typed
    s.setFrozenRows(1);
  }
  return s;
}
function rows(n) {
  const v = db(n).getDataRange().getValues(), h = v.shift();
  return v.map(r => { const o = {}; h.forEach((k, i) => o[k] = r[i]); return o; });
}
/** Replace all rows of one user in a sheet (userId is always set by the server). */
function writeUser(n, uid, list) {
  const s = db(n), h = HEAD[n];
  const all = rows(n).filter(r => String(r.userId) !== uid).concat(list.map(o => Object.assign({}, o, { userId: uid })));
  s.clearContents();
  const need = all.length + 1;
  if (s.getMaxRows() < need) s.insertRowsAfter(s.getMaxRows(), need - s.getMaxRows());
  s.getRange(1, 1, need, h.length).setNumberFormat('@');
  s.getRange(1, 1, 1, h.length).setValues([h]);
  if (all.length) s.getRange(2, 1, all.length, h.length).setValues(all.map(o => h.map(k => o[k] == null ? '' : String(o[k]))));
}

/* ---------- crypto / session helpers ---------- */
const P = () => PropertiesService.getScriptProperties();
function pepper() { let p = P().getProperty('PEPPER'); if (!p) { p = Utilities.getUuid() + Utilities.getUuid(); P().setProperty('PEPPER', p); } return p; }
const b64 = b => Utilities.base64Encode(b);
const sha = s => b64(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s));
const hashKey = (key, salt) => b64(Utilities.computeHmacSha256Signature(salt + ':' + key, pepper()));
function newSession(uid, remember) {
  const tok = Utilities.getUuid() + Utilities.getUuid();
  db('Sessions').appendRow([sha(tok), uid, String(Date.now() + (remember ? 30 : 1) * 864e5)]);
  return tok;
}
function auth(tok) {
  if (!tok) return null;
  const h = sha(String(tok)), s = rows('Sessions').find(r => r.tokenHash === h);
  return s && +s.expiresAt > Date.now() ? String(s.userId) : null;
}
function purgeSessions() {
  const s = db('Sessions'), keep = rows('Sessions').filter(r => +r.expiresAt > Date.now());
  s.clearContents(); s.getRange(1, 1, 1, 3).setValues([HEAD.Sessions]);
  if (keep.length) s.getRange(2, 1, keep.length, 3).setValues(keep.map(r => [r.tokenHash, r.userId, String(r.expiresAt)]));
}
const norm = e => String(e || '').trim().toLowerCase();
const str = (x, n) => String(x == null ? '' : x).slice(0, n);
const uniq = (a, k) => { const seen = {}; return a.filter(o => o && !seen[o[k]] && (seen[o[k]] = 1)); };

/* ---------- HTTP entry points ---------- */
function doGet() { return ContentService.createTextOutput('LOCKED IN API OK'); }
function doPost(e) {
  let out;
  try { out = route(JSON.parse(e.postData.contents)); } catch (err) { out = { ok: false, err: 'server' }; }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function route(q) {
  const lock = LockService.getScriptLock(); lock.waitLock(25000);
  try {
    const A = q.action, cache = CacheService.getScriptCache();

    if (A === 'register') {
      const em = norm(q.email), nm = str(q.name, 60).trim();
      if (!EMAIL_RE.test(em) || !nm || !q.key) return { ok: false, err: 'bad' };
      if (rows('Users').some(u => u.email === em)) return { ok: false, err: 'dup' };
      const salt = Utilities.getUuid();
      db('Users').appendRow(['u' + Utilities.getUuid().slice(0, 8), em, nm, salt, hashKey(q.key, salt), new Date().toISOString()]);
      return { ok: true };
    }
    if (A === 'login') {
      const em = norm(q.email), k = 'f:' + em, n = +cache.get(k) || 0;
      if (n >= 8) return { ok: false, err: 'locked' };                          // brute-force guard
      const u = rows('Users').find(r => r.email === em);
      if (!u || hashKey(q.key, u.salt) !== u.hash) { cache.put(k, String(n + 1), 600); return { ok: false, err: 'bad' }; }
      cache.remove(k); purgeSessions();
      return { ok: true, token: newSession(String(u.userId), !!q.remember), user: { id: String(u.userId), name: u.name, email: em } };
    }
    if (A === 'forgot') {
      const em = norm(q.email), u = rows('Users').find(r => r.email === em);
      if (u) {
        const code = String(parseInt(Utilities.getUuid().replace(/-/g, '').slice(0, 8), 16) % 900000 + 100000);
        cache.put('r:' + em, sha(code + pepper()), 900); cache.remove('ra:' + em);
        MailApp.sendEmail(em, 'LOCKED IN – reset code', 'Your reset code: ' + code + '\nValid for 15 minutes.');
      }
      return { ok: true };                                                        // same answer either way (no account enumeration)
    }
    if (A === 'reset') {
      const em = norm(q.email), ak = 'ra:' + em, tries = +cache.get(ak) || 0, h = cache.get('r:' + em);
      if (tries >= 5 || !h || h !== sha(String(q.code || '') + pepper())) { cache.put(ak, String(tries + 1), 900); return { ok: false, err: 'code' }; }
      const s = db('Users'), v = s.getDataRange().getValues(), i = v.findIndex((r, j) => j > 0 && r[1] === em);
      if (i < 1 || !q.key) return { ok: false, err: 'code' };
      const salt = Utilities.getUuid();
      s.getRange(i + 1, 4, 1, 2).setValues([[salt, hashKey(q.key, salt)]]);
      cache.remove('r:' + em); writeUser('Sessions', String(v[i][0]), []);        // sign out everywhere
      return { ok: true };
    }

    /* ----- everything below requires a valid session; userId comes from the token only ----- */
    const uid = auth(q.token);
    if (!uid) return { ok: false, err: 'auth' };
    const mine = r => String(r.userId) === uid;

    if (A === 'logout') {
      const s = db('Sessions'), v = s.getDataRange().getValues(), h = sha(String(q.token));
      for (let i = 1; i < v.length; i++) if (v[i][0] === h) s.getRange(i + 1, 3).setValue('0');
      return { ok: true };
    }
    if (A === 'pull') {
      return { ok: true, data: {
        activities: rows('Activities').filter(mine), checkins: rows('CheckIns').filter(mine),
        reminders: rows('Reminders').filter(mine), settings: rows('Settings').find(mine) || null } };
    }
    if (A === 'push') {
      const d = q.data || {}, cur = rows('Settings').find(mine);
      if (cur && +cur.updatedAt > +d.updatedAt) return { ok: false, err: 'stale' };   // another device already saved newer data
      const cap = (a, n) => Array.isArray(a) ? a.slice(0, n) : [];
      const acts = uniq(cap(d.activities, 500), 'activityId').map(a => ({
        activityId: str(a.activityId, 60), activityName: str(a.activityName, 60), category: str(a.category, 30), icon: str(a.icon, 30),
        createdAt: str(a.createdAt, 12), target: Math.max(1, Math.min(20, +a.target || 1)), active: +a.active ? 1 : 0, deleted: +a.deleted ? 1 : 0 }));
      const chk = uniq(cap(d.checkins, 30000), 'checkinId').map(c => ({
        checkinId: str(c.checkinId, 100), activityId: str(c.activityId, 60), checkinDate: str(c.checkinDate, 10), checkinTime: str(c.checkinTime, 8), completed: 1 }));
      const old = {}; rows('Reminders').filter(mine).forEach(r => old[r.reminderId] = r);
      const rem = uniq(cap(d.reminders, 100), 'reminderId').filter(r => /^\d\d:\d\d$/.test(String(r.reminderTime))).map(r => ({
        reminderId: str(r.reminderId, 40), activityId: str(r.activityId, 60), reminderTitle: str(r.reminderTitle, 60), reminderMessage: str(r.reminderMessage, 120),
        reminderTime: str(r.reminderTime, 5), repeatType: ['once', 'daily', 'weekdays', 'weekends', 'custom'].indexOf(r.repeatType) >= 0 ? r.repeatType : 'daily',
        selectedDays: str(r.selectedDays, 30), enabled: +r.enabled ? 1 : 0, skipIfDone: +r.skipIfDone ? 1 : 0, snoozeUntil: +r.snoozeUntil || '',
        lastSent: old[r.reminderId] ? old[r.reminderId].lastSent : '', snoozeDone: old[r.reminderId] ? old[r.reminderId].snoozeDone : '' }));
      const s = d.settings || {};
      writeUser('Activities', uid, acts); writeUser('CheckIns', uid, chk); writeUser('Reminders', uid, rem);
      writeUser('Settings', uid, [{ language: str(s.language, 5), theme: str(s.theme, 6), timezone: str(s.timezone || TZ, 40), username: str(s.username, 60),
        startHour: +s.startHour || 0, quietOn: +s.quietOn ? 1 : 0, quietFrom: str(s.quietFrom, 5), quietTo: str(s.quietTo, 5), updatedAt: +d.updatedAt || Date.now() }]);
      return { ok: true };
    }
    if (A === 'pushSub') {
      const t = str(q.fcm, 400); if (!t) return { ok: false, err: 'bad' };
      const all = rows('PushTokens').filter(r => r.fcmToken !== t), mineT = all.filter(mine).slice(-4);
      const others = all.filter(r => !mine(r));
      const s = db('PushTokens'), list = others.concat(mineT).concat([{ userId: uid, fcmToken: t, createdAt: new Date().toISOString() }]);
      s.clearContents(); s.getRange(1, 1, 1, 3).setValues([HEAD.PushTokens]);
      s.getRange(2, 1, list.length, 3).setValues(list.map(r => [r.userId, r.fcmToken, r.createdAt]));
      return { ok: true };
    }
    return { ok: false, err: 'bad' };
  } finally { lock.releaseLock(); }
}

/* ---------- reminder scheduler (time-driven trigger, every minute) ---------- */
function sendDueReminders() {
  const lock = LockService.getScriptLock(); if (!lock.tryLock(10000)) return;
  try {
    const R = rows('Reminders'); if (!R.length) return;
    const st = {}, tk = {}; rows('Settings').forEach(s => st[s.userId] = s); rows('PushTokens').forEach(t => (tk[t.userId] = tk[t.userId] || []).push(t.fcmToken));
    const ci = rows('CheckIns'), sh = db('Reminders'), cLast = HEAD.Reminders.indexOf('lastSent') + 1, cSnz = HEAD.Reminders.indexOf('snoozeDone') + 1;
    const nowD = new Date();
    R.forEach((r, i) => {
      if (!+r.enabled || !(tk[r.userId] || []).length) return;
      const s = st[r.userId] || {}, tz = s.timezone || TZ, d = Utilities.formatDate(nowD, tz, 'yyyy-MM-dd'), hm = Utilities.formatDate(nowD, tz, 'HH:mm');
      const dow = +Utilities.formatDate(nowD, tz, 'u') % 7, mins = x => +String(x).slice(0, 2) * 60 + +String(x).slice(3, 5);
      let fire = false, key = d + 'T' + r.reminderTime, snooze = false;
      if (+r.snoozeUntil && +r.snoozeUntil <= Date.now() && String(r.snoozeDone) !== String(r.snoozeUntil)) { fire = true; snooze = true; }
      else {
        const diff = mins(hm) - mins(r.reminderTime), k = r.repeatType;
        const dayOk = k === 'once' ? r.selectedDays === d : k === 'daily' ? true : k === 'weekdays' ? dow > 0 && dow < 6
          : k === 'weekends' ? dow === 0 || dow === 6 : String(r.selectedDays).split(',').indexOf(String(dow)) >= 0;
        fire = diff >= 0 && diff < 3 && dayOk && r.lastSent !== key;
      }
      if (!fire) return;
      if (snooze) sh.getRange(i + 2, cSnz).setValue(String(r.snoozeUntil)); else sh.getRange(i + 2, cLast).setValue(key);   // mark first => no duplicates
      if (+s.quietOn === 1) { const f = s.quietFrom || '22:00', e = s.quietTo || '07:00'; if (f <= e ? hm >= f && hm < e : hm >= f || hm < e) return; }
      if (+r.skipIfDone && ci.some(c => c.userId === r.userId && c.activityId === r.activityId && c.checkinDate === d)) return;
      const msg = { title: r.reminderTitle || 'LOCKED IN', body: r.reminderMessage || '', tag: r.reminderId + '|' + d + '|' + r.reminderTime, url: './?go=chk&rid=' + r.reminderId };
      tk[r.userId].forEach(t => { const code = sendFcm(t, msg); if (code === 404 || code === 400) dropToken(t); });
    });
  } finally { lock.releaseLock(); }
}

function fcmAccess() {
  const c = CacheService.getScriptCache(), hit = c.get('fcm'); if (hit) return hit;
  const sa = JSON.parse(P().getProperty('FCM_SERVICE_ACCOUNT') || 'null'); if (!sa) return null;
  const now = Math.floor(Date.now() / 1000), u = o => Utilities.base64EncodeWebSafe(JSON.stringify(o)).replace(/=+$/, '');
  const inp = u({ alg: 'RS256', typ: 'JWT' }) + '.' + u({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 });
  const sig = Utilities.base64EncodeWebSafe(Utilities.computeRsaSha256Signature(inp, sa.private_key)).replace(/=+$/, '');
  const r = JSON.parse(UrlFetchApp.fetch('https://oauth2.googleapis.com/token', { method: 'post', payload: { grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: inp + '.' + sig } }).getContentText());
  c.put('fcm', r.access_token, 3000);
  return r.access_token;
}
function sendFcm(token, data) {
  const at = fcmAccess(), sa = JSON.parse(P().getProperty('FCM_SERVICE_ACCOUNT') || 'null'); if (!at || !sa) return 0;
  return UrlFetchApp.fetch('https://fcm.googleapis.com/v1/projects/' + sa.project_id + '/messages:send', {
    method: 'post', contentType: 'application/json', headers: { Authorization: 'Bearer ' + at }, muteHttpExceptions: true,
    payload: JSON.stringify({ message: { token: token, data: data, webpush: { headers: { Urgency: 'high', TTL: '3600' } } } }) }).getResponseCode();
}
function dropToken(t) {
  const s = db('PushTokens'), keep = rows('PushTokens').filter(r => r.fcmToken !== t);
  s.clearContents(); s.getRange(1, 1, 1, 3).setValues([HEAD.PushTokens]);
  if (keep.length) s.getRange(2, 1, keep.length, 3).setValues(keep.map(r => [r.userId, r.fcmToken, r.createdAt]));
}
