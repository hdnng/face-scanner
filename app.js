import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { CANON_V, TRI, CANON_UV } from './mesh.js?v=9';
import { TPOS, TTRI, TANCH, TSEL } from './head_template.js?v=1';

const $ = id => document.getElementById(id);
const ui = { status: $('status'), msg: $('msg'), bar: $('bar').firstElementChild, shots: $('shots'), meas: $('meas'), dlmsg: $('dlmsg'), ipd: $('ipd') };
const N = 468;
const inFrame = (() => { try { return window.self !== window.top; } catch { return true; } })();
let current = null, stream = null;
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const setStatus = (t, strong) => { ui.status.textContent = ''; if (strong) { const b = document.createElement('b'); b.textContent = strong + ' '; ui.status.append(b); } ui.status.append(t); };
const say = (t, err) => { ui.msg.textContent = t; ui.msg.className = 'msg' + (err ? ' err' : ''); };

/* ---------- 3D view ---------- */
const stage = $('stage');
let renderer = null;
try {
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  stage.prepend(renderer.domElement);
} catch (e) {
  console.warn('WebGL unavailable', e);
  const p = document.createElement('p'); p.style.cssText = 'position:absolute;inset:auto 16px 50% 16px;text-align:center;color:#9fc4ca';
  p.textContent = 'This browser has 3D graphics turned off, so the model can\'t be shown here. Scanning and downloads still work.';
  stage.append(p);
}
const scene = new THREE.Scene();
const cam = new THREE.PerspectiveCamera(30, 1, 0.001, 100);
const controls = new OrbitControls(cam, renderer ? renderer.domElement : stage);
controls.enableDamping = true; controls.autoRotate = !reduce; controls.autoRotateSpeed = 1.2;
controls.addEventListener('start', () => { controls.autoRotate = false; });
scene.add(new THREE.HemisphereLight(0xdff6ff, 0x1a2a30, 1.6));
const key = new THREE.DirectionalLight(0xffffff, 1.4); key.position.set(0.4, 0.5, 1); scene.add(key);
const rim = new THREE.DirectionalLight(0xfff0e6, 0.5); rim.position.set(-1, 0.3, -0.6); scene.add(rim);

const geo = new THREE.BufferGeometry();
geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(N * 2), 2));
geo.setIndex(TRI);
const matSkin = new THREE.MeshStandardMaterial({ color: 0x9fd8d2, roughness: 0.75, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
const matWire = new THREE.MeshBasicMaterial({ color: 0x3fe0d0, wireframe: true, transparent: true, opacity: 0.85 });
const matDots = new THREE.PointsMaterial({ color: 0x3fe0d0, size: 2.5, sizeAttenuation: false });
const mesh = new THREE.Mesh(geo, matSkin);
const dots = new THREE.Points(geo, matDots); dots.visible = false;
const matHead = new THREE.MeshStandardMaterial({ color: 0xc89a80, roughness: 0.85 });
const headGeo = new THREE.BufferGeometry();
const head = new THREE.Mesh(headGeo, matHead); head.visible = false;
scene.add(mesh, dots, head);
let showHead = true;
let view = 'skin';

function setPositions(pts) {
  const a = geo.attributes.position.array;
  for (let i = 0; i < N; i++) { a[i * 3] = pts[i][0]; a[i * 3 + 1] = pts[i][1]; a[i * 3 + 2] = pts[i][2]; }
  geo.attributes.position.needsUpdate = true;
  geo.computeVertexNormals(); geo.computeBoundingSphere();
}
function fit() {
  const s = (head.visible && headGeo.boundingSphere) ? headGeo.boundingSphere : geo.boundingSphere; if (!s) return;
  controls.target.copy(s.center);
  const d = s.radius / Math.sin(THREE.MathUtils.degToRad(cam.fov / 2)) * 1.4;
  cam.position.set(s.center.x, s.center.y, s.center.z + d);
  cam.near = d / 20; cam.far = d * 10; controls.minDistance = d * 0.35; controls.maxDistance = d * 4; cam.updateProjectionMatrix();
}
function setView(v) {
  view = v;
  document.querySelectorAll('.seg button[data-v]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === v)));
  mesh.visible = v !== 'dots'; dots.visible = v === 'dots';
  mesh.material = v === 'wire' ? matWire : matSkin;
  head.material = v === 'wire' ? matWire : matHead;
  head.visible = !!(current && current.head && showHead && v !== 'dots' && !stream);
}
document.querySelectorAll('.seg button[data-v]').forEach(b => b.addEventListener('click', () => setView(b.dataset.v)));
$('headBtn').addEventListener('click', () => { showHead = !showHead; $('headBtn').setAttribute('aria-pressed', String(showHead)); setView(view); });

const ro = new ResizeObserver(() => {
  const w = stage.clientWidth, h = stage.clientHeight;
  if (renderer) renderer.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix();
});
ro.observe(stage);
if (renderer) renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, cam); });

// Start with the generic face, scaled to metres, as a placeholder.
setPositions(CANON_V.map(p => [p[0] / 100, p[1] / 100, p[2] / 100])); fit(); setView('wire');

/* ---------- face AI ---------- */
let lmk = null, FaceLandmarker = null;
async function fetchWithProgress(url, onp) {
  const r = await fetch(url); if (!r.ok) throw new Error('HTTP ' + r.status + ' for ' + url);
  const total = +r.headers.get('content-length') || 0; const reader = r.body.getReader(); const parts = []; let got = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length; onp(got, total); }
  const out = new Uint8Array(got); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out;
}
const wasmBase = new URL('mp/wasm/', location.href).href;
const fileset = { wasmLoaderPath: wasmBase + 'vision_wasm_internal.js', wasmBinaryPath: wasmBase + 'vision_wasm_internal.wasm' };
// Models are stored as base64 text next to the page; decode one into bytes, showing progress.
async function loadModel(file, label, size) {
  const b64 = await fetchWithProgress(new URL('mp/' + file, location.href).href, (g, t) => {
    ui.bar.style.width = Math.min(100, g / (t || size) * 100) + '%';
    setStatus((g / 1048576).toFixed(1) + ' of ' + (size / 1048576).toFixed(1) + ' MB', label);
  });
  const bin = atob(new TextDecoder().decode(b64)); const model = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) model[i] = bin.charCodeAt(i);
  return model;
}
async function initAI() {
  try {
    ({ FaceLandmarker } = await import('./mp/vision_bundle.mjs'));
    const model = await loadModel('face_landmarker.b64.txt', 'Loading face AI', 5011464);
    setStatus('engine…', 'Starting');
    const opts = d => ({ baseOptions: { modelAssetBuffer: model, delegate: d }, runningMode: 'IMAGE', numFaces: 1, outputFacialTransformationMatrixes: true });
    try { lmk = await FaceLandmarker.createFromOptions(fileset, opts('GPU')); }
    catch (e) { console.warn('GPU failed, using CPU', e); lmk = await FaceLandmarker.createFromOptions(fileset, opts('CPU')); }
    ui.bar.style.width = '100%';
    setStatus('press Full scan to begin.', 'Ready:');
    ['full', 'snap', 'pick', 'liveBtn', 'spin'].forEach(id => $(id).disabled = false);
  } catch (e) {
    console.error(e); setStatus('could not load.', 'Face AI');
    say('The face AI failed to load: ' + (e && e.message || e) + '. Try reloading the page.', true);
  }
}
initAI();
window.addEventListener('error', e => say('Something went wrong: ' + (e.message || e), true));
window.addEventListener('unhandledrejection', e => say('Something went wrong: ' + (e.reason && e.reason.message || e.reason), true));


/* ---------- geometry helpers ---------- */
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = v => Math.hypot(v[0], v[1], v[2]);
const dist = (a, b) => len(sub(a, b));
const D = THREE.MathUtils.radToDeg;
function rotOf(r) {
  const m = r && r.facialTransformationMatrixes && r.facialTransformationMatrixes[0];
  if (!m) return null;
  const q = new THREE.Quaternion(); new THREE.Matrix4().fromArray(m.data).decompose(new THREE.Vector3(), q, new THREE.Vector3()); return q;
}
function angles(q) { if (!q) return { yaw: 0, pitch: 0 }; const e = new THREE.Euler().setFromQuaternion(q, 'YXZ'); return { yaw: D(e.y), pitch: D(e.x) }; }
const ipdM = () => { const v = parseFloat(ui.ipd.value); return (v >= 4.5 && v <= 8 ? v : 6.3) / 100; };
const copyLm = lm => lm.map(l => ({ x: l.x, y: l.y, z: l.z }));
// Image landmarks -> centred, pupil-scaled 3D points in metres (x right, y up, z toward viewer).
function normalize(lm, W, H, q) {
  let p = lm.map(l => [l.x * W, -l.y * H, -l.z * W]);
  const c = [0, 0, 0]; for (let i = 0; i < N; i++) for (let k = 0; k < 3; k++) c[k] += p[i][k] / N;
  p = p.map(v => sub(v, c));
  const s = ipdM() / dist(p[468], p[473]);
  p = p.map(v => [v[0] * s, v[1] * s, v[2] * s]);
  let un = p;
  if (q) { const inv = q.clone().invert(), t = new THREE.Vector3(); un = p.map(v => t.set(v[0], v[1], v[2]).applyQuaternion(inv).toArray()); }
  return { raw: p, un };
}
// Shape from a set of frames {lm,W,H,q}: un-rotate each, keep the version closest to the most frontal frame, average.
function shapeFrom(frames) {
  if (!frames.length) return [];
  const ref = frames.reduce((a, b) => (b.off < a.off ? b : a));
  const r = normalize(ref.lm, ref.W, ref.H, ref.q).un;
  return frames.map(f => {
    if (f === ref) return r;
    const n = normalize(f.lm, f.W, f.H, f.q);
    const err = p => p.reduce((t, v, i) => t + dist(v, r[i]), 0);
    return err(n.un) <= err(n.raw) ? n.un : n.raw;
  });
}
const avgPts = sets => sets[0].map((_, i) => [0, 1, 2].map(k => sets.reduce((t, p) => t + p[i][k], 0) / sets.length));
function snap(src, W, H, max = 1280) {
  const k = Math.min(1, max / Math.max(W, H)), c = document.createElement('canvas');
  c.width = Math.round(W * k); c.height = Math.round(H * k); c.getContext('2d').drawImage(src, 0, 0, c.width, c.height); return c;
}

