// 통계 화면: 오늘, 이번 주, 이번 달, 올해, 전체의 권수와 시간

import * as store from './store.js';
import { el, esc } from './dom.js';
import { today, shiftDay, daysBetween, monthStart, monthEnd, weekStart, yearStart, formatMinutes } from './dates.js';
import { CATEGORIES, LEVELS } from './config.js';

const PERIODS = [
  { key: 'day', name: '오늘' },
  { key: 'week', name: '이번 주' },
  { key: 'month', name: '이번 달' },
  { key: 'year', name: '올해' },
  { key: 'all', name: '전체' },
];
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const KEYS = CATEGORIES.map((c) => c.key);   // 아래부터 쌓는 순서: 한글책, 영어책, 집중듣기
const CHART_HEIGHT = 84;      // 막대가 쓸 수 있는 높이(픽셀). 그 위는 숫자 자리

// 단계 색: 한 가지 색의 옅고 진함으로만 구분한다 (낮은 단계가 옅고 높은 단계가 진하다).
// 이웃한 단계끼리 밝기가 고르게(한 단계에 8쯤) 벌어지도록 계산해서 정한 값이다.
const RAMPS = {
  ko: ['#D9EAFF', '#B4D5FF', '#91BFF9', '#70A9F1', '#4E93E9', '#257DE0', '#1567BE', '#04519D', '#053D78', '#022A56'],
  en: ['#FEE6DC', '#FECBB4', '#FFAD8A', '#FC905F', '#F47230', '#D55F21', '#B74D10', '#973D09', '#782E02', '#5A2101'],
};
const NO_LEVEL_COLOR = '#C5CAD6';

let period = 'month';
let tapped = '';              // 그림에서 손가락으로 짚은 칸 (그 칸의 숫자를 보여 준다)
let hooks = {};               // 바깥(main.js)에서 넘겨준 동작: openSettings
let visible = false;
let drawn = null;             // 지금 그려져 있는 그림의 정보 { cols, title, note }

export function initStats(given) {
  hooks = given;
  el('openSettings').addEventListener('click', () => hooks.openSettings());

  el('periods').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-period]');
    if (!button) return;
    period = button.dataset.period;
    tapped = '';
    render();
  });

  // 그림을 손가락으로 짚거나 좌우로 문지르면 그 칸의 날짜와 권수를 보여 준다
  const chart = el('chart');
  let pressing = false;
  const pick = (event, toggle) => {
    if (!drawn || !drawn.cols.length) return;
    const box = chart.getBoundingClientRect();
    const ratio = (event.clientX - box.left) / box.width;
    const index = Math.max(0, Math.min(drawn.cols.length - 1, Math.floor(ratio * drawn.cols.length)));
    const id = drawn.cols[index].id;
    // 같은 칸을 다시 짚으면 표시를 끈다
    tapped = toggle && tapped === id ? '' : id;
    drawChart();
  };
  chart.addEventListener('pointerdown', (event) => { pressing = true; pick(event, true); });
  chart.addEventListener('pointermove', (event) => { if (pressing) pick(event, false); });
  for (const name of ['pointerup', 'pointercancel', 'pointerleave']) {
    chart.addEventListener(name, () => { pressing = false; });
  }

  store.subscribe(() => { if (visible) render(); });
}

export function showStats() {
  visible = true;
  tapped = '';
  render();
}

export function hideStats() {
  visible = false;
}

// 기간의 시작일과 끝일 (끝은 오늘)
function rangeOf(key, now, first) {
  if (key === 'day') return [now, now];
  if (key === 'week') return [weekStart(now), now];
  if (key === 'month') return [monthStart(now), now];
  if (key === 'year') return [yearStart(now), now];
  return [first || now, now];
}

const emptyMix = () => ({ ko: 0, en: 0, listen: 0, total: 0 });
function addMix(into, row) {
  for (const key of KEYS) into[key] += row[key];
  into.total += row.total;
}

