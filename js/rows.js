// 책 한 줄 (표지, 제목, 단계, 지은이, 횟수 올리고 내리기)
// 오늘 화면과 달력 화면이 같이 쓴다.

import * as store from './store.js';
import { esc, coverHtml, levelHtml, bookTitle } from './dom.js';
import { CATEGORIES } from './config.js';

const COLORS = Object.fromEntries(CATEGORIES.map((c) => [c.key, c.color]));

// row: { book, count }, cat: 분류(ko, en, listen), dot: 분류 색 점을 붙일지 (여러 분류를 한 목록에 섞어 보여 줄 때)
export function rowHtml(row, cat, dot = false) {
  const book = row.book;
  const key = esc(book.key);
  const waiting = !book.title;
  return (
    '<div class="row">' +
      '<button type="button" class="row-open" data-act="open" data-key="' + key + '" aria-label="' + esc(bookTitle(book)) + ' 정보 열기">' +
        coverHtml(book) +
        '<span class="row-text">' +
          '<span class="row-title' + (waiting ? ' waiting' : '') + '">' + esc(bookTitle(book)) + '</span>' +
          '<span class="row-sub">' +
            (dot ? '<i class="row-dot" style="background:' + COLORS[cat] + '"></i>' : '') +
            levelHtml(book) + '<span class="row-author">' + esc(book.author || '') + '</span>' +
          '</span>' +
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

// 줄 안의 버튼(열기, 한 번 더, 한 번 줄이기)을 눌렀을 때의 동작.
// 돌려주는 값: 처리했으면 true. getDay: 어느 날의 기록인지 알려 주는 함수, hooks: { openBook, snack }
export function handleRowClick(event, getDay, hooks) {
  const button = event.target.closest('button[data-act]');
  if (!button) return false;
  const { act, cat, key } = button.dataset;
  const day = getDay();
  if (act === 'inc') {
    const book = store.getBook(key);
    store.addRead(key, cat === 'listen' ? 'listen' : (book && book.category) || cat, day);
    return true;
  }
  if (act === 'dec') {
    const removed = store.removeRead(key, cat, day);
    // 마지막 한 번을 줄여서 줄이 사라지면 되돌릴 기회를 준다
    if (removed && store.countReads(key, cat, day) === 0) {
      const book = store.getBook(key);
      const name = book && book.title ? '"' + book.title + '"' : '책';
      hooks.snack(name + ' 기록을 뺐어요', '되돌리기', () => store.restoreRead(removed.id));
    }
    return true;
  }
  if (act === 'open') {
    hooks.openBook(key);
    return true;
  }
  return false;
}
