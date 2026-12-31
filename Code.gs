/**
 * 와인 셀러 앱 백엔드 — 순수 JSON API.
 *
 * 화면(HTML/CSS/JS)은 이 파일이 서빙하지 않습니다. GitHub Pages에 올라간
 * 정적 페이지(api.js)가 이 API를 fetch()로 호출하는 구조입니다(온그린과 동일).
 * 그래서 이 파일에는 화면 관련 코드가 전혀 없고, doGet/doPost가 action 이름으로
 * 아래 함수들에 요청을 그대로 넘겨주는 라우터 역할만 합니다.
 *
 * 최초 1회 설정:
 * 1) 프로젝트 설정 → 스크립트 속성에 추가
 *    - GEMINI_API_KEY   : Gemini API 무료 키 (https://aistudio.google.com/apikey 에서 발급)
 *    - SHEET_ID         : (B 방식일 때만) 와인리스트 스프레드시트 ID
 * 2) 배포 → 웹 앱. 첫 요청 때 컬럼 설정이 자동으로 끝납니다.
 *    코드를 고친 뒤에는 [배포 관리] → 연필(수정) → 버전: 새 버전 → 배포
 *    (이렇게 해야 주소가 그대로 유지됩니다. [새 배포]를 누르면 주소가 바뀝니다)
 * 3) 배포 후 나온 웹 앱 URL을 api.js의 API.URL에 붙여넣습니다.
 *
 * 웹 앱 배포 설정: 실행 계정 "나", 액세스 "모든 사용자" (그래야 GitHub Pages에서
 * 로그인 없이 fetch가 통과합니다 — 로그인은 이 앱 자체의 셀러 이름/비번이 대신합니다).
 *
 * 셀러(계정):
 *  - 첫 화면에서 이름과 비밀번호(4자리 숫자)만 넣습니다. 처음 보는 이름이면 셀러를
 *    새로 만들고, 이미 있는 이름이면 비번을 확인하고 그 셀러로 들어갑니다.
 *  - 그래서 같은 이름·비번을 아는 사람끼리 셀러 하나를 같이 씁니다(부부 공유).
 *  - 셀러가 다르면 서로의 와인이 보이지 않습니다(소유자 컬럼으로 분리).
 *  - 맨 처음 만든 셀러가 기존에 쌓여 있던(소유자 없는) 와인을 넘겨받습니다.
 *  - 비번은 솔트 + SHA-256 반복 해시로 저장하며, 원문은 어디에도 남지 않습니다.
 */

var NEW_COLUMNS = ['어울리는잔', '서빙방법', '와인배경', '평점', '한줄평', '함께한음식', '라벨사진', '소유자',
  '서빙온도', '에어링시간', '완벽한잔', '완벽한잔별점', '내잔추천', '내잔추천별점', '추천페어링별점', '재구매의향',
  '베스트페어링', '베스트페어링별점', '정보갱신일', '당도', '산도', '타닌', '바디감', '구매처', '구매가격', '테이스팅노트',
  '삭제일', '삭제전상태', '음용적기'];
// 와인을 지워도 행은 남기고 상태만 이 값으로 바꾼다(휴지통) — 설정에서 언제든 되살릴 수 있다
var DELETED_STATUS = '삭제됨';
var PHOTO_FOLDER_NAME = '와인라벨사진';

/* ===================== API 라우터 ===================== */

/**
 * 읽기 요청. 쿼리스트링만 쓰는 "단순 요청"이라 브라우저가 프리플라이트를 안 붙인다.
 * 예: ?action=getWines&token=...
 */
function doGet(e) {
  return route_((e && e.parameter) || {});
}

/**
 * 쓰기 요청(또는 사진처럼 큰 데이터). Content-Type을 text/plain으로 보내야
 * "단순 요청"으로 취급돼 프리플라이트가 안 붙는다 — 그래서 본문은 JSON 문자열이지만
 * 여기서 직접 JSON.parse 한다.
 */
function doPost(e) {
  var body = {};
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ error: '요청 형식이 잘못됐어요' });
  }
  return route_(body);
}

function route_(params) {
  ensureSetup_();
  var action = params.action;
  try {
    // 데이터를 바꾸는 요청이면 바꾸기 전에 (하루 한 번) 시트 전체 사본을 남긴다. 실패해도 예외를 던지지 않는다.
    if (WRITE_ACTIONS[action]) ensureRecentBackup_();
    return json_(dispatch_(action, params));
  } catch (err) {
    return json_({ error: err.message || String(err) });
  }
}

function dispatch_(action, p) {
  var token = p.token;
  switch (action) {
    case 'enter':            return enter(p.name, p.pw, p.invite);
    case 'resetInviteCode':  return resetInviteCode(token);
    case 'checkToken':       return checkToken(token);
    case 'changePassword':   return changePassword(token, p.newPw);
    case 'getWines':         return getWines(token);
    case 'addWine':          return addWine(token, p.data, p.photo);
    case 'addWines':         return addWines(token, p.list);
    case 'updateWine':       return updateWine(token, p.row, p.data, p.photo, p.expectedName);
    case 'deleteWine':       return deleteWine(token, p.row, p.expectedName);
    case 'restoreWine':      return restoreWine(token, p.row, p.expectedName);
    case 'getDeletedWines':  return getDeletedWines(token);
    case 'markDrunk':        return markDrunk(token, p.row, p.info, p.expectedName);
    case 'unmarkDrunk':      return unmarkDrunk(token, p.row, p.expectedName);
    case 'recognizeLabel':   return recognizeLabel(token, p.photo);
    case 'recognizeCellar':  return recognizeCellar(token, p.photo);
    case 'recommendByFood':  return recommendByFood(token, p.food);
    case 'recommendFoodRequired': return recommendFoodRequired(token);
    case 'getAdminOverview': return getAdminOverview(token);
    case 'deleteUserAccount': return deleteUserAccount(token, p.id);
    case 'getGlasses':       return getGlasses(token);
    case 'addGlass':         return addGlass(token, p.name);
    case 'deleteGlass':      return deleteGlass(token, p.row);
    case 'suggestWineInfo':  return suggestWineInfo(token, p.row);
    case 'fillDrinkWindows': return fillDrinkWindows(token, p.rows);
    case 'getRecommendations':   return getRecommendations(token);
    case 'recommendWine':        return recommendWine(token, p.row, p.comment, p.expectedName, p.price, p.again);
    case 'cancelRecommendation': return cancelRecommendation(token, p.row, p.expectedName);
    case 'toggleDrankRec':       return toggleDrankRec(token, p.row, p.expectedName);
    default: throw new Error('알 수 없는 요청이에요: ' + action);
  }
}

/** Apps Script 웹 앱은 커스텀 CORS 헤더를 못 붙이지만, 이 방식의 응답은 자동으로 허용된다. */
function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/* ===================== 설정 ===================== */

/** 최초 1회: 새 컬럼 헤더를 시트 끝에 추가 (기존 데이터는 건드리지 않음) */
function setupColumns() {
  var sheet = getSheet_();
  var headers = getHeaders_();
  var lastCol = sheet.getLastColumn();
  NEW_COLUMNS.forEach(function (name) {
    if (headers.indexOf(name) === -1) {
      lastCol += 1;
      sheet.getRange(1, lastCol).setValue(name);
    }
  });
  setupUserColumns_();
}

/**
 * 사용자 시트는 칸 순서(USER_COLUMNS)로 읽고 쓴다. 새 칸이 생기면 비어 있는 제목 칸에만
 * 이름을 적는다 — 그 자리에 이미 다른 제목이 있으면 덮어쓰지 않고 멈춘다(데이터 보호).
 */
function setupUserColumns_() {
  var sh = userSheet_();
  var cur = sh.getRange(1, 1, 1, USER_COLUMNS.length).getValues()[0];
  USER_COLUMNS.forEach(function (name, i) {
    var have = String(cur[i] || '').trim();
    if (have === name) return;
    if (have) throw new Error('사용자 시트 ' + (i + 1) + '번째 칸 제목이 "' + have + '"예요("' + name + '"이어야 해요). 덮어쓰지 않고 멈췄어요');
    sh.getRange(1, i + 1).setValue(name);
  });
}

/** 지금 코드가 기대하는 컬럼 목록의 지문. NEW_COLUMNS가 바뀌면 이 값도 바뀐다. */
function columnsFingerprint_() {
  return NEW_COLUMNS.join('|') + '#' + USER_COLUMNS.join('|');
}

var SETUP_RETRY_MS = 10 * 60 * 1000; // 자동 설정이 실패하면 10분 동안은 매 요청마다 다시 시도하지 않는다

/**
 * 첫 요청 때 컬럼 설정을 알아서 끝낸다.
 * SETUP_DONE에 "완료" 표시가 아니라 그때 맞춰둔 컬럼 목록의 지문을 저장한다 —
 * 그래서 나중에 새 컬럼이 추가된 코드를 배포하면 지문이 달라져 자동으로 한 번 더
 * 맞춘다. (예전에는 '1'만 저장해서, 새 컬럼을 추가해도 setup()을 손으로 다시
 * 돌리기 전까지는 컬럼이 안 생겼고, 그 컬럼에 쓰는 기능이 조용히 실패했다.)
 */
function ensureSetup_() {
  var props = PropertiesService.getScriptProperties();
  var want = columnsFingerprint_();
  if (props.getProperty('SETUP_DONE') === want) return;
  if (Date.now() - Number(props.getProperty('SETUP_FAIL_AT') || 0) < SETUP_RETRY_MS) return;
  // 배포 직후 요청 여러 개가 동시에 들어와도 한 번만 맞춘다(예전엔 동시에 컬럼을 두 번 붙일 수 있었다)
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return;
  try {
    if (props.getProperty('SETUP_DONE') === want) return;
    // 새 버전 코드가 시트를 처음 건드리기 직전 상태를 버전마다 한 번 남겨 둔다.
    // 컬럼 맞추기는 빈 칸에 제목만 적는 작업이라, 백업이 실패해도 기존 데이터는 안전하다.
    if (props.getProperty('BACKUP_BEFORE_SETUP') !== want && backupIfOlderThan_(0, '업데이트 전')) {
      props.setProperty('BACKUP_BEFORE_SETUP', want);
    }
    setupColumns();
    props.setProperty('SETUP_DONE', want);
    props.deleteProperty('SETUP_FAIL_AT');
  } catch (err) {
    // 설정이 실패해도 API는 계속 동작하게 둔다. 원인은 checkSetup으로 확인.
    props.setProperty('SETUP_FAIL_AT', String(Date.now()));
    Logger.log('자동 설정 실패: ' + err.message);
  } finally {
    lock.releaseLock();
  }
}

/** 수동으로 다시 설정하고 싶을 때 (자동 설정이 실패했을 때 등) */
function setup() {
  backupNow_('setup 실행 전');
  setupColumns();
  PropertiesService.getScriptProperties().setProperty('SETUP_DONE', columnsFingerprint_());
  Logger.log('설정 완료. [배포 관리] → 연필(수정) → 버전: 새 버전 → 배포 를 해주세요.');
}

/** 설정이 제대로 됐는지 점검한다. 에디터에서 실행하고 실행 로그를 보면 된다. */
function checkSetup() {
  var lines = [];
  var sheetId = prop_('SHEET_ID');
  var gem = prop_('GEMINI_API_KEY');

  if (!gem) {
    lines.push('GEMINI_API_KEY  : 없음 (사진 인식/AI 추천만 못 씀)');
  } else {
    try {
      callGemini_([{ text: '{"ok":true} 라고만 답하세요.' }]);
      lines.push('GEMINI_API_KEY  : 설정됨, 정상 동작 확인');
    } catch (err) {
      lines.push('GEMINI_API_KEY  : ❌ ' + err.message);
    }
  }
  lines.push('SHEET_ID        : ' + (sheetId ? sheetId : '없음 (시트에 붙인 방식이면 정상)'));

  try {
    var sheet = getSheet_();
    lines.push('시트 연결       : OK — "' + sheet.getName() + '", ' + (sheet.getLastRow() - 1) + '행');
    var headers = getHeaders_();
    var missing = NEW_COLUMNS.filter(function (c) { return headers.indexOf(c) === -1; });
    lines.push('신규 컬럼       : ' + (missing.length ? '❌ 없음 → ' + missing.join(', ') + ' (setup 실행 필요)' : 'OK'));
  } catch (err) {
    lines.push('시트 연결       : ❌ ' + err.message);
  }

  var lastBackupAt = Number(prop_('LAST_BACKUP_AT') || 0);
  var tz = Session.getScriptTimeZone() || 'Asia/Seoul';
  lines.push('마지막 백업     : ' + (lastBackupAt
    ? Utilities.formatDate(new Date(lastBackupAt), tz, 'yyyy-MM-dd HH:mm') + ' — ' + prop_('LAST_BACKUP_NAME')
    : '아직 없음 (backupNow를 실행하면 바로 만들어요)'));
  if (prop_('LAST_BACKUP_ERROR')) lines.push('백업 오류       : ❌ ' + prop_('LAST_BACKUP_ERROR'));

  try {
    lines.push('웹 앱 주소      : ' + (ScriptApp.getService().getUrl() || '아직 배포 안 됨'));
  } catch (err) {
    lines.push('웹 앱 주소      : 아직 배포 안 됨');
  }

  var out = lines.join('\n');
  Logger.log(out);
  return out;
}

/* ===================== 백업 =====================
 * 데이터가 날아가지 않도록, 시트를 바꾸기 전에 스프레드시트 전체 사본을 드라이브의
 * BACKUP_FOLDER_NAME 폴더에 만들어 둔다.
 *  - 데이터를 바꾸는 요청(WRITE_ACTIONS)이 오면, 마지막 백업이 하루 넘게 지났을 때 한 번
 *  - 새 버전 코드가 배포돼 컬럼을 맞추기 직전(ensureSetup_) — 버전마다 한 번
 *  - 관리자가 계정을 지우기 직전(deleteUserAccount) — 백업이 실패하면 지우지 않는다
 *  - setup()·backfill 함수를 실행하기 직전, 그리고 편집기에서 backupNow()를 직접 실행할 때
 * 사본은 공유 설정을 바꾸지 않아서 소유자만 볼 수 있다.
 * 오래된 사본은 "최근 BACKUP_KEEP개보다 오래됐고 BACKUP_MIN_AGE_DAYS일도 지난 것"만
 * 드라이브 휴지통으로 보낸다(휴지통에서도 30일은 꺼낼 수 있다).
 * 복구: 드라이브에서 사본을 열어 필요한 행을 원본에 복사해 붙인다. 사본을 통째로 원본
 * 대신 쓰려면 스크립트 속성 SHEET_ID를 그 사본의 ID로 바꾼다.
 */
var BACKUP_FOLDER_NAME = '와인셀러_백업';
var BACKUP_PREFIX = '[백업] ';
var BACKUP_KEEP = 60;
var BACKUP_MIN_AGE_DAYS = 30;
var BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
var BACKUP_RETRY_MS = 60 * 60 * 1000; // 실패하면 1시간 동안은 다시 시도하지 않는다(매 요청이 느려지지 않게)

var WRITE_ACTIONS = {
  addWine: true, addWines: true, updateWine: true, deleteWine: true, restoreWine: true,
  markDrunk: true, unmarkDrunk: true, changePassword: true,
  addGlass: true, deleteGlass: true, suggestWineInfo: true, fillDrinkWindows: true,
  recommendWine: true, cancelRecommendation: true, toggleDrankRec: true
};

/** 편집기에서 직접 실행하는 수동 백업 */
function backupNow() {
  var r = backupNow_('수동');
  Logger.log('백업 완료: ' + r.name);
  return r.name;
}

function backupFolder_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('BACKUP_FOLDER_ID');
  if (id) {
    try { return DriveApp.getFolderById(id); } catch (err) { /* 폴더가 지워졌으면 아래에서 새로 찾는다 */ }
  }
  var folders = DriveApp.getFoldersByName(BACKUP_FOLDER_NAME);
  var folder = folders.hasNext() ? folders.next() : DriveApp.createFolder(BACKUP_FOLDER_NAME);
  props.setProperty('BACKUP_FOLDER_ID', folder.getId());
  return folder;
}

/** 지금 바로 사본을 만든다. 실패하면 예외를 던진다(지우기 전 백업처럼 꼭 필요한 곳에서 쓰려고). */
function backupNow_(reason) {
  var ss = getSS_();
  var tz = Session.getScriptTimeZone() || 'Asia/Seoul';
  var name = BACKUP_PREFIX + ss.getName() + ' ' + Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm:ss') +
    (reason ? ' (' + reason + ')' : '');
  var copy = DriveApp.getFileById(ss.getId()).makeCopy(name, backupFolder_());
  var props = PropertiesService.getScriptProperties();
  props.setProperties({ LAST_BACKUP_AT: String(Date.now()), LAST_BACKUP_NAME: name, LAST_BACKUP_ID: copy.getId() });
  props.deleteProperty('LAST_BACKUP_ERROR');
  props.deleteProperty('LAST_BACKUP_FAIL_AT');
  try { pruneBackups_(); } catch (err) { Logger.log('오래된 백업 정리 실패: ' + err.message); }
  return { name: name, id: copy.getId() };
}

/** 마지막 백업이 maxAgeMs보다 오래됐으면 만든다. 예외를 던지지 않고, 만들었으면 true. */
function backupIfOlderThan_(maxAgeMs, reason) {
  var props = PropertiesService.getScriptProperties();
  var now = Date.now();
  if (now - Number(props.getProperty('LAST_BACKUP_AT') || 0) < maxAgeMs) return false;
  if (now - Number(props.getProperty('LAST_BACKUP_FAIL_AT') || 0) < BACKUP_RETRY_MS) return false;
  try {
    backupNow_(reason);
    return true;
  } catch (err) {
    props.setProperties({ LAST_BACKUP_FAIL_AT: String(now), LAST_BACKUP_ERROR: String(err.message || err).slice(0, 500) });
    Logger.log('백업 실패: ' + (err.message || err));
    return false;
  }
}

/** 쓰기 요청 앞에서 부른다. 대부분은 속성 두 개만 읽고 바로 끝난다. */
function ensureRecentBackup_() {
  var now = Date.now();
  if (now - Number(prop_('LAST_BACKUP_AT') || 0) < BACKUP_INTERVAL_MS) return;
  if (now - Number(prop_('LAST_BACKUP_FAIL_AT') || 0) < BACKUP_RETRY_MS) return;
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return;
  try {
    backupIfOlderThan_(BACKUP_INTERVAL_MS, '자동'); // 잠금을 기다리는 사이 다른 요청이 만들었으면 건너뛴다
  } finally {
    lock.releaseLock();
  }
}

function pruneBackups_() {
  var files = backupFolder_().getFiles();
  var list = [];
  while (files.hasNext()) {
    var f = files.next();
    if (f.getName().indexOf(BACKUP_PREFIX) === 0) list.push(f);
  }
  if (list.length <= BACKUP_KEEP) return;
  list.sort(function (a, b) { return b.getDateCreated().getTime() - a.getDateCreated().getTime(); });
  var cutoff = Date.now() - BACKUP_MIN_AGE_DAYS * 24 * 60 * 60 * 1000;
  list.slice(BACKUP_KEEP).forEach(function (f) {
    if (f.getDateCreated().getTime() < cutoff) f.setTrashed(true);
  });
}

