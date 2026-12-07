// 어플이 쓰는 인터넷 저장소(Supabase) 주소와 공개 키
// 이 두 값은 공개해도 되는 값이다. 로그인한 사람만 자기 기록을 읽고 쓰도록 저장소 쪽에서 막아 두었다.
// (비밀 키와 데이터베이스 비밀번호는 여기에 절대 넣지 않는다)

const PUBLIC_URL = 'https://raxnartjhwphpgfjbpqe.supabase.co';
const PUBLIC_KEY = 'sb_publishable_kRrNpHs-UDzRC9eBSMaRBg_xzHMNtBs';

// 만드는 사람의 컴퓨터(localhost)에서 시험할 때만 가짜 저장소 주소로 바꿔 쓸 수 있게 한다.
// 실제 주소(깃허브 페이지)에서는 이 부분이 동작하지 않는다.
const isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
const devUrl = isLocal ? localStorage.getItem('dev.supabaseUrl') : '';

export const SUPABASE_URL = devUrl || PUBLIC_URL;
export const SUPABASE_KEY = PUBLIC_KEY;

// 목록에 없는 책을 찾아 주는 중계 프로그램의 이름 (Supabase Edge Function)
export const LOOKUP_FUNCTION = 'book-lookup';

// 분류: 이름, 색, 하루 목표 시간(분)의 처음 값
export const CATEGORIES = [
  { key: 'ko', name: '한글책', color: '#257DE0', goal: 60 },
  { key: 'en', name: '영어책', color: '#F47230', goal: 15 },
  { key: 'listen', name: '집중듣기', color: '#00B894', goal: 30 },
];

// 고를 수 있는 단계 (JK는 한글책, J는 영어책)
export const LEVELS = {
  ko: ['JK1', 'JK2', 'JK3', 'JK4', 'JK5', 'JK6', 'JK7', 'JK8', 'JK9', 'JK10'],
  en: ['J1', 'J2', 'J3', 'J4', 'J5', 'J6', 'J7', 'J8', 'J9', 'J10'],
};
