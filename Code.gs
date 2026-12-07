/**
 * 연구노트 저장 서버 (Google Apps Script + Google Sheet)
 * 1) 새 구글 시트 > 확장 프로그램 > Apps Script 에 이 파일을 붙여넣음
 * 2) setup 함수를 한 번 실행함 (권한 승인 필요)
 * 3) 배포 > 새 배포 > 웹 앱 (실행: 나, 액세스: 모든 사용자)
 * 접속코드는 시트의 '설정' 탭에서 확인·변경함. 코드에는 비밀값을 적지 않음.
 */
var TYPES = ['research', 'weekly', 'note', 'comment', 'memo', 'todo', 'event'];
var OWNER_ONLY = { research: 1, weekly: 1, note: 1, comment: 1, memo: 1 }; // 작성자·관리자만 수정
var MAX_JSON = 40000;

function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var cfg = sheet_(ss, '설정', ['항목', '값']);
  if (cfg.getLastRow() < 2) {
    cfg.appendRow(['접속코드', Utilities.getUuid().replace(/-/g, '').slice(0, 8)]);
  }
  sheet_(ss, '구성원', ['이름', 'PIN해시', '관리자(Y)', '가입일시']);
  sheet_(ss, '기록', ['id', 'type', 'owner', 'updated', 'deleted', 'json']);
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('SECRET')) props.setProperty('SECRET', Utilities.getUuid() + Utilities.getUuid());
}

function sheet_(ss, name, header) {
  var s = ss.getSheetByName(name);
  if (!s) {
    s = ss.insertSheet(name);
    s.getRange(1, 1, s.getMaxRows(), header.length).setNumberFormat('@'); // 수식 해석 방지
    s.appendRow(header);
    s.setFrozenRows(1);
  }
  return s;
}

function doGet() { return out_({ ok: true, service: 'lab-notes' }); }

function doPost(e) {
  try {
    var req = JSON.parse(e.postData.contents);
    if (req.action === 'login') return out_(locked_(function () { return login_(req); }));
    var me = auth_(req.token);
    if (req.action === 'state') return out_(state_(me));
    if (req.action === 'save') return out_(locked_(function () { return save_(me, req.record); }));
    if (req.action === 'remove') return out_(locked_(function () { return remove_(me, req.id); }));
    throw new Error('알 수 없는 요청임');
  } catch (err) {
    return out_({ ok: false, error: String(err.message || err) });
  }
}

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function locked_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function rows_(name) {
  var s = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!s) throw new Error('setup 함수를 먼저 실행해야 함');
  var n = s.getLastRow();
  return { sheet: s, values: n < 2 ? [] : s.getRange(2, 1, n - 1, s.getLastColumn()).getValues() };
}

function hash_(s) {
  var secret = PropertiesService.getScriptProperties().getProperty('SECRET');
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(s, secret, Utilities.Charset.UTF_8));
}

function login_(req) {
  var name = String(req.name || '').trim();
  var pin = String(req.pin || '');
  if (!/^[A-Za-z가-힣][A-Za-z가-힣0-9 ]{1,19}$/.test(name)) throw new Error('이름은 한글·영문 2~20자로 입력해야 함');
  if (!/^\d{4,8}$/.test(pin)) throw new Error('PIN은 숫자 4~8자리임');

  var cache = CacheService.getScriptCache();
  var failKey = 'fail:' + name;
  var fails = Number(cache.get(failKey) || 0);
  var codeFails = Number(cache.get('fail:code') || 0);
  if (fails >= 5 || codeFails >= 30) throw new Error('시도 횟수 초과. 10분 뒤 다시 시도해야 함');

  var code = '';
  rows_('설정').values.forEach(function (r) { if (r[0] === '접속코드') code = String(r[1]).trim(); });
  if (!code || String(req.code || '').trim() !== code) {
    cache.put('fail:code', String(codeFails + 1), 600);
    throw new Error('접속코드가 맞지 않음');
  }

  var m = rows_('구성원');
  var found = null;
  m.values.forEach(function (r) { if (r[0] === name) found = r; });
  var h = hash_('pin:' + name + ':' + pin);
  if (!found) {
    m.sheet.appendRow([name, h, m.values.length === 0 ? 'Y' : '', new Date().toISOString()]);
  } else if (found[1] === '') { // 시트에서 PIN해시를 지우면 다음 로그인 때 새 PIN 등록
    m.values.forEach(function (r, i) { if (r[0] === name) m.sheet.getRange(i + 2, 2).setValue(h); });
  } else if (found[1] !== h) {
    cache.put(failKey, String(fails + 1), 600);
    throw new Error('PIN이 맞지 않음');
  }
  return { ok: true, name: name, token: encodeURIComponent(name) + '.' + hash_('token:' + name + ':' + h + ':' + code) };
}