/**
 * 일회성 정리 함수. Apps Script 편집기에서 함수 선택 → 이 함수 고르고 실행하면 된다
 * (setup()/checkSetup()과 같은 방식 — 앱에는 이 기능을 위한 버튼을 따로 안 만들었다).
 *
 * "한국페어링"(제안 페어링 음식) 프롬프트를 배달 음식 위주로 바꾼 뒤에도, 이미
 * 값이 채워져 있던 기존 와인들은 자동으로 안 바뀐다 — suggestWineInfo가 이미 값이
 * 있는 필드는 절대 덮어쓰지 않는 구조라서다(불필요한 재질문을 막으려는 설계인데,
 * 지금은 그게 오히려 걸림돌이 된 상황). 이 함수는 그 규칙을 무시하고 "추천 페어링"이
 * 이미 채워진 모든 와인(보유+마심 둘 다 — 마신 와인 상세에도 이 정보가 그대로 보이므로)의
 * 베스트페어링/한국페어링만 새 기준으로 다시 받아온다. 원래 비어 있던 와인은 건드리지
 * 않는다(평소 자동완성이 알아서 채운다). 다른 필드(품종·서빙온도·가격 등)는 이미 맞게
 * 채워져 있으니 다시 안 물어봐서 AI 호출을 최소로 줄인다.
 *
 * 실행 로그(보기: 실행 → 실행 로그)에 몇 병을 처리·건너뜀·실패했는지 남는다.
 * 한 번 돌리고 나면 이 함수는 지워도 되고 남겨둬도 상관없다(다시 실행해도 안전 —
 * 그냥 다시 한번 새로 받아올 뿐이다).
 */
function backfillKoreaPairing() {
  backupNow_('backfillKoreaPairing 실행 전'); // 이미 있는 값을 덮어쓰는 함수라 먼저 사본을 남긴다
  var sheet = getSheet_();
  var headers = getHeaders_();
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) { Logger.log('와인이 없어요'); return; }

  var col = {
    이름: headers.indexOf('와인명'), 종류: headers.indexOf('종류'), 품종: headers.indexOf('품종'),
    생산지: headers.indexOf('생산지/국가'), 빈티지: headers.indexOf('빈티지'),
    베스트: headers.indexOf('베스트페어링'), 베스트별점: headers.indexOf('베스트페어링별점'),
    한국: headers.indexOf('추천 페어링'), 한국별점: headers.indexOf('추천페어링별점')
  };
  if (col.한국 === -1) { Logger.log('"추천 페어링" 컬럼이 없어요 — 먼저 setup()을 실행해주세요.'); return; }

  var values = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
  var done = 0, skipped = 0, failed = 0;
  for (var i = 0; i < values.length; i++) {
    var row = values[i];
    if (!row[col.한국]) { skipped++; continue; } // 원래 비어 있던 건 평소 자동완성이 알아서 채운다

    try {
      var result = requestFoodPairing_({
        와인명: row[col.이름], 종류: row[col.종류], 품종: row[col.품종],
        생산지: row[col.생산지], 빈티지: row[col.빈티지]
      });
      var r = i + 2;
      if (result['베스트페어링'] && result['베스트페어링']['내용']) {
        sheet.getRange(r, col.베스트 + 1).setValue(result['베스트페어링']['내용']);
        sheet.getRange(r, col.베스트별점 + 1).setValue(result['베스트페어링']['별점'] || '');
      }
      if (result['한국페어링'] && result['한국페어링']['내용']) {
        sheet.getRange(r, col.한국 + 1).setValue(result['한국페어링']['내용']);
        sheet.getRange(r, col.한국별점 + 1).setValue(result['한국페어링']['별점'] || '');
      }
      done++;
    } catch (e) {
      failed++;
      Logger.log('실패: ' + row[col.이름] + ' — ' + e.message);
    }
    Utilities.sleep(300); // 요청이 한꺼번에 몰리지 않게 살짝 간격을 둔다
  }
  Logger.log('완료: ' + done + '병 갱신, ' + skipped + '병 건너뜀(원래 비어있었음), ' + failed + '병 실패');
}

/** backfillKoreaPairing 전용 — 다른 필드는 안 건드리고 음식 추천 두 가지만 다시 받아온다. */
function requestFoodPairing_(wine) {
  var prompt = '너는 소믈리에다. 아래 와인에 어울리는 음식을 두 가지로 나눠서 추천해라.\n' +
    JSON.stringify(wine) + '\n\n' +
    '"베스트페어링"에는 구하기 쉬운지와 무관하게 이 와인에 정말 이상적으로 어울리는 음식을 2~4가지 적어라. ' +
    '"한국페어링"에는 한국에서 흔히 배달시켜 먹거나 사 먹는 음식(예: 햄버거, 보쌈, 족발, 피자, 치킨 등)을 ' +
    '적극적으로 후보에 넣어서 2~4가지를 적어라 — 완벽한 정통 페어링이 아니어도 이 와인과 그럭저럭 잘 어울리면 ' +
    '추천해도 된다(정말 안 어울리면 빼라). 편하고 흔하다고 별점을 후하게 주지는 말고, 실제로 어울리는 만큼만 ' +
    '정직하게 매겨라 — 3~4점짜리 추천이어도 괜찮다. 두 목록이 겹쳐도 되고, 한국페어링이 곧 베스트인 경우도 있다. ' +
    '정말 완벽하게 어울릴 때만 5점을 주고, 자신 없으면 4점 이하로 줘라.\n\n' +
    '아래 JSON으로만 답해라.\n' +
    '{"베스트페어링":{"내용":"...","별점":1~5}, "한국페어링":{"내용":"...","별점":1~5}}';
  var result = callGemini_([{ text: prompt }]);
  if (!result) throw new Error('추천을 만들지 못했어요');
  return result;
}

/**
 * 일회성 정리 함수. Apps Script 편집기에서 함수 선택 → 이 함수 고르고 실행하면 된다
 * (setup()/backfillKoreaPairing()과 같은 방식 — 앱에는 이 기능을 위한 버튼을 따로 안 만들었다).
 *
 * 스타일 차트(당도·산도·타닌·바디감) 컬럼은 새로 생긴 거라 기존 와인은 전부 비어
 * 있다. 평소엔 상세를 열거나 "보유 와인 정보 한번에 채우기"를 눌러야 채워지는데,
 * 마신 와인은 그 버튼 대상이 아니라서(비운 병에 서빙·페어링 정보를 다시 물어볼
 * 필요가 없어서 일부러 뺐다) 마신 와인은 하나하나 열어봐야만 채워진다. 이 함수는
 * 보유·마심 가리지 않고 스타일 네 값이 비어 있는 모든 와인에 한 번씩 돌아서 채운다
 * (다른 필드는 안 건드리고 딱 이 네 개만 가볍게 물어봐서 AI 호출을 최소로 줄인다).
 *
 * 실행 로그(보기 → 실행 로그)에 몇 병을 채우고 실패했는지 남는다. 다시 실행해도
 * 안전하다 — 이미 값이 있는 와인은 건너뛴다.
 */
function backfillWineStyle() {
  backupNow_('backfillWineStyle 실행 전');
  var sheet = getSheet_();
  var headers = getHeaders_();
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) { Logger.log('와인이 없어요'); return; }

  var col = {
    이름: headers.indexOf('와인명'), 종류: headers.indexOf('종류'), 품종: headers.indexOf('품종'),
    생산지: headers.indexOf('생산지/국가'), 빈티지: headers.indexOf('빈티지'),
    당도: headers.indexOf('당도'), 산도: headers.indexOf('산도'),
    타닌: headers.indexOf('타닌'), 바디감: headers.indexOf('바디감')
  };
  if (col.당도 === -1) { Logger.log('"당도" 컬럼이 없어요 — 먼저 setup()을 실행해주세요.'); return; }

  var values = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
  var done = 0, skipped = 0, failed = 0;
  for (var i = 0; i < values.length; i++) {
    var row = values[i];
    if (row[col.당도] && row[col.산도] && row[col.타닌] && row[col.바디감]) { skipped++; continue; }

    try {
      var result = requestWineStyle_({
        와인명: row[col.이름], 종류: row[col.종류], 품종: row[col.품종],
        생산지: row[col.생산지], 빈티지: row[col.빈티지]
      });
      var r = i + 2;
      // 요청 도중 다른 곳에서 값이 채워졌을 수 있으니 다시 읽어서 확인 후, 여전히
      // 비어 있는 것만 쓴다 (suggestWineInfo와 같은 원칙).
      var fresh = sheet.getRange(r, 1, 1, headers.length).getValues()[0];
      if (!fresh[col.당도] && result['당도']) sheet.getRange(r, col.당도 + 1).setValue(result['당도']);
      if (!fresh[col.산도] && result['산도']) sheet.getRange(r, col.산도 + 1).setValue(result['산도']);
      if (!fresh[col.타닌] && result['타닌']) sheet.getRange(r, col.타닌 + 1).setValue(result['타닌']);
      if (!fresh[col.바디감] && result['바디감']) sheet.getRange(r, col.바디감 + 1).setValue(result['바디감']);
      done++;
    } catch (e) {
      failed++;
      Logger.log('실패: ' + row[col.이름] + ' — ' + e.message);
    }
    Utilities.sleep(300); // 요청이 한꺼번에 몰리지 않게 살짝 간격을 둔다
  }
  Logger.log('완료: ' + done + '병 채움, ' + skipped + '병 건너뜀(이미 있었음), ' + failed + '병 실패');
}

/** backfillWineStyle 전용 — 스타일 네 값만 가볍게 물어본다. */
function requestWineStyle_(wine) {
  var prompt = '너는 소믈리에다. 아래 와인의 맛 스타일을 평가해라.\n' +
    JSON.stringify(wine) + '\n\n' +
    '"당도"/"산도"/"타닌"/"바디감"에 이 와인의 맛 스타일을 1~5 숫자로 매겨라(잘 모르는 와인이어도 종류·품종· ' +
    '생산지로 미루어 그 스타일의 일반적인 특성을 추정해라 — 절대 빈 값으로 남기지 마라). ' +
    '"당도"는 1=아주 드라이 ~ 5=아주 달콤, "산도"는 1=밋밋함 ~ 5=톡 쏘는 신맛, ' +
    '"타닌"은 1=부드러움 ~ 5=떫음(화이트·로제·스파클링처럼 타닌이 거의 없는 와인은 1~2로 낮게), ' +
    '"바디감"은 1=가벼움 ~ 5=묵직함으로 매겨라.\n\n' +
    '아래 JSON으로만 답해라.\n' +
    '{"당도":1~5, "산도":1~5, "타닌":1~5, "바디감":1~5}';
  var result = callGemini_([{ text: prompt }]);
  if (!result) throw new Error('스타일 평가를 만들지 못했어요');
  return {
    당도: parseInt(result['당도'], 10) || '',
    산도: parseInt(result['산도'], 10) || '',
    타닌: parseInt(result['타닌'], 10) || '',
    바디감: parseInt(result['바디감'], 10) || ''
  };
}

/* ===================== 음용 적기(빈티지 기준 마시기 좋은 시기) ===================== */

/** 빈티지 칸에서 네 자리 연도를 꺼낸다("2019", 2019, "2019년" 모두 OK). NV·빈칸이면 0. */
function vintageYear_(v) {
  var m = /(19|20)\d{2}/.exec(String(v == null ? '' : v));
  return m ? parseInt(m[0], 10) : 0;
}

/**
 * 시트에는 "2028~2035 (빈티지 2019 기준)" 같은 글자 하나로 저장한다.
 *  - 연도만 숫자로 넣으면 칸이 날짜 서식일 때 엉뚱한 날짜로 바뀐다(스타일 점수 "1899/5" 문제).
 *  - 어떤 빈티지로 계산했는지 같이 남겨서, 빈티지를 고치면 옛 값이 틀렸다는 걸 알 수 있다.
 */
function drinkWindowValue_(result, vintage, addedDate) {
  if (!result) return '';
  var vy = vintageYear_(vintage);
  var from = parseInt(result['음용시작'], 10) || 0;
  var to = parseInt(result['음용종료'], 10) || 0;
  if (!from || !to) return '';
  if (from > to) { var t = from; from = to; to = t; }
  if (!vy) {
    // 빈티지가 없는 와인(NV·미입력)은 셀러에 넣은 해를 기준으로 추정한 값이다
    var base = drinkBaseYear_(addedDate);
    if (from < base - 20 || to < base || to > base + 50) return '';
    return from + '~' + to + ' (' + NO_VINTAGE_MARK + ')';
  }
  // 빈티지보다 앞서거나 터무니없이 먼 값은 AI가 헛짚은 것이라 버린다
  if (from < vy || to > vy + 80) return '';
  return from + '~' + to + ' (빈티지 ' + vy + ' 기준)';
}

var NO_VINTAGE_MARK = '빈티지 없음 기준';

/** 빈티지가 없는 와인의 기준 연도: 등록일의 해, 없으면 올해 */
function drinkBaseYear_(addedDate) {
  return vintageYear_(addedDate) || parseInt(todayStr_().slice(0, 4), 10);
}

/** 저장된 음용 적기가 지금 빈티지로 계산한 값인지 (빈티지가 없으면 "없음 기준"으로 계산한 값인지) */
function drinkWindowMatches_(stored, vintage) {
  var text = String(stored || '');
  var vy = vintageYear_(vintage);
  if (!vy) return text.indexOf(NO_VINTAGE_MARK) !== -1;
  var m = /빈티지 (\d{4}) 기준/.exec(text);
  return !!m && parseInt(m[1], 10) === vy;
}

/** 음용 적기를 정하는 공통 기준. 한 병씩 물을 때와 여러 병을 한 번에 물을 때 같이 쓴다. */
var DRINK_WINDOW_RULES = '생산자·등급·품종·그 해 작황으로 미루어, 숙성이 충분히 돼서 맛이 열리기 시작하는 해를 "음용시작", ' +
  '절정이 지나 맛이 꺾이기 시작하기 전 마지막 해를 "음용종료"로 적어라. ' +
  '오래 묵힐 필요 없는 데일리 와인이면 음용시작을 빈티지 다음 해 무렵으로 적어라. ' +
  '잘 모르는 와인이어도 종류·품종·생산지로 미루어 그 스타일의 일반적인 숙성 기간을 추정해라. ' +
  '두 값 모두 반드시 네 자리 연도로 채워라.';

/** suggestWineInfo 프롬프트에 붙는 음용 적기 질문. 빈티지가 없으면 셀러에 넣은 해를 기준으로 묻는다. */
function drinkWindowPromptText_(vintage, addedDate) {
  var vy = vintageYear_(vintage);
  var target = vy
    ? '이 와인의 ' + vy + ' 빈티지를 마시기 좋은 시기(음용 적기)를 연도 숫자로 적어라. '
    : '이 와인을 마시기 좋은 시기(음용 적기)를 연도 숫자로 적어라. 빈티지가 없는(NV이거나 모르는) 와인이니 ' +
      drinkBaseYear_(addedDate) + '년에 시중에서 산 것으로 보고 추정해라. ';
  return '"음용시작"/"음용종료"에는 ' + target + DRINK_WINDOW_RULES + '\n\n';
}

/** 한 번의 AI 호출로 물어보는 최대 병 수 */
var DRINK_WINDOW_BATCH = 15;

/**
 * 셀러 목록에서 음용 적기가 비어 있는 와인들을 한 번의 AI 호출로 채운다.
 * 상세를 열어야만 채워지던 탓에 카드마다 뜨고 안 뜨고가 갈리던 것을 없애려는 것.
 * rows: [{ row: 행 번호, name: 화면이 보던 와인명 }] — 내 보유 와인이 아니거나 이름이 다르면 건너뛴다.
 * "음용적기" 칸 말고는 아무것도 쓰지 않는다. 반환: { filled: [{ row, name, value }] }
 */
function fillDrinkWindows(token, rows) {
  var me = String(requireUser_(token)['아이디']);
  var sheet = getSheet_();
  var headers = getHeaders_();
  var col = {};
  ['와인명', '종류', '품종', '생산지/국가', '빈티지', '등록일', '상태', '음용적기', OWNER_COLUMN].forEach(function (h) {
    col[h] = headers.indexOf(h);
  });
  if (col['음용적기'] === -1 || col[OWNER_COLUMN] === -1) return { filled: [] };

  function nameOf(v) { return String(v[col['와인명']]).trim(); }
  function needs(v, name) {
    return !!v && String(v[col[OWNER_COLUMN]]).trim() === me && (v[col['상태']] || '보유') === '보유' &&
      nameOf(v) === String(name || '').trim() && !drinkWindowMatches_(v[col['음용적기']], v[col['빈티지']]);
  }

  var all = sheet.getDataRange().getValues();
  var targets = [];
  (Array.isArray(rows) ? rows : []).slice(0, DRINK_WINDOW_BATCH).forEach(function (r) {
    var n = Number(r && r.row);
    if (n >= 2 && needs(all[n - 1], r.name)) targets.push({ row: n, name: nameOf(all[n - 1]), v: all[n - 1] });
  });
  if (!targets.length) return { filled: [] };

  var list = targets.map(function (t, i) {
    var vy = vintageYear_(t.v[col['빈티지']]);
    var o = { 번호: i + 1, 와인명: t.name, 종류: t.v[col['종류']], 품종: t.v[col['품종']], 생산지: t.v[col['생산지/국가']] };
    if (vy) o['빈티지'] = vy; else o['구매연도'] = drinkBaseYear_(t.v[col['등록일']]);
    return o;
  });
  var result = callGemini_([{ text: '너는 소믈리에다. 아래 와인들 각각을 마시기 좋은 시기(음용 적기)를 연도로 알려줘라.\n' +
    JSON.stringify(list) + '\n\n' + DRINK_WINDOW_RULES +
    ' "빈티지" 없이 "구매연도"만 있는 와인은 빈티지가 없는(NV이거나 모르는) 와인이니 그 해에 시중에서 산 것으로 보고 추정해라. ' +
    '한 병도 빠뜨리지 마라.\n\n아래 JSON으로만 답해라.\n{"결과":[{"번호":1, "음용시작":연도, "음용종료":연도}]}' }]);
  var answers = {};
  var got = Array.isArray(result) ? result : (result && result['결과']);
  (Array.isArray(got) ? got : []).forEach(function (a) { if (a) answers[Number(a['번호'])] = a; });

  // AI를 기다리는 사이 행이 밀리거나 빈티지가 바뀌었을 수 있어서, 다시 읽고 같은 와인일 때만 쓴다
  var filled = [];
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var fresh = sheet.getDataRange().getValues();
    targets.forEach(function (t, i) {
      var v = fresh[t.row - 1];
      if (!needs(v, t.name) || vintageYear_(v[col['빈티지']]) !== vintageYear_(t.v[col['빈티지']])) return;
      var value = drinkWindowValue_(answers[i + 1], v[col['빈티지']], v[col['등록일']]);
      if (!value) return;
      sheet.getRange(t.row, col['음용적기'] + 1).setValue(value);
      filled.push({ row: t.row, name: t.name, value: value });
    });
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  return { filled: filled };
}

