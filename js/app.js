// 바코드 시험판의 화면 동작
// 카메라와 바코드 읽기는 scanner.js가 맡고, 이 파일은 버튼, 소리, 기록 표시를 맡는다.

import { BarcodeScanner } from './scanner.js';
import { formatLikePrinted } from './isbn.js';

const el = (id) => document.getElementById(id);

// 화면 요소들
const intro = el('intro');
const scan = el('scan');
const sheet = el('sheet');
const finder = el('finder');
const hint = el('hint');
const toast = el('toast');
const startBtn = el('startBtn');
const cameraBtn = el('cameraBtn');
const torchBtn = el('torchBtn');

const DEFAULT_HINT = '바코드를 네모 안에 비추면 알아서 찍혀요';
const CAMERA_KEY = 'scan.camera';   // 고른 카메라를 기억해 두는 이름

// 홈 화면 어플로 열었는지, 사파리 같은 브라우저로 열었는지
const standalone =
  window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const modeText = standalone ? '홈 화면 어플' : '브라우저(사파리)';
el('modeLabel').textContent = '지금 여는 방식: ' + modeText;

// 시험하는 동안 기억하는 값
const state = {
  scans: [],        // 찍은 기록: { code 번호, gap 앞 책에서 걸린 초, wrong 틀림 표시 }
  lastAt: 0,        // 마지막으로 찍힌 시각
  cameraMs: 0,      // 카메라를 켜는 데 걸린 시간
  cameras: [],      // 고를 수 있는 카메라 목록
  torch: false,     // 손전등이 켜져 있는지
  notBook: 0,       // 책이 아닌 바코드가 읽힌 횟수
  speed: 0,         // 기록 화면을 열 때 잰 해석 속도
  active: false,    // 찍기 화면이 켜져 있는지
  audio: null,
  wakeLock: null,
  hintTimer: 0,
  lastNotBook: '',
};

const scanner = new BarcodeScanner({
  video: el('video'),
  getRegion: decodeRegion,
  onAccept: onAccept,
  onDuplicate: () => flashHint('방금 찍은 책이에요. 다음 책을 비춰 주세요'),
  onNotBook: (code) => {
    // 같은 바코드를 계속 비추는 동안에는 한 번만 센다
    if (code !== state.lastNotBook) {
      state.lastNotBook = code;
      state.notBook += 1;
    }
    flashHint('책 바코드가 아니에요');
  },
});

// 바코드를 찾을 영역: 네모를 가운데에 둔 정사각형 (가로는 화면 전체)
// 책을 세로로 놓아 바코드가 세워져 있어도 읽히도록 위아래를 넉넉히 잡는다
function decodeRegion() {
  const f = finder.getBoundingClientRect();
  const side = window.innerWidth;
  const middle = f.top + f.height / 2;
  return { left: 0, top: middle - side / 2, width: side, height: side };
}

// ───────── 저장해 둔 카메라 선택 읽고 쓰기 ─────────
// (사생활 보호 모드에서는 저장이 막혀 있을 수 있어서 실패해도 넘어간다)
function loadCameraChoice() {
  try { return localStorage.getItem(CAMERA_KEY) || ''; } catch (err) { return ''; }
}
function saveCameraChoice(id) {
  try { if (id) localStorage.setItem(CAMERA_KEY, id); else localStorage.removeItem(CAMERA_KEY); } catch (err) { /* 무시 */ }
}

