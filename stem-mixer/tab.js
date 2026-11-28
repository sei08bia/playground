// ベース TAB の下書きを作る・表示する・直す
// 音の高さ: YIN（分けたベースの音） / 拍: ドラムの立ち上がりから動的計画法で拍を追う / 押さえる場所: 手の移動が少ない並びを選ぶ
const STR = [{ n: "G", m: 43 }, { n: "D", m: 38 }, { n: "A", m: 33 }, { n: "E", m: 28 }];
const MAXF = 20, NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
let tab = null, sel = -1, loop = null, tabRows = [], tabLayout = null, lastRow = -1;
const nameOf = m => NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
const yieldUI = () => new Promise(r => setTimeout(r, 0));

async function renderMono(buf, sr) {
  const oc = new OfflineAudioContext(1, Math.max(1, Math.ceil(buf.duration * sr)), sr);
  const s = oc.createBufferSource(); s.buffer = buf; s.connect(oc.destination); s.start();
  return (await oc.startRendering()).getChannelData(0);
}

// ---------- pitch (YIN) ----------
async function detectPitch(x, sr, hop, onp) {
  const W = Math.round(sr * 0.04), tMax = Math.floor(sr / 30), tMin = Math.floor(sr / 420);
  const n = Math.max(0, Math.floor((x.length - W - tMax) / hop));
  const f0 = new Float32Array(n), ap = new Float32Array(n), rms = new Float32Array(n), d = new Float32Array(tMax + 1);
  for (let t = 0; t < n; t++) {
    const o = t * hop; let e = 0;
    for (let j = 0; j < W; j++) e += x[o + j] * x[o + j];
    rms[t] = Math.sqrt(e / W);
    if (rms[t] < 1e-4) { ap[t] = 1; continue; }
    let run = 0; d[0] = 1; let best = -1, bestV = 1e9;
    for (let tau = 1; tau <= tMax; tau++) {
      let s = 0; for (let j = 0; j < W; j++) { const v = x[o + j] - x[o + j + tau]; s += v * v; }
      run += s; d[tau] = run > 0 ? s * tau / run : 1;
    }
    for (let tau = tMin; tau <= tMax; tau++) {
      if (d[tau] < 0.15) { while (tau + 1 <= tMax && d[tau + 1] < d[tau]) tau++; best = tau; break; }
      if (d[tau] < bestV) { bestV = d[tau]; best = -tau; }
    }
    let tau = Math.abs(best); ap[t] = d[tau];
    if (tau > tMin && tau < tMax) { const a = d[tau - 1], b = d[tau], c = d[tau + 1], den = a - 2 * b + c; if (den > 0) tau += 0.5 * (a - c) / den; }
    f0[t] = sr / tau;
    if (t % 400 === 0) { onp(t / n); await yieldUI(); }
  }
  return { f0, ap, rms };
}

// ---------- notes ----------
function makeNotes(p, frameSec) {
  const n = p.f0.length; let mx = 0; for (const r of p.rms) mx = Math.max(mx, r);
  const thr = mx * 0.04, mid = new Float32Array(n), voiced = new Uint8Array(n);
  for (let t = 0; t < n; t++) { voiced[t] = p.rms[t] > thr && p.ap[t] < 0.3 ? 1 : 0; mid[t] = 69 + 12 * Math.log2(p.f0[t] / 440); }
  const mr = new Float32Array(n); // median-smoothed midi
  for (let t = 0; t < n; t++) { const w = []; for (let k = -2; k <= 2; k++) { const u = t + k; if (u >= 0 && u < n && voiced[u]) w.push(mid[u]); } w.sort((a, b) => a - b); mr[t] = w.length ? Math.round(w[w.length >> 1]) : 0; }
  const le = Array.from(p.rms, r => Math.log(r + 1e-4)), on = new Float32Array(n);
  for (let t = 3; t < n; t++) on[t] = le[t] - Math.min(le[t - 1], le[t - 2], le[t - 3]);
  const isOn = t => on[t] > 0.45 && on[t] >= on[t - 1] && on[t] >= (on[t + 1] || 0) && p.rms[t] > thr * 2;
  const notes = []; let cur = null, off = 0;
  const close = t => { if (cur) { cur.end = t; if (cur.end - cur.start >= 4) notes.push(cur); cur = null; } };
  for (let t = 1; t < n - 1; t++) {
    if (!voiced[t] || !mr[t]) { if (cur && ++off >= 2) close(t - 1); continue; }
    off = 0;
    if (!cur) { cur = { start: t, ms: [] }; }
    else if (mr[t] !== mr[t - 1] && mr[t] === mr[t + 1] && t - cur.start >= 3) { close(t); cur = { start: t, ms: [] }; }
    else if (isOn(t) && t - cur.start >= 5) { close(t); cur = { start: t, ms: [] }; }
    cur.ms.push(mr[t]);
  }
  close(n - 1);
  return notes.map(nt => {
    const ms = nt.ms.slice(0, Math.max(1, Math.ceil(nt.ms.length * 0.7))).sort((a, b) => a - b);
    let m = ms[ms.length >> 1]; while (m < 28) m += 12; while (m > 43 + MAXF) m -= 12;
    return { t0: nt.start * frameSec, t1: nt.end * frameSec, m };
  });
}