/* ---------- texture atlas: each triangle painted from the view that sees it best ---------- */
function skinColor(key) {
  const ctx = key.canvas.getContext('2d', { willReadFrequently: true }); let r = 0, g = 0, b = 0, n = 0;
  for (const i of [50, 280, 205, 425, 101, 330]) {
    const x = Math.round(key.lm[i].x * key.canvas.width), y = Math.round(key.lm[i].y * key.canvas.height);
    try { const d = ctx.getImageData(x - 3, y - 3, 7, 7).data; for (let j = 0; j < d.length; j += 4) { r += d[j]; g += d[j + 1]; b += d[j + 2]; n++; } } catch {}
  }
  return n ? [r / n, g / n, b / n].map(Math.round) : [200, 160, 135];
}
function drawTri(ctx, img, src, dst, alpha, grow = 1.5) {
  const cx = (dst[0][0] + dst[1][0] + dst[2][0]) / 3, cy = (dst[0][1] + dst[1][1] + dst[2][1]) / 3;
  const [[x0, y0], [x1, y1], [x2, y2]] = src, [[u0, v0], [u1, v1], [u2, v2]] = dst;
  const den = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0); if (!den) return;
  const a = ((u1 - u0) * (y2 - y0) - (u2 - u0) * (y1 - y0)) / den, c = ((u2 - u0) * (x1 - x0) - (u1 - u0) * (x2 - x0)) / den;
  const b = ((v1 - v0) * (y2 - y0) - (v2 - v0) * (y1 - y0)) / den, d = ((v2 - v0) * (x1 - x0) - (v1 - v0) * (x2 - x0)) / den;
  ctx.save(); ctx.globalAlpha = alpha; ctx.beginPath();
  dst.forEach(([x, y], k) => { const dx = x - cx, dy = y - cy, l = Math.hypot(dx, dy) || 1, px = x + dx / l * grow, py = y + dy / l * grow; k ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
  ctx.closePath(); ctx.clip();
  ctx.setTransform(a, b, c, d, u0 - a * x0 - c * y0, v0 - b * x0 - d * y0);
  ctx.drawImage(img, 0, 0); ctx.restore();
}
// Mean colour of a view at central landmarks that every angle sees.
const MID = [1, 4, 5, 6, 8, 9, 151, 168, 195, 197, 199, 200, 18, 175];
function meanAt(k) {
  const ctx = k.canvas.getContext('2d', { willReadFrequently: true }), m = [0, 0, 0]; let n = 0;
  for (const i of MID) {
    const x = Math.round(k.lm[i].x * k.canvas.width), y = Math.round(k.lm[i].y * k.canvas.height);
    try { const d = ctx.getImageData(x - 4, y - 4, 9, 9).data; for (let j = 0; j < d.length; j += 4) { m[0] += d[j]; m[1] += d[j + 1]; m[2] += d[j + 2]; n++; } } catch {}
  }
  return n ? m.map(v => v / n) : null;
}
// Copy of a view with its colour scaled to match the front view.
function matched(k, ref) {
  const m = meanAt(k); if (!m || !ref) return k.canvas;
  const g = m.map((v, i) => Math.min(1.5, Math.max(0.67, ref[i] / Math.max(v, 1))));
  const c = document.createElement('canvas'); c.width = k.canvas.width; c.height = k.canvas.height;
  const ctx = c.getContext('2d'); ctx.drawImage(k.canvas, 0, 0);
  const im = ctx.getImageData(0, 0, c.width, c.height), d = im.data;
  for (let j = 0; j < d.length; j += 4) { d[j] = d[j] * g[0]; d[j + 1] = d[j + 1] * g[1]; d[j + 2] = d[j + 2] * g[2]; }
  ctx.putImageData(im, 0, 0); return c;
}
// Mesh topology: distance (in edges) of each vertex from the open border of the face mask.
const BORDER_HOP = (() => {
  const ec = new Map(), nb = Array.from({ length: N }, () => new Set());
  for (let t = 0; t < TRI.length; t += 3) for (let k = 0; k < 3; k++) {
    const a = TRI[t + k], b = TRI[t + (k + 1) % 3], key = a < b ? a + ',' + b : b + ',' + a;
    ec.set(key, (ec.get(key) || 0) + 1); nb[a].add(b); nb[b].add(a);
  }
  const hop = new Array(N).fill(99); let fr = [];
  // open edges form several loops (eyes, mouth, outer rim): keep only the longest, the outer rim
  const be = new Map();
  for (const [key, n] of ec) if (n === 1) { const [a, b] = key.split(',').map(Number); (be.get(a) || be.set(a, []).get(a)).push(b); (be.get(b) || be.set(b, []).get(b)).push(a); }
  const seen = new Set(); let rim = [];
  for (const st of be.keys()) {
    if (seen.has(st)) continue; const comp = [], q = [st]; seen.add(st);
    while (q.length) { const v = q.pop(); comp.push(v); for (const n of be.get(v)) if (!seen.has(n)) { seen.add(n); q.push(n); } }
    if (comp.length > rim.length) rim = comp;
  }
  for (const v of rim) { hop[v] = 0; fr.push(v); }
  for (let h = 1; fr.length; h++) { const nx = []; for (const v of fr) for (const n of nb[v]) if (hop[n] > h) { hop[n] = h; nx.push(n); } fr = nx; }
  return hop;
})();
// Triangles hidden behind other parts of the face (e.g. the cheek behind the nose in a side view).
function occludedTris(k) {
  const l = k.lm, nt = TRI.length / 3, P = TRI.map(i => l[i]);
  const box = [], occ = new Uint8Array(nt);
  for (let t = 0; t < nt; t++) { const a = P[t * 3], b = P[t * 3 + 1], c = P[t * 3 + 2];
    box.push([Math.min(a.x, b.x, c.x), Math.max(a.x, b.x, c.x), Math.min(a.y, b.y, c.y), Math.max(a.y, b.y, c.y)]); }
  for (let t = 0; t < nt; t++) {
    const a = P[t * 3], b = P[t * 3 + 1], c = P[t * 3 + 2], x = (a.x + b.x + c.x) / 3, y = (a.y + b.y + c.y) / 3, z = (a.z + b.z + c.z) / 3;
    for (let o = 0; o < nt; o++) {
      if (o === t) continue; const B = box[o]; if (x < B[0] || x > B[1] || y < B[2] || y > B[3]) continue;
      const p = P[o * 3], q = P[o * 3 + 1], r = P[o * 3 + 2];
      const den = (q.y - r.y) * (p.x - r.x) + (r.x - q.x) * (p.y - r.y); if (!den) continue;
      const u = ((q.y - r.y) * (x - r.x) + (r.x - q.x) * (y - r.y)) / den, v = ((r.y - p.y) * (x - r.x) + (p.x - r.x) * (y - r.y)) / den, w = 1 - u - v;
      if (u < 0 || v < 0 || w < 0) continue;
      if (u * p.z + v * q.z + w * r.z < z - 0.02) { occ[t] = 1; break; }
    }
  }
  return occ;
}
// Skin tone: median colour of the front view around the cheeks and jaw, just inside the mask edge.
function skinTone(k) {
  const ctx = k.canvas.getContext('2d', { willReadFrequently: true }), cs = [];
  for (let i = 0; i < N; i++) {
    if (BORDER_HOP[i] < 2 || BORDER_HOP[i] > 5 || CANON_V[i][1] > 2) continue;
    const x = Math.round(k.lm[i].x * k.canvas.width), y = Math.round(k.lm[i].y * k.canvas.height);
    try { const d = ctx.getImageData(x - 2, y - 2, 5, 5).data; let r = 0, g = 0, b = 0; for (let j = 0; j < d.length; j += 4) { r += d[j]; g += d[j + 1]; b += d[j + 2]; } cs.push([r / 25, g / 25, b / 25]); } catch {}
  }
  if (!cs.length) return skinColor(k);
  const med = c => { const v = cs.map(x => x[c]).sort((a, b) => a - b); return Math.round(v[v.length >> 1]); };
  return [med(0), med(1), med(2)];
}
function bakeAtlas(keys, skin, S = 2048) {
  const c = document.createElement('canvas'); c.width = c.height = S; const ctx = c.getContext('2d');
  ctx.fillStyle = `rgb(${skin.join(',')})`; ctx.fillRect(0, 0, S, S);
  const front = keys.reduce((a, b) => (b.off < a.off ? b : a));
  const area = (k, a, b, d) => { const l = k.lm; return ((l[b].x - l[a].x) * (l[d].y - l[a].y) - (l[d].x - l[a].x) * (l[b].y - l[a].y)) * k.canvas.width * k.canvas.height / 2; };
  let sgn = 0; for (let t = 0; t < TRI.length; t += 3) sgn += area(front, TRI[t], TRI[t + 1], TRI[t + 2]); sgn = Math.sign(sgn) || 1;
  const nt = TRI.length / 3, ids = t => [TRI[t * 3], TRI[t * 3 + 1], TRI[t * 3 + 2]];
  const score = k => Array.from({ length: nt }, (_, t) => area(k, ...ids(t)) * sgn / (k.canvas.width * k.canvas.height));
  const dst = t => ids(t).map(i => [CANON_UV[i][0] * S, (1 - CANON_UV[i][1]) * S]);
  const src = (k, t) => { const W = k.canvas.width, H = k.canvas.height; return ids(t).map(i => [k.lm[i].x * W, k.lm[i].y * H]); };
  const fs = score(front);
  // 1) the front view everywhere it can see
  const focc = new Uint8Array(nt); // the front view sees the whole face
  for (let t = 0; t < nt; t++) if (fs[t] > 0 && !focc[t]) drawTri(ctx, front.canvas, src(front, t), dst(t), 1);
  // 2) other views only where they see clearly better, faded in smoothly and colour-matched
  const ref = meanAt(front);
  const others = keys.filter(k => k !== front).sort((a, b) => a.off - b.off);
  for (const k of others) {
    const ks = score(k), w = new Float32Array(nt), kocc = occludedTris(k);
    for (let t = 0; t < nt; t++) {
      if (ks[t] <= 0 || kocc[t]) { ks[t] = 0; continue; }
      if (fs[t] > 0 && !focc[t] && ids(t).every(i => Math.abs(CANON_V[i][0]) < 2.6)) continue; /* centre of the face: front view only */ const r = fs[t] > 1e-9 && !focc[t] ? ks[t] / fs[t] : 9; w[t] = Math.min(1, Math.max(0, (r - 1.3) / 1.2)); }
    // smooth weights over neighbouring triangles (via shared vertices) so there are no hard edges
    const vw = new Float32Array(N), vc = new Float32Array(N);
    for (let t = 0; t < nt; t++) for (const i of ids(t)) { vw[i] += w[t]; vc[i]++; }
    for (let i = 0; i < N; i++) vw[i] = vc[i] ? vw[i] / vc[i] : 0;
    const img = matched(k, ref);
    for (let t = 0; t < nt; t++) {
      if (ks[t] <= 0) continue;
      const a = ids(t).reduce((s, i) => s + vw[i], 0) / 3;
      if (a > 0.03) drawTri(ctx, img, src(k, t), dst(t), a, a > 0.97 ? 1.5 : 0.6);
    }
  }
  // the gap between the lips: paint it with a darkened lip colour instead of teeth or a light crease
  const LIPS_IN = new Set([78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 191, 80, 81, 82, 13, 312, 311, 310, 415]);
  const fctx = front.canvas.getContext('2d', { willReadFrequently: true }), lip = [0, 0, 0]; let ln = 0;
  for (const i of [0, 17, 37, 267, 84, 314]) {
    const x = Math.round(front.lm[i].x * front.canvas.width), y = Math.round(front.lm[i].y * front.canvas.height);
    try { const d = fctx.getImageData(x - 1, y - 1, 3, 3).data; for (let j = 0; j < d.length; j += 4) { lip[0] += d[j]; lip[1] += d[j + 1]; lip[2] += d[j + 2]; ln++; } } catch {}
  }
  if (ln) {
    ctx.fillStyle = `rgb(${lip.map(v => Math.round(v / ln * 0.72)).join(',')})`;
    for (let t = 0; t < nt; t++) {
      if (!ids(t).every(i => LIPS_IN.has(i))) continue;
      const d = dst(t); ctx.beginPath(); d.forEach(([x, y], j) => (j ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.fill();
    }
  }
  // fade the outer rim of the face into the head's skin colour
  const fade = [1, 0.8, 0.55, 0.32, 0.15, 0.05], va = i => fade[BORDER_HOP[i]] || 0;
  ctx.fillStyle = `rgb(${skin.join(',')})`;
  for (let t = 0; t < nt; t++) {
    const a = ids(t).reduce((s, i) => s + va(i), 0) / 3; if (a < 0.02) continue;
    const d = dst(t), cx = (d[0][0] + d[1][0] + d[2][0]) / 3, cy = (d[0][1] + d[1][1] + d[2][1]) / 3;
    ctx.save(); ctx.globalAlpha = a; ctx.beginPath();
    d.forEach(([x, y], j) => { const dx = x - cx, dy = y - cy, l = Math.hypot(dx, dy) || 1, px = x + dx / l * 0.6, py = y + dy / l * 0.6; j ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
    ctx.closePath(); ctx.fill(); ctx.restore();
  }
  return c;
}

/* ---------- full head: a template head bent onto the scanned face ---------- */
// Fit the template head to a scanned face. Step 1 scales the whole template so its face matches the scan's
// width and height (depth follows their mean), which keeps the skull in proportion. Step 2 bends only the face
// area onto the exact landmarks, with a smooth falloff, so the back of the head is never distorted.
function warpTemplate(pts) {
  const A = i => [TANCH[i * 3], TANCH[i * 3 + 1], TANCH[i * 3 + 2]];
  const mx = [0, 0, 0], my = [0, 0, 0];
  for (let i = 0; i < N; i++) { const x = A(i); for (let k = 0; k < 3; k++) { mx[k] += x[k] / N; my[k] += pts[i][k] / N; } }
  const sc = [0, 1].map(k => { let num = 0, den = 0; for (let i = 0; i < N; i++) { const dx = A(i)[k] - mx[k]; num += dx * (pts[i][k] - my[k]); den += dx * dx; } return num / den; });
  sc.push((sc[0] + sc[1]) / 2);
  const tf = q => [0, 1, 2].map(k => (q[k] - mx[k]) * sc[k] + my[k]);
  const n = TSEL.length, X = TSEL.map(i => tf(A(i))), S2 = 2 * 0.022 * 0.022;
  const M = Array.from({ length: n }, () => new Float64Array(n + 3));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) M[i][j] = Math.exp(-(dist(X[i], X[j]) ** 2) / S2) + (i === j ? 0.05 : 0);
    for (let k = 0; k < 3; k++) M[i][n + k] = pts[TSEL[i]][k] - X[i][k];
  }
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) if (r !== c && M[r][c]) { const f = M[r][c] / M[c][c]; for (let k = c; k < n + 3; k++) M[r][k] -= f * M[c][k]; }
  }
  const W = M.map((row, i) => [row[n] / row[i], row[n + 1] / row[i], row[n + 2] / row[i]]);
  const out = new Float32Array(TPOS.length);
  for (let v = 0; v < TPOS.length; v += 3) {
    const q = tf([TPOS[v], TPOS[v + 1], TPOS[v + 2]]);
    for (let i = 0; i < n; i++) { const g = Math.exp(-(dist(q, X[i]) ** 2) / S2); if (g > 1e-4) for (let k = 0; k < 3; k++) q[k] += W[i][k] * g; }
    out[v] = q[0]; out[v + 1] = q[1]; out[v + 2] = q[2];
  }
  return out;
}
function buildHead(pts, skin = [200, 160, 135]) {
  const fw = dist(pts[234], pts[454]), fh = dist(pts[10], pts[152]);
  const a = fw * 0.6, b = fh * 0.66, d = fw * 0.8;
  const cz = (pts[234][2] + pts[454][2]) / 2 - 0.3 * d;
  const ctr = new THREE.Vector3((pts[234][0] + pts[454][0]) / 2, (pts[10][1] + pts[152][1]) / 2 + fh * 0.1, cz);
  // the skull is a real head (template) bent onto the scanned face, so skull, ears and neck stay in proportion with it
  const K = 1, fixed = [], dirs = [];
  const face = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })); face.updateMatrixWorld();
  const ray = new THREE.Raycaster(), dir = new THREE.Vector3(), pt = new THREE.Vector3();
  const P = Array.from(warpTemplate(pts)), last = P.length / 3 - 1, idx = Array.from(TTRI);
  // size the skull from the scanned face with adult proportions, so it is never bigger than the face calls for:
  // skull breadth about 1.10 x cheekbone width, nose-bridge-to-back about 1.5 x cheekbone width, and the crown
  // about 0.19 x (forehead top to chin) above the top of the scanned forehead. The face snap below pulls the face area back onto the scan.
  {
    const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    const biz = dist(pts[234], pts[454]), yb = pts[168][1], zf = pts[168][2], xc = (pts[234][0] + pts[454][0]) / 2;
    const wv = []; for (let i = 0; i < P.length; i += 3) { const p = [P[i], P[i + 1], P[i + 2]]; let m = Infinity; for (let j = 0; j < N; j++) m = Math.min(m, dist(pts[j], p)); wv.push(0.6 + 0.4 * ss(0.008, 0.05, m)); }
    let x0 = Infinity, x1 = -Infinity, zb = Infinity;
    for (let i = 0; i < P.length; i += 3) { if (P[i + 1] > yb && P[i + 1] < yb + 0.07) { x0 = Math.min(x0, P[i]); x1 = Math.max(x1, P[i]); } if (P[i + 1] > yb - 0.03) zb = Math.min(zb, P[i + 2]); }
    const sx = Math.min(1, Math.max(0.7, 1.10 * biz / (x1 - x0))), sz = Math.min(1, Math.max(0.75, 1.5 * biz / (zf - zb)));
    for (let i = 0, v = 0; i < P.length; i += 3, v++) {
      const w = wv[v]; P[i] = xc + (P[i] - xc) * (1 + (sx - 1) * w); P[i + 2] = zf + (P[i + 2] - zf) * (1 + (sz - 1) * w);
    }
    // crown: even scale above the brow (a round skull stays round), easing in over 3 cm so there is no crease
    const want = pts[10][1] + 0.19 * (pts[10][1] - pts[152][1]), ew = 0.03;
    let top = -Infinity; for (let i = 1; i < P.length; i += 3) top = Math.max(top, P[i]);
    const T = top - yb, f = Math.min(1, Math.max(0.5, (want - yb - ew / 2) / (T - ew / 2)));
    for (let i = 1; i < P.length; i += 3) { const d = P[i] - yb; if (d <= 0) continue;
      P[i] = yb + (d < ew ? d - (1 - f) * d * d / (2 * ew) : ew * (1 + f) / 2 + f * (d - ew)); }
    window.__headDims = { sx, sz, f, biz, breadth: (x1 - x0) * sx, length: (zf - zb) * sz, topAboveForehead: want - pts[10][1] };
  }
  const P0 = P.slice();
  for (let i = 0; i <= last; i++) {
    pt.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]); const r = pt.distanceTo(ctr);
    dir.copy(pt).sub(ctr).normalize(); ray.set(ctr, dir);
    // template points that lie on the face area snap onto the scanned face; the face then covers them
    const hit = dir.z > -0.2 ? ray.intersectObject(face, false)[0] : null;
    let near = Infinity; if (hit) for (let j = 0; j < N; j++) { const dd = dist(pts[j], [pt.x, pt.y, pt.z]); if (dd < near) near = dd; }
    if (hit && near < 0.015 && Math.abs(hit.distance - r) < 0.025) { P[i * 3] = hit.point.x; P[i * 3 + 1] = hit.point.y; P[i * 3 + 2] = hit.point.z; fixed.push(true); }
    else {
      // a template point that would poke out through the face (eye corners, lips, chin) goes just behind it
      if (hit && r > hit.distance - 0.004) { const d = Math.max(0, hit.distance - 0.006); P[i * 3] = ctr.x + dir.x * d; P[i * 3 + 1] = ctr.y + dir.y * d; P[i * 3 + 2] = ctr.z + dir.z * d; }
      fixed.push(false);
    }
    dirs.push(dir.x, dir.y, dir.z);
  }
  // smooth the band around the face edge so the skull blends into it
  const nb = Array.from({ length: last + 1 }, () => new Set());
  for (let t = 0; t < idx.length; t += 3) for (let k = 0; k < 3; k++) { nb[idx[t + k]].add(idx[t + (k + 1) % 3]); nb[idx[t + k]].add(idx[t + (k + 2) % 3]); }
  // spread the face snap smoothly over the skull (harmonic blend of the move over ~12 rings),
  // so the forehead and temples flow into the scanned face without a crease
  {
    const R = 12, ring = fixed.map(f => (f ? 0 : Infinity)); let fq = ring.map((h, i) => (h === 0 ? i : -1)).filter(i => i >= 0);
    for (let h = 1; h <= R && fq.length; h++) { const nx = []; for (const i of fq) for (const n of nb[i]) if (ring[n] === Infinity) { ring[n] = h; nx.push(n); } fq = nx; }
    const D = new Float32Array(P.length); for (let i = 0; i <= last; i++) if (fixed[i]) for (let k = 0; k < 3; k++) D[i * 3 + k] = P[i * 3 + k] - P0[i * 3 + k];
    for (let it = 0; it < 60; it++) for (let i = 0; i <= last; i++) {
      if (!(ring[i] > 0 && ring[i] < R)) continue;
      let x = 0, y = 0, z = 0; for (const n of nb[i]) { x += D[n * 3]; y += D[n * 3 + 1]; z += D[n * 3 + 2]; }
      const s = nb[i].size; D[i * 3] = x / s; D[i * 3 + 1] = y / s; D[i * 3 + 2] = z / s;
    }
    for (let i = 0; i <= last; i++) if (!fixed[i] && ring[i] < R) for (let k = 0; k < 3; k++) P[i * 3 + k] += D[i * 3 + k];
  }
  // a 360° scan only colours the head (its carved shape runs larger than the real head)
  if (hull) { hull.yCut = pts[152][1] - fh * 0.38; seatFace(hull, pts); }
  // skull points under the face sink deeper the further they are from the face edge, so the face always covers them
  const deep = fixed.map(f => (f ? Infinity : 0)); let fr = deep.map((h, i) => (h === 0 ? i : -1)).filter(i => i >= 0);
  for (let h = 1; fr.length; h++) { const nx = []; for (const i of fr) for (const n of nb[i]) if (deep[n] === Infinity) { deep[n] = h; nx.push(n); } fr = nx; }
  for (let i = 0; i <= last; i++) if (fixed[i]) {
    const m = Math.min(0.0006 + 0.004 / K * (deep[i] - 1), 0.02);
    for (let k = 0; k < 3; k++) P[i * 3 + k] -= dirs[i * 3 + k] * m;
  }
  const hop = fixed.map(f => (f ? 0 : Infinity)); let frontier = hop.map((h, i) => (h === 0 ? i : -1)).filter(i => i >= 0);
  // the template already meets the face edge, so only a light blend is needed (strong smoothing shrinks the skull)
  for (let h = 1; h <= 9 && frontier.length; h++) { const nx = []; for (const i of frontier) for (const n of nb[i]) if (hop[n] === Infinity) { hop[n] = h; nx.push(n); } frontier = nx; }
  for (let it = 0; it < 4; it++) for (let i = 0; i <= last; i++) {
    if (!(hop[i] > 0 && hop[i] <= 3)) continue;
    let x = 0, y = 0, z = 0; for (const n of nb[i]) { x += P[n * 3]; y += P[n * 3 + 1]; z += P[n * 3 + 2]; }
    const k = nb[i].size, w = 0.5; P[i * 3] += (x / k - P[i * 3]) * w; P[i * 3 + 1] += (y / k - P[i * 3 + 1]) * w; P[i * 3 + 2] += (z / k - P[i * 3 + 2]) * w;
  }
  // last check after all the blending: any skull point still in front of (or on) the face goes 5 mm behind it,
  // so no skin-coloured patch shows through at the eye corners, lips or chin
  for (let i = 0; i <= last; i++) {
    if (fixed[i]) continue;
    pt.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]); const r = pt.distanceTo(ctr);
    dir.copy(pt).sub(ctr).normalize(); if (dir.z < -0.2) continue; ray.set(ctr, dir);
    const hit = ray.intersectObject(face, false)[0];
    if (hit && r > hit.distance - 0.005) { const d = Math.max(0, hit.distance - 0.005); P[i * 3] = ctr.x + dir.x * d; P[i * 3 + 1] = ctr.y + dir.y * d; P[i * 3 + 2] = ctr.z + dir.z * d; }
  }
  // drop the skull's triangles that sit fully behind the face: the face covers them, and leaving them in
  // lets them flicker through on phone GPUs
  const keep = [];
  for (let t = 0; t < idx.length; t += 3) { const a = idx[t], b = idx[t + 1], c = idx[t + 2]; if (!(deep[a] >= 2 && deep[b] >= 2 && deep[c] >= 2)) keep.push(a, b, c); }
  let col = null;
  if (hull && !location.search.includes('nohair')) {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3)); g.setIndex(keep); g.computeVertexNormals();
    const nr = g.attributes.normal.array; col = new Float32Array(P.length); const tmp = new THREE.Color();
    // the video is usually darker or tinted compared to the close face scan: scale its colours to match the face skin
    const gain = hull.skin ? skin.map((v, k) => Math.min(1.8, Math.max(0.6, v / Math.max(hull.skin[k], 1)))) : [1, 1, 1];
    for (let i = 0; i <= last; i++) {
      const hc = hullColor(hull, [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]], [nr[i * 3], nr[i * 3 + 1], nr[i * 3 + 2]]);
      let c = hc ? hc.slice(0, 3).map((v, k) => Math.min(255, v * gain[k])) : skin;
      // next to the face edge, fade skin into the face scan's tone; leave hair (the hairline) as it is
      const hb = hop[i] / (4 * K); if (hb < 1) { const w = (1 - hb) * (1 - hb) * (hc ? 1 - hc[3] : 1); c = c.map((v, k) => v * (1 - w) + skin[k] * w); }
      tmp.setRGB(c[0] / 255, c[1] / 255, c[2] / 255, THREE.SRGBColorSpace); col[i * 3] = tmp.r; col[i * 3 + 1] = tmp.g; col[i * 3 + 2] = tmp.b;
    }
  }
  return { pos: new Float32Array(P), idx: keep, ctr: ctr.toArray(), col };
}

