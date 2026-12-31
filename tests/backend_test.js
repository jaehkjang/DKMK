// ============================================================
// tests/backend_test.js — Code.gs 백엔드 검증 (데이터 보호 중심)
//
// 실제 구글 시트 대신 메모리 안의 가짜 시트/드라이브/속성 저장소를 만들고,
// Code.gs를 고치지 않은 그대로 node:vm에서 실행해 API를 불러 본다.
//   node tests/backend_test.js
// 실패하면 종료 코드 1. 외부 패키지가 필요 없다.
// ============================================================
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const assert = require('assert');

const CODE = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');

/* ---------- 가짜 Apps Script 환경 ---------- */

function toBytes(buf) { return Array.from(buf).map(b => (b > 127 ? b - 256 : b)); }
function fromBytes(v) { return Array.isArray(v) ? Buffer.from(v.map(b => b & 255)) : Buffer.from(String(v), 'utf8'); }

class FakeRange {
  constructor(sheet, r, c, nr, nc) { Object.assign(this, { sheet, r, c, nr: nr || 1, nc: nc || 1 }); }
  _cells(fn) {
    const out = [];
    for (let i = 0; i < this.nr; i++) {
      const row = [];
      for (let j = 0; j < this.nc; j++) row.push(fn(this.r + i, this.c + j));
      out.push(row);
    }
    return out;
  }
  getValues() { return this._cells((r, c) => this.sheet.get(r, c)); }
  getFormulas() { return this._cells((r, c) => this.sheet.getF(r, c)); }
  getValue() { return this.sheet.get(this.r, this.c); }
  setValue(v) { this.sheet.set(this.r, this.c, v); return this; }
  setValues(vals) {
    assert.strictEqual(vals.length, this.nr, 'setValues 행 수 불일치');
    vals.forEach((row, i) => {
      assert.strictEqual(row.length, this.nc, 'setValues 열 수 불일치');
      row.forEach((v, j) => this.sheet.set(this.r + i, this.c + j, v));
    });
    return this;
  }
  setNumberFormat() { return this; }
}

class FakeSheet {
  constructor(name, rows) { this.name = name; this.rows = rows || []; this.formulas = {}; this.hidden = false; }
  getName() { return this.name; }
  get(r, c) { const row = this.rows[r - 1]; const v = row ? row[c - 1] : undefined; return v === undefined || v === null ? '' : v; }
  getF(r, c) { return this.formulas[r + ':' + c] || ''; }
  set(r, c, v) {
    while (this.rows.length < r) this.rows.push([]);
    const row = this.rows[r - 1];
    while (row.length < c) row.push('');
    if (typeof v === 'string' && v[0] === '=') { this.formulas[r + ':' + c] = v; row[c - 1] = '(계산값)'; }
    else { delete this.formulas[r + ':' + c]; row[c - 1] = v; }
  }
  getLastRow() {
    for (let i = this.rows.length; i > 0; i--) if (this.rows[i - 1].some(v => v !== '' && v !== undefined && v !== null)) return i;
    return 0;
  }
  getLastColumn() {
    let max = 0;
    this.rows.forEach(row => { for (let j = row.length; j > max; j--) if (row[j - 1] !== '' && row[j - 1] !== undefined) { max = j; break; } });
    return max;
  }
  getRange(r, c, nr, nc) { return new FakeRange(this, r, c, nr, nc); }
  getDataRange() { return new FakeRange(this, 1, 1, Math.max(this.getLastRow(), 1), Math.max(this.getLastColumn(), 1)); }
  appendRow(vals) { const r = this.getLastRow() + 1; vals.forEach((v, j) => this.set(r, j + 1, v)); }
  deleteRow(r) { this.rows.splice(r - 1, 1); }
  hideSheet() { this.hidden = true; }
}

function makeEnv(opts) {
  opts = opts || {};
  const props = Object.assign({}, opts.props || {});
  const cache = {};
  const drive = { files: {}, folders: {}, copies: [], failCopy: false, nextId: 1 };
  const ss = {
    id: 'SS1',
    sheets: opts.sheets,
    getName() { return '와인리스트'; },
    getId() { return this.id; },
    getSheets() { return this.sheets; },
    getSheetByName(n) { return this.sheets.find(s => s.name === n) || null; },
    insertSheet(n) { const s = new FakeSheet(n, []); this.sheets.push(s); return s; },
  };
  function snapshot() { return JSON.stringify(ss.sheets.map(s => ({ name: s.name, rows: s.rows }))); }
  function folderObj(id) {
    return {
      getId: () => id,
      getFiles() {
        const list = Object.values(drive.files).filter(f => f.folder === id && !f.trashed);
        let i = 0;
        return { hasNext: () => i < list.length, next: () => list[i++] };
      },
      createFile(blob) { const fid = 'F' + drive.nextId++; drive.files[fid] = fileObj(fid, 'photo', id); return drive.files[fid]; },
    };
  }
  function fileObj(id, name, folder, created) {
    return {
      id, name, folder, trashed: false, created: created || new Date(),
      getId() { return id; }, getName() { return this.name; },
      getDateCreated() { return this.created; },
      setTrashed(v) { this.trashed = v; },
      setSharing() {},
    };
  }
  const now = { t: Date.now() };
  const ctx = {
    console,
    Logger: { log() {} },
    Session: { getScriptTimeZone: () => 'UTC' },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: k => (k in props ? props[k] : null),
        setProperty: (k, v) => { props[k] = String(v); },
        setProperties: o => { Object.keys(o).forEach(k => { props[k] = String(o[k]); }); },
        deleteProperty: k => { delete props[k]; },
      }),
    },
    LockService: { getScriptLock: () => ({ tryLock: () => true, waitLock: () => {}, releaseLock: () => {} }) },
    CacheService: {
      getScriptCache: () => ({
        get: k => (k in cache ? cache[k] : null),
        put: (k, v) => { cache[k] = String(v); },
        remove: k => { delete cache[k]; },
      }),
    },
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, openById: () => ss },
    ContentService: { createTextOutput: s => ({ content: s, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
    DriveApp: {
      Access: { ANYONE_WITH_LINK: 1 }, Permission: { VIEW: 1 },
      getFileById(id) {
        assert.strictEqual(id, ss.id);
        return {
          makeCopy(name, folder) {
            if (drive.failCopy) throw new Error('드라이브 용량 부족(테스트)');
            const fid = 'B' + drive.nextId++;
            drive.files[fid] = fileObj(fid, name, folder.getId());
            drive.copies.push({ name, data: snapshot() });
            return drive.files[fid];
          },
        };
      },
      getFolderById(id) { if (!drive.folders[id]) throw new Error('없음'); return folderObj(id); },
      getFoldersByName(n) {
        const id = Object.keys(drive.folders).find(k => drive.folders[k] === n);
        let used = false;
        return { hasNext: () => !!id && !used, next: () => { used = true; return folderObj(id); } };
      },
      createFolder(n) { const id = 'D' + drive.nextId++; drive.folders[id] = n; return folderObj(id); },
    },
    UrlFetchApp: { fetch: () => { throw new Error('UrlFetchApp 목업이 설정되지 않음'); } },
    Utilities: {
      Charset: { UTF_8: 'UTF-8' },
      DigestAlgorithm: { SHA_256: 'sha256' },
      base64Encode: v => fromBytes(v).toString('base64'),
      base64EncodeWebSafe: v => fromBytes(v).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
      base64Decode: s => toBytes(Buffer.from(s, 'base64')),
      base64DecodeWebSafe: s => toBytes(Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64')),
      newBlob: bytes => ({ getDataAsString: () => fromBytes(bytes).toString('utf8') }),
      computeDigest: (alg, s) => toBytes(crypto.createHash('sha256').update(fromBytes(s)).digest()),
      computeHmacSha256Signature: (v, k) => toBytes(crypto.createHmac('sha256', fromBytes(k)).update(fromBytes(v)).digest()),
      formatDate: (d, tz, fmt) => {
        const p = n => String(n).padStart(2, '0');
        return fmt.replace('yyyy', d.getUTCFullYear()).replace('MM', p(d.getUTCMonth() + 1)).replace('dd', p(d.getUTCDate()))
          .replace('HH', p(d.getUTCHours())).replace('mm', p(d.getUTCMinutes())).replace('ss', p(d.getUTCSeconds()));
      },
      sleep: () => {},
      getUuid: () => crypto.randomUUID(),
    },
    ScriptApp: { getService: () => ({ getUrl: () => '' }) },
  };
  vm.createContext(ctx);
  vm.runInContext(CODE, ctx, { filename: 'Code.gs' });

  function call(action, params) {
    const p = Object.assign({ action }, params || {});
    const out = ctx.route_(p);
    return JSON.parse(out.content);
  }
  return { ctx, props, cache, drive, ss, call, snapshot };
}

/* ---------- 기존 데이터가 들어 있는 시트(배포 전 상태) ---------- */

const OLD_WINE_HEADERS = ['와인명', '종류', '품종', '빈티지', '생산지/국가', '상태', '등록일', '마신날짜', '평점', '소유자'];
function oldSheets() {
  return [
    new FakeSheet('와인', [
      OLD_WINE_HEADERS.slice(),
      ['샤토 A', '레드', '메를로', '2018', '프랑스', '보유', '2026-01-01', '', '', 'kim'],
      ['샤토 B', '화이트', '샤르도네', '2020', '프랑스', '마심', '2026-01-02', '2026-02-01', 4, 'kim'],
      ['남의 와인', '레드', '시라', '2019', '호주', '보유', '2026-01-03', '', '', 'lee'],
    ]),
  ];
}

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e.stack || e)); process.exitCode = 1; }
}

