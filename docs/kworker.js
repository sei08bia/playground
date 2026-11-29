// ボーカルを「メイン」と「コーラス（ハモリ・バックコーラス）」に分ける。UVR-MDX-NET KARA 2（MIT）を ONNX Runtime Web で動かす（?gpu=1 なら WebGPU）
// 入出力の決まり: 44100Hz ステレオ、n_fft 5120、hop 1024、周期 Hann 窓、両端 reflect パディング、0〜2047 番目の周波数（0〜2 は 0）
const GPU = self.location.search.indexOf("gpu=1") >= 0;
importScripts(GPU ? "ort/ort.webgpu.min.js" : "ort/ort.wasm.min.js");
const N = 5120, HOP = 1024, CH = 261120, T = 256, F = 2048, M = 1024;
let session = null;

// --- FFT 1024 (radix-2) ---
const rev = new Uint32Array(M); for (let i = 0; i < M; i++) { let r = 0, x = i; for (let b = 0; b < 10; b++) { r = (r << 1) | (x & 1); x >>= 1; } rev[i] = r; }
const c1 = new Float64Array(M / 2), s1 = new Float64Array(M / 2); for (let i = 0; i < M / 2; i++) { c1[i] = Math.cos(2 * Math.PI * i / M); s1[i] = Math.sin(2 * Math.PI * i / M); }
function fft1024(re, im, inv) {
  for (let i = 0; i < M; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  const sg = inv ? 1 : -1;
  for (let size = 2; size <= M; size <<= 1) { const half = size >> 1, step = M / size;
    for (let i = 0; i < M; i += size) for (let j = 0; j < half; j++) { const k = j * step, wr = c1[k], wi = sg * s1[k], a = i + j, b = a + half;
      const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr; re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi; } }
}
// --- FFT 5120 = 5 x 1024 ---
const cN = new Float64Array(N), sN = new Float64Array(N); for (let i = 0; i < N; i++) { cN[i] = Math.cos(2 * Math.PI * i / N); sN[i] = Math.sin(2 * Math.PI * i / N); }
const subR = Array.from({ length: 5 }, () => new Float64Array(M)), subI = Array.from({ length: 5 }, () => new Float64Array(M));
function fft5120(re, im, inv, outRe, outIm, kmax) {
  for (let r = 0; r < 5; r++) { const sr = subR[r], si = subI[r]; for (let n = 0; n < M; n++) { sr[n] = re[5 * n + r]; si[n] = im[5 * n + r]; } fft1024(sr, si, inv); }
  const sg = inv ? 1 : -1;
  for (let k = 0; k < kmax; k++) { const km = k & (M - 1); let ar = 0, ai = 0;
    for (let r = 0; r < 5; r++) { const idx = (r * k) % N, wr = cN[idx], wi = sg * sN[idx], fr = subR[r][km], fi = subI[r][km]; ar += fr * wr - fi * wi; ai += fr * wi + fi * wr; }
    outRe[k] = ar; outIm[k] = ai; }
}
const win = new Float64Array(N); for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
function reflect(i, n) { while (i < 0 || i >= n) { if (i < 0) i = -i; if (i >= n) i = 2 * (n - 1) - i; } return i; }
const bufR = new Float64Array(N), bufI = new Float64Array(N), oR = new Float64Array(N), oI = new Float64Array(N);
function stft(x) { // x: Float32Array(2*CH) -> Float32Array(4*F*T)
  const out = new Float32Array(4 * F * T);
  for (let c = 0; c < 2; c++) { const xs = x.subarray(c * CH, (c + 1) * CH);
    for (let t = 0; t < T; t++) { const st = t * HOP - N / 2;
      for (let i = 0; i < N; i++) { bufR[i] = xs[reflect(st + i, CH)] * win[i]; bufI[i] = 0; }
      fft5120(bufR, bufI, false, oR, oI, F);
      for (let f = 3; f < F; f++) { out[((2 * c) * F + f) * T + t] = oR[f]; out[((2 * c + 1) * F + f) * T + t] = oI[f]; } } }
  return out;
}
function istft(spec) { // Float32Array(4*F*T) -> Float32Array(2*CH)
  const out = new Float32Array(2 * CH), olaLen = (T - 1) * HOP + N, ola = new Float64Array(olaLen), ws = new Float64Array(olaLen);
  for (let t = 0; t < T; t++) for (let i = 0; i < N; i++) ws[t * HOP + i] += win[i] * win[i];
  for (let c = 0; c < 2; c++) { ola.fill(0);
    for (let t = 0; t < T; t++) { bufR.fill(0); bufI.fill(0);
      for (let f = 0; f < F; f++) { bufR[f] = spec[((2 * c) * F + f) * T + t]; bufI[f] = spec[((2 * c + 1) * F + f) * T + t]; }
      bufI[0] = 0; for (let f = 1; f < N / 2; f++) { bufR[N - f] = bufR[f]; bufI[N - f] = -bufI[f]; }
      fft5120(bufR, bufI, true, oR, oI, N);
      const o = t * HOP; for (let i = 0; i < N; i++) ola[o + i] += oR[i] / N * win[i]; }
    const dst = out.subarray(c * CH, (c + 1) * CH), off = N / 2;
    for (let n = 0; n < CH; n++) { const w = ws[n + off]; dst[n] = w > 1e-11 ? ola[n + off] / w : 0; } }
  return out;
}

onmessage = async (e) => {
  const d = e.data;
  try {
    if (d.type === "init") {
      ort.env.wasm.wasmPaths = d.base + "ort/"; ort.env.wasm.numThreads = GPU ? 1 : Math.max(1, d.threads || 1);
      if (GPU) {
        if (!self.navigator || !navigator.gpu) throw new Error("WebGPU なし");
        const ad = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" }); if (!ad) throw new Error("GPU が見つからない");
        if (d.wasmBinary) ort.env.wasm.wasmBinary = d.wasmBinary;
        session = await ort.InferenceSession.create(d.model, { executionProviders: [{ name: "webgpu", storageBufferCacheMode: "simple" }] });
        const r = await session.run({ input: new ort.Tensor("float32", new Float32Array(4 * F * T), [1, 4, F, T]) });
        if (!r.output || r.output.data.length !== 4 * F * T) throw new Error("GPU の結果がおかしい");
      } else session = await ort.InferenceSession.create(d.model, { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
      postMessage({ type: "ready", gpu: GPU });
    } else if (d.type === "run") {
      const r = await session.run({ input: new ort.Tensor("float32", stft(d.mix), [1, 4, F, T]) });
      const out = istft(r.output.data);
      postMessage({ type: "done", id: d.id, out }, [out.buffer]);
    }
  } catch (err) { postMessage({ type: "error", id: d.id, message: String((err && err.message) || err) }); }
};