// 그림에 그릴 칸들: { id, label(아래 글), tip(읽어 줄 말), mix(분류별 권수), current(오늘이나 이번 달인지) }
function columnsOf(key, now, first, mix) {
  const cols = [];
  const get = (day) => mix.get(day) || emptyMix();

  if (key === 'day' || key === 'week') {
    const start = weekStart(now);
    for (let i = 0; i < 7; i++) {
      const day = shiftDay(start, i);
      cols.push({ id: day, label: WEEKDAYS[i], tip: Number(day.slice(5, 7)) + '월 ' + Number(day.slice(8)) + '일 ' + WEEKDAYS[i] + '요일', mix: get(day), current: day === now });
    }
    return { cols, title: '이번 주에 쌓은 책' };
  }

  if (key === 'month') {
    const last = Number(monthEnd(now).slice(8));
    for (let i = 1; i <= last; i++) {
      const day = now.slice(0, 8) + String(i).padStart(2, '0');
      const marked = i === 1 || i === 15 || i === last;
      cols.push({ id: day, label: day === now ? '오늘' : (marked ? i + '일' : ''), tip: Number(day.slice(5, 7)) + '월 ' + i + '일', mix: get(day), current: day === now });
    }
    return { cols, title: Number(now.slice(5, 7)) + '월에 쌓은 책' };
  }

  // 올해와 전체는 달마다 모아서 그린다
  const byMonth = new Map();
  for (const [day, row] of mix) {
    const id = day.slice(0, 7);
    if (!byMonth.has(id)) byMonth.set(id, emptyMix());
    addMix(byMonth.get(id), row);
  }
  const thisMonth = now.slice(0, 7);

  if (key === 'year') {
    for (let m = 1; m <= 12; m++) {
      const id = now.slice(0, 5) + String(m).padStart(2, '0');
      // 아래 글은 자리가 좁아서 첫 칸에만 '월'을 붙인다 (1월, 2, 3, …, 12)
      cols.push({ id, label: m === 1 ? '1월' : String(m), tip: m + '월', mix: byMonth.get(id) || emptyMix(), current: id === thisMonth });
    }
    return { cols, title: Number(now.slice(0, 4)) + '년에 쌓은 책' };
  }

  // 전체: 첫 기록이 있는 달부터 이번 달까지. 두 해가 넘으면 해마다 모은다
  const start = (first || now).slice(0, 7);
  const months = (Number(now.slice(0, 4)) - Number(start.slice(0, 4))) * 12 + Number(now.slice(5, 7)) - Number(start.slice(5, 7)) + 1;
  if (months > 24) {
    const byYear = new Map();
    for (const [id, row] of byMonth) {
      const y = id.slice(0, 4);
      if (!byYear.has(y)) byYear.set(y, emptyMix());
      addMix(byYear.get(y), row);
    }
    for (let y = Number(start.slice(0, 4)); y <= Number(now.slice(0, 4)); y++) {
      cols.push({ id: String(y), label: y + '년', tip: y + '년', mix: byYear.get(String(y)) || emptyMix(), current: String(y) === now.slice(0, 4) });
    }
    return { cols, title: '지금까지 쌓은 책' };
  }
  let y = Number(start.slice(0, 4));
  let m = Number(start.slice(5, 7));
  for (let i = 0; i < months; i++) {
    const id = y + '-' + String(m).padStart(2, '0');
    // 첫 칸과 1월에는 해를 붙여서 어느 해인지 알 수 있게 한다
    const label = i === 0 || m === 1 ? String(y).slice(2) + '년 ' + m + '월' : String(m);
    cols.push({ id, label, tip: y + '년 ' + m + '월', mix: byMonth.get(id) || emptyMix(), current: id === thisMonth });
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return { cols, title: '지금까지 쌓은 책' };
}

// 글자들이 서로 겹치지 않게 솎아 낸다.
// items: [{ index(몇 번째 칸), text, rank(작을수록 먼저 남긴다) }], pitch: 칸 하나의 폭(픽셀)
// 돌려주는 값: 남길 칸 번호들
function thin(items, pitch) {
  const kept = [];
  // 글자 폭 어림값: 숫자와 영문은 좁고 한글은 넓다
  const width = (text) => [...String(text)].reduce((sum, ch) => sum + (ch.charCodeAt(0) < 128 ? 6.5 : 11), 4);
  for (const item of [...items].sort((a, b) => a.rank - b.rank)) {
    const clash = kept.some((k) => Math.abs(k.index - item.index) * pitch < (width(k.text) + width(item.text)) / 2);
    if (!clash) kept.push(item);
  }
  return new Set(kept.map((k) => k.index));
}

// 권수 그림만 다시 그린다 (손가락으로 짚을 때마다 부른다).
// 한 칸은 책탑처럼 읽은 권수만큼 작은 책등을 분류 색으로 쌓고, 권수가 많아지면 통짜 막대로 바꾼다.
function drawChart() {
  if (!drawn) return;
  const cols = drawn.cols;
  const box = el('chart');
  const pitch = (box.clientWidth || 300) / cols.length;
  const max = Math.max(1, ...cols.map((c) => c.mix.total));
  const step = Math.min(7, CHART_HEIGHT / max);       // 한 권이 차지하는 높이
  const blocks = step >= 4;                           // 한 권씩 따로 그릴 수 있는지

  // 칸 위의 숫자: 짚은 칸이 있으면 그 칸만, 없으면 오늘(이번 달)과 가장 많은 칸
  let numbers;
  const tappedIndex = cols.findIndex((c) => c.id === tapped);
  if (tappedIndex >= 0) {
    numbers = new Set([tappedIndex]);
  } else {
    let top = -1;
    cols.forEach((c, i) => { if (c.mix.total > 0 && (top < 0 || c.mix.total > cols[top].mix.total)) top = i; });
    const wanted = [];
    cols.forEach((c, i) => {
      if (!c.mix.total) return;
      if (c.current) wanted.push({ index: i, text: c.mix.total, rank: 0 });
      else if (i === top) wanted.push({ index: i, text: c.mix.total, rank: 1 });
    });
    numbers = thin(wanted, pitch);
  }

  box.classList.toggle('has-tap', tappedIndex >= 0);
  box.innerHTML = cols.map((c, i) => {
    let body = '';
    if (blocks) {
      for (const key of KEYS) {
        for (let n = 0; n < c.mix[key]; n++) body += '<i class="' + key + '" style="height:' + (step - 2) + 'px"></i>';
      }
    } else if (c.mix.total) {
      // 통짜 막대: 칸의 전체 높이를 먼저 정하고, 그 안을 분류별 권수대로 나눈다 (사이 틈 2픽셀 포함)
      const parts = KEYS.filter((key) => c.mix[key] > 0);
      const full = Math.max(3, Math.round((c.mix.total / max) * CHART_HEIGHT));
      const room = Math.max(parts.length * 2, full - 2 * (parts.length - 1));
      let used = 0;
      parts.forEach((key, index) => {
        const last = index === parts.length - 1;
        const height = last ? Math.max(2, room - used) : Math.max(2, Math.round((c.mix[key] / c.mix.total) * room));
        used += height;
        body += '<i class="' + key + '" style="height:' + height + 'px"></i>';
      });
    }
    return (
      '<div class="col' + (c.current ? ' current' : '') + (i === tappedIndex ? ' tapped' : '') + '">' +
        (numbers.has(i) ? '<b>' + c.mix.total.toLocaleString('ko-KR') + '</b>' : '') +
        '<span class="stack' + (blocks ? '' : ' solid') + '">' + body + '</span>' +
      '</div>'
    );
  }).join('');

  // 아래 글: 겹치는 것은 솎아 낸다 (지금 칸, 첫 칸, 나머지 순서로 남긴다)
  // (해가 적힌 글은 달 숫자보다 먼저 남긴다)
  const rankOf = (c, i) => (c.current ? 0 : i === 0 ? 1 : c.label.includes('년') ? 1.5 : 2 + i / 1000);
  const labels = thin(cols.map((c, i) => ({ index: i, text: c.label, rank: rankOf(c, i) })).filter((item) => item.text), pitch);
  el('chartAxis').innerHTML = cols.map((c, i) => (
    '<span class="' + (c.current ? 'current' : '') + '"><em>' + (labels.has(i) ? esc(c.label) : '') + '</em></span>'
  )).join('');

  // 오른쪽 위 글: 짚은 칸이 있으면 그 칸의 날짜와 권수, 없으면 하루 평균
  const hit = tappedIndex >= 0 ? cols[tappedIndex] : null;
  el('chartNote').textContent = hit ? hit.tip + ' ' + hit.mix.total.toLocaleString('ko-KR') + '권' : drawn.note;
}

// 단계별 권수 띠 하나 (한글책 또는 영어책)
function levelCardHtml(kind, name, map) {
  const total = [...map.values()].reduce((a, b) => a + b, 0);
  if (!total) return '';
  // 단계 순서대로, 단계를 아직 안 고른 책은 맨 뒤에 둔다
  const order = LEVELS[kind];
  const rank = (level) => (level && order.indexOf(level) >= 0 ? order.indexOf(level) : 99);
  const entries = [...map.entries()].sort((a, b) => rank(a[0]) - rank(b[0]));
  const colorOf = (level) => (rank(level) < 99 ? RAMPS[kind][rank(level)] : NO_LEVEL_COLOR);
  const label = (level) => level || '단계 미정';
  const summary = entries.map(([level, n]) => label(level) + ' ' + n + '권').join(', ');
  return (
    '<section class="card">' +
      '<div class="card-head"><h2>' + esc(name) + ' 단계</h2><span>' + total.toLocaleString('ko-KR') + '권</span></div>' +
      '<div class="level-bar" role="img" aria-label="' + esc(name + ' ' + total + '권의 단계. ' + summary) + '">' +
        entries.map(([level, n]) => '<i style="flex:' + n + ';background:' + colorOf(level) + '"></i>').join('') +
      '</div>' +
      '<div class="level-legend">' +
        entries.map(([level, n]) => '<span><i style="background:' + colorOf(level) + '"></i><b>' + esc(label(level)) + '</b>' + n.toLocaleString('ko-KR') + '권</span>').join('') +
      '</div>' +
    '</section>'
  );
}

function render() {
  const now = today();
  const first = store.firstDay();
  const mix = store.dayMix();

  // 기간 버튼: 기간마다 권수를 같이 보여 준다
  const sumRange = ([from, to]) => {
    let n = 0;
    for (const [day, row] of mix) if (day >= from && day <= to) n += row.total;
    return n;
  };
  el('periods').innerHTML = PERIODS.map((p) => (
    '<button type="button" data-period="' + p.key + '" aria-pressed="' + (p.key === period) + '">' +
      '<span>' + p.name + '</span><b>' + sumRange(rangeOf(p.key, now, first)).toLocaleString('ko-KR') + '</b>' +
    '</button>'
  )).join('');

  const [from, to] = rangeOf(period, now, first);
  const stats = store.rangeStats(from, to);
  // 평균과 목표는 기록을 시작한 날부터 센다 (어플을 12월에 쓰기 시작했는데 1월부터 나누면 안 맞으므로)
  const startDay = first && first > from ? first : from;
  const days = Math.max(1, daysBetween(startDay, to) + 1);

  // 권수 그림
  const chart = columnsOf(period, now, first, mix);
  const average = Math.round((stats.total / days) * 10) / 10;
  drawn = {
    cols: chart.cols,
    note: period === 'day' ? '오늘 ' + stats.total + '권' : '하루 평균 ' + average + '권',
  };
  if (tapped && !chart.cols.some((c) => c.id === tapped)) tapped = '';
  el('chartTitle').textContent = chart.title;
  el('chart').setAttribute('aria-label', chart.title + '. ' + (chart.cols.filter((c) => c.mix.total).map((c) => c.tip + ' ' + c.mix.total + '권').join(', ') || '아직 기록이 없어요'));
  drawChart();

  // 분류별 권수와 시간 (목표는 그 기간 날마다의 목표를 더한 것. 날마다 목표가 다를 수 있다)
  const goals = store.goalTotals(startDay, to);
  el('catStats').innerHTML = CATEGORIES.map((c) => {
    const s = stats.cats[c.key];
    const goal = goals[c.key];
    const pct = goal > 0 ? Math.round((s.minutes / goal) * 100) : 0;
    const timeText = formatMinutes(s.minutes) + (goal > 0 ? ', 목표의 ' + pct + '%' : '');
    return (
      '<div class="cat-stat">' +
        '<div class="cat-stat-head"><i style="background:' + c.color + '"></i><b>' + esc(c.name) + '</b><span>' + esc(timeText) + '</span><strong>' + s.count.toLocaleString('ko-KR') + '권</strong></div>' +
        '<div class="meter" role="img" aria-label="' + esc(c.name) + ' 목표 시간의 ' + pct + '%"><i style="width:' + Math.min(100, pct) + '%;background:' + c.color + '"></i></div>' +
      '</div>'
    );
  }).join('');

  // 단계별 권수
  const levels = levelCardHtml('ko', '한글책', stats.levels.ko) + levelCardHtml('en', '영어책', stats.levels.en);
  el('levelStats').innerHTML = levels || '<section class="card"><p class="card-empty">이 기간에는 읽은 책이 아직 없어요. 책을 찍으면 단계별 권수가 여기에 보여요.</p></section>';
}
