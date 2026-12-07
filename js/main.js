// 어플의 시작점: 각 화면을 준비하고, 로그인 상태에 따라 로그인 화면이나 오늘 화면을 보여 준다

import * as store from './store.js';
import { remote, explainError } from './remote-supabase.js';
import { Sync } from './sync.js';
import { el, watchBrokenCovers } from './dom.js';
import { initSheets, initSnack, snack } from './sheets.js';
import { initToday, getDay, setDay, setNotes } from './ui-today.js';
import { initScan, openScan } from './ui-scan.js';
import { initEditors, openReview, openBook } from './ui-editor.js';
import { initSettings, openSettings } from './ui-settings.js';
import { inApp, outName, openOutside, copyText } from './env.js';
import { today } from './dates.js';

const sync = new Sync(remote, explainError);

// 화면 셋(여는 중, 로그인, 어플) 가운데 하나만 보여 준다
function show(name) {
  for (const id of ['boot', 'login', 'app']) el(id).hidden = id !== name;
}

// ───────── 로그인 ─────────

function setupLogin() {
  const form = el('loginForm');
  const button = el('loginBtn');
  const errorBox = el('loginError');

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const email = el('loginEmail').value.trim();
    const password = el('loginPassword').value;
    errorBox.hidden = true;
    if (!email || !password) {
      errorBox.textContent = '이메일과 비밀번호를 모두 적어 주세요.';
      errorBox.hidden = false;
      return;
    }
    button.disabled = true;
    button.textContent = '로그인하는 중';
    try {
      const owner = await remote.signIn(email, password);
      // 이 폰에 다른 계정의 기록이 남아 있으면 지우고 시작한다
      const before = store.getOwner();
      if (before && before.id !== owner.id) await store.wipe();
      await store.setOwner(owner);
      el('loginPassword').value = '';
      enterApp();
    } catch (err) {
      errorBox.textContent = explainError(err);
      errorBox.hidden = false;
    } finally {
      button.disabled = false;
      button.textContent = '로그인';
    }
  });

  // 카카오톡 같은 앱 안에서 열렸으면 바깥 브라우저로 열라고 안내한다.
  // (앱 안 브라우저는 로그인을 따로 기억하고, 카메라 허용도 매번 묻는다)
  if (inApp) {
    el('inappBox').hidden = false;
    el('inappText').textContent = inApp + ' 안에서 열렸어요. ' + outName + '로 열어야 로그인이 유지되고 카메라도 매번 묻지 않아요.';
    const openBtn = el('openOutBtn');
    openBtn.textContent = outName + '로 열기';
    // 바깥으로 넘기는 기능은 카카오톡에서만 된다
    openBtn.hidden = inApp !== '카카오톡';
    openBtn.addEventListener('click', () => {
      openOutside();
      setTimeout(() => { el('inappMsg').textContent = '안 넘어가면 주소를 복사해서 ' + outName + '에 붙여 넣어 주세요.'; }, 1500);
    });
    el('copyUrlBtn').addEventListener('click', async () => {
      const ok = await copyText(location.href);
      el('inappMsg').textContent = ok ? '주소를 복사했어요. ' + outName + '를 열어 붙여 넣어 주세요.' : '복사하지 못했어요. 주소창의 주소를 길게 눌러 복사해 주세요.';
    });
  }
}

// 로그아웃: 올릴 것을 마저 올리고, 이 폰에 있던 기록을 지운다
async function signOut() {
  try { await sync.run(); } catch (err) { /* 못 올려도 로그아웃은 한다 */ }
  try { await remote.signOut(); } catch (err) { console.error(err); }
  await store.wipe();
  show('login');
}

// ───────── 어플 화면 ─────────

function enterApp() {
  show('app');
  setDay(today());
  sync.start();
  sync.run(true);
}

// 날짜 아래에 보여 줄 안내를 정한다
function updateNotes() {
  const notes = [];
  const status = sync.status;
  const waiting = store.dirtyCount();
  if (status.state === 'offline' && waiting) {
    notes.push('인터넷이 끊겨서 기록 ' + waiting + '개를 이 폰에만 저장했어요. 연결되면 알아서 올라가요.');
  } else if (status.state === 'error') {
    notes.push('기록을 올리지 못했어요. 설정에서 이유를 볼 수 있어요.');
  }
  // 책 목록이 없으면 찍어도 제목이 바로 안 뜨므로 알려 준다 (목록을 확인해 본 뒤에만)
  if (sync.catalogCheckedAt && !store.catalog.count) {
    notes.push('책 목록이 아직 없어요. 설정에서 목록 파일을 올리면 찍을 때 제목과 단계가 바로 떠요.');
  }
  setNotes(notes);
}

// 찍기 화면이 닫혔을 때: 단계가 없는 새 책이 있으면 단계 고르기 창을 띄운다
function onScanClosed({ needLevel }) {
  if (needLevel.length) openReview(needLevel);
}

// ───────── 시작 ─────────

async function boot() {
  watchBrokenCovers();
  initSheets();
  initSnack();
  setupLogin();

  // 폰 안에 저장해 둔 기록부터 읽는다 (인터넷이 없어도 바로 뜬다)
  let owner = null;
  try {
    owner = await store.loadLocal();
  } catch (err) {
    console.error('폰 안 저장소를 열지 못했어요', err);
  }

  initToday({ openBook, snack });
  initScan({ sync, onClose: onScanClosed });
  initEditors();
  initSettings({ sync, signOut, explain: explainError });

  el('scanBtn').addEventListener('click', () => openScan(getDay()));
  el('tabSettings').addEventListener('click', openSettings);
  el('tabToday').addEventListener('click', () => {
    setDay(today());
    el('today').scrollTop = 0;
  });

  sync.onStatus(updateNotes);
  store.subscribe(updateNotes);

  // 로그인이 풀리면(비밀번호를 바꿨거나 오래 안 써서 만료되면) 로그인 화면으로 보낸다.
  // 이 폰의 기록은 지우지 않는다. 같은 계정으로 다시 로그인하면 그대로 이어진다.
  remote.onAuthChange((event) => {
    if (event === 'SIGNED_OUT' && store.getOwner() && !el('app').hidden) show('login');
  });

  if (owner) {
    // 전에 로그인한 적이 있으면 바로 어플을 보여 주고, 로그인이 살아 있는지는 뒤에서 확인한다
    enterApp();
    try {
      const now = await remote.getOwner();
      if (!now) show('login');
      else if (now.id !== owner.id) {
        await store.wipe();
        await store.setOwner(now);
        enterApp();
      }
    } catch (err) {
      /* 인터넷이 없어서 확인을 못 한 것이면 그대로 쓴다 */
    }
    return;
  }

  try {
    const now = await remote.getOwner();
    if (now) {
      await store.setOwner(now);
      enterApp();
      return;
    }
  } catch (err) {
    console.error(err);
  }
  show('login');
}

boot();