console.log('backend_test');

test('배포 후 첫 요청: 컬럼을 바꾸기 전에 백업을 먼저 만들고, 기존 값은 그대로 둔다', () => {
  const env = makeEnv({ sheets: oldSheets() });
  const before = env.ss.sheets[0].rows.map(r => r.slice());
  env.call('checkToken', { token: '' });
  assert.strictEqual(env.drive.copies.length, 1, '백업 1개');
  // 백업 사본은 컬럼을 붙이기 전 상태여야 한다
  const backedUp = JSON.parse(env.drive.copies[0].data)[0].rows;
  assert.deepStrictEqual(backedUp, before);
  const headers = env.ss.sheets[0].rows[0];
  assert.deepStrictEqual(headers.slice(0, OLD_WINE_HEADERS.length), OLD_WINE_HEADERS, '기존 헤더 순서 유지');
  assert(headers.includes('삭제일') && headers.includes('삭제전상태'), '새 컬럼은 끝에 추가');
  for (let i = 1; i < before.length; i++) {
    assert.deepStrictEqual(env.ss.sheets[0].rows[i].slice(0, before[i].length), before[i], (i + 1) + '행 값 유지');
  }
  // 같은 버전에서는 다시 백업하지 않는다
  env.call('checkToken', { token: '' });
  assert.strictEqual(env.drive.copies.length, 1);
});

// 첫 셀러가 아니면 초대 코드가 필요하다 — 테스트 편의를 위해 현재 코드를 같이 보낸다
function setupUser(env, name, pw) {
  const r = env.call('enter', { name, pw, invite: env.ctx.inviteCode_() });
  assert(r.ok, JSON.stringify(r));
  return r.token;
}

test('사용자 시트에 토큰버전 칸이 생기고, 기존 사용자 값은 그대로', () => {
  const sheets = oldSheets();
  const env0 = makeEnv({ sheets });
  setupUser(env0, 'kim', '1234');
  // 예전 버전처럼 6칸짜리 사용자 시트로 되돌려 놓고 새 버전 배포를 흉내낸다
  const us = sheets.find(s => s.name === '사용자');
  us.rows = us.rows.map(r => r.slice(0, 6));
  const env = makeEnv({ sheets, props: { AUTH_SECRET: env0.props.AUTH_SECRET } });
  const before = us.rows.map(r => r.slice());
  env.call('checkToken', { token: '' });
  assert.strictEqual(us.rows[0][6], '토큰버전');
  assert.deepStrictEqual(us.rows[1].slice(0, 6), before[1]);
});

test('사용자 시트 칸 제목이 예상과 다르면 덮어쓰지 않는다', () => {
  const sheets = oldSheets();
  sheets.push(new FakeSheet('사용자', [['아이디', '이름', '비번해시', '솔트', '가입일', '마지막로그인', '메모(손으로 적음)']]));
  const env = makeEnv({ sheets });
  env.call('checkToken', { token: '' });
  assert.strictEqual(sheets[1].rows[0][6], '메모(손으로 적음)');
  assert(!env.props.SETUP_DONE, '설정 완료로 표시하지 않음');
});

test('와인 삭제는 휴지통으로만 — 행은 남고, 목록에서 빠지고, 원래 상태로 되살아난다', () => {
  const env = makeEnv({ sheets: oldSheets() });
  const token = setupUser(env, 'kim', '1234');
  const sheet = env.ss.sheets[0];
  const rowsBefore = sheet.getLastRow();
  let r = env.call('deleteWine', { token, row: 3, expectedName: '샤토 B' });
  assert(r.ok, JSON.stringify(r));
  assert.strictEqual(sheet.getLastRow(), rowsBefore, '행 수 그대로');
  assert.strictEqual(sheet.get(3, 1), '샤토 B', '데이터 그대로');
  const names = env.call('getWines', { token }).wines.map(w => w['와인명']);
  assert.deepStrictEqual(names, ['샤토 A']);
  const del = env.call('getDeletedWines', { token });
  assert.strictEqual(del.length, 1);
  assert.strictEqual(del[0]['삭제전상태'], '마심');
  // 휴지통에 있는 동안엔 마시기·수정 등은 막힌다
  r = env.call('markDrunk', { token, row: 3, info: {}, expectedName: '샤토 B' });
  assert(/삭제된 와인/.test(r.error), JSON.stringify(r));
  r = env.call('restoreWine', { token, row: 3, expectedName: '샤토 B' });
  assert(r.ok && r.status === '마심', JSON.stringify(r));
  assert.strictEqual(env.call('getWines', { token }).wines.length, 2);
  assert.strictEqual(env.call('getDeletedWines', { token }).length, 0);
});