// ───────── 카메라 켜기 ─────────
async function startCamera() {
  showError('');
  startBtn.disabled = true;
  startBtn.textContent = '카메라 켜는 중';
  unlockSound();
  // 영상이 놓일 찍기 화면을 먼저 보여 준 뒤 카메라를 켠다
  intro.hidden = true;
  scan.hidden = false;
  setHint('카메라를 켜고 있어요');
  const began = performance.now();
  try {
    const saved = loadCameraChoice();
    try {
      await scanner.start(saved || undefined);
    } catch (err) {
      // 기억해 둔 카메라가 없어졌으면 기본 뒤쪽 카메라로 다시 시도한다
      const gone = err && (err.name === 'OverconstrainedError' || err.name === 'NotFoundError');
      if (!saved || !gone) throw err;
      saveCameraChoice('');
      await scanner.start();
    }
  } catch (err) {
    // 못 켰으면 시작 화면으로 돌아가 이유를 보여 준다
    leaveScan();
    showError(messageFor(err));
    return false;
  } finally {
    startBtn.disabled = false;
    startBtn.textContent = '카메라 켜기';
  }
  state.cameraMs = performance.now() - began;
  state.lastAt = performance.now();
  state.active = true;
  setHint(DEFAULT_HINT);
  await refreshCameraControls();
  keepAwake();
  return true;
}

// 카메라가 안 켜질 때 보여 줄 말
function messageFor(err) {
  const name = err && err.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return '카메라가 허용되지 않았어요. 아이폰 설정에서 이 사이트의 카메라를 허용으로 바꾼 뒤 다시 눌러 주세요.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return '쓸 수 있는 카메라를 찾지 못했어요.';
  if (name === 'NotReadableError') return '다른 앱이 카메라를 쓰고 있어요. 그 앱을 닫고 다시 눌러 주세요.';
  return '카메라를 켜지 못했어요. ' + (err && err.message ? err.message : '');
}

function showError(text) {
  const box = el('introError');
  box.textContent = text;
  box.hidden = text === '';
}

// 카메라 바꾸기 버튼과 손전등 버튼을 쓸 수 있을 때만 보여 준다
async function refreshCameraControls() {
  try {
    state.cameras = await scanner.listCameras();
  } catch (err) {
    state.cameras = [];
  }
  cameraBtn.hidden = state.cameras.length < 2;
  torchBtn.hidden = !scanner.info().torch;
  state.torch = false;
  torchBtn.setAttribute('aria-pressed', 'false');
}

// 다음 카메라로 바꾼다 (아이폰은 렌즈가 여러 개라 가까이서 잘 잡히는 렌즈를 찾아볼 수 있다)
async function switchCamera() {
  if (state.cameras.length < 2) return;
  const current = scanner.info().deviceId;
  const index = state.cameras.findIndex((c) => c.deviceId === current);
  const next = state.cameras[(index + 1) % state.cameras.length];
  cameraBtn.disabled = true;
  try {
    await scanner.start(next.deviceId);
    saveCameraChoice(next.deviceId);
    flashHint(next.label || '카메라를 바꿨어요');
    await refreshCameraControls();
  } catch (err) {
    flashHint('이 카메라는 켤 수 없어요');
    try { await scanner.start(current || undefined); } catch (again) { leaveScan(); showError(messageFor(again)); }
  } finally {
    cameraBtn.disabled = false;
  }
}

async function toggleTorch() {
  const want = !state.torch;
  const ok = await scanner.setTorch(want);
  if (ok) {
    state.torch = want;
    torchBtn.setAttribute('aria-pressed', String(want));
  }
}

// 찍는 동안 화면이 꺼지지 않게 한다 (지원하는 폰에서만)
async function keepAwake() {
  try {
    if (navigator.wakeLock) state.wakeLock = await navigator.wakeLock.request('screen');
  } catch (err) { /* 안 되면 그냥 둔다 */ }
}

function releaseAwake() {
  if (state.wakeLock) state.wakeLock.release().catch(() => {});
  state.wakeLock = null;
}

// 찍기 화면을 닫고 시작 화면으로 돌아간다
function leaveScan() {
  scanner.stop();
  releaseAwake();
  state.active = false;
  scan.hidden = true;
  sheet.hidden = true;
  intro.hidden = false;
}

// ───────── 소리 ─────────
// 아이폰은 사람이 화면을 누른 뒤에만 소리를 낼 수 있어서, 카메라 켜기를 누를 때 소리를 준비한다
function unlockSound() {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return;
  if (!state.audio) state.audio = new AudioCtx();
  if (state.audio.state === 'suspended') state.audio.resume().catch(() => {});
}

