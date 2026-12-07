// 오늘 화면: 날짜, 그날 권수와 책탑, 분류별 카드(시간, 책 줄)

import * as store from './store.js';
import { el, esc, spinesHtml } from './dom.js';
import { rowHtml, handleRowClick } from './rows.js';
import { today, shiftDay, formatDay, relativeDay } from './dates.js';
import { CATEGORIES } from './config.js';

const TOWER_MAX = 12;        // 책탑에 그리는 책등 수 (최근 12권)

let day = today();           // 지금 보고 있는 날
let following = true;        // '오늘'을 보고 있는 중인지 (자정이 지나면 새 오늘로 따라간다)
let hooks = {};              // 바깥(main.js)에서 넘겨준 동작들: openBook, snack, openGoal
let drawn = { day: '', total: 0 };   // 직전에 그린 날과 권수 (새 책등에만 떨어지는 움직임을 주려고)
let notes = [];              // 날짜 아래에 보여 줄 안내 문장들
let shown = { legend: '', spines: '', cats: '' };   // 지금 화면에 그려져 있는 내용

export function getDay() {
  return day;
}

export function setDay(next) {
  // 아직 오지 않은 날에는 기록하지 않는다
  day = next > today() ? today() : next;
  following = day === today();
  render();
}

// 날짜 아래 안내(인터넷 끊김, 목록 없음 등)를 바꾼다
export function setNotes(list) {
  notes = list;
  const node = el('syncNote');
  node.hidden = notes.length === 0;
  node.textContent = notes.join(' ');
}

export function initToday(given) {
  hooks = given;

  el('prevDay').addEventListener('click', () => setDay(shiftDay(day, -1)));
  el('nextDay').addEventListener('click', () => setDay(shiftDay(day, 1)));
  el('dayNote').addEventListener('click', () => { if (day !== today()) setDay(today()); });

  // 카드 안의 버튼들은 한곳에서 받아서 처리한다 (다시 그릴 때마다 버튼이 새로 생기기 때문)
  el('cats').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-act]');
    if (!button) return;
    if (button.dataset.act === 'time') {
      store.addMinutes(day, button.dataset.cat, Number(button.dataset.delta));
      return;
    }
    // 목표 글자를 누르면 이 날의 목표를 고치는 창이 열린다
    if (button.dataset.act === 'goal') {
      hooks.openGoal(day);
      return;
    }
    handleRowClick(event, () => day, hooks);
  });

  // 값이 바뀌면 다시 그린다
  store.subscribe(() => render());

  // 어플로 돌아왔을 때 날짜가 바뀌어 있으면(자정이 지났으면) 새 오늘을 보여 준다
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && following && day !== today()) setDay(today());
  });

  render();
}

export function render() {
  const view = store.dayView(day);
  const isToday = day === today();

  // 날짜
  el('dayName').textContent = formatDay(day);
  const note = el('dayNote');
  note.textContent = isToday ? '오늘' : relativeDay(day) + ' 기록이에요. 오늘로 돌아가기';
  note.classList.toggle('back', !isToday);
  note.disabled = isToday;
  el('nextDay').disabled = isToday;

  // 권수와 분류별 권수
  // 아래 세 부분은 내용이 달라졌을 때만 새로 그린다.
  // (버튼을 누르는 짧은 순간에 화면이 새로 그려지면 누른 것이 무시될 수 있어서, 필요 없는 다시 그리기를 피한다)
  el('heroTotal').textContent = String(view.total);
  const legend = view.cats.map((c) => (
    '<div class="legend-row"><i style="background:' + c.color + '"></i><span>' + esc(c.name) + '</span><b>' + c.count + '권</b></div>'
  )).join('');
  if (legend !== shown.legend) el('heroLegend').innerHTML = legend;

  // 책탑: 읽은 횟수만큼 책등을 쌓는다 (같은 책 세 번이면 책등 세 개)
  const tower = view.total
    ? spinesHtml(view.order, 'big', TOWER_MAX)
    : '<p class="tower-empty">책을 찍으면<br>여기에 쌓여요</p>';
  if (tower !== shown.spines || drawn.day !== day) {
    const spines = el('heroSpines');
    spines.innerHTML = tower;
    // 같은 날에 한 권이 늘었을 때만 맨 위 책등을 떨어뜨린다
    if (drawn.day === day && view.total === drawn.total + 1 && spines.lastElementChild) {
      spines.lastElementChild.classList.add('drop');
    }
  }
  drawn = { day, total: view.total };

  const cats = view.cats.map(catHtml).join('');
  if (cats !== shown.cats) el('cats').innerHTML = cats;
  shown = { legend, spines: tower, cats };
}

// 분류 카드 하나
function catHtml(c) {
  const pct = c.goal > 0 ? Math.min(100, Math.round((c.minutes / c.goal) * 100)) : 0;
  const goalText = c.goal > 0 ? '목표 ' + c.goal + '분' : '목표 없음';
  const chip = (delta, label, extra = '') => (
    '<button type="button" class="chip' + extra + '" data-act="time" data-cat="' + c.key + '" data-delta="' + delta + '">' + label + '</button>'
  );
  return (
    '<section class="cat" aria-label="' + esc(c.name) + '">' +
      '<div class="cat-head">' +
        '<div class="cat-name"><i style="background:' + c.color + '"></i><h2>' + esc(c.name) + '</h2><span>' + c.count + '권</span></div>' +
        '<div class="cat-time">' +
          (c.done ? '<span class="stamp">달성</span>' : '') +
          '<b>' + c.minutes + '분</b>' +
          '<button type="button" class="goal-btn" data-act="goal" aria-label="' + esc(c.name) + ' ' + goalText + ', 이 날 목표 고치기">' + goalText + '</button>' +
        '</div>' +
      '</div>' +
      '<div class="meter" role="img" aria-label="' + goalText + ' 중 ' + c.minutes + '분"><i style="width:' + pct + '%;background:' + c.color + '"></i></div>' +
      '<div class="chips">' +
        chip(5, '+5분') + chip(15, '+15분') + chip(30, '+30분') + chip(-5, '−5분', ' minus') +
      '</div>' +
      '<div class="rows">' + c.books.map((row) => rowHtml(row, c.key)).join('') + '</div>' +
    '</section>'
  );
}

// 분류 이름 찾기 (다른 화면에서도 쓴다)
export function categoryName(key) {
  const found = CATEGORIES.find((c) => c.key === key);
  return found ? found.name : key;
}