test('남의 와인은 삭제·되살리기 모두 안 된다', () => {
  const env = makeEnv({ sheets: oldSheets() });
  const token = setupUser(env, 'kim', '1234');
  assert(/내 와인이 아니에요/.test(env.call('deleteWine', { token, row: 4 }).error));
  assert(/내 와인이 아니에요/.test(env.call('restoreWine', { token, row: 4 }).error));
});

test('마시기/되돌리기: 그 사이 행이 바뀌었으면 거절하고 아무것도 안 쓴다', () => {
  const env = makeEnv({ sheets: oldSheets() });
  const token = setupUser(env, 'kim', '1234');
  const sheet = env.ss.sheets[0];
  const before = JSON.stringify(sheet.rows);
  let r = env.call('markDrunk', { token, row: 2, info: { '평점': 5 }, expectedName: '샤토 B' });
  assert(/목록이 바뀌었어요/.test(r.error), JSON.stringify(r));
  r = env.call('unmarkDrunk', { token, row: 3, expectedName: '샤토 A' });
  assert(/목록이 바뀌었어요/.test(r.error), JSON.stringify(r));
  assert.strictEqual(JSON.stringify(sheet.rows), before);
  r = env.call('markDrunk', { token, row: 2, info: { '평점': 5 }, expectedName: '샤토 A' });
  assert(r.ok);
  assert.strictEqual(sheet.get(2, 6), '마심');
  // 예전 버전 화면(와인명 안 보냄)도 계속 동작한다
  r = env.call('unmarkDrunk', { token, row: 2 });
  assert(r.ok);
});

test('비밀번호 5번 틀리면 그 뒤로는 1분에 한 번만 시도할 수 있다', () => {
  const env = makeEnv({ sheets: oldSheets() });
  const token = setupUser(env, 'kim', '1234');
  for (let i = 0; i < 4; i++) assert(/맞지 않아요/.test(env.call('enter', { name: 'kim', pw: '0000' }).error));
  assert(/1분에 한 번만/.test(env.call('enter', { name: 'kim', pw: '0000' }).error));
  assert(/초 뒤에 다시/.test(env.call('enter', { name: 'kim', pw: '1234' }).error), '1분 안에는 맞는 비번도 거절');
  assert.strictEqual(env.call('getWines', { token }).wines.length, 2, '이미 로그인된 기기는 그대로 사용');
  // 1분이 지난 것으로 만든다
  const key = Object.keys(env.cache).find(k => k.startsWith('pwfail:'));
  const st = JSON.parse(env.cache[key]); st.t -= 61000; env.cache[key] = JSON.stringify(st);
  assert(/맞지 않아요/.test(env.call('enter', { name: 'kim', pw: '0000' }).error), '1분 뒤 한 번 더 시도 가능');
  assert(/초 뒤에 다시/.test(env.call('enter', { name: 'kim', pw: '1234' }).error), '그 직후는 다시 대기');
  const st2 = JSON.parse(env.cache[key]); st2.t -= 61000; env.cache[key] = JSON.stringify(st2);
  assert(env.call('enter', { name: 'kim', pw: '1234' }).ok, '맞는 비번이면 들어오고');
  assert(!env.cache[key], '실패 기록은 지워진다');
});

test('새 셀러는 초대 코드가 있어야 만든다 (첫 셀러·기존 셀러는 필요 없음)', () => {
  const env = makeEnv({ sheets: oldSheets() });
  assert(env.call('enter', { name: 'kim', pw: '1234' }).ok, '첫 셀러는 코드 없이');
  assert(env.call('enter', { name: 'kim', pw: '1234' }).ok, '기존 셀러 입장은 코드 없이');
  let r = env.call('enter', { name: 'stranger', pw: '1111' });
  assert(r.needInvite && /초대 코드/.test(r.error), JSON.stringify(r));
  r = env.call('enter', { name: 'stranger', pw: '1111', invite: '000000x' });
  assert(r.needInvite && /맞지 않아요/.test(r.error), JSON.stringify(r));
  assert(!env.ctx.findUser_('stranger'), '셀러가 만들어지지 않음');
  const code = env.props.INVITE_CODE;
  assert(/^\d{6}$/.test(code), '6자리 숫자 코드: ' + code);
  r = env.call('enter', { name: 'friend', pw: '2222', invite: code });
  assert(r.ok && r.created, JSON.stringify(r));
});

test('초대 코드를 10번 틀리면 잠시 새 셀러 생성이 멈춘다', () => {
  const env = makeEnv({ sheets: oldSheets() });
  setupUser(env, 'kim', '1234');
  for (let i = 0; i < 10; i++) env.call('enter', { name: 'x' + i, pw: '1111', invite: 'bad' });
  const r = env.call('enter', { name: 'friend', pw: '2222', invite: env.props.INVITE_CODE });
  assert(/여러 번 틀려서/.test(r.error), JSON.stringify(r));
  assert(env.call('enter', { name: 'kim', pw: '1234' }).ok, '기존 셀러 입장은 영향 없음');
});

test('관리자 이름으로는 새 셀러를 못 만들고, 관리자는 스크립트 속성으로 바꿀 수 있다', () => {
  const env = makeEnv({ sheets: oldSheets() });
  setupUser(env, 'kim', '1234');
  const r = env.call('enter', { name: 'DKMK', pw: '9999', invite: env.ctx.inviteCode_() });
  assert(/만들 수 없어요/.test(r.error), JSON.stringify(r));
  const kim = env.call('enter', { name: 'kim', pw: '1234' });
  assert.strictEqual(kim.isAdmin, false);
  assert(/관리자만/.test(env.call('getAdminOverview', { token: kim.token }).error));
  assert(/관리자만/.test(env.call('resetInviteCode', { token: kim.token }).error));
  env.props.ADMIN_ID = 'Kim';
  const kim2 = env.call('enter', { name: 'kim', pw: '1234' });
  assert.strictEqual(kim2.isAdmin, true);
  const ov = env.call('getAdminOverview', { token: kim2.token });
  assert.strictEqual(ov.inviteCode, env.props.INVITE_CODE);
  assert(ov.users.find(u => u.아이디 === 'kim').관리자);
  const old = env.props.INVITE_CODE;
  const rr = env.call('resetInviteCode', { token: kim2.token });
  assert(rr.ok && /^\d{6}$/.test(rr.inviteCode));
  assert.strictEqual(env.props.INVITE_CODE, rr.inviteCode);
  if (rr.inviteCode !== old) assert(/맞지 않아요/.test(env.call('enter', { name: 'newbie', pw: '1111', invite: old }).error), '예전 코드 무효');
});

test('AI 호출은 셀러마다 하루 한도까지만 (한도는 스크립트 속성으로 조절)', () => {
  const env = makeEnv({ sheets: oldSheets() });
  const token = setupUser(env, 'kim', '1234');
  env.props.GEMINI_API_KEY = 'k';
  env.props.AI_DAILY_LIMIT = '2';
  let calls = 0;
  const ai = { candidates: [{ content: { parts: [{ text: JSON.stringify({ '서빙온도': '16°C' }) }] } }] };
  env.ctx.UrlFetchApp.fetch = () => { calls++; return { getResponseCode: () => 200, getContentText: () => JSON.stringify(ai) }; };
  assert(!env.call('suggestWineInfo', { token, row: 2 }).error);
  assert(!env.call('suggestWineInfo', { token, row: 3 }).error);
  const r = env.call('suggestWineInfo', { token, row: 2 });
  assert(/한도\(2회\)/.test(r.error), JSON.stringify(r));
  assert.strictEqual(calls, 2, '한도를 넘으면 AI를 부르지 않음');
  // 다른 셀러는 따로 센다
  const other = setupUser(env, 'lee', '5555');
  assert(!env.call('suggestWineInfo', { token: other, row: 4 }).error);
});