// 찍혔을 때 나는 짧은 삑 소리
function beep() {
  const ctx = state.audio;
  if (!ctx) return;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.value = 1320;
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.4, now + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.16);
}

// ───────── 책이 찍혔을 때 ─────────
function onAccept(code) {
  const now = performance.now();
  const gap = (now - state.lastAt) / 1000;
  state.lastAt = now;
  state.lastNotBook = '';
  state.scans.push({ code, gap, wrong: false });

  beep();
  if (navigator.vibrate) navigator.vibrate(40);   // 진동은 안드로이드에서만 된다

  // 네모 테두리를 잠깐 초록으로
  finder.classList.add('hit');
  setTimeout(() => finder.classList.remove('hit'), 350);

  setHint(DEFAULT_HINT);
  renderScanScreen();
}

// 방금 찍은 번호, 권수, 책탑을 다시 그린다
function renderScanScreen() {
  const n = state.scans.length;
  el('count').textContent = String(n);

  const last = state.scans[n - 1];
  toast.hidden = !last;
  if (last) {
    el('toastCode').textContent = formatLikePrinted(last.code);
    el('toastSub').textContent = (n === 1 ? '켜고 나서 ' : '앞 책에서 ') + last.gap.toFixed(1) + '초';
    el('toastNth').textContent = n + '번째';
  }

  // 책탑: 최근 9권까지만 책등으로 쌓는다
  const widths = [92, 78, 88, 72, 84, 76, 90, 80, 86];
  const offsets = [4, 14, 0, 20, 8, 16, 2, 12, 6];
  const spines = el('spines');
  spines.textContent = '';
  const first = Math.max(0, n - 9);
  for (let i = first; i < n; i++) {
    const spine = document.createElement('div');
    spine.className = 'spine';
    spine.style.width = widths[i % 9] + 'px';
    spine.style.marginLeft = offsets[i % 9] + 'px';
    spines.appendChild(spine);
  }
}

// 안내 문구를 바꾼다
function setHint(text) {
  clearTimeout(state.hintTimer);
  hint.textContent = text;
}

// 안내 문구를 2초 동안만 바꿨다가 되돌린다
function flashHint(text) {
  setHint(text);
  state.hintTimer = setTimeout(() => { hint.textContent = DEFAULT_HINT; }, 2000);
}

// ───────── 기록 화면 ─────────
function openSheet() {
  state.speed = scanner.decodesPerSecond();
  scanner.pause();
  renderSheet();
  el('copyMsg').textContent = '';
  sheet.hidden = false;
}

function closeSheet() {
  sheet.hidden = true;
  state.lastAt = performance.now();   // 기록을 보던 시간은 간격에 넣지 않는다
  scanner.resume();
}

// 시험 결과를 숫자로 정리한다
function summarize() {
  const n = state.scans.length;
  const wrong = state.scans.filter((s) => s.wrong).length;
  const gaps = state.scans.slice(1).map((s) => s.gap);   // 첫 권은 조준 시간이 섞여서 뺀다
  const average = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : 0;
  const fastest = gaps.length ? Math.min(...gaps) : 0;
  const cam = scanner.info();
  const rows = [
    ['여는 방식', modeText],
    ['찍은 권수', n + '권' + (wrong ? ' (틀림 ' + wrong + ')' : '')],
    ['평균 간격', gaps.length ? average.toFixed(1) + '초' : '두 권부터 나와요'],
    ['가장 빠른 간격', gaps.length ? fastest.toFixed(1) + '초' : '두 권부터 나와요'],
    ['카메라 켜는 데', (state.cameraMs / 1000).toFixed(1) + '초'],
    ['카메라', (cam.label || '이름 없음') + ' ' + cam.width + '×' + cam.height],
    ['해석 속도', '1초에 ' + state.speed.toFixed(0) + '장'],
    ['책 아닌 바코드', state.notBook + '번'],
  ];
  // 해석하다 오류가 난 적이 있으면 원인을 찾을 수 있게 같이 적는다
  if (scanner.lastError) rows.push(['해석 오류', scanner.lastError]);
  return rows;
}