// ---------- beats ----------
function onsetEnv(x, sr, hop) {
  const n = Math.floor((x.length - hop * 2) / hop), e = new Float32Array(n), env = new Float32Array(n);
  for (let t = 0; t < n; t++) { let s = 0; for (let j = 0; j < hop * 2; j++) { const v = x[t * hop + j]; s += v * v; } e[t] = Math.log(s + 1e-6); }
  for (let t = 1; t < n; t++) env[t] = Math.max(0, e[t] - e[t - 1]);
  let m = 0, v = 0; for (const a of env) m += a; m /= n || 1; for (const a of env) v += (a - m) ** 2; const sd = Math.sqrt(v / (n || 1)) || 1;
  for (let t = 0; t < n; t++) env[t] /= sd;
  return env;
}
function trackBeats(env, fps) {
  const n = env.length, lo = Math.floor(fps * 60 / 180), hi = Math.ceil(fps * 60 / 60);
  let bestL = lo, bestS = -1e9; const ac = [];
  for (let L = lo; L <= hi; L++) { let s = 0; for (let t = L; t < n; t++) s += env[t] * env[t - L]; s /= (n - L);
    const bpm = 60 * fps / L, w = Math.exp(-0.5 * (Math.log2(bpm / 110) / 0.9) ** 2); ac[L] = s; if (s * w > bestS) { bestS = s * w; bestL = L; } }
  let P = bestL; if (bestL > lo && bestL < hi) { const a = ac[bestL - 1], b = ac[bestL], c = ac[bestL + 1], den = a - 2 * b + c; if (den < 0) P += 0.5 * (a - c) / den; }
  const score = new Float32Array(n), back = new Int32Array(n).fill(-1), tight = 100;
  for (let t = 0; t < n; t++) {
    let best = 0, bi = -1;
    for (let q = Math.max(0, Math.round(t - 2 * P)); q <= t - Math.round(P / 2); q++) {
      const v = score[q] - tight * Math.log((t - q) / P) ** 2; if (v > best || bi < 0) { best = v; bi = q; } }
    score[t] = env[t] + (bi >= 0 ? best : 0); back[t] = bi;
  }
  let t = n - 1, bv = -1e9; for (let q = Math.max(0, Math.floor(n - P)); q < n; q++) if (score[q] > bv) { bv = score[q]; t = q; }
  const beats = []; while (t >= 0) { beats.push(t / fps); t = back[t]; }
  beats.reverse();
  return { beats, period: P / fps };
}
function extendBeats(beats, period, dur) {
  const b = beats.length ? beats.slice() : [0];
  let iv = b.length > 1 ? b[1] - b[0] : period; while (b[0] - iv > -iv * 0.5 && b[0] > 0.01) b.unshift(Math.max(0, b[0] - iv));
  if (b[0] > 0.01) b.unshift(Math.max(0, b[0] - iv));
  iv = b.length > 1 ? b[b.length - 1] - b[b.length - 2] : period; while (b[b.length - 1] < dur + iv) b.push(b[b.length - 1] + iv);
  return b;
}
const slotTime = g => { const b = tab.beats, i = Math.floor(g / 4), f = (g - 4 * i) / 4; if (i >= b.length - 1) { const iv = b[b.length - 1] - b[b.length - 2]; return b[b.length - 1] + (g / 4 - (b.length - 1)) * iv; } return b[i] + f * (b[i + 1] - b[i]); };
function timeToSlot(t) { const b = tab.beats; let lo = 0, hi = b.length - 1; if (t <= b[0]) return 0; if (t >= b[hi]) return 4 * hi;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (b[m] <= t) lo = m; else hi = m; } return 4 * (lo + (t - b[lo]) / (b[lo + 1] - b[lo])); }

