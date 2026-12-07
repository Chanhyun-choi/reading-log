// 찍기 화면: 카메라로 바코드를 연달아 읽어서 그날 기록에 넣는다

import * as store from './store.js';
import { BarcodeScanner } from './scanner.js';
import { el, esc, replay, coverHtml, levelHtml, spinesHtml, bookTitle } from './dom.js';
import { unlockSound, beep } from './sound.js';
import { today, formatDay } from './dates.js';

const DEFAULT_HINT = '바코드를 네모 안에 비추면 알아서 찍혀요';
const ZOOM_KEY = 'scan.zoom';   // 확대를 켰는지 기억해 두는 이름
const ZOOM_IN = 2;              // 확대했을 때의 배율
const TOWER_MAX = 9;            // 아래 책탑에 그리는 책등 수

const state = {
  open: false,
  day: today(),          // 어느 날 기록에 넣는 중인지
  segment: 'ko',         // 고른 분류 (ko 한글책, en 영어책, listen 집중듣기)
  pinned: '',            // 사람이 직접 누른 분류 (찍힌 책을 따라 저절로 바뀐 것은 치지 않는다)
  scans: [],             // 이번에 찍은 것들 { readId, key, category }
  torch: false,
  zoomed: false,
  wakeLock: null,
  hintTimer: 0,
  hitTimer: 0,
};

let hooks = {};          // 바깥(main.js)에서 넘겨준 것들: sync, onClose
let scanner = null;

try { state.zoomed = localStorage.getItem(ZOOM_KEY) === 'on'; } catch (err) { /* 기억 못 해도 괜찮다 */ }

export function initScan(given) {
  hooks = given;

  scanner = new BarcodeScanner({
    video: el('video'),
    getRegion: decodeRegion,
    onAccept,
    onDuplicate: () => flashHint('방금 찍은 책이에요. 한 번 더 읽었으면 책을 치웠다가 다시 비춰요'),
    onNotBook: () => flashHint('책 바코드가 아니에요. 뒤표지의 978로 시작하는 바코드를 비춰요'),
  });

  el('scanClose').addEventListener('click', close);
  el('doneBtn').addEventListener('click', close);
  el('torchBtn').addEventListener('click', toggleTorch);
  el('zoomBtn').addEventListener('click', toggleZoom);
  el('scanRetry').addEventListener('click', startCamera);

  // 분류 버튼
  el('segs').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-seg]');
    if (!button) return;
    state.pinned = button.dataset.seg;
    setSegment(button.dataset.seg);
  });

  // 방금 찍은 책 카드의 되돌리기 버튼
  el('lastCard').addEventListener('click', (event) => {
    if (event.target.closest('button[data-undo]')) undoLast();
  });

  // 조회가 끝나 제목과 표지가 채워지면 카드도 바뀌게 한다
  store.subscribe(() => { if (state.open) renderCard(false); });

  // 다른 앱에 갔다 오면 아이폰이 카메라를 끊으므로, 돌아왔을 때 다시 켠다
  document.addEventListener('visibilitychange', () => {
    if (!state.open) return;
    if (document.hidden) {
      scanner.stop();
      releaseAwake();
    } else {
      startCamera();
    }
  });
  window.addEventListener('pagehide', () => { if (scanner) scanner.stop(); });
}

// 찍기 화면을 연다. day: 어느 날 기록에 넣을지
export function openScan(day) {
  // 사람이 누른 이 순간에 소리 낼 준비를 해 둔다 (아이폰 규칙)
  unlockSound(false);
  state.open = true;
  state.day = day;
  state.scans = [];
  state.pinned = '';
  scanner.resetFilter();

  const other = day !== today();
  el('scanDay').hidden = !other;
  el('scanDay').textContent = other ? formatDay(day) + ' 기록에 넣는 중' : '';

  setSegment(state.segment);
  renderCard(false);
  renderTray(false);
  el('scan').hidden = false;
  startCamera();
}

async function startCamera() {
  el('scanError').hidden = true;
  setHint('카메라를 켜고 있어요');
  try {
    await scanner.start();
  } catch (err) {
    // 못 켰으면 이유를 보여 주고 다시 켜기 버튼을 둔다
    setHint('');
    el('scanErrorText').textContent = messageFor(err);
    el('scanError').hidden = false;
    return;
  }
  if (!state.open) {
    // 켜지는 사이에 화면을 닫았으면 바로 끈다
    scanner.stop();
    return;
  }
  setHint(DEFAULT_HINT);
  await refreshCameraControls();
  keepAwake();
}

