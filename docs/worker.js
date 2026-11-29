// 曲の一部分（約7.8秒）を6パートに分ける。ONNX Runtime Web で Demucs を動かす（?gpu=1 なら WebGPU）
const GPU = self.location.search.indexOf("gpu=1") >= 0;
importScripts(GPU ? "ort/ort.webgpu.min.js" : "ort/ort.wasm.min.js");
const L = 343980, N = 4096, HOP = 1024, F = 2048, LE = 336, PAD = 1536, S = 6, LOG = 12;
let session = null;

const rev = new Uint32Array(N); for (let i = 0; i < N; i++) { let r = 0, x = i; for (let b = 0; b < LOG; b++) { r = (r << 1) | (x & 1); x >>= 1; } rev[i] = r; }
const cosT = new Float64Array(N / 2), sinT = new Float64Array(N / 2);
for (let i = 0; i < N / 2; i++) { cosT[i] = Math.cos(2 * Math.PI * i / N); sinT[i] = Math.sin(2 * Math.PI * i / N); }
function fft(re, im, inv) {
  for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  const sg = inv ? 1 : -1;
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1, step = N / size;
    for (let i = 0; i < N; i += size) for (let j = 0; j < half; j++) {
      const k = j * step, wr = cosT[k], wi = sg * sinT[k], a = i + j, b = a + half;
      const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
      re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
    }
  }
}
const win = new Float64Array(N); for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
function reflect(i, n) { while (i < 0 || i >= n) { if (i < 0) i = -i; if (i >= n) i = 2 * (n - 1) - i; } return i; }

function spec(mix) {
  const mag = new Float32Array(4 * F * LE), norm = 1 / Math.sqrt(N);
  const len1 = L + PAD + (PAD + LE * HOP - L);
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let c = 0; c < 2; c++) {
    const x = mix.subarray(c * L, (c + 1) * L);
    for (let t = 0; t < LE; t++) {
      const start = (t + 2) * HOP;
      for (let i = 0; i < N; i++) { re[i] = x[reflect(reflect(start + i - N / 2, len1) - PAD, L)] * win[i]; im[i] = 0; }
      fft(re, im, false);
      for (let f = 0; f < F; f++) {
        mag[((2 * c) * F + f) * LE + t] = re[f] * norm;
        mag[((2 * c + 1) * F + f) * LE + t] = im[f] * norm;
      }
    }
  }
  return mag;
}
function ispec(sp, out) {
  const T2 = LE + 4, olaLen = (T2 - 1) * HOP + N;
  const ola = new Float64Array(olaLen), wsum = new Float64Array(olaLen);
  for (let t = 0; t < T2; t++) for (let i = 0; i < N; i++) wsum[t * HOP + i] += win[i] * win[i];
  const re = new Float64Array(N), im = new Float64Array(N), sc = Math.sqrt(N) / N;
  for (let s = 0; s < S; s++) for (let c = 0; c < 2; c++) {
    ola.fill(0);
    const base = (s * 4 + 2 * c) * F * LE, baseI = base + F * LE;
    for (let t = 2; t < LE + 2; t++) {
      re.fill(0); im.fill(0);
      for (let f = 0; f < F; f++) { re[f] = sp[base + f * LE + t - 2]; im[f] = sp[baseI + f * LE + t - 2]; }
      im[0] = 0;
      for (let f = 1; f < N / 2; f++) { re[N - f] = re[f]; im[N - f] = -im[f]; }
      fft(re, im, true);
      const o = t * HOP;
      for (let i = 0; i < N; i++) ola[o + i] += re[i] * sc * win[i];
    }
    const dst = out.subarray((s * 2 + c) * L, (s * 2 + c + 1) * L), off = N / 2 + PAD;
    for (let n = 0; n < L; n++) { const w = wsum[n + off]; dst[n] += w > 1e-11 ? ola[n + off] / w : 0; }
  }
}

onmessage = async (e) => {
  const d = e.data;
  try {
    if (d.type === "init") {
      ort.env.wasm.wasmPaths = d.base + "ort/";
      ort.env.wasm.numThreads = GPU ? 1 : Math.max(1, d.threads || 1);
      if (GPU) {
        if (!self.navigator || !navigator.gpu) throw new Error("WebGPU なし");
        const ad = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" }); if (!ad) throw new Error("GPU が見つからない");
        if (d.wasmBinary) ort.env.wasm.wasmBinary = d.wasmBinary;
        session = await ort.InferenceSession.create(d.model, { executionProviders: ["webgpu"], graphOptimizationLevel: "all" });
        // warm-up (shader compile) and sanity check
        const z = new Float32Array(2 * L), r = await session.run({ mix: new ort.Tensor("float32", z, [1, 2, L]), mag: new ort.Tensor("float32", new Float32Array(4 * F * LE), [1, 4, F, LE]) });
        const w = r.wave.data; if (!w || w.length !== S * 2 * L || !Number.isFinite(w[1000])) throw new Error("GPU の結果がおかしい");
      } else {
        session = await ort.InferenceSession.create(d.model, { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
      }
      postMessage({ type: "ready", gpu: GPU });
    } else if (d.type === "run") {
      const mix = d.mix, mag = spec(mix);
      const r = await session.run({ mix: new ort.Tensor("float32", mix, [1, 2, L]), mag: new ort.Tensor("float32", mag, [1, 4, F, LE]) });
      const out = new Float32Array(r.wave.data);
      ispec(r.spec.data, out);
      postMessage({ type: "done", id: d.id, out }, [out.buffer]);
    }
  } catch (err) { postMessage({ type: "error", id: d.id, message: String((err && err.message) || err) }); }
};