// ---------- fret choice ----------
function assignFrets(notes) {
  const cands = notes.map(nt => STR.map((s, i) => ({ i, f: nt.m - s.m })).filter(c => c.f >= 0 && c.f <= MAXF));
  let prev = [{ cost: 0, hand: 3, path: [] }];
  cands.forEach((cs, k) => {
    if (!cs.length) { prev = prev.map(p => ({ ...p, path: [...p.path, null] })); return; }
    prev = cs.map(c => { let best = null;
      for (const p of prev) { const hand = c.f === 0 ? p.hand : c.f, move = c.f === 0 ? 0 : Math.abs(c.f - p.hand);
        const cost = p.cost + move + 0.08 * c.f + (c.f > 12 ? 1 : 0) + (c.f === 0 ? 0.3 : 0);
        if (!best || cost < best.cost) best = { cost, hand, path: p.path }; }
      return { cost: best.cost, hand: best.hand, path: [...best.path, c] }; });
  });
  const best = prev.reduce((a, b) => a.cost <= b.cost ? a : b);
  best.path.forEach((c, k) => { if (c) { notes[k].str = c.i; notes[k].fret = c.f; } else { notes[k].str = 3; notes[k].fret = 0; } });
}

// ---------- build ----------
async function buildTab() {
  if (!buffers.bass) { $("tabstatus").textContent = "ベースのパートがありません。先に曲を入れて分けてください。"; return; }
  $("tabmake").disabled = true;
  try {
    const st = $("tabstatus"); st.textContent = "ベースの音を調べています… 0%";
    const sr = 8000, hop = 96, fps = sr / hop;
    const bx = await renderMono(buffers.bass, sr);
    const p = await detectPitch(bx, sr, hop, f => st.textContent = `ベースの音を調べています… ${Math.round(f * 100)}%`);
    let raw = makeNotes(p, 1 / fps);
    st.textContent = "テンポと拍を調べています…"; await yieldUI();
    const src = buffers.drums || buffers.bass, dx = await renderMono(src, 11025), env = onsetEnv(dx, 11025, 128);
    let { beats, period } = trackBeats(env, 11025 / 128);
    beats = extendBeats(beats, period, duration);
    tab = { beats, shift: 0, notes: [] };
    // quantize to 16ths
    const bySlot = new Map();
    for (const r of raw) { const g = Math.round(timeToSlot(r.t0)), g1 = Math.max(g + 1, Math.round(timeToSlot(r.t1)));
      const o = bySlot.get(g); if (!o || (o.len < g1 - g)) bySlot.set(g, { s: g, len: g1 - g, m: r.m }); }
    tab.notes = [...bySlot.values()].sort((a, b) => a.s - b.s);
    for (let i = 0; i < tab.notes.length - 1; i++) tab.notes[i].len = Math.max(1, Math.min(tab.notes[i].len, tab.notes[i + 1].s - tab.notes[i].s));
    assignFrets(tab.notes);
    // downbeat: where bass notes land most on bar starts
    let bestSh = 0, bestV = -1; for (let sh = 0; sh < 4; sh++) { let v = 0; for (const nt of tab.notes) { const r = ((nt.s - sh * 4) % 16 + 16) % 16; v += r === 0 ? 2 : r === 8 ? 1 : 0; } if (v > bestV) { bestV = v; bestSh = sh; } }
    tab.shift = bestSh;
    sel = -1; loop = null; await saveTab(); drawTab();
    st.textContent = `できました（${tab.notes.length}音）。おかしい所はタップして直してください。`;
  } catch (e) { console.error(e); $("tabstatus").textContent = "TAB を作れませんでした: " + e.message; }
  $("tabmake").disabled = false;
}

// ---------- save ----------
async function saveTab() { if (!tab || !curSongId || curSongId === "tmp") return; try { const d = await idb(); const t = d.transaction("tabs", "readwrite"); t.objectStore("tabs").put({ id: curSongId, tab }); } catch (e) { } }
async function loadTab(id) { try { const d = await idb(); return await new Promise(res => { const q = d.transaction("tabs").objectStore("tabs").get(id); q.onsuccess = () => res(q.result && q.result.tab); q.onerror = () => res(null); }); } catch (e) { return null; } }
function tabSaveAs(id) { curSongId = id; saveTab(); }
async function tabOnSong() {
  tab = null; sel = -1; loop = null; closeSheet(); $("loopoff").hidden = true;
  const id = curSongId; const t = id && id !== "tmp" ? await loadTab(id) : null;
  if (id !== curSongId) return;
  tab = t || null; drawTab();
  $("tabstatus").textContent = tab ? `保存した TAB（${tab.notes.length}音）を開きました。` : "分けたベースの音から、4弦ベース（E A D G）の TAB 譜の下書きを自動で作ります。";
}

