// 엑셀(.xlsx)과 CSV 파일을 읽어서 "표"로 바꾼다.
// 표 하나는 { file: 파일 이름, sheet: 시트 이름, rows: 줄들 } 이고, 줄은 칸에 적힌 글자들의 배열이다.
// 여기서는 파일을 읽기만 한다. 어느 칸이 제목이고 바코드인지 가리는 일은 list-import.js가 한다.
// 파일은 폰 안에서만 읽고 어디로도 보내지 않는다.

// 엑셀 파일 속 글자에 쓰인 특수 표기를 원래 글자로 되돌린다 (&amp; → &, _x000D_ → 줄바꿈 등)
function decodeXml(text) {
  if (text.indexOf('&') < 0 && text.indexOf('_x') < 0) return text;
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (m, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (m, num) => String.fromCodePoint(Number(num)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/_x([0-9a-fA-F]{4})_/g, (m, hex) => String.fromCharCode(parseInt(hex, 16)));
}

// 태그 안에서 속성 하나의 값을 꺼낸다. 예) attr(' r="B5" t="s"', 't') → 's'
function attr(attrs, name) {
  const found = new RegExp('(?:^|\\s)' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')').exec(attrs);
  return found ? decodeXml(found[1] !== undefined ? found[1] : found[2]) : '';
}

// 글 조각들(<t>…</t>)을 이어 붙인다. 읽는 법을 적어 둔 부분(<rPh>)은 뺀다
function joinText(xml) {
  const clean = xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, '');
  let out = '';
  const re = /<(?:\w+:)?t\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?t>)/g;
  let found;
  while ((found = re.exec(clean))) out += found[1] || '';
  return decodeXml(out);
}

// 엑셀은 같은 글을 한 곳(공유 문자열)에 모아 두고 칸에는 번호만 적는다. 그 모음을 읽는다
function readSharedStrings(xml) {
  const list = [];
  if (!xml) return list;
  const re = /<(?:\w+:)?si\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g;
  let found;
  while ((found = re.exec(xml))) list.push(found[1] ? joinText(found[1]) : '');
  return list;
}

// 칸 이름의 글자 부분을 몇 번째 칸인지로 바꾼다. 예) "A" → 0, "B" → 1, "AA" → 26
function columnIndex(ref) {
  let n = 0;
  for (let i = 0; i < ref.length; i++) {
    const code = ref.charCodeAt(i);
    if (code >= 65 && code <= 90) n = n * 26 + (code - 64);
    else if (code >= 97 && code <= 122) n = n * 26 + (code - 96);
    else break;
  }
  return n - 1;
}

// 숫자 칸의 값을 글자로 바꾼다. 13자리 바코드 번호가 9.78895E+12처럼 적혀 있어도 온전한 숫자로 되돌린다
function numberText(raw) {
  const text = raw.trim();
  if (!/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(text)) return text;
  const value = Number(text);
  // "1.0"은 "1"로, "9.788958076537E12"는 "9788958076537"로 바뀐다
  return Number.isFinite(value) ? String(value) : text;
}