/* ---------- shots ---------- */
// A shot: {thumb, keys:[{canvas,lm,off}], shapes:[pts478], label}
const shots = [];

async function loadImage(file) {
  const url = URL.createObjectURL(file);
  try { const img = new Image(); img.src = url; await img.decode(); return snap(img, img.naturalWidth, img.naturalHeight, 1600); }
  finally { URL.revokeObjectURL(url); }
}
async function setMode(m) { if (lmk._mode !== m) { await lmk.setOptions({ runningMode: m }); lmk._mode = m; } }
async function addFiles(files) {
  if (!lmk || !files.length) return;
  stopLive(); await setMode('IMAGE');
  let added = 0, missed = 0, failed = null;
  for (const f of files) {
    setStatus('your photo…', 'Scanning');
    try {
      const cv = await loadImage(f);
      const r = lmk.detect(cv);
      if (!r.faceLandmarks || !r.faceLandmarks.length) { missed++; continue; }
      const q = rotOf(r), an = angles(q), off = Math.abs(an.yaw) + Math.abs(an.pitch), lm = copyLm(r.faceLandmarks[0]);
      const fr = { lm, W: cv.width, H: cv.height, q, off };
      shots.push({ thumb: cv.toDataURL('image/jpeg', 0.6), label: 'Photo', keys: [{ canvas: cv, lm, off }], shapes: off <= 40 ? shapeFrom([fr]) : [] });
      added++;
    } catch (e) { console.error(e); failed = e; }
  }
  rebuild();
  if (failed && !added) { say('Scanning failed in this browser: ' + (failed.message || failed) + '. Try Safari or Chrome with 3D graphics on.', true); return; }
  if (missed) say(missed === 1 && !added ? 'No face found in that photo. Try again with your whole face in frame and better light.' : `Added ${added}, skipped ${missed} photo${missed > 1 ? 's' : ''} where no face was found.`, !added);
  else say('Scanned. For the best result use Full scan, which records every side of your face in one take.');
}

