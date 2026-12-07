// 어플의 기억 (책, 읽은 기록, 시간, 설정)
// 모든 값은 여기 한곳에 있고, 화면은 여기서 읽어다 그린다.
// 값을 바꾸면 ① 폰 안 저장소에 바로 저장하고 ② '올릴 것' 표시(dirty)를 달아 두면
// 동기화 부분(sync.js)이 인터넷 저장소로 올린다.

import * as db from './db.js';
import { Catalog } from './catalog.js';
import { CATEGORIES } from './config.js';
import { today, shiftDay } from './dates.js';

// 책 목록 (단계별 추천 목록)
export const catalog = new Catalog();

const state = {
  owner: null,            // 로그인한 계정 { id, email }
  books: new Map(),       // 우리 집 책: 이름표(key) → 책
  reads: new Map(),       // 읽은 기록: 번호(id) → 기록
  times: new Map(),       // 하루 시간: "날짜|분류" → 기록
  settings: { data: {}, dirty: false, updated_at: null },
  cursor: {},             // 표마다 "어디까지 받아 왔는지"
};

// ───────── 바뀌었다고 알리기 ─────────
// kind: local(이 기기에서 바꿈), remote(다른 기기 것을 받아 옴), catalog(책 목록), owner(로그인)
const listeners = new Set();
let pending = null;

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notify(kind) {
  if (!pending) {
    pending = new Set();
    // 한 번에 여러 값이 바뀌어도 화면은 한 번만 다시 그리게 모아서 알린다
    queueMicrotask(() => {
      const kinds = pending;
      pending = null;
      for (const fn of listeners) {
        try { fn(kinds); } catch (err) { console.error(err); }
      }
    });
  }
  pending.add(kind);
}

// 폰 안 저장소에 쓰다가 실패해도 어플이 멈추지 않게 한다
function persist(promise) {
  promise.catch((err) => console.error('폰 안 저장 실패', err));
}

function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  // 아주 오래된 브라우저용 예비
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
}

// ───────── 시작과 끝 ─────────

// 어플을 열 때: 폰 안 저장소에 있던 것을 모두 읽어 온다
export async function loadLocal() {
  const [books, reads, times, owner, settings, cursor, catalogKinds] = await Promise.all([
    db.getAll('books'),
    db.getAll('reads'),
    db.getAll('times'),
    db.kvGet('owner', null),
    db.kvGet('settings', null),
    db.kvGet('cursor', {}),
    db.kvGet('catalog.kinds', []),
  ]);
  state.books = new Map(books.map((b) => [b.key, b]));
  state.reads = new Map(reads.map((r) => [r.id, r]));
  state.times = new Map(times.map((t) => [t.id, t]));
  state.owner = owner;
  state.settings = settings || { data: {}, dirty: false, updated_at: null };
  state.cursor = cursor || {};
  // 저장해 둔 책 목록도 꺼내 놓는다
  for (const kind of catalogKinds) {
    const data = await db.kvGet('catalog.' + kind, null);
    if (data) catalog.load(kind, data);
  }
  return state.owner;
}

export function getOwner() {
  return state.owner;
}

export async function setOwner(owner) {
  state.owner = owner;
  await db.kvSet('owner', owner);
  notify('owner');
}

// 로그아웃하거나 다른 계정으로 바꿀 때: 이 폰에 있던 것을 모두 지운다
export async function wipe() {
  await db.clearAll();
  state.owner = null;
  state.books = new Map();
  state.reads = new Map();
  state.times = new Map();
  state.settings = { data: {}, dirty: false, updated_at: null };
  state.cursor = {};
  for (const kind of Object.keys(catalog.kinds)) catalog.remove(kind);
  notify('owner');
}

// ───────── 책 목록 ─────────

// 받아 온 책 목록을 기억하고 폰 안에도 저장한다. meta는 인터넷 저장소의 고친 시각 등
export async function setCatalog(kind, data, meta) {
  catalog.load(kind, data);
  await db.kvSet('catalog.' + kind, data);
  await db.kvSet('catalog.meta.' + kind, meta || null);
  await db.kvSet('catalog.kinds', Object.keys(catalog.kinds));
  // 목록이 오기 전에 찍어서 '단계 미정'으로 남아 있던 책이 새 목록에 있으면 목록 정보로 채운다
  for (const book of [...state.books.values()]) {
    if (book.deleted || book.level || !book.isbn) continue;
    const entry = catalog.find(book.isbn);
    if (entry) saveBook({ ...book, ...bookFromCatalog(entry, book.key), extra: book.extra, updated_at: book.updated_at });
  }
  notify('catalog');
}