test('난수: Math.random을 쓰지 않고 요청한 길이의 16진수를 만든다', () => {
  const env = makeEnv({ sheets: oldSheets() });
  const M = vm.runInContext('Math', env.ctx);
  const orig = M.random;
  M.random = () => { throw new Error('Math.random 사용'); };
  try {
    const a = env.ctx.randomHex_(16), b = env.ctx.randomHex_(32);
    assert(/^[0-9a-f]{32}$/.test(a) && /^[0-9a-f]{64}$/.test(b));
    assert.notStrictEqual(a, env.ctx.randomHex_(16));
  } finally { M.random = orig; }
});

test('비밀번호를 바꾸면 예전 토큰은 무효, 새 토큰은 유효', () => {
  const env = makeEnv({ sheets: oldSheets() });
  const oldToken = setupUser(env, 'kim', '1234');
  const otherDevice = env.call('enter', { name: 'kim', pw: '1234' }).token;
  const r = env.call('changePassword', { token: oldToken, newPw: '5678' });
  assert(r.ok && r.token, JSON.stringify(r));
  assert.strictEqual(env.call('checkToken', { token: otherDevice }).ok, false);
  assert.strictEqual(env.call('getWines', { token: otherDevice }).error, '로그인이 필요해요');
  assert.strictEqual(env.call('checkToken', { token: r.token }).ok, true);
  assert.strictEqual(env.call('getWines', { token: r.token }).wines.length, 2);
  assert(env.call('enter', { name: 'kim', pw: '5678' }).ok);
  assert(env.call('enter', { name: 'kim', pw: '1234' }).error);
});

test('업데이트 전에 받아 둔 예전 형식(v2) 토큰은 그대로 로그인 유지', () => {
  const env = makeEnv({ sheets: oldSheets() });
  setupUser(env, 'kim', '1234');
  const payload = '2|' + encodeURIComponent('kim') + '|' + (Date.now() + 86400000);
  const v2 = env.ctx.Utilities.base64EncodeWebSafe(payload + '|' + env.ctx.sign_(payload));
  assert.strictEqual(env.call('checkToken', { token: v2 }).ok, true);
  assert.strictEqual(env.call('getWines', { token: v2 }).wines.length, 2);
});

test('쓰기 요청 전에 하루 한 번 자동 백업 (읽기 요청은 백업 안 함)', () => {
  const env = makeEnv({ sheets: oldSheets() });
  const token = setupUser(env, 'kim', '1234');
  const n = env.drive.copies.length;
  env.call('getWines', { token });
  env.call('updateWine', { token, row: 2, data: { '메모': 'x' }, expectedName: '샤토 A' });
  assert.strictEqual(env.drive.copies.length, n, '방금 백업했으면 다시 안 함');
  env.props.LAST_BACKUP_AT = String(Date.now() - 25 * 3600 * 1000);
  env.call('getWines', { token });
  assert.strictEqual(env.drive.copies.length, n, '읽기는 백업 안 함');
  env.call('markDrunk', { token, row: 2, info: {}, expectedName: '샤토 A' });
  assert.strictEqual(env.drive.copies.length, n + 1, '하루 지난 뒤 첫 쓰기 전에 백업');
  assert.strictEqual(JSON.parse(env.drive.copies[n].data)[0].rows[1][5], '보유', '백업은 바꾸기 전 상태');
});

test('백업이 실패해도 일반 쓰기는 진행되고, 오류는 기록되며, 매 요청마다 재시도하지 않는다', () => {
  const env = makeEnv({ sheets: oldSheets() });
  const token = setupUser(env, 'kim', '1234');
  env.drive.failCopy = true;
  env.props.LAST_BACKUP_AT = '0';
  assert(env.call('updateWine', { token, row: 2, data: { '메모': 'a' }, expectedName: '샤토 A' }).ok);
  assert(/용량 부족/.test(env.props.LAST_BACKUP_ERROR));
  const failAt = env.props.LAST_BACKUP_FAIL_AT;
  assert(env.call('updateWine', { token, row: 2, data: { '메모': 'b' }, expectedName: '샤토 A' }).ok);
  assert.strictEqual(env.props.LAST_BACKUP_FAIL_AT, failAt, '1시간 안에는 재시도 안 함');
});

test('계정 삭제: 백업을 못 만들면 아무것도 지우지 않는다', () => {
  const env = makeEnv({ sheets: oldSheets() });
  const admin = setupUser(env, 'dkmk', '0000');
  setupUser(env, 'kim', '1234');
  const before = env.snapshot();
  env.drive.failCopy = true;
  const r = env.call('deleteUserAccount', { token: admin, id: 'kim' });
  assert(/백업을 만들지 못해서/.test(r.error), JSON.stringify(r));
  assert.strictEqual(env.snapshot(), before);
  env.drive.failCopy = false;
  const n = env.drive.copies.length;
  assert(env.call('deleteUserAccount', { token: admin, id: 'kim' }).ok);
  assert.strictEqual(env.drive.copies.length, n + 1);
  assert(JSON.parse(env.drive.copies[n].data)[0].rows.some(r => r[0] === '샤토 A'), '삭제 전 데이터가 백업에 있음');
});

test('오래된 백업 정리: 60개를 넘어도 30일이 안 지난 사본은 안 지운다', () => {
  const env = makeEnv({ sheets: oldSheets() });
  env.call('checkToken', { token: '' });
  const folderId = env.props.BACKUP_FOLDER_ID;
  const old = new Date(Date.now() - 40 * 86400000);
  for (let i = 0; i < 70; i++) {
    const created = i < 5 ? old : new Date(Date.now() - i * 1000);
    env.drive.files['X' + i] = {
      name: '[백업] t' + i, folder: folderId, trashed: false, created,
      getName() { return this.name; }, getDateCreated() { return this.created; }, setTrashed(v) { this.trashed = v; },
    };
  }
  env.ctx.pruneBackups_();
  const trashed = Object.values(env.drive.files).filter(f => f.trashed);
  assert.strictEqual(trashed.length, 5, '40일 지난 5개만 휴지통으로');
  assert(trashed.every(f => f.created === old));
});

test('와인 추가는 새 행 번호를 정확히 돌려주고 기존 행을 덮어쓰지 않는다', () => {
  const env = makeEnv({ sheets: oldSheets() });
  const token = setupUser(env, 'kim', '1234');
  const r = env.call('addWine', { token, data: { '와인명': '새 와인' } });
  assert.strictEqual(r.rowIndex, 5);
  const m = env.call('addWines', { token, list: [{ '와인명': 'C' }, { '와인명': 'D' }] });
  assert.deepStrictEqual(m.rowIndexes, [6, 7]);
  assert.deepStrictEqual(env.ss.sheets[0].rows.slice(1, 4).map(r => r[0]), ['샤토 A', '샤토 B', '남의 와인']);
});