/* ---------- full scan session (live camera or recorded video) ---------- */
class Session {
  constructor() { this.bins = {}; this.frames = []; this.n = 0; }
  add(r, src, W, H) {
    if (!r.faceLandmarks || !r.faceLandmarks.length) return null;
    this.n++;
    const q = rotOf(r), an = angles(q), off = Math.abs(an.yaw) + Math.abs(an.pitch), lm = copyLm(r.faceLandmarks[0]);
    if (off < 40 && this.frames.length < 600) this.frames.push({ lm, W, H, q, off });
    const ay = Math.abs(an.yaw), ap = Math.abs(an.pitch);
    let bin, score, ang;
    if (ay < 8 && ap < 8) { bin = 'front'; score = -off; ang = 0; }
    else if (ay >= ap && ay >= 15) { bin = an.yaw > 0 ? 'yawP' : 'yawN'; ang = ay; score = -Math.abs(ay - 35); }
    else if (ap > ay && ap >= 12) { bin = an.pitch > 0 ? 'pitchP' : 'pitchN'; ang = ap; score = -Math.abs(ap - 25); }
    if (bin && (!this.bins[bin] || score > this.bins[bin].score)) this.bins[bin] = { score, ang, off, lm, canvas: snap(src, W, H) };
    return an;
  }
  build() {
    const keys = Object.values(this.bins);
    if (!this.frames.length || !keys.length) return null;
    const sorted = [...this.frames].sort((x, y) => x.off - y.off);
    let use = sorted.filter(f => f.off < 18); if (use.length < 10) use = sorted.slice(0, 20);
    const step = Math.max(1, Math.floor(use.length / 60));
    const front = this.bins.front || keys.reduce((a, b) => (b.off < a.off ? b : a));
    return { thumb: front.canvas.toDataURL('image/jpeg', 0.6), label: 'Full scan', keys, shapes: shapeFrom(use.filter((_, i) => i % step === 0)) };
  }
}
const STEPS = [
  { t: 'Look straight at the camera', ok: s => s.bins.front && s.frames.filter(f => f.off < 18).length >= 25 },
  { t: 'Slowly turn your head to one side', ok: s => (s.bins.yawP && s.bins.yawP.ang >= 28) || (s.bins.yawN && s.bins.yawN.ang >= 28) },
  { t: 'Now slowly turn to the other side', ok: s => s.bins.yawP && s.bins.yawN && s.bins.yawP.ang >= 28 && s.bins.yawN.ang >= 28 },
  { t: 'Tilt your chin up', ok: s => s.bins.pitchP || s.bins.pitchN, skip: 7000 },
  { t: 'Now tilt your chin down', ok: s => s.bins.pitchP && s.bins.pitchN, skip: 7000 }
];
const prompt = $('prompt');
const showPrompt = (t, i) => { prompt.hidden = !t; prompt.firstElementChild.textContent = t || ''; prompt.lastElementChild.textContent = i != null ? `Step ${i + 1} of ${STEPS.length}` : ''; };

