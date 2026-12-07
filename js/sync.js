// 동기화: 이 기기의 기록을 인터넷 저장소로 올리고, 다른 기기의 기록을 받아 온다.
// 순서는 늘 같다: ① 아직 안 올린 줄을 올린다 ② 지난번 이후 바뀐 줄을 받아 온다.
// 인터넷이 끊겨 있으면 그냥 넘어가고, 연결되면 다시 한다.

import * as store from './store.js';

const TABLES = ['books', 'reads', 'day_times', 'settings'];
const AFTER_CHANGE_MS = 1200;        // 값을 바꾼 뒤 이만큼 기다렸다 올린다 (연달아 찍을 때 한 번에 모아 올리려고)
const EVERY_MS = 60000;              // 화면이 켜져 있는 동안 이 간격으로 다른 기기 것을 받아 온다
const CATALOG_EVERY_MS = 600000;     // 책 목록이 바뀌었는지는 10분에 한 번만 본다
const OVERLAP_MS = 3000;             // 받아 올 때 지난번보다 조금 앞에서부터 받는다 (놓치는 줄이 없게)
const LOOKUPS_PER_RUN = 6;           // 한 번에 조회할 책 수
const LOOKUP_REST_MS = 600000;       // 조회 프로그램에 문제가 있으면 이만큼 쉬었다가 다시 해 본다

// 인터넷 저장소가 준 시각 글자를 숫자(밀리초)로 바꾼다. 못 읽으면 0.
// 저장소는 '…27.588915+00:00'처럼 소수점 아래 여섯 자리로 주는데, 브라우저에 따라 세 자리까지만 읽으므로 잘라서 읽는다.
function toMs(stamp) {
  if (!stamp) return 0;
  const ms = Date.parse(String(stamp).replace(/(\.\d{3})\d+/, '$1'));
  return Number.isFinite(ms) ? ms : 0;
}

export class Sync {
  // remote: 인터넷 저장소와 말하는 부분 (remote-supabase.js), explain: 오류를 사람 말로 바꾸는 함수
  constructor(remote, explain) {
    this.remote = remote;
    this.explain = explain || ((err) => String(err && err.message ? err.message : err));
    // 상태: idle(다 올라감), syncing(하는 중), offline(인터넷 없음), error(오류)
    this.status = { state: 'idle', at: null, error: '', lookupError: '' };
    this.listeners = new Set();
    this.running = false;
    this.again = false;
    this.timer = 0;
    this.catalogCheckedAt = 0;
    this.started = false;
    this.lookingUp = new Set();
    this.lookupRestUntil = 0;
  }

