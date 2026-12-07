// 인터넷 저장소(Supabase)와 말을 주고받는 부분
// 어플의 다른 부분은 Supabase를 직접 부르지 않고 여기 있는 remote만 쓴다.
// vendor/supabase/supabase.js가 먼저 불려서 window.supabase가 있어야 한다.

import { SUPABASE_URL, SUPABASE_KEY, LOOKUP_FUNCTION } from './config.js';

const client = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: {
    persistSession: true,       // 로그인 상태를 폰에 기억한다 (다음에 열 때 다시 로그인하지 않게)
    autoRefreshToken: true,     // 로그인 증표가 만료되기 전에 알아서 새로 받는다
    detectSessionInUrl: false,
  },
});

// 한 번에 받아 오는 줄 수 (Supabase는 한 번에 1000줄까지만 주므로 그보다 작게 끊어 받는다)
const PAGE = 500;
// 한 번에 올리는 줄 수
const BATCH = 200;
// 표마다: 줄을 구분하는 칸들 (같은 칸 값이 이미 있으면 덮어쓴다)
const CONFLICT = {
  books: 'owner_id,key',
  reads: 'owner_id,id',
  day_times: 'owner_id,day,category',
  settings: 'owner_id',
};
// 표마다: 받아 올 때 순서를 고정하는 칸들
const ORDER = {
  books: ['key'],
  reads: ['id'],
  day_times: ['day', 'category'],
  settings: [],
};
// 책 목록 파일을 나눠 올릴 때 한 조각의 글자 수 (한 번에 너무 큰 요청은 막힐 수 있다)
const CHUNK = 200000;

// 오류를 사람이 읽을 말로 바꾼다
export function explainError(err) {
  const text = String((err && (err.message || err.error_description || err.msg)) || err || '');
  const code = (err && err.code) || '';
  const name = (err && err.name) || '';
  // 책 조회 프로그램(Edge Function)을 부르다 난 오류
  if (name.startsWith('Functions')) {
    if (navigator.onLine === false) return '인터넷에 연결되지 않았어요.';
    const status = err.context && err.context.status;
    if (name !== 'FunctionsHttpError' || status === 404) {
      return '책 조회 프로그램(book-lookup)에 연결하지 못했어요. Supabase에 만들어 두었는지 확인해 주세요.';
    }
    if (status === 401) return '책 조회 프로그램이 로그인을 확인하지 못했어요.';
    return '책 조회 프로그램이 오류를 냈어요 (' + status + ').';
  }
  if (/Failed to fetch|NetworkError|Load failed|network/i.test(text) || (err && err.name === 'AuthRetryableFetchError')) {
    return '인터넷에 연결되지 않았어요.';
  }
  if (/Invalid login credentials/i.test(text)) return '이메일이나 비밀번호가 맞지 않아요.';
  if (/Email not confirmed/i.test(text)) return '계정 확인이 끝나지 않았어요. 계정을 만들 때 Auto Confirm User를 켜야 해요.';
  if (code === 'PGRST205' || /Could not find the table/i.test(text)) return '저장 구조가 아직 없어요. Supabase에서 설정 문장을 실행했는지 확인해 주세요.';
  if (code === '42501' || /permission denied|row-level security/i.test(text)) return '이 계정으로는 읽고 쓸 수 없어요. 설정 문장을 다시 실행해 주세요.';
  if (/JWT|token/i.test(text) && /expired|invalid/i.test(text)) return '로그인이 풀렸어요. 다시 로그인해 주세요.';
  return text || '알 수 없는 오류';
}

function toOwner(session) {
  return session && session.user ? { id: session.user.id, email: session.user.email || '' } : null;
}

// 글이 깨지지 않게(이모지 같은 두 칸짜리 글자의 가운데를 자르지 않게) 조각으로 나눈다
function splitText(text, size) {
  const parts = [];
  let at = 0;
  while (at < text.length) {
    let end = Math.min(text.length, at + size);
    const code = text.charCodeAt(end - 1);
    if (end < text.length && code >= 0xd800 && code <= 0xdbff) end -= 1;
    parts.push(text.slice(at, end));
    at = end;
  }
  return parts.length ? parts : [''];
}