function finishSession(sess) {
  const shot = sess.build();
  if (!shot) { say('The scan did not catch your face clearly. Try again in better light, with your whole face in view.', true); rebuild(); return; }
  shots.push(shot); rebuild();
  const miss = ['yawP', 'yawN'].filter(b => !sess.bins[b]).length;
  say(miss ? 'Scanned, but one side of your face was missed, so that side uses skin colour. Run Full scan again and turn a little further.' : 'Full scan done. Rotate the head to check it, then download.');
}

// Open a chosen video and wait until frames can be read. iPhone Safari only loads a video once it is in the page
// and has been asked to play, and may never send loadeddata otherwise, so nudge it and give up with a message.
async function openVideo(v) {
  setStatus('opening the video…', 'Please wait:');
  await new Promise((ok, no) => {
    const done = () => { clearTimeout(tm); ok(); };
    const tm = setTimeout(() => no(new Error('the video did not load in this browser. Try a shorter video, or record it with the camera set to "Most Compatible"')), 20000);
    v.onloadeddata = done; v.oncanplay = done;
    v.onerror = () => { clearTimeout(tm); no(new Error('this video format could not be opened')); };
    v.load(); const p = v.play(); if (p && p.catch) p.catch(() => {});
  });
  v.pause();
}
// Recorded video: works everywhere, including inside the Claude viewer.
async function scanVideo(file) {
  stopLive(); await setMode('VIDEO');
  const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.setAttribute('playsinline', ''); v.preload = 'auto';
  v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none'; document.body.append(v);
  const url = URL.createObjectURL(file); v.src = url;
  try {
    await openVideo(v);
    const dur = v.duration && isFinite(v.duration) ? v.duration : 10, step = Math.max(dur / 150, 1 / 20);
    const sess = new Session(); let ts = performance.now();
    for (let t = 0.05; t < dur; t += step) {
      await new Promise(ok => { v.onseeked = ok; v.currentTime = t; });
      ts += 50; sess.add(lmk.detectForVideo(v, ts), v, v.videoWidth, v.videoHeight);
      const pc = Math.round(t / dur * 100); ui.bar.style.width = pc + '%'; setStatus(pc + '%', 'Reading video');
    }
    ui.bar.style.width = '100%';
    if (!sess.n) { say('No face found in that video. Hold the phone at arm\'s length with your whole face in view.', true); rebuild(); return; }
    setStatus('building your head…', 'Almost done:');
    await new Promise(r => setTimeout(r, 30));
    finishSession(sess);
  } catch (e) { console.error(e); say('Could not read the video: ' + (e.message || e), true); rebuild(); }
  finally { URL.revokeObjectURL(url); v.remove(); }
}

