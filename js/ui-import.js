// 목록 올리기 창: 엑셀·CSV 파일에서 읽은 책을 올리기 전에 보여 주고 확인받는다.
// 흐름: 설정에서 파일을 고른다 → 여기서 읽은 결과(종류, 단계별 권수, 읽은 칸)를 보여 준다 → "올리기"를 누르면 올린다.
// 칸을 잘못 짚었으면 "칸 바꾸기"에서 어느 칸이 제목·바코드·단계인지 직접 고를 수 있다.

import * as store from './store.js';
import { el, esc, coverHtml, levelHtml } from './dom.js';
import { openSheet, closeSheet, snack } from './sheets.js';
import { readTables } from './excel.js';
import { analyse, buildCatalog, mergeCounts, sortLevels, FIELDS } from './list-import.js';
import { today } from './dates.js';
import { formatLikePrinted } from './isbn.js';

const KIND_NAMES = { ko: '한글책', en: '영어책' };

let hooks = {};            // 바깥(main.js)에서 넘겨준 것들: sync, explain, back(설정 창으로 돌아가기)
let tables = [];           // 파일에서 읽은 표들
let failed = [];           // 못 읽은 파일들: { file, reason }
let result = null;         // 표에서 뽑은 결과 (list-import.js의 analyse가 돌려준 것)
let mapping = null;        // 사람이 직접 고른 칸 짝 (없으면 알아서 찾은 것을 쓴다)
let defaultKind = '';      // 단계 글자로 알 수 없는 책을 넣을 종류 (사람이 골랐을 때만)
let showColumns = false;   // 칸 고르기를 펼쳤는지
let busyText = '';         // 올리는 동안 보여 줄 진행 상황

const count = (n) => n.toLocaleString('ko-KR');

export function initImport(given) {
  hooks = given;

  el('importBody').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-act]');
    if (!button || busyText) return;
    if (button.dataset.act === 'columns') {
      showColumns = !showColumns;
      render();
    } else if (button.dataset.act === 'kind') {
      defaultKind = button.dataset.kind;
      rerun();
    }
  });

  // 칸을 직접 골랐을 때: 고른 대로 다시 읽는다
  el('importBody').addEventListener('change', (event) => {
    const select = event.target.closest('select[data-field]');
    if (!select || !result || !result.reference || busyText) return;
    mapping = { ...(mapping || result.reference.columns), [select.dataset.field]: select.value };
    rerun();
  });

  el('importGo').addEventListener('click', apply);
}

// 파일들을 읽어서 확인 창을 연다. files: 사람이 고른 파일들
export async function startImport(files) {
  // 앞의 목록을 올리는 중이면 끝날 때까지 새로 시작하지 않는다 (두 목록이 엇갈려 올라가지 않게)
  if (busyText) {
    snack('앞의 목록을 올리는 중이에요. 끝난 뒤에 다시 골라 주세요.');
    return;
  }
  tables = [];
  failed = [];
  mapping = null;
  defaultKind = '';
  showColumns = false;
  busyText = '';
  for (const file of files) {
    try {
      const got = await readTables(file.name, await file.arrayBuffer());
      tables.push(...got);
    } catch (err) {
      console.error('목록 파일 읽기 실패', file.name, err);
      failed.push({ file: file.name, reason: String(err && err.message ? err.message : err) });
    }
  }
  result = analyse(tables, {});
  // 책을 못 읽었으면 칸 고르기를 바로 펼쳐 둔다
  showColumns = !result.books.length && !!result.reference;
  render();
  openSheet('importSheet', () => {
    // 창을 닫으면 설정으로 돌아간다. 읽어 둔 표는 버린다 (올리는 중이면 끝날 때까지 둔다)
    if (!busyText) { tables = []; result = null; }
    hooks.back();
  });
}

function rerun() {
  result = analyse(tables, { mapping, defaultKind });
  render();
}