function messageFor(err) {
  const name = err && err.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return '카메라가 허용되지 않았어요. 주소창 메뉴의 웹 사이트 설정에서 카메라를 허용으로 바꾼 뒤 다시 켜 주세요.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return '쓸 수 있는 카메라를 찾지 못했어요.';
  if (name === 'NotReadableError') return '다른 앱이 카메라를 쓰고 있어요. 그 앱을 닫고 다시 켜 주세요.';
  return '카메라를 켜지 못했어요. ' + (err && err.message ? err.message : '');
}

// 찍기 화면을 닫는다 (닫기 버튼과 '다 찍었어요' 모두 여기로 온다. 찍은 것은 이미 저장돼 있다)
function close() {
  if (!state.open) return;
  state.open = false;
  scanner.stop();
  releaseAwake();
  state.torch = false;
  el('torchBtn').setAttribute('aria-pressed', 'false');
  el('scan').hidden = true;
  // 이번에 찍은 책 가운데 단계가 아직 없는 책들을 알려 준다 (단계 고르기 창을 띄우려고)
  const keys = [];
  for (const scan of state.scans) {
    const book = store.getBook(scan.key);
    if (book && !book.level && !keys.includes(scan.key)) keys.push(scan.key);
  }
  hooks.onClose({ count: state.scans.length, needLevel: keys });
}

// 화면에서 바코드를 찾을 영역: 네모를 가운데 두고 화면 가로 길이만큼의 정사각형
// (세로로 놓인 바코드도 통째로 들어오게 네모보다 위아래로 넓게 본다)
function decodeRegion() {
  const f = el('finder').getBoundingClientRect();
  const side = window.innerWidth;
  const middle = f.top + f.height / 2;
  return { left: 0, top: middle - side / 2, width: side, height: side };
}

// ───────── 찍혔을 때 ─────────

// 목록에 없는 책의 분류를 짐작한다.
// 한국 출판사 번호(97889, 97911)가 아니면 영어책으로 보고, 한국 번호면 사람이 영어책을 눌러 두었을 때만 영어책으로 본다.
function guessCategory(isbn) {
  const korean = isbn.startsWith('97889') || isbn.startsWith('97911');
  if (!korean) return 'en';
  return state.pinned === 'en' ? 'en' : 'ko';
}

function onAccept(isbn) {
  const result = store.recordScan(isbn, {
    segment: state.segment,
    unknownCategory: guessCategory(isbn),
    day: state.day,
  });
  state.scans.push({ readId: result.read.id, key: result.book.key, category: result.category });

  // 찍힌 책의 분류로 위쪽 분류 버튼도 따라 바뀐다 (집중듣기를 고른 동안에는 그대로 둔다)
  if (state.segment !== 'listen' && result.category !== state.segment) setSegment(result.category);

  // 목록에 없는 책이면 제목과 표지를 조회한다 (찍는 흐름은 기다리지 않고 계속된다)
  if (!result.book.title && !result.book.fetched_at) hooks.sync.lookupBook(result.book.key);

  beep();
  // 진동은 안드로이드에서만 된다 (아이폰 사파리는 웹의 진동 기능이 없다)
  if (navigator.vibrate) navigator.vibrate(40);

  setHint(DEFAULT_HINT);
  renderCard(true);
  renderTray(true);
  clearTimeout(state.hitTimer);
  replay(el('finder'), 'hit');
  state.hitTimer = setTimeout(() => el('finder').classList.remove('hit'), 560);
}

// 방금 찍은 것을 되돌린다
function undoLast() {
  const last = state.scans.pop();
  if (!last) return;
  store.deleteRead(last.readId);
  // 같은 책을 바로 다시 찍을 수 있게 '방금 찍은 책' 기억을 지운다
  scanner.resetFilter();
  renderCard(false);
  renderTray(false);
  flashHint('방금 찍은 것을 뺐어요');
}

// ───────── 그리기 ─────────

function setSegment(segment) {
  state.segment = segment;
  for (const button of el('segs').querySelectorAll('button[data-seg]')) {
    button.setAttribute('aria-pressed', String(button.dataset.seg === segment));
  }
}

