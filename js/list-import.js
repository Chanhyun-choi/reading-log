// 엑셀·CSV에서 읽은 표(excel.js)에서 책 목록을 뽑아 어플이 쓰는 목록 모양으로 만든다.
// 하는 일: ① 어느 줄이 칸 이름이고 어느 칸이 제목·바코드·단계인지 알아낸다
//          ② 파일마다 책 목록이 든 시트를 고른다 ③ 단계 글자로 한글책(JK)과 영어책(J)을 가린다
//          ④ 지금 목록에 더한다 (같은 책은 새 내용으로 바꾸고, 다른 책은 그대로 둔다)

import { hasValidCheckDigit } from './isbn.js';
import { normalizeTitle } from './catalog.js';

// 목록에 담는 칸들. need: 꼭 있어야 하는 칸
export const FIELDS = [
  { key: 'title', name: '제목', need: true },
  { key: 'isbn', name: '바코드 번호' },
  { key: 'level', name: '단계' },
  { key: 'author', name: '지은이' },
  { key: 'publisher', name: '출판사' },
  { key: 'series', name: '시리즈' },
  { key: 'cover', name: '표지 그림 주소' },
];

// 표지 주소는 앞부분이 모두 같아서, 저장할 때 뒷부분만 남기고 앞에 ~ 표시를 붙인다 (파일이 절반으로 준다)
const COVER_PREFIX = 'https://search1.kakaocdn.net/thumb/R120x174.q85/?fname=http%3A%2F%2Ft1.daumcdn.net%2Flbook%2Fimage%2F';

const HEADER_SCAN_ROWS = 40;     // 칸 이름 줄은 위에서 이만큼 안에서 찾는다
const SAMPLE_ROWS = 300;         // 칸의 내용을 보고 판단할 때 살펴보는 줄 수