/**
 * 일회성 정리 함수(편집기에서 실행). "음용적기" 컬럼은 새로 생긴 거라 이미 정보를 채운
 * 보유 와인은 비어 있다. 보유 중인데 음용 적기가 없거나 옛 빈티지 기준인
 * 와인에만 이 한 가지를 가볍게 물어 채운다. 다른 칸은 건드리지 않는다. 다시 실행해도 안전하다.
 */
function backfillDrinkWindow() {
  backupNow_('backfillDrinkWindow 실행 전');
  var sheet = getSheet_();
  var headers = getHeaders_();
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) { Logger.log('와인이 없어요'); return; }
  var col = {
    이름: headers.indexOf('와인명'), 종류: headers.indexOf('종류'), 품종: headers.indexOf('품종'),
    생산지: headers.indexOf('생산지/국가'), 빈티지: headers.indexOf('빈티지'),
    상태: headers.indexOf('상태'), 등록일: headers.indexOf('등록일'), 적기: headers.indexOf('음용적기')
  };
  if (col.적기 === -1) { Logger.log('"음용적기" 컬럼이 없어요 — 먼저 setup()을 실행해주세요.'); return; }

  var values = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
  var done = 0, skipped = 0, failed = 0;
  for (var i = 0; i < values.length; i++) {
    var row = values[i];
    if (!String(row[col.이름]).trim() || (row[col.상태] || '보유') !== '보유' ||
      (row[col.적기] && drinkWindowMatches_(row[col.적기], row[col.빈티지]))) { skipped++; continue; }
    try {
      var wine = { 와인명: row[col.이름], 종류: row[col.종류], 품종: row[col.품종], 생산지: row[col.생산지], 빈티지: row[col.빈티지] };
      var result = callGemini_([{ text: '너는 소믈리에다. 아래 와인의 음용 적기를 알려줘라.\n' + JSON.stringify(wine) + '\n\n' +
        drinkWindowPromptText_(row[col.빈티지], row[col.등록일]) + '아래 JSON으로만 답해라.\n{"음용시작":연도, "음용종료":연도}' }]);
      var value = drinkWindowValue_(result, row[col.빈티지], row[col.등록일]);
      if (!value) { failed++; Logger.log('값 없음: ' + row[col.이름]); continue; }
      var r = i + 2;
      // 기다리는 사이 행이 밀리거나 빈티지가 바뀌었으면 쓰지 않는다
      var fresh = sheet.getRange(r, 1, 1, headers.length).getValues()[0];
      if (String(fresh[col.이름]).trim() !== String(row[col.이름]).trim() ||
        vintageYear_(fresh[col.빈티지]) !== vintageYear_(row[col.빈티지])) { failed++; continue; }
      sheet.getRange(r, col.적기 + 1).setValue(value);
      done++;
    } catch (e) {
      failed++;
      Logger.log('실패: ' + row[col.이름] + ' — ' + e.message);
    }
    Utilities.sleep(300);
  }
  Logger.log('완료: ' + done + '병 채움, ' + skipped + '병 건너뜀, ' + failed + '병 실패');
}

/**
 * 스프레드시트 가져오기.
 * SHEET_ID 속성이 있으면 그걸로 열고(따로 만든 프로젝트), 없으면 붙어 있는 시트를 쓴다.
 */
function getSS_() {
  var id = prop_('SHEET_ID');
  if (id) return SpreadsheetApp.openById(id);

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    throw new Error('시트를 찾을 수 없어요. 프로젝트 설정 → 스크립트 속성에 SHEET_ID를 추가해주세요.');
  }
  return ss;
}

/**
 * 와인 시트를 찾는다. 다른 시트(사용자/내잔/페어링캐시)는 다 이름으로 찾는데
 * 이것만 "첫 번째 시트"로 찾다 보니, 구글 시트 UI에서 실수로 탭 순서를 바꾸면
 * 조용히 엉뚱한 시트를 와인 시트로 착각하는 구조였다. 첫 번째 시트가 와인
 * 데이터처럼 안 보이면(헤더에 '와인명'이 없으면) 전체 시트를 뒤져서 찾는다 —
 * 평소엔 검사 한 번 더 하는 것뿐이라 느려지지 않고, 탭 순서가 꼬였을 때만
 * 자동으로 복구된다.
 */
function getSheet_() {
  var sheets = getSS_().getSheets();
  var first = sheets[0];
  if (looksLikeWineSheet_(first)) return first;
  for (var i = 1; i < sheets.length; i++) {
    if (looksLikeWineSheet_(sheets[i])) return sheets[i];
  }
  return first; // 못 찾으면 원래 하던 대로 — 새 스프레드시트라 아직 헤더가 없는 경우 등
}

function looksLikeWineSheet_(sheet) {
  if (!sheet || sheet.getLastColumn() === 0) return false;
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  return headers.indexOf('와인명') !== -1;
}

function getHeaders_() {
  var sheet = getSheet_();
  return sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
}

function colIndex1_(headers, name) {
  var idx = headers.indexOf(name);
  if (idx === -1) throw new Error('컬럼을 찾을 수 없습니다: ' + name + ' (setupColumns를 먼저 실행하세요)');
  return idx + 1;
}

/** 와인 스타일 점수(각 1~5) 컬럼 */
var STYLE_COLUMNS = ['당도', '산도', '타닌', '바디감'];

/**
 * 스타일 점수 칸이 날짜 서식이면 시트는 숫자 1·2·3을 1899-12-31·1900-01-01·1900-01-02
 * 같은 날짜로 돌려준다(구글 시트의 날짜 0번은 1899-12-30). 그대로 'yyyy-MM-dd'로 바꾸면
 * 화면에 "1899/5"처럼 연도가 점수로 보인다. 날짜로 읽혔으면 원래 숫자로 되돌린다.
 * 시트 값 자체는 건드리지 않는다(읽을 때만 바꿈).
 */
function styleScoreValue_(v, tz) {
  if (!(v instanceof Date)) return v;
  var p = Utilities.formatDate(v, tz || Session.getScriptTimeZone() || 'Asia/Seoul', 'yyyy-MM-dd').split('-');
  var days = Math.round((Date.UTC(+p[0], +p[1] - 1, +p[2]) - Date.UTC(1899, 11, 30)) / 86400000);
  return (days >= 1 && days <= 5) ? days : '';
}

/**
 * 일회성 정리 함수(편집기에서 실행). 스타일 점수 네 칸의 표시 형식을 날짜 → 숫자로
 * 바꾼다. 값은 그대로이고 보이는 형식만 바뀐다. 그래도 원칙대로 먼저 백업한다.
 */
function fixStyleColumnFormat() {
  backupNow_('fixStyleColumnFormat 실행 전');
  var sheet = getSheet_();
  var headers = getHeaders_();
  var rows = Math.max(sheet.getMaxRows() - 1, 1);
  STYLE_COLUMNS.forEach(function (name) {
    var idx = headers.indexOf(name);
    if (idx === -1) return;
    sheet.getRange(2, idx + 1, rows, 1).setNumberFormat('0');
  });
  Logger.log('스타일 점수 칸 표시 형식을 숫자로 바꿨어요');
}

function todayStr_() {
  var tz = Session.getScriptTimeZone() || 'Asia/Seoul';
  return Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
}

function prop_(key) {
  return PropertiesService.getScriptProperties().getProperty(key);
}

/* ===================== 계정 ===================== */

var USER_SHEET = '사용자';
// 칸 순서로 읽고 쓰므로 새 칸은 항상 맨 뒤에만 붙인다(앞에 끼워 넣으면 기존 값이 엉뚱한 칸으로 읽힌다)
var USER_COLUMNS = ['아이디', '이름', '비번해시', '솔트', '가입일', '마지막로그인', '토큰버전'];
var OWNER_COLUMN = '소유자';
var HASH_ROUNDS = 1000;
var TOKEN_DAYS = 365;
// 비밀번호를 PW_FREE_FAILS번 연속 틀리면 그 뒤로는 PW_SLOW_SECONDS에 한 번만 시도할 수 있다.
// 완전히 잠그지 않는 이유: 이름만 아는 남이 일부러 틀려서 주인을 오래 못 들어오게 막는 걸 줄이려고.
// 1분에 한 번이면 4자리 숫자 1만 개를 다 시도하는 데 약 7일이 걸린다.
var PW_FREE_FAILS = 5;
var PW_SLOW_SECONDS = 60;
var PW_FAIL_MEMORY_SECONDS = 60 * 60; // 마지막으로 틀린 뒤 이 시간이 지나면 실패 횟수를 잊는다
// 새 셀러는 초대 코드가 있어야 만든다(스크립트 속성 INVITE_CODE, 없으면 처음 필요할 때 만든다).
// 코드를 마구 넣어 보는 걸 막으려고 전체 기준 INVITE_MAX_FAILS번 틀리면 INVITE_FAIL_SECONDS 동안 새 셀러 생성을 멈춘다.
var INVITE_MAX_FAILS = 10;
var INVITE_FAIL_SECONDS = 10 * 60;
// 셀러 한 곳이 하루에 부를 수 있는 AI(Gemini) 호출 수. 스크립트 속성 AI_DAILY_LIMIT로 바꿀 수 있다.
var AI_DAILY_LIMIT_DEFAULT = 200;
var CURRENT_USER_ID_ = ''; // 이번 요청의 사용자 — requireUser_가 채운다(AI 사용량 계산용)
var ADMIN_ID_DEFAULT = 'dkmk';

/**
 * 관리자 아이디. 이 아이디로 로그인하면 설정에서 전체 사용자 현황을 볼 수 있다.
 * 스크립트 속성 ADMIN_ID가 있으면 그 값을 쓴다(편집기 권한이 있는 사람만 바꿀 수 있음).
 * 이 이름으로는 앱에서 새 셀러를 만들 수 없다(첫 셀러일 때만 예외).
 */
function adminId_() {
  return normName_(prop_('ADMIN_ID') || ADMIN_ID_DEFAULT);
}

/** 사용자 시트 (없으면 만든다) */
function userSheet_() {
  var ss = getSS_();
  var sh = ss.getSheetByName(USER_SHEET);
  if (!sh) {
    sh = ss.insertSheet(USER_SHEET);
    sh.getRange(1, 1, 1, USER_COLUMNS.length).setValues([USER_COLUMNS]);
    sh.hideSheet();
  }
  return sh;
}

function userRows_() {
  var sh = userSheet_();
  var last = sh.getLastRow();
  if (last < 2) return [];
  var values = sh.getRange(2, 1, last - 1, USER_COLUMNS.length).getValues();
  return values.map(function (r, i) {
    var o = { rowIndex: i + 2 };
    USER_COLUMNS.forEach(function (c, j) { o[c] = r[j]; });
    return o;
  });
}

function findUser_(id) {
  var target = String(id || '').trim().toLowerCase();
  if (!target) return null;
  var rows = userRows_();
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i]['아이디']).trim().toLowerCase() === target) return rows[i];
  }
  return null;
}

/**
 * 솔트·비밀키·초대 코드용 난수. Math.random()은 보안용 난수가 아니라서 쓰지 않고,
 * Utilities.getUuid()(무작위 UUID)를 SHA-256으로 섞어 필요한 길이만큼 만든다.
 */
function randomHex_(bytes) {
  var out = '';
  while (out.length < bytes * 2) {
    var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,
      Utilities.getUuid() + '|' + Utilities.getUuid() + '|' + Date.now(), Utilities.Charset.UTF_8);
    out += digest.map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
  }
  return out.slice(0, bytes * 2);
}

/**
 * 비번 해시. Apps Script에는 bcrypt가 없어서 솔트 + SHA-256 반복으로 대신한다.
 * 평문이나 단순 해시보다 무차별 대입에 훨씬 오래 버틴다.
 */
function hashPw_(pw, salt) {
  var cur = salt + '|' + pw;
  for (var i = 0; i < HASH_ROUNDS; i++) {
    cur = Utilities.base64Encode(
      Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, cur, Utilities.Charset.UTF_8)
    );
  }
  return cur;
}

/** 토큰 서명용 비밀키 (없으면 만들어 저장) */
function authSecret_() {
  var props = PropertiesService.getScriptProperties();
  var s = props.getProperty('AUTH_SECRET');
  if (!s) {
    s = randomHex_(32);
    props.setProperty('AUTH_SECRET', s);
  }
  return s;
}

function sign_(payload) {
  return Utilities.base64EncodeWebSafe(
    Utilities.computeHmacSha256Signature(payload, authSecret_(), Utilities.Charset.UTF_8)
  );
}

/**
 * 서명된 토큰. 서버에 세션을 따로 저장하지 않아도 위조를 막을 수 있다.
 *
 * 형식: "2|<encodeURIComponent(아이디)>|<만료시각>|<서명>" 을 base64(web safe)로.
 * 예전 형식("<아이디>|<만료시각>|<서명>")은 아이디를 그대로 넣고 문자셋을 지정하지 않고
 * base64/HMAC을 돌려서, "장재현"처럼 한글(비 ASCII) 아이디는 토큰을 만들 때와 확인할 때
 * 글자가 달라져 서명이 안 맞았다 — 로그인 직후 첫 요청에서 "로그인이 필요해요"가 나고
 * 바로 로그아웃되던 원인. 아이디를 encodeURIComponent로 ASCII만 남게 바꾸고 문자셋도
 * UTF-8로 못박는다. 이름에 '|'가 들어가도 칸이 안 밀린다.
 */
function makeToken_(userId, ver) {
  var exp = Date.now() + TOKEN_DAYS * 24 * 60 * 60 * 1000;
  var payload = '3|' + encodeURIComponent(String(userId)) + '|' + (Number(ver) || 0) + '|' + exp;
  return Utilities.base64EncodeWebSafe(payload + '|' + sign_(payload), Utilities.Charset.UTF_8);
}

/**
 * 사용자의 토큰 버전. 비밀번호를 바꿀 때마다 1씩 올라가고, 토큰에 적힌 버전과 다르면
 * 그 토큰은 더 이상 안 받는다 — 잃어버린 폰에 남아 있던 로그인이 비번 변경으로 풀리게.
 * 예전 형식 토큰(버전 없음)과 이 칸이 비어 있는 기존 사용자는 둘 다 0이라 그대로 로그인이 유지된다.
 */
function tokenVersion_(user) {
  return Number(user && user['토큰버전']) || 0;
}

function verifyToken_(token) {
  if (!token) return null;
  try {
    var raw = Utilities.newBlob(Utilities.base64DecodeWebSafe(String(token))).getDataAsString('UTF-8');
    var parts = raw.split('|');
    var id, exp, payload, sig, ver = 0;
    if (parts.length === 5 && parts[0] === '3') {
      payload = parts.slice(0, 4).join('|');
      id = decodeURIComponent(parts[1]); ver = Number(parts[2]) || 0; exp = parts[3]; sig = parts[4];
    } else if (parts.length === 4 && parts[0] === '2') {
      payload = parts[0] + '|' + parts[1] + '|' + parts[2];
      id = decodeURIComponent(parts[1]); exp = parts[2]; sig = parts[3];
    } else if (parts.length === 3) {
      // 예전 형식 — 영문/숫자 아이디(관리자 dkmk 등)로 이미 받아 둔 토큰은 그대로 인정한다
      payload = parts[0] + '|' + parts[1];
      id = parts[0]; exp = parts[1]; sig = parts[2];
    } else {
      return null;
    }
    if (sign_(payload) !== sig) return null;
    if (Number(exp) < Date.now()) return null;
    return { id: id, ver: ver };
  } catch (err) {
    return null;
  }
}

/** 토큰에서 사용자를 꺼낸다. 유효하지 않으면 예외. 모든 데이터 함수의 첫 관문. */
function requireUser_(token) {
  var t = verifyToken_(token);
  if (!t) throw new Error('로그인이 필요해요');
  var user = findUser_(t.id);
  if (!user) throw new Error('계정을 찾을 수 없어요');
  if (t.ver !== tokenVersion_(user)) throw new Error('로그인이 필요해요'); // 비번이 바뀐 뒤의 옛 토큰
  CURRENT_USER_ID_ = String(user['아이디']);
  return user;
}

/** 캐시 키 (아이디가 한글이어도 키 길이·문자 제한에 안 걸리게 해시) */
function cacheKey_(prefix, id) {
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(id), Utilities.Charset.UTF_8);
  return prefix + ':' + Utilities.base64EncodeWebSafe(digest);
}

/** 비번 확인 + 연속 실패 시 속도 제한. 맞으면 null, 아니면 화면에 보여줄 오류 문구. */
function checkPassword_(user, pw) {
  var cache = CacheService.getScriptCache();
  var key = cacheKey_('pwfail', user['아이디']);
  var state = { n: 0, t: 0 };
  try { state = JSON.parse(cache.get(key) || '') || state; } catch (e) { /* 없거나 깨졌으면 처음부터 */ }
  var now = Date.now();
  if (state.n >= PW_FREE_FAILS) {
    var wait = Math.ceil((state.t + PW_SLOW_SECONDS * 1000 - now) / 1000);
    if (wait > 0) return '비밀번호를 여러 번 틀려서 1분에 한 번만 시도할 수 있어요. ' + wait + '초 뒤에 다시 시도해주세요';
  }
  if (hashPw_(pw, user['솔트']) !== user['비번해시']) {
    state = { n: state.n + 1, t: now };
    cache.put(key, JSON.stringify(state), PW_FAIL_MEMORY_SECONDS);
    var left = PW_FREE_FAILS - state.n;
    return left > 0
      ? '비밀번호가 맞지 않아요 (' + left + '번 더 틀리면 1분에 한 번만 시도할 수 있어요)'
      : '비밀번호가 맞지 않아요. 이제 1분에 한 번만 시도할 수 있어요';
  }
  cache.remove(key);
  return null;
}

/** 초대 코드. 스크립트 속성 INVITE_CODE에 있고, 없으면 6자리 숫자로 새로 만들어 저장한다. */
function inviteCode_() {
  var code = String(prop_('INVITE_CODE') || '').trim();
  if (code) return code;
  return resetInviteCode_();
}

function resetInviteCode_() {
  var code = String(parseInt(randomHex_(6), 16) % 1000000);
  while (code.length < 6) code = '0' + code;
  PropertiesService.getScriptProperties().setProperty('INVITE_CODE', code);
  return code;
}

/** 관리자 전용 — 초대 코드를 새로 바꾼다(예전 코드는 그 순간부터 안 통한다). 이미 있는 셀러에는 영향 없음. */
function resetInviteCode(token) {
  var me = requireUser_(token);
  if (String(me['아이디']) !== adminId_()) throw new Error('관리자만 할 수 있어요');
  return { ok: true, inviteCode: resetInviteCode_() };
}