// 방금 찍은 책 카드. pop이 true면 살짝 튀어 오르는 움직임을 준다
function renderCard(pop) {
  const card = el('lastCard');
  const last = state.scans[state.scans.length - 1];
  if (!last) {
    card.hidden = true;
    return;
  }
  const book = store.getBook(last.key);
  if (!book) return;
  const nth = store.countReads(last.key, last.category, state.day);
  const fromList = Boolean(book.level);

  // 책 정보 아래 한 줄: 지은이, 또는 목록에 없던 책이라는 안내
  let sub = book.author || '';
  if (!fromList) {
    // 카드가 좁아서 짧게 쓴다 ('새 책' 칩이 목록에 없던 책이라는 것을 이미 알려 준다)
    if (!book.title && !book.fetched_at) sub = '책 정보를 찾는 중';
    else if (!book.title) sub = '제목은 다 찍고 적어요';
    else sub = '단계는 다 찍고 골라요';
  }

  const badge = nth > 1
    ? '<span class="badge">' + nth + '번째</span>'
    : '<span class="badge check" role="img" aria-label="기록됨"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>';

  card.innerHTML = (
    coverHtml(book) +
    '<div class="last-text">' +
      '<span class="last-title">' + esc(bookTitle(book)) + '</span>' +
      '<div class="last-sub">' + levelHtml(book, '새 책') + '<span>' + esc(sub) + '</span></div>' +
    '</div>' +
    badge +
    '<button type="button" class="undo" data-undo aria-label="방금 찍은 것 되돌리기">' +
      '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 5L4 9l4 4"/><path d="M4 9h10a5.5 5.5 0 0 1 0 11h-3"/></svg>' +
    '</button>'
  );
  card.hidden = false;
  if (pop) replay(card, 'pop');
}

// 아래 받침: 지금까지 권수와 작은 책탑
function renderTray(drop) {
  el('scanCount').textContent = String(state.scans.length);
  const spines = el('scanSpines');
  spines.innerHTML = spinesHtml(state.scans.map((s) => s.category), 'small', TOWER_MAX);
  if (drop && spines.lastElementChild) spines.lastElementChild.classList.add('drop');
}

function setHint(text) {
  clearTimeout(state.hintTimer);
  el('hint').textContent = text;
}

// 안내를 잠깐 바꿨다가 원래대로 돌린다
function flashHint(text) {
  setHint(text);
  state.hintTimer = setTimeout(() => { el('hint').textContent = DEFAULT_HINT; }, 2400);
}

// ───────── 손전등, 확대, 화면 꺼짐 방지 ─────────

async function refreshCameraControls() {
  const info = scanner.info();
  el('torchBtn').hidden = !info.torch;
  el('torchSpace').hidden = info.torch;
  await applyZoom();
}

async function toggleTorch() {
  const want = !state.torch;
  const ok = await scanner.setTorch(want);
  if (ok) {
    state.torch = want;
    el('torchBtn').setAttribute('aria-pressed', String(want));
  }
}

// 기억해 둔 확대 선택을 카메라에 적용한다
async function applyZoom() {
  const button = el('zoomBtn');
  const range = scanner.info().zoomRange;
  // 배율을 1배, 2배처럼 말하는 기기에서만 쓴다 (범위가 1 이하에서 시작하고 2 이상까지 되는 경우)
  const can = Boolean(range) && range[0] <= 1 && range[1] >= ZOOM_IN;
  button.hidden = !can;
  if (!can) return;
  const want = state.zoomed ? ZOOM_IN : Math.max(1, range[0]);
  const ok = await scanner.setZoom(want);
  const now = ok ? want : 1;
  button.textContent = now + '배';
  button.setAttribute('aria-label', '확대 ' + now + '배. 누르면 바뀌어요');
}

async function toggleZoom() {
  state.zoomed = !state.zoomed;
  try { localStorage.setItem(ZOOM_KEY, state.zoomed ? 'on' : 'off'); } catch (err) { /* 기억 못 해도 괜찮다 */ }
  await applyZoom();
}

// 찍는 동안 화면이 저절로 꺼지지 않게 한다
async function keepAwake() {
  try {
    if (navigator.wakeLock) state.wakeLock = await navigator.wakeLock.request('screen');
  } catch (err) { /* 안 되면 그냥 둔다 */ }
}

function releaseAwake() {
  if (state.wakeLock) state.wakeLock.release().catch(() => {});
  state.wakeLock = null;
}
