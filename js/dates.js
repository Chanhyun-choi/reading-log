// 날짜 다루기
// 어플 안에서 하루는 '2026-12-07' 같은 글자로 다룬다 (폰의 시간대 기준).

const WEEKDAYS = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];

function pad(n) {
  return String(n).padStart(2, '0');
}

// 날짜 객체를 '2026-12-07' 글자로
export function toDay(date) {
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
}

// '2026-12-07' 글자를 날짜 객체로 (그날 정오로 잡아서 시간대 때문에 하루가 밀리지 않게 한다)
export function fromDay(day) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
}

export function today() {
  return toDay(new Date());
}

// 며칠 앞이나 뒤의 날
export function shiftDay(day, amount) {
  const date = fromDay(day);
  date.setDate(date.getDate() + amount);
  return toDay(date);
}

// 두 날 사이가 며칠인지 (b가 뒤면 양수)
export function daysBetween(a, b) {
  return Math.round((fromDay(b) - fromDay(a)) / 86400000);
}

// '12월 7일 월요일'
export function formatDay(day) {
  const date = fromDay(day);
  return (date.getMonth() + 1) + '월 ' + date.getDate() + '일 ' + WEEKDAYS[date.getDay()];
}

// 오늘과 견주어 부르는 이름: 오늘, 어제, 그저께, 5일 전, 2025년
export function relativeDay(day) {
  const gap = daysBetween(day, today());
  if (gap === 0) return '오늘';
  if (gap === 1) return '어제';
  if (gap === 2) return '그저께';
  if (gap > 2 && gap < 31) return gap + '일 전';
  if (gap < 0) return '아직 오지 않은 날';
  return fromDay(day).getFullYear() + '년';
}

// '오후 9:12' 같은 시각
export function formatClock(date) {
  const h = date.getHours();
  const half = h < 12 ? '오전' : '오후';
  const hour = h % 12 === 0 ? 12 : h % 12;
  return half + ' ' + hour + ':' + pad(date.getMinutes());
}

// ───────── 기간 (달력과 통계에서 쓴다) ─────────

// 그 달의 첫날
export function monthStart(day) {
  return day.slice(0, 8) + '01';
}

// 그 달의 마지막 날
export function monthEnd(day) {
  const date = fromDay(monthStart(day));
  date.setMonth(date.getMonth() + 1);
  date.setDate(0);
  return toDay(date);
}

// 몇 달 앞이나 뒤의 첫날
export function shiftMonth(day, amount) {
  const date = fromDay(monthStart(day));
  date.setMonth(date.getMonth() + amount);
  return toDay(date);
}

// 그 주의 첫날 (일요일부터 센다. 달력 화면과 같다)
export function weekStart(day) {
  return shiftDay(day, -fromDay(day).getDay());
}

// 그 해의 첫날
export function yearStart(day) {
  return day.slice(0, 4) + '-01-01';
}

// '2026년 12월'
export function formatMonth(day) {
  return Number(day.slice(0, 4)) + '년 ' + Number(day.slice(5, 7)) + '월';
}

// 무슨 요일인지 (0 일요일 ~ 6 토요일)
export function weekdayOf(day) {
  return fromDay(day).getDay();
}

// '4시간 40분', '35분'
export function formatMinutes(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return m + '분';
  return m ? h + '시간 ' + m + '분' : h + '시간';
}