/** 새 셀러용 초대 코드 확인. 맞으면 null, 아니면 오류 문구. */
function checkInvite_(invite) {
  var cache = CacheService.getScriptCache();
  var fails = Number(cache.get('invitefail') || 0);
  if (fails >= INVITE_MAX_FAILS) return '초대 코드를 여러 번 틀려서 잠시 새 셀러를 만들 수 없어요. 10분 뒤에 다시 시도해주세요';
  invite = String(invite || '').trim();
  if (!invite) return '처음 보는 셀러 이름이에요. 이름이 맞다면 새 셀러를 만들 초대 코드를 넣어주세요';
  if (invite !== inviteCode_()) {
    cache.put('invitefail', String(fails + 1), INVITE_FAIL_SECONDS);
    return '초대 코드가 맞지 않아요';
  }
  return null;
}

/**
 * AI 호출 한도. callGemini_가 실제로 AI를 부르기 직전에 센다(캐시로 답한 추천은 안 셈).
 * 편집기에서 직접 실행하는 함수(backfill 등)는 사용자가 없으니 세지 않는다.
 * CacheService는 최대 6시간까지만 보관해서, 6시간 넘게 호출이 없으면 그날 횟수도 초기화된다.
 */
function useAiQuota_() {
  if (!CURRENT_USER_ID_) return;
  var limit = Number(prop_('AI_DAILY_LIMIT')) || AI_DAILY_LIMIT_DEFAULT;
  var cache = CacheService.getScriptCache();
  var key = cacheKey_('ai:' + todayStr_(), CURRENT_USER_ID_);
  var n = Number(cache.get(key) || 0);
  if (n >= limit) throw new Error('오늘 AI 사용 한도(' + limit + '회)를 다 썼어요. 내일 다시 시도해주세요');
  cache.put(key, String(n + 1), 6 * 60 * 60);
}

/** 이름을 조회 키로 정규화 (대소문자·앞뒤 공백 무시 → 같은 셀러로 들어가게) */
function normName_(name) {
  return String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * 셀러 입장. 회원가입과 로그인이 하나다.
 *  - 처음 보는 이름이면 셀러를 새로 만든다
 *  - 이미 있는 이름이면 비번을 확인하고 그 셀러로 들어간다
 * 그래서 같은 이름·비번을 아는 사람끼리 하나의 셀러를 같이 쓴다.
 */
function enter(name, pw, invite) {
  var display = String(name || '').trim();
  pw = String(pw || '');
  var key = normName_(display);

  if (key.length < 2) return { error: '이름은 2자 이상이어야 해요' };
  if (!/^\d{4}$/.test(pw)) return { error: '비밀번호는 4자리 숫자로 입력해주세요' };

  var existing = findUser_(key);
  if (existing) {
    var pwErr = checkPassword_(existing, pw);
    if (pwErr) return { error: pwErr };
    userSheet_().getRange(existing.rowIndex, USER_COLUMNS.indexOf('마지막로그인') + 1).setValue(todayStr_());
    return { ok: true, token: makeToken_(key, tokenVersion_(existing)), name: String(existing['이름']), created: false, id: key, isAdmin: key === adminId_() };
  }

  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
  } catch (err) {
    return { error: '잠시 후 다시 시도해주세요' };
  }
  try {
    // 잠금을 잡는 사이에 누가 먼저 만들었을 수 있다
    var again = findUser_(key);
    if (again) {
      var againErr = checkPassword_(again, pw);
      if (againErr) return { error: againErr };
      return { ok: true, token: makeToken_(key, tokenVersion_(again)), name: String(again['이름']), created: false, id: key, isAdmin: key === adminId_() };
    }

    var isFirst = userRows_().length === 0;
    // 맨 처음 셀러(설치 직후)만 초대 코드 없이 만든다. 그 뒤로는 초대 코드가 있어야 한다.
    if (!isFirst) {
      if (key === adminId_()) return { error: '이 이름으로는 새 셀러를 만들 수 없어요' };
      var inviteErr = checkInvite_(invite);
      if (inviteErr) return { error: inviteErr, needInvite: true };
    }
    var salt = randomHex_(16);
    // 아이디·이름·해시·솔트는 글자 그대로 남도록 텍스트 서식으로 쓴다. appendRow는 "0012"를 12로,
    // 숫자로만 된 솔트를 지수 표기 숫자로 바꿔 버려서 그 계정은 다시 못 찾거나 비번이 안 맞게 된다.
    var ush = userSheet_();
    var newRow = ush.getLastRow() + 1;
    ush.getRange(newRow, 1, 1, 4).setNumberFormat('@');
    ush.getRange(newRow, 1, 1, USER_COLUMNS.length).setValues([[key, display, hashPw_(pw, salt), salt, todayStr_(), todayStr_(), 0]]);

    // 첫 셀러라면 소유자가 비어 있던 기존 와인을 넘겨받는다
    var moved = isFirst ? claimOrphanWines_(key) : 0;

    return { ok: true, token: makeToken_(key, 0), name: display, created: true, moved: moved, id: key, isAdmin: key === adminId_() };
  } finally {
    lock.releaseLock();
  }
}

/** 소유자가 비어 있는 와인 행을 지정한 셀러로 넘긴다 */
function claimOrphanWines_(id) {
  var sheet = getSheet_();
  var last = sheet.getLastRow();
  if (last < 2) return 0;

  var col = colIndex1_(getHeaders_(), OWNER_COLUMN);
  var range = sheet.getRange(2, col, last - 1, 1);
  var values = range.getValues();
  var count = 0;
  for (var i = 0; i < values.length; i++) {
    if (!String(values[i][0]).trim()) {
      values[i][0] = id;
      count++;
    }
  }
  if (count) range.setValues(values);
  return count;
}

/** 비밀번호 변경. 로그인된 토큰(=이미 본인 확인됨) 상태면 새 4자리 숫자로 바로 교체한다(솔트도 새로 만듦). */
function changePassword(token, newPw) {
  var user = requireUser_(token);
  newPw = String(newPw || '');

  if (!/^\d{4}$/.test(newPw)) return { error: '새 비밀번호는 4자리 숫자로 입력해주세요' };

  var salt = randomHex_(16);
  var ver = tokenVersion_(user) + 1;
  var sheet = userSheet_();
  // 비번해시·솔트는 붙어 있는 두 칸이라 한 번에 쓴다(하나만 바뀌고 끊기면 그 계정은 다시 못 들어온다)
  sheet.getRange(user.rowIndex, USER_COLUMNS.indexOf('비번해시') + 1, 1, 2)
    .setNumberFormat('@') // 솔트가 숫자로 바뀌지 않게
    .setValues([[hashPw_(newPw, salt), salt]]);
  // 토큰 버전을 올려서 다른 기기에 남아 있던 로그인을 끊는다. 지금 이 기기는 새 토큰으로 바로 갈아낀다.
  sheet.getRange(user.rowIndex, USER_COLUMNS.indexOf('토큰버전') + 1).setValue(ver);
  return { ok: true, token: makeToken_(String(user['아이디']), ver) };
}

/**
 * 토큰이 아직 쓸 만한지 확인 (앱 시작 때).
 * ok:false는 "토큰 자체가 무효"일 때만 돌려준다 — 앱은 이걸 받으면 로그아웃시킨다.
 * 예전엔 시트를 잠깐 못 읽는 것 같은 일시적인 서버 오류까지 전부 ok:false로 돌려줘서,
 * 그럴 때마다 멀쩡한 사용자가 앱을 다시 켜면 로그인 화면으로 튕겼다. 그런 오류는
 * 예외를 그대로 던져 {error}로 가게 한다(앱은 로그인 상태를 유지한 채 알림만 띄운다).
 */
function checkToken(token) {
  var t = verifyToken_(token);
  if (!t) return { ok: false };
  var user = findUser_(t.id);
  if (!user) return { ok: false };
  if (t.ver !== tokenVersion_(user)) return { ok: false };
  var id = String(user['아이디']);
  return { ok: true, name: String(user['이름']), id: id, isAdmin: id === adminId_() };
}

function fmtDateMaybe_(v) {
  if (!v) return '';
  if (v instanceof Date) {
    var tz = Session.getScriptTimeZone() || 'Asia/Seoul';
    return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
  }
  return String(v);
}

/**
 * 관리자(adminId_)만 볼 수 있는 전체 사용자 현황. 셀러(사용자)별로 보유/마신
 * 와인 수와 마지막 활동일을 모아 보여준다. 와인 시트를 한 번만 훑어서
 * 소유자별로 집계하고(사용자마다 따로 조회하지 않음), 가입일 최신순이 아니라
 * 최근에 로그인한 순으로 정렬해서 활발한 셀러가 위로 오게 한다.
 */
function getAdminOverview(token) {
  var me = requireUser_(token);
  if (String(me['아이디']) !== adminId_()) throw new Error('관리자만 볼 수 있어요');

  var sheet = getSheet_();
  var headers = getHeaders_();
  var lastRow = sheet.getLastRow();
  var ownerIdx = headers.indexOf(OWNER_COLUMN);
  var statusIdx = headers.indexOf('상태');
  var drunkDateIdx = headers.indexOf('마신날짜');
  var addedIdx = headers.indexOf('등록일');

  var byOwner = {};
  var totalWines = 0;
  if (lastRow >= 2) {
    var values = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
    values.forEach(function (row) {
      var owner = ownerIdx !== -1 ? String(row[ownerIdx]).trim() : '';
      if (statusIdx !== -1 && row[statusIdx] === DELETED_STATUS) return; // 휴지통은 세지 않는다
      totalWines++;
      if (!owner) return;
      if (!byOwner[owner]) byOwner[owner] = { 보유: 0, 마심: 0, 마지막활동: '' };
      var stat = byOwner[owner];
      if (statusIdx !== -1 && row[statusIdx] === '마심') stat.마심++; else stat.보유++;
      var act = fmtDateMaybe_((drunkDateIdx !== -1 && row[drunkDateIdx]) || (addedIdx !== -1 && row[addedIdx]));
      if (act > stat.마지막활동) stat.마지막활동 = act;
    });
  }

  var users = userRows_().map(function (u) {
    var id = String(u['아이디']);
    var stat = byOwner[id] || { 보유: 0, 마심: 0, 마지막활동: '' };
    return {
      아이디: id,
      이름: String(u['이름']),
      가입일: fmtDateMaybe_(u['가입일']),
      마지막로그인: fmtDateMaybe_(u['마지막로그인']),
      보유: stat.보유,
      마심: stat.마심,
      마지막활동: stat.마지막활동,
      관리자: id === adminId_()
    };
  }).sort(function (a, b) { return String(b.마지막로그인).localeCompare(String(a.마지막로그인)); });

  return {
    totalUsers: users.length,
    totalWines: totalWines,
    inviteCode: inviteCode_(),
    users: users
  };
}

/**
 * 어떤 시트에서 특정 컬럼(0-based) 값이 targetId인 행을 전부 지운다.
 * 아래에서 위로 지워야 삭제하면서 행 번호가 밀리는 문제가 없다.
 */
function deleteRowsWhereColumnEquals_(sheet, colIndex0, targetId, headerRows) {
  var last = sheet.getLastRow();
  if (colIndex0 === -1 || last <= headerRows) return 0;
  var values = sheet.getRange(headerRows + 1, colIndex0 + 1, last - headerRows, 1).getValues();
  var count = 0;
  for (var i = values.length - 1; i >= 0; i--) {
    if (String(values[i][0]).trim() === targetId) {
      sheet.deleteRow(headerRows + 1 + i);
      count++;
    }
  }
  return count;
}

/**
 * 관리자(adminId_)가 사용자 계정을 완전히 삭제한다. 계정만 지우는 게 아니라
 * 그 사람이 등록한 와인·잔·페어링 캐시까지 전부 지운다 — 로그인 못 하는
 * 계정에 데이터만 남겨두면 나중에 다른 사람이 같은 이름으로 새로 가입했을 때
 * 엉뚱한 옛날 데이터를 물려받게 되기 때문. 되돌릴 수 없다.
 * 관리자 자기 자신은 지울 수 없다(실수로 관리자 계정을 날리는 것 방지).
 */
function deleteUserAccount(token, targetId) {
  var admin = requireUser_(token);
  if (String(admin['아이디']) !== adminId_()) throw new Error('관리자만 할 수 있어요');

  targetId = normName_(targetId);
  if (!targetId) return { error: '아이디를 알려주세요' };
  if (targetId === adminId_()) return { error: '관리자 계정은 삭제할 수 없어요' };

  var target = findUser_(targetId);
  if (!target) return { error: '없는 사용자예요' };

  // 되돌릴 수 없는 삭제라 직전에 시트 전체 사본을 반드시 남긴다. 사본을 못 만들면 지우지 않는다.
  try {
    backupNow_('계정 삭제 전 ' + targetId);
  } catch (err) {
    return { error: '백업을 만들지 못해서 삭제를 멈췄어요: ' + (err.message || err) };
  }

  var wineHeaders = getHeaders_();
  var deletedWines = deleteRowsWhereColumnEquals_(getSheet_(), wineHeaders.indexOf(OWNER_COLUMN), targetId, 1);
  var deletedGlasses = deleteRowsWhereColumnEquals_(glassSheet_(), GLASS_COLUMNS.indexOf('소유자'), targetId, 1);
  deleteRowsWhereColumnEquals_(pairingCacheSheet_(), PAIRING_CACHE_COLUMNS.indexOf('소유자'), targetId, 1);
  // 추천 시트는 제목 칸 검사 없이 그대로 찾는다(검사에서 멈추면 지우다 만 상태가 되므로)
  var recSh = getSS_().getSheetByName(REC_SHEET);
  if (recSh) deleteRowsWhereColumnEquals_(recSh, REC_COLUMNS.indexOf('추천인'), targetId, 1);
  var drankSh = getSS_().getSheetByName(DRANK_SHEET);
  if (drankSh) deleteRowsWhereColumnEquals_(drankSh, DRANK_COLUMNS.indexOf('사용자'), targetId, 1);

  // 다른 함수들 실행 도중 target.rowIndex가 가리키던 사용자 시트 자체는 안 바뀌니
  // (와인/잔/캐시는 다른 시트) 처음 찾은 rowIndex 그대로 지워도 안전하다.
  userSheet_().deleteRow(target.rowIndex);

  return { ok: true, deletedWines: deletedWines, deletedGlasses: deletedGlasses };
}

/* ===================== 와인 목록 ===================== */

/** 내 와인 목록만 조회 */
function getWines(token) {
  var me = String(requireUser_(token)['아이디']);
  // 헤더와 데이터를 한 번에 읽는다 — 시트 읽기는 호출 한 번마다 시간이 꽤 들어서,
  // 예전처럼 헤더 따로·데이터 따로 읽던 것보다 목록이 빨리 나온다
  var all = getSheet_().getDataRange().getValues();
  var headers = all[0] || [];
  if (all.length < 2) return { headers: headers, wines: [] };

  var values = all.slice(1);
  var ownerIdx = headers.indexOf(OWNER_COLUMN);
  var statusIdx = headers.indexOf('상태');
  var tz = Session.getScriptTimeZone() || 'Asia/Seoul';
  var wines = [];
  for (var i = 0; i < values.length; i++) {
    var row = values[i];
    // 남의 와인은 아예 내려보내지 않는다
    if (ownerIdx !== -1 && String(row[ownerIdx]).trim() !== me) continue;
    // 휴지통에 있는 와인은 셀러·기록·추천 어디에도 안 보인다(설정 → 삭제한 와인에서만 보임)
    if (statusIdx !== -1 && row[statusIdx] === DELETED_STATUS) continue;
    var obj = { rowIndex: i + 2 };
    for (var c = 0; c < headers.length; c++) {
      var v = row[c];
      if (STYLE_COLUMNS.indexOf(headers[c]) !== -1) v = styleScoreValue_(v, tz);
      obj[headers[c]] = (v instanceof Date) ? Utilities.formatDate(v, tz, 'yyyy-MM-dd') : v;
    }
    wines.push(obj);
  }
  return { headers: headers, wines: wines };
}

/**
 * 이 행이 정말 내 것인지 확인하고 시트를 돌려준다 (행 번호를 바꿔치기한 요청 차단).
 * 휴지통에 있는 와인은 되살리기(allowDeleted) 말고는 손대지 못하게 막는다.
 */
function requireOwnedRow_(me, rowIndex, allowDeleted) {
  var sheet = getSheet_();
  rowIndex = Number(rowIndex);
  if (!rowIndex || rowIndex < 2 || rowIndex > sheet.getLastRow()) throw new Error('없는 와인이에요');
  var headers = getHeaders_();
  var col = colIndex1_(headers, OWNER_COLUMN);
  var row = sheet.getRange(rowIndex, 1, 1, headers.length).getValues()[0];
  if (String(row[col - 1]).trim() !== me) {
    throw new Error('내 와인이 아니에요');
  }
  var statusIdx = headers.indexOf('상태');
  if (!allowDeleted && statusIdx !== -1 && row[statusIdx] === DELETED_STATUS) {
    throw new Error('삭제된 와인이에요. 새로고침 후 다시 시도해주세요');
  }
  return sheet;
}

/**
 * 같은 아이디를 여러 사람이 같이 쓸 때를 위한 안전장치. deleteRow는 그 아래 모든 행을
 * 한 칸씩 당기기 때문에, 내가 보고 있는 목록을 불러온 뒤 다른 사람이 그 사이에 와인을
 * 하나 지우면 내 화면에 남아있는 rowIndex들이 전부 실제와 한 칸씩 어긋난다. 그 상태로
 * "수정"이나 "삭제"를 하면 내가 고른 와인이 아니라 그 자리로 밀려온 엉뚱한 와인이
 * 조용히 바뀌거나 지워질 수 있다 — 이 함수는 그걸 막기 위해, 요청을 보낼 때 클라이언트가
 * 같이 보낸 "이 와인일 거야"(와인명)가 지금 그 행의 실제 와인명과 같은지 먼저 확인하고,
 * 다르면 조용히 넘어가지 않고 바로 에러를 던진다.
 */
function assertRowStillMatches_(sheet, headers, rowIndex, expectedName) {
  if (expectedName === undefined || expectedName === null || String(expectedName).trim() === '') return;
  var nameCol = colIndex1_(headers, '와인명');
  var actualName = String(sheet.getRange(rowIndex, nameCol).getValue() || '').trim();
  if (actualName !== String(expectedName).trim()) {
    throw new Error('그 사이 목록이 바뀌었어요(다른 분이 셀러를 수정했을 수 있어요). 새로고침 후 다시 시도해주세요');
  }
}

/** 새 와인 추가 (상태=보유, 등록일=오늘 자동). photoDataUrl은 선택. 추가된 행 번호를 돌려준다. */
function addWine(token, data, photoDataUrl) {
  var me = String(requireUser_(token)['아이디']);
  var sheet = getSheet_();
  var headers = getHeaders_();
  var photoUrl = photoDataUrl ? resolvePhotoUrl_(photoDataUrl, (data && data['와인명']) || 'wine') : '';
  var row = headers.map(function (h) {
    if (h === '상태') return '보유';
    if (h === '등록일') return todayStr_();
    if (h === '마신날짜') return '';
    if (h === '라벨사진') return photoUrl;
    if (h === OWNER_COLUMN) return me;
    return (data && data[h]) || '';
  });
  // 붙이기와 새 행 번호 읽기 사이에 다른 사람이 끼어들면 남의 행 번호를 돌려줄 수 있어서 잠근다
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new Error('잠시 후 다시 시도해주세요');
  try {
    sheet.appendRow(row);
    // 새 행 번호 — 기록 탭에서 마신 와인을 바로 추가할 때 이어서 markDrunk를 부르는 데 쓴다
    return { ok: true, rowIndex: sheet.getLastRow() };
  } finally {
    lock.releaseLock();
  }
}