// 시트 하나를 줄들로 바꾼다
function readSheet(xml, shared) {
  const rows = [];
  const rowRe = /<(?:\w+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g;
  const cellRe = /<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g;
  const valueRe = /<(?:\w+:)?v\b[^>]*>([\s\S]*?)<\/(?:\w+:)?v>/;
  let rowFound;
  let nextRow = 0;
  while ((rowFound = rowRe.exec(xml))) {
    // 줄 번호가 적혀 있으면 그 자리에, 없으면 바로 다음 줄에 넣는다 (빈 줄은 건너뛰어 적혀 있다)
    const at = Number(attr(rowFound[1], 'r'));
    const rowIndex = at > 0 ? at - 1 : nextRow;
    nextRow = rowIndex + 1;
    const cells = [];
    const body = rowFound[2] || '';
    let cellFound;
    let nextCol = 0;
    cellRe.lastIndex = 0;
    while ((cellFound = cellRe.exec(body))) {
      const attrs = cellFound[1];
      const inner = cellFound[2] || '';
      const ref = attr(attrs, 'r');
      const col = ref ? columnIndex(ref) : nextCol;
      nextCol = col + 1;
      if (!inner || col < 0) continue;
      const type = attr(attrs, 't');
      let text = '';
      if (type === 'inlineStr') {
        text = joinText(inner);
      } else {
        const value = valueRe.exec(inner);
        if (!value) continue;
        const raw = decodeXml(value[1]);
        if (type === 's') text = shared[Number(raw)] || '';      // 공유 문자열 번호
        else if (type === 'str' || type === 'd') text = raw;      // 계산식의 결과 글, 날짜
        else if (type === 'b') text = raw === '1' ? 'TRUE' : 'FALSE';
        else if (type === 'e') text = '';                         // 오류 칸(#N/A 등)은 빈칸으로 본다
        else text = numberText(raw);
      }
      text = text.trim();
      if (!text) continue;
      while (cells.length < col) cells.push('');
      cells[col] = text;
    }
    // 건너뛴 줄만큼 빈 줄을 채워서 엑셀에서 보이는 줄 번호와 맞춘다 (너무 멀리 떨어진 줄 번호는 믿지 않는다)
    if (rowIndex > rows.length && rowIndex - rows.length < 5000) {
      while (rows.length < rowIndex) rows.push([]);
    }
    rows.push(cells);
  }
  return rows;
}

// 엑셀 파일 하나를 읽는다. 돌려주는 값: [{ sheet, rows }, …] (시트 순서대로)
async function readXlsx(bytes) {
  // 압축을 푸는 도구는 목록을 올릴 때만 필요하므로 그때 불러온다
  const { unzipSync, strFromU8 } = await import('../vendor/fflate/fflate.js');
  let files;
  try {
    // 그림, 모양 같은 다른 파일은 풀지 않고 필요한 것만 푼다
    files = unzipSync(bytes, {
      filter: (file) => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/i.test(file.name),
    });
  } catch (err) {
    throw new Error('엑셀 파일을 열 수 없어요. 파일이 깨졌거나 엑셀 파일이 아니에요.');
  }
  // 파일 이름의 대소문자가 다르게 적힌 경우도 찾는다
  const names = Object.keys(files);
  const get = (path) => {
    const name = names.find((n) => n.toLowerCase() === path.toLowerCase());
    return name ? strFromU8(files[name]) : '';
  };
  const workbook = get('xl/workbook.xml');
  if (!workbook) throw new Error('엑셀 파일이 아니에요. 엑셀에서 .xlsx로 저장한 파일을 골라 주세요.');

  // 시트 이름과 그 시트가 들어 있는 파일의 위치를 짝짓는다
  const targets = {};
  const relRe = /<(?:\w+:)?Relationship\b([^>]*?)\/?>/g;
  let found;
  const rels = get('xl/_rels/workbook.xml.rels');
  while ((found = relRe.exec(rels))) {
    const id = attr(found[1], 'Id');
    let target = attr(found[1], 'Target');
    if (!id || !target) continue;
    target = target[0] === '/' ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '');
    targets[id] = target;
  }
  const shared = readSharedStrings(get('xl/sharedStrings.xml'));
  const sheets = [];
  const sheetRe = /<(?:\w+:)?sheet\b([^>]*?)\/?>/g;
  let order = 0;
  while ((found = sheetRe.exec(workbook))) {
    order += 1;
    const name = attr(found[1], 'name');
    const id = attr(found[1], 'r:id') || attr(found[1], 'id');
    // 짝을 못 찾으면 흔한 이름(sheet1.xml, sheet2.xml …)으로 찾아본다
    const xml = get(targets[id] || '') || get('xl/worksheets/sheet' + order + '.xml');
    if (!xml) continue;
    sheets.push({ sheet: name || '시트 ' + order, rows: readSheet(xml, shared) });
  }
  if (!sheets.length) throw new Error('엑셀 파일에서 시트를 찾지 못했어요.');
  return sheets;
}

// CSV 글을 줄들로 바꾼다. 따옴표로 감싼 칸 안의 쉼표와 줄바꿈도 그대로 읽는다
export function parseCsv(text) {
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  // 칸을 나누는 글자를 첫 줄에서 가장 많이 나온 것으로 정한다 (쉼표, 탭, 쌍반점)
  const firstLine = clean.slice(0, clean.search(/\r|\n|$/));
  let delimiter = ',';
  let most = 0;
  for (const candidate of [',', '\t', ';']) {
    const count = firstLine.split(candidate).length - 1;
    if (count > most) { most = count; delimiter = candidate; }
  }
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (quoted) {
      if (ch === '"') {
        if (clean[i + 1] === '"') { cell += '"'; i += 1; }
        else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === '') {
      quoted = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && clean[i + 1] === '\n') i += 1;
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell.trim());
    rows.push(row);
  }
  return rows;
}

// CSV 파일의 글자를 읽는다. 요즘 방식(UTF-8)으로 안 읽히면 옛 한글 방식(EUC-KR)으로 읽는다
function decodeText(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (err) {
    try { return new TextDecoder('euc-kr').decode(bytes); } catch (err2) { return new TextDecoder().decode(bytes); }
  }
}

// 파일 하나를 읽어 표들로 돌려준다. name: 파일 이름, buffer: 파일 내용
// 돌려주는 값: [{ file, sheet, rows }, …]
export async function readTables(name, buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  // 파일의 첫 글자들로 종류를 알아낸다 (이름의 확장자가 틀려도 읽을 수 있게)
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  const isOldExcel = bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;
  if (isOldExcel) {
    throw new Error('옛 엑셀 형식(.xls)이거나 암호가 걸린 파일이에요. 엑셀에서 "다른 이름으로 저장"을 눌러 .xlsx로 바꿔 주세요.');
  }
  if (isZip) {
    if (/\.numbers$/i.test(name)) throw new Error('Numbers 파일은 못 읽어요. Numbers에서 엑셀(.xlsx)로 내보낸 파일을 골라 주세요.');
    const sheets = await readXlsx(bytes);
    return sheets.map((s) => ({ file: name, sheet: s.sheet, rows: s.rows }));
  }
  if (!bytes.length) throw new Error('빈 파일이에요.');
  return [{ file: name, sheet: '', rows: parseCsv(decodeText(bytes)) }];
}