export function getCatalogMeta(kind) {
  return db.kvGet('catalog.meta.' + kind, null);
}

// 폰에 저장해 둔 목록 원본을 꺼낸다 (엑셀을 올릴 때 지금 목록과 합치려고)
export function getCatalogData(kind) {
  return db.kvGet('catalog.' + kind, null);
}

// ───────── 책 ─────────

export function getBook(key) {
  return state.books.get(key) || null;
}

function saveBook(book) {
  const next = { ...book, dirty: true };
  state.books.set(next.key, next);
  persist(db.put('books', next));
  notify('local');
  return next;
}

// 목록에 있던 책을 우리 집 책으로 옮겨 적는다
function bookFromCatalog(entry, key) {
  return {
    key,
    isbn: entry.isbn,
    title: entry.title,
    level: entry.level,
    category: entry.category,
    series: entry.series,
    author: entry.author,
    publisher: entry.publisher,
    cover: entry.cover,
    source: 'list',
    fetched_at: null,
    extra: {},
    deleted: false,
    updated_at: null,
  };
}

// 책 정보를 고친다 (단계, 제목, 분류 등)
export function updateBook(key, patch) {
  const book = state.books.get(key);
  if (!book) return null;
  return saveBook({ ...book, ...patch });
}

// 조회 서비스에서 받은 정보를 책에 채워 넣는다.
// 그 제목이 책 목록에 있으면(판본만 다른 같은 책) 그 단계를 '제안'으로 적어 둔다.
export function applyLookup(key, info) {
  const book = state.books.get(key);
  if (!book) return null;
  const patch = {
    title: book.title || info.title || '',
    author: info.author || book.author,
    publisher: info.publisher || book.publisher,
    cover: info.cover || book.cover,
    source: info.source || book.source,
    fetched_at: new Date().toISOString(),
  };
  const extra = { ...book.extra };
  if (!book.level && patch.title) {
    const same = catalog.findByTitle(patch.title, patch.author);
    if (same.length) {
      extra.suggest = same[0].level;
      // 목록의 책과 같은 책이면 분류도 목록을 따른다
      patch.category = same[0].category;
    }
  }
  return saveBook({ ...book, ...patch, extra });
}

// 조회했지만 못 찾았다고 적어 둔다 (같은 책을 찍을 때마다 다시 찾지 않게)
export function markLookupMissed(key) {
  const book = state.books.get(key);
  if (!book) return null;
  return saveBook({ ...book, fetched_at: new Date().toISOString(), extra: { ...book.extra, missed: true } });
}

// 아직 정보를 못 채운 책들 (제목이 비어 있고, 아직 조회해 보지 않은 것)
export function booksNeedingLookup() {
  const out = [];
  for (const book of state.books.values()) {
    if (!book.deleted && book.isbn && !book.title && !book.fetched_at) out.push(book);
  }
  return out;
}

// ───────── 읽은 기록 ─────────

// 집중듣기로 적은 기록인지
const isListen = (read) => read.category === 'listen';

function saveRead(read) {
  const next = { ...read, dirty: true };
  state.reads.set(next.id, next);
  persist(db.put('reads', next));
  notify('local');
  return next;
}

// 그날 그 책을 몇 번 읽었는지 (집중듣기는 따로 센다)
export function countReads(bookKey, category, day) {
  const listen = category === 'listen';
  let n = 0;
  for (const read of state.reads.values()) {
    if (!read.deleted && read.day === day && read.book_key === bookKey && isListen(read) === listen) n += 1;
  }
  return n;
}

// 한 번 읽었다고 적는다
export function addRead(bookKey, category, day) {
  return saveRead({
    id: uuid(),
    day,
    book_key: bookKey,
    category,
    read_at: new Date().toISOString(),
    extra: {},
    deleted: false,
    updated_at: null,
  });
}

// 한 번 줄인다: 그날 그 책의 가장 나중 기록에 '지움' 표시를 한다
export function removeRead(bookKey, category, day) {
  const listen = category === 'listen';
  let last = null;
  for (const read of state.reads.values()) {
    if (read.deleted || read.day !== day || read.book_key !== bookKey || isListen(read) !== listen) continue;
    if (!last || read.read_at > last.read_at) last = read;
  }
  if (!last) return null;
  return saveRead({ ...last, deleted: true });
}