// 올리기: 지금 목록에 더해서 인터넷 저장소에 올린다 (같은 책은 새 내용으로 바꾸고, 다른 책은 그대로 둔다)
async function apply() {
  if (busyText || !result || !result.books.length) return;
  const mine = result;
  try {
    busyText = '지금 목록을 확인하는 중이에요';
    render();
    // 다른 기기에서 올린 목록이 있으면 먼저 받아 와서 그것과 합친다
    await hooks.sync.refreshCatalog();
    const done = [];
    for (const kind of Object.keys(mine.kinds)) {
      const existing = await store.getCatalogData(kind);
      const data = buildCatalog(kind, mine.books.filter((b) => b.kind === kind), existing, today());
      await hooks.sync.uploadCatalogData(data, (sent, total) => {
        busyText = KIND_NAMES[kind] + ' 목록을 올리는 중이에요 (' + sent + '/' + total + ')';
        render();
      });
      done.push(KIND_NAMES[kind] + ' 목록이 ' + count(data.books.length) + '권이 됐어요');
    }
    busyText = '';
    // 올리는 동안 사람이 창을 닫았으면 그대로 두고, 아직 이 창이 떠 있으면 닫아서 설정으로 돌아간다
    if (result === mine && !el('importSheet').hidden) {
      tables = [];
      result = null;
      closeSheet();
    }
    snack(done.join('. '));
  } catch (err) {
    console.error('목록 올리기 실패', err);
    busyText = '';
    render();
    snack('목록을 올리지 못했어요. ' + hooks.explain(err));
  }
}

// 종류 하나(한글책 또는 영어책)의 카드: 단계별 권수와, 올리면 지금 목록이 어떻게 달라지는지
function kindHtml(kind) {
  const group = result.kinds[kind];
  if (!group) return '';
  const levels = sortLevels(group.levels.keys());
  const chips = levels.map((lv) => (
    '<span class="import-level"><b>' + esc(lv || '단계 없음') + '</b>' + count(group.levels.get(lv)) + '권</span>'
  )).join('');

  const current = store.catalog.all.filter((b) => b.category === kind);
  const n = mergeCounts(current, result.books.filter((b) => b.kind === kind));
  let change;
  if (!n.now) {
    change = '지금은 ' + KIND_NAMES[kind] + ' 목록이 없어서 새로 넣어요.';
  } else {
    const parts = [];
    if (n.added) parts.push('지금 목록에 없는 책 ' + count(n.added) + '권을 더해요.');
    if (n.updated) parts.push('이미 있는 책 ' + count(n.updated) + '권은 새 내용으로 바꿔요.');
    parts.push(n.after === n.now
      ? '올린 뒤에도 ' + count(n.after) + '권이에요.'
      : '지금 ' + count(n.now) + '권에서 ' + count(n.after) + '권이 돼요.');
    change = parts.join(' ') + ' 지금 목록의 다른 책은 지우지 않아요.';
  }
  return (
    '<div class="group import-kind">' +
      '<h3><i class="import-dot ' + kind + '"></i>' + KIND_NAMES[kind] + ' ' + count(group.count) + '권</h3>' +
      '<div class="import-levels">' + chips + '</div>' +
      '<p class="import-line">' + change + '</p>' +
    '</div>'
  );
}

// 알아둘 것: 번호 없는 책, 종류를 알 수 없는 책, 못 읽은 파일
function notesHtml() {
  const lines = [];
  for (const item of failed) {
    lines.push('<p class="import-line bad"><b>' + esc(item.file) + '</b>' + esc(item.reason) + '</p>');
  }
  // 책을 하나도 못 읽었을 때는 맨 위 안내가 이미 말해 주므로 파일별 안내는 뺀다
  for (const file of (result.books.length ? result.emptyFiles : [])) {
    lines.push('<p class="import-line bad"><b>' + esc(file) + '</b>책 목록으로 보이는 표를 찾지 못했어요.</p>');
  }
  if (result.unknownKind > 0) {
    lines.push(
      '<div class="import-line">' +
        '<span>단계가 JK나 J로 시작하지 않는 책이 ' + count(result.unknownKind) + '권 있어요. 어느 목록에 넣을지 골라 주세요.</span>' +
        '<div class="picks">' +
          ['ko', 'en'].map((kind) => (
            '<button type="button" class="pick" data-act="kind" data-kind="' + kind + '" aria-pressed="' + (result.defaultKind === kind) + '">' + KIND_NAMES[kind] + '</button>'
          )).join('') +
        '</div>' +
      '</div>'
    );
  }
  if (result.noIsbn > 0) {
    lines.push('<p class="import-line">바코드 번호가 없는 책 ' + count(result.noIsbn) + '권은 찍어서 바로 찾지는 못해요. 찍은 책의 제목이 같으면 그 단계를 알려 줘요.</p>');
  }
  if (!lines.length) return '';
  return '<div class="group"><h3>알아둘 것</h3>' + lines.join('') + '</div>';
}