test('AI 정보 채우기: 기다리는 사이 행이 바뀌면 안 쓰고, 수식 칸은 수식 그대로 둔다', () => {
  const env = makeEnv({ sheets: oldSheets() });
  const token = setupUser(env, 'kim', '1234');
  const sheet = env.ss.sheets[0];
  const memoCol = sheet.rows[0].indexOf('메모') + 1 || sheet.rows[0].length + 1;
  if (!sheet.rows[0].includes('메모')) sheet.set(1, memoCol, '메모');
  sheet.set(2, memoCol, '=A2&"!"');
  const ai = { candidates: [{ content: { parts: [{ text: JSON.stringify({ '서빙온도': '16-18°C', '테이스팅노트': '체리' }) }] } }] };
  env.props.GEMINI_API_KEY = 'k';
  // 1) 정상: 빈 칸만 채우고 수식은 유지
  env.ctx.UrlFetchApp.fetch = () => ({ getResponseCode: () => 200, getContentText: () => JSON.stringify(ai) });
  let r = env.call('suggestWineInfo', { token, row: 2 });
  assert.strictEqual(r['서빙온도'], '16-18°C', JSON.stringify(r));
  assert.strictEqual(sheet.getF(2, memoCol), '=A2&"!"', '수식 보존');
  assert.strictEqual(sheet.get(2, 1), '샤토 A');
  // 2) AI를 기다리는 사이 그 행이 다른 와인으로 바뀜
  env.ctx.UrlFetchApp.fetch = () => { sheet.set(3, 1, '바뀐 와인'); return { getResponseCode: () => 200, getContentText: () => JSON.stringify(ai) }; };
  const before = JSON.stringify(sheet.rows[2]);
  r = env.call('suggestWineInfo', { token, row: 3 });
  assert(/목록이 바뀌었어요/.test(r.error), JSON.stringify(r));
  assert.strictEqual(JSON.stringify(sheet.rows[2]), before.replace('샤토 B', '바뀐 와인'), '바뀐 행에 AI 값을 안 씀');
});

test('와인 추천: 마신 와인만 올라가고, 다른 셀러에게 보이며, 와인 시트는 구매가격 빈칸 말고 그대로', () => {
  const env = makeEnv({ sheets: oldSheets() });
  const kim = setupUser(env, 'kim', '1234');
  const lee = setupUser(env, 'lee', '5678');
  const wineSheet = env.ss.sheets[0];
  // 보유 중인 와인·남의 와인·행이 밀린 경우는 거절
  assert(/마신 와인만/.test(env.call('recommendWine', { token: kim, row: 2, comment: 'x', price: '1000', expectedName: '샤토 A' }).error));
  assert(/내 와인이 아니에요/.test(env.call('recommendWine', { token: kim, row: 4, comment: 'x', price: '1000' }).error));
  assert(/새로고침/.test(env.call('recommendWine', { token: kim, row: 3, comment: 'x', price: '1000' }).error), '와인명 확인 필수');
  assert(/목록이 바뀌었어요/.test(env.call('recommendWine', { token: kim, row: 3, comment: 'x', price: '1000', expectedName: '샤토 A' }).error));
  const wineBefore = JSON.parse(JSON.stringify(wineSheet.rows));
  let r = env.call('recommendWine', { token: kim, row: 3, comment: '산뜻해요', price: '38,000원', expectedName: '샤토 B' });
  assert(r.ok && !r.addedTo && !r.again, JSON.stringify(r));
  assert.strictEqual(r.price, '38000');
  const priceCol = wineSheet.rows[0].indexOf('구매가격');
  assert.strictEqual(wineSheet.rows[2][priceCol], '38000', '비어 있던 구매가격은 와인에도 저장');
  wineSheet.rows.forEach((row, i) => row.forEach((v, j) => {
    if (i === 2 && j === priceCol) return;
    assert.deepStrictEqual(v, (wineBefore[i] || [])[j] === undefined ? v : wineBefore[i][j], (i + 1) + '행 ' + (j + 1) + '칸 유지');
  }));
  const list = env.call('getRecommendations', { token: lee });
  assert.strictEqual(list.length, 1);
  assert.strictEqual(list[0]['와인명'], '샤토 B');
  assert.strictEqual(list[0]['추천글'], '산뜻해요');
  assert.strictEqual(list[0]['구매가격'], '38000');
  assert.strictEqual(list[0]['평점'], 4);
  assert.strictEqual(list[0]['추천인이름'], 'kim');
  assert.strictEqual(list[0].mine, false);
  assert.strictEqual(list[0].canCancel, false);
  assert.strictEqual(env.call('getRecommendations', { token: kim })[0].mine, true);
});

test('추천에는 구매가격이 꼭 있어야 하고, 선물받음도 되며, 있던 구매가격은 덮어쓰지 않는다', () => {
  const env = makeEnv({ sheets: oldSheets() });
  const kim = setupUser(env, 'kim', '1234');
  const wineSheet = env.ss.sheets[0];
  const recCount = () => (env.ss.getSheetByName('추천공유') || { getLastRow: () => 1 }).getLastRow() - 1;
  let r = env.call('recommendWine', { token: kim, row: 3, comment: 'x', expectedName: '샤토 B' });
  assert(r.needPrice && /구매가격/.test(r.error), JSON.stringify(r));
  r = env.call('recommendWine', { token: kim, row: 3, comment: 'x', price: '비쌈', expectedName: '샤토 B' });
  assert(r.needPrice, JSON.stringify(r));
  r = env.call('recommendWine', { token: kim, row: 3, comment: 'x', price: '0', expectedName: '샤토 B' });
  assert(r.needPrice, JSON.stringify(r));
  assert.strictEqual(recCount(), 0, '거절되면 아무것도 안 올라감');
  r = env.call('recommendWine', { token: kim, row: 3, comment: 'x', price: '선물 받음', expectedName: '샤토 B' });
  assert(r.ok && r.price === '선물받음', JSON.stringify(r));
  const priceCol = wineSheet.rows[0].indexOf('구매가격') + 1;
  assert.strictEqual(wineSheet.get(3, priceCol), '선물받음');
  // 와인에 이미 구매가격이 있으면 다른 값으로 추천해도 와인 쪽은 그대로
  wineSheet.set(3, priceCol, 50000);
  r = env.call('recommendWine', { token: kim, row: 3, comment: 'y', price: '45000', expectedName: '샤토 B', again: true });
  assert(r.ok && !r.savedPriceToWine, JSON.stringify(r));
  assert.strictEqual(wineSheet.get(3, priceCol), 50000);
  // 예전 화면(가격을 안 보냄)이면 와인에 적힌 구매가격을 쓴다
  r = env.call('recommendWine', { token: kim, row: 3, comment: 'z', expectedName: '샤토 B', again: true });
  assert(r.ok && r.price === '50000', JSON.stringify(r));
});