// ---------- draw ----------
const SVGNS = "http://www.w3.org/2000/svg";
const el = (tag, attrs, parent) => { const e = document.createElementNS(SVGNS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (parent) parent.appendChild(e); return e; };
function base0() { return tab.shift ? tab.shift * 4 - 16 : 0; }
function drawTab() {
  const view = $("tabview"); view.innerHTML = ""; tabRows = []; lastRow = -1;
  const has = !!tab;
  ["tabshift", "tabcopy", "tabredo", "tabfollowlab", "tabnote"].forEach(id => $(id).hidden = !has);
  $("tabmake").hidden = has; $("tabtext").hidden = true;
  if (!has) { $("tabinfo").textContent = ""; return; }
  const ivs = []; for (let i = 1; i < tab.beats.length; i++) ivs.push(tab.beats[i] - tab.beats[i - 1]); ivs.sort((a, b) => a - b);
  $("tabinfo").textContent = `テンポ 約${Math.round(60 / ivs[ivs.length >> 1])}`;
  const W = Math.max(300, view.clientWidth || 600), bpr = Math.max(1, Math.min(4, Math.floor(W / 250)));
  const lab = 18, top = 16, gap = 15, H = top + gap * 3 + 12, sw = (W - lab - 4) / (bpr * 16);
  const b0 = base0(), lastSlot = Math.ceil(timeToSlot(duration)), nBars = Math.ceil((lastSlot - b0) / 16), nRows = Math.ceil(nBars / bpr);
  tabLayout = { W, bpr, lab, top, gap, H, sw, b0 };
  const byRow = Array.from({ length: nRows }, () => []);
  tab.notes.forEach((nt, i) => { const r = Math.floor((nt.s - b0) / 16 / bpr); if (r >= 0 && r < nRows) byRow[r].push(i); });
  for (let r = 0; r < nRows; r++) {
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, "data-row": r }); view.appendChild(svg);
    const rs = b0 + r * bpr * 16, X = g => lab + (g - rs) * sw + sw / 2;
    if (loop && loop.s1 > rs && loop.s0 < rs + bpr * 16) el("rect", { class: "loopbg", x: lab + Math.max(0, loop.s0 - rs) * sw, y: top - 4, width: (Math.min(rs + bpr * 16, loop.s1) - Math.max(rs, loop.s0)) * sw, height: gap * 3 + 8 }, svg);
    STR.forEach((s, i) => { el("line", { class: "sl", x1: lab, x2: W - 4, y1: top + i * gap, y2: top + i * gap }, svg); const t = el("text", { class: "lbl", x: 2, y: top + i * gap + 4 }, svg); t.textContent = s.n; });
    for (let b = 0; b <= bpr; b++) { const x = lab + b * 16 * sw; el("line", { class: "bl", x1: x, x2: x, y1: top, y2: top + 3 * gap }, svg);
      if (b < bpr) { const bn = r * bpr + b + 1; if (bn <= nBars) { const t = el("text", { class: "bn", x: x + 3, y: 9 }, svg); t.textContent = bn; }
        for (let q = 1; q < 4; q++) el("line", { class: "bt", x1: x + q * 4 * sw, x2: x + q * 4 * sw, y1: top - 5, y2: top - 2 }, svg); } }
    for (const i of byRow[r]) { const nt = tab.notes[i], y = top + nt.str * gap, x = X(nt.s);
      if (nt.len > 1) el("line", { class: "sus", x1: x + 6, x2: Math.min(W - 6, X(nt.s + nt.len - 1) + sw / 2 - 2), y1: y, y2: y }, svg);
      const g = el("g", { class: "n" + (i === sel ? " sel" : ""), "data-i": i }, svg), txt = String(nt.fret), w = txt.length * 7.4 + 4;
      el("rect", { class: "nb", x: x - w / 2, y: y - 7, width: w, height: 14, rx: 3 }, g);
      const t = el("text", { class: "nt", x, y: y + 4, "text-anchor": "middle" }, g); t.textContent = txt; nt._g = g; }
    const cur = el("line", { class: "cur", x1: -10, x2: -10, y1: top - 6, y2: top + 3 * gap + 6, visibility: "hidden" }, svg);
    tabRows.push({ svg, cur, rs });
    svg.addEventListener("click", e => onTabClick(e, r));
  }
}
function onTabClick(e, r) {
  const g = e.target.closest && e.target.closest("g.n");
  if (g) { openSheet(+g.dataset.i); return; }
  const { svg, rs } = tabRows[r], pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
  const p = pt.matrixTransform(svg.getScreenCTM().inverse()), L = tabLayout;
  const str = Math.round((p.y - L.top) / L.gap); if (str < 0 || str > 3 || p.x < L.lab) return;
  const s = rs + Math.floor((p.x - L.lab) / L.sw); if (s < 0) return;
  const hit = tab.notes.findIndex(n => n.s === s); if (hit >= 0) { openSheet(hit); return; }
  const nt = { s, len: 2, str, fret: 0, m: STR[str].m };
  tab.notes.push(nt); tab.notes.sort((a, b) => a.s - b.s); saveTab(); drawTab(); openSheet(tab.notes.indexOf(nt)); hear(nt.m);
}

