// 바코드 해석 일꾼
// 사진 한 장에서 바코드를 찾는 계산은 무거워서, 화면이 버벅이지 않게 화면과 따로 돌린다.
// 해석 엔진은 vendor 폴더에 넣어 둔 zxing-wasm(공개 프로그램, MIT 라이선스)이다.

importScripts('../vendor/zxing-wasm/reader.iife.js');

// 엔진 본체(.wasm 파일)를 인터넷의 다른 곳이 아니라 우리 폴더에서 가져오게 한다
const ready = ZXingWASM.prepareZXingModule({
  overrides: {
    locateFile: (path, prefix) =>
      path.endsWith('.wasm')
        ? new URL('../vendor/zxing-wasm/' + path, self.location.href).href
        : prefix + path,
  },
  fireImmediately: true,
});

ready.then(
  () => postMessage({ type: 'ready' }),
  (err) => postMessage({ type: 'error', message: String(err) }),
);

// 읽는 방법 설정
const OPTIONS = {
  formats: ['EAN13'],        // 책 바코드 종류만 찾는다 (다른 종류를 안 찾으니 빠르고 덜 틀린다)
  tryHarder: true,           // 흐리거나 작은 바코드도 더 꼼꼼히 찾는다
  tryRotate: true,           // 책이 옆으로 누워 있어도 읽는다
  tryInvert: false,          // 흰 바탕에 검은 줄만 본다
  tryDownscale: true,        // 사진이 클 때 줄여서도 찾아본다
  maxNumberOfSymbols: 1,     // 한 장에서 하나만 찾으면 멈춘다
  eanAddOnSymbol: 'Ignore',  // 옆에 붙은 5자리 부가기호는 무시한다
};

// 화면 쪽에서 사진 한 장을 보내면 해석해서 결과를 돌려준다
onmessage = async (event) => {
  const { id, width, height, buffer } = event.data;
  const started = performance.now();
  let codes = [];
  let widths = [];   // 읽힌 바코드가 사진에서 차지한 가로 길이(픽셀)
  let error = '';
  try {
    await ready;
    const image = new ImageData(new Uint8ClampedArray(buffer), width, height);
    const results = await ZXingWASM.readBarcodes(image, OPTIONS);
    const valid = results.filter((r) => r.isValid);
    codes = valid.map((r) => r.text);
    widths = valid.map(barWidth);
  } catch (err) {
    error = String(err);
  }
  postMessage({ type: 'result', id, codes, widths, error, ms: performance.now() - started });
};

// 바코드 왼쪽 끝에서 오른쪽 끝까지의 길이. 너무 작게 잡혀서 겨우 읽힌 건지 알아보는 데 쓴다.
function barWidth(result) {
  const p = result.position;
  if (!p || !p.topLeft || !p.topRight) return 0;
  return Math.hypot(p.topRight.x - p.topLeft.x, p.topRight.y - p.topLeft.y);
}