// 칸 이름을 비교하기 좋게 다듬는다: 띄어쓰기와 기호를 빼고 영어는 소문자로
function plain(text) {
  return String(text || '').toLowerCase().replace(/[\s_\-./()[\]:·#*]/g, '');
}

// 칸 이름이 어떤 칸으로 보이는지 점수를 매긴다 (0이면 아님, 클수록 확실함)
const HEADER_RULES = {
  title(h) {
    if (/시리즈|총서|연계|부제|series/.test(h)) return 0;
    if (['도서명', '제목', '책제목', '책이름', '도서제목', '서명', '책명', 'title', 'booktitle', 'book', '책'].includes(h)) return 10;
    if (/도서명|제목|title/.test(h)) return 7;
    if (/원서명|서명|책이름|bookname/.test(h)) return 5;
    return 0;
  },
  isbn(h) {
    if (/isbn/.test(h)) return /13/.test(h) ? 10 : (/10/.test(h) ? 6 : 8);
    if (/바코드|barcode|ean/.test(h)) return 7;
    return 0;
  },
  level(h) {
    if (['단계', '레벨', 'level', 'lv', '잠수네단계', '수준'].includes(h)) return 10;
    if (/단계|레벨|level/.test(h)) return 6;
    return 0;
  },
  author(h) {
    if (['저자', '지은이', '글쓴이', '작가', '글', 'author', '저자명', '글작가', '지은이명'].includes(h)) return 10;
    if (/저자|지은이|글쓴이|작가|author|writer/.test(h)) return 6;
    return 0;
  },
  publisher(h) {
    if (['출판사', 'publisher', '출판사명', '펴낸곳'].includes(h)) return 10;
    if (/출판|publisher|펴낸/.test(h)) return 6;
    return 0;
  },
  series(h) {
    if (/시리즈|총서|series|전집/.test(h)) return 8;
    return 0;
  },
  cover(h) {
    if (/표지|cover|썸네일|thumbnail/.test(h)) return 8;
    if (/이미지|image|그림/.test(h)) return 5;
    return 0;
  },
};

// ───────── 바코드 번호와 단계 다듬기 ─────────

// 칸에 적힌 글에서 책 번호를 꺼낸다. 13자리(978, 979로 시작)만 남기고, 옛 10자리 번호는 13자리로 바꾼다.
// 책 번호로 볼 수 없으면 빈 글을 돌려준다.
export function cleanIsbn(text) {
  const raw = String(text || '').toUpperCase().replace(/[^0-9X]/g, '');
  if (raw.length === 13) {
    if (!hasValidCheckDigit(raw)) return '';
    if (/^97[89]/.test(raw)) return raw;
    // 카카오(다음) 책 검색은 옛 10자리 번호만 있는 한국 책을 480으로 시작하는 13자리로 적는다
    // (480 + 10자리 번호의 앞 9자리 + 검증 숫자). 책에 인쇄된 바코드는 978로 시작하므로 480을 978로 바꾼다.
    // 480과 978은 검증 숫자가 똑같이 나와서 나머지 숫자는 그대로 둔다. (번호의 짜임새를 보고 내린 판단이다)
    if (/^48089/.test(raw)) {
      const real = '978' + raw.slice(3);
      return hasValidCheckDigit(real) ? real : '';
    }
    return '';
  }
  // 엑셀은 숫자 앞의 0을 지워 버린다. 영어책의 10자리 번호는 0으로 시작하는 것이 많아서 0을 다시 채워 본다
  let ten = '';
  if (/^\d{9}[\dX]$/.test(raw)) ten = raw;
  else if (/^\d{7,8}[\dX]$/.test(raw)) ten = raw.padStart(10, '0');
  if (!ten) return '';
  // 10자리 번호의 검증: 각 자리에 10, 9, 8 … 1을 곱해 더한 값이 11로 나누어떨어져야 한다 (X는 10)
  let sum = 0;
  for (let i = 0; i < 10; i++) sum += (ten[i] === 'X' ? 10 : Number(ten[i])) * (10 - i);
  if (sum % 11 !== 0) return '';
  // 13자리로 바꾸기: 앞에 978을 붙이고 마지막 검증 숫자를 새로 계산한다
  const body = '978' + ten.slice(0, 9);
  let total = 0;
  for (let i = 0; i < 12; i++) total += Number(body[i]) * (i % 2 === 0 ? 1 : 3);
  return body + String((10 - (total % 10)) % 10);
}

// 단계 글자를 다듬는다. 돌려주는 값: { level, kind, bare }
// kind: JK로 시작하면 ko(한글책), J로 시작하면 en(영어책), 알 수 없으면 ''
// bare: "3"이나 "3단계"처럼 숫자만 적힌 경우의 그 숫자 (한글책인지 영어책인지 정해진 뒤에 JK3 또는 J3이 된다)
export function cleanLevel(text) {
  const t = String(text || '').toUpperCase().replace(/\s+/g, '');
  if (!t) return { level: '', kind: '', bare: 0 };
  const named = /^\[?(JK|J)[-_]?0*(\d{1,2})\]?(단계)?$/.exec(t);
  if (named) return { level: named[1] + named[2], kind: named[1] === 'JK' ? 'ko' : 'en', bare: 0 };
  const number = /^0*(\d{1,2})(단계)?$/.exec(t);
  if (number && Number(number[1]) > 0) return { level: '', kind: '', bare: Number(number[1]) };
  return { level: t.slice(0, 12), kind: '', bare: 0 };
}

// 파일 이름이나 시트 이름에 적힌 단계를 찾는다. 예) "TalkFile_jk2.xlsx" → JK2, "J3" → J3
function levelFromName(name) {
  const found = /(?:^|[^A-Za-z])(JK|J)[-_ ]?0*(\d{1,2})(?!\d)/i.exec(String(name || '').replace(/\.[A-Za-z0-9]+$/, ''));
  return found ? cleanLevel(found[1] + found[2]) : null;
}

// 같은 책인지 가리는 이름표: 바코드 번호와 단계가 같으면 같은 책으로 본다. 번호가 없으면 제목과 단계로 가린다.
// (같은 책이 두 단계의 목록에 다 들어 있는 경우가 있어서 단계까지 같아야 같은 줄로 본다)
export function bookKey(isbn, title, level) {
  return (isbn || 't:' + normalizeTitle(title)) + '|' + (level || '');
}

// 단계에서 숫자만 꺼낸다 (순서대로 늘어놓을 때 쓴다). 숫자가 없으면 맨 뒤로 가게 큰 수를 준다
function levelNumber(level) {
  const digits = String(level || '').replace(/\D/g, '');
  return digits ? Number(digits) : 999;
}

// 단계들을 순서대로 늘어놓는다 (JK2, JK3, … JK10, 단계 없음은 맨 뒤)
export function sortLevels(levels) {
  return [...levels].sort((a, b) => levelNumber(a) - levelNumber(b) || (a < b ? -1 : a > b ? 1 : 0));
}

// ───────── 표 하나 이해하기 ─────────

// 칸 번호를 엑셀식 이름으로 바꾼다. 0 → A, 1 → B, 26 → AA
function columnLetter(index) {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

// 한 줄의 칸 이름들로 어떤 칸이 어디 있는지 짝지어 본다. 돌려주는 값: { columns: { title: 6, … }, score }
function matchHeader(row) {
  const columns = {};
  const taken = new Set();     // 한 칸은 한 가지로만 쓴다
  let score = 0;
  for (const field of FIELDS) {
    let best = 0;
    let bestAt = -1;
    for (let i = 0; i < row.length; i++) {
      if (!row[i] || taken.has(i)) continue;
      const name = plain(row[i]);
      // 칸 이름은 짧다. 긴 글은 설명 문장이므로 칸 이름으로 보지 않는다
      if (name.length > 16) continue;
      const s = HEADER_RULES[field.key](name);
      if (s > best) { best = s; bestAt = i; }
    }
    if (bestAt >= 0) { columns[field.key] = bestAt; taken.add(bestAt); score += 1; }
  }
  return { columns, score };
}

// 칸의 내용을 보고 책 번호가 적힌 칸을 찾는다 (칸 이름이 없거나 낯선 이름일 때)
function findIsbnColumn(rows, from) {
  const hits = [];
  const filled = [];
  const end = Math.min(rows.length, from + SAMPLE_ROWS);
  for (let r = from; r < end; r++) {
    const row = rows[r];
    for (let c = 0; c < row.length; c++) {
      if (!row[c]) continue;
      filled[c] = (filled[c] || 0) + 1;
      if (cleanIsbn(row[c])) hits[c] = (hits[c] || 0) + 1;
    }
  }
  let best = -1;
  for (let c = 0; c < hits.length; c++) {
    if (!hits[c] || hits[c] / filled[c] < 0.5) continue;
    if (best < 0 || hits[c] > hits[best]) best = c;
  }
  return best;
}

// 칸의 내용을 보고 단계가 적힌 칸을 찾는다 (JK3, J2 같은 글이 대부분인 칸)
function findLevelColumn(rows, from) {
  const hits = [];
  const filled = [];
  const end = Math.min(rows.length, from + SAMPLE_ROWS);
  for (let r = from; r < end; r++) {
    const row = rows[r];
    for (let c = 0; c < row.length; c++) {
      if (!row[c]) continue;
      filled[c] = (filled[c] || 0) + 1;
      if (cleanLevel(row[c]).kind) hits[c] = (hits[c] || 0) + 1;
    }
  }
  let best = -1;
  for (let c = 0; c < hits.length; c++) {
    if (!hits[c] || hits[c] / filled[c] < 0.6) continue;
    if (best < 0 || hits[c] > hits[best]) best = c;
  }
  return best;
}

// 표 하나를 살펴본다: 칸 이름 줄이 어디인지, 칸 이름이 무엇인지, 어느 칸이 무엇인지
// mapping: 사람이 직접 고른 짝 { title: '도서명', … } (없으면 알아서 찾는다)
function understand(table, mapping) {
  const rows = table.rows;
  // ① 칸 이름 줄 찾기: 알아보는 이름이 가장 많은 줄
  let headerAt = -1;
  let auto = { columns: {}, score: 0 };
  const scan = Math.min(rows.length, HEADER_SCAN_ROWS);
  for (let r = 0; r < scan; r++) {
    const found = matchHeader(rows[r]);
    const strong = found.columns.title !== undefined || found.columns.isbn !== undefined;
    if (strong && found.score > auto.score) { auto = found; headerAt = r; }
  }
  // 알아보는 이름이 없을 때
  if (headerAt < 0) {
    const isbnCol = findIsbnColumn(rows, 0);
    if (isbnCol >= 0) {
      // 책 번호가 처음 나오는 줄의 바로 윗줄을 칸 이름 줄로 본다
      const first = rows.findIndex((row) => cleanIsbn(row[isbnCol]));
      if (first > 0 && rows[first - 1].some((cell) => cell)) headerAt = first - 1;
    } else {
      // 첫 줄에는 숫자가 전혀 없고 다음 줄에는 숫자가 있으면 첫 줄을 칸 이름 줄로 본다
      const firstAt = rows.findIndex((row) => row.some((cell) => cell));
      const hasDigit = (row) => row.some((cell) => /\d/.test(cell));
      if (firstAt >= 0 && firstAt + 1 < rows.length && rows[firstAt].filter(Boolean).length >= 2
        && !hasDigit(rows[firstAt]) && hasDigit(rows[firstAt + 1])) headerAt = firstAt;
    }
    // 그 줄에서 알아볼 수 있는 이름(지은이, 단계 등)은 챙긴다
    const partial = headerAt >= 0 ? matchHeader(rows[headerAt]).columns : {};
    auto = { columns: isbnCol >= 0 ? { ...partial, isbn: isbnCol } : partial, score: 0 };
  }
  const dataFrom = headerAt + 1;
  // ② 칸 이름들. 이름이 비어 있는 칸은 "C칸"처럼 부른다
  let width = 0;
  for (let r = Math.max(0, headerAt); r < Math.min(rows.length, dataFrom + SAMPLE_ROWS); r++) width = Math.max(width, rows[r].length);
  const sampleRow = rows.slice(dataFrom, dataFrom + SAMPLE_ROWS);
  const labels = [];
  const used = new Set();
  for (let c = 0; c < width; c++) {
    let label = headerAt >= 0 && rows[headerAt][c] ? rows[headerAt][c] : columnLetter(c) + '칸';
    // 같은 이름이 두 번 나오면 뒤의 것에 칸 위치를 붙여 구분한다
    if (used.has(label)) label += ' (' + columnLetter(c) + '칸)';
    used.add(label);
    const filled = sampleRow.find((row) => row[c]);
    labels.push({ label, sample: filled ? filled[c] : '' });
  }
  // ③ 어느 칸이 무엇인지
  const columns = {};
  if (mapping) {
    for (const field of FIELDS) {
      const want = mapping[field.key];
      if (!want) continue;
      const at = labels.findIndex((l) => l.label === want);
      if (at >= 0) columns[field.key] = at;
    }
  } else {
    Object.assign(columns, auto.columns);
    // 이름으로 못 찾은 칸은 내용을 보고 찾는다
    if (columns.isbn === undefined) {
      const at = findIsbnColumn(rows, dataFrom);
      if (at >= 0) columns.isbn = at;
    }
    if (columns.level === undefined) {
      const at = findLevelColumn(rows, dataFrom);
      if (at >= 0 && !Object.values(columns).includes(at)) columns.level = at;
    }
  }
  return { table, headerAt, dataFrom, labels, columns };
}

// 표에서 책 줄들을 꺼낸다
function extract(info) {
  const { table, dataFrom, columns } = info;
  const hasLevelColumn = columns.level !== undefined;
  // 단계 칸이 없으면 시트 이름, 파일 이름에 적힌 단계를 쓴다
  const named = hasLevelColumn ? null : (levelFromName(table.sheet) || levelFromName(table.file));
  const books = [];
  const cell = (row, key) => (columns[key] === undefined ? '' : (row[columns[key]] || '').trim());
  for (let r = dataFrom; r < table.rows.length; r++) {
    const row = table.rows[r];
    if (!row || !row.length) continue;
    const title = cell(row, 'title');
    if (!title) continue;
    const isbn = cleanIsbn(cell(row, 'isbn'));
    const lv = hasLevelColumn ? cleanLevel(cell(row, 'level')) : (named || cleanLevel(''));
    // 단계도 번호도 없는 줄은 책이 아니라 "704권" 같은 합계 줄이나 설명 줄이다
    if (hasLevelColumn && !lv.level && !lv.bare && !isbn) continue;
    if (!isbn && /^(총|합계|계)?[\d,\s]+권$/.test(title)) continue;
    let cover = cell(row, 'cover');
    if (!/^https?:\/\//i.test(cover)) cover = '';
    let series = cell(row, 'series');
    if (series === '-') series = '';
    books.push({
      isbn, title, level: lv.level, kind: lv.kind, bare: lv.bare,
      series, author: cell(row, 'author'), publisher: cell(row, 'publisher'), cover,
    });
  }
  return books;
}

// ───────── 파일들 전체 살펴보기 ─────────

// 표들에서 책 목록을 뽑는다.
// options.mapping: 사람이 고른 칸 짝 (없으면 알아서), options.defaultKind: 단계 글자로 알 수 없는 책을 넣을 종류
// 돌려주는 값은 화면에 보여 줄 내용과 올릴 책들이다 (아래 return 참고)
export function analyse(tables, options = {}) {
  const mapping = options.mapping || null;
  const infos = tables.filter((t) => t.rows.length).map((t) => understand(t, mapping));

  // 파일별로 묶는다
  const byFile = new Map();
  for (const info of infos) {
    if (!byFile.has(info.table.file)) byFile.set(info.table.file, []);
    byFile.get(info.table.file).push(info);
  }

  const books = [];
  const sources = [];        // 책을 읽어 온 곳: { file, sheet, count }
  const emptyFiles = [];     // 책 목록으로 보이는 표가 없던 파일
  let reference = null;      // 칸을 고르는 화면에 보여 줄 대표 표
  let referenceCount = -1;

  for (const [file, list] of byFile) {
    // 제목 칸이 있는 표만 책 목록 후보다. 책 번호 칸까지 있는 표가 있으면 그런 표만 쓴다
    let candidates = list.filter((info) => info.columns.title !== undefined);
    if (candidates.some((info) => info.columns.isbn !== undefined)) {
      candidates = candidates.filter((info) => info.columns.isbn !== undefined);
    }
    let extracted = candidates.map((info) => ({
      info, rows: extract(info), fields: Object.keys(info.columns).length, shape: Object.keys(info.columns).sort().join(','),
    }));
    // 알아본 칸이 많은 표부터, 같으면 책이 많은 표부터 쓴다
    extracted.sort((a, b) => b.fields - a.fields || b.rows.length - a.rows.length);
    // 가장 좋은 표와 칸 구성이 같은 표만 같이 쓴다 (단계별로 시트를 나눈 파일은 다 읽고, 요약이나 설명 시트는 건너뛴다)
    if (extracted.length) extracted = extracted.filter((item) => item.shape === extracted[0].shape);

    // 같은 책이 여러 시트에 겹쳐 있으면 먼저 읽은 시트의 것만 쓴다
    const seen = new Set();
    let fileCount = 0;
    for (const item of extracted) {
      const keys = [];
      let count = 0;
      for (const book of item.rows) {
        const key = bookKey(book.isbn, book.title, book.level || book.bare);
        keys.push(key);
        if (seen.has(key)) continue;
        books.push(book);
        count += 1;
      }
      for (const key of keys) seen.add(key);
      if (count) sources.push({ file, sheet: item.info.table.sheet, count });
      fileCount += count;
      if (count > referenceCount) { reference = item.info; referenceCount = count; }
    }
    if (!fileCount) emptyFiles.push(file);
  }

  // 책을 하나도 못 읽었으면, 칸을 직접 고를 수 있게 줄이 가장 많은 표를 대표로 삼는다
  if (!reference) {
    for (const info of infos) {
      if (!reference || info.table.rows.length > reference.table.rows.length) reference = info;
    }
  }

  // 한글책인지 영어책인지: 단계 글자로 정해진 책이 더 많은 쪽을 기본으로 삼고,
  // 정해진 책이 없으면 책 번호(한국 번호는 97889, 97911로 시작)나 제목의 한글 여부로 짐작한다
  let ko = 0;
  let en = 0;
  let unknown = 0;
  for (const book of books) {
    if (book.kind === 'ko') ko += 1;
    else if (book.kind === 'en') en += 1;
    else unknown += 1;
  }
  let guessed = ko >= en ? 'ko' : 'en';
  if (!ko && !en) {
    let korean = 0;
    let foreign = 0;
    for (const book of books) {
      if (book.isbn) { if (/^(97889|97911)/.test(book.isbn)) korean += 1; else foreign += 1; }
    }
    if (!korean && !foreign) {
      for (const book of books) { if (/[가-힣]/.test(book.title)) korean += 1; else foreign += 1; }
    }
    guessed = korean >= foreign ? 'ko' : 'en';
  }
  const defaultKind = options.defaultKind === 'en' || options.defaultKind === 'ko' ? options.defaultKind : guessed;

  // 종류와 단계를 확정하고 종류별, 단계별로 센다
  const kinds = {};
  let noIsbn = 0;
  for (const book of books) {
    if (!book.kind) {
      book.kind = defaultKind;
      if (book.bare) book.level = (defaultKind === 'ko' ? 'JK' : 'J') + book.bare;
    }
    delete book.bare;
    if (!book.isbn) noIsbn += 1;
    if (!kinds[book.kind]) kinds[book.kind] = { count: 0, levels: new Map() };
    const group = kinds[book.kind];
    group.count += 1;
    group.levels.set(book.level, (group.levels.get(book.level) || 0) + 1);
  }

  return {
    books,                 // 올릴 책들: { isbn, title, level, kind, series, author, publisher, cover }
    kinds,                 // 종류별: { ko: { count, levels: Map(단계 → 권수) }, en: … }
    sources,               // 읽어 온 파일과 시트
    emptyFiles,            // 책 목록을 못 찾은 파일 이름들
    files: byFile.size,
    noIsbn,                // 바코드 번호가 없는 책 수
    unknownKind: unknown,  // 단계 글자로 종류를 알 수 없던 책 수
    defaultKind,
    // 칸 고르기에 쓸 대표 표: 칸 이름들(예시 값 포함)과 지금 짝지어진 칸 이름
    reference: reference ? {
      file: reference.table.file,
      sheet: reference.table.sheet,
      labels: reference.labels,
      columns: Object.fromEntries(FIELDS.map((f) => [f.key, reference.columns[f.key] === undefined ? '' : reference.labels[reference.columns[f.key]].label])),
    } : null,
  };
}

// ───────── 지금 목록에 더하기 ─────────

// 지금 목록(existing)에 새로 읽은 책들을 더해서 어플이 쓰는 목록 모양으로 만든다.
// 지금 목록에 같은 책(번호와 단계가 같은 책)이 있으면 새 내용으로 바꾸고, 그 밖의 책은 하나도 지우지 않는다.
// kind: ko 또는 en, books: analyse가 돌려준 책들 중 이 종류의 것, today: 만든 날짜(YYYY-MM-DD)
export function buildCatalog(kind, books, existing, today) {
  const fresh = new Set(books.map((b) => bookKey(b.isbn, b.title, b.level)));
  const rows = [];
  // ① 지금 목록에서 이번에 올리는 책과 겹치지 않는 책은 그대로 가져온다
  if (existing && Array.isArray(existing.books)) {
    const prefix = existing.coverPrefix || '';
    for (const row of existing.books) {
      const isbn = cleanIsbn(row[0]);
      if (fresh.has(bookKey(isbn, row[1], row[2]))) continue;
      const cover = row[6] ? (row[6][0] === '~' ? prefix + row[6].slice(1) : row[6]) : '';
      rows.push([isbn, row[1] || '', row[2] || '', row[3] && row[3] !== '-' ? row[3] : '', row[4] || '', row[5] || '', cover]);
    }
  }
  // ② 새로 읽은 책을 더한다
  for (const b of books) rows.push([b.isbn, b.title, b.level, b.series, b.author, b.publisher, b.cover]);
  // ③ 표지 주소를 짧게 줄이고, 단계 순서(그 안에서는 제목 순서)로 늘어놓는다
  for (const row of rows) {
    if (row[6] && row[6].startsWith(COVER_PREFIX)) row[6] = '~' + row[6].slice(COVER_PREFIX.length);
  }
  rows.sort((a, b) => levelNumber(a[2]) - levelNumber(b[2]) || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  return {
    kind,
    made: today,
    coverPrefix: COVER_PREFIX,
    fields: ['isbn', 'title', 'level', 'series', 'author', 'publisher', 'cover'],
    books: rows,
  };
}

// 올리면 목록이 어떻게 달라지는지 미리 센다 (확인 창에 보여 준다).
// current: 지금 어플에 들어 있는 이 종류의 책들 [{ isbn, title, level }], books: 새로 읽은 이 종류의 책들
// 돌려주는 값: { now: 지금 권수, added: 새로 더해지는 책, updated: 이미 있어서 새 내용으로 바뀌는 책, after: 올린 뒤 권수 }
export function mergeCounts(current, books) {
  const have = new Set(current.map((b) => bookKey(cleanIsbn(b.isbn), b.title, b.level)));
  const fresh = new Set(books.map((b) => bookKey(b.isbn, b.title, b.level)));
  let updated = 0;
  for (const b of books) if (have.has(bookKey(b.isbn, b.title, b.level))) updated += 1;
  let replaced = 0;
  for (const b of current) if (fresh.has(bookKey(cleanIsbn(b.isbn), b.title, b.level))) replaced += 1;
  return { now: current.length, added: books.length - updated, updated, after: current.length - replaced + books.length };
}