// 읽은 책 몇 권을 실제 모습으로 보여 준다 (칸을 제대로 짚었는지 눈으로 확인하게)
function sampleHtml() {
  if (!result.books.length) return '';
  // 번호와 표지가 있는 책을 먼저 고른다
  const picked = result.books.filter((b) => b.isbn && b.cover).slice(0, 3);
  for (const book of result.books) {
    if (picked.length >= 3) break;
    if (!picked.includes(book)) picked.push(book);
  }
  const rows = picked.map((book) => (
    '<div class="import-book">' +
      coverHtml(book) +
      '<span class="row-text">' +
        '<span class="row-title">' + esc(book.title) + '</span>' +
        '<span class="row-sub">' + levelHtml(book, '단계 없음') + '<span class="row-author">' + esc([book.author, book.publisher].filter(Boolean).join(' · ')) + '</span></span>' +
        '<span class="import-isbn">' + (book.isbn ? esc(formatLikePrinted(book.isbn)) : '바코드 번호 없음') + '</span>' +
      '</span>' +
    '</div>'
  )).join('');
  return '<div class="group"><h3>이렇게 읽었어요</h3>' + rows + '</div>';
}

// 어느 칸에서 읽었는지. 펼치면 칸을 직접 고를 수 있다
function columnsHtml() {
  const ref = result.reference;
  if (!ref) return '';
  const current = mapping || ref.columns;
  let inner = '';
  if (showColumns) {
    inner = FIELDS.map((field) => {
      const options = ['<option value="">' + (field.need ? '골라 주세요' : '없음') + '</option>'].concat(ref.labels.map((item) => {
        const sample = item.sample ? ' (예: ' + item.sample.slice(0, 18) + ')' : '';
        return '<option value="' + esc(item.label) + '"' + (current[field.key] === item.label ? ' selected' : '') + '>' + esc(item.label + sample) + '</option>';
      }));
      return (
        '<label class="import-field">' +
          '<span>' + field.name + '</span>' +
          '<select class="editor-input" data-field="' + field.key + '"' + (busyText ? ' disabled' : '') + '>' + options.join('') + '</select>' +
        '</label>'
      );
    }).join('') +
    '<p class="import-line">' + esc(ref.file) + (ref.sheet ? '의 ' + esc(ref.sheet) + ' 시트' : '') + '에 있는 칸 이름이에요. 고른 칸 이름이 같은 다른 파일도 같이 읽어요.</p>';
  } else {
    // 어플의 칸 이름과 파일의 칸 이름을 나란히 보여 준다
    const found = FIELDS.filter((field) => current[field.key]);
    inner = found.length
      ? '<dl class="import-pairs">' + found.map((field) => '<dt>' + field.name + '</dt><dd>' + esc(current[field.key]) + '</dd>').join('') + '</dl>'
      : '<p class="import-line">어느 칸이 제목인지 알아보지 못했어요.</p>';
  }
  return (
    '<div class="group">' +
      '<h3>' + (showColumns ? '칸 고르기' : '파일의 어느 칸에서 읽었는지') + '</h3>' + inner +
      '<button type="button" class="text-link" data-act="columns">' + (showColumns ? '칸 고르기 접기' : '칸 바꾸기') + '</button>' +
    '</div>'
  );
}

// 어느 파일의 어느 시트에서 몇 권을 읽었는지
function sourcesHtml() {
  if (!result.sources.length) return '';
  const rows = result.sources.map((s) => (
    '<p class="import-line"><b>' + esc(s.file) + '</b>' + (s.sheet ? esc(s.sheet) + ' 시트, ' : '') + count(s.count) + '권</p>'
  )).join('');
  return '<details class="group import-sources"><summary>읽은 파일과 시트 보기</summary>' + rows + '</details>';
}

function render() {
  if (!result) return;
  const total = result.books.length;
  const fileCount = result.files + failed.length;
  const where = fileCount === 1 ? '파일 하나에서' : '파일 ' + fileCount + '개에서';
  let lead;
  if (total) lead = where + ' 책 ' + count(total) + '권을 읽었어요. 맞게 읽었는지 보고 올려 주세요.';
  else if (result.reference) lead = '책 목록을 알아보지 못했어요. 아래에서 제목이 적힌 칸을 골라 주세요.';
  else lead = '읽을 수 있는 표가 없어요. 엑셀(.xlsx)이나 CSV 파일인지 확인해 주세요.';
  el('importLead').textContent = lead;

  el('importBody').innerHTML = (
    kindHtml('ko') + kindHtml('en') + notesHtml() + sampleHtml() + columnsHtml() + sourcesHtml()
  );

  const go = el('importGo');
  go.disabled = !total || !!busyText;
  go.textContent = busyText || (total ? '책 ' + count(total) + '권 올리기' : '올릴 책이 없어요');
}
