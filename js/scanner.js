// 카메라를 켜고 바코드를 계속 읽어 주는 부분
// 화면(app.js)은 이 파일에 "카메라 켜", "꺼"만 말하고, 책 번호가 확정되면 알림을 받는다.

import { isBookBarcode } from './isbn.js';

// 해석에 넘기는 사진의 최대 가로 크기(픽셀). 크면 정확하지만 느려진다.
const MAX_DECODE_WIDTH = 1200;
// 같은 번호가 이 시간 안에 이만큼 읽혀야 확정한다 (한 번 읽힌 걸로는 믿지 않는다)
const CONFIRM_COUNT = 2;
const CONFIRM_WINDOW_MS = 800;
// 방금 찍은 책을 다시 세려면 이만큼 화면에서 사라져 있어야 한다
const ABSENT_MS = 1200;
// 찍힌 뒤에도 같은 책을 이만큼 계속 비추고 있을 때에만 "방금 찍은 책" 안내를 띄운다
// (찍히자마자 안내가 바뀌면 찍혔다는 표시가 가려진다)
const DUPLICATE_HINT_MS = 1500;

// 읽힌 번호를 걸러서 "새로 찍힌 책"만 골라내는 부분
export class ReadFilter {
  constructor() {
    this.sightings = [];      // 최근에 읽힌 번호와 시각
    this.lastAccepted = '';   // 마지막으로 확정한 번호
    this.lastSeenAt = 0;      // 그 번호가 마지막으로 보인 시각
    this.acceptedAt = 0;      // 그 번호를 확정한 시각
    this.toldDuplicate = false;
  }

  // 사진 한 장을 해석할 때마다 부른다.
  // 돌려주는 값: { accepted: 확정된 번호 또는 '', duplicate: 방금 찍은 책을 또 비추는 중인지 }
  push(code, now) {
    // 오래된 기록은 버린다
    this.sightings = this.sightings.filter((s) => now - s.at <= CONFIRM_WINDOW_MS);
    if (!code) return { accepted: '', duplicate: false };

    this.sightings.push({ code, at: now });

    // 방금 찍은 책이 아직 화면에 있으면 다시 세지 않는다
    if (code === this.lastAccepted && now - this.lastSeenAt < ABSENT_MS) {
      this.lastSeenAt = now;
      // 찍힌 지 얼마 안 됐으면 아직 책을 치우는 중이니 아무 말도 하지 않는다
      const lingering = now - this.acceptedAt >= DUPLICATE_HINT_MS;
      const first = lingering && !this.toldDuplicate;
      if (first) this.toldDuplicate = true;
      return { accepted: '', duplicate: first };
    }

    // 같은 번호가 충분히 여러 번 읽혔는지 센다
    const seen = this.sightings.filter((s) => s.code === code).length;
    if (seen < CONFIRM_COUNT) return { accepted: '', duplicate: false };

    this.lastAccepted = code;
    this.lastSeenAt = now;
    this.acceptedAt = now;
    this.toldDuplicate = false;
    this.sightings = [];
    return { accepted: code, duplicate: false };
  }
}