  onStatus(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _set(patch) {
    this.status = { ...this.status, ...patch };
    for (const fn of this.listeners) {
      try { fn(this.status); } catch (err) { console.error(err); }
    }
  }

  // 어플이 켜질 때 한 번 부른다: 언제 동기화할지 정해 둔다
  start() {
    if (this.started) return;
    this.started = true;
    // 이 기기에서 값이 바뀌면 조금 뒤에 올린다
    store.subscribe((kinds) => { if (kinds.has('local')) this.schedule(AFTER_CHANGE_MS); });
    // 인터넷이 다시 연결되면 바로
    window.addEventListener('online', () => this.run());
    window.addEventListener('offline', () => this._set({ state: 'offline' }));
    // 어플 화면으로 돌아오면 바로
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.run(); });
    // 켜 둔 동안에는 가끔
    setInterval(() => { if (!document.hidden) this.run(); }, EVERY_MS);
  }

  schedule(ms) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.run(), ms);
  }

  // 동기화 한 번. force면 책 목록도 꼭 다시 확인한다
  async run(force = false) {
    const owner = store.getOwner();
    if (!owner) return false;
    if (this.running) {
      // 이미 하는 중이면 끝난 뒤에 한 번 더 한다
      this.again = true;
      return false;
    }
    if (navigator.onLine === false) {
      this._set({ state: 'offline' });
      return false;
    }
    this.running = true;
    this._set({ state: 'syncing' });
    let ok = false;
    try {
      // ① 올리기
      for (const table of TABLES) {
        const rows = store.dirtyRows(table);
        if (!rows.length) continue;
        await this.remote.push(table, rows.map((row) => store.toRemote(table, row, owner.id)));
        await store.markPushed(table, rows);
      }
      // ② 받아 오기
      for (const table of TABLES) {
        const cursor = store.getCursor(table);
        const cursorMs = toMs(cursor);
        const since = cursorMs ? new Date(cursorMs - OVERLAP_MS).toISOString() : '';
        const rows = await this.remote.pull(table, since);
        if (!rows.length) continue;
        await store.applyRemote(table, rows);
        let newest = cursor;
        for (const row of rows) {
          if (toMs(row.updated_at) > toMs(newest)) newest = row.updated_at;
        }
        if (newest !== cursor) await store.setCursor(table, newest);
      }
      ok = true;
      this._set({ state: 'idle', at: new Date(), error: '' });
    } catch (err) {
      console.error('동기화 실패', err);
      const text = this.explain(err);
      this._set(/인터넷/.test(text) ? { state: 'offline', error: '' } : { state: 'error', error: text });
    }
    this.running = false;

    if (ok) {
      // 책 목록과 책 정보 채우기는 기록 동기화가 끝난 뒤에 따로 한다 (실패해도 기록에는 영향이 없다)
      if (force || Date.now() - this.catalogCheckedAt > CATALOG_EVERY_MS) await this.refreshCatalog();
      // '지금 맞추기'를 눌렀으면 쉬는 시간을 기다리지 않고 책 조회도 바로 다시 해 본다
      if (force) this.lookupRestUntil = 0;
      this.lookupPending();
    }
    if (this.again) {
      this.again = false;
      this.schedule(300);
    }
    return ok;
  }

  // 인터넷 저장소의 책 목록이 이 기기 것보다 새것이면 받아 온다
  async refreshCatalog() {
    try {
      const metas = await this.remote.catalogMeta();
      this.catalogCheckedAt = Date.now();
      for (const meta of metas) {
        const mine = await store.getCatalogMeta(meta.kind);
        if (mine && mine.updated_at === meta.updated_at && store.catalog.kinds[meta.kind]) continue;
        const text = await this.remote.getCatalog(meta.kind);
        if (!text) continue;
        await store.setCatalog(meta.kind, JSON.parse(text), meta);
      }
      // 목록을 확인했다는 것을 화면에도 알린다 ("목록이 아직 없어요" 안내를 띄울지 정하려고)
      this._set({});
      return true;
    } catch (err) {
      console.error('책 목록 받기 실패', err);
      return false;
    }
  }

  // 책 목록 파일을 올린다 (설정 화면에서 파일을 골랐을 때)
  // 돌려주는 값: { kind, count }
  async uploadCatalog(text, onProgress) {
    const owner = store.getOwner();
    if (!owner) throw new Error('로그인이 필요해요.');
    let data;
    try { data = JSON.parse(text); } catch (err) { throw new Error('목록 파일을 읽을 수 없어요. catalog.json 파일이 맞는지 확인해 주세요.'); }
    return this.uploadCatalogData(data, onProgress, text);
  }

  // 목록 자료를 올린다 (엑셀에서 읽어 만든 목록은 여기로 바로 온다). text: 이미 글로 바꿔 둔 것이 있으면 그것을 쓴다
  // 돌려주는 값: { kind, count }
  async uploadCatalogData(data, onProgress, text) {
    const owner = store.getOwner();
    if (!owner) throw new Error('로그인이 필요해요.');
    if (!data || !Array.isArray(data.books) || !data.books.length || !Array.isArray(data.books[0])) {
      throw new Error('목록 파일의 모양이 달라요. 책이 한 권도 없거나 목록 파일이 아니에요.');
    }
    const kind = data.kind === 'en' ? 'en' : 'ko';
    const info = { count: data.books.length, made: data.made || '' };
    await this.remote.putCatalog(kind, text || JSON.stringify(data), info, owner.id, onProgress);
    // 올린 뒤의 고친 시각을 받아 와서 이 기기에도 같은 목록으로 적어 둔다
    const metas = await this.remote.catalogMeta();
    const meta = metas.find((m) => m.kind === kind) || null;
    await store.setCatalog(kind, data, meta);
    return { kind, count: info.count };
  }

  // 책 한 권을 조회해서 정보를 채운다. 돌려주는 값: 채워진 책, 못 찾았으면 null
  async lookupBook(key) {
    const book = store.getBook(key);
    if (!book || !book.isbn || this.lookingUp.has(key)) return null;
    this.lookingUp.add(key);
    try {
      const info = await this.remote.lookup(book.isbn);
      if (info && info.found) {
        this._set({ lookupError: '' });
        return store.applyLookup(key, info);
      }
      if (info && info.retry) {
        // 조회 서비스 쪽 문제(키가 없거나 응답 오류)면 '못 찾음'으로 적지 않고 나중에 다시 해 본다
        this.lookupRestUntil = Date.now() + LOOKUP_REST_MS;
        this._set({ lookupError: info.detail || '조회 서비스가 응답하지 않아요' });
        return null;
      }
      this._set({ lookupError: '' });
      store.markLookupMissed(key);
      return null;
    } catch (err) {
      // 인터넷이 없거나 조회 프로그램이 아직 없으면 그대로 두고 다음에 다시 해 본다
      const text = this.explain(err);
      const offline = /인터넷/.test(text);
      if (!offline) this.lookupRestUntil = Date.now() + LOOKUP_REST_MS;
      this._set({ lookupError: offline ? '' : text });
      return null;
    } finally {
      this.lookingUp.delete(key);
    }
  }

  // 아직 정보를 못 채운 책들을 조금씩 조회한다
  async lookupPending() {
    if (Date.now() < this.lookupRestUntil) return;
    const waiting = store.booksNeedingLookup().slice(0, LOOKUPS_PER_RUN);
    for (const book of waiting) await this.lookupBook(book.key);
  }
}
