// 아래에서 올라오는 창과 잠깐 뜨는 알림

import { el } from './dom.js';

let current = '';        // 지금 열려 있는 창의 이름
let onClosed = null;     // 닫힐 때 부를 동작

// 창을 연다. 다른 창이 열려 있으면 먼저 닫는다
export function openSheet(id, whenClosed) {
  if (current) closeSheet();
  current = id;
  onClosed = whenClosed || null;
  el('sheetBack').hidden = false;
  const sheet = el(id);
  sheet.hidden = false;
  sheet.scrollTop = 0;
}

export function closeSheet() {
  if (!current) return;
  // 글을 적던 중이면 입력을 끝내서 적은 내용이 저장되게 한다
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  el(current).hidden = true;
  el('sheetBack').hidden = true;
  current = '';
  const done = onClosed;
  onClosed = null;
  if (done) done();
}

export function initSheets() {
  // 창 바깥의 어두운 부분이나 닫기 버튼을 누르면 닫는다
  el('sheetBack').addEventListener('click', closeSheet);
  document.addEventListener('click', (event) => {
    if (event.target.closest('[data-close]')) closeSheet();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeSheet();
  });
}

// ───────── 잠깐 뜨는 알림 ─────────

let snackTimer = 0;
let snackAction = null;

// text: 알릴 말, actionLabel과 action: 붙일 버튼(예: 되돌리기)과 눌렀을 때 할 일
export function snack(text, actionLabel, action) {
  const box = el('snack');
  const button = el('snackAction');
  el('snackText').textContent = text;
  snackAction = action || null;
  button.hidden = !action;
  button.textContent = actionLabel || '';
  box.hidden = false;
  clearTimeout(snackTimer);
  // 되돌리기 버튼이 있으면 누를 시간을 넉넉히 준다
  snackTimer = setTimeout(() => { box.hidden = true; }, action ? 6000 : 3200);
}

export function initSnack() {
  el('snackAction').addEventListener('click', () => {
    el('snack').hidden = true;
    clearTimeout(snackTimer);
    if (snackAction) snackAction();
    snackAction = null;
  });
}
