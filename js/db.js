// 폰 안 저장소 (IndexedDB)
// 기록은 먼저 여기에 저장되고, 그다음 인터넷 저장소(Supabase)로 올라간다.
// 그래서 인터넷이 끊겨도 찍기와 기록이 되고, 어플을 다시 열어도 바로 뜬다.

const DB_NAME = 'reading-log';
const DB_VERSION = 1;

// 칸(저장 묶음) 이름과, 각 줄을 구분하는 이름표
const STORES = {
  kv: 'key',       // 낱개 값: 설정, 마지막으로 받아 온 시각, 책 목록 등
  books: 'key',    // 우리 집 책
  reads: 'id',     // 읽은 기록 (한 번 읽을 때마다 한 줄)
  times: 'id',     // 하루 시간 기록 (이름표는 "날짜|분류")
};

let dbPromise = null;

// 저장소를 연다 (처음이면 칸을 만든다)
function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const [name, keyPath] of Object.entries(STORES)) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return dbPromise;
}

// 요청 하나가 끝날 때까지 기다리게 해 주는 도우미
function done(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// 한 칸의 모든 줄을 읽는다
export async function getAll(store) {
  const db = await open();
  return done(db.transaction(store).objectStore(store).getAll());
}

// 여러 줄을 한꺼번에 저장한다 (같은 이름표가 있으면 덮어쓴다)
export async function putMany(store, rows) {
  if (!rows.length) return;
  const db = await open();
  const tx = db.transaction(store, 'readwrite');
  const os = tx.objectStore(store);
  for (const row of rows) os.put(row);
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export function put(store, row) {
  return putMany(store, [row]);
}

// 낱개 값 읽고 쓰기
export async function kvGet(key, fallback = null) {
  const db = await open();
  const row = await done(db.transaction('kv').objectStore('kv').get(key));
  return row ? row.value : fallback;
}

export function kvSet(key, value) {
  return put('kv', { key, value });
}

// 모든 칸을 비운다 (로그아웃할 때: 다른 사람이 이 폰으로 로그인해도 앞사람 기록이 안 보이게)
export async function clearAll() {
  const db = await open();
  const names = Object.keys(STORES);
  const tx = db.transaction(names, 'readwrite');
  for (const name of names) tx.objectStore(name).clear();
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}
