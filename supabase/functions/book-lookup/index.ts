// 목록에 없는 책을 바코드 번호(ISBN)로 찾아 주는 중계 프로그램 (Supabase Edge Function)
//
// 왜 필요한가: 카카오 책 검색을 쓰려면 비밀 키가 있어야 하는데, 어플(공개된 코드)에 키를 넣으면 누구나 볼 수 있다.
// 그래서 키는 Supabase의 비밀값(KAKAO_REST_KEY)에만 넣어 두고, 어플은 이 프로그램에게 "이 번호 찾아 줘"라고 부탁한다.
//
// 순서: ① 부탁한 사람이 로그인한 가족 계정인지 확인 ② 카카오 책 검색 ③ 없으면 Open Library(외국 책)
// 돌려주는 값: { found: true, source, title, author, publisher, cover } 또는 { found: false }

const KAKAO_KEY = Deno.env.get('KAKAO_REST_KEY') ?? '';
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';

// 어플이 공개 키를 같이 보내지 않았을 때 대신 쓸 공개 키를 Supabase가 넣어 준 값에서 찾는다
function spareKey() {
  try {
    const keys = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') ?? '{}');
    const first = Object.values(keys)[0];
    if (typeof first === 'string') return first;
  } catch (_err) {
    // 값이 없거나 모양이 다르면 아래의 옛 이름을 쓴다
  }
  return Deno.env.get('SUPABASE_ANON_KEY') ?? '';
}

// 어플(다른 주소의 웹 페이지)에서 부를 수 있게 허용하는 머리말
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}

// 부탁한 사람이 로그인한 사람인지 Supabase에 물어본다 (로그인 증표가 진짜인지 확인)
async function isLoggedIn(req: Request) {
  const auth = req.headers.get('Authorization') ?? '';
  if (!auth.startsWith('Bearer ')) return false;
  const apikey = req.headers.get('apikey') ?? spareKey();
  const res = await fetch(SUPABASE_URL + '/auth/v1/user', { headers: { Authorization: auth, apikey } });
  return res.ok;
}

// 카카오 책 검색. 찾으면 책 정보, 없으면 null, 카카오 쪽에 문제가 있으면 { error }
async function fromKakao(isbn: string) {
  if (!KAKAO_KEY) return { error: 'KAKAO_REST_KEY 비밀값이 없어요' };
  const res = await fetch('https://dapi.kakao.com/v3/search/book?target=isbn&query=' + isbn, {
    headers: { Authorization: 'KakaoAK ' + KAKAO_KEY },
  });
  if (!res.ok) return { error: '카카오 응답 ' + res.status };
  const data = await res.json();
  const docs = Array.isArray(data.documents) ? data.documents : [];
  // 카카오는 번호를 "10자리 13자리"로 같이 준다. 13자리가 같은 것을 먼저 고른다
  const doc = docs.find((d: any) => String(d.isbn ?? '').split(' ').includes(isbn)) ?? docs[0];
  if (!doc) return null;
  return {
    found: true,
    source: 'kakao',
    title: String(doc.title ?? ''),
    author: (Array.isArray(doc.authors) ? doc.authors : []).join(', '),
    publisher: String(doc.publisher ?? ''),
    cover: String(doc.thumbnail ?? '').replace(/^http:/, 'https:'),
  };
}

// Open Library (외국 책 보조). 찾으면 책 정보, 없으면 null
async function fromOpenLibrary(isbn: string) {
  const res = await fetch('https://openlibrary.org/api/books?bibkeys=ISBN:' + isbn + '&format=json&jscmd=data', {
    headers: { 'User-Agent': 'reading-log-app' },
  });
  if (!res.ok) return null;
  const data = await res.json();
  const doc = data['ISBN:' + isbn];
  if (!doc || !doc.title) return null;
  return {
    found: true,
    source: 'openlibrary',
    title: String(doc.title),
    author: (Array.isArray(doc.authors) ? doc.authors : []).map((a: any) => a.name).filter(Boolean).join(', '),
    publisher: (Array.isArray(doc.publishers) ? doc.publishers : []).map((p: any) => p.name).filter(Boolean)[0] ?? '',
    cover: String((doc.cover && (doc.cover.medium || doc.cover.small)) ?? ''),
  };
}

export async function handle(req: Request) {
  // 브라우저가 본 요청 전에 보내는 확인 요청
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST 요청만 받아요' }, 405);

  if (!(await isLoggedIn(req))) return json({ error: '로그인이 필요해요' }, 401);

  let isbn = '';
  try {
    isbn = String((await req.json()).isbn ?? '');
  } catch (_err) {
    isbn = '';
  }
  // 책 바코드(978 또는 979로 시작하는 13자리)만 받는다
  if (!/^97[89]\d{10}$/.test(isbn)) return json({ error: '책 바코드 번호가 아니에요' }, 400);

  let kakao: any = null;
  try {
    kakao = await fromKakao(isbn);
  } catch (err) {
    kakao = { error: '카카오에 연결하지 못했어요: ' + String(err) };
  }
  if (kakao && kakao.found) return json(kakao);

  let other: any = null;
  try {
    other = await fromOpenLibrary(isbn);
  } catch (_err) {
    other = null;
  }
  if (other) return json(other);

  // 카카오 쪽 문제(키 없음, 응답 오류)로 못 찾은 것이면 '나중에 다시 해 보라'고 알린다
  if (kakao && kakao.error) return json({ found: false, retry: true, detail: kakao.error });
  return json({ found: false });
}

Deno.serve(handle);