// 기록 하나를 번호로 지운다 / 되살린다 (방금 찍은 것 되돌리기, 뺀 것 되돌리기)
export function deleteRead(id) {
  const read = state.reads.get(id);
  if (!read || read.deleted) return null;
  return saveRead({ ...read, deleted: true });
}

export function restoreRead(id) {
  const read = state.reads.get(id);
  if (!read || !read.deleted) return null;
  return saveRead({ ...read, deleted: false });
}

// 바코드가 찍혔을 때: 책을 찾아(없으면 새로 만들어) 그날 한 번 읽었다고 적는다.
// segment: 찍기 화면에서 고른 분류, unknownCategory: 목록에 없는 책일 때 쓸 분류
export function recordScan(isbn, { segment, unknownCategory, day }) {
  let book = state.books.get(isbn);
  let fresh = false;                       // 이번에 처음 생긴 책인지
  const entry = catalog.find(isbn);

  if (!book || book.deleted) {
    fresh = true;
    if (entry) {
      book = saveBook(bookFromCatalog(entry, isbn));
    } else {
      // 목록에 없는 책: 일단 번호만으로 등록해 두고, 제목과 표지는 조회해서 채운다
      book = saveBook({
        key: isbn, isbn, title: '', level: '', category: unknownCategory === 'en' ? 'en' : 'ko', series: '',
        author: '', publisher: '', cover: '', source: 'unknown', fetched_at: null,
        extra: {}, deleted: false, updated_at: null,
      });
    }
  } else if (entry && !book.level) {
    // 전에는 목록에 없던 책이 새 목록에는 들어 있으면 목록 정보를 따른다
    book = saveBook({ ...book, ...bookFromCatalog(entry, isbn), extra: book.extra, updated_at: book.updated_at });
  }

  const category = segment === 'listen' ? 'listen' : book.category;
  const read = addRead(book.key, category, day);
  return {
    book,
    read,
    category,
    nth: countReads(book.key, category, day),
    fresh,
    unknown: !book.level && book.source !== 'list',
  };
}

// ───────── 하루 시간 ─────────

export function getMinutes(day, category) {
  const row = state.times.get(day + '|' + category);
  return row ? row.minutes : 0;
}

// 시간을 더하거나 뺀다 (0분 아래로는 내려가지 않는다)
export function addMinutes(day, category, delta) {
  const id = day + '|' + category;
  const before = state.times.get(id);
  const minutes = Math.max(0, (before ? before.minutes : 0) + delta);
  if (before && before.minutes === minutes) return minutes;
  const next = { id, day, category, minutes, updated_at: before ? before.updated_at : null, dirty: true };
  state.times.set(id, next);
  persist(db.put('times', next));
  notify('local');
  return minutes;
}

// ───────── 목표 시간 ─────────
// 설정에서 정하는 목표는 "기본 목표"다. 날마다 따로 정할 수도 있고(그날 목표),
// 따로 정하지 않은 날은 그날 쓰이던 기본 목표를 따른다.
// 기본 목표를 바꾸면 바꾼 날부터 적용되고, 지난 날은 그때의 기본 목표를 그대로 쓴다.
// 설정(settings.data) 안에 이렇게 담는다:
//   goals    { ko: 60, en: 15, listen: 30 }                       지금의 기본 목표
//   goalLog  [ { from: '', goals: {...} }, { from: '2026-12-10', goals: {...} } ]
//            기본 목표가 바뀐 날들. from이 빈 줄은 "처음부터"라는 뜻이다
//   dayGoals { '2026-12-08': { ko: 30 } }                          그날만 따로 정한 목표

// 빠진 분류는 처음 값으로 채운다
function fillGoals(saved) {
  const goals = {};
  for (const c of CATEGORIES) goals[c.key] = saved && Number.isFinite(saved[c.key]) ? saved[c.key] : c.goal;
  return goals;
}

function sameGoals(a, b) {
  return CATEGORIES.every((c) => a[c.key] === b[c.key]);
}

function saveSettings(patch) {
  state.settings = { ...state.settings, data: { ...state.settings.data, ...patch }, dirty: true };
  persist(db.kvSet('settings', state.settings));
  notify('local');
}

// 지금의 기본 목표(분). 정한 적이 없으면 처음 값을 쓴다
export function getGoals() {
  return fillGoals(state.settings.data && state.settings.data.goals);
}

