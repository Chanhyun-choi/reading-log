// 설정 창: 계정, 동기화 상태, 책 목록 올리기, 하루 목표 시간, 기록 내보내기, 소리

import * as store from './store.js';
import { el, esc } from './dom.js';
import { openSheet, closeSheet, snack } from './sheets.js';
import { isSoundOn, setSoundOn, unlockSound } from './sound.js';
import { formatClock, today } from './dates.js';
import { CATEGORIES } from './config.js';

let hooks = {};              // 바깥(main.js)에서 넘겨준 것들: sync, signOut
let open = false;
let uploadText = '';         // 책 목록을 올리는 동안 보여 줄 진행 상황
let logoutArmed = false;     // 로그아웃을 한 번 눌러 확인을 기다리는 중인지
let busy = false;            // '지금 동기화'를 누른 뒤 끝나기를 기다리는 중인지

export function initSettings(given) {
  hooks = given;
  const body = el('settingsBody');

  body.addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-act]');
    if (!button) return;
    const act = button.dataset.act;

    if (act === 'sync') {
      busy = true;
      render();
      await hooks.sync.run(true);
      busy = false;
      render();
    } else if (act === 'upload') {
      el('catalogFile').click();
    } else if (act === 'goal') {
      const goals = store.getGoals();
      store.setGoal(button.dataset.cat, goals[button.dataset.cat] + Number(button.dataset.delta));
    } else if (act === 'export') {
      exportFile();
    } else if (act === 'sound') {
      const on = !isSoundOn();
      setSoundOn(on);
      // 켰을 때는 어떤 소리인지 한 번 들려준다
      if (on) unlockSound(true);
      render();
    } else if (act === 'logout') {
      // 아직 올라가지 않은 기록이 있으면 한 번 더 물어본다 (로그아웃하면 이 폰의 기록을 지우기 때문)
      if (!logoutArmed && store.dirtyCount() > 0) {
        logoutArmed = true;
        render();
        return;
      }
      closeSheet();
      hooks.signOut();
    }
  });

  // 책 목록 파일을 골랐을 때 (여러 개를 한꺼번에 고를 수 있다)
  el('catalogFile').addEventListener('change', async (event) => {
    const files = [...(event.target.files || [])];
    event.target.value = '';
    if (!files.length) return;
    // 어플용 목록 파일(catalog.json)은 그대로 올리고, 엑셀과 CSV는 읽은 결과를 확인 창에서 보여 준 뒤 올린다
    const ready = files.filter((file) => /\.json$/i.test(file.name) || file.type === 'application/json');
    const sheets = files.filter((file) => !ready.includes(file));
    try {
      uploadText = '파일을 읽는 중이에요';
      render();
      for (const file of ready) {
        const text = await file.text();
        const done = await hooks.sync.uploadCatalog(text, (sent, total) => {
          uploadText = '올리는 중이에요 (' + sent + '/' + total + ')';
          render();
        });
        snack((done.kind === 'en' ? '영어책' : '한글책') + ' 목록 ' + done.count.toLocaleString('ko-KR') + '권을 올렸어요');
      }
      if (sheets.length) await hooks.startImport(sheets);
      uploadText = '';
      render();
    } catch (err) {
      uploadText = '';
      render();
      snack('목록을 올리지 못했어요. ' + hooks.explain(err));
    }
  });

  // 창이 열려 있는 동안 상태가 바뀌면 다시 그린다
  hooks.sync.onStatus(() => { if (open) render(); });
  store.subscribe(() => { if (open) render(); });
}

export function openSettings() {
  open = true;
  logoutArmed = false;
  render();
  openSheet('settingsSheet', () => { open = false; });
}

// 동기화 상태를 한 문장으로
function syncText() {
  const status = hooks.sync.status;
  const waiting = store.dirtyCount();
  if (status.state === 'syncing') return { text: '올리고 받는 중이에요', bad: false };
  if (status.state === 'offline') {
    return { text: waiting ? '인터넷이 끊겼어요. 기록 ' + waiting + '개가 이 폰에만 있어요. 연결되면 알아서 올라가요.' : '인터넷이 끊겼어요. 연결되면 알아서 맞춰요.', bad: false };
  }
  if (status.state === 'error') return { text: '올리지 못했어요. ' + status.error, bad: true };
  if (waiting) return { text: '기록 ' + waiting + '개를 곧 올려요', bad: false };
  return { text: status.at ? '모두 올라갔어요. 마지막 확인 ' + formatClock(status.at) : '모두 올라갔어요', bad: false };
}

