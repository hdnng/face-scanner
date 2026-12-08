import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { CANON_V, TRI } from './mesh.js';

const $ = id => document.getElementById(id);
const ui = { status: $('status'), msg: $('msg'), bar: $('bar').firstElementChild, shots: $('shots'), meas: $('meas'), dlmsg: $('dlmsg'), ipd: $('ipd') };
const N = 468;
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
const rim = new THREE.DirectionalLight(0x3fe0d0, 1.2); rim.position.set(-1, 0.3, -0.6); scene.add(rim);

const geo = new THREE.BufferGeometry();
geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(N * 2), 2));
geo.setIndex(TRI);
const matSkin = new THREE.MeshStandardMaterial({ color: 0x9fd8d2, roughness: 0.75, side: THREE.DoubleSide });
const matWire = new THREE.MeshBasicMaterial({ color: 0x3fe0d0, wireframe: true, transparent: true, opacity: 0.85 });
const matDots = new THREE.PointsMaterial({ color: 0x3fe0d0, size: 2.5, sizeAttenuation: false });
const mesh = new THREE.Mesh(geo, matSkin);
const dots = new THREE.Points(geo, matDots); dots.visible = false;
scene.add(mesh, dots);
let view = 'skin';

function setPositions(pts) {
  const a = geo.attributes.position.array;
  for (let i = 0; i < N; i++) { a[i * 3] = pts[i][0]; a[i * 3 + 1] = pts[i][1]; a[i * 3 + 2] = pts[i][2]; }
  geo.attributes.position.needsUpdate = true;
  geo.computeVertexNormals(); geo.computeBoundingSphere();
}
function fit() {
  const s = geo.boundingSphere; if (!s) return;
  controls.target.copy(s.center);
  const d = s.radius / Math.sin(THREE.MathUtils.degToRad(cam.fov / 2)) * 1.4;
  cam.position.set(s.center.x, s.center.y, s.center.z + d);
  cam.near = d / 100; cam.far = d * 10; cam.updateProjectionMatrix();
}
function setView(v) {
  view = v;
  document.querySelectorAll('.seg button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === v)));
  mesh.visible = v !== 'dots'; dots.visible = v === 'dots';
  mesh.material = v === 'wire' ? matWire : matSkin;
}
document.querySelectorAll('.seg button').forEach(b => b.addEventListener('click', () => setView(b.dataset.v)));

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
    setStatus('take a selfie to begin.', 'Ready:');
    ['snap', 'pick', 'liveBtn'].forEach(id => $(id).disabled = false);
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
function rotOf(matrixData) {
  if (!matrixData) return null;
  const m = new THREE.Matrix4().fromArray(matrixData), q = new THREE.Quaternion();
  m.decompose(new THREE.Vector3(), q, new THREE.Vector3()); return q;
}
// Image landmarks -> centred, pupil-scaled 3D points in metres (x right, y up, z toward viewer).
function normalize(lm, W, H, q, ipdM) {
  let p = lm.map(l => [l.x * W, -l.y * H, -l.z * W]);
  const c = [0, 0, 0]; for (let i = 0; i < N; i++) { c[0] += p[i][0]; c[1] += p[i][1]; c[2] += p[i][2]; }
  c.forEach((v, k) => c[k] = v / N);
  p = p.map(v => sub(v, c));
  const s = ipdM / dist(p[468], p[473]);
  p = p.map(v => [v[0] * s, v[1] * s, v[2] * s]);
  let un = p;
  if (q) { const inv = q.clone().invert(), t = new THREE.Vector3(); un = p.map(v => t.set(v[0], v[1], v[2]).applyQuaternion(inv).toArray()); }
  return { raw: p, un };
}
function yawDeg(q) { if (!q) return 0; const e = new THREE.Euler().setFromQuaternion(q, 'YXZ'); return Math.abs(THREE.MathUtils.radToDeg(e.y)); }

/* ---------- shots ---------- */
const shots = []; // {thumb, canvas, lm, W, H, q, yaw}
let current = null; // {pts (478 averaged metres), tex shot}
const ipdM = () => { const v = parseFloat(ui.ipd.value); return (v >= 4.5 && v <= 8 ? v : 6.3) / 100; };

async function loadImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode();
    const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const cv = document.createElement('canvas'); cv.width = Math.round(img.naturalWidth * k); cv.height = Math.round(img.naturalHeight * k);
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    return cv;
  } finally { URL.revokeObjectURL(url); }
}
async function addFiles(files) {
  if (!lmk || !files.length) return;
  stopLive();
  if (lmk._mode !== 'IMAGE') { await lmk.setOptions({ runningMode: 'IMAGE' }); lmk._mode = 'IMAGE'; }
  let added = 0, missed = 0, failed = null;
  for (const f of files) {
    setStatus('your photo…', 'Scanning');
    try {
      const cv = await loadImage(f);
      const r = lmk.detect(cv);
      if (!r.faceLandmarks || !r.faceLandmarks.length) { missed++; continue; }
      const q = rotOf(r.facialTransformationMatrixes && r.facialTransformationMatrixes[0] && r.facialTransformationMatrixes[0].data);
      shots.push({ thumb: cv.toDataURL('image/jpeg', 0.6), canvas: cv, lm: r.faceLandmarks[0], W: cv.width, H: cv.height, q, yaw: yawDeg(q) });
      added++;
    } catch (e) { console.error(e); failed = e; }
  }
  rebuild();
  if (failed && !added) { say('Scanning failed in this browser: ' + (failed.message || failed) + '. Try Safari or Chrome with 3D graphics on.', true); return; }
  if (missed) say(missed === 1 && !added ? 'No face found in that photo. Try again with your whole face in frame and better light.' : `Added ${added}, skipped ${missed} photo${missed > 1 ? 's' : ''} where no face was found.`, !added);
  else say(shots.length === 1 ? 'Scanned. Add 2 to 4 more shots turned slightly left and right to steady the shape, or download now.' : `Scanned ${shots.length} shots and averaged them.`);
}
function addLiveShot(avg, cv, q) {
  shots.push({ thumb: cv.toDataURL('image/jpeg', 0.6), canvas: cv, lm: avg, W: cv.width, H: cv.height, q, yaw: yawDeg(q) });
  rebuild(); say(`Captured. ${shots.length} shot${shots.length > 1 ? 's' : ''} in the scan.`);
}

