import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { CANON_V, TRI, CANON_UV } from './mesh.js?v=8';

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
async function initAI() {
  try {
    ({ FaceLandmarker } = await import('./mp/vision_bundle.mjs'));
    const b64 = await fetchWithProgress(new URL('mp/face_landmarker.b64.txt', location.href).href, (g, t) => {
      ui.bar.style.width = Math.min(100, g / (t || 5011464) * 100) + '%';
      setStatus((g / 1048576).toFixed(1) + ' of 4.8 MB', 'Loading face AI');
    });
    const bin = atob(new TextDecoder().decode(b64)); const model = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) model[i] = bin.charCodeAt(i);
    setStatus('engine…', 'Starting');
    const base = new URL('mp/wasm/', location.href).href;
    const fileset = { wasmLoaderPath: base + 'vision_wasm_internal.js', wasmBinaryPath: base + 'vision_wasm_internal.wasm' };
    const opts = d => ({ baseOptions: { modelAssetBuffer: model, delegate: d }, runningMode: 'IMAGE', numFaces: 1, outputFacialTransformationMatrixes: true });
    try { lmk = await FaceLandmarker.createFromOptions(fileset, opts('GPU')); }
    catch (e) { console.warn('GPU failed, using CPU', e); lmk = await FaceLandmarker.createFromOptions(fileset, opts('CPU')); }
    ui.bar.style.width = '100%';
    setStatus('press Full scan to begin.', 'Ready:');
    ['full', 'snap', 'pick', 'liveBtn'].forEach(id => $(id).disabled = false);
  } catch (e) {
    console.error(e); setStatus('could not load.', 'Face AI');
    say('The face AI failed to load: ' + (e && e.message || e) + '. Try reloading the page.', true);
  }
}
initAI();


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

/* ---------- full head: an egg-shaped skull that wraps tightly behind the scanned face ---------- */
function buildHead(pts) {
  const fw = dist(pts[234], pts[454]), fh = dist(pts[10], pts[152]);
  const a = fw * 0.6, b = fh * 0.66, d = fw * 0.8;
  const cz = (pts[234][2] + pts[454][2]) / 2 - 0.3 * d;
  const ctr = new THREE.Vector3((pts[234][0] + pts[454][0]) / 2, (pts[10][1] + pts[152][1]) / 2 + fh * 0.1, cz);
  const R = 48, L = 72, P = [], fixed = [], dirs = [];
  const face = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })); face.updateMatrixWorld();
  const ray = new THREE.Raycaster(), dir = new THREE.Vector3(), pt = new THREE.Vector3();
  const add = (th, ph) => {
    pt.set(Math.sin(th) * Math.sin(ph) * a, Math.cos(th) * b, Math.sin(th) * Math.cos(ph) * d).add(ctr);
    dir.copy(pt).sub(ctr).normalize(); ray.set(ctr, dir);
    const hit = Math.cos(ph) > 0 ? ray.intersectObject(face, false)[0] : null;
    if (hit) { pt.copy(hit.point); fixed.push(true); } else fixed.push(false);
    dirs.push(dir.x, dir.y, dir.z);
    P.push(pt.x, pt.y, pt.z);
  };
  add(0, 0);
  for (let j = 1; j < R; j++) for (let i = 0; i < L; i++) add(Math.PI * j / R, 2 * Math.PI * i / L);
  add(Math.PI, 0);
  const last = P.length / 3 - 1, idx = [], V = (j, i) => 1 + (j - 1) * L + ((i + L) % L);
  for (let i = 0; i < L; i++) idx.push(0, V(1, i), V(1, i + 1));
  for (let j = 1; j < R - 1; j++) for (let i = 0; i < L; i++) idx.push(V(j, i), V(j + 1, i), V(j + 1, i + 1), V(j, i), V(j + 1, i + 1), V(j, i + 1));
  for (let i = 0; i < L; i++) idx.push(last, V(R - 1, i + 1), V(R - 1, i));
  // smooth the band around the face edge so the skull blends into it
  const nb = Array.from({ length: last + 1 }, () => new Set());
  for (let t = 0; t < idx.length; t += 3) for (let k = 0; k < 3; k++) { nb[idx[t + k]].add(idx[t + (k + 1) % 3]); nb[idx[t + k]].add(idx[t + (k + 2) % 3]); }
  // skull points under the face sink deeper the further they are from the face edge, so the face always covers them
  const deep = fixed.map(f => (f ? Infinity : 0)); let fr = deep.map((h, i) => (h === 0 ? i : -1)).filter(i => i >= 0);
  for (let h = 1; fr.length; h++) { const nx = []; for (const i of fr) for (const n of nb[i]) if (deep[n] === Infinity) { deep[n] = h; nx.push(n); } fr = nx; }
  for (let i = 0; i <= last; i++) if (fixed[i]) {
    const m = Math.min(0.0006 + 0.004 * (deep[i] - 1), 0.02);
    for (let k = 0; k < 3; k++) P[i * 3 + k] -= dirs[i * 3 + k] * m;
  }
  const hop = fixed.map(f => (f ? 0 : Infinity)); let frontier = hop.map((h, i) => (h === 0 ? i : -1)).filter(i => i >= 0);
  for (let h = 1; h <= 9 && frontier.length; h++) { const nx = []; for (const i of frontier) for (const n of nb[i]) if (hop[n] === Infinity) { hop[n] = h; nx.push(n); } frontier = nx; }
  for (let it = 0; it < 40; it++) for (let i = 0; i <= last; i++) {
    if (!(hop[i] > 0 && hop[i] <= 9)) continue;
    let x = 0, y = 0, z = 0; for (const n of nb[i]) { x += P[n * 3]; y += P[n * 3 + 1]; z += P[n * 3 + 2]; }
    const k = nb[i].size, w = 0.5; P[i * 3] += (x / k - P[i * 3]) * w; P[i * 3 + 1] += (y / k - P[i * 3 + 1]) * w; P[i * 3 + 2] += (z / k - P[i * 3 + 2]) * w;
  }
  // drop the skull's triangles that sit fully behind the face: the face covers them, and leaving them in
  // lets them flicker through on phone GPUs
  const keep = [];
  for (let t = 0; t < idx.length; t += 3) { const a = idx[t], b = idx[t + 1], c = idx[t + 2]; if (!(deep[a] >= 2 && deep[b] >= 2 && deep[c] >= 2)) keep.push(a, b, c); }
  return { pos: new Float32Array(P), idx: keep, ctr: ctr.toArray() };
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

// Recorded video: works everywhere, including inside the Claude viewer.
async function scanVideo(file) {
  stopLive(); await setMode('VIDEO');
  const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto';
  const url = URL.createObjectURL(file); v.src = url;
  try {
    await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = () => no(new Error('This video could not be opened.')); });
    try { await v.play(); v.pause(); } catch {}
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
  finally { URL.revokeObjectURL(url); }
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
  matHead.color.setRGB(...current.skin.map(v => v / 255), THREE.SRGBColorSpace);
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
  current.head = buildHead(pts);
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
    for (let i = 0; i < h.pos.length; i += 3) s += `v ${h.pos[i].toFixed(6)} ${h.pos[i + 1].toFixed(6)} ${h.pos[i + 2].toFixed(6)}\n`;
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
