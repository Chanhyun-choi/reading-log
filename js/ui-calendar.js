// 달력 화면: 한 달을 한눈에 보고, 날짜를 누르면 그날 읽은 책과 횟수를 고친다
// 날짜 칸 아래의 점 셋은 분류별 목표(한글책, 영어책, 집중듣기)이고, 채운 분류만 색이 켜진다.
// 목표를 모두 채운 날은 날짜에 빨간 도장이 찍힌다.

import * as store from './store.js';
import { el, esc } from './dom.js';
import { rowHtml, handleRowClick } from './rows.js';
import { today, shiftDay, formatDay, monthStart, monthEnd, shiftMonth, formatMonth, weekdayOf } from './dates.js';
import { CATEGORIES } from './config.js';
import { goalText } from './ui-goal.js';

let month = monthStart(today());   // 보고 있는 달의 첫날
let picked = today();              // 눌러서 고른 날
let hooks = {};                    // 바깥(main.js)에서 넘겨준 동작들: openBook, snack, scan, showDay, openGoal
let visible = false;
let shown = { grid: '', rows: '', goals: '' };   // 지금 화면에 그려져 있는 내용 (달라졌을 때만 새로 그린다)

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
  el('panelGoal').addEventListener('click', () => hooks.openGoal(picked));

  // 점이 어느 분류인지 알려 주는 설명 (칸 안의 점과 같은 순서)
  el('calDotLegend').innerHTML = '<span>목표 달성</span>' + CATEGORIES.map((c) => '<span><i style="background:' + c.color + '"></i>' + esc(c.name) + '</span>').join('');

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

// 날짜 칸 아래의 점 셋. 목표가 있는 분류마다 자리가 하나씩 있고, 채운 분류만 색이 켜진다
function dotsHtml(marks) {
  return (
    '<span class="cal-dots">' +
      marks.cats.map((c, i) => (
        c.goal > 0
          ? '<i' + (c.done ? ' class="on" style="background:' + CATEGORIES[i].color + '"' : '') + '></i>'
          : '<i class="none"></i>'
      )).join('') +
    '</span>'
  );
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

    // 목표 표시: 책을 찍었거나 시간을 적은 날에만 점을 보여 준다 (아무 기록도 없는 날은 비워 둔다)
    const marks = future ? null : store.goalMarks(day);
    const tracked = marks && (n > 0 || marks.cats.some((c) => c.minutes > 0));
    let goalLabel = '';
    if (tracked) {
      const met = marks.cats.filter((c) => c.done).map((c) => CATEGORIES.find((x) => x.key === c.key).name);
      if (marks.all) {
        classes.push('all');
        goalLabel = ', 목표를 모두 채움';
      } else if (met.length) {
        goalLabel = ', 목표를 채운 분류 ' + met.join(', ');
      }
    }

    grid += (
      '<button type="button" class="' + classes.join(' ') + '" data-day="' + day + '"' + (future ? ' disabled' : '') +
        ' aria-label="' + esc(formatDay(day)) + (n ? ', ' + n + '권' : (tracked ? ', 0권' : ', 기록 없음')) + esc(goalLabel) + '"' + (day === picked ? ' aria-pressed="true"' : '') + '>' +
        '<span class="cal-num">' + i + '</span>' +
        '<span class="cal-count">' + (n || '') + '</span>' +
        (tracked ? dotsHtml(marks) : '<span class="cal-dots"></span>') +
      '</button>'
    );
  }
  if (grid !== shown.grid) el('calGrid').innerHTML = grid;

  // 고른 날의 기록
  const view = store.dayView(picked);
  el('panelDay').textContent = formatDay(picked);
  el('panelTotal').textContent = view.total + '권';

  // 분류별 시간과 목표: "한글책 45/60분". 목표를 채운 분류는 진하게, 모두 채운 날은 도장을 붙인다
  const tick = '<svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  const goals = view.cats.map((c) => {
    const text = c.goal > 0 ? '<b>' + c.minutes + '</b>/' + c.goal + '분' : '<b>' + c.minutes + '</b>분';
    const label = c.name + ' ' + c.minutes + '분, ' + (c.goal > 0 ? '목표 ' + goalText(c.goal) + (c.done ? ', 채웠어요' : '') : '목표 없음');
    return (
      '<span class="panel-goal' + (c.done ? ' done' : '') + '" role="listitem" aria-label="' + esc(label) + '">' +
        '<i style="background:' + c.color + '"></i><span>' + esc(c.name) + ' ' + text + '</span>' + (c.done ? tick : '') +
      '</span>'
    );
  }).join('');
  if (goals !== shown.goals) el('panelGoals').innerHTML = goals;
  el('panelStamp').hidden = !view.allDone;
  const anyTime = view.cats.some((c) => c.minutes > 0);
  el('panelTime').textContent = anyTime ? '시간 고치기' : '시간 적기';

  let rows = '';
  for (const c of view.cats) rows += c.books.map((row) => rowHtml(row, c.key, true)).join('');
  if (rows !== shown.rows) el('panelRows').innerHTML = rows;
  el('panelEmpty').hidden = view.total > 0;
  shown = { grid, rows, goals };
}
