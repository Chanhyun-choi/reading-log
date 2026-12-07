// 화면을 그릴 때 여러 곳에서 같이 쓰는 작은 도구들

export const el = (id) => document.getElementById(id);

// 글자를 화면에 넣기 전에 특수 문자를 안전하게 바꾼다 (책 제목에 < 나 & 가 있어도 깨지지 않게)
export function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// 움직임(애니메이션)을 처음부터 다시 돌린다
export function replay(node, name) {
  node.classList.remove(name);
  void node.offsetWidth;   // 화면이 한 번 다시 계산하게 해서 움직임을 초기화한다
  node.classList.add(name);
}

// 표지가 없는 책에 쓰는 바탕색들 (제목에 따라 늘 같은 색이 나온다)
const COVER_COLORS = ['#E4572E', '#1D5C8F', '#5B7A4B', '#C7902B', '#7A4E8A', '#2E7D7A', '#B4485F', '#4A5C8C'];

function pickColor(text) {
  let sum = 0;
  for (let i = 0; i < text.length; i++) sum = (sum * 31 + text.charCodeAt(i)) % 9973;
  return COVER_COLORS[sum % COVER_COLORS.length];
}

// 책의 이름: 제목이 아직 없으면 바코드 번호를 대신 보여 준다
export function bookTitle(book) {
  if (book.title) return book.title;
  if (book.isbn) return '바코드 ' + book.isbn;
  return '제목 없는 책';
}

// 표지 그림. 표지 주소가 없거나 그림을 못 불러오면 색 바탕에 제목 첫 글자를 보여 준다.
export function coverHtml(book) {
  const title = book.title || '';
  const letter = title ? esc([...title.trim()][0] || '') : '';
  const color = pickColor(title || book.isbn || book.key || '');
  const img = book.cover
    ? '<img src="' + esc(book.cover) + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">'
    : '';
  return '<span class="cover" aria-hidden="true" style="background:' + color + '"><span class="cover-letter">' + letter + '</span>' + img + '</span>';
}

// 표지 그림을 못 불러왔을 때 그림만 치워서 아래의 색 바탕이 보이게 한다.
// (그림 오류는 위로 전달되지 않아서, 화면 전체에서 한 번에 잡아낸다)
export function watchBrokenCovers() {
  document.addEventListener('error', (event) => {
    const node = event.target;
    if (node && node.tagName === 'IMG' && node.parentElement && node.parentElement.classList.contains('cover')) node.remove();
  }, true);
}

// 단계 표시: 단계가 있으면 회색 칩, 없으면 점선 칩
export function levelHtml(book, emptyLabel = '단계 미정') {
  if (book.level) return '<span class="level">' + esc(book.level) + '</span>';
  return '<span class="level none">' + esc(emptyLabel) + '</span>';
}

// 책탑의 책등들. order: 쌓는 순서대로 놓은 색 이름(ko, en, listen), max: 최근 몇 권까지 그릴지
const TOWER_SHAPES = {
  big: { widths: [150, 128, 142, 118, 136, 124, 146, 130, 140, 122, 148, 132], offsets: [8, 22, 2, 30, 14, 26, 4, 18, 10, 28, 0, 20] },
  small: { widths: [92, 78, 88, 72, 84, 76, 90, 80, 86], offsets: [4, 14, 0, 20, 8, 16, 2, 12, 6] },
};

export function spinesHtml(order, size, max) {
  const shape = TOWER_SHAPES[size];
  const first = Math.max(0, order.length - max);
  let html = '';
  for (let i = first; i < order.length; i++) {
    const k = i % shape.widths.length;
    html += '<div class="spine ' + esc(order[i]) + '" style="width:' + shape.widths[k] + 'px;margin-left:' + shape.offsets[k] + 'px"></div>';
  }
  return html;
}