// ---------- editor ----------
function openSheet(i) { sel = i; refreshSel(); $("sheet").hidden = false; updateSheet(); }
function closeSheet() { $("sheet").hidden = true; sel = -1; refreshSel(); }
function refreshSel() { if (!tab) return; tab.notes.forEach((n, i) => n._g && n._g.classList.toggle("sel", i === sel)); }
function updateSheet() {
  const nt = tab.notes[sel]; if (!nt) return closeSheet();
  const bar = Math.floor((nt.s - base0()) / 16) + 1, pos = ((nt.s - base0()) % 16 + 16) % 16;
  $("sh-title").textContent = `${bar}小節 ${Math.floor(pos / 4) + 1}拍目　${STR[nt.str].n}弦 ${nt.fret}フレット（${nameOf(nt.m)}）`;
  const box = $("sh-strings"); box.innerHTML = "";
  STR.forEach((s, i) => { const f = nt.m - s.m, b = document.createElement("button"); b.className = "btn" + (i === nt.str ? " on" : "");
    b.textContent = s.n; b.disabled = f < 0 || f > 24; b.title = f >= 0 ? `${s.n}弦 ${f}フレット` : "";
    b.onclick = () => { nt.str = i; nt.fret = f; commit(); }; box.appendChild(b); });
  $("sh-loop").classList.toggle("on", !!loop && loop.bar === bar);
}
function commit() { saveTab(); const keep = sel; drawTab(); sel = keep; refreshSel(); updateSheet(); }
function setPitch(m) { const nt = tab.notes[sel]; if (m < 28 || m > 43 + 24) return;
  let i = nt.str; if (m - STR[i].m < 0 || m - STR[i].m > 24) { i = STR.findIndex(s => m - s.m >= 0 && m - s.m <= MAXF); if (i < 0) i = 3; }
  nt.m = m; nt.str = i; nt.fret = m - STR[i].m; commit(); hear(m); }
function hear(m) { const c = ensureCtx(); if (c.state === "suspended") c.resume(); const t = c.currentTime, o = c.createOscillator(), g = c.createGain(), f = c.createBiquadFilter();
  o.type = "sawtooth"; o.frequency.value = 440 * 2 ** ((m - 69) / 12); f.type = "lowpass"; f.frequency.value = 900;
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.5, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
  o.connect(f).connect(g).connect(c.destination); o.start(t); o.stop(t + 1); }