/* ---------- live camera (works when the page is hosted on its own site) ---------- */
const vid = $('vid'); let liveTex = null, grab = null, lastT = -1, guided = null;
async function startLive() {
  if (stream) return true;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
  } catch (e) {
    console.warn(e);
    say('The camera is blocked here. Use Full scan, which records a short video with your camera app instead.', true);
    return false;
  }
  vid.srcObject = stream; await vid.play(); vid.style.display = 'block';
  await setMode('VIDEO');
  liveTex = new THREE.VideoTexture(vid); liveTex.colorSpace = THREE.SRGBColorSpace;
  matSkin.map = liveTex; matSkin.color.set(0xffffff); matSkin.needsUpdate = true; head.visible = false;
  $('liveBtn').textContent = 'Stop camera';
  let fitted = false;
  const tick = () => {
    if (!stream) return;
    if (vid.readyState >= 2 && vid.currentTime !== lastT) {
      lastT = vid.currentTime;
      const W = vid.videoWidth, H = vid.videoHeight;
      const r = lmk.detectForVideo(vid, performance.now());
      if (r.faceLandmarks && r.faceLandmarks.length) {
        const lm = r.faceLandmarks[0];
        setPositions(normalize(lm, W, H, null).raw);
        const uv = geo.attributes.uv.array; for (let i = 0; i < N; i++) { uv[i * 2] = lm[i].x; uv[i * 2 + 1] = 1 - lm[i].y; }
        geo.attributes.uv.needsUpdate = true;
        if (!fitted) { fit(); fitted = true; if (view === 'wire') setView('skin'); }
        if (guided) {
          guided.sess.add(r, vid, W, H);
          const st = STEPS[guided.i];
          if (st.ok(guided.sess) || (st.skip && performance.now() - guided.t0 > st.skip)) {
            guided.i++; guided.t0 = performance.now();
            if (guided.i >= STEPS.length) { const s = guided.sess; guided = null; showPrompt(null); stopLive(); finishSession(s); return; }
            showPrompt(STEPS[guided.i].t, guided.i);
          }
          setStatus('follow the prompt.', 'Scanning:');
        } else setStatus('tracking your face.', 'Live:');
      } else setStatus('no face in view.', 'Live:');
    }
    vid.requestVideoFrameCallback ? vid.requestVideoFrameCallback(tick) : requestAnimationFrame(tick);
  };
  tick();
  return true;
}
function stopLive() {
  if (!stream) return;
  stream.getTracks().forEach(t => t.stop()); stream = null; vid.style.display = 'none';
  if (liveTex) { liveTex.dispose(); liveTex = null; }
  guided = null; showPrompt(null);
  $('liveBtn').textContent = 'Live camera';
  if (!current) { matSkin.map = null; matSkin.color.set(0x9fd8d2); matSkin.needsUpdate = true; }
  else applyCurrent();
}
async function fullScan() {
  if (inFrame || !navigator.mediaDevices) {
    say('Your camera opens in video mode. Record about 10 seconds: look straight, slowly turn left, then right, then tilt up and down. Then tap Use Video.');
    $('fileVid').click(); return;
  }
  if (!(await startLive())) { $('fileVid').click(); return; }
  guided = { sess: new Session(), i: 0, t0: performance.now() };
  showPrompt(STEPS[0].t, 0); say('Follow the prompts on the 3D view. Move slowly.');
}

/* ---------- 360° head: head + hair shape carved from a turn-around video ---------- */
// Phone fixed on a stand, the person turns one full circle on a swivel chair. Every sampled frame gives a
// head silhouette (hair, face and neck skin) and, while the face is visible, the turn angle. A point belongs
// to the head when it falls inside the silhouette in (almost) every frame: the visual hull.
let seg = null, hull = null;
const HEADCLS = [0, 1, 1, 1, 0, 1]; // background, hair, body skin, face skin, clothes, accessories
async function initSeg() {
  if (seg) return seg;
  const { ImageSegmenter } = await import('./mp/vision_bundle.mjs');
  const model = await loadModel('selfie_multiclass.b64.txt', 'Loading head AI', 21829116);
  const opts = d => ({ baseOptions: { modelAssetBuffer: model, delegate: d }, runningMode: 'IMAGE', outputCategoryMask: true, outputConfidenceMasks: false });
  try { seg = await ImageSegmenter.createFromOptions(fileset, opts('GPU')); }
  catch (e) { console.warn('GPU failed, using CPU', e); seg = await ImageSegmenter.createFromOptions(fileset, opts('CPU')); }
  return seg;
}
function segMask(src) {
  const r = seg.segment(src), m = r.categoryMask;
  const out = { mask: new Uint8Array(m.getAsUint8Array()), mw: m.width, mh: m.height };
  if (r.close) r.close();
  return out;
}
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; };
const lmCentroid = (lm, W, H) => { let u = 0, v = 0; for (let i = 0; i < N; i++) { u += lm[i].x * W; v += lm[i].y * H; } return [u / N, v / N]; };

// Turn angle for every frame. The face is visible at the start and again at the end of the turn. MediaPipe's
// yaw is reliable in sign and near zero but under-reads large turns, so only use it to find the two moments
// the face points straight at the camera, and assume a steady turn in between.
function turnAngles(frames) {
  const seen = frames.filter(f => f.yaw != null && Math.abs(f.yaw) < 65);
  if (seen.length < 6) return null;
  let gi = -1, gap = 0;
  for (let i = 1; i < seen.length; i++) if (seen[i].t - seen[i - 1].t > gap) { gap = seen[i].t - seen[i - 1].t; gi = i; }
  const A = seen.slice(0, gi), B = seen.slice(gi);
  if (A.length < 3 || B.length < 3) return null;
  // time where a straight line through the turning frames crosses yaw 0
  const zero = s => { s = s.filter(f => Math.abs(f.yaw) > 3 && Math.abs(f.yaw) < 45); if (s.length < 2) return null;
    const mt = s.reduce((t, f) => t + f.t, 0) / s.length, my = s.reduce((t, f) => t + f.yaw, 0) / s.length;
    let num = 0, den = 0; for (const f of s) { num += (f.t - mt) * (f.yaw - my); den += (f.t - mt) ** 2; }
    const k = den ? num / den : 0; return k ? { t: mt - my / k, k } : null; };
  const za = zero(A.slice(A.findIndex(f => Math.abs(f.yaw) > 3))), zb = zero(B.slice(0, B.length - [...B].reverse().findIndex(f => Math.abs(f.yaw) > 3)));
  if (!za || !zb || zb.t - za.t < 2 || Math.sign(za.k) !== Math.sign(zb.k)) return null;
  const dir = Math.sign(za.k);
  for (const f of frames) f.ang = Math.min(1, Math.max(0, (f.t - za.t) / (zb.t - za.t))) * 360 * dir;
  return dir;
}
// Place the camera model: rotation axis column, metres per pixel, then carve, then seat the face on the carving.
function solveHull(frames, W, H) {
  const dir = turnAngles(frames); if (!dir) return { err: 'turn' };
  const fronts = frames.filter(f => f.lm && Math.abs(f.yaw) < 6 && Math.abs(f.pitch) < 15);
  if (!fronts.length) return { err: 'turn' };
  const mpp = median(fronts.map(f => { const a = f.lm[468], b = f.lm[473]; return ipdM() / Math.hypot((a.x - b.x) * W, (a.y - b.y) * H, (a.z - b.z) * W); }));
  const vRef = median(fronts.map(f => lmCentroid(f.lm, W, H)[1]));
  // drop frames where the person was not found (segmentation can miss the back of the head)
  for (const f of frames) { let n = 0; for (const c of f.mask) if (c >= 1 && c <= 3) n++; f.area = n; }
  const medA = median(frames.map(f => f.area));
  frames.forEach(f => { f.ok = f.area > medA * 0.45; });
  // rotation axis: centre of the hair + face silhouette, averaged evenly over the turn
  let su = 0, sw = 0;
  frames.forEach((f, i) => {
    if (!f.ok) return;
    const a0 = frames[Math.max(0, i - 1)].ang, a1 = frames[Math.min(frames.length - 1, i + 1)].ang, w = Math.abs(a1 - a0) / 2;
    if (!w) return;
    let cu = 0, cn = 0; for (let y = 0; y < f.mh; y++) for (let x = 0; x < f.mw; x++) { const c = f.mask[y * f.mw + x]; if (c === 1 || c === 3) { cu += x; cn++; } }
    if (cn) { su += cu / cn * W / f.mw * w; sw += w; }
  });
  const axisU = sw ? su / sw : W / 2;
  // which way a turn moves things in the image: the nose tip swings ahead of the cheeks
  let sgs = 0;
  for (const f of frames) if (f.lm && Math.abs(f.yaw) > 8) { const l = f.lm; sgs += (l[1].x - (l[234].x + l[454].x) / 2) * Math.sin(f.ang * Math.PI / 180); }
  const sg = sgs < 0 ? -1 : 1;
  for (const f of frames) { const a = sg * f.ang * Math.PI / 180; f.c = Math.cos(a); f.s = Math.sin(a); f.kx = f.mw / W; f.ky = f.mh / H; }
  const X = median(fronts.map(f => (lmCentroid(f.lm, W, H)[0] - axisU) * mpp));
  // skin colour of the face in the video, from the same points skinTone uses for the face scan
  const cs = [];
  for (const f of fronts) for (let i = 0; i < N; i++) {
    if (BORDER_HOP[i] < 2 || BORDER_HOP[i] > 5 || CANON_V[i][1] > 2) continue;
    const x = Math.round(f.lm[i].x * f.img.width), y = Math.round(f.lm[i].y * f.img.height);
    if (x < 0 || y < 0 || x >= f.img.width || y >= f.img.height) continue;
    const o = (y * f.img.width + x) * 4; cs.push([f.img.data[o], f.img.data[o + 1], f.img.data[o + 2]]);
  }
  const vskin = cs.length ? [0, 1, 2].map(k => median(cs.map(c => c[k]))) : null;
  const good = frames.filter(f => f.ok);
  if (good.length < frames.length * 0.4) return { err: 'mask' };
  console.log('360 solve', { dir, sg, axisU, X, mpp, frames: frames.length, used: good.length });
  const hl = { skin: vskin, frames: good, W, H, mpp, vRef, axisU, C: [X, 0, 0], thr: Math.max(2, Math.round(good.length * 0.07)), yCut: -1 };
  return hl;
}
// Depth of the face: put midline points (forehead, nose tip, lips, chin) on the front of the carved head.
function seatFace(hl, pts) {
  const d = [];
  for (const i of [10, 151, 9, 168, 6, 4, 1, 0, 17, 18, 200, 152]) {
    const [x, y, z] = pts[i]; let zf = 0.25;
    for (; zf > -0.1; zf -= 0.002) if (hullInsideAxis(hl, x + hl.C[0], y, zf)) break;
    if (zf > -0.1) d.push(zf - z);
  }
  hl.C[2] = d.length ? median(d) : 0.08;
}
// Is a point inside the head in nearly every frame? Axis frame: x right, y up (0 at the face centre), z toward camera at the start.
function hullInsideAxis(hl, xh, y, zh) {
  if (y < hl.yCut) return false;
  const v = hl.vRef - y / hl.mpp;
  let out = 0;
  for (const f of hl.frames) {
    const u = hl.axisU + (xh * f.c + zh * f.s) / hl.mpp, mx = (u * f.kx) | 0, my = (v * f.ky) | 0;
    if (mx < 0 || my < 0 || mx >= f.mw || my >= f.mh) continue;
    if (!HEADCLS[f.mask[my * f.mw + mx]] && ++out > hl.thr) return false;
  }
  return true;
}
const hullInside = (hl, x, y, z) => hullInsideAxis(hl, x + hl.C[0], y, z + hl.C[2]);
// Distance from c along dir to the outside of the hull (outermost inside point), or 0.
function hullRadius(hl, c, d) {
  const step = 0.003; let r = 0.24;
  for (; r > 0.01; r -= step) if (hullInside(hl, c[0] + d[0] * r, c[1] + d[1] * r, c[2] + d[2] * r)) break;
  if (r <= 0.01) return 0;
  let lo = r, hi = r + step;
  for (let i = 0; i < 5; i++) { const m = (lo + hi) / 2; if (hullInside(hl, c[0] + d[0] * m, c[1] + d[1] * m, c[2] + d[2] * m)) lo = m; else hi = m; }
  return lo;
}
// Colour of a head point: average of the frames that look at it most squarely.
function hullColor(hl, p, n) {
  const xh = p[0] + hl.C[0], zh = p[2] + hl.C[2], v = hl.vRef - p[1] / hl.mpp, cand = [];
  for (const f of hl.frames) { const fz = -n[0] * f.s + n[2] * f.c; if (fz > 0.35) cand.push([fz, f]); }
  cand.sort((a, b) => b[0] - a[0]);
  let r = 0, g = 0, b = 0, k = 0, hair = 0;
  for (const [w, f] of cand.slice(0, 4)) {
    const u = hl.axisU + (xh * f.c + zh * f.s) / hl.mpp, mx = (u * f.kx) | 0, my = (v * f.ky) | 0;
    if (mx < 0 || my < 0 || mx >= f.mw || my >= f.mh || !HEADCLS[f.mask[my * f.mw + mx]]) continue;
    const px = Math.min(f.img.width - 1, Math.max(0, Math.round(u * f.img.width / hl.W))), py = Math.min(f.img.height - 1, Math.max(0, Math.round(v * f.img.height / hl.H)));
    const o = (py * f.img.width + px) * 4; r += f.img.data[o] * w; g += f.img.data[o + 1] * w; b += f.img.data[o + 2] * w; k += w;
    if (f.mask[my * f.mw + mx] === 1) hair += w;
  }
  return k ? [r / k, g / k, b / k, hair / k] : null;
}

