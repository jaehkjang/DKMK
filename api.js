// ============================================================
// api.js — 통신 방
// 서버(Apps Script)와 주고받는 모든 코드가 여기에만 있습니다.
// 화면/상태 코드는 app.js, 모양은 style.css.
//
// 패턴은 온그린(jaehkjang/ongreen) api.js와 동일합니다.
//  - GET: 쿼리스트링으로 보내는 단순 요청이라 브라우저가 프리플라이트(OPTIONS)를 안 붙인다.
//  - POST: Content-Type을 text/plain으로 보내야 "단순 요청"으로 취급돼 프리플라이트가 안 붙는다.
//    (application/json으로 보내면 Apps Script가 OPTIONS 프리플라이트에 응답을 못 해서 막힌다.)
//    서버는 본문을 text로 받아 JSON.parse 해서 쓴다.
// ============================================================

const API = {
  // ▼▼▼ Apps Script를 웹 앱으로 배포한 뒤 나오는 실행 URL을 여기에 붙여넣으세요 ▼▼▼
  URL: 'https://script.google.com/macros/s/AKfycbx_zKyPeA714VYu1m-i1XBYRAO23xWn_V5AH6BkyLfAnLxW8Y5Taoe_XuQDkGhXIObl/exec',

  // 로그인 후 받은 토큰만 보관 — 비밀번호는 저장하지 않음.
  // GitHub Pages는 주소가 고정이라(Apps Script HtmlService의 iframe과 달리) localStorage가 정상적으로 남는다.
  token: '',
  loadToken() {
    try { this.token = localStorage.getItem('dkmk_token') || ''; } catch (e) { this.token = ''; }
    return this.token;
  },
  setToken(t) {
    this.token = t || '';
    try {
      if (this.token) localStorage.setItem('dkmk_token', this.token);
      else localStorage.removeItem('dkmk_token');
    } catch (e) { /* 저장소를 못 쓰는 환경이면 이번 세션 동안만 로그인 유지 */ }
  },

  async _get(action, extra) {
    const p = new URLSearchParams(Object.assign({ action, token: this.token, _: String(Date.now()) }, extra || {}));
    const res = await fetch(this.URL + '?' + p.toString(), { method: 'GET', mode: 'cors', cache: 'no-store' });
    return res.json();
  },
  async _post(action, data) {
    const res = await fetch(this.URL, {
      method: 'POST',
      mode: 'cors',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify(Object.assign({ action, token: this.token }, data || {})),
    });
    return res.json();
  },

  // ── 셀러(계정) ──
  // invite: 새 셀러를 만들 때만 필요한 초대 코드(이미 있는 셀러로 들어갈 땐 비워 둔다)
  enter(name, pw, invite)  { return this._post('enter', { name, pw, invite }); },
  checkToken()             { return this._get('checkToken'); },
  changePassword(newPw)    { return this._post('changePassword', { newPw }); },

  // ── 목록 ──
  getWines()               { return this._get('getWines'); },
  addWine(data, photo)     { return this._post('addWine', { data, photo }); },
  addWines(list)           { return this._post('addWines', { list }); },
  // expectedName: 같은 아이디를 여러 사람이 같이 쓸 때, 그 사이 목록이 밀리지
  // 않았는지 서버가 확인할 수 있게 클라이언트가 보고 있던 와인명을 같이 보낸다.
  updateWine(row, data, photo, expectedName) { return this._post('updateWine', { row, data, photo, expectedName }); },
  // 삭제는 휴지통으로만 보낸다(행은 남음). 설정 → 삭제한 와인에서 되살린다.
  deleteWine(row, expectedName) { return this._post('deleteWine', { row, expectedName }); },
  restoreWine(row, expectedName) { return this._post('restoreWine', { row, expectedName }); },
  getDeletedWines()        { return this._get('getDeletedWines'); },
  markDrunk(row, info, expectedName) { return this._post('markDrunk', { row, info, expectedName }); },
  unmarkDrunk(row, expectedName)     { return this._post('unmarkDrunk', { row, expectedName }); },

  // ── 사진 인식 ──
  recognizeLabel(photo)    { return this._post('recognizeLabel', { photo }); },
  recognizeCellar(photo)   { return this._post('recognizeCellar', { photo }); },

  // ── 추천 / 통계 ──
  recommendByFood(food)    { return this._get('recommendByFood', { food }); },
  recommendFoodRequired()  { return this._get('recommendFoodRequired'); },
  getAdminOverview()       { return this._get('getAdminOverview'); },
  deleteUserAccount(id)    { return this._post('deleteUserAccount', { id }); },
  resetInviteCode()        { return this._post('resetInviteCode'); },

  // ── 내 잔 ──
  getGlasses()              { return this._get('getGlasses'); },
  addGlass(name)            { return this._post('addGlass', { name }); },
  deleteGlass(row)          { return this._post('deleteGlass', { row }); },
  suggestWineInfo(row)      { return this._post('suggestWineInfo', { row }); },
  // rows: [{ row, name }] — 음용 적기가 비어 있는 보유 와인들(한 번에 최대 15병)
  fillDrinkWindows(rows)    { return this._post('fillDrinkWindows', { rows }); },

  // ── 와인 추천 공유 (모든 셀러가 같이 보는 추천 탭) ──
  getRecommendations()      { return this._get('getRecommendations'); },
  // row: 내 와인 행, expectedName: 그 사이 행이 밀리지 않았는지 확인용 와인명
  // price: 구매가격(원) 또는 '선물받음' — 꼭 있어야 한다
  // again: 이미 추천한 와인을 알고 다시 올릴 때 true(기존 추천은 그대로, 추가 추천으로 붙음)
  recommendWine(row, comment, expectedName, price, again) {
    return this._post('recommendWine', { row, comment, expectedName, price, again: !!again });
  },
  // row: 추천 시트의 행(목록에서 받은 rowIndex)
  cancelRecommendation(row, expectedName)   { return this._post('cancelRecommendation', { row, expectedName }); },
  // 추천 게시글에 "나도 마셨어요" 표시/취소(토글). row: 그 게시글의 추천 한 줄
  toggleDrankRec(row, expectedName)         { return this._post('toggleDrankRec', { row, expectedName }); },
};

// 네트워크 자체가 끊긴 경우를 잡아주는 안전 래퍼. 서버가 돌려준 {error} 는 그대로 통과시킨다.
//
// 토큰이 어떤 이유로든 더 이상 유효하지 않으면(로그인이 필요해요/계정을 찾을 수 없어요)
// 여기서 한 곳에서 잡아서 app.js의 handleAuthExpired()로 넘긴다 — 모든 API 호출이
// callAPI를 거치기 때문에, 개별 화면마다 "혹시 로그인이 풀렸으면" 처리를 반복해서
// 넣지 않아도 앱 전체가 한 번에 자동으로 로그인 화면으로 돌아간다.
const AUTH_ERROR_MESSAGES = ['로그인이 필요해요', '계정을 찾을 수 없어요'];
async function callAPI(promiseFactory) {
  try {
    const res = await promiseFactory();
    if (res && AUTH_ERROR_MESSAGES.includes(res.error) && typeof handleAuthExpired === 'function') {
      handleAuthExpired();
    }
    return res;
  } catch (e) {
    return { error: '인터넷 연결을 확인해주세요' };
  }
}
