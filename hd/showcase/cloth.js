/* The shirt's cloth, simulated on the page.
   One sheet of silk (about 5000 points, a 1 cm grid) hangs on the body: held under the collar, lying on the shoulders by friction,
   the two fronts tied only where a button sits. Each frame it falls under gravity, is pushed by the wind (the pressure of the air on
   every triangle, by its own speed through that air), keeps its lengths (small steps of position-based dynamics), and is kept
   outside the body, which is a grid of distances measured in Blender. Nothing here is drawn: app.js reads the arrays. */
const G = 9.81, RHO_AIR = 1.2;
export class Cloth {
  constructor(man, buf, pivot) {
    const T = { float32: Float32Array, uint16: Uint16Array, uint8: Uint8Array, uint32: Uint32Array }, get = k => new T[man[k].t](buf, man[k].off, man[k].n), M = man.meta;
    Object.assign(this, { n: M.nv, ne: M.ne, nf: M.nf, pivot, zcut: M.zcut, g0: M.g0, gs: M.gs, gn: M.gn });
    for (const k of ['rest', 'pin', 'edge', 'eface', 'bnd', 'fptr', 'fidx', 'fedge', 'tri', 'pair', 'pairn', 'button', 'key', 'light']) this[k] = get(k); this.seam = man.seam ? get('seam') : null;
    const sd = get('sdf'); this.sdf = new Float32Array(sd.length); for (let i = 0; i < sd.length; i++) this.sdf[i] = M.sd0 + sd[i] * M.sds;
    const n = this.n, R = this.rest;
    /* what the cloth is: weight of silk charmeuse, how easily it shears and bends (compliance, m/N), friction on skin, the air's drag */
    this.P = { density: .085, shear: .35, bend: 6, friction: .45, drag: 1.3, radius: .0035, sub: 10, rate: 600, damp: .15,
      wind: 2.4, windDir: [.86, .04, -.5], gust: 1, on: true, sor: 1, turb: .9, heavy: 25, hemK: .05, hemW: .08, reach: .03, follow: 8, long: [[4, 2], [12, 4]] };
    this.x = new Float32Array(R); this.xp = new Float32Array(R); this.v = new Float32Array(n * 3); this.acc = new Float32Array(n * 3); this.ed = new Float32Array(n * 3); this.loc = new Float32Array(R);
    this.w = new Float32Array(n); for (let i = 0; i < n; i++) this.w[i] = this.pin[i] ? 0 : 1;
    /* the bust ends at the chest but the shirt does not: its lowest rows stand for the rest of it, on the rest of the body.
       They carry that weight and are held near where they hang (hold()), so a quick turn cannot throw the cloth up over the shoulders */
    let y0 = 1; for (let i = 0; i < n; i++) y0 = Math.min(y0, R[i * 3 + 1]); this.hem = []; for (let i = 0; i < n; i++) if (R[i * 3 + 1] < y0 + .014 && !this.pin[i]) this.hem.push(i); this.hemAt = null;
    /* lengths to keep: the threads (edges), the bias (diagonals of each square), and across each point (so folds keep their roundness) */
    const sh = get('shear'), bd = get('bend');
    /* long threads: a point and the point some squares further along the same thread can never be further apart than the thread between them is long.
       Nothing new physically (the short lengths already say so), but it lets the solver feel the whole hanging length at once, so the cloth does not sag like rubber */
    const long = []; { const E = this.edge, nb = Array.from({ length: n }, () => []), el = new Map(), opp = new Map(), len = (i, j) => Math.hypot(R[i * 3] - R[j * 3], R[i * 3 + 1] - R[j * 3 + 1], R[i * 3 + 2] - R[j * 3 + 2]);
      for (let k = 0; k < E.length; k += 2) { nb[E[k]].push(E[k + 1]); nb[E[k + 1]].push(E[k]); }
      const isN = (v, a) => nb[v].includes(a); for (let k = 0; k < bd.length; k += 2) { const a = bd[k], b = bd[k + 1]; for (const v of nb[a]) if (isN(v, b)) { opp.set(a * n + v, b); opp.set(b * n + v, a); } }
      const seen = new Set();
      for (const [L, every] of this.P.long) for (let v0 = 0; v0 < n; v0++) for (const n1 of nb[v0]) { let p = v0, v = n1, d = len(p, v), ok = true; for (let st = 1; st < L; st++) { const nx = opp.get(p * n + v); if (nx === undefined) { ok = false; break; } d += len(v, nx); p = v; v = nx; }
        if (!ok || v === v0 || (v0 % every && v % every)) continue; const key = Math.min(v0, v) * n + Math.max(v0, v) + L * n * n; if (seen.has(key)) continue; seen.add(key); long.push(v0, v, d); } }
    const m = this.ne + sh.length / 2 + bd.length / 2 + long.length / 3; this.cI = new Int32Array(m); this.cJ = new Int32Array(m); this.cD = new Float32Array(m); this.cK = new Uint8Array(m); this.cF = new Float32Array(m * 2); this.hF = 0; let c = 0;
    const add = (A, kind) => { for (let k = 0; k < A.length; k += 2) { const i = A[k], j = A[k + 1]; this.cI[c] = i * 3; this.cJ[c] = j * 3; this.cD[c] = Math.hypot(R[i * 3] - R[j * 3], R[i * 3 + 1] - R[j * 3 + 1], R[i * 3 + 2] - R[j * 3 + 2]); this.cK[c++] = kind; } };
    for (let k = 0; k < long.length; k += 3) { this.cI[c] = long[k] * 3; this.cJ[c] = long[k + 1] * 3; this.cD[c] = long[k + 2]; this.cK[c++] = 3; } this.nLong = c;
    add(this.edge, 0); add(sh, 1); add(bd, 2); this.nc = m;
    this.bD = new Float32Array(this.button.length / 2); for (let k = 0; k < this.bD.length; k++) { const i = this.button[k * 2], j = this.button[k * 2 + 1]; this.bD[k] = Math.hypot(R[i * 3] - R[j * 3], R[i * 3 + 1] - R[j * 3 + 1], R[i * 3 + 2] - R[j * 3 + 2]); }
    /* the area each point carries (its mass), and how close to the body it may come: 3.5 mm, or as close as it already lies */
    this.area = new Float32Array(n); const t = this.tri;
    for (let k = 0; k < t.length; k += 3) { const a = t[k] * 3, b = t[k + 1] * 3, d = t[k + 2] * 3, ux = R[b] - R[a], uy = R[b + 1] - R[a + 1], uz = R[b + 2] - R[a + 2], vx = R[d] - R[a], vy = R[d + 1] - R[a + 1], vz = R[d + 2] - R[a + 2], A = .5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 3; this.area[t[k]] += A; this.area[t[k + 1]] += A; this.area[t[k + 2]] += A; }
    let am = 0; for (let i = 0; i < n; i++) am += this.area[i]; this.meanArea = am / n; for (let i = 0; i < n; i++) this.area[i] = Math.max(this.area[i], this.meanArea * .35);
    this.skip = new Uint8Array(n); this.rad = new Float32Array(n); const q = [0, 0, 0, 0]; for (let i = 0; i < n; i++) { const d = this.dist(R[i * 3], R[i * 3 + 1], R[i * 3 + 2], q) ? q[0] : 1; this.rad[i] = d < .0009 ? -1 : Math.min(this.P.radius, d - .0004); }
    /* the finer surface that is drawn: one step of Catmull-Clark */
    this.nr = n + this.ne + this.nf; this.rpos = new Float32Array(this.nr * 3); this.rnor = new Float32Array(this.nr * 3); this.sF = new Float32Array(n * 3); this.sR = new Float32Array(n * 3); this.nF = new Float32Array(n); this.nR = new Float32Array(n);
    const ix = [];
    for (let f = 0; f < this.nf; f++) { const a = this.fptr[f], b = this.fptr[f + 1]; for (let k = a; k < b; k++) { this.nF[this.fidx[k]]++; const p = k === a ? b - 1 : k - 1; ix.push(this.fidx[k], n + this.fedge[k], n + this.ne + f, this.fidx[k], n + this.ne + f, n + this.fedge[p]); } }
    for (let e = 0; e < this.ne * 2; e++) this.nR[this.edge[e]]++;
    this.index = new Uint32Array(ix);
    this.tw = 128; this.th = Math.ceil(n / 128); this.disp = new Float32Array(this.tw * this.th * 4);
    /* eddies: waves of air 9 to 30 cm long, each blowing across its own direction of travel: [wave vector, velocity, own frequency, phase] */
    { let sd = 7; const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647, E = this.eddy = new Float32Array(6 * 8);
      for (let m = 0; m < 6; m++) { const k = 2 * Math.PI / (.09 + .21 * rnd()), th = rnd() * 6.283, ph = Math.acos(2 * rnd() - 1), kx = Math.sin(ph) * Math.cos(th), ky = Math.cos(ph), kz = Math.sin(ph) * Math.sin(th); let ax = rnd() - .5, ay = rnd() - .5, az = rnd() - .5; const d = ax * kx + ay * ky + az * kz; ax -= d * kx; ay -= d * ky; az -= d * kz; const l = .62 / Math.hypot(ax, ay, az);
        E.set([kx * k, ky * k, kz * k, ax * l, ay * l, az * l, (rnd() - .5) * 3, rnd() * 6.283], m * 8); } }
    this.Rm = new Float32Array(9); this.tv = new Float32Array(3); this.Rp = new Float32Array(9); this.tp = new Float32Array(3); this.ms = 0; this.time = 0;
  }
  /* the head's pose as app.js makes it: Euler XYZ (pitch, yaw, 0) about the pivot, lifted a little by the breath */
  pose(o, R, t) {
    const a = Math.cos(o.pitch), b = Math.sin(o.pitch), c = Math.cos(o.yaw), d = Math.sin(o.yaw), p = this.pivot;
    R[0] = c; R[1] = 0; R[2] = d; R[3] = b * d; R[4] = a; R[5] = -b * c; R[6] = -a * d; R[7] = b; R[8] = a * c;
    t[0] = p.x - (R[0] * p.x + R[1] * p.y + R[2] * p.z); t[1] = p.y - (R[3] * p.x + R[4] * p.y + R[5] * p.z) + o.lift; t[2] = p.z - (R[6] * p.x + R[7] * p.y + R[8] * p.z);
  }
  /* put the cloth back as it was draped, on the body as it stands now */
  reset(o) { const { n, x, xp, v, rest, Rm: R, tv: t } = this; this.pose(o, R, t); for (let k = 0; k < n * 3; k += 3) { const a = rest[k], b = rest[k + 1], c = rest[k + 2]; x[k] = xp[k] = R[0] * a + R[1] * b + R[2] * c + t[0]; x[k + 1] = xp[k + 1] = R[3] * a + R[4] * b + R[5] * c + t[1]; x[k + 2] = xp[k + 2] = R[6] * a + R[7] * b + R[8] * c + t[2]; } v.fill(0); }
  /* from now on the lowest rows are held near where they hang at this moment */
  hold() { this.surface(); const H = this.hem, L = this.loc; this.home = new Float32Array(L); this.hemAt = new Float32Array(H.length * 3); for (let k = 0; k < H.length; k++) { const i = H[k] * 3; this.hemAt[k * 3] = L[i]; this.hemAt[k * 3 + 1] = L[i + 1]; this.hemAt[k * 3 + 2] = L[i + 2]; this.w[H[k]] = this.P.hemW; } this.hF = 0; }
  /* distance to the body and the way out of it, at a point in the head's own space: out[0] distance, out[1..3] unit gradient */
  dist(x, y, z, out) {
    const g0 = this.g0, s = 1 / this.gs, nx = this.gn[0], ny = this.gn[1], nz = this.gn[2], fx = (x - g0[0]) * s, fy = (y - g0[1]) * s, fz = (z - g0[2]) * s;
    if (fx < 0 || fy < 0 || fz < 0 || fx >= nx - 1 || fy >= ny - 1 || fz >= nz - 1) return false;
    const ix = fx | 0, iy = fy | 0, iz = fz | 0, tx = fx - ix, ty = fy - iy, tz = fz - iz, D = this.sdf, o = (ix * ny + iy) * nz + iz, oy = nz, ox = ny * nz;
    const c000 = D[o], c001 = D[o + 1], c010 = D[o + oy], c011 = D[o + oy + 1], c100 = D[o + ox], c101 = D[o + ox + 1], c110 = D[o + ox + oy], c111 = D[o + ox + oy + 1];
    const ux = 1 - tx, uy = 1 - ty, uz = 1 - tz;
    out[0] = ux * (uy * (uz * c000 + tz * c001) + ty * (uz * c010 + tz * c011)) + tx * (uy * (uz * c100 + tz * c101) + ty * (uz * c110 + tz * c111));
    let gx = uy * (uz * (c100 - c000) + tz * (c101 - c001)) + ty * (uz * (c110 - c010) + tz * (c111 - c011)), gy = ux * (uz * (c010 - c000) + tz * (c011 - c001)) + tx * (uz * (c110 - c100) + tz * (c111 - c101)), gz = ux * (uy * (c001 - c000) + ty * (c011 - c010)) + tx * (uy * (c101 - c100) + ty * (c111 - c110));
    const l = 1 / (Math.hypot(gx, gy, gz) + 1e-12); out[1] = gx * l; out[2] = gy * l; out[3] = gz * l; return true;
  }
  /* the wind at a time: a breeze that comes in gusts and dies down, turning a little */
  windAt(time) {
    const P = this.P, g = .5 + .5 * Math.sin(time * .43 + 1.7 * Math.sin(time * .19)), g2 = .5 + .5 * Math.sin(time * 1.31 + 2.), sp = P.wind * (.12 + P.gust * (.70 * g * g + .18 * g * g2)), a = .45 * Math.sin(time * .23 + .8);
    const d = P.windDir, ca = Math.cos(a), sa = Math.sin(a), dx = d[0] * ca + d[2] * sa, dz = -d[0] * sa + d[2] * ca, l = 1 / Math.hypot(dx, d[1], dz); return [dx * l, d[1] * l, dz * l, sp];
  }
  /* the push of the air on every triangle, shared by its corners. The body shelters the side turned away from the wind */
  air(time) {
    const { x, v, acc, tri, area } = this, P = this.P, [wx, wy, wz, sp] = this.windAt(time), cd = .5 * RHO_AIR * P.drag, im = 1 / (3 * P.density), tb = P.turb, E = this.eddy, ne = E.length / 8, U = Math.max(sp, .3);
    acc.fill(0); const ed = this.ed, ox = wx * U * time, oy = wy * U * time, oz = wz * U * time;
    for (let k = 0, m3 = this.n * 3; k < m3; k += 3) { const cx = x[k] - ox, cy = x[k + 1] - oy, cz = x[k + 2] - oz; let ex = 0, ey = 0, ez = 0; for (let m = 0; m < ne; m++) { const o = m * 8, sn = Math.sin(E[o] * cx + E[o + 1] * cy + E[o + 2] * cz + E[o + 6] * time + E[o + 7]); ex += E[o + 3] * sn; ey += E[o + 4] * sn; ez += E[o + 5] * sn; } ed[k] = ex; ed[k + 1] = ey; ed[k + 2] = ez; }     // eddies carried along by the stream: they are what makes cloth flutter
    for (let k = 0; k < tri.length; k += 3) {
      const ia = tri[k], ib = tri[k + 1], ic = tri[k + 2], a = ia * 3, b = ib * 3, c = ic * 3;
      const ux = x[b] - x[a], uy = x[b + 1] - x[a + 1], uz = x[b + 2] - x[a + 2], qx = x[c] - x[a], qy = x[c + 1] - x[a + 1], qz = x[c + 2] - x[a + 2];
      const nx = .5 * (uy * qz - uz * qy), ny = .5 * (uz * qx - ux * qz), nz = .5 * (ux * qy - uy * qx), A2 = nx * nx + ny * ny + nz * nz; if (A2 < 1e-14) continue;
      const A = Math.sqrt(A2), face = (nx * wx + ny * wy + nz * wz) / A, e = face < -.25 ? 1 : face > .25 ? .15 : 1 - .85 * (face + .25) * 2;     // the steady stream: 1 facing the wind .. .15 in the lee of the body
      const ex = (ed[a] + ed[b] + ed[c]) / 3, ey = (ed[a + 1] + ed[b + 1] + ed[c + 1]) / 3, ez = (ed[a + 2] + ed[b + 2] + ed[c + 2]) / 3;
      const s = sp * e, st = sp * tb * (.55 + .45 * e), rx = wx * s + ex * st - (v[a] + v[b] + v[c]) / 3, ry = wy * s + ey * st - (v[a + 1] + v[b + 1] + v[c + 1]) / 3, rz = wz * s + ez * st - (v[a + 2] + v[b + 2] + v[c + 2]) / 3, q = (rx * nx + ry * ny + rz * nz) / A;
      let f = cd * q * Math.abs(q) * im; const lim = 18 * Math.abs(q); if (f > lim) f = lim; else if (f < -lim) f = -lim;        // per unit of the triangle's normal-area; never more than stops the cloth within a frame
      const fx = f * nx, fy = f * ny, fz = f * nz, sa = 1 / area[ia], sb = 1 / area[ib], sc = 1 / area[ic];
      acc[a] += fx * sa; acc[a + 1] += fy * sa; acc[a + 2] += fz * sa; acc[b] += fx * sb; acc[b + 1] += fy * sb; acc[b + 2] += fz * sb; acc[c] += fx * sc; acc[c + 1] += fy * sc; acc[c + 2] += fz * sc;
    }
  }
  /* one frame: from pose A (last frame) to pose B (now), in small steps */
  step(dt, A, B, breath = 0) {
    const t0 = performance.now(), P = this.P, { n, x, xp, v, w, acc, rest, cI, cJ, cD, cK, rad, skip, Rm: R, tv: t, Rp, tp } = this, bodyV = (Math.abs(B.yaw - A.yaw) + Math.abs(B.pitch - A.pitch)) / dt * .3, sub = Math.max(1, Math.min(P.sub, Math.round(dt * P.rate))), h = Math.min(dt / sub, 1 / 420), ih = 1 / h,       // small steps of about 1/600 s; a machine or a frame too slow for that sees the cloth move in slow motion, never stretch
       o = { pitch: 0, yaw: 0, lift: 0 }, q = [0, 0, 0, 0];
    this.time += h * sub; if (P.on) this.air(this.time); else acc.fill(0);
    const D = this.sdf, g0x = this.g0[0], g0y = this.g0[1], g0z = this.g0[2], gi = 1 / this.gs, ny = this.gn[1], nz = this.gn[2], nyz = ny * nz, gnx = this.gn[0] - 1, gny = ny - 1, gnz = nz - 1;
    const mass = P.density * this.meanArea, soft = [0, P.shear * mass / (h * h), P.bend * mass / (h * h), 0], cF = this.cF;
    if (Math.abs(h - this.hF) > h * .02 || this.sorF !== P.sor) { this.hF = h; this.sorF = P.sor; for (let c = 0; c < this.nc; c++) { const yi = rest[cI[c] + 1], yj = rest[cJ[c] + 1], hs = cK[c] === 0 || cK[c] === 3 ? P.heavy : 0, wi = w[cI[c] / 3] * Math.exp(-hs * (yi - Math.min(yi, yj))), wj = w[cJ[c] / 3] * Math.exp(-hs * (yj - Math.min(yi, yj))), q = wi + wj ?      /* of two points on a thread the upper one gives way a little less: what the cloth hangs from is felt further down within one small step */
         (cK[c] ? 1 : P.sor) / (wi + wj + soft[cK[c]]) : 0; cF[c * 2] = wi * q; cF[c * 2 + 1] = wj * q; } }
    const keep = 1 - Math.min(.9, P.damp * h), mu = P.friction, gh = G * h;
    for (let s = 0; s < sub; s++) {
      const lerp = (f) => { o.pitch = A.pitch + (B.pitch - A.pitch) * f; o.yaw = A.yaw + (B.yaw - A.yaw) * f; o.lift = A.lift + (B.lift - A.lift) * f; };
      lerp(s / sub); this.pose(o, Rp, tp); lerp((s + 1) / sub); this.pose(o, R, t);
      for (let i = 0, k = 0; i < n; i++, k += 3) {
        xp[k] = x[k]; xp[k + 1] = x[k + 1]; xp[k + 2] = x[k + 2];
        if (w[i]) { v[k] += h * acc[k]; v[k + 1] += h * acc[k + 1] - gh; v[k + 2] += h * acc[k + 2]; x[k] += h * v[k]; x[k + 1] += h * v[k + 1]; x[k + 2] += h * v[k + 2]; }
        else { const a = rest[k], b = rest[k + 1], c = rest[k + 2]; x[k] = R[0] * a + R[1] * b + R[2] * c + t[0]; x[k + 1] = R[3] * a + R[4] * b + R[5] * c + t[1]; x[k + 2] = R[6] * a + R[7] * b + R[8] * c + t[2]; }
      }
      if (this.hemAt) { const H = this.hem, T = this.hemAt, kh = P.hemK; for (let q = 0; q < H.length; q++) { const k = H[q] * 3, a = T[q * 3], b = T[q * 3 + 1], c = T[q * 3 + 2]; x[k] += (R[0] * a + R[1] * b + R[2] * c + t[0] - x[k]) * kh; x[k + 1] += (R[3] * a + R[4] * b + R[5] * c + t[1] - x[k + 1]) * kh; x[k + 2] += (R[6] * a + R[7] * b + R[8] * c + t[2] - x[k + 2]) * kh; } }
      for (let c = 0, m = this.nLong; c < m; c++) {
        const a = cI[c], b = cJ[c], dx = x[a] - x[b], dy = x[a + 1] - x[b + 1], dz = x[a + 2] - x[b + 2], l2 = dx * dx + dy * dy + dz * dz, d = cD[c]; if (l2 <= d * d) continue; const k = d / Math.sqrt(l2) - 1, ki = k * cF[c * 2], kj = k * cF[c * 2 + 1];
        x[a] += dx * ki; x[a + 1] += dy * ki; x[a + 2] += dz * ki; x[b] -= dx * kj; x[b + 1] -= dy * kj; x[b + 2] -= dz * kj;
      }
      for (let c = this.nLong, m = this.nc; c < m; c++) {
        const a = cI[c], b = cJ[c], dx = x[a] - x[b], dy = x[a + 1] - x[b + 1], dz = x[a + 2] - x[b + 2], l = Math.sqrt(dx * dx + dy * dy + dz * dz) + 1e-12, k = (cD[c] - l) / l, ki = k * cF[c * 2], kj = k * cF[c * 2 + 1];
        x[a] += dx * ki; x[a + 1] += dy * ki; x[a + 2] += dz * ki; x[b] -= dx * kj; x[b + 1] -= dy * kj; x[b + 2] -= dz * kj;
      }
      /* buttons tie the two fronts; elsewhere the upper front only has to stay outside the under one */
      const bt = this.button, bD = this.bD;
      for (let c = 0; c < bD.length; c++) { const i = bt[c * 2], j = bt[c * 2 + 1], a = i * 3, b = j * 3, ws = w[i] + w[j]; if (!ws) continue; const dx = x[a] - x[b], dy = x[a + 1] - x[b + 1], dz = x[a + 2] - x[b + 2], l = Math.sqrt(dx * dx + dy * dy + dz * dz); if (l < 1e-9) continue; const k = (bD[c] - l) / (l * ws), ki = k * w[i], kj = k * w[j]; x[a] += dx * ki; x[a + 1] += dy * ki; x[a + 2] += dz * ki; x[b] -= dx * kj; x[b + 1] -= dy * kj; x[b + 2] -= dz * kj; }
      const pr = this.pair, pn = this.pairn;
      for (let c = 0, m = pr.length / 2; c < m; c++) { const i = pr[c * 2], j = pr[c * 2 + 1], a = i * 3, b = j * 3, ws = w[i] + w[j]; if (!ws) continue; const lx = pn[c * 3], ly = pn[c * 3 + 1], lz = pn[c * 3 + 2], nx = R[0] * lx + R[1] * ly + R[2] * lz, ny = R[3] * lx + R[4] * ly + R[5] * lz, nz = R[6] * lx + R[7] * ly + R[8] * lz;
        const g = (x[a] - x[b]) * nx + (x[a + 1] - x[b + 1]) * ny + (x[a + 2] - x[b + 2]) * nz; if (g >= .0022) continue; const k = (.0022 - g) / ws, ki = k * w[i], kj = k * w[j]; x[a] += nx * ki; x[a + 1] += ny * ki; x[a + 2] += nz * ki; x[b] -= nx * kj; x[b + 1] -= ny * kj; x[b + 2] -= nz * kj; }
      /* the body: pushed out to its distance, and held by friction against the body's own movement */
      for (let i = 0, k = 0; i < n; i++, k += 3) {
        if (!w[i] || rad[i] < 0) continue; if (skip[i]) { skip[i]--; continue; }
        const px = x[k] - t[0], py = x[k + 1] - t[1], pz = x[k + 2] - t[2]; let lx = R[0] * px + R[3] * py + R[6] * pz, ly = R[1] * px + R[4] * py + R[7] * pz, lz = R[2] * px + R[5] * py + R[8] * pz;
        const fx = (lx - g0x) * gi, fy = (ly - g0y) * gi, fz = (lz - g0z) * gi; if (fx < 0 || fy < 0 || fz < 0 || fx >= gnx || fy >= gny || fz >= gnz) continue;
        const ix = fx | 0, iy = fy | 0, iz = fz | 0, tx = fx - ix, ty = fy - iy, tz = fz - iz, o = (ix * ny + iy) * nz + iz, ux = 1 - tx, uy = 1 - ty, uz = 1 - tz;
        const c000 = D[o], c001 = D[o + 1], c010 = D[o + nz], c011 = D[o + nz + 1], c100 = D[o + nyz], c101 = D[o + nyz + 1], c110 = D[o + nyz + nz], c111 = D[o + nyz + nz + 1];
        const d0 = ux * (uy * (uz * c000 + tz * c001) + ty * (uz * c010 + tz * c011)) + tx * (uy * (uz * c100 + tz * c101) + ty * (uz * c110 + tz * c111));
        const r = rad[i] + (rad[i] > .003 ? breath * .0014 : 0), push = r - d0; if (push <= 0) { if (push < -.002) { const far = -push / ((Math.abs(v[k]) + Math.abs(v[k + 1]) + Math.abs(v[k + 2]) + bodyV) * h + 1e-4) - 1; skip[i] = far > 12 ? 12 : far > 0 ? far | 0 : 0; } continue; }
        let gx = uy * (uz * (c100 - c000) + tz * (c101 - c001)) + ty * (uz * (c110 - c010) + tz * (c111 - c011)), gy = ux * (uz * (c010 - c000) + tz * (c011 - c001)) + tx * (uz * (c110 - c100) + tz * (c111 - c101)), gz = ux * (uy * (c001 - c000) + ty * (c011 - c010)) + tx * (uy * (c101 - c100) + ty * (c111 - c110));
        const gl = 1 / (Math.sqrt(gx * gx + gy * gy + gz * gz) + 1e-12); gx *= gl; gy *= gl; gz *= gl;
        lx += gx * push; ly += gy * push; lz += gz * push;
        const nx = R[0] * gx + R[1] * gy + R[2] * gz, nY = R[3] * gx + R[4] * gy + R[5] * gz, nZ = R[6] * gx + R[7] * gy + R[8] * gz;
        const wx = R[0] * lx + R[1] * ly + R[2] * lz + t[0], wy = R[3] * lx + R[4] * ly + R[5] * lz + t[1], wz = R[6] * lx + R[7] * ly + R[8] * lz + t[2];
        let rx = wx - xp[k] - (wx - (Rp[0] * lx + Rp[1] * ly + Rp[2] * lz + tp[0])), ry = wy - xp[k + 1] - (wy - (Rp[3] * lx + Rp[4] * ly + Rp[5] * lz + tp[1])), rz = wz - xp[k + 2] - (wz - (Rp[6] * lx + Rp[7] * ly + Rp[8] * lz + tp[2]));
        const rn = rx * nx + ry * nY + rz * nZ; rx -= rn * nx; ry -= rn * nY; rz -= rn * nZ; const rl = Math.sqrt(rx * rx + ry * ry + rz * rz), f = rl <= mu * push ? 1 : mu * push / rl;
        x[k] = wx - rx * f; x[k + 1] = wy - ry * f; x[k + 2] = wz - rz * f;
      }
      const home = this.home;
      if (home) {                                                 // worn on a body the cloth is carried along by it (the air under it, the touch all round), and no point strays more than a few centimetres from where it hangs
        const rr = P.reach, r2 = rr * rr, kf = Math.max(0, 1 - P.follow * h) * keep;
        for (let i = 0, k = 0; i < n; i++, k += 3) {
          if (!w[i]) { v[k] = (x[k] - xp[k]) * ih; v[k + 1] = (x[k + 1] - xp[k + 1]) * ih; v[k + 2] = (x[k + 2] - xp[k + 2]) * ih; continue; }
          const a = home[k], b = home[k + 1], c = home[k + 2], gx = R[0] * a + R[1] * b + R[2] * c + t[0], gy = R[3] * a + R[4] * b + R[5] * c + t[1], gz = R[6] * a + R[7] * b + R[8] * c + t[2];
          const dx = x[k] - gx, dy = x[k + 1] - gy, dz = x[k + 2] - gz, d2 = dx * dx + dy * dy + dz * dz; if (d2 > r2) { const f = rr / Math.sqrt(d2); x[k] = gx + dx * f; x[k + 1] = gy + dy * f; x[k + 2] = gz + dz * f; }
          const bx = (gx - (Rp[0] * a + Rp[1] * b + Rp[2] * c + tp[0])) * ih, by = (gy - (Rp[3] * a + Rp[4] * b + Rp[5] * c + tp[1])) * ih, bz = (gz - (Rp[6] * a + Rp[7] * b + Rp[8] * c + tp[2])) * ih;
          v[k] = bx + ((x[k] - xp[k]) * ih - bx) * kf; v[k + 1] = by + ((x[k + 1] - xp[k + 1]) * ih - by) * kf; v[k + 2] = bz + ((x[k + 2] - xp[k + 2]) * ih - bz) * kf;
        }
      } else for (let k = 0, m = n * 3; k < m; k++) v[k] = (x[k] - xp[k]) * ih * keep;
    }
    this.ms += (performance.now() - t0 - this.ms) * .05;
  }
  /* back into the head's own space, made finer, with normals: what is drawn */
  surface() {
    const { n, ne, nf, x, loc, rest, Rm: R, tv: t, rpos: O, rnor: N, sF, sR, nF, nR, edge, eface, bnd, fptr, fidx, disp, index } = this;
    for (let i = 0, k = 0; i < n; i++, k += 3) { const px = x[k] - t[0], py = x[k + 1] - t[1], pz = x[k + 2] - t[2]; loc[k] = R[0] * px + R[3] * py + R[6] * pz; loc[k + 1] = R[1] * px + R[4] * py + R[7] * pz; loc[k + 2] = R[2] * px + R[5] * py + R[8] * pz; disp[i * 4] = loc[k] - rest[k]; disp[i * 4 + 1] = loc[k + 1] - rest[k + 1]; disp[i * 4 + 2] = loc[k + 2] - rest[k + 2]; }
    sF.fill(0); sR.fill(0); const P = loc, fo = (n + ne) * 3, eo = n * 3;
    for (let f = 0; f < nf; f++) { const a = fptr[f], b = fptr[f + 1], inv = 1 / (b - a); let sx = 0, sy = 0, sz = 0; for (let k = a; k < b; k++) { const c = fidx[k] * 3; sx += P[c]; sy += P[c + 1]; sz += P[c + 2]; } sx *= inv; sy *= inv; sz *= inv; const o = fo + f * 3; O[o] = sx; O[o + 1] = sy; O[o + 2] = sz; for (let k = a; k < b; k++) { const c = fidx[k] * 3; sF[c] += sx; sF[c + 1] += sy; sF[c + 2] += sz; } }
    for (let e = 0; e < ne; e++) { const a = edge[e * 2] * 3, b = edge[e * 2 + 1] * 3, mx = (P[a] + P[b]) * .5, my = (P[a + 1] + P[b + 1]) * .5, mz = (P[a + 2] + P[b + 2]) * .5, o = eo + e * 3; sR[a] += mx; sR[a + 1] += my; sR[a + 2] += mz; sR[b] += mx; sR[b + 1] += my; sR[b + 2] += mz;
      if (eface[e * 2 + 1] !== 65535) { const f0 = fo + eface[e * 2] * 3, f1 = fo + eface[e * 2 + 1] * 3; O[o] = (mx * 2 + O[f0] + O[f1]) * .25; O[o + 1] = (my * 2 + O[f0 + 1] + O[f1 + 1]) * .25; O[o + 2] = (mz * 2 + O[f0 + 2] + O[f1 + 2]) * .25; } else { O[o] = mx; O[o + 1] = my; O[o + 2] = mz; } }
    for (let i = 0, k = 0; i < n; i++, k += 3) {
      if (bnd[i * 2] !== 65535) { const a = bnd[i * 2] * 3, b = bnd[i * 2 + 1] * 3; O[k] = (P[a] + P[b]) * .125 + P[k] * .75; O[k + 1] = (P[a + 1] + P[b + 1]) * .125 + P[k + 1] * .75; O[k + 2] = (P[a + 2] + P[b + 2]) * .125 + P[k + 2] * .75; }
      else { const m = nR[i], im = 1 / m, f = 1 / nF[i], r = 2 * im; O[k] = (sF[k] * f + sR[k] * r + (m - 3) * P[k]) * im; O[k + 1] = (sF[k + 1] * f + sR[k + 1] * r + (m - 3) * P[k + 1]) * im; O[k + 2] = (sF[k + 2] * f + sR[k + 2] * r + (m - 3) * P[k + 2]) * im; } }
    N.fill(0);
    for (let k = 0; k < index.length; k += 6) { const a = index[k] * 3, b = index[k + 1] * 3, c = index[k + 2] * 3, d = index[k + 5] * 3, ux = O[c] - O[a], uy = O[c + 1] - O[a + 1], uz = O[c + 2] - O[a + 2], vx = O[d] - O[b], vy = O[d + 1] - O[b + 1], vz = O[d + 2] - O[b + 2], nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      N[a] += nx; N[a + 1] += ny; N[a + 2] += nz; N[b] += nx; N[b + 1] += ny; N[b + 2] += nz; N[c] += nx; N[c + 1] += ny; N[c + 2] += nz; N[d] += nx; N[d + 1] += ny; N[d + 2] += nz; }
    for (let k = 0, m = this.nr * 3; k < m; k += 3) { const l = 1 / (Math.hypot(N[k], N[k + 1], N[k + 2]) + 1e-20); N[k] *= l; N[k + 1] *= l; N[k + 2] *= l; }
  }
  /* numbers to judge a run by: how far the threads are stretched, how deep any point is in the body, the fastest point */
  check() {
    const { x, cI, cJ, cD, cK, loc, v, n } = this, q = [0, 0, 0, 0]; let st = 0, mx = 0, ne = 0, deep = 1, vm = 0;
    for (let c = 0; c < this.nc; c++) if (!cK[c] && cD[c] > .004) { const a = cI[c], b = cJ[c], e = Math.hypot(x[a] - x[b], x[a + 1] - x[b + 1], x[a + 2] - x[b + 2]) / cD[c] - 1; st += Math.abs(e); mx = Math.max(mx, Math.abs(e)); ne++; }
    for (let i = 0; i < n; i++) { if (this.dist(loc[i * 3], loc[i * 3 + 1], loc[i * 3 + 2], q) && this.rad[i] > 0) deep = Math.min(deep, q[0]); vm = Math.max(vm, Math.hypot(v[i * 3], v[i * 3 + 1], v[i * 3 + 2])); }
    return { stretchMean: st / ne, stretchMax: mx, nearest: deep, vmax: vm, ms: this.ms };
  }
}