export class BarcodeScanner {
  // video: 카메라 영상을 보여 줄 화면 요소
  // getRegion: 화면에서 바코드를 찾을 영역(네모 주변)을 알려 주는 함수
  // onAccept(번호, { px 바코드 가로 길이 }): 책 번호가 확정됐을 때
  // onDuplicate(): 방금 찍은 책을 계속 비추고 있을 때 (한 번만 알림)
  // onNotBook(번호): 책이 아닌 바코드가 읽혔을 때
  constructor({ video, getRegion, onAccept, onDuplicate, onNotBook }) {
    this.video = video;
    this.getRegion = getRegion;
    this.onAccept = onAccept;
    this.onDuplicate = onDuplicate || (() => {});
    this.onNotBook = onNotBook || (() => {});

    this.filter = new ReadFilter();
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.running = false;
    this.paused = false;     // 기록 화면을 보는 동안은 읽기를 잠깐 멈춘다
    this.busy = false;
    this.stream = null;
    this.track = null;
    this.frameId = 0;
    this.decodeTimes = [];   // 해석 속도를 재려고 최근 해석 시각을 모아 둔다
    this.workerError = '';
    this.lastError = '';     // 사진 해석 중에 난 마지막 오류 (시험 결과에 같이 적는다)
    this.grabShrink = 1;     // 방금 뜬 사진을 얼마나 줄였는지
    this.sentShrink = 1;     // 해석 중인 사진을 얼마나 줄였는지

    // 해석 일꾼을 띄우고, 준비가 끝나면 알려 주는 약속을 만들어 둔다
    this.worker = new Worker(new URL('./scan-worker.js', import.meta.url));
    this.ready = new Promise((resolve, reject) => {
      this.worker.addEventListener('message', (event) => {
        const msg = event.data;
        if (msg.type === 'ready') resolve();
        else if (msg.type === 'error') { this.workerError = msg.message; reject(new Error(msg.message)); }
        else if (msg.type === 'result') this._onResult(msg);
      });
      this.worker.addEventListener('error', (event) => {
        this.workerError = event.message || '해석 프로그램을 불러오지 못했어요';
        reject(new Error(this.workerError));
      });
    });
    // 준비 실패는 start()에서 다시 확인하므로 여기서는 조용히 넘긴다
    this.ready.catch(() => {});
  }

  // 카메라를 켠다. deviceId를 주면 그 카메라를, 안 주면 뒤쪽 카메라를 고른다.
  async start(deviceId) {
    this.stop();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('이 브라우저에서는 카메라를 쓸 수 없어요.');
    }
    const video = { width: { ideal: 1920 }, height: { ideal: 1080 } };
    if (deviceId) video.deviceId = { exact: deviceId };
    else video.facingMode = { ideal: 'environment' };

    this.stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
    this.track = this.stream.getVideoTracks()[0];
    this.video.srcObject = this.stream;
    await this.video.play();
    await this.ready;

