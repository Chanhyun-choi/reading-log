// 책 목록 (단계별 추천 목록)
// 목록 파일을 읽어서 "바코드 번호로 찾기"와 "제목으로 찾기"를 빠르게 해 준다.
// 목록은 폰 안에 통째로 들어 있어서, 찍는 순간 인터넷 없이 바로 찾는다.

// 제목을 비교하기 좋게 다듬는다: 괄호 속 설명과 띄어쓰기, 문장 부호를 빼고 영어는 소문자로
// 예) "구름빵 (양장)" → "구름빵", "100개의 달과 아기 공룡" → "100개의달과아기공룡"
export function normalizeTitle(title) {
  return String(title || '')
    .replace(/\([^)]*\)|\[[^\]]*\]/g, '')
    .toLowerCase()
    .replace(/[\s\-–—:;,.!?·'"“”‘’~_/\\#&+]/g, '');
}

export class Catalog {
  constructor() {
    this.kinds = {};          // 종류별 정보: { ko: { count, made }, en: ... }
    this.byIsbn = new Map();  // 바코드 번호 → 책
    this.byTitle = new Map(); // 다듬은 제목 → 책 여러 권
    this.all = [];            // 전체 (제목 검색용)
  }

  // 목록 파일 하나를 읽어 들인다. kind는 ko(한글책) 또는 en(영어책)
  load(kind, data) {
    this.remove(kind);
    const prefix = data.coverPrefix || '';
    const rows = Array.isArray(data.books) ? data.books : [];
    for (const row of rows) {
      const [isbn, title, level, series, author, publisher, cover] = row;
      const book = {
        isbn: isbn || '',
        title: title || '',
        level: level || '',
        series: series && series !== '-' ? series : '',
        author: author || '',
        publisher: publisher || '',
        // 표지 주소는 파일을 줄이려고 뒷부분만 들어 있다 (~로 시작). 앞부분을 붙여 되살린다
        cover: cover ? (cover[0] === '~' ? prefix + cover.slice(1) : cover) : '',
        category: kind,
        norm: normalizeTitle(title),
      };
      this.all.push(book);
      // 같은 번호가 여러 단계에 있으면 먼저 나온(낮은 단계) 것을 쓴다
      if (book.isbn && !this.byIsbn.has(book.isbn)) this.byIsbn.set(book.isbn, book);
      if (book.norm) {
        const same = this.byTitle.get(book.norm);
        if (same) same.push(book);
        else this.byTitle.set(book.norm, [book]);
      }
    }
    this.kinds[kind] = { count: rows.length, made: data.made || '' };
  }

  // 한 종류의 목록을 빼낸다 (새 목록으로 바꿀 때)
  remove(kind) {
    if (!this.kinds[kind]) return;
    delete this.kinds[kind];
    const rest = this.all.filter((b) => b.category !== kind);
    this.all = [];
    this.byIsbn = new Map();
    this.byTitle = new Map();
    for (const book of rest) {
      this.all.push(book);
      if (book.isbn && !this.byIsbn.has(book.isbn)) this.byIsbn.set(book.isbn, book);
      if (book.norm) {
        const same = this.byTitle.get(book.norm);
        if (same) same.push(book);
        else this.byTitle.set(book.norm, [book]);
      }
    }
  }

  get count() {
    return this.all.length;
  }

  // 바코드 번호로 찾는다. 없으면 null
  find(isbn) {
    return this.byIsbn.get(isbn) || null;
  }

  // 제목이 같은 책을 찾는다. 저자까지 맞는 것이 있으면 그것을 앞에 둔다.
  // (판본이 달라 번호는 다르지만 같은 책인 경우, 단계를 제안하는 데 쓴다)
  findByTitle(title, author = '') {
    const found = this.byTitle.get(normalizeTitle(title)) || [];
    if (found.length < 2 || !author) return found;
    const who = normalizeTitle(author);
    const scored = found.map((b) => ({ b, hit: who && normalizeTitle(b.author).includes(who.slice(0, 3)) ? 1 : 0 }));
    scored.sort((x, y) => y.hit - x.hit);
    return scored.map((s) => s.b);
  }

  // 제목 일부로 찾는다 (바코드 없는 책을 손으로 더할 때)
  search(query, limit = 30) {
    const q = normalizeTitle(query);
    if (q.length < 2) return [];
    const starts = [];
    const contains = [];
    for (const book of this.all) {
      const at = book.norm.indexOf(q);
      if (at === 0) starts.push(book);
      else if (at > 0) contains.push(book);
      if (starts.length >= limit) break;
    }
    return starts.concat(contains).slice(0, limit);
  }
}