export const remote = {
  // 지금 로그인돼 있는 계정 (없으면 null)
  async getOwner() {
    const { data, error } = await client.auth.getSession();
    if (error) throw error;
    return toOwner(data.session);
  },

  async signIn(email, password) {
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error) throw error;
    return toOwner(data.session);
  },

  async signOut() {
    // 인터넷이 끊겨 있어도 이 폰에서는 로그아웃되게 한다
    await client.auth.signOut({ scope: 'local' });
  },

  // 로그인 상태가 바뀌면 알려 준다 (다른 탭에서 로그아웃했거나, 로그인이 만료됐을 때)
  onAuthChange(callback) {
    client.auth.onAuthStateChange((event, session) => {
      // 이 알림 안에서 바로 다른 요청을 보내면 엉킬 수 있어서 한 박자 늦춘다
      setTimeout(() => callback(event, toOwner(session)), 0);
    });
  },

  // since 이후에 바뀐 줄을 모두 받아 온다
  async pull(table, since) {
    const rows = [];
    for (let from = 0; ; from += PAGE) {
      let query = client.from(table).select('*');
      if (since) query = query.gt('updated_at', since);
      query = query.order('updated_at', { ascending: true });
      for (const column of ORDER[table]) query = query.order(column, { ascending: true });
      const { data, error } = await query.range(from, from + PAGE - 1);
      if (error) throw error;
      rows.push(...data);
      if (data.length < PAGE) break;
    }
    return rows;
  },

  // 줄들을 올린다 (이미 있는 줄은 덮어쓴다)
  async push(table, rows) {
    for (let i = 0; i < rows.length; i += BATCH) {
      const { error } = await client.from(table).upsert(rows.slice(i, i + BATCH), { onConflict: CONFLICT[table] });
      if (error) throw error;
    }
  },

  // 올라가 있는 책 목록의 종류와 고친 시각 (내용은 빼고)
  async catalogMeta() {
    const { data, error } = await client.from('catalogs').select('kind, parts, count, made, updated_at').eq('part', 0);
    if (error) throw error;
    return data;
  },

  // 책 목록 내용을 받아 온다 (나눠 올린 조각을 이어 붙인다)
  async getCatalog(kind) {
    const { data, error } = await client.from('catalogs').select('part, parts, body').eq('kind', kind).order('part', { ascending: true });
    if (error) throw error;
    if (!data.length) return null;
    const parts = data[0].parts;
    const mine = data.filter((row) => row.part < parts);
    if (mine.length !== parts) throw new Error('책 목록이 아직 다 올라오지 않았어요.');
    return mine.map((row) => row.body).join('');
  },

  // 책 목록을 올린다. onProgress(올린 조각 수, 전체 조각 수)
  async putCatalog(kind, text, info, ownerId, onProgress) {
    const parts = splitText(text, CHUNK);
    for (let i = 0; i < parts.length; i++) {
      const row = { owner_id: ownerId, kind, part: i, parts: parts.length, body: parts[i], count: info.count, made: info.made };
      const { error } = await client.from('catalogs').upsert(row, { onConflict: 'owner_id,kind,part' });
      if (error) throw error;
      if (onProgress) onProgress(i + 1, parts.length);
    }
    // 전보다 조각 수가 줄었으면 남은 옛 조각을 지운다
    const { error } = await client.from('catalogs').delete().eq('kind', kind).gte('part', parts.length);
    if (error) throw error;
  },

  // 목록에 없는 책을 바코드 번호로 찾아 달라고 중계 프로그램에 부탁한다
  async lookup(isbn) {
    const { data, error } = await client.functions.invoke(LOOKUP_FUNCTION, { body: { isbn } });
    if (error) throw error;
    return data;
  },
};