/** 잘못 등록된 정보를 고칠 수 있는 필드. 상태/등록일/마신날짜/소유자처럼
 * 다른 동작(마시기/되돌리기/셀러 분리)이 관리하는 컬럼은 여기서 손대지 않는다.
 * '평점'만 예외 — 마시기 기록 자체는 markDrunk가 관리하지만, 별점을 잘못
 * 눌렀을 때 다시 마시지 않고도 고칠 수 있어야 해서 여기서 허용한다. */
var EDITABLE_FIELDS = ['와인명', '종류', '품종', '빈티지', '생산지/국가', '평균가격(국내·원)',
  '평균가격(글로벌·USD)', '추천 페어링', '어울리는잔', '서빙방법', '와인배경', '메모', '평점', '구매처', '구매가격'];

/** 와인 정보 수정. photoDataUrl을 보내면 라벨 사진을 새로 찍은 걸로 교체한다.
 * expectedName이 오면(수정 폼을 열 때 클라이언트가 보고 있던 와인명) 그 사이 행이
 * 밀리지 않았는지 먼저 확인한다 — 같은 아이디를 여러 사람이 쓸 때 엉뚱한 와인이
 * 조용히 바뀌는 걸 막기 위함. */
function updateWine(token, rowIndex, data, photoDataUrl, expectedName) {
  var me = String(requireUser_(token)['아이디']);
  var sheet = requireOwnedRow_(me, rowIndex);
  var headers = getHeaders_();
  assertRowStillMatches_(sheet, headers, Number(rowIndex), expectedName);
  EDITABLE_FIELDS.forEach(function (h) {
    if (headers.indexOf(h) === -1 || !data || data[h] === undefined) return;
    sheet.getRange(rowIndex, colIndex1_(headers, h)).setValue(data[h]);
  });
  if (photoDataUrl) {
    var photoUrl = resolvePhotoUrl_(photoDataUrl, (data && data['와인명']) || 'wine');
    sheet.getRange(rowIndex, colIndex1_(headers, '라벨사진')).setValue(photoUrl);
  }
  return { ok: true };
}

/**
 * recognizeLabel이 인식과 동시에 이미 드라이브에 올려서 URL을 돌려준 경우,
 * addWine/updateWine에서 같은 사진을 또 업로드하지 않고 그 URL을 그대로 쓴다.
 * (원본 data: URL이 왔으면 지금 새로 업로드한다 — 직접입력·수정 시 새 사진 등)
 */
function resolvePhotoUrl_(photoDataUrl, name) {
  if (/^https?:\/\//.test(photoDataUrl)) return photoDataUrl;
  return savePhoto_(photoDataUrl, name);
}

/**
 * 실수로 등록한 와인 삭제. 행을 지우지 않고 휴지통(상태=삭제됨)으로만 보낸다 —
 * 데이터가 실제로 사라지지 않고, 아래 행 번호들도 밀리지 않는다. 원래 상태(보유/마심)는
 * '삭제전상태'에 남겨 두고 restoreWine으로 그대로 되살린다.
 * expectedName은 updateWine과 같은 이유로 쓰는 안전장치.
 */
function deleteWine(token, rowIndex, expectedName) {
  var me = String(requireUser_(token)['아이디']);
  var sheet = requireOwnedRow_(me, rowIndex);
  var headers = getHeaders_();
  rowIndex = Number(rowIndex);
  assertRowStillMatches_(sheet, headers, rowIndex, expectedName);
  // 컬럼을 먼저 다 찾아 둔다 — 하나라도 없으면 아무것도 쓰기 전에 멈춘다
  var statusCol = colIndex1_(headers, '상태');
  var prevCol = colIndex1_(headers, '삭제전상태');
  var dateCol = colIndex1_(headers, '삭제일');
  var prev = String(sheet.getRange(rowIndex, statusCol).getValue() || '').trim() || '보유';
  sheet.getRange(rowIndex, prevCol).setValue(prev);
  sheet.getRange(rowIndex, dateCol).setValue(todayStr_());
  sheet.getRange(rowIndex, statusCol).setValue(DELETED_STATUS);
  return { ok: true };
}

/** 휴지통에 있는 와인을 지우기 전 상태(보유/마심)로 되살린다 */
function restoreWine(token, rowIndex, expectedName) {
  var me = String(requireUser_(token)['아이디']);
  var sheet = requireOwnedRow_(me, rowIndex, true);
  var headers = getHeaders_();
  rowIndex = Number(rowIndex);
  assertRowStillMatches_(sheet, headers, rowIndex, expectedName);
  var statusCol = colIndex1_(headers, '상태');
  var prevCol = colIndex1_(headers, '삭제전상태');
  var dateCol = colIndex1_(headers, '삭제일');
  if (sheet.getRange(rowIndex, statusCol).getValue() !== DELETED_STATUS) return { ok: true, already: true };
  var prev = String(sheet.getRange(rowIndex, prevCol).getValue() || '').trim();
  if (!prev || prev === DELETED_STATUS) prev = '보유';
  sheet.getRange(rowIndex, statusCol).setValue(prev);
  sheet.getRange(rowIndex, prevCol).setValue('');
  sheet.getRange(rowIndex, dateCol).setValue('');
  return { ok: true, status: prev };
}

/** 내 휴지통 목록 (최근에 지운 순) */
function getDeletedWines(token) {
  var me = String(requireUser_(token)['아이디']);
  var all = getSheet_().getDataRange().getValues();
  var headers = all[0] || [];
  var ownerIdx = headers.indexOf(OWNER_COLUMN);
  var statusIdx = headers.indexOf('상태');
  if (statusIdx === -1) return [];
  var pick = function (row, h) { var i = headers.indexOf(h); return i === -1 ? '' : row[i]; };
  var out = [];
  for (var i = 1; i < all.length; i++) {
    var row = all[i];
    if (row[statusIdx] !== DELETED_STATUS) continue;
    if (ownerIdx !== -1 && String(row[ownerIdx]).trim() !== me) continue;
    out.push({
      rowIndex: i + 1,
      '와인명': String(pick(row, '와인명') || ''),
      '빈티지': String(pick(row, '빈티지') || ''),
      '종류': String(pick(row, '종류') || ''),
      '삭제전상태': String(pick(row, '삭제전상태') || '보유'),
      '삭제일': fmtDateMaybe_(pick(row, '삭제일'))
    });
  }
  out.sort(function (a, b) { return String(b['삭제일']).localeCompare(String(a['삭제일'])) || b.rowIndex - a.rowIndex; });
  return out;
}

/* ===================== 와인 추천 공유 =====================
 * 마신 와인을 "추천"하면 모든 셀러가 같이 보는 추천 탭에 올라간다.
 * 셀러끼리는 서로의 와인 시트 행을 볼 수 없으니, 추천할 때 와인 정보(이름·종류·품종 등)를
 * 별도 시트에 그 순간의 사본으로 적어 둔다 — 남의 와인 행을 내려보내지 않는다.
 *  - 행을 지우지 않는다: 추천 취소는 상태=취소됨으로만 표시한다(계정 삭제 때만 지움).
 *  - 칸 순서(REC_COLUMNS)로 읽고 쓰므로 새 칸은 항상 맨 뒤에 추가한다.
 *  - 같은 와인(와인명+빈티지)의 추천은 한 게시글로 묶는다. 처음 올린 추천이 게시글이 되고,
 *    그 뒤의 추천(다른 사람이든 같은 사람이 다시 추천했든)은 그 아래 "추가 추천"으로 붙는다.
 *    기존 추천을 덮어쓰지 않고 항상 새 줄로 남긴다.
 *  - 내가 이미 추천한 와인을 다시 추천하면 먼저 "이미 추천했어요"로 알려주고,
 *    again=true로 다시 보낼 때만 추가 추천으로 올린다.
 *  - 추천할 때는 구매가격(원) 또는 "선물받음"이 꼭 있어야 한다.
 */
var REC_SHEET = '추천공유';
var REC_COLUMNS = ['추천일', '추천인', '추천인이름', '와인행', '와인명', '종류', '품종', '빈티지',
  '생산지/국가', '평점', '추천글', '라벨사진', '상태', '취소일', '구매가격'];
var REC_ACTIVE = '추천';
var REC_CANCELED = '취소됨';
var REC_COMMENT_MAX = 300;
var REC_LIST_MAX = 300;
var GIFT_PRICE = '선물받음';

/**
 * 추천 시트에 글자를 적을 때, "="·"+"·"-"·"@"로 시작하면 시트가 수식으로 실행하지 않도록
 * 앞에 작은따옴표를 붙여 글자로 저장한다(추천글은 다른 사람이 쓴 글이 들어가는 칸이라서).
 */
function asText_(v) {
  return (typeof v === 'string' && /^[=+\-@]/.test(v)) ? "'" + v : v;
}

/** 다른 셀러에게 보여줄 라벨 사진은 이 앱이 드라이브에 올린 주소만 허용한다(외부 추적 이미지 방지) */
function safePhotoUrl_(v) {
  var s = String(v || '').trim();
  return /^https:\/\/(lh3\.googleusercontent\.com|drive\.google\.com)\//.test(s) ? s : '';
}

/** 같은 와인인지 묶는 기준: 와인명(대소문자·공백 차이 무시) + 빈티지 */
function recGroupKey_(name, vintage) {
  return String(name || '').toLowerCase().replace(/\s+/g, ' ').trim() + '|' + String(vintage || '').trim();
}

/**
 * 추천에 쓰는 구매가격을 정리한다. "선물받음"이거나 0보다 큰 숫자(원)만 받는다.
 * "38,000원"·"38000 원"처럼 적어도 숫자만 남긴다. 맞지 않으면 빈 문자열.
 */
function normRecPrice_(v) {
  var s = String(v === undefined || v === null ? '' : v).trim();
  if (!s) return '';
  if (s.replace(/\s+/g, '') === GIFT_PRICE) return GIFT_PRICE;
  var digits = s.replace(/[,\s원]/g, '');
  if (!/^\d+$/.test(digits) || Number(digits) <= 0) return '';
  return String(Number(digits));
}

/** 추천 시트 (없으면 만든다). 이미 있으면 비어 있는 제목 칸만 채우고, 다른 제목이 있으면 멈춘다. */
function recSheet_() {
  var ss = getSS_();
  var sh = ss.getSheetByName(REC_SHEET);
  if (!sh) {
    sh = ss.insertSheet(REC_SHEET);
    sh.getRange(1, 1, 1, REC_COLUMNS.length).setValues([REC_COLUMNS]);
    sh.hideSheet();
    return sh;
  }
  var cur = sh.getRange(1, 1, 1, REC_COLUMNS.length).getValues()[0];
  REC_COLUMNS.forEach(function (name, i) {
    var have = String(cur[i] || '').trim();
    if (have === name) return;
    if (have) throw new Error('추천 시트 ' + (i + 1) + '번째 칸 제목이 "' + have + '"예요("' + name + '"이어야 해요). 덮어쓰지 않고 멈췄어요');
    sh.getRange(1, i + 1).setValue(name);
  });
  return sh;
}

function recRows_(sh) {
  var last = sh.getLastRow();
  if (last < 2) return [];
  var values = sh.getRange(2, 1, last - 1, REC_COLUMNS.length).getValues();
  return values.map(function (r, i) {
    var o = { rowIndex: i + 2 };
    REC_COLUMNS.forEach(function (c, j) { o[c] = r[j]; });
    return o;
  });
}

/** 모든 셀러가 올린 추천 목록 (최근 순). 내 추천에는 mine:true가 붙는다. */
function getRecommendations(token) {
  var meUser = requireUser_(token);
  var me = String(meUser['아이디']);
  var isAdmin = me === adminId_();
  var rows = recRows_(recSheet_()).filter(function (r) { return r['상태'] === REC_ACTIVE; });
  if (!rows.length) return [];

  // 이름은 사용자 시트의 지금 이름을 우선 쓴다(추천 뒤에 이름이 바뀌어도 맞게)
  var names = {};
  userRows_().forEach(function (u) { names[String(u['아이디']).trim()] = String(u['이름'] || ''); });

  // 추천한 사람이 원래 와인을 휴지통으로 보냈으면 추천도 안 보인다(되살리면 다시 보임).
  // 와인 행 번호가 밀렸을 수도 있으니 와인명·소유자가 그대로일 때만 상태를 믿는다.
  var all = getSheet_().getDataRange().getValues();
  var headers = all[0] || [];
  var nameIdx = headers.indexOf('와인명'), ownerIdx = headers.indexOf(OWNER_COLUMN), statusIdx = headers.indexOf('상태');
  function sourceDeleted(r) {
    if (nameIdx === -1 || ownerIdx === -1 || statusIdx === -1) return false;
    var src = all[Number(r['와인행']) - 1];
    if (!src || Number(r['와인행']) < 2) return false;
    if (String(src[nameIdx]).trim() !== String(r['와인명']).trim()) return false;
    if (String(src[ownerIdx]).trim() !== String(r['추천인']).trim()) return false;
    return src[statusIdx] === DELETED_STATUS;
  }

  // "나도 마셨어요" — 게시글(같은 와인 묶음)마다 누가 눌렀는지
  var drank = drankByGroup_();

  var out = [];
  rows.forEach(function (r) {
    if (sourceDeleted(r)) return;
    var who = String(r['추천인']).trim();
    var key = recGroupKey_(r['와인명'], r['빈티지']);
    var drankIds = drank[key] || [];
    out.push({
      rowIndex: r.rowIndex,
      '추천일': fmtDateMaybe_(r['추천일']),
      '추천인이름': names[who] || String(r['추천인이름'] || '') || who,
      '와인명': String(r['와인명'] || ''),
      '종류': String(r['종류'] || ''),
      '품종': String(r['품종'] || ''),
      '빈티지': String(r['빈티지'] || ''),
      '생산지/국가': String(r['생산지/국가'] || ''),
      '평점': r['평점'] === '' ? '' : Number(r['평점']) || '',
      '추천글': String(r['추천글'] || ''),
      '라벨사진': safePhotoUrl_(r['라벨사진']),
      '구매가격': String(r['구매가격'] === undefined ? '' : r['구매가격']),
      '묶음키': key,
      '마셨어요': drankIds.map(function (id) { return names[id] || id; }),
      drankByMe: drankIds.indexOf(me) !== -1,
      // 내 추천에만 원래 와인 행을 알려준다(상세 화면에서 "이미 추천함"을 표시하려고)
      '와인행': who === me ? Number(r['와인행']) : '',
      mine: who === me,
      canCancel: who === me || isAdmin
    });
  });
  out.sort(function (a, b) { return String(b['추천일']).localeCompare(String(a['추천일'])) || b.rowIndex - a.rowIndex; });
  return out.slice(0, REC_LIST_MAX);
}

/**
 * 내가 마신 와인을 추천 탭에 올린다. 기존 추천은 절대 덮어쓰지 않고 항상 새 줄로 남긴다.
 *  - price: 구매가격(원) 또는 "선물받음". 안 보내면(예전 화면) 와인에 적힌 구매가격을 쓰고,
 *    그것도 없으면 거절한다. 와인의 구매가격 칸이 비어 있을 때만 그 값을 와인에도 적어 둔다.
 *  - 내가 이 와인을 이미 추천했으면 again이 true일 때만 올리고, 아니면 alreadyRecommended로 알려준다.
 *  - 다른 사람이 같은 와인을 이미 추천했으면 그 게시글의 추가 추천이 된다(addedTo로 알려줌).
 * expectedName은 updateWine과 같은 안전장치(그 사이 행이 밀렸으면 거절).
 */
function recommendWine(token, rowIndex, comment, expectedName, price, again) {
  var meUser = requireUser_(token);
  var me = String(meUser['아이디']);
  var sheet = requireOwnedRow_(me, rowIndex);
  var headers = getHeaders_();
  rowIndex = Number(rowIndex);
  assertRowStillMatches_(sheet, headers, rowIndex, expectedName);
  // 새 API라 예전 화면이 없다 — 행이 밀려 엉뚱한 와인이 공유되지 않게 와인명 확인을 필수로 한다
  if (expectedName === undefined || expectedName === null || String(expectedName).trim() === '') {
    return { error: '화면을 새로고침한 뒤 다시 시도해주세요' };
  }
  var row = sheet.getRange(rowIndex, 1, 1, headers.length).getValues()[0];
  var pick = function (h) { var i = headers.indexOf(h); return i === -1 ? '' : row[i]; };
  if (pick('상태') !== '마심') return { error: '마신 와인만 추천할 수 있어요' };
  var wineName = String(pick('와인명') || '').trim();
  if (!wineName) return { error: '와인 이름이 없어요' };
  var givenPrice = price !== undefined && price !== null && String(price).trim() !== '';
  var recPrice = normRecPrice_(givenPrice ? price : pick('구매가격'));
  if (!recPrice) {
    return { error: givenPrice ? '구매가격은 숫자(원)로 적거나 "선물받음"을 골라주세요' : '추천하려면 구매가격을 적어주세요(선물받았으면 "선물받음")', needPrice: true };
  }
  comment = String(comment || '').trim().slice(0, REC_COMMENT_MAX);
  var rating = pick('평점');
  var key = recGroupKey_(wineName, pick('빈티지'));
  again = again === true || again === 'true';

  var sh = recSheet_();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new Error('잠시 후 다시 시도해주세요');
  try {
    var active = recRows_(sh).filter(function (r) { return r['상태'] === REC_ACTIVE; });
    var sameWine = active.filter(function (r) { return recGroupKey_(r['와인명'], r['빈티지']) === key; });
    var mineBefore = sameWine.filter(function (r) { return String(r['추천인']).trim() === me; });
    if (mineBefore.length && !again) {
      return {
        error: '이미 추천한 와인이에요', alreadyRecommended: true,
        count: mineBefore.length, lastDate: fmtDateMaybe_(mineBefore[mineBefore.length - 1]['추천일'])
      };
    }
    var rec = {
      '추천일': todayStr_(), '추천인': me, '추천인이름': String(meUser['이름'] || ''), '와인행': rowIndex,
      '와인명': wineName, '종류': pick('종류'), '품종': pick('품종'), '빈티지': pick('빈티지'),
      '생산지/국가': pick('생산지/국가'), '평점': rating, '추천글': comment, '라벨사진': pick('라벨사진'),
      '상태': REC_ACTIVE, '취소일': '', '구매가격': recPrice
    };
    sh.appendRow(REC_COLUMNS.map(function (c) { return asText_(rec[c] instanceof Date ? fmtDateMaybe_(rec[c]) : rec[c]); }));
    var newRow = sh.getLastRow();

    // 와인의 구매가격 칸이 비어 있으면(수식도 없으면) 이번에 적은 값을 와인에도 남긴다 — 있는 값은 안 바꾼다
    var priceCol = headers.indexOf('구매가격') + 1;
    var savedToWine = false;
    if (givenPrice && priceCol > 0 && String(pick('구매가격')).trim() === '') {
      // 쓰기 직전에 그 행이 아직 같은 와인이고 칸이 여전히 비어 있는지 다시 확인한다
      assertRowStillMatches_(sheet, headers, rowIndex, wineName);
      var cell = sheet.getRange(rowIndex, priceCol);
      if (!cell.getFormulas()[0][0] && String(cell.getValues()[0][0]).trim() === '') {
        cell.setValue(recPrice); savedToWine = true;
      }
    }
    return {
      ok: true, rowIndex: newRow, price: recPrice, savedPriceToWine: savedToWine,
      addedTo: sameWine.length ? true : false, again: mineBefore.length > 0
    };
  } finally {
    lock.releaseLock();
  }
}

/** 추천 취소(행은 남기고 상태만 취소됨). 내 추천만, 관리자는 누구 것이든 내릴 수 있다. */
function cancelRecommendation(token, recRow, expectedName) {
  var me = String(requireUser_(token)['아이디']);
  var sh = recSheet_();
  recRow = Number(recRow);
  if (!recRow || recRow < 2 || recRow > sh.getLastRow()) throw new Error('없는 추천이에요');
  var r = recRows_(sh)[recRow - 2];
  if (String(r['추천인']).trim() !== me && me !== adminId_()) throw new Error('내 추천이 아니에요');
  if (expectedName === undefined || expectedName === null || String(expectedName).trim() === '' ||
      String(r['와인명']).trim() !== String(expectedName).trim()) {
    throw new Error('그 사이 목록이 바뀌었어요. 새로고침 후 다시 시도해주세요');
  }
  if (r['상태'] !== REC_ACTIVE) return { ok: true, already: true };
  sh.getRange(recRow, REC_COLUMNS.indexOf('상태') + 1).setValue(REC_CANCELED);
  sh.getRange(recRow, REC_COLUMNS.indexOf('취소일') + 1).setValue(todayStr_());
  return { ok: true };
}

/* ===================== 추천 게시글 "나도 마셨어요" =====================
 * 추천 탭의 게시글(같은 와인 묶음)에 좋아요처럼 "나도 마셨어요"를 눌러 둔다.
 *  - 행을 지우지 않는다: 다시 누르면(취소) 상태=취소됨으로만 바꾸고, 또 누르면 새 줄을 붙인다.
 *  - 칸 순서(DRANK_COLUMNS)로 읽고 쓰므로 새 칸은 항상 맨 뒤에 추가한다.
 *  - 내 와인 시트(셀러·기록)는 건드리지 않는다.
 */
var DRANK_SHEET = '추천마셨어요';
var DRANK_COLUMNS = ['묶음키', '와인명', '사용자', '상태', '날짜', '취소일'];
var DRANK_ACTIVE = '마심';

function drankSheet_() {
  var ss = getSS_();
  var sh = ss.getSheetByName(DRANK_SHEET);
  if (!sh) {
    sh = ss.insertSheet(DRANK_SHEET);
    sh.getRange(1, 1, 1, DRANK_COLUMNS.length).setValues([DRANK_COLUMNS]);
    sh.hideSheet();
    return sh;
  }
  var cur = sh.getRange(1, 1, 1, DRANK_COLUMNS.length).getValues()[0];
  DRANK_COLUMNS.forEach(function (name, i) {
    var have = String(cur[i] || '').trim();
    if (have === name) return;
    if (have) throw new Error('마셨어요 시트 ' + (i + 1) + '번째 칸 제목이 "' + have + '"예요("' + name + '"이어야 해요). 덮어쓰지 않고 멈췄어요');
    sh.getRange(1, i + 1).setValue(name);
  });
  return sh;
}

function drankRows_(sh) {
  var last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, DRANK_COLUMNS.length).getValues().map(function (r, i) {
    var o = { rowIndex: i + 2 };
    DRANK_COLUMNS.forEach(function (c, j) { o[c] = r[j]; });
    return o;
  });
}