    this.running = true;
    this.paused = false;
    this.busy = false;
    this.decodeTimes = [];
    this._kick();
  }

  // 카메라를 끈다
  stop() {
    this.running = false;
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.track = null;
    this.video.srcObject = null;
  }

  // 카메라는 켜 둔 채 읽기만 잠깐 멈춘다 / 다시 읽는다
  pause() {
    this.paused = true;
  }

  resume() {
    this.paused = false;
    this._kick();
  }

  // 처음부터 다시 할 때: 방금 찍은 책 기억을 지운다
  resetFilter() {
    this.filter = new ReadFilter();
  }

  // 쓸 수 있는 뒤쪽 카메라 목록 (아이폰은 렌즈마다 따로 나온다)
  async listCameras() {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const cams = devices.filter((d) => d.kind === 'videoinput');
    const back = cams.filter((d) => !/front|전면|facetime|user/i.test(d.label));
    return back.length ? back : cams;
  }

  // 지금 켜진 카메라의 이름, 해상도, 손전등을 쓸 수 있는지
  info() {
    if (!this.track) return { label: '', width: 0, height: 0, deviceId: '', torch: false, zoom: null, zoomRange: null };
    const settings = this.track.getSettings ? this.track.getSettings() : {};
    const caps = this.track.getCapabilities ? this.track.getCapabilities() : {};
    return {
      label: this.track.label || '',
      width: this.video.videoWidth || settings.width || 0,
      height: this.video.videoHeight || settings.height || 0,
      deviceId: settings.deviceId || '',
      torch: Boolean(caps.torch),
      // 확대: 지금 값과 조절할 수 있는 범위 (조절을 지원하지 않는 기기는 null)
      zoom: typeof settings.zoom === 'number' ? settings.zoom : null,
      zoomRange: caps.zoom && typeof caps.zoom.max === 'number' ? [caps.zoom.min, caps.zoom.max] : null,
    };
  }

  // 확대 배율 바꾸기 (기기가 지원할 때만 된다). 됐으면 true
  async setZoom(value) {
    if (!this.track) return false;
    try {
      await this.track.applyConstraints({ advanced: [{ zoom: value }] });
      return true;
    } catch (err) {
      return false;
    }
  }

  // 손전등 켜고 끄기 (기기가 지원할 때만 된다)
  async setTorch(on) {
    if (!this.track) return false;
    try {
      await this.track.applyConstraints({ advanced: [{ torch: on }] });
      return true;
    } catch (err) {
      return false;
    }
  }

  // 최근 2초 동안 1초에 사진을 몇 장 해석했는지
  decodesPerSecond() {
    const now = performance.now();
    this.decodeTimes = this.decodeTimes.filter((t) => now - t <= 2000);
    return this.decodeTimes.length / 2;
  }

  // 다음 사진을 한 장 떠서 해석 일꾼에게 보낸다
  _kick() {
    if (!this.running || this.busy || this.paused) return;
    const frame = this._grab();
    if (!frame) {
      // 영상이 아직 준비되지 않았으면 조금 뒤에 다시 시도한다
      setTimeout(() => this._kick(), 100);
      return;
    }
    this.busy = true;
    this.sentShrink = this.grabShrink;
    this.frameId += 1;
    this.worker.postMessage(
      { id: this.frameId, width: frame.width, height: frame.height, buffer: frame.data.buffer },
      [frame.data.buffer],
    );
  }

  // 화면의 네모 주변에 해당하는 부분만 영상에서 잘라 낸다
  _grab() {
    const v = this.video;
    const vw = v.videoWidth;
    const vh = v.videoHeight;
    if (!vw || !vh || v.readyState < 2) return null;

    // 영상은 화면을 꽉 채우도록 확대돼 있으므로, 화면 좌표를 영상 좌표로 바꾼다
    const box = v.getBoundingClientRect();
    // 영상이 아직 화면에 보이지 않으면(크기 0) 이번에는 건너뛴다
    if (box.width < 2 || box.height < 2) return null;
    const scale = Math.max(box.width / vw, box.height / vh);
    const offsetX = (vw * scale - box.width) / 2;
    const offsetY = (vh * scale - box.height) / 2;
    const region = this.getRegion();
    if (!(region.width > 1 && region.height > 1)) return null;

    // 영역의 네 모서리를 영상 좌표로 바꾸고, 영상 밖으로 나간 부분은 잘라 낸다
    const x0 = Math.max(0, (region.left - box.left + offsetX) / scale);
    const y0 = Math.max(0, (region.top - box.top + offsetY) / scale);
    const x1 = Math.min(vw, (region.left + region.width - box.left + offsetX) / scale);
    const y1 = Math.min(vh, (region.top + region.height - box.top + offsetY) / scale);
    const sx = x0;
    const sy = y0;
    const sw = x1 - x0;
    const sh = y1 - y0;
    if (!(sw >= 2 && sh >= 2)) return null;

    // 너무 크면 줄여서 해석 시간을 아낀다
    const shrink = Math.min(1, MAX_DECODE_WIDTH / sw);
    const dw = Math.max(2, Math.round(sw * shrink));
    const dh = Math.max(2, Math.round(sh * shrink));
    if (this.canvas.width !== dw) this.canvas.width = dw;
    if (this.canvas.height !== dh) this.canvas.height = dh;
    this.grabShrink = shrink;
    this.ctx.drawImage(v, sx, sy, sw, sh, 0, 0, dw, dh);
    return this.ctx.getImageData(0, 0, dw, dh);
  }

  // 해석 결과가 돌아왔을 때
  _onResult(msg) {
    this.busy = false;
    if (!this.running) return;
    const now = performance.now();
    this.decodeTimes.push(now);
    if (msg.error) this.lastError = msg.error;

    const raw = msg.codes[0] || '';
    const isBook = raw !== '' && isBookBarcode(raw);
    if (raw !== '' && !isBook) this.onNotBook(raw);

    const verdict = this.filter.push(isBook ? raw : '', now);
    if (verdict.accepted) {
      // 줄여서 해석했으면 원래 영상 기준의 길이로 되돌린다
      const width = msg.widths && msg.widths[0] ? msg.widths[0] / (this.sentShrink || 1) : 0;
      this.onAccept(verdict.accepted, { px: Math.round(width) });
    }
    else if (verdict.duplicate) this.onDuplicate();

    // 화면이 다음 장면을 그릴 때 맞춰 다음 사진을 뜬다
    requestAnimationFrame(() => this._kick());
  }
}