/* 접속코드나 PIN이 바뀌면 기존 토큰은 자동으로 무효가 됨 */
function auth_(token) {
  var parts = String(token || '').split('.');
  var name = decodeURIComponent(parts[0] || '');
  var code = '';
  rows_('설정').values.forEach(function (r) { if (r[0] === '접속코드') code = String(r[1]).trim(); });
  var user = null;
  rows_('구성원').values.forEach(function (r) {
    if (r[0] === name && parts[1] === hash_('token:' + name + ':' + r[1] + ':' + code)) {
      user = { name: name, admin: String(r[2]).toUpperCase() === 'Y' };
    }
  });
  if (!user) throw new Error('AUTH');
  return user;
}

function state_(me) {
  var records = [];
  rows_('기록').values.forEach(function (r) {
    if (String(r[4]) === '1') return;
    var rec = JSON.parse(r[5]);
    if (rec.private && rec.owner !== me.name) return;
    records.push(rec);
  });
  var members = rows_('구성원').values.map(function (r) { return r[0]; });
  return { ok: true, me: me, members: members, records: records };
}

function find_(id) {
  var t = rows_('기록');
  for (var i = 0; i < t.values.length; i++) {
    if (t.values[i][0] === id) return { sheet: t.sheet, row: i + 2, rec: JSON.parse(t.values[i][5]), deleted: String(t.values[i][4]) === '1' };
  }
  return { sheet: t.sheet, row: 0 };
}

function allowed_(me, rec) {
  if (rec.private) return rec.owner === me.name;
  return !OWNER_ONLY[rec.type] || rec.owner === me.name || me.admin;
}

function save_(me, input) {
  if (!input || TYPES.indexOf(input.type) < 0) throw new Error('기록 형식이 올바르지 않음');
  var id = String(input.id || '');
  if (!/^[A-Za-z0-9_:.\-가-힣% ]{3,120}$/.test(id)) throw new Error('기록 id가 올바르지 않음');
  var f = find_(id);
  var rec = {};
  Object.keys(input).forEach(function (k) { rec[k] = input[k]; });
  if (f.row) {
    if (f.rec.type !== rec.type || !allowed_(me, f.rec)) throw new Error('수정 권한이 없음');
    rec.owner = f.rec.owner;
    rec.created = f.rec.created;
  } else {
    rec.owner = me.name;
    rec.created = new Date().toISOString();
  }
  if (rec.private && rec.owner !== me.name) throw new Error('수정 권한이 없음');
  rec.updated = new Date().toISOString();
  rec.editor = me.name;
  var json = JSON.stringify(rec);
  if (json.length > MAX_JSON) throw new Error('내용이 너무 김. 나눠서 저장해야 함');
  var row = [id, rec.type, rec.owner, rec.updated, '', json];
  if (f.row) f.sheet.getRange(f.row, 1, 1, 6).setValues([row]);
  else f.sheet.appendRow(row);
  return { ok: true, record: rec };
}

function remove_(me, id) {
  var f = find_(String(id));
  if (!f.row) return { ok: true };
  if (!allowed_(me, f.rec)) throw new Error('삭제 권한이 없음');
  f.sheet.getRange(f.row, 5).setValue('1'); // 시트에는 남겨 복구 가능하게 함
  return { ok: true };
}