/** 묶음키 → 마셨어요를 누른 아이디 목록(누른 순서) */
function drankByGroup_() {
  var out = {};
  drankRows_(drankSheet_()).forEach(function (r) {
    if (r['상태'] !== DRANK_ACTIVE) return;
    var k = String(r['묶음키']).replace(/^'/, '');
    var id = String(r['사용자']).trim();
    if (!out[k]) out[k] = [];
    if (out[k].indexOf(id) === -1) out[k].push(id);
  });
  return out;
}

/**
 * 추천 게시글에 "나도 마셨어요"를 누르거나 취소한다(토글). recRow는 그 게시글의 추천 한 줄,
 * expectedName은 그 추천의 와인명(그 사이 목록이 바뀌었으면 거절).
 */
function toggleDrankRec(token, recRow, expectedName) {
  var me = String(requireUser_(token)['아이디']);
  var rsh = recSheet_();
  recRow = Number(recRow);
  if (!recRow || recRow < 2 || recRow > rsh.getLastRow()) throw new Error('없는 추천이에요');
  var rec = recRows_(rsh)[recRow - 2];
  if (expectedName === undefined || expectedName === null || String(expectedName).trim() === '' ||
      String(rec['와인명']).trim() !== String(expectedName).trim()) {
    throw new Error('그 사이 목록이 바뀌었어요. 새로고침 후 다시 시도해주세요');
  }
  if (rec['상태'] !== REC_ACTIVE) return { error: '내려간 추천이에요. 새로고침해주세요' };
  var key = recGroupKey_(rec['와인명'], rec['빈티지']);

  var sh = drankSheet_();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new Error('잠시 후 다시 시도해주세요');
  try {
    var mine = drankRows_(sh).filter(function (r) {
      return r['상태'] === DRANK_ACTIVE && String(r['사용자']).trim() === me &&
        String(r['묶음키']).replace(/^'/, '') === key;
    });
    var drank;
    if (mine.length) {
      mine.forEach(function (r) {
        sh.getRange(r.rowIndex, DRANK_COLUMNS.indexOf('상태') + 1).setValue(REC_CANCELED);
        sh.getRange(r.rowIndex, DRANK_COLUMNS.indexOf('취소일') + 1).setValue(todayStr_());
      });
      drank = false;
    } else {
      var row = { '묶음키': key, '와인명': String(rec['와인명']), '사용자': me, '상태': DRANK_ACTIVE, '날짜': todayStr_(), '취소일': '' };
      sh.appendRow(DRANK_COLUMNS.map(function (c) { return asText_(row[c]); }));
      drank = true;
    }
  } finally {
    lock.releaseLock();
  }
  var names = {};
  userRows_().forEach(function (u) { names[String(u['아이디']).trim()] = String(u['이름'] || ''); });
  var ids = drankByGroup_()[key] || [];
  return { ok: true, drank: drank, '마셨어요': ids.map(function (id) { return names[id] || id; }) };
}

/* ===================== 내 잔 ===================== */

var GLASS_SHEET = '내잔';
var GLASS_COLUMNS = ['이름', '소유자'];

/** 잔 시트 (없으면 만든다) */
function glassSheet_() {
  var ss = getSS_();
  var sh = ss.getSheetByName(GLASS_SHEET);
  if (!sh) {
    sh = ss.insertSheet(GLASS_SHEET);
    sh.getRange(1, 1, 1, GLASS_COLUMNS.length).setValues([GLASS_COLUMNS]);
    sh.hideSheet();
  }
  return sh;
}

/** 내가 등록해둔 잔 목록 */
function getGlasses(token) {
  var me = String(requireUser_(token)['아이디']);
  var sheet = glassSheet_();
  var last = sheet.getLastRow();
  if (last < 2) return [];
  var values = sheet.getRange(2, 1, last - 1, GLASS_COLUMNS.length).getValues();
  var out = [];
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][1]).trim() !== me) continue;
    out.push({ rowIndex: i + 2, '이름': values[i][0] });
  }
  return out;
}

/** 잔 추가 (같은 이름 중복 등록 방지). rowIndex를 돌려줘서 클라이언트가 다시 목록을 안 불러오고 바로 추가할 수 있게 한다. */
function addGlass(token, name) {
  var me = String(requireUser_(token)['아이디']);
  name = String(name || '').trim();
  if (!name) return { error: '잔 이름을 적어주세요' };
  var existing = getGlasses(token);
  if (existing.some(function (g) { return g['이름'] === name; })) return { error: '이미 등록된 잔이에요' };
  var sheet = glassSheet_();
  sheet.appendRow([name, me]);
  return { ok: true, rowIndex: sheet.getLastRow() };
}

/** 잔 삭제 */
function deleteGlass(token, rowIndex) {
  var me = String(requireUser_(token)['아이디']);
  var sheet = glassSheet_();
  rowIndex = Number(rowIndex);
  if (!rowIndex || rowIndex < 2 || rowIndex > sheet.getLastRow()) throw new Error('없는 잔이에요');
  if (String(sheet.getRange(rowIndex, 2).getValue()).trim() !== me) throw new Error('내 잔이 아니에요');
  sheet.deleteRow(rowIndex);
  return { ok: true };
}

/**
 * 라벨/직접입력으로 못 채운 정보를 AI 한 번 호출로 몰아서 보충한다:
 *  - 품종·생산지(비어 있을 때만 — 와인명으로 미루어 일반적으로 알려진 정보만 채움)
 *  - 서빙온도·에어링(디캔팅) 시간
 *  - 잔 추천 두 가지: 완벽한잔(내가 뭘 갖고 있든 이상적으로 맞는 잔) /
 *    내잔추천(내가 등록해둔 잔 목록 중 가장 잘 맞는 것, 없거나 마땅치 않으면 null)
 *  - 추천 음식 두 가지: 베스트페어링(구하기 쉬운지와 무관하게 가장 이상적인 페어링) /
 *    추천 페어링(한국에서 흔히 배달·구매하는 음식 위주 — 정통 페어링이 아니어도
 *    그럭저럭 어울리면 추천하되, 별점은 편의성이 아니라 실제 어울림 정도로만 매김)
 *  - 가격대(가격최소~가격최대 범위로 추정, 확실하면 최소=최대)
 *  - 와인 스타일 네 가지(당도·산도·타닌·바디감, 각 1~5) — 상세 화면의 스타일 차트용
 *  - 테이스팅 노트(외관·향·맛·피니시를 한국어 두세 문장으로) — 상세 화면에 보여준다
 * 잔 두 가지와 음식 두 목록 모두 5점 만점 별점이 붙는다(완벽할 때만 5점).
 * 빈티지는 절대 채우지 않는다 — 실제 병에 인쇄된 사실이라 AI가 추측하면 틀릴 수 있다.
 * 이미 값이 있는 필드는 절대 덮어쓰지 않고, 새로 채운 값만 시트에 저장해서
 * 다음엔 다시 AI를 부르지 않는다.
 */
function suggestWineInfo(token, rowIndex) {
  var me = String(requireUser_(token)['아이디']);
  var sheet = requireOwnedRow_(me, rowIndex);
  var headers = getHeaders_();
  var row = sheet.getRange(rowIndex, 1, 1, headers.length).getValues()[0];
  var wine = {};
  headers.forEach(function (h, i) { wine[h] = row[i]; });

  var myGlasses = getGlasses(token).map(function (g) { return g['이름']; });
  var glassText = myGlasses.length
    ? ('내가 가진 잔 목록: ' + JSON.stringify(myGlasses) + '\n"내잔추천"에는 이 중에서 이 와인에 가장 잘 맞는 잔을 하나 골라 넣어라. 아무리 봐도 마땅한 게 없으면 내잔추천은 null로 남겨라.')
    : '등록해둔 잔이 없으니 "내잔추천"은 null로 남겨라.';

  var missing = [];
  if (!wine['품종']) missing.push('품종');
  if (!wine['생산지/국가']) missing.push('생산지_국가');
  var missingText = missing.length
    ? ('\n\n이 와인은 아직 ' + JSON.stringify(missing) + ' 정보가 비어 있다. 와인명(생산자·원산지 명칭)으로 미루어 ' +
      '일반적으로 알려진 정보면 채워 넣고, 전혀 짐작이 안 가면 빈 문자열로 남겨라.')
    : '';

  var prompt = '너는 소믈리에다. 아래 와인 정보를 보고 서빙 방법, 어울리는 잔, 어울리는 음식, 와인 배경, 가격대를 추천해라.\n' +
    JSON.stringify({ 와인명: wine['와인명'], 종류: wine['종류'], 품종: wine['품종'], 생산지: wine['생산지/국가'], 빈티지: wine['빈티지'] }) +
    missingText + '\n\n' + glassText + '\n\n' +
    '"완벽한잔"에는 내가 뭘 가지고 있는지와 무관하게 이 와인에 이상적으로 가장 잘 맞는 잔 종류를 넣어라. ' +
    '음식 추천은 두 가지로 나눠서 해라 — ' +
    '"베스트페어링"에는 구하기 쉬운지와 무관하게 이 와인에 정말 이상적으로 어울리는 음식을 2~4가지 적어라. ' +
    '"한국페어링"에는 한국에서 흔히 배달시켜 먹거나 사 먹는 음식(예: 햄버거, 보쌈, 족발, 피자, 치킨 등)을 ' +
    '적극적으로 후보에 넣어서 2~4가지를 적어라 — 완벽한 정통 페어링이 아니어도 이 와인과 그럭저럭 잘 어울리면 ' +
    '추천해도 된다(정말 안 어울리면 빼라). 편하고 흔하다고 별점을 후하게 주지는 말고, 실제로 어울리는 만큼만 ' +
    '정직하게 매겨라 — 3~4점짜리 추천이어도 괜찮다. ' +
    '두 목록이 겹쳐도 되고, 한국페어링이 곧 베스트인 경우도 있다. ' +
    '"배경"에는 이 와인/생산자에 대해 알려진 이야기(스타일, 유명한 이유, 등급, 자매 와인 등)를 한국어로 두세 문장 적어라. ' +
    '아는 게 전혀 없으면 빈 문자열로 남겨라. ' +
    '"가격최소"/"가격최대"에는 한국 시장 기준 대략적인 소매가 범위를 원화 숫자로 추정해라(예: 70000, 90000 — 확실하면 둘을 같게 써도 된다). ' +
    '전혀 짐작이 안 가면 둘 다 0으로 남겨라. ' +
    '잔 두 개(완벽한잔, 내잔추천)와 음식 두 목록(베스트페어링, 한국페어링) 모두 5점 만점 별점을 매겨라 — ' +
    '정말 완벽하게 어울릴 때만 5점을 주고, 자신 없으면 4점 이하로 줘라.\n\n' +
    '"당도"/"산도"/"타닌"/"바디감"에는 이 와인의 맛 스타일을 1~5 숫자로 매겨라(잘 모르는 와인이어도 종류·품종· ' +
    '생산지로 미루어 그 스타일의 일반적인 특성을 추정해라 — 절대 빈 값으로 남기지 마라). ' +
    '"당도"는 1=아주 드라이 ~ 5=아주 달콤, "산도"는 1=밋밋함 ~ 5=톡 쏘는 신맛, ' +
    '"타닌"은 1=부드러움 ~ 5=떫음(화이트·로제·스파클링처럼 타닌이 거의 없는 와인은 1~2로 낮게), ' +
    '"바디감"은 1=가벼움 ~ 5=묵직함으로 매겨라.\n\n' +
    '"테이스팅노트"에는 이 와인을 마셨을 때 기대할 수 있는 색·향·맛·피니시를 한국어 두세 문장으로 적어라 ' +
    '(예: 체리·자두 같은 검붉은 과실 향에 바닐라와 오크 뉘앙스, 부드러운 타닌과 긴 피니시). ' +
    '이 와인 자체에 대해 알려진 노트가 없으면 종류·품종·생산지로 미루어 일반적인 특성을 적어라.\n\n' +
    drinkWindowPromptText_(wine['빈티지'], wine['등록일']) +
    '아래 JSON으로만 답해라.\n' +
    '{"품종":"...", "생산지_국가":"...", ' +
    '"서빙온도":"예: 16-18°C", "에어링시간":"예: 디캔팅 30분 또는 필요 없음", ' +
    '"완벽한잔":{"이름":"...","별점":1~5}, "내잔추천":{"이름":"...","별점":1~5} 또는 null, ' +
    '"베스트페어링":{"내용":"...","별점":1~5}, "한국페어링":{"내용":"...","별점":1~5}, ' +
    '"배경":"...", "가격최소":숫자, "가격최대":숫자, ' +
    '"당도":1~5, "산도":1~5, "타닌":1~5, "바디감":1~5, "테이스팅노트":"...", "음용시작":연도, "음용종료":연도}';

  var result = callGemini_([{ text: prompt }]);
  if (!result) throw new Error('추천을 만들지 못했어요');

  var priceMin = parseInt(result['가격최소'], 10) || 0;
  var priceMax = parseInt(result['가격최대'], 10) || 0;
  var priceText = '';
  if (priceMin > 0 || priceMax > 0) {
    var lo = priceMin || priceMax, hi = priceMax || priceMin;
    priceText = (lo === hi ? lo.toLocaleString('ko-KR') : lo.toLocaleString('ko-KR') + '~' + hi.toLocaleString('ko-KR')) + '원 (추정)';
  }

  var updates = {
    '품종': result['품종'] || '',
    '생산지/국가': result['생산지_국가'] || '',
    '서빙온도': result['서빙온도'] || '',
    '에어링시간': result['에어링시간'] || '',
    '완벽한잔': (result['완벽한잔'] && result['완벽한잔']['이름']) || '',
    '완벽한잔별점': (result['완벽한잔'] && result['완벽한잔']['별점']) || '',
    '내잔추천': (result['내잔추천'] && result['내잔추천']['이름']) || '',
    '내잔추천별점': (result['내잔추천'] && result['내잔추천']['별점']) || '',
    '베스트페어링': (result['베스트페어링'] && result['베스트페어링']['내용']) || '',
    '베스트페어링별점': (result['베스트페어링'] && result['베스트페어링']['별점']) || '',
    '추천 페어링': (result['한국페어링'] && result['한국페어링']['내용']) || '',
    '추천페어링별점': (result['한국페어링'] && result['한국페어링']['별점']) || '',
    '와인배경': result['배경'] || '',
    // AI 추정치라는 걸 분명히 하려고 값 자체에 "(추정)"을 붙여둔다 — 실제로 지불한 가격과
    // 혼동되지 않게. 사용자가 실제 가격을 알면 수정 화면에서 언제든 덮어쓸 수 있다.
    '평균가격(국내·원)': priceText,
    '당도': parseInt(result['당도'], 10) || '',
    '산도': parseInt(result['산도'], 10) || '',
    '타닌': parseInt(result['타닌'], 10) || '',
    '바디감': parseInt(result['바디감'], 10) || '',
    '테이스팅노트': result['테이스팅노트'] || '',
    '음용적기': drinkWindowValue_(result, wine['빈티지'], wine['등록일'])
  };

  // 원래 비어 있던 필드만 채워서 저장 — 이미 값이 있으면 덮어쓰지 않는다.
  // 예전엔 필드마다 setValue를 따로 불러서 한 와인에 최대 14번 시트에 썼다(느림).
  // 지금은 행을 한 번 다시 읽어 메모리에서 고친 뒤 한 번에 되쓴다(읽기 1 + 쓰기 1).
  // 다시 읽는 이유: 위 Gemini 호출에 몇 초가 걸려서, 그 사이 사용자가 수정 화면에서
  // 직접 채웠을 수 있다 — 그 값을 덮어쓰지 않으려고 가장 최신 상태를 기준으로 판단한다.
  var freshRange = sheet.getRange(rowIndex, 1, 1, headers.length);
  var fresh = freshRange.getValues()[0];
  // AI를 기다리는 사이 그 행이 다른 와인으로 바뀌었으면(행이 밀림) 엉뚱한 와인에 쓰지 않는다
  var nameIdx = headers.indexOf('와인명');
  if (nameIdx !== -1 && String(fresh[nameIdx]).trim() !== String(row[nameIdx]).trim()) {
    throw new Error('그 사이 목록이 바뀌었어요. 새로고침 후 다시 시도해주세요');
  }
  // 행 전체를 되쓰기 때문에, 수식이 있는 칸은 계산 결과가 아니라 수식 그대로 되돌려 쓴다
  var formulas = freshRange.getFormulas()[0];
  var out = {};
  var changed = false;
  Object.keys(updates).forEach(function (h) {
    var idx = headers.indexOf(h);
    if (idx === -1) { out[h] = ''; return; }
    // 음용 적기는 빈티지를 기준으로 계산한 값이라, 사용자가 빈티지를 고친 뒤엔 옛 값이
    // 틀린 정보가 된다. 그때만 예외로 새 값으로 바꾼다(다른 칸은 절대 덮어쓰지 않음).
    var stale = h === '음용적기' && fresh[idx] && !drinkWindowMatches_(fresh[idx], fresh[headers.indexOf('빈티지')]);
    if (fresh[idx] && !stale) { // 이미 값이 있으면 그대로 둔다
      out[h] = STYLE_COLUMNS.indexOf(h) !== -1 ? styleScoreValue_(fresh[idx]) : fresh[idx];
      return;
    }
    if (updates[h] === '') { out[h] = ''; return; }
    // AI를 기다리는 사이 빈티지가 바뀌었으면 옛 빈티지로 계산한 적기는 쓰지 않는다
    if (h === '음용적기' && !drinkWindowMatches_(updates[h], fresh[headers.indexOf('빈티지')])) { out[h] = fresh[idx]; return; }
    fresh[idx] = updates[h];
    out[h] = updates[h];
    changed = true;
  });

  // AI가 아무것도 못 채운 와인이라도 "물어는 봤다"고 남긴다 — 이게 없으면 상세를 열
  // 때마다 영원히 같은 질문을 다시 해서 매번 느리고 API 비용도 계속 나간다.
  var stampIdx = headers.indexOf('정보갱신일');
  if (stampIdx !== -1) {
    fresh[stampIdx] = todayStr_();
    out['정보갱신일'] = fresh[stampIdx];
    changed = true;
  }

  if (changed) {
    formulas.forEach(function (f, i) { if (f) fresh[i] = f; });
    freshRange.setValues([fresh]);
  }
  return out;
}

