// 달력 화면: 한 달을 한눈에 보고, 날짜를 누르면 그날 읽은 책과 횟수를 고친다

import * as store from './store.js';
import { el, esc } from './dom.js';
import { rowHtml, handleRowClick } from './rows.js';
import { today, shiftDay, formatDay, monthStart, monthEnd, shiftMonth, formatMonth, weekdayOf, formatMinutes } from './dates.js';

let month = monthStart(today());   // 보고 있는 달의 첫날
let picked = today();              // 눌러서 고른 날
let hooks = {};                    // 바깥(main.js)에서 넘겨준 동작들: openBook, snack, scan, showDay
let visible = false;
let shown = { grid: '', rows: '' };   // 지금 화면에 그려져 있는 내용 (달라졌을 때만 새로 그린다)

export function initCalendar(given) {
  hooks = given;

  el('prevMonth').addEventListener('click', () => goMonth(shiftMonth(month, -1)));
  el('nextMonth').addEventListener('click', () => goMonth(shiftMonth(month, 1)));

  // 날짜 칸을 누르면 그날을 고른다
  el('calGrid').addEventListener('click', (event) => {
    const cell = event.target.closest('button[data-day]');
    if (!cell) return;
    picked = cell.dataset.day;
    render();
  });

  // 아래 책 줄의 버튼들 (열기, 한 번 더, 한 번 줄이기)
  el('panelRows').addEventListener('click', (event) => handleRowClick(event, () => picked, hooks));
  el('panelAdd').addEventListener('click', () => hooks.scan(picked));
  el('panelTime').addEventListener('click', () => hooks.showDay(picked));

  store.subscribe(() => { if (visible) render(); });
}

// 달력 화면이 보이게 됐을 때 부른다
export function showCalendar() {
  visible = true;
  render();
}

export function hideCalendar() {
  visible = false;
}

// 다른 달로 옮긴다. 고른 날이 그 달 밖이면 그 달 안에서 새로 고른다
function goMonth(next) {
  const current = monthStart(today());
  month = next > current ? current : next;
  if (monthStart(picked) !== month) {
    if (month === current) {
      picked = today();
    } else {
      // 그 달에서 기록이 있는 마지막 날, 없으면 1일
      const counts = store.dayCounts();
      picked = month;
      for (let d = monthEnd(month); d >= month; d = shiftDay(d, -1)) {
        if (counts.get(d)) { picked = d; break; }
      }
    }
  }
  render();
}

// 권수가 많을수록 진한 칸 (그 달에서 가장 많이 읽은 날을 기준으로 네 단계)
function tintOf(count, max) {
  if (!count) return 0;
  return Math.max(1, Math.ceil((count / max) * 4));
}

function render() {
  const now = today();
  const counts = store.dayCounts();
  const last = monthEnd(month);
  const days = Number(last.slice(8));

  el('monthName').textContent = formatMonth(month);
  el('nextMonth').disabled = month >= monthStart(now);

  // 이 달에서 가장 많이 읽은 날의 권수
  let max = 0;
  for (let i = 1; i <= days; i++) max = Math.max(max, counts.get(month.slice(0, 8) + String(i).padStart(2, '0')) || 0);

  // 1일의 요일만큼 앞에 빈칸을 둔다
  let grid = '';
  for (let i = 0; i < weekdayOf(month); i++) grid += '<span class="cal-blank"></span>';
  for (let i = 1; i <= days; i++) {
    const day = month.slice(0, 8) + String(i).padStart(2, '0');
    const n = counts.get(day) || 0;
    const future = day > now;
    const classes = ['cal-cell', 't' + tintOf(n, max)];
    if (day === now) classes.push('now');
    if (day === picked) classes.push('picked');
    grid += (
      '<button type="button" class="' + classes.join(' ') + '" data-day="' + day + '"' + (future ? ' disabled' : '') +
        ' aria-label="' + esc(formatDay(day)) + (n ? ', ' + n + '권' : ', 기록 없음') + '"' + (day === picked ? ' aria-pressed="true"' : '') + '>' +
        '<span class="cal-num">' + i + '</span>' +
        '<span class="cal-count">' + (n || '') + '</span>' +
      '</button>'
    );
  }
  if (grid !== shown.grid) el('calGrid').innerHTML = grid;

  // 고른 날의 기록
  const view = store.dayView(picked);
  el('panelDay').textContent = formatDay(picked);
  el('panelTotal').textContent = view.total + '권';
  const times = view.cats.filter((c) => c.minutes > 0).map((c) => c.name + ' ' + formatMinutes(c.minutes));
  el('panelTimes').textContent = times.length ? times.join(', ') : '시간 기록이 없어요';
  el('panelTime').textContent = times.length ? '시간 고치기' : '시간 적기';

  let rows = '';
  for (const c of view.cats) rows += c.books.map((row) => rowHtml(row, c.key, true)).join('');
  if (rows !== shown.rows) el('panelRows').innerHTML = rows;
  el('panelEmpty').hidden = view.total > 0;
  shown = { grid, rows };
}
