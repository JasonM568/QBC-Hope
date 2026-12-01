/* eslint-disable no-var, @typescript-eslint/no-unused-vars, @typescript-eslint/ban-ts-comment */
// @ts-nocheck -- legacy business rules retain their original dynamic data shape.
// HopeCore rules come from Apps Script; register/redeem await atomic database RPCs.
export const HopeCore = (function () {
  var ALPHA = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // 去掉 0 O 1 I L
  var DAY = 86400000;
  var SCHEMA = {
    codes: { sheet: '結緣碼', cols: [
      ['code', '結緣碼'], ['kind', '類型'], ['cap', '可註冊人數'], ['used', '已註冊人數'], ['tier', '開通層級'],
      ['days', '有效天數'], ['until', '到期日'], ['devices', '每人裝置上限'], ['source', '來源標籤'], ['status', '狀態'],
      ['owner', '推薦人編號'], ['created', '建立時間'], ['note', '備註']] },
    users: { sheet: '使用者', cols: [
      ['uid', '使用者編號'], ['name', '姓名'], ['phone', '手機'], ['line', 'LINE ID'], ['email', 'Email'], ['birth', '出生年'], ['birthMonth', '出生月'],
      ['heard', '得知管道'], ['code', '結緣碼'], ['source', '來源標籤'], ['tier', '層級'], ['exp', '到期日'], ['plusExp', '進階到期日'], ['devices', '裝置上限'],
      ['referrer', '推薦人編號'], ['refCount', '推薦人數'], ['status', '狀態'], ['consent', '同意版本'], ['created', '結緣時間'], ['lastSeen', '最後使用']] },
    devices: { sheet: '裝置', cols: [['token', '裝置憑證'], ['uid', '使用者編號'], ['ua', '裝置資訊'], ['created', '建立時間'], ['lastSeen', '最後使用']] },
    logs: { sheet: '使用紀錄', cols: [['time', '時間'], ['uid', '使用者編號'], ['module', '模組'], ['ev', '事件']] }
  };
  var DATE_KEYS = { until: 1, created: 1, exp: 1, plusExp: 1, lastSeen: 1, time: 1 };
  var DEFAULTS = { refCount: 3, refNeed: 3, refDays: 365, refTier: '註冊', rewardTier: '進階', rewardDays: 365, consentVersion: '2026-11-v1' };
  var RANK = { '註冊': 1, '進階': 2 };

  function err(code, msg) { var e = new Error(msg); e.code = code; return e; }
  function rnd(n, rand) { var s = ''; for (var i = 0; i < n; i++) s += ALPHA[Math.floor(rand() * ALPHA.length)]; return s; }
  function checkChar(body) { var t = 0; for (var i = 0; i < body.length; i++) t += (ALPHA.indexOf(body[i]) + 1) * (i + 3); return ALPHA[t % ALPHA.length]; }
  function genCode(rand) { var b = rnd(7, rand); return 'HOPE-' + b.slice(0, 4) + '-' + b.slice(4) + checkChar(b); }
  function looksRandom(c) { return /^HOPE-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/.test(c); }
  function checksumOk(c) { var b = c.slice(5, 9) + c.slice(10, 13); return checkChar(b) === c[13]; }
  function normCode(s) {
    s = String(s || '').replace(/[！-～]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0); });
    s = s.replace(/[\s　]+/g, '').replace(/[－—–_]/g, '-').toUpperCase();
    if (/^HOPE[2-9A-HJKMNP-Z]{8}$/.test(s)) s = 'HOPE-' + s.slice(4, 8) + '-' + s.slice(8);
    return s;
  }
  function normPhone(s) {
    s = String(s || '').replace(/[\s\-()]/g, '');
    s = s.replace(/[０-９]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0); });
    if (/^\+?886/.test(s)) s = '0' + s.replace(/^\+?886/, '');
    return s;
  }
  function sameCode(a, b) { return String(a).replace(/-/g, '') === String(b).replace(/-/g, ''); }
  function parseBirth(pr, now) {
    var birth = String(pr.birth || '').trim(); if (birth && !(/^\d{4}$/.test(birth) && +birth > 1900 && +birth <= new Date(now).getFullYear())) throw err('BIRTH', '出生年請填四位數字，例如 1985。');
    var birthMonth = String(pr.birthMonth || '').trim(); if (birthMonth && !/^(0?[1-9]|1[0-2])$/.test(birthMonth)) throw err('BIRTH_MONTH', '出生月請填 1 到 12。');
    return { birth: birth, birthMonth: birthMonth ? String(+birthMonth) : '' };
  }
  function num(v, d) { var n = Number(v); return isFinite(n) && String(v) !== '' ? n : d; }
  function cfg(store) { var s = (store.settings && store.settings()) || {}; var o = {}; for (var k in DEFAULTS) o[k] = s[k] != null && s[k] !== '' ? (typeof DEFAULTS[k] === 'number' ? num(s[k], DEFAULTS[k]) : String(s[k])) : DEFAULTS[k]; return o; }

  function codeState(row, now) {
    if (!row) return 'NOT_FOUND';
    if (String(row.status || '啟用') !== '啟用') return 'DISABLED';
    if (row.until && num(row.until, 0) && num(row.until, 0) < now) return 'EXPIRED';
    if (num(row.used, 0) >= num(row.cap, 1)) return 'FULL';
    return 'OK';
  }
  var CODE_MSG = { NOT_FOUND: '查無此結緣碼，請檢查是否打錯。', DISABLED: '這組結緣碼已停用。', EXPIRED: '這組結緣碼已過期。', FULL: '這組結緣碼的名額已用完。' };
  function expFrom(row, now, base) {
    var days = num(row.days, 0), until = num(row.until, 0);
    if (days > 0) return Math.max(base || 0, now) + days * DAY;
    if (until) return until;
    return 0; // 0 = 永久
  }
  function effTier(u, now) { var e = num(u.exp, 0); if (e && e < now) return '已到期'; var p = num(u.plusExp, 0); if (u.tier === '進階' && (!p || p >= now)) return '進階'; return '註冊'; }
  function out(store, u, now) {
    var c = cfg(store);
    var originalCode = store.find('codes', function (r) { return sameCode(r.code, u.code); });
    var refs = store.all('codes').filter(function (r) { return r.owner === u.uid && r.kind === '推薦'; })
      .map(function (r) { return { code: r.code, used: num(r.used, 0) >= num(r.cap, 1) }; });
    return { uid: u.uid, name: u.name, phone: u.phone, line: u.line || '', email: u.email || '', birth: u.birth || '', birthMonth: u.birthMonth || '', heard: u.heard || '',
      tier: effTier(u, now), exp: num(u.exp, 0), plusExp: u.tier === '進階' ? num(u.plusExp, 0) : -1, refs: refs, refCount: num(u.refCount, 0), refNeed: c.refNeed, rewardTier: c.rewardTier, rewardDays: c.rewardDays,
      isTest: u.isTest === true, developer: !!(u.isTest === true && u.source === 'DEV-MASTER' && originalCode && originalCode.obj.isTest === true && originalCode.obj.source === 'DEV-MASTER' && originalCode.obj.status === '啟用'), status: u.status };
  }
  function makeRefs(store, u, now, rand) {
    var c = cfg(store);
    for (var i = 0; i < c.refCount; i++) {
      var code; do { code = genCode(rand); } while (store.find('codes', function (r) { return r.code === code; }));
      store.insert('codes', { code: code, kind: '推薦', cap: 1, used: 0, tier: c.refTier, days: c.refDays, until: '', devices: 2, source: '推薦', status: '啟用', owner: u.uid, created: now, note: u.name + ' 的推薦碼', isTest: u.isTest === true });
    }
  }
  function newToken(rand) { return rnd(24, rand); }
  function addDevice(store, u, ua, now, rand) { var t = newToken(rand); store.insert('devices', { token: t, uid: u.uid, ua: String(ua || '').slice(0, 120), created: now, lastSeen: now }); return t; }
  function byToken(store, token) {
    if (!token) throw err('NO_TOKEN', '請先結緣開通。');
    var d = store.find('devices', function (r) { return r.token === token; });
    if (!d) throw err('BAD_TOKEN', '這台裝置的結緣已失效，請重新登入。');
    var u = store.find('users', function (r) { return r.uid === d.obj.uid; });
    if (!u) throw err('BAD_TOKEN', '找不到結緣資料，請重新登入。');
    if (String(u.obj.status || '啟用') !== '啟用') throw err('USER_DISABLED', '這個帳號已停用，請聯絡學院。');
    return { d: d, u: u };
  }

  async function register(store, p, now, rand) {
    var c = cfg(store), pr = p.profile || {};
    if (!p.consent || p.consent !== c.consentVersion) throw err('CONSENT', '請先閱讀並同意個人資料告知事項。');
    var name = String(pr.name || '').trim(); if (!name || name.length > 30) throw err('NAME', '請填寫姓名或暱稱（30 字以內）。');
    var phone = normPhone(pr.phone); if (!/^09\d{8}$/.test(phone)) throw err('PHONE', '手機號碼格式不正確，例如 0912345678。');
    var email = String(pr.email || '').trim(); if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw err('EMAIL', 'Email 格式不正確。');
    var bd = parseBirth(pr, now);
    var code = normCode(p.code);
    var cr = store.find('codes', function (r) { return sameCode(r.code, code); });
    if (cr && cr.obj.kind === '推薦' && cr.obj.owner) {
      var owner = store.find('users', function (r) { return r.uid === cr.obj.owner; });
      if (owner && (owner.obj.isTest === true) !== (cr.obj.isTest === true)) throw err('TEST_MISMATCH', '測試碼與正式資料不可混用。');
    }
    if (store.find('users', function (r) { return normPhone(r.phone) === phone; })) throw err('DUP', '這支手機已經結緣過了，請改用「在這台裝置登入」。');
    var uid;
    do { uid = 'U' + rnd(7, rand); } while (store.find('users', function (r) { return r.uid === uid; }));
    var row;
    try { row = await store.claimCode(cr ? cr.obj.code : code, now); }
    catch (e) { if (CODE_MSG[e.message]) throw err(e.message, CODE_MSG[e.message]); throw e; }
    var u = { uid: uid, name: name, phone: phone, line: String(pr.line || '').trim().slice(0, 40), email: email, birth: bd.birth, birthMonth: bd.birthMonth, heard: String(pr.heard || '').slice(0, 30),
      code: code, source: row.source || '', tier: row.tier || '註冊', exp: expFrom(row, now), plusExp: '', devices: num(row.devices, 2) || 2,
      referrer: row.kind === '推薦' ? row.owner : '', refCount: 0, status: '啟用', consent: c.consentVersion, created: now, lastSeen: now, isTest: row.isTest === true };
    if (u.tier === '進階') { var pe = expFrom(row, now); u.plusExp = pe || ''; u.exp = pe ? Math.max(pe, now + c.refDays * DAY) : 0; }
    store.insert('users', u);
    try { await store.flush(); }
    catch (e) { await store.refundCode(row.code); throw e; }
    if (row.kind === '推薦' && row.owner) {
      await store.bumpReferral(row.owner, now, c.refNeed, c.rewardTier, c.rewardDays);
    }
    makeRefs(store, u, now, rand);
    var token = addDevice(store, u, p.ua, now, rand);
    return { token: token, me: out(store, u, now) };
  }
  function login(store, p, now, rand) {
    var code = normCode(p.code), phone = normPhone(p.phone);
    var u = store.find('users', function (r) { return normPhone(r.phone) === phone && sameCode(r.code, code); });
    if (!u) throw err('LOGIN', '找不到這組手機與結緣碼，請確認是當初結緣時使用的結緣碼。');
    if (String(u.obj.status || '啟用') !== '啟用') throw err('USER_DISABLED', '這個帳號已停用，請聯絡學院。');
    var n = store.all('devices').filter(function (d) { return d.uid === u.obj.uid; }).length;
    if (n >= num(u.obj.devices, 2)) throw err('DEVICES', '已達裝置上限，請聯絡學院協助。');
    var token = addDevice(store, u.obj, p.ua, now, rand);
    store.update('users', u.row, { lastSeen: now });
    return { token: token, me: out(store, u.obj, now) };
  }
  function verify(store, p, now) {
    var x = byToken(store, p.token);
    store.update('devices', x.d.row, { lastSeen: now });
    return { me: out(store, x.u.obj, now) };
  }
  async function redeem(store, p, now) {
    var x = byToken(store, p.token), code = normCode(p.code);
    var cr = store.find('codes', function (r) { return sameCode(r.code, code); });
    if (!cr) throw err('NOT_FOUND', CODE_MSG.NOT_FOUND);
    if (cr.obj.kind === '推薦') throw err('REF_ONLY', '推薦碼是給新朋友結緣用的，請把它分享出去。');
    if (sameCode(x.u.obj.code, code)) throw err('SAME', '這是你結緣時用過的碼。');
    if ((x.u.obj.isTest === true) !== (cr.obj.isTest === true)) throw err('TEST_MISMATCH', '測試碼與正式資料不可混用。');
    var u = x.u.obj, patch = {}, curExp = num(u.exp, 0), ne = expFrom(cr.obj, now, curExp);
    if (cr.obj.tier === '進階') {
      var curPlus = effTier(u, now) === '進階' ? num(u.plusExp, 0) : now;
      if (effTier(u, now) === '進階' && !num(u.plusExp, 0)) throw err('ALREADY', '你已經是永久進階，不需要再兌換。');
      var np = expFrom(cr.obj, now, curPlus);
      patch.tier = '進階'; patch.plusExp = np || '';
      if (!np) patch.exp = 0; else if (curExp && curExp < np) patch.exp = np;
      if (curExp && curExp < now) patch.exp = np || 0;
    } else {
      if (!curExp) throw err('ALREADY', '你的結緣是永久有效，不需要再兌換。');
      patch.exp = ne;
    }
    try { await store.claimCode(cr.obj.code, now); }
    catch (e) { if (CODE_MSG[e.message]) throw err(e.message, CODE_MSG[e.message]); throw e; }
    store.update('users', x.u.row, patch);
    try { await store.flush(); }
    catch (e) { await store.refundCode(cr.obj.code); throw e; }
    for (var k in patch) u[k] = patch[k];
    return { me: out(store, u, now) };
  }
  function updateProfile(store, p, now) {
    var x = byToken(store, p.token), pr = p.profile || {};
    var name = String(pr.name || '').trim(); if (!name || name.length > 30) throw err('NAME', '請填寫姓名或暱稱（30 字以內）。');
    var phone = normPhone(pr.phone); if (!/^09\d{8}$/.test(phone)) throw err('PHONE', '手機號碼格式不正確，例如 0912345678。');
    var email = String(pr.email || '').trim(); if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw err('EMAIL', 'Email 格式不正確。');
    var bd = parseBirth(pr, now);
    var dup = store.find('users', function (r) { return normPhone(r.phone) === phone; });
    if (dup && dup.row !== x.u.row) throw err('DUP', '這支手機已經被其他帳號使用。');
    var patch = { name: name, phone: phone, line: String(pr.line || '').trim().slice(0, 40), email: email, birth: bd.birth, birthMonth: bd.birthMonth, heard: String(pr.heard || '').slice(0, 30) };
    store.update('users', x.u.row, patch);
    var u = x.u.obj; for (var k in patch) u[k] = patch[k];
    return { me: out(store, u, now) };
  }
  function log(store, p, now) {
    var x = byToken(store, p.token);
    store.insert('logs', { time: now, uid: x.u.obj.uid, module: String(p.module || '').slice(0, 30), ev: String(p.ev || '').slice(0, 20) });
    store.update('users', x.u.row, { lastSeen: now });
    return { ok: true };
  }
  function logout(store, p) {
    var d = store.find('devices', function (r) { return r.token === p.token; });
    if (d && store.remove) store.remove('devices', d.row);
    return { ok: true };
  }
  /* 後台產碼 */
  function createCodes(store, f, now, rand) {
    var list = [], custom = String(f.custom || '').split(/[\n,，]+/).map(normCode).filter(Boolean);
    var kind = f.kind === '團體' ? '團體' : '個人', cap = kind === '團體' ? Math.max(1, num(f.cap, 30)) : 1;
    var base = { kind: kind, cap: cap, used: 0, tier: f.tier === '進階' ? '進階' : '註冊', days: num(f.days, 0) || '', until: f.until ? num(f.until, 0) : '', devices: Math.max(1, num(f.devices, 2)),
      source: String(f.source || '').slice(0, 40), status: '啟用', owner: '', created: now, note: String(f.note || '').slice(0, 80), isTest: f.isTest === true };
    if (custom.length) {
      custom.forEach(function (c) {
        if (!/^[A-Z0-9-]{4,24}$/.test(c)) throw err('FORMAT', '自訂碼「' + c + '」只能用英文、數字和減號，4 到 24 字。');
        if (looksRandom(c) && !checksumOk(c)) throw err('FORMAT', '自訂碼「' + c + '」和系統隨機碼的格式相同，請換一個寫法。');
        if (store.find('codes', function (r) { return sameCode(r.code, c); })) throw err('EXISTS', '結緣碼「' + c + '」已經存在。');
      });
      custom.forEach(function (c) { var o = Object.assign({}, base, { code: c }); store.insert('codes', o); list.push(c); });
    } else {
      var n = Math.min(500, Math.max(1, num(f.count, 1)));
      for (var i = 0; i < n; i++) { var c; do { c = genCode(rand); } while (store.find('codes', function (r) { return r.code === c; })); store.insert('codes', Object.assign({}, base, { code: c })); list.push(c); }
    }
    return list;
  }
  async function handle(store, req, now, rand) {
    var a = req && req.action;
    try {
      var r = a === 'register' ? await register(store, req, now, rand) : a === 'login' ? login(store, req, now, rand) : a === 'verify' ? verify(store, req, now)
        : a === 'redeem' ? await redeem(store, req, now) : a === 'log' ? log(store, req, now) : a === 'logout' ? logout(store, req)
        : a === 'updateProfile' ? updateProfile(store, req, now) : null;
      if (!r) throw err('ACTION', '未知的操作。');
      r.ok = true; return r;
    } catch (e) { return { ok: false, code: e.code || 'ERROR', message: e.code ? e.message : '系統忙碌，請稍後再試。' }; }
  }
  return { SCHEMA: SCHEMA, DATE_KEYS: DATE_KEYS, DEFAULTS: DEFAULTS, genCode: genCode, normCode: normCode, normPhone: normPhone, looksRandom: looksRandom, checksumOk: checksumOk, handle: handle, createCodes: createCodes, out: out };
})();