function rebuild() {
  renderShots();
  const good = shots.filter(s => s.yaw <= 35);
  shots.forEach(s => s.bad = s.yaw > 35);
  if (!good.length) {
    current = null; ['dl', 'copy'].forEach(id => $(id).disabled = true);
    renderMeas(); if (shots.length) say('Those shots are turned too far. Face the camera more directly.', true);
    setStatus(shots.length ? 'turn toward the camera.' : 'take a selfie to begin.', shots.length ? 'Too angled:' : 'Ready:');
    return;
  }
  const tex = good.reduce((a, b) => (b.yaw < a.yaw ? b : a));
  const ip = ipdM();
  const ref = normalize(tex.lm, tex.W, tex.H, tex.q, ip);
  const sets = good.map(s => {
    if (s === tex) return ref.un;
    const n = normalize(s.lm, s.W, s.H, s.q, ip);
    const err = p => p.reduce((t, v, i) => t + dist(v, ref.un[i]), 0);
    return err(n.un) <= err(n.raw) ? n.un : n.raw;
  });
  const pts = ref.un.map((_, i) => [0, 1, 2].map(k => sets.reduce((t, p) => t + p[i][k], 0) / sets.length));
  current = { pts, tex };
  setPositions(pts);
  const uv = geo.attributes.uv.array;
  for (let i = 0; i < N; i++) { uv[i * 2] = tex.lm[i].x; uv[i * 2 + 1] = 1 - tex.lm[i].y; }
  geo.attributes.uv.needsUpdate = true;
  if (matSkin.map) matSkin.map.dispose();
  const t = new THREE.CanvasTexture(tex.canvas); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  matSkin.map = t; matSkin.color.set(0xffffff); matSkin.roughness = 0.85; matSkin.needsUpdate = true;
  fit(); if (view === 'wire' && shots.length === 1) setView('skin');
  renderMeas();
  ['dl', 'copy'].forEach(id => $(id).disabled = false);
  setStatus(`${good.length} shot${good.length > 1 ? 's' : ''} averaged. Drag to rotate.`, 'Scanned:');
}
function renderShots() {
  ui.shots.replaceChildren(...shots.map((s, i) => {
    const f = document.createElement('figure'); if (s.yaw > 35) f.className = 'bad';
    const im = document.createElement('img'); im.src = s.thumb; im.alt = `Shot ${i + 1}, turned ${Math.round(s.yaw)} degrees`;
    const b = document.createElement('button'); b.type = 'button'; b.textContent = '×'; b.setAttribute('aria-label', `Remove shot ${i + 1}`);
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
  ui.meas.replaceChildren(...rows.map(([n, r, c]) => {
    const tr = document.createElement('tr');
    [n, '× ' + r.toFixed(2), c.toFixed(1) + ' cm'].forEach(t => { const td = document.createElement('td'); td.textContent = t; tr.append(td); });
    return tr;
  }));
  const tr = document.createElement('tr');
  ['Face height ÷ width', '', (fh / fw).toFixed(2)].forEach(t => { const td = document.createElement('td'); td.textContent = t; tr.append(td); });
  ui.meas.append(tr);
}
ui.ipd.addEventListener('change', () => { if (shots.length) rebuild(); });

/* ---------- inputs ---------- */
$('snap').addEventListener('click', () => $('fileCam').click());
$('pick').addEventListener('click', () => $('fileLib').click());
['fileCam', 'fileLib'].forEach(id => $(id).addEventListener('change', e => { const fs = [...e.target.files]; e.target.value = ''; addFiles(fs); }));

/* ---------- live camera (works when the page is hosted on its own site) ---------- */
const vid = $('vid'); let stream = null, liveTex = null, grab = null, lastT = -1;
async function startLive() {
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
  } catch (e) {
    console.warn(e);
    say('The live camera is blocked inside this viewer. Use "Take selfie" instead, which opens your camera. Live mode will work once the page is on its own website.', true);
    return;
  }
  vid.srcObject = stream; await vid.play(); vid.style.display = 'block';
  await lmk.setOptions({ runningMode: 'VIDEO' }); lmk._mode = 'VIDEO';
  liveTex = new THREE.VideoTexture(vid); liveTex.colorSpace = THREE.SRGBColorSpace;
  matSkin.map = liveTex; matSkin.color.set(0xffffff); matSkin.needsUpdate = true;
  $('liveBtn').textContent = 'Capture (hold still)';
  say('Live. Look at the camera and press Capture, then hold still for 2 seconds.');
  let fitted = false;
  const tick = () => {
    if (!stream) return;
    if (vid.readyState >= 2 && vid.currentTime !== lastT) {
      lastT = vid.currentTime;
      const r = lmk.detectForVideo(vid, performance.now());
      if (r.faceLandmarks && r.faceLandmarks.length) {
        const lm = r.faceLandmarks[0], W = vid.videoWidth, H = vid.videoHeight;
        const n = normalize(lm, W, H, null, ipdM());
        setPositions(n.raw);
        const uv = geo.attributes.uv.array; for (let i = 0; i < N; i++) { uv[i * 2] = lm[i].x; uv[i * 2 + 1] = 1 - lm[i].y; }
        geo.attributes.uv.needsUpdate = true;
        if (!fitted) { fit(); fitted = true; if (view === 'wire') setView('skin'); }
        if (grab) {
          grab.frames.push(lm.map(l => ({ x: l.x, y: l.y, z: l.z })));
          if (!grab.q && r.facialTransformationMatrixes && r.facialTransformationMatrixes[0]) grab.q = rotOf(r.facialTransformationMatrixes[0].data);
          setStatus(`${grab.frames.length}/45 frames`, 'Capturing');
          if (grab.frames.length >= 45) finishGrab(W, H);
        } else setStatus('tracking your face.', 'Live:');
      } else setStatus('no face in view.', 'Live:');
    }
    vid.requestVideoFrameCallback ? vid.requestVideoFrameCallback(tick) : requestAnimationFrame(tick);
  };
  tick();
}
function finishGrab(W, H) {
  const fr = grab.frames, q = grab.q; grab = null;
  const avg = fr[0].map((_, i) => ({ x: fr.reduce((t, f) => t + f[i].x, 0) / fr.length, y: fr.reduce((t, f) => t + f[i].y, 0) / fr.length, z: fr.reduce((t, f) => t + f[i].z, 0) / fr.length }));
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H; cv.getContext('2d').drawImage(vid, 0, 0, W, H);
  stopLive(); addLiveShot(avg, cv, q);
}
function stopLive() {
  if (!stream) return;
  stream.getTracks().forEach(t => t.stop()); stream = null; vid.style.display = 'none';
  if (liveTex) { liveTex.dispose(); liveTex = null; }
  $('liveBtn').textContent = 'Live camera';
}
$('liveBtn').addEventListener('click', () => { if (!stream) startLive(); else if (!grab) grab = { frames: [], q: null }; });

/* ---------- export ---------- */
function texCanvas() {
  const s = current.tex.canvas, k = Math.min(1, 2048 / Math.max(s.width, s.height));
  const c = document.createElement('canvas'); c.width = Math.round(s.width * k); c.height = Math.round(s.height * k);
  c.getContext('2d').drawImage(s, 0, 0, c.width, c.height); return c;
}
function landmarksJSON() {
  return JSON.stringify({ units: 'metres', axes: 'x right, y up, z toward viewer', pupilDistanceCm: ipdM() * 100, shots: shots.filter(s => !s.bad).length,
    points: current.pts.map(p => p.map(v => +v.toFixed(5))), uvs: current.tex.lm.slice(0, N).map(l => [+l.x.toFixed(5), +(1 - l.y).toFixed(5)]), triangles: TRI });
}
function objText() {
  const p = current.pts, l = current.tex.lm; let s = '# Face scan, metres\nmtllib face.mtl\no Face\n';
  for (let i = 0; i < N; i++) s += `v ${p[i][0].toFixed(6)} ${p[i][1].toFixed(6)} ${p[i][2].toFixed(6)}\n`;
  for (let i = 0; i < N; i++) s += `vt ${l[i].x.toFixed(6)} ${(1 - l[i].y).toFixed(6)}\n`;
  s += 'usemtl Skin\ns 1\n';
  for (let i = 0; i < TRI.length; i += 3) { const a = TRI[i] + 1, b = TRI[i + 1] + 1, c = TRI[i + 2] + 1; s += `f ${a}/${a} ${b}/${b} ${c}/${c}\n`; }
  return s;
}
async function glb(tc) {
  const g = geo.clone();
  const t = new THREE.CanvasTexture(tc); t.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: t, roughness: 0.85, side: THREE.DoubleSide })); m.name = 'Face';
  const out = await new GLTFExporter().parseAsync(m, { binary: true });
  return new Uint8Array(out);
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
    const tc = texCanvas();
    const png = new Uint8Array(await (await new Promise(r => tc.toBlob(r, 'image/png'))).arrayBuffer());
    const enc = new TextEncoder();
    const blob = zip([
      ['face.glb', await glb(tc)], ['face.obj', enc.encode(objText())],
      ['face.mtl', enc.encode('newmtl Skin\nKd 1 1 1\nmap_Kd face_texture.png\n')], ['face_texture.png', png],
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