// 그날 쓰이던 기본 목표
function defaultGoalsOn(day) {
  const log = (state.settings.data && state.settings.data.goalLog) || [];
  let found = null;
  for (const entry of log) {
    if (entry && typeof entry.from === 'string' && entry.from <= day && (!found || entry.from >= found.from)) found = entry;
  }
  return found ? fillGoals(found.goals) : getGoals();
}

// 그날의 목표. goals: 분류별 목표(분), base: 그날의 기본 목표, custom: 그날만 따로 정한 분류가 있는지
export function goalsOn(day) {
  const base = defaultGoalsOn(day);
  const own = (state.settings.data && state.settings.data.dayGoals && state.settings.data.dayGoals[day]) || {};
  const goals = { ...base };
  let custom = false;
  for (const c of CATEGORIES) {
    if (Number.isFinite(own[c.key]) && own[c.key] !== base[c.key]) {
      goals[c.key] = own[c.key];
      custom = true;
    }
  }
  return { goals, base, custom };
}

// 기본 목표를 바꾼다. 오늘부터 적용되고 지난 날의 목표는 그대로 남는다
export function setGoal(category, minutes) {
  const before = getGoals();
  const goals = { ...before, [category]: Math.max(0, minutes) };
  if (sameGoals(before, goals)) return;
  const now = today();
  let log = ((state.settings.data && state.settings.data.goalLog) || []).filter((e) => e && typeof e.from === 'string');
  // 처음 바꾸는 것이면 "지금까지는 이 목표였다"는 줄을 먼저 남긴다
  if (!log.length) log = [{ from: '', goals: before }];
  // 오늘 이미 바꾼 적이 있으면 그 줄을 고치고, 아니면 오늘 줄을 새로 넣는다
  log = log.filter((e) => e.from < now);
  log.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
  const last = log[log.length - 1];
  if (!last || !sameGoals(fillGoals(last.goals), goals)) log.push({ from: now, goals });
  saveSettings({ goals, goalLog: log });
}

// 그날만의 목표를 정한다. 기본 목표와 같은 값이면 "따로 정한 것"을 지운다
export function setDayGoal(day, category, minutes) {
  const base = defaultGoalsOn(day);
  const all = { ...((state.settings.data && state.settings.data.dayGoals) || {}) };
  const own = { ...(all[day] || {}) };
  const value = Math.max(0, minutes);
  if (value === base[category]) delete own[category];
  else own[category] = value;
  if (Object.keys(own).length) all[day] = own;
  else delete all[day];
  saveSettings({ dayGoals: all });
}

// 그날의 목표를 기본 목표로 되돌린다
export function clearDayGoals(day) {
  const all = { ...((state.settings.data && state.settings.data.dayGoals) || {}) };
  if (!all[day]) return;
  delete all[day];
  saveSettings({ dayGoals: all });
}

// 그날 분류별로 목표를 채웠는지 (달력의 점과 도장에 쓴다)
// cats: [{ key, goal, minutes, done }], all: 목표가 있는 분류를 모두 채웠는지
export function goalMarks(day) {
  const { goals } = goalsOn(day);
  const cats = CATEGORIES.map((c) => {
    const minutes = getMinutes(day, c.key);
    return { key: c.key, goal: goals[c.key], minutes, done: goals[c.key] > 0 && minutes >= goals[c.key] };
  });
  const aimed = cats.filter((c) => c.goal > 0);
  return { cats, all: aimed.length > 0 && aimed.every((c) => c.done) };
}

// 기간의 목표 시간 합계 (통계에서 "목표의 몇 %"를 낼 때 쓴다). from부터 to까지 날마다의 목표를 더한다
export function goalTotals(from, to) {
  const totals = {};
  for (const c of CATEGORIES) totals[c.key] = 0;
  for (let day = from; day <= to; day = shiftDay(day, 1)) {
    const { goals } = goalsOn(day);
    for (const c of CATEGORIES) totals[c.key] += goals[c.key];
  }
  return totals;
}

// ───────── 화면에 그릴 모양으로 정리하기 ─────────