test('같은 와인을 다시 추천하면 이미 추천했다고 알려주고, 확인하면 덮어쓰지 않고 추가 추천으로 붙는다', () => {
  const env = makeEnv({ sheets: oldSheets() });
  const kim = setupUser(env, 'kim', '1234');
  const lee = setupUser(env, 'lee', '5678');
  const wineSheet = env.ss.sheets[0];
  assert(env.call('recommendWine', { token: kim, row: 3, comment: '처음', price: '30000', expectedName: '샤토 B' }).ok);
  const recSheet = env.ss.getSheetByName('추천공유');
  const firstRow = recSheet.rows[1].slice();
  let r = env.call('recommendWine', { token: kim, row: 3, comment: '두번째', price: '30000', expectedName: '샤토 B' });
  assert(r.alreadyRecommended && /이미 추천한/.test(r.error) && r.count === 1, JSON.stringify(r));
  assert.strictEqual(recSheet.getLastRow(), 2, '확인 전에는 새 줄 없음');
  r = env.call('recommendWine', { token: kim, row: 3, comment: '두번째', price: '30000', expectedName: '샤토 B', again: true });
  assert(r.ok && r.again && r.addedTo, JSON.stringify(r));
  assert.strictEqual(recSheet.getLastRow(), 3);
  assert.deepStrictEqual(recSheet.rows[1], firstRow, '처음 추천은 그대로');
  // 다른 사람이 같은 와인(이름 대소문자·공백만 다름, 같은 빈티지)을 추천하면 같은 묶음
  wineSheet.set(4, 1, ' 샤토  b ');
  env.call('markDrunk', { token: lee, row: 4, info: { '평점': 5 }, expectedName: ' 샤토  b ' });
  wineSheet.set(4, 4, '2020');
  r = env.call('recommendWine', { token: lee, row: 4, comment: '저도요', price: '선물받음', expectedName: ' 샤토  b ' });
  assert(r.ok && r.addedTo && !r.again, JSON.stringify(r));
  const list = env.call('getRecommendations', { token: lee });
  assert.strictEqual(list.length, 3);
  assert.strictEqual(new Set(list.map(x => x['묶음키'])).size, 1, '한 게시글로 묶임');
  assert.deepStrictEqual(list.map(x => x['추천글']).sort(), ['두번째', '저도요', '처음'].sort());
});

test('추천 취소는 행을 지우지 않고, 내 추천만 취소할 수 있다', () => {
  const env = makeEnv({ sheets: oldSheets() });
  const kim = setupUser(env, 'kim', '1234');
  const lee = setupUser(env, 'lee', '5678');
  const rec = env.call('recommendWine', { token: kim, row: 3, comment: '굿', price: '20000', expectedName: '샤토 B' });
  assert(/내 추천이 아니에요/.test(env.call('cancelRecommendation', { token: lee, row: rec.rowIndex, expectedName: '샤토 B' }).error));
  assert(/목록이 바뀌었어요/.test(env.call('cancelRecommendation', { token: kim, row: rec.rowIndex }).error), '와인명 확인 필수');
  assert(/목록이 바뀌었어요/.test(env.call('cancelRecommendation', { token: kim, row: rec.rowIndex, expectedName: '샤토 A' }).error));
  assert(env.call('cancelRecommendation', { token: kim, row: rec.rowIndex, expectedName: '샤토 B' }).ok);
  const recSheet = env.ss.getSheetByName('추천공유');
  assert.strictEqual(recSheet.getLastRow(), 2, '행은 남는다');
  assert.strictEqual(recSheet.get(2, 5), '샤토 B');
  assert.strictEqual(recSheet.get(2, 13), '취소됨');
  assert.strictEqual(env.call('getRecommendations', { token: lee }).length, 0);
  // 취소한 뒤 다시 추천하면 새로 올라간다
  assert(env.call('recommendWine', { token: kim, row: 3, comment: '다시', price: '20000', expectedName: '샤토 B' }).ok);
  assert.strictEqual(env.call('getRecommendations', { token: lee }).length, 1);
});

test('추천한 와인을 휴지통에 넣으면 추천도 숨고, 되살리면 다시 보인다', () => {
  const env = makeEnv({ sheets: oldSheets() });
  const kim = setupUser(env, 'kim', '1234');
  const lee = setupUser(env, 'lee', '5678');
  env.call('recommendWine', { token: kim, row: 3, comment: '굿', price: '20000', expectedName: '샤토 B' });
  env.call('deleteWine', { token: kim, row: 3, expectedName: '샤토 B' });
  assert.strictEqual(env.call('getRecommendations', { token: lee }).length, 0);
  env.call('restoreWine', { token: kim, row: 3, expectedName: '샤토 B' });
  assert.strictEqual(env.call('getRecommendations', { token: lee }).length, 1);
});

test('추천 시트 칸 제목이 예상과 다르면 덮어쓰지 않는다', () => {
  const sheets = oldSheets();
  sheets.push(new FakeSheet('추천공유', [['추천일', '손으로 적은 제목']]));
  const env = makeEnv({ sheets });
  const kim = setupUser(env, 'kim', '1234');
  const r = env.call('getRecommendations', { token: kim });
  assert(/덮어쓰지 않고 멈췄어요/.test(r.error), JSON.stringify(r));
  assert.strictEqual(sheets[1].rows[0][1], '손으로 적은 제목');
});

test('계정 삭제 때는 그 사람의 추천만 지우고 다른 사람 추천은 그대로', () => {
  const env = makeEnv({ sheets: oldSheets() });
  const admin = setupUser(env, 'dkmk', '0000');
  const kim = setupUser(env, 'kim', '1234');
  const lee = setupUser(env, 'lee', '5678');
  env.call('markDrunk', { token: lee, row: 4, info: { '평점': 5 }, expectedName: '남의 와인' });
  env.call('recommendWine', { token: kim, row: 3, comment: 'k', price: '1', expectedName: '샤토 B' });
  env.call('recommendWine', { token: lee, row: 4, comment: 'l', price: '선물받음', expectedName: '남의 와인' });
  assert(env.call('deleteUserAccount', { token: admin, id: 'kim' }).ok);
  const list = env.call('getRecommendations', { token: admin });
  assert.deepStrictEqual(list.map(x => x['와인명']), ['남의 와인']);
  assert.strictEqual(list[0].canCancel, true, '관리자는 내릴 수 있음');
});

test('추천: 다른 셀러의 개인 정보(메모·구매처·와인 행·아이디)는 내려가지 않고, 추천글은 수식으로 실행되지 않는다', () => {
  const env = makeEnv({ sheets: oldSheets() });
  const kim = setupUser(env, 'kim', '1234');
  const lee = setupUser(env, 'lee', '5678');
  const ws = env.ss.sheets[0];
  const h = ws.rows[0];
  const set = (name, v) => { let c = h.indexOf(name); if (c === -1) { h.push(name); c = h.length - 1; } ws.set(3, c + 1, v); };
  set('메모', '비밀 메모'); set('구매처', '동네 와인샵'); set('라벨사진', 'https://evil.example/track.png');
  const r = env.call('recommendWine', { token: kim, row: 3, comment: '=IMPORTXML("https://evil.example","//a")', price: '1000', expectedName: '샤토 B' });
  assert(r.ok, JSON.stringify(r));
  const recSheet = env.ss.getSheetByName('추천공유');
  assert.deepStrictEqual(recSheet.formulas, {}, '추천 시트에 수식이 생기지 않음');
  const x = env.call('getRecommendations', { token: lee })[0];
  const text = JSON.stringify(x);
  assert(!/비밀 메모|동네 와인샵/.test(text), '메모·구매처는 안 내려감');
  assert(!/"kim"/.test(JSON.stringify(Object.assign({}, x, { '추천인이름': '' }))), '아이디는 안 내려감');
  assert.strictEqual(x['와인행'], '', '남의 와인 행 번호는 안 내려감');
  assert.strictEqual(x['라벨사진'], '', '외부 주소 사진은 안 보여줌');
  // lee의 와인 목록에는 kim의 와인이 섞이지 않는다
  assert(env.call('getWines', { token: lee }).wines.every(w => w['소유자'] === 'lee'));
});

