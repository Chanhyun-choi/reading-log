// 어디서 열었는지 알아내는 부분
// 카카오톡 같은 앱 안인지, 홈 화면 어플인지, 일반 브라우저인지에 따라 안내가 달라진다.

const ua = navigator.userAgent;

export const isIOS = /iPhone|iPad|iPod/i.test(ua);

// 링크를 누르면 자기 앱 안에서 열어 버리는 앱들
function detectInApp() {
  const apps = [
    [/KAKAOTALK/i, '카카오톡'],
    [/NAVER\(inapp/i, '네이버 앱'],
    [/DaumApps/i, '다음 앱'],
    [/Instagram/i, '인스타그램'],
    [/FBAN|FBAV|FB_IAB/i, '페이스북'],
    [/\bLine\//i, '라인'],
  ];
  for (const [pattern, name] of apps) if (pattern.test(ua)) return name;
  return '';
}

function browserName() {
  if (/CriOS|Chrome\//i.test(ua) && !/Edg|SamsungBrowser/i.test(ua)) return '크롬';
  if (/SamsungBrowser/i.test(ua)) return '삼성 인터넷';
  if (/FxiOS|Firefox/i.test(ua)) return '파이어폭스';
  if (/EdgiOS|Edg\//i.test(ua)) return '엣지';
  if (/Safari/i.test(ua)) return '사파리';
  return '';
}

// 앱 안에서 열렸으면 그 앱 이름, 아니면 빈 글자
export const inApp = detectInApp();

// 홈 화면 어플(주소 막대 없는 방식)로 열었는지
export const standalone =
  window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

// 사람이 읽을 수 있는 "여는 방식" 이름
export const modeText = inApp
  ? inApp + ' 안 브라우저'
  : standalone
    ? '홈 화면 어플'
    : '브라우저' + (browserName() ? '(' + browserName() + ')' : '');

// 앱 안에서 빠져나가 열 브라우저 이름
export const outName = isIOS ? '사파리' : '기본 브라우저';

// 카카오톡에게 "이 주소를 바깥 브라우저로 열어 줘"라고 부탁한다
// (카카오가 공식으로 보장하는 기능은 아니다. 와이프 아이폰에서는 잘 넘어가는 것을 확인했다)
export function openOutside() {
  location.href = 'kakaotalk://web/openExternal?url=' + encodeURIComponent(location.href);
}

// 글을 복사한다. 됐으면 true
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (err) {
    // 복사 기능이 막힌 브라우저에서는 옛 방식으로 한 번 더 시도한다
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (again) { ok = false; }
    area.remove();
    return ok;
  }
}