// 하루치: 분류마다 권수, 시간, 책 줄(책, 횟수)
export function dayView(day) {
  const { goals, base, custom } = goalsOn(day);
  const groups = new Map();   // "분류|책" → 책 줄
  const order = [];           // 그날 읽은 순서 (책탑을 쌓는 순서)

  const todays = [];
  for (const read of state.reads.values()) {
    if (!read.deleted && read.day === day) todays.push(read);
  }
  todays.sort((a, b) => (a.read_at < b.read_at ? -1 : a.read_at > b.read_at ? 1 : 0));

  for (const read of todays) {
    const book = state.books.get(read.book_key) || { key: read.book_key, isbn: '', title: '', level: '', category: read.category, author: '', cover: '', extra: {} };
    // 한글책인지 영어책인지는 책에 적힌 분류를 따른다 (나중에 분류를 고치면 기록도 따라 옮겨진다)
    const category = isListen(read) ? 'listen' : (book.category || read.category);
    const id = category + '|' + read.book_key;
    let row = groups.get(id);
    if (!row) {
      row = { book, category, count: 0 };
      groups.set(id, row);
    }
    row.count += 1;
    order.push(category);
  }

  const cats = CATEGORIES.map((c) => {
    const books = [...groups.values()].filter((row) => row.category === c.key);
    const minutes = getMinutes(day, c.key);
    const goal = goals[c.key];
    return {
      key: c.key,
      name: c.name,
      color: c.color,
      books,
      count: books.reduce((n, row) => n + row.count, 0),
      minutes,
      goal,
      baseGoal: base[c.key],
      done: goal > 0 && minutes >= goal,
    };
  });

  // allDone: 목표가 있는 분류를 모두 채운 날인지, customGoal: 이 날만 목표를 따로 정했는지
  const aimed = cats.filter((c) => c.goal > 0);
  return { day, total: order.length, order, cats, allDone: aimed.length > 0 && aimed.every((c) => c.done), customGoal: custom };
}

// 날짜별 읽은 횟수 (달력의 칸 색, 통계의 기간별 권수에 쓴다). 돌려주는 값: Map(날짜 → 횟수)
export function dayCounts() {
  const counts = new Map();
  for (const read of state.reads.values()) {
    if (read.deleted) continue;
    counts.set(read.day, (counts.get(read.day) || 0) + 1);
  }
  return counts;
}

// 날짜별 분류별 권수: 날짜 → { ko, en, listen, total } (통계 그림에서 분류 색으로 쌓을 때 쓴다)
export function dayMix() {
  const mix = new Map();
  for (const read of state.reads.values()) {
    if (read.deleted) continue;
    let row = mix.get(read.day);
    if (!row) {
      row = { ko: 0, en: 0, listen: 0, total: 0 };
      mix.set(read.day, row);
    }
    const book = state.books.get(read.book_key);
    // 오늘 화면과 같은 기준: 집중듣기가 아니면 책에 적힌 분류를 따른다
    const category = isListen(read) ? 'listen' : ((book && book.category) || (read.category === 'en' ? 'en' : 'ko'));
    row[category] += 1;
    row.total += 1;
  }
  return mix;
}

// 기록이 있는 가장 이른 날 (없으면 빈 글자)
export function firstDay() {
  let first = '';
  for (const read of state.reads.values()) {
    if (!read.deleted && (!first || read.day < first)) first = read.day;
  }
  for (const row of state.times.values()) {
    if (row.minutes > 0 && (!first || row.day < first)) first = row.day;
  }
  return first;
}

// 기간 통계: from부터 to까지(두 날 모두 포함)의 분류별 권수와 시간, 단계별 권수
export function rangeStats(from, to) {
  const cats = {};
  for (const c of CATEGORIES) cats[c.key] = { count: 0, minutes: 0 };
  const levels = { ko: new Map(), en: new Map() };   // 단계 → 권수 (집중듣기는 책의 분류 쪽에 센다)
  let total = 0;

  for (const read of state.reads.values()) {
    if (read.deleted || read.day < from || read.day > to) continue;
    const book = state.books.get(read.book_key);
    const bookCat = (book && book.category) || (read.category === 'en' ? 'en' : 'ko');
    const category = isListen(read) ? 'listen' : bookCat;
    cats[category].count += 1;
    total += 1;
    const level = (book && book.level) || '';
    const map = levels[bookCat] || levels.ko;
    map.set(level, (map.get(level) || 0) + 1);
  }
  for (const row of state.times.values()) {
    if (row.day < from || row.day > to || !cats[row.category]) continue;
    cats[row.category].minutes += row.minutes;
  }
  return { total, cats, levels };
}

