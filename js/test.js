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

const soundBtn = el('soundBtn');
const zoomBtn = el('zoomBtn');

const DEFAULT_HINT = '바코드를 네모 안에 비추면 알아서 찍혀요';
const CAMERA_KEY = 'scan.camera';   // 고른 카메라를 기억해 두는 이름
const SOUND_KEY = 'scan.sound';     // 소리를 껐는지 기억해 두는 이름
const ZOOM_KEY = 'scan.zoom';       // 확대를 켰는지 기억해 두는 이름
const ZOOM_IN = 2;                  // 확대했을 때의 배율

// ───────── 어디서 열었는지 알아내기 ─────────
// 카카오톡 같은 앱 안인지, 홈 화면 어플인지, 일반 브라우저인지에 따라 카메라 동작이 달라서 결과에 같이 적는다
const ua = navigator.userAgent;
const isIOS = /iPhone|iPad|iPod/i.test(ua);

// 링크를 누르면 자기 앱 안에서 열어 버리는 앱들
function detectInApp() {
  const apps = [
    [/KAKAOTALK/i, '카카오톡'],
    [/NAVER\(inapp/i, '네이버 앱'],
    [/DaumApps/i, '다음 앱'],
    [/Instagram/i, '인스타그램'],
    [/FBAN|FBAV|FB_IAB/i, '페이스북'],
    [/\bLine\//i, '라인'],
  ];
  for (const [pattern, name] of apps) if (pattern.test(ua)) return name;
  return '';
}

function browserName() {
  if (/CriOS|Chrome\//i.test(ua) && !/Edg|SamsungBrowser/i.test(ua)) return '크롬';
  if (/SamsungBrowser/i.test(ua)) return '삼성 인터넷';
  if (/FxiOS|Firefox/i.test(ua)) return '파이어폭스';
  if (/EdgiOS|Edg\//i.test(ua)) return '엣지';
  if (/Safari/i.test(ua)) return '사파리';
  return '';
}

const inApp = detectInApp();
const standalone =
  window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const modeText = inApp
  ? inApp + ' 안 브라우저'
  : standalone
    ? '홈 화면 어플'
    : '브라우저' + (browserName() ? '(' + browserName() + ')' : '');
el('modeLabel').textContent = '지금 여는 방식: ' + modeText;

// 앱 안에서 열렸으면 사파리로 넘어가는 방법을 안내한다
// (앱 안 브라우저에서는 홈 화면에 추가할 수 없고, 로그인이나 저장한 내용이 사파리와 따로 논다)
const outName = isIOS ? '사파리' : '기본 브라우저';
if (inApp) {
  el('inappText').textContent =
    '지금 ' + inApp + ' 안에서 열렸어요. 여기서도 찍어 볼 수 있지만, 홈 화면에 추가하려면 ' + outName + '에서 열어야 해요.';
  el('openOutBtn').textContent = outName + '로 열기';
  // 바깥 브라우저로 넘기는 주소는 카카오톡에만 있다
  el('openOutBtn').hidden = inApp !== '카카오톡';
  el('inappBox').hidden = false;
}

// 카카오톡에게 "이 주소를 바깥 브라우저로 열어 줘"라고 부탁한다
// (카카오가 공식으로 보장하는 기능은 아니라서, 안 넘어갈 때의 방법도 같이 알려 준다)
function openOutside() {
  location.href = 'kakaotalk://web/openExternal?url=' + encodeURIComponent(location.href);
  setTimeout(() => {
    if (document.hidden) return;   // 넘어갔으면 아무 말도 하지 않는다
    el('inappMsg').textContent =
      '안 넘어가면 화면 아래의 공유 버튼에서 ' + outName + '를 고르거나, 주소 복사를 눌러 ' + outName + ' 주소창에 붙여 넣어 주세요.';
  }, 1500);
}

async function copyAddress() {
  const ok = await copyText(location.href);
  el('inappMsg').textContent = ok
    ? '주소를 복사했어요. ' + outName + '를 열고 주소창에 붙여 넣어 주세요.'
    : '복사하지 못했어요. 주소창의 주소를 길게 눌러 복사해 주세요.';
}

// 글을 복사한다. 됐으면 true
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (err) {
    // 복사 기능이 막힌 브라우저에서는 옛 방식으로 한 번 더 시도한다
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (again) { ok = false; }
    area.remove();
    return ok;
  }
}

// 시험하는 동안 기억하는 값
const state = {
  scans: [],        // 찍은 기록: { code 번호, gap 앞 책에서 걸린 초, px 바코드 가로 길이, zoom 그때 배율, wrong 틀림 표시 }
  lastAt: 0,        // 마지막으로 찍힌 시각
  cameraMs: 0,      // 카메라를 켜는 데 걸린 시간
  cameras: [],      // 고를 수 있는 카메라 목록
  torch: false,     // 손전등이 켜져 있는지
  notBook: 0,       // 책이 아닌 바코드가 읽힌 횟수
  speed: 0,         // 기록 화면을 열 때 잰 해석 속도
  active: false,    // 찍기 화면이 켜져 있는지
  audio: null,
  beepEl: null,               // 삑 소리를 내는 소리 재생기
  sound: loadSoundChoice(),   // 찍힐 때 소리를 낼지
  zoomed: loadZoomChoice(),   // 2배로 확대해서 볼지
  zoomNow: 1,                 // 지금 실제로 걸려 있는 배율
  wakeLock: null,
  hintTimer: 0,
  hitTimer: 0,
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

// 확대는 기본이 1배다 (1배로도 잘 읽힌다는 시험 결과가 있어서, 2배는 버튼을 눌렀을 때만 쓴다)
function loadZoomChoice() {
  try { return localStorage.getItem(ZOOM_KEY) === 'on'; } catch (err) { return false; }
}
function saveZoomChoice(on) {
  try { localStorage.setItem(ZOOM_KEY, on ? 'on' : 'off'); } catch (err) { /* 무시 */ }
}

function loadSoundChoice() {
  try { return localStorage.getItem(SOUND_KEY) !== 'off'; } catch (err) { return true; }
}
function saveSoundChoice(on) {
  try { localStorage.setItem(SOUND_KEY, on ? 'on' : 'off'); } catch (err) { /* 무시 */ }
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
  await applyZoom();
}

// 확대 배율을 맞춘다.
// 2배로 당겨 보면 폰을 책에서 조금 떨어뜨려도 바코드가 크게 잡힌다. 작은 바코드가 잘 안 읽힐 때 쓴다.
async function applyZoom() {
  const range = scanner.info().zoomRange;
  // 배율을 1배, 2배처럼 말하는 기기에서만 쓴다 (범위가 1 이하에서 시작하고 2 이상까지 되는 경우)
  const can = Boolean(range) && range[0] <= 1 && range[1] >= ZOOM_IN;
  zoomBtn.hidden = !can;
  state.zoomNow = 1;
  if (!can) return;
  const want = state.zoomed ? ZOOM_IN : Math.max(1, range[0]);
  const ok = await scanner.setZoom(want);
  if (ok) state.zoomNow = want;
  zoomBtn.textContent = state.zoomNow + '배';
  zoomBtn.setAttribute('aria-label', '확대 ' + state.zoomNow + '배. 누르면 바뀌어요');
}

// 확대 버튼: 1배와 2배를 오간다
async function toggleZoom() {
  state.zoomed = !state.zoomed;
  saveZoomChoice(state.zoomed);
  await applyZoom();
  flashHint('확대 ' + state.zoomNow + '배');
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
//
// 아이폰은 옆의 무음 스위치가 켜져 있으면 웹의 효과음(계산해서 내는 소리)을 꺼 버린다.
// 반면 음악이나 영상처럼 "소리 파일을 재생"하는 건 무음이어도 들린다.
// 그래서 삑 소리를 작은 소리 파일로 만들어 재생기로 틀고, 그게 안 될 때만 효과음 방식으로 낸다.
function unlockSound() {
  try {
    if (navigator.audioSession) navigator.audioSession.type = 'playback';
  } catch (err) { /* 지원하지 않으면 그냥 둔다 */ }

  // 1) 소리 파일 재생기: 손으로 누른 순간 한 번 틀어 두면, 그 뒤로는 손을 안 대도 틀 수 있다
  if (!state.beepEl) {
    const player = new Audio(makeBeepSound());
    player.preload = 'auto';
    player.setAttribute('playsinline', '');
    state.beepEl = player;
  }
  const player = state.beepEl;
  if (state.sound) {
    // 소리가 켜져 있으면 실제로 한 번 들려준다 ("이 소리가 나면 찍힌 것")
    player.muted = false;
    try { player.currentTime = 0; } catch (err) { /* 아직 준비 전이면 넘어간다 */ }
    const playing = player.play();
    if (playing && playing.catch) playing.catch(() => {});
  } else {
    // 꺼져 있으면 소리 없이 틀었다 멈춰서 준비만 해 둔다
    player.muted = true;
    const playing = player.play();
    if (playing && playing.then) {
      playing.then(() => { player.pause(); player.muted = false; }).catch(() => { player.muted = false; });
    }
  }

  // 2) 효과음 방식 (재생기가 안 될 때 쓰는 예비)
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return;
  if (!state.audio) state.audio = new AudioCtx();
  if (state.audio.state === 'suspended') state.audio.resume().catch(() => {});
}

// 삑 소리 파일(WAV)을 그 자리에서 만든다: 0.16초짜리 높은 음 하나
function makeBeepSound() {
  const rate = 44100;                       // 1초를 몇 조각으로 나눌지
  const seconds = 0.16;
  const count = Math.floor(rate * seconds);
  const bytes = new Uint8Array(44 + count * 2);
  const view = new DataView(bytes.buffer);
  const text = (at, word) => { for (let i = 0; i < word.length; i++) bytes[at + i] = word.charCodeAt(i); };
  // 파일 머리말: "이건 WAV 소리 파일이고, 한 줄짜리(모노) 16비트 소리다"
  text(0, 'RIFF'); view.setUint32(4, 36 + count * 2, true); text(8, 'WAVE');
  text(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, count * 2, true);
  // 소리 본문: 1320Hz 음을, 시작은 빠르게 키우고 끝은 부드럽게 줄인다 (툭툭 끊기는 잡음 방지)
  for (let i = 0; i < count; i++) {
    const t = i / rate;
    const fade = Math.min(1, t / 0.006) * Math.min(1, (seconds - t) / 0.06);
    view.setInt16(44 + i * 2, Math.round(Math.sin(2 * Math.PI * 1320 * t) * fade * 0.7 * 32767), true);
  }
  // 재생기가 읽을 수 있게 글자 형태(base64)의 주소로 바꾼다
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
  return 'data:audio/wav;base64,' + btoa(binary);
}

// 찍혔을 때 나는 짧은 삑 소리
function beep() {
  if (!state.sound) return;
  const player = state.beepEl;
  if (player) {
    try { player.currentTime = 0; } catch (err) { /* 넘어간다 */ }
    const playing = player.play();
    // 재생기가 거절하면 효과음 방식으로 낸다
    if (playing && playing.catch) playing.catch(() => beepByEffect());
    return;
  }
  beepByEffect();
}

// 예비: 효과음 방식의 삑 소리 (무음 스위치가 켜져 있으면 안 들린다)
function beepByEffect() {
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

// 스피커 버튼: 소리를 켜고 끈다
function toggleSound() {
  state.sound = !state.sound;
  saveSoundChoice(state.sound);
  soundBtn.setAttribute('aria-pressed', String(state.sound));
  // 켰을 때는 준비하면서 한 번 들려준다
  if (state.sound) unlockSound();
  flashHint(state.sound ? '찍힐 때 소리가 나요' : '소리를 껐어요');
}

// ───────── 책이 찍혔을 때 ─────────
function onAccept(code, detail) {
  const now = performance.now();
  const gap = (now - state.lastAt) / 1000;
  state.lastAt = now;
  state.lastNotBook = '';
  state.scans.push({ code, gap, px: (detail && detail.px) || 0, zoom: state.zoomNow, wrong: false });

  beep();
  // 진동은 안드로이드에서만 된다 (아이폰 사파리는 웹의 진동 기능이 없다)
  if (navigator.vibrate) navigator.vibrate(40);

  setHint(DEFAULT_HINT);
  renderScanScreen();
  celebrate();
}

// 찍힌 순간의 화면 표시: 네모가 초록으로 물들고 확인 표시가 뜨고, 번호 카드와 새 책등이 튀어 오른다
function celebrate() {
  clearTimeout(state.hitTimer);
  replay(finder, 'hit');
  state.hitTimer = setTimeout(() => finder.classList.remove('hit'), 560);
  replay(toast, 'pop');
  const newest = el('spines').lastElementChild;
  if (newest) newest.classList.add('drop');
}

// 같은 움직임을 처음부터 다시 틀기 (연달아 찍혀도 매번 보이게)
function replay(node, name) {
  node.classList.remove(name);
  void node.offsetWidth;   // 화면이 한 번 다시 계산하게 해서 움직임을 초기화한다
  node.classList.add(name);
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
  // 바코드가 영상에서 얼마나 크게 잡혔는지 (작을수록 겨우 읽힌 것)
  const sizes = state.scans.map((s) => s.px).filter((px) => px > 0);
  const sizeText = sizes.length
    ? '평균 ' + Math.round(sizes.reduce((a, b) => a + b, 0) / sizes.length) + ', 가장 작게 ' + Math.min(...sizes) + '픽셀'
    : '아직 없어요';
  const zoomText = cam.zoomRange
    ? '지금 ' + (cam.zoom === null ? '모름' : cam.zoom) + ' (범위 ' + cam.zoomRange[0] + '~' + cam.zoomRange[1] + ')'
    : '조절 안 됨';
  const rows = [
    ['여는 방식', modeText],
    ['찍은 권수', n + '권' + (wrong ? ' (틀림 ' + wrong + ')' : '')],
    ['평균 간격', gaps.length ? average.toFixed(1) + '초' : '두 권부터 나와요'],
    ['가장 빠른 간격', gaps.length ? fastest.toFixed(1) + '초' : '두 권부터 나와요'],
    ['카메라 켜는 데', (state.cameraMs / 1000).toFixed(1) + '초'],
    ['카메라', (cam.label || '이름 없음') + ' ' + cam.width + '×' + cam.height],
    ['확대', zoomText],
    ['바코드 폭', sizeText],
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
  // 한 줄에 한 권: 번호, 앞 책에서 걸린 시간, 바코드 폭(픽셀), 그때 확대 배율
  state.scans.forEach((s, i) => {
    lines.push((i + 1) + '. ' + s.code + ' ' + s.gap.toFixed(1) + '초 ' + s.px + ' x' + s.zoom + (s.wrong ? ' 틀림' : ''));
  });
  // 기기 정보는 길어서 맨 끝에 둔다 (붙여 넣다 잘려도 위쪽 숫자는 남는다)
  lines.push('기기 정보: ' + navigator.userAgent);
  const ok = await copyText(lines.join('\n'));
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
soundBtn.addEventListener('click', toggleSound);
zoomBtn.addEventListener('click', toggleZoom);
soundBtn.setAttribute('aria-pressed', String(state.sound));
el('openOutBtn').addEventListener('click', openOutside);
el('copyUrlBtn').addEventListener('click', copyAddress);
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
