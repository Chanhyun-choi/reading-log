// 책 번호(ISBN) 다루기
// 책 뒤표지 바코드는 13자리 숫자이고 978 또는 979로 시작한다.

// 13자리 바코드의 마지막 자리(검증 숫자)가 맞는지 계산해 본다.
// 카메라가 숫자를 하나라도 잘못 읽으면 이 계산이 틀리므로 틀린 번호를 걸러낼 수 있다.
export function hasValidCheckDigit(code) {
  if (!/^\d{13}$/.test(code)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    // 홀수 번째 자리는 그대로, 짝수 번째 자리는 3을 곱해 더한다
    sum += Number(code[i]) * (i % 2 === 0 ? 1 : 3);
  }
  const check = (10 - (sum % 10)) % 10;
  return check === Number(code[12]);
}

// 책 바코드가 맞는지: 13자리, 978/979로 시작, 검증 숫자 일치
export function isBookBarcode(code) {
  return /^97[89]\d{10}$/.test(code) && hasValidCheckDigit(code);
}

// 책에 인쇄된 모양(9 788984 886667)처럼 띄어 써서 눈으로 대조하기 쉽게 한다
export function formatLikePrinted(code) {
  if (!/^\d{13}$/.test(code)) return code;
  return code[0] + ' ' + code.slice(1, 7) + ' ' + code.slice(7);
}