// 내보내기용 줄들: 책은 날짜, 분류, 책별로 묶어 횟수를 세고, 시간은 날짜와 분류별로 한 줄씩 만든다
export function exportRows() {
  const names = Object.fromEntries(CATEGORIES.map((c) => [c.key, c.name]));
  const order = Object.fromEntries(CATEGORIES.map((c, i) => [c.name, i]));
  const groups = new Map();
  for (const read of state.reads.values()) {
    if (read.deleted) continue;
    const book = state.books.get(read.book_key) || {};
    const category = isListen(read) ? 'listen' : (book.category || (read.category === 'en' ? 'en' : 'ko'));
    const id = read.day + '|' + category + '|' + read.book_key;
    let row = groups.get(id);
    if (!row) {
      row = {
        day: read.day, kind: '책', category: names[category], title: book.title || '', level: book.level || '',
        author: book.author || '', publisher: book.publisher || '', isbn: book.isbn || '', count: 0, minutes: '',
      };
      groups.set(id, row);
    }
    row.count += 1;
  }
  const rows = [...groups.values()];
  for (const time of state.times.values()) {
    if (!(time.minutes > 0) || !names[time.category]) continue;
    rows.push({ day: time.day, kind: '시간', category: names[time.category], title: '', level: '', author: '', publisher: '', isbn: '', count: '', minutes: time.minutes });
  }
  // 날짜순, 같은 날은 책 다음에 시간, 그 안에서는 분류순
  rows.sort((a, b) => (
    a.day !== b.day ? (a.day < b.day ? -1 : 1)
      : a.kind !== b.kind ? (a.kind === '책' ? -1 : 1)
        : order[a.category] - order[b.category]
  ));
  return rows;
}

// ───────── 동기화가 쓰는 부분 ─────────

const TABLE_MAPS = { books: 'books', reads: 'reads', day_times: 'times' };

// 아직 올리지 않은 줄들
export function dirtyRows(table) {
  if (table === 'settings') return state.settings.dirty ? [state.settings] : [];
  const map = state[TABLE_MAPS[table]];
  const out = [];
  for (const row of map.values()) if (row.dirty) out.push(row);
  return out;
}

export function dirtyCount() {
  return ['books', 'reads', 'day_times', 'settings'].reduce((n, t) => n + dirtyRows(t).length, 0);
}

// 인터넷 저장소에 보낼 모양으로 바꾼다 (기기에서만 쓰는 표시는 뺀다)
export function toRemote(table, row, ownerId) {
  if (table === 'settings') return { owner_id: ownerId, data: row.data };
  const { dirty, updated_at, id, ...rest } = row;
  if (table === 'reads') return { owner_id: ownerId, id, ...rest };
  return { owner_id: ownerId, ...rest };
}

// 올리기에 성공한 줄의 '올릴 것' 표시를 뗀다. 올리는 사이에 또 바뀐 줄은 그대로 둔다.
export async function markPushed(table, rows) {
  if (table === 'settings') {
    if (state.settings === rows[0]) {
      state.settings = { ...state.settings, dirty: false };
      await db.kvSet('settings', state.settings);
    }
    return;
  }
  const store = TABLE_MAPS[table];
  const map = state[store];
  const keyOf = store === 'books' ? (r) => r.key : (r) => r.id;
  const cleaned = [];
  for (const row of rows) {
    if (map.get(keyOf(row)) !== row) continue;
    const next = { ...row, dirty: false };
    map.set(keyOf(row), next);
    cleaned.push(next);
  }
  await db.putMany(store, cleaned);
}

// 다른 기기에서 온 줄들을 받아들인다. 이 기기에서 아직 올리지 않은 줄은 건드리지 않는다.
export async function applyRemote(table, rows) {
  if (!rows.length) return;
  if (table === 'settings') {
    const row = rows[rows.length - 1];
    if (state.settings.dirty || state.settings.updated_at === row.updated_at) return;
    state.settings = { data: row.data || {}, dirty: false, updated_at: row.updated_at };
    await db.kvSet('settings', state.settings);
    notify('remote');
    return;
  }
  const store = TABLE_MAPS[table];
  const map = state[store];
  const taken = [];
  for (const remote of rows) {
    const { owner_id, ...row } = remote;
    if (store === 'times') row.id = row.day + '|' + row.category;
    const key = store === 'books' ? row.key : row.id;
    const local = map.get(key);
    if (local && local.dirty) continue;
    // 이미 받아 둔 것과 같은 줄이면 넘어간다
    if (local && local.updated_at === row.updated_at) continue;
    const next = { ...row, dirty: false };
    map.set(key, next);
    taken.push(next);
  }
  if (!taken.length) return;
  await db.putMany(store, taken);
  notify('remote');
}

export function getCursor(table) {
  return state.cursor[table] || '';
}

export async function setCursor(table, value) {
  state.cursor = { ...state.cursor, [table]: value };
  await db.kvSet('cursor', state.cursor);
}
