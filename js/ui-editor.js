// 책 정보 고치기: 제목, 분류(한글책/영어책), 단계
// 두 곳에서 쓴다. ① 다 찍은 뒤 새로 만난 책들의 단계를 고를 때 ② 오늘 화면에서 책을 눌렀을 때

import * as store from './store.js';
import { el, esc, coverHtml, bookTitle } from './dom.js';
import { openSheet } from './sheets.js';
import { LEVELS } from './config.js';

// 책의 지금 내용을 한 줄로 요약한 표시 (내용이 바뀌었는지 견주어 보려고 쓴다)
function signature(book) {
  return [book.title, book.cover, book.level, book.category, book.author, book.publisher, (book.extra && book.extra.suggest) || ''].join('|');
}

// 책 한 권을 고치는 칸
function editorHtml(book) {
  const key = esc(book.key);
  // 목록에서 온 책은 제목이 정해져 있다. 그 밖의 책은 제목을 적거나 고칠 수 있다
  const canRename = book.source !== 'list';
  const suggest = !book.level && book.extra && book.extra.suggest ? book.extra.suggest : '';
  const levels = LEVELS[book.category] || LEVELS.ko;

  const sub = [book.author, book.publisher].filter(Boolean).join(', ');
  const isbnLine = book.isbn ? '바코드 ' + book.isbn : '';

  const pick = (attr, value, label, on, extra = '') => (
    '<button type="button" class="pick' + extra + '" ' + attr + '="' + esc(value) + '" aria-pressed="' + on + '">' + esc(label) + '</button>'
  );

  return (
    '<div class="editor" data-key="' + key + '" data-sig="' + esc(signature(book)) + '">' +
      '<div class="editor-top">' +
        coverHtml(book) +
        '<div class="editor-text">' +
          (canRename ? '' : '<span class="editor-title">' + esc(bookTitle(book)) + '</span>') +
          (sub ? '<span class="editor-sub">' + esc(sub) + '</span>' : '') +
          (isbnLine ? '<span class="editor-sub">' + esc(isbnLine) + '</span>' : '') +
        '</div>' +
      '</div>' +
      (canRename
        ? '<label class="editor-group"><span class="editor-label">제목</span>' +
          '<input class="editor-input" type="text" data-title value="' + esc(book.title) + '" placeholder="책 제목을 적어 주세요" autocomplete="off" enterkeyhint="done"></label>'
        : '') +
      '<div class="editor-group">' +
        '<span class="editor-label">분류</span>' +
        '<div class="picks" role="group" aria-label="분류">' +
          pick('data-category', 'ko', '한글책', book.category === 'ko') +
          pick('data-category', 'en', '영어책', book.category === 'en') +
        '</div>' +
      '</div>' +
      '<div class="editor-group">' +
        '<span class="editor-label">단계</span>' +
        (suggest ? '<span class="editor-note">목록에 제목이 같은 책이 있어요. 그 책은 ' + esc(suggest) + '이에요.</span>' : '') +
        '<div class="picks" role="group" aria-label="단계">' +
          levels.map((lv) => pick('data-level', lv, lv, book.level === lv, lv === suggest ? ' suggest' : '')).join('') +
          pick('data-level', '', '모름', !book.level) +
        '</div>' +
      '</div>' +
    '</div>'
  );
}

// 칸 하나를 지금 저장된 내용으로 다시 그린다
function redraw(node) {
  const book = store.getBook(node.dataset.key);
  if (!book) return;
  const box = document.createElement('div');
  box.innerHTML = editorHtml(book);
  node.replaceWith(box.firstElementChild);
}

// 칸 안에서 누르고 적는 것을 받아서 저장한다
function bind(container) {
  container.addEventListener('click', (event) => {
    const button = event.target.closest('button.pick');
    if (!button) return;
    const node = button.closest('.editor');
    const key = node.dataset.key;
    const book = store.getBook(key);
    if (!book) return;

    if (button.dataset.category !== undefined) {
      const category = button.dataset.category;
      if (category === book.category) return;
      // 분류를 바꾸면 앞 분류의 단계(JK3 같은)는 맞지 않으므로 비운다
      store.updateBook(key, { category, level: '' });
    } else if (button.dataset.level !== undefined) {
      store.updateBook(key, { level: button.dataset.level });
    }
    redraw(node);
  });

  // 제목은 다 적고 칸을 벗어날 때 저장한다
  container.addEventListener('change', (event) => {
    const input = event.target.closest('input[data-title]');
    if (!input) return;
    const key = input.closest('.editor').dataset.key;
    const book = store.getBook(key);
    if (!book) return;
    const title = input.value.trim();
    if (title === book.title) return;
    // 조회로 못 찾아 직접 적은 책은 '직접 입력'으로 적어 둔다
    const saved = store.updateBook(key, { title, source: book.source === 'unknown' ? 'manual' : book.source });
    // 제목만 바뀐 것이므로 칸을 다시 그리지 않는다.
    // (제목을 적다가 바로 단계 버튼을 누르면, 그 사이에 칸이 새로 그려져서 누른 것이 무시될 수 있다)
    input.closest('.editor').dataset.sig = signature(saved);
  });

  // 자판의 완료를 누르면 자판을 내린다
  container.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target.matches('input[data-title]')) event.target.blur();
  });
}

export function initEditors() {
  bind(el('reviewList'));
  bind(el('bookEditor'));

  // 창이 열려 있는 동안 책 정보가 바뀌면(조회가 끝나 제목과 표지가 채워지면) 그 칸을 다시 그린다.
  // 글을 적고 있는 칸은 건드리지 않는다.
  store.subscribe(() => {
    for (const node of document.querySelectorAll('.sheet:not([hidden]) .editor')) {
      if (node.contains(document.activeElement)) continue;
      const book = store.getBook(node.dataset.key);
      if (book && signature(book) !== node.dataset.sig) redraw(node);
    }
  });
}

// 새로 만난 책들의 단계를 고르는 창을 연다. keys: 책 이름표들
export function openReview(keys, whenClosed) {
  const books = keys.map((key) => store.getBook(key)).filter(Boolean);
  if (!books.length) {
    if (whenClosed) whenClosed();
    return;
  }
  el('reviewTitle').textContent = '새로 만난 책 ' + books.length + '권';
  el('reviewList').innerHTML = books.map(editorHtml).join('');
  openSheet('reviewSheet', whenClosed);
}

// 책 한 권의 정보를 고치는 창을 연다
export function openBook(key) {
  const book = store.getBook(key);
  if (!book) return;
  el('bookEditor').innerHTML = editorHtml(book);
  openSheet('bookSheet');
}
