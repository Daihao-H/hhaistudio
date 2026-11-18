// 抠图模型取源可达性探测 —— 走与 studio/server/library.mjs 完全一致的 Node fetch 路径
const base = 'https://openfilm.dev/library';
const files = [
  ['models/onnxruntime-web-1.31.1/ort.wasm.min.mjs', 53725],
  ['models/onnxruntime-web-1.31.1/ort-wasm-simd-threaded.mjs', 24738],
  ['models/onnxruntime-web-1.31.1/ort-wasm-simd-threaded.wasm', 14848852],
  ['models/birefnet-lite/model.onnx', 98451949],
];

const out = [];
for (const [rel, expect] of files) {
  const url = `${base}/${rel.split('/').map(encodeURIComponent).join('/')}`;
  for (const mode of ['plain', 'range']) {
    const t0 = Date.now();
    try {
      const init = mode === 'range' ? { headers: { Range: 'bytes=0-0' } } : {};
      const res = await fetch(url, init);
      const cr = res.headers.get('content-range');
      const cl = res.headers.get('content-length');
      const ua = res.headers.get('user-agent');
      const body = await res.arrayBuffer();
      const secs = ((Date.now() - t0) / 1000).toFixed(2);
      let total = null;
      if (cr) { const m = cr.match(/\/(\d+)$/); if (m) total = Number(m[1]); }
      out.push(`${mode.padEnd(5)} ${rel}  status=${res.status} cr=${cr} len=${cl} got=${body.byteLength} total=${total} expect=${expect} t=${secs}s`);
    } catch (e) {
      const secs = ((Date.now() - t0) / 1000).toFixed(2);
      out.push(`${mode.padEnd(5)} ${rel}  FAIL ${e.message} t=${secs}s`);
    }
  }
}
console.log(out.join('\n'));
