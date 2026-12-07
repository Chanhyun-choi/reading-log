// 그날 목표 창: 그날만의 목표 시간을 분류별로 고친다
// (기본 목표는 설정에서 정하고, 여기서는 고른 하루만 바꾼다)

import * as store from './store.js';
import { el, esc } from './dom.js';
import { openSheet } from './sheets.js';
import { formatDay, today } from './dates.js';
import { CATEGORIES } from './config.js';

const STEP = 5;      // 한 번 누를 때 바뀌는 시간(분)
let day = '';        // 지금 고치고 있는 날

// 목표 시간을 글자로: 60 → '60분', 0 → '없음'
export function goalText(minutes) {
  return minutes > 0 ? minutes + '분' : '없음';
}

// 빼기, 값, 더하기가 나란히 있는 조절 칸 (설정의 기본 목표에도 같은 모양을 쓴다)
export function goalStepperHtml(cat, name, minutes) {
  return (
    '<div class="stepper">' +
      '<button type="button" class="dec" data-act="goal" data-cat="' + cat + '" data-delta="-' + STEP + '" aria-label="' + esc(name) + ' 목표 ' + STEP + '분 줄이기">' +
        '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 12h12"/></svg>' +
      '</button>' +
      '<b data-goal="' + cat + '">' + goalText(minutes) + '</b>' +
      '<button type="button" data-act="goal" data-cat="' + cat + '" data-delta="' + STEP + '" aria-label="' + esc(name) + ' 목표 ' + STEP + '분 늘리기">' +
        '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 12h12M12 6v12"/></svg>' +
      '</button>' +
    '</div>'
  );
}

export function initGoal() {
  // 더하기, 빼기 버튼
  el('goalBody').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-act="goal"]');
    if (!button || !day) return;
    const { goals } = store.goalsOn(day);
    store.setDayGoal(day, button.dataset.cat, goals[button.dataset.cat] + Number(button.dataset.delta));
  });
  // 기본 목표로 되돌리기
  el('goalReset').addEventListener('click', () => { if (day) store.clearDayGoals(day); });
  // 값이 바뀌면(다른 기기에서 바뀐 것도) 숫자만 고쳐 쓴다
  store.subscribe(() => { if (!el('goalSheet').hidden) update(); });
}

// 그날의 목표 창을 연다
export function openGoal(forDay) {
  day = forDay;
  el('goalTitle').textContent = (day === today() ? '오늘' : formatDay(day).replace(/ \S+요일$/, '')) + ' 목표';
  el('goalLead').textContent = (day === today() ? '오늘' : '이 날') + '만 바꿔요. 다른 날은 기본 목표를 그대로 따라요.';
  // 줄은 한 번만 그리고, 그 뒤에는 숫자만 바꾼다
  // (버튼을 연달아 누르는 사이에 버튼이 새로 그려지면 누른 것이 빠질 수 있다)
  const { goals } = store.goalsOn(day);
  el('goalBody').innerHTML = (
    '<div class="group">' +
      CATEGORIES.map((c) => (
        '<div class="setting">' +
          '<div class="setting-text goal-name">' +
            '<b><i style="background:' + c.color + '"></i>' + esc(c.name) + '</b>' +
            '<span data-sub="' + c.key + '"></span>' +
          '</div>' +
          goalStepperHtml(c.key, c.name, goals[c.key]) +
        '</div>'
      )).join('') +
    '</div>'
  );
  update();
  openSheet('goalSheet');
}

// 지금 값으로 숫자와 안내를 고쳐 쓴다
function update() {
  const { goals, base, custom } = store.goalsOn(day);
  const view = store.dayView(day);
  for (const c of view.cats) {
    const value = el('goalBody').querySelector('[data-goal="' + c.key + '"]');
    const sub = el('goalBody').querySelector('[data-sub="' + c.key + '"]');
    if (!value || !sub) continue;
    value.textContent = goalText(goals[c.key]);
    // 아래 작은 글: 그날 적은 시간, 그리고 기본 목표와 다르면 기본 목표가 얼마인지
    const parts = [];
    if (c.minutes > 0) parts.push('기록한 시간 ' + c.minutes + '분');
    if (goals[c.key] !== base[c.key]) parts.push('기본은 ' + goalText(base[c.key]));
    sub.textContent = parts.join(', ');
    sub.hidden = parts.length === 0;
  }
  el('goalReset').hidden = !custom;
}