/**
 * 사진 폴더를 매번 이름으로 검색하면(DriveApp.getFoldersByName) 느리다.
 * 한 번 찾은 폴더 ID를 스크립트 속성에 저장해두고 다음부터는 ID로 바로 연다.
 */
function photoFolder_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('PHOTO_FOLDER_ID');
  if (id) {
    try { return DriveApp.getFolderById(id); } catch (err) { /* 폴더가 지워졌으면 아래에서 새로 찾는다 */ }
  }
  var folders = DriveApp.getFoldersByName(PHOTO_FOLDER_NAME);
  var folder = folders.hasNext() ? folders.next() : DriveApp.createFolder(PHOTO_FOLDER_NAME);
  props.setProperty('PHOTO_FOLDER_ID', folder.getId());
  return folder;
}

function savePhoto_(dataUrl, name) {
  var m = /^data:(image\/\w+);base64,(.+)$/.exec(dataUrl);
  if (!m) throw new Error('잘못된 이미지 형식입니다');
  var mimeType = m[1];
  var base64 = m[2];
  var blob = Utilities.newBlob(Utilities.base64Decode(base64), mimeType, name + '_' + Date.now());

  var folder = photoFolder_();
  var file = folder.createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  // drive.google.com/uc?id=... 는 <img>로 바로 못 띄우는 경우가 많아졌다(바이러스 검사
  // 경고 페이지로 리다이렉트되거나 임베드가 막힘). googleusercontent CDN 주소가 안정적이다.
  return 'https://lh3.googleusercontent.com/d/' + file.getId() + '=s1000';
}

/* ===================== Gemini 공용 ===================== */

var GEMINI_MODEL = 'gemini-3.6-flash';

/** Gemini 호출 후 JSON 응답을 파싱해서 반환. parts는 [{text:..}, {inline_data:..}] 형태. */
function callGemini_(parts) {
  useAiQuota_();
  var apiKey = prop_('GEMINI_API_KEY');
  if (apiKey) apiKey = apiKey.trim();
  if (!apiKey) throw new Error('GEMINI_API_KEY가 설정되지 않았어요 (스크립트 속성에 추가해주세요)');

  var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + GEMINI_MODEL + ':generateContent?key=' + encodeURIComponent(apiKey);
  var body = JSON.stringify({
    contents: [{ parts: parts }],
    generationConfig: { responseMimeType: 'application/json' }
  });

  // 429(요청이 몰림)/503(모델이 일시적으로 붐빔)은 구글 쪽 안내대로 "잠시 후 다시
  // 시도하면" 대부분 풀린다. 사용자가 직접 재시도 버튼을 누르게 하지 않고 여기서
  // 짧게 쉬었다 몇 번 더 해본다 — 그래도 안 되면 그때 가서 알기 쉬운 안내로 넘어간다.
  var status, resp;
  var maxAttempts = 3;
  for (var attempt = 1; attempt <= maxAttempts; attempt++) {
    resp = UrlFetchApp.fetch(url, { method: 'post', contentType: 'application/json', payload: body, muteHttpExceptions: true });
    status = resp.getResponseCode();
    if ((status === 429 || status === 503) && attempt < maxAttempts) {
      Utilities.sleep(1500 * attempt);
      continue;
    }
    break;
  }

  if (status === 401 || status === 403) {
    throw new Error('GEMINI_API_KEY가 잘못됐거나 만료됐어요. https://aistudio.google.com/apikey 에서 키를 다시 확인하고 스크립트 속성에 다시 저장한 뒤, 배포 관리 → 새 버전으로 재배포해주세요. (' + status + ')');
  }
  if (status === 404 && /is no longer available/.test(resp.getContentText())) {
    throw new Error('AI 모델(' + GEMINI_MODEL + ')이 구글에서 서비스 종료됐어요. Code.gs의 GEMINI_MODEL 값을 https://ai.google.dev/gemini-api/docs/models 에서 최신 모델 이름으로 바꾸고 재배포해주세요. (404)');
  }
  if (status === 429 || status === 503) {
    throw new Error('지금 AI 서버가 많이 붐벼요. 잠시 후(1분 정도) 다시 시도해주세요. (' + status + ')');
  }
  if (status !== 200) {
    throw new Error('AI 호출 실패 (' + status + '): ' + resp.getContentText().slice(0, 200));
  }
  var json = JSON.parse(resp.getContentText());
  if (!json.candidates || !json.candidates.length) throw new Error('AI가 응답하지 않았어요');

  var text = json.candidates[0].content.parts[0].text;
  text = text.replace(/```json/g, '').replace(/```/g, '').trim();
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error('AI 응답을 해석하지 못했어요: ' + text.slice(0, 150));
  }
}

/** dataURL을 Gemini inline_data 파트로 변환 */
function imagePart_(photoDataUrl) {
  var m = /^data:(image\/\w+);base64,(.+)$/.exec(photoDataUrl);
  if (!m) throw new Error('잘못된 이미지 형식입니다');
  return { inline_data: { mime_type: m[1], data: m[2] } };
}

var WINE_FIELDS_SPEC = '{"와인명":"","종류":"레드/화이트/스파클링/로제/주정강화 중 하나","품종":"","생산지_국가":"","빈티지":""}';

/**
 * 라벨 사진 1장 → 와인 1병 정보 추출.
 * 반환: { 와인명, 종류, 품종, 생산지_국가, 빈티지 }
 */
function recognizeLabel(token, photoDataUrl) {
  requireUser_(token);
  var prompt = '이 사진은 와인 라벨입니다. 아래 JSON 형식으로만 답하세요.\n' +
    WINE_FIELDS_SPEC + '\n' +
    '와인명·빈티지는 라벨에 실제로 인쇄된 대로만 읽어라(추측 금지) — 안 보이면 빈 문자열로 둬라. ' +
    '종류·품종·생산지는 라벨에 글자로 안 적혀 있어도, 원산지 명칭(AOC/DOC 등)이나 생산자로 미루어 ' +
    '일반적으로 알려진 정보라면 네 와인 지식으로 채워 넣어라(예: 프랑스 "Chablis"면 화이트/샤르도네/프랑스). ' +
    '그래도 전혀 짐작이 안 가면 빈 문자열로 둬라. ' +
    '와인명은 라벨에 적힌 원문 표기(주로 영문/이탈리아어 등)를 그대로 쓰고, 종류·품종·생산지는 한국어로 쓰세요.';
  var result = callGemini_([{ text: prompt }, imagePart_(photoDataUrl)]);
  // 인식 성공 시 사진을 여기서 미리 드라이브에 올려둔다. 그러면 나중에
  // addWine/updateWine에 이 URL을 그대로 넘겨서, 같은 사진을 두 번(인식할 때·
  // 저장할 때) 안 실어 날라도 된다 — 와인 추가 체감 속도의 절반은 이 중복 업로드였다.
  if (result && !result.error) {
    try {
      result._photoUrl = savePhoto_(photoDataUrl, result['와인명'] || 'wine');
    } catch (err) {
      // 사진 저장이 실패해도 인식 결과 자체는 그대로 돌려준다.
      // addWine이 원본 데이터를 받으면 그때 다시 시도된다.
    }
  }
  return result;
}

/**
 * 셀러 사진 1장 → 보이는 와인 여러 병을 한 번에 추출.
 * 이미 시트에 있는 와인은 existingRowIndex를 채워서 중복 추가를 막는다.
 * 반환: [{ 와인명, 종류, 품종, 생산지_국가, 빈티지, existingRowIndex }]
 */
function recognizeCellar(token, photoDataUrl) {
  requireUser_(token);
  var prompt = '이 사진은 와인 셀러(또는 와인 여러 병이 놓인 선반) 사진입니다. ' +
    '사진에서 식별 가능한 와인 병을 모두 찾아 JSON 배열로만 답하세요.\n' +
    '[' + WINE_FIELDS_SPEC + ']\n' +
    '각 병마다 하나의 객체를 만들고, 와인명·빈티지는 라벨에 실제로 인쇄된 대로만 읽어라(추측 금지, 안 보이면 빈 문자열). ' +
    '종류·품종·생산지는 라벨에 글자로 안 적혀 있어도 원산지 명칭·생산자로 미루어 일반적으로 알려진 정보면 채워 넣고, ' +
    '전혀 짐작이 안 가면 빈 문자열로 두세요. ' +
    '와인명조차 전혀 판독할 수 없는 병은 배열에서 제외하세요. ' +
    '와인명은 라벨 원문 표기 그대로, 종류·품종·생산지는 한국어로 쓰세요.';

  var result = callGemini_([{ text: prompt }, imagePart_(photoDataUrl)]);
  if (!result) return [];
  // 모델이 배열 대신 {wines:[...]} 로 감싸 주는 경우 대비
  var list = Array.isArray(result) ? result : (result.wines || result.list || []);

  var existing = getWines(token).wines;
  list.forEach(function (cand) {
    var match = findExisting_(existing, cand['와인명']);
    cand.existingRowIndex = match ? match.rowIndex : null;
    cand.existingStatus = match ? match['상태'] : null;
  });
  return list;
}

/** 와인명으로 기존 행 찾기 (대소문자/공백 무시, 부분 포함 허용) */
function findExisting_(wines, name) {
  if (!name) return null;
  var norm = function (s) { return String(s || '').toLowerCase().replace(/[\s,.'"-]/g, ''); };
  var target = norm(name);
  if (!target) return null;
  for (var i = 0; i < wines.length; i++) {
    var cur = norm(wines[i]['와인명']);
    if (!cur) continue;
    if (cur === target || cur.indexOf(target) !== -1 || target.indexOf(cur) !== -1) return wines[i];
  }
  return null;
}

/** 셀러 인식 결과 중 선택한 것들을 한 번에 추가 */
function addWines(token, list) {
  var me = String(requireUser_(token)['아이디']);
  if (!list || !list.length) return { added: 0 };
  var sheet = getSheet_();
  var headers = getHeaders_();
  var today = todayStr_();

  var rows = list.map(function (c) {
    return headers.map(function (h) {
      if (h === '상태') return '보유';
      if (h === '등록일') return today;
      if (h === '마신날짜') return '';
      if (h === '생산지/국가') return c['생산지_국가'] || c['생산지/국가'] || '';
      if (h === OWNER_COLUMN) return me;
      return c[h] || '';
    });
  });
  // 마지막 행 번호를 읽고 그 아래에 쓰는 사이에 다른 추가가 끼어들면 남의 행을 덮어쓸 수 있어서 잠근다
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new Error('잠시 후 다시 시도해주세요');
  try {
    var start = sheet.getLastRow() + 1;
    sheet.getRange(start, 1, rows.length, headers.length).setValues(rows);
    // 새 행 번호들 — 클라이언트가 이어서 suggestWineInfo로 테이스팅 노트 등을 채우는 데 쓴다
    var rowIndexes = rows.map(function (r, i) { return start + i; });
    return { added: rows.length, rowIndexes: rowIndexes };
  } finally {
    lock.releaseLock();
  }
}

/** 마심 표시: 상태→마심, 마신날짜/평점/한줄평/함께한음식 기록. expectedName은 updateWine과 같은 안전장치. */
function markDrunk(token, rowIndex, info, expectedName) {
  var me = String(requireUser_(token)['아이디']);
  var sheet = requireOwnedRow_(me, rowIndex);
  var headers = getHeaders_();
  assertRowStillMatches_(sheet, headers, Number(rowIndex), expectedName);
  sheet.getRange(rowIndex, colIndex1_(headers, '상태')).setValue('마심');
  sheet.getRange(rowIndex, colIndex1_(headers, '마신날짜')).setValue(todayStr_());
  if (info) {
    if (info['평점'] !== undefined) sheet.getRange(rowIndex, colIndex1_(headers, '평점')).setValue(info['평점']);
    if (info['한줄평']) sheet.getRange(rowIndex, colIndex1_(headers, '한줄평')).setValue(info['한줄평']);
    if (info['함께한음식']) sheet.getRange(rowIndex, colIndex1_(headers, '함께한음식')).setValue(info['함께한음식']);
    if (info['재구매의향']) sheet.getRange(rowIndex, colIndex1_(headers, '재구매의향')).setValue(info['재구매의향']);
  }
  return { ok: true };
}

/** 마심 취소(되돌리기) */
function unmarkDrunk(token, rowIndex, expectedName) {
  var me = String(requireUser_(token)['아이디']);
  var sheet = requireOwnedRow_(me, rowIndex);
  var headers = getHeaders_();
  assertRowStillMatches_(sheet, headers, Number(rowIndex), expectedName);
  sheet.getRange(rowIndex, colIndex1_(headers, '상태')).setValue('보유');
  sheet.getRange(rowIndex, colIndex1_(headers, '마신날짜')).setValue('');
  return { ok: true };
}

/* ===================== 페어링 추천 캐시 =====================
 * 같은 음식(조합)을 다시 검색하면 AI를 또 부르지 않고 저장된 결과를 바로 돌려준다 —
 * 속도가 이 앱의 핵심 가치라, 한 번 물어본 건 최대한 다시 안 물어본다.
 * 다만 계속 옛날 정보만 보여주면 안 되니 3개월이 지나면 캐시를 버리고 새로 찾는다.
 * picks는 특정 와인(rowIndex)만 캐시해두고, 실제 와인 정보는 매번 최신 셀러에서
 * 다시 찾아 붙인다 — 그 사이 마셨거나 수정된 와인이 있어도 항상 최신 상태로 보인다.
 */
var PAIRING_CACHE_SHEET = '페어링캐시';
var PAIRING_CACHE_COLUMNS = ['쿼리키', '결과JSON', '저장일시', '소유자'];
var PAIRING_CACHE_MONTHS = 3;

function pairingCacheSheet_() {
  var ss = getSS_();
  var sh = ss.getSheetByName(PAIRING_CACHE_SHEET);
  if (!sh) {
    sh = ss.insertSheet(PAIRING_CACHE_SHEET);
    sh.getRange(1, 1, 1, PAIRING_CACHE_COLUMNS.length).setValues([PAIRING_CACHE_COLUMNS]);
    sh.hideSheet();
  }
  return sh;
}

/** 음식 고르는 순서가 달라도(예: "삼겹살·치즈" vs "치즈·삼겹살") 같은 조합이면 같은 캐시를 쓰게 정렬해서 키를 만든다. */
function pairingCacheKey_(food) {
  return food.split(/[·,]+/).map(function (s) { return s.trim(); }).filter(Boolean).sort().join('·');
}

/** 지금 보유 중인 와인들의 지문. 와인을 넣거나 마시거나 지우면 값이 달라진다. */
function cellarSignature_(owned) {
  return owned.map(function (w) { return w.rowIndex; })
    .sort(function (a, b) { return a - b; })
    .join(',');
}

function getPairingCache_(me, key) {
  var sheet = pairingCacheSheet_();
  var last = sheet.getLastRow();
  if (last < 2) return null;
  var values = sheet.getRange(2, 1, last - 1, PAIRING_CACHE_COLUMNS.length).getValues();
  var cutoff = new Date();
  cutoff.setMonth(cutoff.getMonth() - PAIRING_CACHE_MONTHS);
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][3]).trim() !== me || values[i][0] !== key) continue;
    if (new Date(values[i][2]) < cutoff) return null; // 오래됐으니 새로 검색
    try { return JSON.parse(values[i][1]); } catch (e) { return null; }
  }
  return null;
}

/** 같은 사용자·같은 키의 캐시가 이미 있으면 덮어쓰고, 없으면 새 줄을 만든다. */
function setPairingCache_(me, key, data) {
  var sheet = pairingCacheSheet_();
  var last = sheet.getLastRow();
  var row = [key, JSON.stringify(data), new Date(), me];
  if (last >= 2) {
    var values = sheet.getRange(2, 1, last - 1, PAIRING_CACHE_COLUMNS.length).getValues();
    for (var i = 0; i < values.length; i++) {
      if (String(values[i][3]).trim() === me && values[i][0] === key) {
        sheet.getRange(i + 2, 1, 1, PAIRING_CACHE_COLUMNS.length).setValues([row]);
        return;
      }
    }
  }
  sheet.appendRow(row);
}