test('나도 마셨어요: 누르면 표시되고 다시 누르면 취소, 행은 지우지 않고 와인 시트는 그대로', () => {
  const env = makeEnv({ sheets: oldSheets() });
  const kim = setupUser(env, 'kim', '1234');
  const lee = setupUser(env, 'lee', '5678');
  const rec = env.call('recommendWine', { token: kim, row: 3, comment: '굿', price: '20000', expectedName: '샤토 B' });
  const winesBefore = JSON.stringify(env.ss.sheets[0].rows);
  assert(/목록이 바뀌었어요/.test(env.call('toggleDrankRec', { token: lee, row: rec.rowIndex }).error), '와인명 확인 필수');
  assert(/목록이 바뀌었어요/.test(env.call('toggleDrankRec', { token: lee, row: rec.rowIndex, expectedName: '샤토 A' }).error));
  let r = env.call('toggleDrankRec', { token: lee, row: rec.rowIndex, expectedName: '샤토 B' });
  assert(r.ok && r.drank === true, JSON.stringify(r));
  assert.deepStrictEqual(r['마셨어요'], ['lee']);
  let x = env.call('getRecommendations', { token: kim })[0];
  assert.deepStrictEqual(x['마셨어요'], ['lee']);
  assert.strictEqual(x.drankByMe, false);
  assert.strictEqual(env.call('getRecommendations', { token: lee })[0].drankByMe, true);
  // 다시 누르면 취소 — 행은 남는다
  r = env.call('toggleDrankRec', { token: lee, row: rec.rowIndex, expectedName: '샤토 B' });
  assert(r.ok && r.drank === false && r['마셨어요'].length === 0, JSON.stringify(r));
  const sh = env.ss.getSheetByName('추천마셨어요');
  assert.strictEqual(sh.getLastRow(), 2, '취소해도 행은 남음');
  assert.strictEqual(sh.get(2, 4), '취소됨');
  // 또 누르면 새로 표시
  assert(env.call('toggleDrankRec', { token: lee, row: rec.rowIndex, expectedName: '샤토 B' }).drank);
  assert.strictEqual(sh.getLastRow(), 3);
  assert.strictEqual(JSON.stringify(env.ss.sheets[0].rows), winesBefore, '와인 시트는 그대로');
  // 내려간 추천에는 못 누른다
  env.call('cancelRecommendation', { token: kim, row: rec.rowIndex, expectedName: '샤토 B' });
  assert(/내려간 추천/.test(env.call('toggleDrankRec', { token: lee, row: rec.rowIndex, expectedName: '샤토 B' }).error));
});

test('나도 마셨어요는 같은 와인 게시글(추가 추천 포함) 전체에 하나로 모인다', () => {
  const env = makeEnv({ sheets: oldSheets() });
  const kim = setupUser(env, 'kim', '1234');
  const lee = setupUser(env, 'lee', '5678');
  const a = env.call('recommendWine', { token: kim, row: 3, comment: '1', price: '1', expectedName: '샤토 B' });
  const b = env.call('recommendWine', { token: kim, row: 3, comment: '2', price: '1', expectedName: '샤토 B', again: true });
  env.call('toggleDrankRec', { token: lee, row: a.rowIndex, expectedName: '샤토 B' });
  // 같은 게시글의 다른 줄에서 누르면 취소(중복 표시 안 됨)
  const r = env.call('toggleDrankRec', { token: lee, row: b.rowIndex, expectedName: '샤토 B' });
  assert.strictEqual(r.drank, false, JSON.stringify(r));
});

test('계정 삭제 때 그 사람의 마셨어요 표시도 지운다(백업 후)', () => {
  const env = makeEnv({ sheets: oldSheets() });
  const admin = setupUser(env, 'dkmk', '0000');
  const kim = setupUser(env, 'kim', '1234');
  const lee = setupUser(env, 'lee', '5678');
  const rec = env.call('recommendWine', { token: kim, row: 3, comment: '굿', price: '1', expectedName: '샤토 B' });
  env.call('toggleDrankRec', { token: lee, row: rec.rowIndex, expectedName: '샤토 B' });
  env.call('toggleDrankRec', { token: admin, row: rec.rowIndex, expectedName: '샤토 B' });
  assert(env.call('deleteUserAccount', { token: admin, id: 'lee' }).ok);
  assert.deepStrictEqual(env.call('getRecommendations', { token: kim })[0]['마셨어요'], ['dkmk']);
});

test('스타일 점수 칸이 날짜 서식이어도 1~5 숫자로 내려가고, 시트 값은 그대로', () => {
  const env = makeEnv({ sheets: oldSheets() });
  const token = setupUser(env, 'kim', '1234');
  const sheet = env.ss.sheets[0];
  const headers = sheet.rows[0];
  // 시트가 날짜 서식 칸의 숫자 n을 돌려주는 모습 (instanceof Date가 통하도록 Code.gs 쪽 Date로 만든다)
  const day = n => vm.runInContext('new Date(Date.UTC(1899, 11, ' + (30 + n) + '))', env.ctx);
  const scores = { 당도: 1, 산도: 4, 타닌: 2, 바디감: 3 };
  Object.keys(scores).forEach(k => { sheet.rows[1][headers.indexOf(k)] = day(scores[k]); });
  const before = sheet.rows[1].slice();
  const w = env.call('getWines', { token }).wines.find(x => x['와인명'] === '샤토 A');
  Object.keys(scores).forEach(k => assert.strictEqual(w[k], scores[k], k));
  assert.deepStrictEqual(sheet.rows[1], before, '읽기만 하고 시트 값은 안 바뀜');
});