async function scan360(file) {
  stopLive();
  try { await initSeg(); } catch (e) { console.error(e); say('The head AI failed to load: ' + (e && e.message || e) + '. Try reloading the page.', true); return; }
  await setMode('VIDEO');
  const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.setAttribute('playsinline', ''); v.preload = 'auto';
  v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none'; document.body.append(v);
  const url = URL.createObjectURL(file); v.src = url;
  try {
    await openVideo(v);
    const dur = v.duration && isFinite(v.duration) ? v.duration : 20, W = v.videoWidth, H = v.videoHeight;
    const NS = 140, step = dur / NS, frames = [], sess = new Session(); let ts = performance.now();
    for (let t = 0.02; t < dur; t += step) {
      await new Promise(ok => { const tm = setTimeout(ok, 3000); v.onseeked = () => { clearTimeout(tm); ok(); }; v.currentTime = t; });
      ts += 50; const r = lmk.detectForVideo(v, ts); sess.add(r, v, W, H);
      // work on a small copy: full-size phone frames (and their masks) for 140 frames run phones out of memory
      const c = snap(v, W, H, 400);
      const f = { t, ...segMask(c), lm: null, yaw: null, pitch: null };
      if (r.faceLandmarks && r.faceLandmarks.length) { const an = angles(rotOf(r)); f.lm = copyLm(r.faceLandmarks[0]); f.yaw = an.yaw; f.pitch = an.pitch; }
      f.img = c.getContext('2d').getImageData(0, 0, c.width, c.height);
      frames.push(f);
      const pc = Math.round(t / dur * 100); ui.bar.style.width = pc + '%'; setStatus(pc + '%', 'Reading 360° video');
    }
    ui.bar.style.width = '100%'; setStatus('carving your head…', 'Almost done:');
    await new Promise(r => setTimeout(r, 30));
    const hl = solveHull(frames, W, H);
    if (hl.err) { say(hl.err === 'mask' ? 'Could not find your head in most of the video. Use even light, a plain background, and keep your whole head in view.' : 'Could not follow the turn. Start and end the video facing the camera, keep the phone still, and turn one full circle slowly.', true); return; }
    hull = hl;
    if (!shots.length) { const shot = sess.build(); if (shot) shots.push(shot); }
    rebuild();
    if (current) say('360° head added. Rotate the model to check the back of the head. For a sharper face, also run Full scan close to the camera.');
  } catch (e) { console.error(e); say('Could not read the video: ' + (e.message || e), true); rebuild(); }
  finally { URL.revokeObjectURL(url); v.remove(); }
}

/* ---------- build the model from all shots ---------- */
function applyCurrent() {
  setPositions(current.disp || current.pts);
  const uv = geo.attributes.uv.array; for (let i = 0; i < N; i++) { uv[i * 2] = CANON_UV[i][0]; uv[i * 2 + 1] = CANON_UV[i][1]; }
  geo.attributes.uv.needsUpdate = true;
  if (matSkin.map && matSkin.map !== liveTex) matSkin.map.dispose();
  const t = new THREE.CanvasTexture(current.atlas); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  matSkin.map = t; matSkin.color.set(0xffffff); matSkin.roughness = 0.85; matSkin.needsUpdate = true;
  headGeo.setAttribute('position', new THREE.BufferAttribute(current.head.pos, 3)); headGeo.setIndex(current.head.idx);
  headGeo.computeVertexNormals(); headGeo.computeBoundingSphere();
  if (current.head.col) { headGeo.setAttribute('color', new THREE.BufferAttribute(current.head.col, 3)); matHead.vertexColors = true; matHead.color.set(0xffffff); }
  else { if (headGeo.attributes.color) headGeo.deleteAttribute('color'); matHead.vertexColors = false; matHead.color.setRGB(...current.skin.map(v => v / 255), THREE.SRGBColorSpace); }
  matHead.needsUpdate = true;
  setView(view === 'wire' ? 'skin' : view); fit();
}
function rebuild() {
  renderShots();
  const shapes = shots.flatMap(s => s.shapes), keys = shots.flatMap(s => s.keys);
  if (!shapes.length) {
    current = null; head.visible = false; ['dl', 'copy'].forEach(id => $(id).disabled = true); renderMeas();
    if (shots.length) say('Those shots are turned too far. Face the camera more directly.', true);
    setStatus(shots.length ? 'face the camera more.' : 'press Full scan to begin.', shots.length ? 'Too angled:' : 'Ready:');
    return;
  }
  const pts = avgPts(shapes);
  const front = keys.reduce((a, b) => (b.off < a.off ? b : a)), skin = skinTone(front);
  current = { pts, skin, atlas: bakeAtlas(keys, skin), head: null };
  setPositions(pts);
  current.head = buildHead(pts, skin);
  // tuck the face's outer rim slightly under the head surface so there is no ridge
  const TUCK = [0.0025, 0.0012, 0.0004], c = current.head.ctr;
  current.disp = pts.map((v, i) => { const m = TUCK[BORDER_HOP[i]]; if (!m) return v; const d = sub(c, v), l = len(d) || 1; return v.map((x, k) => x + d[k] / l * m); });
  applyCurrent();
  renderMeas();
  ['dl', 'copy'].forEach(id => $(id).disabled = false);
  setStatus(`${shots.length} scan${shots.length > 1 ? 's' : ''} combined. Drag to rotate.`, 'Done:');
}
function renderShots() {
  ui.shots.replaceChildren(...shots.map((s, i) => {
    const f = document.createElement('figure'); if (!s.shapes.length) f.className = 'bad';
    const im = document.createElement('img'); im.src = s.thumb; im.alt = `${s.label} ${i + 1}`;
    const b = document.createElement('button'); b.type = 'button'; b.textContent = '×'; b.setAttribute('aria-label', `Remove ${s.label.toLowerCase()} ${i + 1}`);
    b.addEventListener('click', () => { shots.splice(i, 1); rebuild(); });
    f.append(im, b); return f;
  }));
}