/**
 * 음식 입력 → 보유 와인 중 추천. 여러 음식을 "·"로 이어 한 번에 물어볼 수 있다
 * (화면에서 칩을 여러 개 고르면 이렇게 합쳐서 보낸다). food가 빈 문자열이면
 * "안주 없이 그냥 마실 와인 추천" 모드로 동작한다.
 * 각 와인의 "추천 페어링" 필드(셀러에 이미 적어둔 정보)를 최우선 근거로 삼고,
 * 거기 없어도 품종/종류로 AI가 순위·이유를 정한다(키워드가 안 겹쳐도 추천 가능).
 * 예전에 마시고 별점을 높게 준 기록이 있으면 그 취향(품종·종류)도 우선순위에 반영한다.
 * 정말 잘 어울리는 와인이 없으면 억지로 채우지 않고 빈 배열을 돌려준다.
 * food가 있으면 셀러에 있는지와 무관하게 이 음식에 보통 잘 어울리는 지역·품종
 * 스타일도 함께 알려준다(style) — picks가 비어 있어도(셀러에 마땅한 게 없어도) 항상 준다.
 * food가 있을 때는 먼저 캐시(3개월)를 확인해서 있으면 AI 호출 없이 바로 돌려준다.
 * API 실패 시(food가 있을 때만) 키워드 매칭으로 자동 대체하고 style은 빈 문자열로 둔다.
 * 반환: { picks: [{ wine, reason, 별점, matched }], style }
 * — matched는 셀러 페어링 정보에 직접 근거했는지
 */
function recommendByFood(token, food) {
  var me = String(requireUser_(token)['아이디']);
  food = String(food || '').trim();

  var all = getWines(token).wines;
  var owned = all.filter(function (w) { return w['상태'] === '보유'; });
  if (!owned.length && !food) return { picks: [], style: '', bestGrape: '' };

  var cacheKey = food ? pairingCacheKey_(food) : '';
  var sig = cellarSignature_(owned);
  if (cacheKey) {
    var cached = getPairingCache_(me, cacheKey);
    // 셀러 구성이 그대로일 때만 캐시를 쓴다. 와인을 새로 넣거나 마시거나 지우면
    // 지문이 달라져서 다시 물어본다 — 안 그러면 (1) 새로 넣은 와인이 3개월 동안
    // 한 번도 추천되지 않고, (2) 와인을 지우면 아래 행들이 한 칸씩 당겨져서
    // 캐시에 저장된 행 번호가 엉뚱한 와인을 가리켜 "다른 와인에 대한 추천 이유"가
    // 붙어 나온다.
    if (cached && cached.sig === sig) {
      var ownedById = {};
      owned.forEach(function (w) { ownedById[w.rowIndex] = w; });
      // 캐시엔 와인 id만 있고, 실제 와인 정보는 항상 지금 셀러에서 새로 찾아 붙인다.
      var picks = (cached.picks || [])
        .filter(function (p) { return ownedById[p.id]; })
        .map(function (p) { return { wine: ownedById[p.id], reason: p.reason, '별점': p['별점'], matched: p.matched }; });
      return { picks: picks, style: cached.style || '', bestGrape: cached.bestGrape || '' };
    }
  }

  // 예전에 마시고 평점을 높게 준 것들 — 취향 참고용(이 와인 자체는 이미 셀러에 없을 수 있음)
  var liked = all
    .filter(function (w) { return w['상태'] === '마심' && Number(w['평점']) >= 4; })
    .sort(function (a, b) { return Number(b['평점']) - Number(a['평점']); })
    .slice(0, 5)
    .map(function (w) { return { 품종: w['품종'] || '', 종류: w['종류'] || '', 평점: w['평점'], 한줄평: w['한줄평'] || '' }; });

  // 셀러에 이미 적힌 페어링 문구와 글자가 직접 겹치는 와인 — 우리 데이터가 근거인 경우
  var directIds = {};
  if (food) {
    owned.forEach(function (w) {
      var text = String(w['추천 페어링'] || '') + ' ' + String(w['베스트페어링'] || '');
      if (!text.trim()) return;
      var hit = food.split(/[·,]+/).some(function (f) { f = f.trim(); return f && text.indexOf(f) !== -1; });
      if (hit) directIds[w.rowIndex] = true;
    });
  }

  try {
    var menu = owned.map(function (w) {
      return {
        id: w.rowIndex,
        이름: w['와인명'],
        종류: w['종류'],
        품종: w['품종'],
        생산지: w['생산지/국가'],
        기존페어링: w['추천 페어링'] || '',
        베스트페어링: w['베스트페어링'] || ''
      };
    });

    var prefText = liked.length ?
      ('\n\n참고로 이 사람이 예전에 마시고 평점을 높게 준 기록이다(취향 참고용, 이 와인들 자체가 지금 셀러에 있다는 뜻은 아니다):\n' +
        JSON.stringify(liked) +
        '\n비슷한 품종·스타일의 와인이 지금 목록에 있으면 그 취향도 반영해서 우선순위를 살짝 더 높이고, ' +
        '취향이 반영됐으면 reason에 짧게 그 이유(예: "전에 좋아하셨던 산지오베제 계열")를 언급해라.') : '';

    // 음식이 있을 때(페어링 매칭)만 적용하는 우선순위·원칙 — 안주 없이 마실 때는
    // 음식과의 상호작용을 따질 필요가 없어서 붙이지 않는다.
    var pairingPrinciples =
      '\n\n페어링을 고를 때는 아래 우선순위와 원칙을 참고해라.\n' +
      '[페어링을 추천하는 목적 — 우선순위]\n' +
      '1) 음식과 와인이 서로의 풍미를 살려 시너지를 내는가\n' +
      '2) 와인의 강한 자극(산도·탄닌)을 음식이 눌러주고 부드럽게 완화해주는가\n' +
      '3) 음식이 입안을 한 번 씻어주는 팔레트 클렌저 역할을 하는가\n' +
      '[페어링의 기본 원칙]\n' +
      '1) 무게감 맞추기 — 가벼운 요리(샐러드·생선)엔 가벼운 와인(소비뇽 블랑·피노 누아), 헤비한 요리(스테이크·갈비찜)엔 무게감 있는 와인(까베르네 소비뇽·시라)을 맞춰라.\n' +
      '2) 산도 맞추기 — 산도가 높은 요리(토마토소스·레몬 드레싱)에는 음식보다 산도가 같거나 더 높은 와인을 골라야 와인 맛이 밋밋해지지 않는다.\n' +
      '3) 지역적 결합 — "함께 자란 것은 함께 어울린다"는 원칙으로, 그 지역 음식엔 같은 지역 와인(예: 토스카나 음식엔 토스카나 와인)이 잘 맞는다는 것도 참고해라.';

    var askText = food
      ? ('오늘 먹을 음식(여러 개면 가운데 점 · 으로 구분됨): "' + food + '"' + prefText + pairingPrinciples + '\n\n' +
        (owned.length
          ? ('이 음식(들)에 가장 잘 어울리는 와인을 이 목록 안에서만 좋은 순서로 최대 3개 추천해라. ' +
            '음식이 여러 개면 그 자리에 다 같이 두루 잘 어울리는 와인을 우선하고, 마땅한 게 없으면 음식별로 가장 좋은 조합을 하나씩 골라도 된다. ' +
            '와인의 "기존페어링" 필드에 이 음식(또는 같은 계열의 음식)이 이미 적혀 있으면 그것을 최우선 근거로 삼고, ' +
            'reason에 그 문구를 언급해라. 기존페어링에 없어도 품종·종류로 보아 잘 어울리면 추천해도 된다. ' +
            '한식이면 양념의 맛(맵기·단맛·기름기)까지 고려해라.')
          : '지금 셀러에 등록된 와인이 없으니 "추천"은 빈 배열로 남겨라.') + '\n\n' +
        '"일반스타일"에는 지금 셀러에 있는지와 무관하게 이 음식(들)에 보통/일반적으로 잘 어울리는 ' +
        '와인을 구체적인 국가·산지·품종·와인 종류(예: 슈퍼투스칸, 샤블리, 리오하 그란 레세르바, 프로세코, 산토리니 아시르티코처럼 ' +
        '실제로 찾아서 살 수 있는 고유명사 수준) 위주로 두 문장 이내 한국어로 설명해라. ' +
        '"드라이 화이트 와인", "스파클링 와인", "산도 높은 레드"처럼 품종·산지·와인 종류 이름이 하나도 없는 ' +
        '뭉뚱그린 카테고리 설명만으로 끝내지 마라 — 그런 설명을 쓰더라도 반드시 구체적인 국가/품종/와인 종류 이름을 ' +
        '같이 못박아서 언급해라. 여러 선택지를 나열하며 얼버무리지 말고, 소믈리에로서 가장 자신 있게 ' +
        '"이거다"라고 말할 수 있는 보편적이고 정답에 가까운 조합을 확신 있게 제시해라. ' +
        '정말 감이 안 오면 빈 문자열로 남겨라. ' +
        '"베스트품종"에는 지금 셀러 보유 여부와 무관하게 이 음식(들)에 가장 잘 어울린다고 딱 잘라 말할 수 있는 ' +
        '품종을 1~2개만 쉼표로 짧게 적어라(설명 문장 없이 품종 이름만, 예: "산지오베제" 또는 "산지오베제, 네비올로"). ' +
        '정말 감이 안 오면 빈 문자열로 남겨라.')
      : ('오늘은 곁들일 음식 없이 와인만 마시고 싶다. 이런 자리엔 음식 없이도 그 자체로 편하게 즐길 수 있는, ' +
        '손님 맞이용 와인("포치 시퍼", Porch Sipper)이나 단독 시음용 와인이 잘 어울린다 — ' +
        '과실향이 풍부하고 산도·당도가 완만한 스타일을 우선해라.' + prefText + '\n\n' +
        '반대로 음식과 함께여야 비로소 밸런스가 맞는, 즉 음식 페어링이 사실상 필수적인 스타일은 이 목록에서 제외해라 ' +
        '(예: 이탈리아 바롤로·키안티 클라시코처럼 산도·탄닌이 거친 레드, 무스카데나 산도가 아주 높은 샤블리처럼 초산도/초건조 화이트, ' +
        '피노 그리조처럼 지나치게 중립적이거나 가벼워서 그 자체로는 인상이 약한 와인). ' +
        '그런 스타일만 있다면 억지로 추천하지 말고 "추천"을 빈 배열로 남겨라.\n\n' +
        '이 목록 안에서 오늘 음식 없이 그냥 마시기 좋은 와인을 좋은 순서로 최대 3개 추천해라. ' +
        '와인 자체의 스타일·마시기 편한 정도(가벼움/묵직함)·평소 취향을 근거로 골라라.');

    var prompt = '너는 소믈리에다. 아래는 우리 집 와인 셀러에 지금 있는 와인 목록이고, ' +
      '각 와인의 "기존페어링" 필드에는 우리가 이미 적어둔 어울리는 음식 정보가 있다.\n' +
      JSON.stringify(menu) + '\n\n' + askText + '\n\n' +
      '정말 잘 어울리거나 마실 만하다고 자신 있게 말할 수 있는 와인만 골라라. ' +
      '억지로 3개를 채우지 말고, 그런 와인이 하나도 없으면 "추천"은 빈 배열로 반환해라. ' +
      '각 추천에는 5점 만점 별점을 매겨라 — 정말 완벽하게 어울릴 때만 5점을 주고, 자신 없으면 4점 이하로 줘라. ' +
      '아래 JSON으로만 답하라.\n' +
      (food
        ? '{"추천":[{"id":숫자, "reason":"왜 어울리는지 한국어 한 문장", "별점":1~5, "fromCellarPairing":true또는false}], "일반스타일":"...", "베스트품종":"..."}'
        : '{"추천":[{"id":숫자, "reason":"왜 어울리는지 한국어 한 문장", "별점":1~5, "fromCellarPairing":true또는false}]}');

    var result = callGemini_([{ text: prompt }]);
    var list = Array.isArray(result) ? result : (result['추천'] || result.recommendations || result.list || []);
    var style = (result && result['일반스타일']) || '';
    var bestGrape = (result && result['베스트품종']) || '';

    var out = [];
    list.forEach(function (p) {
      for (var i = 0; i < owned.length; i++) {
        if (owned[i].rowIndex === p.id) {
          out.push({
            wine: owned[i],
            reason: p.reason || '',
            '별점': p['별점'] || 0,
            matched: !!p.fromCellarPairing || !!directIds[p.id]
          });
          break;
        }
      }
    });

    if (cacheKey) {
      var cachePicks = out.map(function (p) {
        return { id: p.wine.rowIndex, reason: p.reason, '별점': p['별점'], matched: p.matched };
      });
      setPairingCache_(me, cacheKey, { picks: cachePicks, style: style, bestGrape: bestGrape, sig: sig });
    }
    return { picks: out, style: style, bestGrape: bestGrape };
  } catch (e) {
    // AI 실패 시(음식이 있을 때만) 아래 키워드 매칭으로 넘어감
    if (!food) return { picks: [], style: '' };
  }

  return {
    picks: recommendByKeyword_(food, owned, liked).map(function (x) {
      x.matched = !!directIds[x.wine.rowIndex];
      return x;
    }),
    style: '',
    bestGrape: ''
  };
}

/**
 * 보유 와인 중 "음식 페어링이 사실상 필수적인" 스타일만 골라준다 —
 * recommendByFood(food='')가 추천하는 "안주 없이 마셔도 좋은 와인"의 반대 목록.
 * 고산도/고탄닌의 거친 레드(바롤로·키안티 클라시코 등), 초산도/초건조 화이트(무스카데·
 * 고산도 샤블리 등)처럼 자극이 강해 음식의 지방·감칠맛이 그 자극을 눌러줘야 편하게
 * 마실 수 있는 스타일을 우선 고른다. 셀러 구성이 그대로면(cellarSignature_) 캐시를
 * 쓰고, 바뀌면 다시 AI에 물어본다(recommendByFood의 캐시 방식과 동일).
 * 반환: { picks: [{ wine, reason, 별점 }] }
 */
var FOOD_REQUIRED_CACHE_KEY = '__FOOD_REQUIRED__';
function recommendFoodRequired(token) {
  var me = String(requireUser_(token)['아이디']);
  var all = getWines(token).wines;
  var owned = all.filter(function (w) { return w['상태'] === '보유'; });
  if (!owned.length) return { picks: [] };

  var sig = cellarSignature_(owned);
  var cached = getPairingCache_(me, FOOD_REQUIRED_CACHE_KEY);
  if (cached && cached.sig === sig) {
    var ownedById = {};
    owned.forEach(function (w) { ownedById[w.rowIndex] = w; });
    var picks = (cached.picks || [])
      .filter(function (p) { return ownedById[p.id]; })
      .map(function (p) { return { wine: ownedById[p.id], reason: p.reason, '별점': p['별점'] }; });
    return { picks: picks };
  }

  var menu = owned.map(function (w) {
    return {
      id: w.rowIndex,
      이름: w['와인명'],
      종류: w['종류'],
      품종: w['품종'],
      생산지: w['생산지/국가'],
      기존페어링: w['추천 페어링'] || '',
      베스트페어링: w['베스트페어링'] || ''
    };
  });

  var out = [];
  try {
    var prompt = '너는 소믈리에다. 아래는 우리 집 와인 셀러에 지금 있는 와인 목록이다.\n' +
      JSON.stringify(menu) + '\n\n' +
      '이 중에서 음식과 함께 마셔야 비로소 밸런스가 맞는, 즉 음식 페어링이 사실상 필수적인 스타일의 와인만 골라라. ' +
      '예를 들면 이탈리아 바롤로·키안티 클라시코처럼 산도·탄닌이 거친 레드, 무스카데나 산도가 아주 높은 샤블리처럼 초산도/초건조 화이트처럼 ' +
      '자극이 강해서 음식의 지방·감칠맛·단맛이 그 자극을 눌러줘야 편하게 마실 수 있는 스타일을 우선해라. ' +
      '반대로 과실향이 풍부하고 산도·당도가 완만해서 음식 없이도 그 자체로 편하게 마실 수 있는 스타일(손님 맞이용/단독 시음용 와인)은 여기서 제외해라. ' +
      '해당하는 와인이 하나도 없으면 억지로 채우지 말고 "추천"을 빈 배열로 남겨라.\n\n' +
      '각 추천에는 왜 음식이 필요한지와 어떤 음식과 함께하면 좋은지를 reason에 한국어 한 문장으로 적어라. ' +
      '5점 만점 별점은 이 와인이 "음식이 꼭 필요한 스타일"에 얼마나 뚜렷하게 해당하는지를 나타낸다 — 정말 전형적일 때만 5점을 줘라. ' +
      '아래 JSON으로만 답하라.\n' +
      '{"추천":[{"id":숫자, "reason":"왜 음식이 필요한지와 어울리는 음식을 담은 한국어 한 문장", "별점":1~5}]}';

    var result = callGemini_([{ text: prompt }]);
    var list = Array.isArray(result) ? result : (result['추천'] || result.recommendations || result.list || []);
    list.forEach(function (p) {
      for (var i = 0; i < owned.length; i++) {
        if (owned[i].rowIndex === p.id) {
          out.push({ wine: owned[i], reason: p.reason || '', '별점': p['별점'] || 0 });
          break;
        }
      }
    });
  } catch (e) {
    return { picks: [] };
  }

  var cachePicks = out.map(function (p) {
    return { id: p.wine.rowIndex, reason: p.reason, '별점': p['별점'] };
  });
  setPairingCache_(me, FOOD_REQUIRED_CACHE_KEY, { picks: cachePicks, sig: sig });

  return { picks: out };
}

/**
 * AI를 못 쓸 때 쓰는 단순 키워드 매칭 대체 로직.
 * food는 "·"로 여러 음식이 이어질 수 있고, 겹치는 음식이 많을수록 점수가 쌓인다.
 * liked(예전에 평점 높았던 품종·종류)와 겹치면 동점일 때 우선하도록 소폭 가산한다.
 */
function recommendByKeyword_(food, owned, liked) {
  var keywords = food.split(/[\s,·・\/]+/).filter(Boolean);
  var likedGrapes = {}, likedTypes = {};
  (liked || []).forEach(function (l) {
    if (l.품종) likedGrapes[l.품종] = true;
    if (l.종류) likedTypes[l.종류] = true;
  });
  return owned
    .map(function (w) {
      var hay = [w['추천 페어링'], w['베스트페어링'], w['함께한음식'], w['종류'], w['품종'], w['와인배경']].join(' ');
      var s = 0;
      keywords.forEach(function (k) { if (hay.indexOf(k) !== -1) s += 1; });
      if (s > 0 && (likedGrapes[w['품종']] || likedTypes[w['종류']])) s += 0.5;
      return { wine: w, score: s };
    })
    .filter(function (x) { return x.score > 0; })
    .sort(function (a, b) { return b.score - a.score; })
    .slice(0, 3)
    .map(function (x) { return { wine: x.wine, reason: '' }; });
}