function renderSheet() {
  // 요약 표
  const summary = el('summary');
  summary.textContent = '';
  for (const [name, value] of summarize()) {
    const dt = document.createElement('dt');
    dt.textContent = name;
    const dd = document.createElement('dd');
    dd.textContent = value;
    summary.append(dt, dd);
  }

  // 찍은 번호 목록 (줄을 누르면 틀림 표시)
  const list = el('list');
  list.textContent = '';
  state.scans.forEach((s, i) => {
    const li = document.createElement('li');
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'row';
    row.setAttribute('aria-pressed', String(s.wrong));

    const num = document.createElement('span');
    num.className = 'row-n';
    num.textContent = String(i + 1);
    const code = document.createElement('span');
    code.className = 'row-code';
    code.textContent = formatLikePrinted(s.code);
    row.append(num, code);

    if (s.wrong) {
      const mark = document.createElement('span');
      mark.className = 'row-wrong';
      mark.textContent = '틀림';
      row.append(mark);
    }
    const gap = document.createElement('span');
    gap.className = 'row-gap';
    gap.textContent = s.gap.toFixed(1) + '초';
    row.append(gap);

    row.addEventListener('click', () => {
      s.wrong = !s.wrong;
      renderSheet();
    });
    li.appendChild(row);
    list.appendChild(li);
  });
}

// 결과를 글로 만들어 복사한다 (메시지에 붙여 넣어 보내는 용도)
async function copyResult() {
  const lines = ['[바코드 시험 결과]'];
  for (const [name, value] of summarize()) lines.push(name + ': ' + value);
  lines.push('기기 정보: ' + navigator.userAgent);
  state.scans.forEach((s, i) => {
    lines.push((i + 1) + '. ' + s.code + ' (' + s.gap.toFixed(1) + '초)' + (s.wrong ? ' 틀림' : ''));
  });
  const text = lines.join('\n');

  let ok = false;
  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch (err) {
    // 복사 기능이 막힌 브라우저에서는 옛 방식으로 한 번 더 시도한다
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    try { ok = document.execCommand('copy'); } catch (again) { ok = false; }
    area.remove();
  }
  el('copyMsg').textContent = ok
    ? '복사했어요. 메시지에 붙여 넣어 보내 주세요.'
    : '복사하지 못했어요. 이 화면을 캡처해서 보내 주세요.';
}

// 처음부터 다시: 기록을 모두 지운다
function resetAll() {
  state.scans = [];
  state.notBook = 0;
  state.lastNotBook = '';
  scanner.resetFilter();
  renderScanScreen();
  renderSheet();
  el('copyMsg').textContent = '기록을 지웠어요.';
}

// ───────── 버튼 연결 ─────────
startBtn.addEventListener('click', startCamera);
el('closeBtn').addEventListener('click', leaveScan);
cameraBtn.addEventListener('click', switchCamera);
torchBtn.addEventListener('click', toggleTorch);
el('sheetBtn').addEventListener('click', openSheet);
el('sheetClose').addEventListener('click', closeSheet);
el('copyBtn').addEventListener('click', copyResult);
el('resetBtn').addEventListener('click', resetAll);

// 다른 앱으로 나갔다 오면 아이폰이 카메라를 끊으므로, 돌아왔을 때 다시 켠다
document.addEventListener('visibilitychange', async () => {
  if (!state.active) return;
  if (document.hidden) {
    scanner.stop();
    releaseAwake();
    return;
  }
  try {
    await scanner.start(loadCameraChoice() || undefined);
    if (!sheet.hidden) scanner.pause();
    state.lastAt = performance.now();
    await refreshCameraControls();
    keepAwake();
  } catch (err) {
    leaveScan();
    showError(messageFor(err));
  }
});

// 화면을 완전히 떠날 때는 카메라를 끈다
window.addEventListener('pagehide', () => scanner.stop());