/* As a worker: app.js sends the head's pose each frame with three arrays to fill, and gets them back with the cloth in them */
if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  let c = null;
  self.onmessage = e => {
    const m = e.data;
    if (m.init) {
      c = new Cloth(m.man, m.buf, m.pivot); Object.assign(c.P, m.P || {}); c.reset(m.pose);
      const on = c.P.on; c.P.on = false; for (let i = 0; i < 180; i++) c.step(1 / 60, m.pose, m.pose); c.hold(); c.P.on = on; c.time = 0; c.ms = 0; c.surface();       // let it fall into place before it is shown
      self.postMessage({ ready: true, n: c.n, nr: c.nr, tw: c.tw, th: c.th, index: c.index, key: c.key, light: c.light, seam: c.seam, zcut: c.zcut, rpos: c.rpos, rnor: c.rnor, disp: c.disp }); return;
    }
    if (m.P) Object.assign(c.P, m.P);
    if (m.reset) c.reset(m.reset);
    if (m.step) {
      if (Math.abs(m.B.yaw - m.A.yaw) > .7 || Math.abs(m.B.pitch - m.A.pitch) > .7) c.reset(m.B); else c.step(m.dt, m.A, m.B, m.breath);       // a jump of the head (not a turn) would tear the cloth: it is laid back on instead
      c.surface();
      if (!c.P.fixed) { if (c.ms > 9 && c.P.sub > 5) c.P.sub--; else if (c.ms < 5.5 && c.P.sub < 12) c.P.sub++; }                    // as many small steps as this machine does in good time
      m.pos.set(c.rpos); m.nor.set(c.rnor); m.disp.set(c.disp); self.postMessage({ pos: m.pos, nor: m.nor, disp: m.disp, ms: c.ms, sub: c.P.sub }, [m.pos.buffer, m.nor.buffer, m.disp.buffer]);
    }
    if (m.check) self.postMessage({ check: c.check(), P: c.P });
  };
}