test('음용 적기: 빈티지 기준 글자로 저장, 다른 칸은 그대로, 빈티지를 고치면 그 칸만 새로 계산', () => {
  const env = makeEnv({ sheets: oldSheets() });
  const token = setupUser(env, 'kim', '1234');
  const sheet = env.ss.sheets[0];
  const H = sheet.rows[0];
  const col = H.indexOf('음용적기');
  assert(col !== -1, '음용적기 컬럼이 맨 끝에 추가됨');
  assert.strictEqual(col, H.length - 1);
  env.props.GEMINI_API_KEY = 'k';
  let ai = { 서빙온도: '16-18°C', 음용시작: 2022, 음용종료: 2030 };
  let prompt = '';
  env.ctx.UrlFetchApp.fetch = (u, o) => { prompt = JSON.parse(o.payload).contents[0].parts[0].text; return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(ai) }] } }] }) }; };
  const before = sheet.rows[1].slice();
  let r = env.call('suggestWineInfo', { token, row: 2 });
  assert(/2018 빈티지/.test(prompt), '빈티지로 물어봄');
  assert.strictEqual(r['음용적기'], '2022~2030 (빈티지 2018 기준)', JSON.stringify(r));
  assert.strictEqual(sheet.get(2, col + 1), '2022~2030 (빈티지 2018 기준)');
  before.forEach((v, i) => { if (v !== '') assert.strictEqual(sheet.rows[1][i], v, H[i] + ' 그대로'); });
  // 빈티지가 같으면 다시 물어도 덮어쓰지 않는다
  ai = { 음용시작: 2040, 음용종료: 2050 };
  env.call('suggestWineInfo', { token, row: 2 });
  assert.strictEqual(sheet.get(2, col + 1), '2022~2030 (빈티지 2018 기준)');
  // 빈티지를 고치면 음용 적기만 새로 계산(서빙온도 같은 다른 값은 그대로)
  sheet.set(2, H.indexOf('빈티지') + 1, '2020');
  ai = { 서빙온도: '바뀌면 안 됨', 음용시작: 2024, 음용종료: 2032 };
  r = env.call('suggestWineInfo', { token, row: 2 });
  assert.strictEqual(sheet.get(2, col + 1), '2024~2032 (빈티지 2020 기준)');
  assert.strictEqual(sheet.get(2, H.indexOf('서빙온도') + 1), '16-18°C');
  // 빈티지가 없거나 엉터리 연도면 저장하지 않는다
  assert.strictEqual(env.ctx.drinkWindowValue_({ 음용시작: 2010, 음용종료: 2020 }, '2018'), '');
  // 빈티지가 없으면 등록한 해 기준 추정으로 저장하고, 빈티지를 넣으면 옛 값으로 본다
  const nv = env.ctx.drinkWindowValue_({ 음용시작: 2026, 음용종료: 2029 }, 'NV', '2026-01-01');
  assert.strictEqual(nv, '2026~2029 (빈티지 없음 기준)');
  assert.strictEqual(env.ctx.drinkWindowMatches_(nv, ''), true);
  assert.strictEqual(env.ctx.drinkWindowMatches_(nv, '2020'), false);
  assert.strictEqual(env.ctx.drinkWindowMatches_('', ''), false);
  assert.strictEqual(env.ctx.drinkWindowValue_({ 음용시작: 2010, 음용종료: 2015 }, 'NV', '2026-01-01'), '');
  // AI를 기다리는 사이 빈티지가 바뀌면 옛 빈티지 기준 값은 쓰지 않는다
  sheet.set(2, col + 1, '');
  ai = { 음용시작: 2024, 음용종료: 2032 };
  env.ctx.UrlFetchApp.fetch = () => { sheet.set(2, H.indexOf('빈티지') + 1, '2015'); return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(ai) }] } }] }) }; };
  env.call('suggestWineInfo', { token, row: 2 });
  assert.strictEqual(sheet.get(2, col + 1), '');
});

test('backfillDrinkWindow: 먼저 백업하고, 보유+빈티지 있는 와인의 음용적기만 채운다', () => {
  const env = makeEnv({ sheets: oldSheets() });
  setupUser(env, 'kim', '1234');
  const sheet = env.ss.sheets[0];
  const H = sheet.rows[0];
  const col = H.indexOf('음용적기');
  env.props.GEMINI_API_KEY = 'k';
  env.ctx.UrlFetchApp.fetch = () => ({ getResponseCode: () => 200, getContentText: () => JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ 음용시작: 2021, 음용종료: 2035 }) }] } }] }) });
  const before = sheet.rows.map(r => r.slice());
  const copies = env.drive.copies.length;
  env.ctx.backfillDrinkWindow();
  assert.strictEqual(env.drive.copies.length, copies + 1, '실행 전 백업');
  assert.strictEqual(sheet.get(2, col + 1), '2021~2035 (빈티지 2018 기준)');
  assert.strictEqual(sheet.get(3, col + 1), '', '마신 와인은 건너뜀');
  before.forEach((row, ri) => row.forEach((v, ci) => { if (ci !== col) assert.strictEqual(sheet.rows[ri][ci], v); }));
});

test('fillDrinkWindows: 내 보유 와인만 한 번에 채우고(빈티지 없어도), 음용적기 말고는 안 건드린다', () => {
  const sheets = oldSheets();
  sheets[0].rows.push(['NV 샴페인', '스파클링', '', '', '프랑스', '', '2026-01-04', '', '', 'kim']);
  sheets[0].rows.push(['바뀔 와인', '레드', '', '2019', '프랑스', '보유', '2026-01-05', '', '', 'kim']);
  const env = makeEnv({ sheets });
  const token = setupUser(env, 'kim', '1234');
  const sheet = env.ss.sheets[0];
  const H = sheet.rows[0];
  const col = H.indexOf('음용적기');
  env.props.GEMINI_API_KEY = 'k';
  env.ctx.SpreadsheetApp.flush = () => {};
  let calls = 0, prompt = '';
  env.ctx.UrlFetchApp.fetch = (u, o) => {
    calls++;
    prompt = JSON.parse(o.payload).contents[0].parts[0].text;
    sheet.set(6, H.indexOf('와인명') + 1, '밀려온 와인'); // AI를 기다리는 사이 행이 바뀜
    const ai = { 결과: [1, 2, 3].map(n => ({ 번호: n, 음용시작: 2025, 음용종료: 2030 })) };
    return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(ai) }] } }] }) };
  };
  const before = sheet.rows.map(r => r.slice());
  const rows = [
    { row: 2, name: '샤토 A' }, { row: 3, name: '샤토 B' }, { row: 4, name: '남의 와인' },
    { row: 5, name: 'NV 샴페인' }, { row: 6, name: '바뀔 와인' }, { row: 2, name: '이름 다름' }, { row: 999, name: 'x' },
  ];
  const r = env.call('fillDrinkWindows', { token, rows });
  assert.deepStrictEqual(r.filled, [
    { row: 2, name: '샤토 A', value: '2025~2030 (빈티지 2018 기준)' },
    { row: 5, name: 'NV 샴페인', value: '2025~2030 (빈티지 없음 기준)' },
  ], JSON.stringify(r));
  assert.strictEqual(calls, 1, '여러 병이어도 AI 호출은 한 번');
  assert(!/남의 와인|샤토 B/.test(prompt));
  before.forEach((row, ri) => row.forEach((v, ci) => {
    if (ri === 5 && H[ci] === '와인명') return;
    if (ci === col && (ri === 1 || ri === 4)) return;
    assert.strictEqual(sheet.rows[ri][ci], v, ri + '행 ' + H[ci]);
  }));
  // 이미 채워졌으면 AI를 다시 부르지 않는다. rows가 없어도 오류가 아니다
  assert.deepStrictEqual(env.call('fillDrinkWindows', { token, rows: rows.slice(0, 1) }).filled, []);
  assert.deepStrictEqual(env.call('fillDrinkWindows', { token }).filled, []);
  assert.strictEqual(calls, 1);
});

console.log(passed + '개 통과' + (process.exitCode ? ' (실패 있음)' : ''));
