// 오늘 화면: 날짜, 그날 권수와 책탑, 분류별 카드(시간, 책 줄)

import * as store from './store.js';
import { el, esc, coverHtml, levelHtml, spinesHtml, bookTitle } from './dom.js';
import { today, shiftDay, formatDay, relativeDay } from './dates.js';
import { CATEGORIES } from './config.js';

const TOWER_MAX = 12;        // 책탑에 그리는 책등 수 (최근 12권)

let day = today();           // 지금 보고 있는 날
let following = true;        // '오늘'을 보고 있는 중인지 (자정이 지나면 새 오늘로 따라간다)
let hooks = {};              // 바깥(main.js)에서 넘겨준 동작들: openBook, snack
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
    const { act, cat, key } = button.dataset;
    if (act === 'time') {
      store.addMinutes(day, cat, Number(button.dataset.delta));
    } else if (act === 'inc') {
      store.addRead(key, cat === 'listen' ? 'listen' : (store.getBook(key) || {}).category || cat, day);
    } else if (act === 'dec') {
      decrease(key, cat);
    } else if (act === 'open') {
      hooks.openBook(key);
    }
  });

  // 값이 바뀌면 다시 그린다
  store.subscribe(() => render());

  // 어플로 돌아왔을 때 날짜가 바뀌어 있으면(자정이 지났으면) 새 오늘을 보여 준다
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && following && day !== today()) setDay(today());
  });

  render();
}

// 횟수를 하나 줄인다. 마지막 한 번을 줄여서 줄이 사라지면 되돌릴 기회를 준다
function decrease(key, cat) {
  const removed = store.removeRead(key, cat, day);
  if (!removed) return;
  if (store.countReads(key, cat, day) > 0) return;
  const book = store.getBook(key);
  const name = book && book.title ? '"' + book.title + '"' : '책';
  hooks.snack(name + ' 기록을 뺐어요', '되돌리기', () => store.restoreRead(removed.id));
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
          '<b>' + c.minutes + '분</b><span>' + goalText + '</span>' +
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

// 책 한 줄: 표지, 제목, 단계, 지은이, 횟수 올리고 내리기
function rowHtml(row, cat) {
  const book = row.book;
  const key = esc(book.key);
  const waiting = !book.title;
  return (
    '<div class="row">' +
      '<button type="button" class="row-open" data-act="open" data-key="' + key + '" aria-label="' + esc(bookTitle(book)) + ' 정보 열기">' +
        coverHtml(book) +
        '<span class="row-text">' +
          '<span class="row-title' + (waiting ? ' waiting' : '') + '">' + esc(bookTitle(book)) + '</span>' +
          '<span class="row-sub">' + levelHtml(book) + '<span class="row-author">' + esc(book.author || '') + '</span></span>' +
        '</span>' +
      '</button>' +
      '<div class="stepper">' +
        '<button type="button" class="dec" data-act="dec" data-cat="' + cat + '" data-key="' + key + '" aria-label="한 번 줄이기">' +
          '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 12h12"/></svg>' +
        '</button>' +
        '<b>' + row.count + '</b>' +
        '<button type="button" data-act="inc" data-cat="' + cat + '" data-key="' + key + '" aria-label="한 번 더 읽음">' +
          '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 12h12M12 6v12"/></svg>' +
        '</button>' +
      '</div>' +
    '</div>'
  );
}

// 분류 이름 찾기 (다른 화면에서도 쓴다)
export function categoryName(key) {
  const found = CATEGORIES.find((c) => c.key === key);
  return found ? found.name : key;
}