/* ---------- proportions ---------- */
const MEAS = [
  ['Face width (cheekbones)', 234, 454], ['Face height (forehead to chin)', 10, 152], ['Jaw width', 172, 397],
  ['Eye width', [33, 133], [362, 263]], ['Gap between eyes', 133, 362], ['Nose length', 168, 2], ['Nose width', 64, 294],
  ['Mouth width', 61, 291], ['Lip height', 0, 17], ['Mouth to chin', 17, 152]
];
function renderMeas() {
  if (!current) { ui.meas.innerHTML = '<tr><td colspan="3" style="color:var(--mute)">Measurements appear after your first scan.</td></tr>'; return; }
  const p = current.pts, ipd = dist(p[468], p[473]), cm = ipdM() * 100;
  const d = (a, b) => Array.isArray(a) ? (dist(p[a[0]], p[a[1]]) + dist(p[b[0]], p[b[1]])) / 2 : dist(p[a], p[b]);
  const rows = [['Pupil distance', 1, cm]].concat(MEAS.map(([n, a, b]) => { const r = d(a, b) / ipd; return [n, r, r * cm]; }));
  const fw = d(234, 454), fh = d(10, 152);
  const mk = cells => { const tr = document.createElement('tr'); cells.forEach(t => { const td = document.createElement('td'); td.textContent = t; tr.append(td); }); return tr; };
  ui.meas.replaceChildren(...rows.map(([n, r, c]) => mk([n, '× ' + r.toFixed(2), c.toFixed(1) + ' cm'])), mk(['Face height ÷ width', '', (fh / fw).toFixed(2)]));
}
let ipdUsed = 0.063;
ui.ipd.addEventListener('focus', () => { ipdUsed = ipdM(); });
ui.ipd.addEventListener('change', () => {
  const k = ipdM() / ipdUsed; ipdUsed = ipdM();
  if (!shots.length || k === 1) return;
  shots.forEach(s => { s.shapes = s.shapes.map(p => p.map(v => v.map(x => x * k))); });
  rebuild();
});

/* ---------- inputs ---------- */
if (inFrame) $('liveBtn').hidden = true;
$('full').addEventListener('click', fullScan);
$('snap').addEventListener('click', () => $('fileCam').click());
$('pick').addEventListener('click', () => $('fileLib').click());
$('liveBtn').addEventListener('click', () => { if (stream) stopLive(); else startLive(); });
$('spin').addEventListener('click', () => { say('Choose a video where you turn one full circle on a swivel chair, phone fixed on a stand, starting and ending facing the camera.'); $('fileSpin').click(); });
$('fileSpin').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) scan360(f); });
['fileCam', 'fileLib'].forEach(id => $(id).addEventListener('change', e => { const fs = [...e.target.files]; e.target.value = ''; addFiles(fs); }));
$('fileVid').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) (f.type.startsWith('image/') ? addFiles([f]) : scanVideo(f)); });

/* ---------- export ---------- */
function landmarksJSON() {
  return JSON.stringify({ units: 'metres', axes: 'x right, y up, z toward viewer', pupilDistanceCm: ipdM() * 100, scans: shots.length,
    points: current.pts.map(p => p.map(v => +v.toFixed(5))), uvs: CANON_UV.slice(0, N), triangles: TRI });
}
function objText() {
  const p = current.disp || current.pts; let s = '# Face scan, metres\nmtllib face.mtl\no Face\n';
  for (let i = 0; i < N; i++) s += `v ${p[i][0].toFixed(6)} ${p[i][1].toFixed(6)} ${p[i][2].toFixed(6)}\n`;
  for (let i = 0; i < N; i++) s += `vt ${CANON_UV[i][0]} ${CANON_UV[i][1]}\n`;
  s += 'usemtl Skin\ns 1\n';
  for (let i = 0; i < TRI.length; i += 3) { const a = TRI[i] + 1, b = TRI[i + 1] + 1, c = TRI[i + 2] + 1; s += `f ${a}/${a} ${b}/${b} ${c}/${c}\n`; }
  if (showHead) {
    const h = current.head, o = N; s += 'o Head\n';
    const tc = new THREE.Color();
    for (let i = 0; i < h.pos.length; i += 3) {
      s += `v ${h.pos[i].toFixed(6)} ${h.pos[i + 1].toFixed(6)} ${h.pos[i + 2].toFixed(6)}`;
      if (h.col) { tc.setRGB(h.col[i], h.col[i + 1], h.col[i + 2]).convertLinearToSRGB(); s += ` ${tc.r.toFixed(4)} ${tc.g.toFixed(4)} ${tc.b.toFixed(4)}`; }
      s += '\n';
    }
    s += 'usemtl HeadSkin\ns 1\n';
    for (let i = 0; i < h.idx.length; i += 3) s += `f ${h.idx[i] + 1 + o} ${h.idx[i + 1] + 1 + o} ${h.idx[i + 2] + 1 + o}\n`;
  }
  return s;
}
async function glb() {
  const g = new THREE.Group(); g.name = 'FaceScan';
  const t = new THREE.CanvasTexture(current.atlas); t.colorSpace = THREE.SRGBColorSpace;
  const f = new THREE.Mesh(geo.clone(), new THREE.MeshStandardMaterial({ map: t, roughness: 0.85, side: THREE.DoubleSide })); f.name = 'Face'; g.add(f);
  if (showHead) { const h = new THREE.Mesh(headGeo.clone(), matHead.clone()); h.name = 'Head'; g.add(h); }
  return new Uint8Array(await new GLTFExporter().parseAsync(g, { binary: true }));
}
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = d => { let c = 0xffffffff; for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(files) { // store-only zip
  const enc = new TextEncoder(), parts = [], cen = []; let off = 0;
  for (const [name, data] of files) {
    const nb = enc.encode(name), crc = crc32(data), h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, nb.length, true);
    parts.push(new Uint8Array(h.buffer), nb, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, nb.length, true); c.setUint32(42, off, true);
    cen.push(new Uint8Array(c.buffer), nb); off += 30 + nb.length + data.length;
  }
  const csize = cen.reduce((t, p) => t + p.length, 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, csize, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...cen, new Uint8Array(e.buffer)], { type: 'application/zip' });
}
let downloads; window.claude && window.claude.use && window.claude.use('downloads').then(d => { downloads = d; }).catch(() => {});
$('dl').addEventListener('click', async () => {
  if (!current) return;
  const btn = $('dl'); btn.disabled = true; ui.dlmsg.textContent = 'Building model…';
  try {
    const png = new Uint8Array(await (await new Promise(r => current.atlas.toBlob(r, 'image/png'))).arrayBuffer());
    const enc = new TextEncoder(), sk = current.skin.map(v => (v / 255).toFixed(3)).join(' ');
    const blob = zip([
      ['face.glb', await glb()], ['face.obj', enc.encode(objText())],
      ['face.mtl', enc.encode(`newmtl Skin\nKd 1 1 1\nmap_Kd face_texture.png\n\nnewmtl HeadSkin\nKd ${sk}\n`)], ['face_texture.png', png],
      ['landmarks.json', enc.encode(landmarksJSON())]
    ]);
    if (downloads) { await downloads.save({ filename: 'face-scan.zip', data: blob }); ui.dlmsg.textContent = 'Saved face-scan.zip.'; }
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'face-scan.zip'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); ui.dlmsg.textContent = 'Download started.'; }
  } catch (e) {
    console.error(e);
    ui.dlmsg.textContent = e && e.code === 'declined' ? 'Download cancelled.' : 'Could not save the file here (' + (e && (e.code || e.message) || e) + '). Use Copy landmarks instead.';
  } finally { btn.disabled = false; }
});
$('copy').addEventListener('click', async () => {
  if (!current) return;
  try { await navigator.clipboard.writeText(landmarksJSON()); ui.dlmsg.textContent = 'Landmarks copied as JSON.'; }
  catch { ui.dlmsg.textContent = 'Copy was blocked by the browser.'; }
});