$("sh-close").onclick = closeSheet;
$("sh-up").onclick = () => setPitch(tab.notes[sel].m + 1);
$("sh-down").onclick = () => setPitch(tab.notes[sel].m - 1);
$("sh-o-up").onclick = () => setPitch(tab.notes[sel].m + 12);
$("sh-o-down").onclick = () => setPitch(tab.notes[sel].m - 12);
$("sh-short").onclick = () => { const nt = tab.notes[sel]; nt.len = Math.max(1, nt.len - 1); commit(); };
$("sh-long").onclick = () => { const nt = tab.notes[sel]; nt.len = nt.len + 1; commit(); };
$("sh-hear").onclick = () => hear(tab.notes[sel].m);
$("sh-play").onclick = async () => { const c = ensureCtx(); if (c.state === "suspended") await c.resume(); startAt(Math.max(0, slotTime(tab.notes[sel].s) - 0.05)); };
$("sh-del").onclick = () => { tab.notes.splice(sel, 1); sel = -1; saveTab(); drawTab(); closeSheet(); };
$("sh-loop").onclick = async () => {
  const nt = tab.notes[sel], bar = Math.floor((nt.s - base0()) / 16) + 1;
  if (loop && loop.bar === bar) { stopLoop(); updateSheet(); return; }
  const s0 = base0() + (bar - 1) * 16; loop = { bar, s0, s1: s0 + 16, a: Math.max(0, slotTime(s0) - 0.03), b: slotTime(s0 + 16) };
  $("loopoff").hidden = false; $("loopoff").textContent = `${bar}小節目のくり返しをやめる`;
  const keep = sel; drawTab(); sel = keep; refreshSel(); updateSheet();
  const c = ensureCtx(); if (c.state === "suspended") await c.resume(); startAt(loop.a);
};
function stopLoop() { loop = null; $("loopoff").hidden = true; const keep = sel; drawTab(); sel = keep; refreshSel(); }
$("loopoff").onclick = stopLoop;

// ---------- buttons ----------
$("tabmake").onclick = buildTab;
let redoArmed = false;
$("tabredo").onclick = () => { if (!redoArmed) { redoArmed = true; $("tabredo").textContent = "直した所も消えます。もう一度押す"; setTimeout(() => { redoArmed = false; $("tabredo").textContent = "作りなおす"; }, 3500); return; }
  redoArmed = false; $("tabredo").textContent = "作りなおす"; closeSheet(); buildTab(); };
$("tabshift").onclick = () => { tab.shift = (tab.shift + 1) % 4; loop = null; $("loopoff").hidden = true; saveTab(); closeSheet(); drawTab(); };
function tabText() {
  const b0 = base0(), last = tab.notes.length ? tab.notes[tab.notes.length - 1].s : 0, nBars = Math.floor((last - b0) / 16) + 1, lines = [];
  for (let r = 0; r < nBars; r += 4) {
    const rows = STR.map(s => s.n + "|");
    for (let b = r; b < Math.min(nBars, r + 4); b++) {
      for (let q = 0; q < 16; q++) { const s = b0 + b * 16 + q, nt = tab.notes.find(n => n.s === s);
        STR.forEach((_, i) => { const f = nt && nt.str === i ? String(nt.fret) : ""; rows[i] += (f + "--").slice(0, 2); }); }
      STR.forEach((_, i) => rows[i] += "|");
    }
    lines.push(`(${r + 1}小節目〜)`, ...rows, "");
  }
  return lines.join("\n");
}
$("tabcopy").onclick = async () => { const txt = tabText(), ta = $("tabtext"); ta.value = txt;
  try { await navigator.clipboard.writeText(txt); $("tabstatus").textContent = "テキストの TAB をコピーしました。メモ帳などに貼りつけられます。"; ta.hidden = true; }
  catch (e) { ta.hidden = false; ta.focus(); ta.select(); $("tabstatus").textContent = "自動でコピーできませんでした。下の文字を選んでコピーしてください。"; } };
let rsT = 0; window.addEventListener("resize", () => { clearTimeout(rsT); rsT = setTimeout(() => { if (tab) { const keep = sel; drawTab(); sel = keep; refreshSel(); } }, 200); });

// ---------- playback follow ----------
function tabTick() {
  if (loop && playing && now() >= loop.b) startAt(loop.a);
  if (!tab || !tabRows.length) return;
  const g = timeToSlot(now()), L = tabLayout, r = Math.floor((g - L.b0) / 16 / L.bpr);
  if (lastRow !== r) { if (tabRows[lastRow]) tabRows[lastRow].cur.setAttribute("visibility", "hidden"); lastRow = r;
    if (tabRows[r] && playing && $("tabfollow").checked) { const v = $("tabview"), sv = tabRows[r].svg; v.scrollTo({ top: sv.offsetTop - v.offsetTop - 8, behavior: "smooth" }); } }
  const row = tabRows[r]; if (row) { const x = L.lab + (g - row.rs) * L.sw; row.cur.setAttribute("x1", x); row.cur.setAttribute("x2", x); row.cur.setAttribute("visibility", playing || offset > 0 ? "visible" : "hidden"); }
  const gi = Math.floor(g);
  tab.notes.forEach(n => n._g && n._g.classList.toggle("now", playing && gi >= n.s && gi < n.s + n.len));
}
