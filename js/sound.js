// 찍혔을 때 나는 삑 소리
// 아이폰은 사람이 화면을 누른 순간에만 소리를 낼 준비를 할 수 있다.
// 그래서 "책 조회"를 누를 때 unlock()을 한 번 불러 두고, 그 뒤로는 beep()만 부른다.

const SOUND_KEY = 'scan.sound';   // 소리를 껐는지 기억해 두는 이름 ('off'면 꺼짐)

let enabled = true;
try { enabled = localStorage.getItem(SOUND_KEY) !== 'off'; } catch (err) { /* 저장소를 못 쓰면 켠 채로 둔다 */ }

let player = null;   // 소리 파일 재생기
let audio = null;    // 효과음 장치 (재생기가 안 될 때 쓰는 예비)

export function isSoundOn() {
  return enabled;
}

export function setSoundOn(on) {
  enabled = on;
  try { localStorage.setItem(SOUND_KEY, on ? 'on' : 'off'); } catch (err) { /* 기억 못 해도 동작에는 문제없다 */ }
}

// 삑 소리를 소리 파일(WAV)로 직접 만들어 낸다.
// 아이폰은 효과음 방식 소리는 무음 스위치에 막고, 소리 파일을 재생기로 트는 방식은 미디어 소리로 취급한다.
function makeBeepSound() {
  const rate = 44100;                       // 1초를 몇 조각으로 나눌지
  const seconds = 0.16;
  const count = Math.floor(rate * seconds);
  const bytes = new Uint8Array(44 + count * 2);
  const view = new DataView(bytes.buffer);
  const text = (at, word) => { for (let i = 0; i < word.length; i++) bytes[at + i] = word.charCodeAt(i); };
  // 파일 머리말: "이건 WAV 소리 파일이고, 한 줄짜리(모노) 16비트 소리다"
  text(0, 'RIFF'); view.setUint32(4, 36 + count * 2, true); text(8, 'WAVE');
  text(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, count * 2, true);
  // 소리 본문: 1320Hz 음을, 시작은 빠르게 키우고 끝은 부드럽게 줄인다 (툭툭 끊기는 잡음 방지)
  for (let i = 0; i < count; i++) {
    const t = i / rate;
    const fade = Math.min(1, t / 0.006) * Math.min(1, (seconds - t) / 0.06);
    view.setInt16(44 + i * 2, Math.round(Math.sin(2 * Math.PI * 1320 * t) * fade * 0.7 * 32767), true);
  }
  // 재생기가 읽을 수 있게 글자 형태(base64)의 주소로 바꾼다
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
  return 'data:audio/wav;base64,' + btoa(binary);
}

// 손으로 누른 순간에 불러서 소리 낼 준비를 한다. sample이 true면 실제로 한 번 들려준다.
export function unlockSound(sample = false) {
  try {
    if (navigator.audioSession) navigator.audioSession.type = 'playback';
  } catch (err) { /* 지원하지 않으면 그냥 둔다 */ }

  // 1) 소리 파일 재생기: 누른 순간 한 번 틀어 두면, 그 뒤로는 손을 안 대도 틀 수 있다
  if (!player) {
    player = new Audio(makeBeepSound());
    player.preload = 'auto';
    player.setAttribute('playsinline', '');
  }
  if (enabled && sample) {
    player.muted = false;
    try { player.currentTime = 0; } catch (err) { /* 아직 준비 전이면 넘어간다 */ }
    const playing = player.play();
    if (playing && playing.catch) playing.catch(() => {});
  } else {
    // 소리 없이 틀었다 멈춰서 준비만 해 둔다
    player.muted = true;
    const playing = player.play();
    if (playing && playing.then) {
      playing.then(() => { player.pause(); player.muted = false; }).catch(() => { player.muted = false; });
    }
  }

  // 2) 효과음 방식 (재생기가 안 될 때 쓰는 예비)
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return;
  if (!audio) audio = new AudioCtx();
  if (audio.state === 'suspended') audio.resume().catch(() => {});
}

// 삑 소리를 낸다
export function beep() {
  if (!enabled) return;
  if (player) {
    player.muted = false;
    try { player.currentTime = 0; } catch (err) { /* 넘어간다 */ }
    const playing = player.play();
    // 재생기가 거절하면 효과음 방식으로 낸다
    if (playing && playing.catch) playing.catch(() => beepByEffect());
    return;
  }
  beepByEffect();
}

function beepByEffect() {
  if (!audio) return;
  const now = audio.currentTime;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = 'sine';
  osc.frequency.value = 1320;
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.4, now + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
  osc.connect(gain);
  gain.connect(audio.destination);
  osc.start(now);
  osc.stop(now + 0.16);
}