// 지금까지의 기록을 표 파일(CSV)로 만들어 내려받게 한다 (엑셀, Numbers에서 열린다)
function exportFile() {
  const rows = store.exportRows();
  if (!rows.length) {
    snack('내보낼 기록이 아직 없어요');
    return;
  }
  const head = ['날짜', '종류', '분류', '제목', '단계', '지은이', '출판사', '바코드 번호', '읽은 횟수', '시간(분)'];
  // 칸 하나를 파일에 적는 모양으로 바꾼다
  const cell = (value) => {
    let text = String(value === null || value === undefined ? '' : value);
    // 표 프로그램이 계산식으로 잘못 읽지 않도록, 기호로 시작하는 글 앞에는 작은따옴표를 붙인다
    if (/^[=+\-@]/.test(text)) text = "'" + text;
    // 쉼표, 따옴표, 줄바꿈이 들어 있으면 따옴표로 감싼다
    return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
  };
  const lines = [head].concat(rows.map((r) => [
    r.day, r.kind, r.category, r.title, r.level, r.author, r.publisher,
    // 13자리 숫자는 표 프로그램이 큰 수로 바꿔 버리므로 앞에 글자를 붙여 글로 남긴다
    r.isbn ? 'ISBN ' + r.isbn : '',
    r.count, r.minutes,
  ]));
  // 엑셀이 한글을 제대로 읽도록 맨 앞에 표시(BOM)를 붙인다
  const text = '\uFEFF' + lines.map((line) => line.map(cell).join(',')).join('\r\n') + '\r\n';
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = '책탑-기록-' + today() + '.csv';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  snack('기록 ' + rows.length.toLocaleString('ko-KR') + '줄을 파일로 만들었어요');
}

// 책 목록 상태를 한 문장으로
function catalogText() {
  const kinds = store.catalog.kinds;
  const parts = [];
  if (kinds.ko) parts.push('한글책 ' + kinds.ko.count.toLocaleString('ko-KR') + '권');
  if (kinds.en) parts.push('영어책 ' + kinds.en.count.toLocaleString('ko-KR') + '권');
  if (!parts.length) return '아직 목록이 없어요. 엑셀 파일을 올리면 찍을 때 제목과 단계가 바로 떠요.';
  return parts.join(', ') + '이 들어 있어요. 엑셀 파일을 올리면 책이 더해져요.';
}

function render() {
  const owner = store.getOwner();
  const sync = syncText();
  const goals = store.getGoals();
  const lookupError = hooks.sync.status.lookupError;

  const goalLines = CATEGORIES.map((c) => (
    '<div class="setting">' +
      '<div class="setting-text"><b>' + esc(c.name) + '</b></div>' +
      '<div class="stepper">' +
        '<button type="button" class="dec" data-act="goal" data-cat="' + c.key + '" data-delta="-5" aria-label="' + esc(c.name) + ' 목표 5분 줄이기">' +
          '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 12h12"/></svg>' +
        '</button>' +
        '<b>' + goals[c.key] + '분</b>' +
        '<button type="button" data-act="goal" data-cat="' + c.key + '" data-delta="5" aria-label="' + esc(c.name) + ' 목표 5분 늘리기">' +
          '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 12h12M12 6v12"/></svg>' +
        '</button>' +
      '</div>' +
    '</div>'
  )).join('');

  el('settingsBody').innerHTML = (
    '<div class="group">' +
      '<h3>계정</h3>' +
      '<div class="setting">' +
        '<div class="setting-text"><b>' + esc(owner ? owner.email : '') + '</b>' +
          (logoutArmed ? '<span class="bad">아직 올라가지 않은 기록이 있어요. 지금 로그아웃하면 그 기록은 사라져요.</span>' : '') +
        '</div>' +
        '<button type="button" class="small-btn line" data-act="logout">' + (logoutArmed ? '그래도 로그아웃' : '로그아웃') + '</button>' +
      '</div>' +
    '</div>' +

    '<div class="group">' +
      '<h3>기록 맞추기</h3>' +
      '<div class="setting">' +
        '<div class="setting-text"><span class="' + (sync.bad ? 'bad' : '') + '">' + esc(sync.text) + '</span>' +
          (lookupError ? '<span class="bad">책 조회가 안 돼요. ' + esc(lookupError) + '</span>' : '') +
        '</div>' +
        '<button type="button" class="small-btn line" data-act="sync"' + (busy ? ' disabled' : '') + '>지금 맞추기</button>' +
      '</div>' +
    '</div>' +

    '<div class="group">' +
      '<h3>책 목록</h3>' +
      '<div class="setting">' +
        '<div class="setting-text"><span>' + esc(uploadText || catalogText()) + '</span></div>' +
        '<button type="button" class="small-btn line" data-act="upload"' + (uploadText ? ' disabled' : '') + '>목록 올리기</button>' +
      '</div>' +
    '</div>' +

    '<div class="group">' +
      '<h3>하루 목표 시간</h3>' + goalLines +
    '</div>' +

    '<div class="group">' +
      '<h3>기록 내보내기</h3>' +
      '<div class="setting">' +
        '<div class="setting-text"><span>지금까지의 기록을 표 파일로 받아요. 엑셀이나 Numbers에서 열려요.</span></div>' +
        '<button type="button" class="small-btn line" data-act="export">파일로 받기</button>' +
      '</div>' +
    '</div>' +

    '<div class="group">' +
      '<h3>책 조회</h3>' +
      '<div class="setting">' +
        '<div class="setting-text"><b>찍힐 때 삑 소리</b></div>' +
        '<button type="button" class="switch" role="switch" data-act="sound" aria-checked="' + isSoundOn() + '" aria-label="찍힐 때 삑 소리"></button>' +
      '</div>' +
      '<div class="setting">' +
        '<div class="setting-text"><span>바코드가 잘 안 읽히면 <a href="test.html">바코드 시험판</a>에서 확인할 수 있어요.</span></div>' +
      '</div>' +
    '</div>'
  );
}
