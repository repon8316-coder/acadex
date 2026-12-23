/* ACADEX OMR engine v4.2 (template-driven: ACX-A4-OMR30-V4 MCQ piece, ACX-A4-CQ-V4 CQ piece, ACX-A4-ADM-V1 admission form (portrait)). Based on the BH-OMR30-V1 engine. Pure JavaScript, no dependencies.
 * Works on ImageData-like objects {width, height, data: RGBA Uint8ClampedArray}.
 * Template coordinates are millimetres from the top-left of the sheet (landscape). */
(function (root) {
  'use strict';

  // ---------- small image helpers ----------
  function toGray(img, ch) {           // ch: undefined = luma, 0 = red channel
    const n = img.width * img.height, g = new Uint8Array(n), d = img.data;
    if (ch === 0) { for (let i = 0, j = 0; i < n; i++, j += 4) g[i] = d[j]; }
    else { for (let i = 0, j = 0; i < n; i++, j += 4) g[i] = (d[j] * 77 + d[j + 1] * 150 + d[j + 2] * 29) >> 8; }
    return { w: img.width, h: img.height, p: g };
  }

  function grayRed(img) {               // luma and red channel in one pass
    const n = img.width * img.height, g = new Uint8Array(n), r = new Uint8Array(n), d = img.data;
    for (let i = 0, j = 0; i < n; i++, j += 4) { r[i] = d[j]; g[i] = (d[j] * 77 + d[j + 1] * 150 + d[j + 2] * 29) >> 8; }
    return { gray: { w: img.width, h: img.height, p: g }, red: { w: img.width, h: img.height, p: r } };
  }
  function downscale(img, maxSide) {   // box-average downscale of RGBA image
    const s = Math.min(1, maxSide / Math.max(img.width, img.height));
    if (s === 1) return { img, s: 1 };
    const W = Math.max(1, Math.round(img.width * s)), H = Math.max(1, Math.round(img.height * s));
    const out = new Uint8ClampedArray(W * H * 4), d = img.data, iw = img.width;
    const fx = img.width / W, fy = img.height / H;
    for (let y = 0; y < H; y++) {
      const y0 = Math.floor(y * fy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * fy));
      for (let x = 0; x < W; x++) {
        const x0 = Math.floor(x * fx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * fx));
        let r = 0, g = 0, b = 0, c = 0;
        for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) {
          const k = (yy * iw + xx) * 4; r += d[k]; g += d[k + 1]; b += d[k + 2]; c++;
        }
        const o = (y * W + x) * 4; out[o] = r / c; out[o + 1] = g / c; out[o + 2] = b / c; out[o + 3] = 255;
      }
    }
    return { img: { width: W, height: H, data: out }, s: W / img.width };
  }

  // adaptive threshold: dark if pixel < local mean - C  (integral image)
  function adaptiveDark(g, block, C) {
    const { w, h, p } = g, I = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) {
      let row = 0;
      for (let x = 0; x < w; x++) { row += p[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row; }
    }
    const r = block >> 1, m = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
        const s = I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0];
        const mean = s / ((y1 - y0) * (x1 - x0));
        m[y * w + x] = p[y * w + x] < mean - C ? 1 : 0;
      }
    }
    return m;
  }

  // connected components (8-connectivity) with stats
  function components(mask, w, h, minArea) {
    const lab = new Int32Array(w * h), parent = [0];
    const find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
    let next = 1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x; if (!mask[i]) continue;
      const ns = [];
      if (x > 0 && lab[i - 1]) ns.push(lab[i - 1]);
      if (y > 0) {
        if (lab[i - w]) ns.push(lab[i - w]);
        if (x > 0 && lab[i - w - 1]) ns.push(lab[i - w - 1]);
        if (x < w - 1 && lab[i - w + 1]) ns.push(lab[i - w + 1]);
      }
      if (!ns.length) { parent.push(next); lab[i] = next++; continue; }
      let m = find(ns[0]);
      for (let k = 1; k < ns.length; k++) { const r = find(ns[k]); if (r !== m) { if (r < m) { parent[m] = r; m = r; } else parent[r] = m; } }
      lab[i] = m;
    }
    const st = new Map();
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x; if (!lab[i]) continue;
      const r = find(lab[i]); let s = st.get(r);
      if (!s) { s = { area: 0, x0: x, x1: x, y0: y, y1: y, sx: 0, sy: 0 }; st.set(r, s); }
      s.area++; s.sx += x; s.sy += y;
      if (x < s.x0) s.x0 = x; if (x > s.x1) s.x1 = x; if (y < s.y0) s.y0 = y; if (y > s.y1) s.y1 = y;
    }
    const out = [];
    for (const s of st.values()) if (s.area >= minArea) {
      s.cx = s.sx / s.area; s.cy = s.sy / s.area; s.bw = s.x1 - s.x0 + 1; s.bh = s.y1 - s.y0 + 1; out.push(s);
    }
    return out;
  }

  // ---------- geometry ----------
  function solve(A, b) {               // gaussian elimination, A n×n
    const n = b.length;
    for (let i = 0; i < n; i++) {
      let p = i; for (let k = i + 1; k < n; k++) if (Math.abs(A[k][i]) > Math.abs(A[p][i])) p = k;
      [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
      if (Math.abs(A[i][i]) < 1e-12) return null;
      for (let k = i + 1; k < n; k++) {
        const f = A[k][i] / A[i][i]; if (!f) continue;
        for (let j = i; j < n; j++) A[k][j] -= f * A[i][j]; b[k] -= f * b[i];
      }
    }
    const x = new Array(n);
    for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let j = i + 1; j < n; j++) s -= A[i][j] * x[j]; x[i] = s / A[i][i]; }
    return x;
  }
  function homography(src, dst) {      // maps src[i] -> dst[i]
    const A = [], b = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = src[i], [u, v] = dst[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
    }
    const h = solve(A, b); if (!h) return null;
    return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
  }
  function apply(H, x, y) {
    const w = H[6] * x + H[7] * y + H[8];
    return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
  }
  function polyArea(p) { let a = 0; for (let i = 0; i < p.length; i++) { const j = (i + 1) % p.length; a += p[i][0] * p[j][1] - p[j][0] * p[i][1]; } return a / 2; }
  function isConvex(p) {
    let s = 0;
    for (let i = 0; i < 4; i++) {
      const a = p[i], b = p[(i + 1) % 4], c = p[(i + 2) % 4];
      const z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      if (z === 0) return false; const sg = Math.sign(z); if (s && sg !== s) return false; s = sg;
    }
    return true;
  }
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

  function orderClockwise(pts) {
    const cx = pts.reduce((s, p) => s + p[0], 0) / 4, cy = pts.reduce((s, p) => s + p[1], 0) / 4;
    return pts.slice().sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  }

  // ---------- marker detection (corner squares) ----------
  // returns clockwise list of 4 marker centres in img pixel coordinates, or null
  function findMarkers(img, all) {
    const ds = downscale(img, 1000), sm = ds.img, s = ds.s;
    const g = toGray(sm);
    const side = Math.max(sm.width, sm.height);
    const block = Math.max(15, (Math.round(side / 22) | 1));
    const mask = adaptiveDark(g, block, 12);
    const minArea = Math.max(20, side * side * 0.00006);
    const comps = components(mask, sm.width, sm.height, minArea);
    const cand = comps.filter(c => {
      const ar = c.bw / c.bh, ext = c.area / (c.bw * c.bh);
      return ar > 0.4 && ar < 2.5 && ext > 0.5 && c.bw < side * 0.2 && c.bh < side * 0.2;
    }).sort((a, b) => b.area - a.area).slice(0, 14);
    const quads = [];
    for (let a = 0; a < cand.length; a++) for (let b = a + 1; b < cand.length; b++)
      for (let c = b + 1; c < cand.length; c++) for (let d = c + 1; d < cand.length; d++) {
        const q = [cand[a], cand[b], cand[c], cand[d]];
        const areas = q.map(o => o.area); if (Math.max(...areas) / Math.min(...areas) > 4.5) continue;
        const pts = orderClockwise(q.map(o => [o.cx, o.cy]));
        if (!isConvex(pts)) continue;
        const e = [0, 1, 2, 3].map(i => dist(pts[i], pts[(i + 1) % 4]));
        if (Math.max(e[0], e[2]) / Math.min(e[0], e[2]) > 2.0 || Math.max(e[1], e[3]) / Math.min(e[1], e[3]) > 2.0) continue;
        const asp = Math.max(e[0] + e[2], e[1] + e[3]) / Math.min(e[0] + e[2], e[1] + e[3]);
        if (asp < 1.2 || asp > 3.8) continue;
        // marker size must match the quad size (7 mm marker vs ~212 mm span)
        const mside = Math.sqrt(areas.reduce((x, y) => x + y, 0) / 4), span = Math.max(e[0] + e[2], e[1] + e[3]) / 2;
        const ratio = mside / span; if (ratio < 0.022 || ratio > 0.1) continue;
        const A = Math.abs(polyArea(pts));
        quads.push({ A, pts });
      }
    if (!quads.length) return null;
    quads.sort((a, b) => b.A - a.A);
    const list = quads.slice(0, 6).map(q => q.pts.map(p => [p[0] / s, p[1] / s]));
    return all ? list : list[0];
  }

  // refine a marker centre at full resolution (Otsu inside a local window)
  function refineMarker(g, p, rad) {
    const x0 = Math.max(0, Math.round(p[0] - rad)), x1 = Math.min(g.w - 1, Math.round(p[0] + rad));
    const y0 = Math.max(0, Math.round(p[1] - rad)), y1 = Math.min(g.h - 1, Math.round(p[1] + rad));
    const hist = new Array(256).fill(0); let n = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { hist[g.p[y * g.w + x]]++; n++; }
    let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sB = 0, wB = 0, best = 0, th = 100;
    for (let i = 0; i < 256; i++) {
      wB += hist[i]; if (!wB) continue; const wF = n - wB; if (!wF) break;
      sB += i * hist[i]; const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) * (mB - mF);
      if (v > best) { best = v; th = i; }
    }
    const W = x1 - x0 + 1, H = y1 - y0 + 1, m = new Uint8Array(W * H);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) m[(y - y0) * W + x - x0] = g.p[y * g.w + x] <= th ? 1 : 0;
    const cs = components(m, W, H, 4);
    if (!cs.length) return p;
    let pick = null, bd = 1e9;
    for (const c of cs) { const d = Math.hypot(c.cx + x0 - p[0], c.cy + y0 - p[1]) - Math.sqrt(c.area); if (d < bd) { bd = d; pick = c; } }
    return [pick.cx + x0, pick.cy + y0];
  }

  // ---------- sampling in sheet (mm) space ----------
  function makeSampler(red, H) {
    const { w, h, p } = red;
    return function (xmm, ymm) {
      const q = apply(H, xmm, ymm), x = q[0], y = q[1];
      if (x < 0 || y < 0 || x >= w - 1 || y >= h - 1) return 255;
      const xi = x | 0, yi = y | 0, fx = x - xi, fy = y - yi, i = yi * w + xi;
      return (p[i] * (1 - fx) + p[i + 1] * fx) * (1 - fy) + (p[i + w] * (1 - fx) + p[i + w + 1] * fx) * fy;
    };
  }
  // raster of a mm rectangle at given resolution (px per mm)
  function raster(sample, x0, y0, wmm, hmm, k) {
    const W = Math.max(1, Math.round(wmm * k)), Hh = Math.max(1, Math.round(hmm * k)), a = new Float32Array(W * Hh);
    for (let j = 0; j < Hh; j++) for (let i = 0; i < W; i++) a[j * W + i] = sample(x0 + (i + 0.5) / k, y0 + (j + 0.5) / k);
    return { W, H: Hh, a };
  }
  function percentile(arr, q) {
    const n = arr.length;
    if (n < 64) { const s = Array.from(arr).sort((a, b) => a - b); return s[Math.min(n - 1, Math.floor(q * n))]; }
    const h = new Uint32Array(256);                       // values are 0..255 grey levels: histogram is O(n)
    for (let i = 0; i < n; i++) { let v = arr[i] | 0; h[v < 0 ? 0 : v > 255 ? 255 : v]++; }
    const k = Math.min(n - 1, Math.floor(q * n)); let c = 0;
    for (let v = 0; v < 256; v++) { c += h[v]; if (c > k) return v; }
    return 255;
  }

  // ---------- timing bars ----------
  function findBar(sample, bar, size, pred) {
    const K = 8, wx = 10, wy = 6;                 // search window 10 x 6 mm around prediction
    const x0 = bar.cx + pred[0] - wx / 2, y0 = bar.cy + pred[1] - wy / 2;
    const r = raster(sample, x0, y0, wx, wy, K);
    const bg = percentile(r.a, 0.9), m = new Uint8Array(r.a.length);
    for (let i = 0; i < r.a.length; i++) m[i] = r.a[i] < 0.55 * bg ? 1 : 0;
    const cs = components(m, r.W, r.H, 3), exp = size[0] * size[1] * K * K;
    let best = null;
    for (const c of cs) {
      if (!(c.area > 0.4 * exp && c.area < 1.9 * exp && c.bw > 1.25 * c.bh)) continue;
      const px = x0 + (c.cx + 0.5) / K, py = y0 + (c.cy + 0.5) / K;
      const d = Math.hypot(px - bar.cx - pred[0], py - bar.cy - pred[1]);
      if (!best || d < best.d) best = { d, off: [px - bar.cx, py - bar.cy] };
    }
    return best ? best.off : null;
  }

  // Bars are tracked one group (column/row of bars) at a time: first the whole group is shifted rigidly
  // (grid search, so the ends of the group break the periodic ambiguity -> no off-by-one-row errors),
  // then every bar is refined locally around that shift.
  function trackBars(sample, T, markers) {
    const groups = Object.keys(T).filter(k => Array.isArray(T[k]) && T[k].length && typeof T[k][0] === 'object');
    const mk = Object.values(markers).map(m => [m.cx, m.cy]);
    const cen = g => { const b = T[g]; return [b.reduce((s, p) => s + p.cx, 0) / b.length, b.reduce((s, p) => s + p.cy, 0) / b.length]; };
    const dm = c => Math.min(...mk.map(m => Math.hypot(c[0] - m[0], c[1] - m[1])));
    groups.sort((a, b) => dm(cen(a)) - dm(cen(b)));
    const found = mk.map(m => [m[0], m[1], 0, 0]);
    const pts = []; let missed = 0, total = 0;
    const idw = (x, y) => { let sw = 0, px = 0, py = 0; for (const f of found) { const d = Math.hypot(f[0] - x, f[1] - y) + 0.5, w = 1 / (d * d * d); sw += w; px += w * f[2]; py += w * f[3]; } return [px / sw, py / sw]; };
    for (const g of groups) {
      const bars = T[g], c = cen(g), base = idw(c[0], c[1]);
      // probe points between bars and beyond both ends (should be light)
      const gaps = [];
      for (let k = 0; k + 1 < bars.length; k++) gaps.push([(bars[k].cx + bars[k + 1].cx) / 2, (bars[k].cy + bars[k + 1].cy) / 2]);
      if (bars.length > 1) {
        const n = bars.length, a = bars[0], b = bars[1], y = bars[n - 1], z = bars[n - 2];
        gaps.push([2 * a.cx - b.cx, 2 * a.cy - b.cy], [2 * y.cx - z.cx, 2 * y.cy - z.cy]);
      }
      let best = null;
      for (let dy = -5; dy <= 5.001; dy += 0.25) for (let dx = -4; dx <= 4.001; dx += 0.5) {
        const X = base[0] + dx, Y = base[1] + dy;
        let sc = 0;
        for (const b of bars) sc -= sample(b.cx + X, b.cy + Y);
        let gl = 0; for (const q of gaps) gl += sample(q[0] + X, q[1] + Y);
        sc = sc / bars.length + (gaps.length ? gl / gaps.length : 0);
        const pen = 0.8 * Math.hypot(dx, dy);
        if (!best || sc - pen > best.s) best = { s: sc - pen, X, Y };
      }
      // refine every bar; walk outwards from the bar that fits the rigid shift best, so the prediction follows
      // a bow along the group (each bar predicted from its already-found neighbour)
      const offs = bars.map(b => findBar(sample, b, [b.w || 3, b.h || 1.5], [best.X, best.Y]));
      let start = -1, sd = 1e9;
      offs.forEach((o, k) => { if (o) { const d = Math.hypot(o[0] - best.X, o[1] - best.Y); if (d < sd) { sd = d; start = k; } } });
      const res = new Array(bars.length).fill(null);
      if (start >= 0 && sd < 1.6) {
        res[start] = offs[start];
        for (const dir of [1, -1]) {
          let pred = offs[start];
          for (let k = start + dir; k >= 0 && k < bars.length; k += dir) {
            const b = bars[k];
            let o = offs[k] && Math.hypot(offs[k][0] - pred[0], offs[k][1] - pred[1]) < 1.6 ? offs[k] : null;
            if (!o) { const o2 = findBar(sample, b, [b.w || 3, b.h || 1.5], pred); if (o2 && Math.hypot(o2[0] - pred[0], o2[1] - pred[1]) < 1.6) o = o2; }
            if (o) { res[k] = o; pred = o; }
          }
        }
      }
      bars.forEach((b, k) => {
        total++;
        const o = res[k];
        if (!o) { missed++; found.push([b.cx, b.cy, best.X, best.Y]); return; }
        pts.push([b.cx, b.cy, o[0], o[1]]); found.push([b.cx, b.cy, o[0], o[1]]);
      });
    }
    return { pts, missed, total };
  }

  // ---------- handwritten digit model ----------
  let MODEL = null;
  function b64ToInt8(s) {
    const bin = (typeof atob === 'function') ? atob(s) : Buffer.from(s, 'base64').toString('binary');
    const a = new Int8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = (bin.charCodeAt(i) << 24) >> 24; return a;
  }
  function setDigitModel(json) {
    MODEL = json.layers.map(L => ({ in: L.in, out: L.out, scale: L.scale, w: b64ToInt8(L.w), b: Float32Array.from(L.b) }));
  }
  function mlp(x) {
    let h = x;
    MODEL.forEach((L, li) => {
      const o = new Float32Array(L.out);
      for (let j = 0; j < L.out; j++) o[j] = L.b[j];
      for (let i = 0; i < L.in; i++) { const v = h[i]; if (!v) continue; const row = i * L.out, f = v * L.scale; for (let j = 0; j < L.out; j++) o[j] += f * L.w[row + j]; }
      if (li < MODEL.length - 1) for (let j = 0; j < L.out; j++) if (o[j] < 0) o[j] = 0;
      h = o;
    });
    let mx = -1e9; for (const v of h) mx = Math.max(mx, v);
    let s = 0; const p = h.map(v => { const e = Math.exp(v - mx); s += e; return e; });
    return Array.from(p, v => v / s);
  }
  // ink: Float32Array W×H values 0..1  ->  28×28 MNIST-style vector
  function normalizeDigit(ink, W, H) {
    let x0 = W, x1 = -1, y0 = H, y1 = -1, cnt = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (ink[y * W + x] > 0.25) { cnt++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (cnt < 6) return null;
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1, s = 20 / Math.max(bw, bh);
    const nw = Math.max(1, Math.round(bw * s)), nh = Math.max(1, Math.round(bh * s));
    const tmp = new Float32Array(28 * 28), ox = (28 - nw) >> 1, oy = (28 - nh) >> 1;
    for (let j = 0; j < nh; j++) for (let i = 0; i < nw; i++) {
      const sx = x0 + (i + 0.5) / s - 0.5, sy = y0 + (j + 0.5) / s - 0.5;
      const xi = Math.max(0, Math.min(W - 2, Math.floor(sx))), yi = Math.max(0, Math.min(H - 2, Math.floor(sy)));
      const fx = Math.min(1, Math.max(0, sx - xi)), fy = Math.min(1, Math.max(0, sy - yi));
      tmp[(oy + j) * 28 + ox + i] = (ink[yi * W + xi] * (1 - fx) + ink[yi * W + xi + 1] * fx) * (1 - fy) + (ink[(yi + 1) * W + xi] * (1 - fx) + ink[(yi + 1) * W + xi + 1] * fx) * fy;
    }
    let m = 0, cx = 0, cy = 0;
    for (let y = 0; y < 28; y++) for (let x = 0; x < 28; x++) { const v = tmp[y * 28 + x]; m += v; cx += v * x; cy += v * y; }
    cx /= m; cy /= m; const dx = 13.5 - cx, dy = 13.5 - cy;
    const out = new Float32Array(784);
    for (let y = 0; y < 28; y++) for (let x = 0; x < 28; x++) {
      const sx = x - dx, sy = y - dy, xi = Math.floor(sx), yi = Math.floor(sy), fx = sx - xi, fy = sy - yi;
      const g = (a, b) => (a < 0 || b < 0 || a > 27 || b > 27) ? 0 : tmp[b * 28 + a];
      out[y * 28 + x] = Math.min(1, (g(xi, yi) * (1 - fx) + g(xi + 1, yi) * fx) * (1 - fy) + (g(xi, yi + 1) * (1 - fx) + g(xi + 1, yi + 1) * fx) * fy);
    }
    return out;
  }
  function readBoxDigit(sample, box) {
    if (!MODEL) return null;
    const K = 8, inset = 0.45;
    const r = raster(sample, box.x + inset, box.y + inset, box.w - 2 * inset, box.h - 2 * inset, K);
    const bg = Math.max(60, percentile(r.a, 0.92));
    const ink = new Float32Array(r.a.length);
    for (let i = 0; i < r.a.length; i++) ink[i] = Math.max(0, Math.min(1, (bg * 0.82 - r.a[i]) / (bg * 0.45)));
    const v = normalizeDigit(ink, r.W, r.H);
    if (!v) return null;            // empty box
    return mlp(v);
  }

  // ---------- main read ----------
  const FILL = 0.30;
  let TEMPLATES = [];
  function setTemplates(list) { TEMPLATES = list; }

  // which piece? MCQ piece marker quad ~188x113 mm (1.67), CQ piece ~187x73 mm (2.56)
  function quadAspect(P) {
    const e = [0, 1, 2, 3].map(i => dist(P[i], P[(i + 1) % 4]));
    return Math.max(e[0] + e[2], e[1] + e[3]) / Math.min(e[0] + e[2], e[1] + e[3]);
  }
  function tplAspect(t) { const M = t.markers, a = Math.abs(M.TR.cx - M.TL.cx), b = Math.abs(M.BL.cy - M.TL.cy); return Math.max(a, b) / Math.min(a, b); }
  function tplLandscape(t) { const M = t.markers; return Math.abs(M.TR.cx - M.TL.cx) >= Math.abs(M.BL.cy - M.TL.cy); }

  function read(img, opts) {
    opts = opts || {};
    const t0 = Date.now();
    const quads = opts.quads || (opts.corners ? [opts.corners] : findMarkers(img, true));
    if (!quads) return { ok: false, reason: 'markers' };
    const gr = grayRed(img), gray = gr.gray, red = gr.red;
    const list = opts.template ? [opts.template] : TEMPLATES;
    let best = null; const cands = [];
    for (let pts of quads) {
    const span = dist(pts[0], pts[2]);
    pts = pts.map(p => refineMarker(gray, p, span * 0.03));
    const asp = quadAspect(pts);
    for (const tp of list) {
      const M = tp.markers, dstMM = [[M.TL.cx, M.TL.cy], [M.TR.cx, M.TR.cy], [M.BR.cx, M.BR.cy], [M.BL.cx, M.BL.cy]];
      const T = tp.timing;
      const ob = T.answers_left ? T.answers_left.concat(T.answers_right) : T.id_left.concat(T.id_right_outer);
      const land = tplLandscape(tp);
      for (let r = 0; r < 4; r++) {
        const P = [0, 1, 2, 3].map(i => pts[(i + r) % 4]);
        if ((dist(P[0], P[1]) < dist(P[1], P[2])) === land) continue;
        const H = homography(dstMM, P); if (!H) continue;
        const smp = makeSampler(red, H);
        let score = 0;
        for (const b of ob) score += (smp(b.cx, b.cy - 2.0) + smp(b.cx, b.cy + 2.0)) / 2 - smp(b.cx, b.cy);
        score /= ob.length;
        score -= 30 * Math.abs(Math.log(asp / tplAspect(tp)));   // prefer the template whose shape matches
        cands.push({ score, H, P, tp });
      }
    }
    }
    cands.sort((a, b) => b.score - a.score);
    let tb = null, lastFail = { ok: false, reason: 'orientation' };
    for (const c of cands.slice(0, 4)) {
      if (c.score <= 2) break;
      const t = trackBars(makeSampler(red, c.H), c.tp.timing, c.tp.markers);
      if (t.missed <= t.total * 0.2) { best = c; tb = t; break; }
      lastFail = { ok: false, reason: 'bars', missed: t.missed, total: t.total };
    }
    if (!tb) return lastFail;
    const tpl = best.tp, M = tpl.markers, T = tpl.timing;
    let inkRef = 40;                               // red-channel level of the printed black corner squares
    const H = best.H, sample = makeSampler(red, H);
    { const v = []; for (const k of ['TL', 'TR', 'BL', 'BR']) { const mk = M[k], h = (mk.size || 9) * 0.25; for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) v.push(sample(mk.cx + i * h / 2, mk.cy + j * h / 2)); } inkRef = percentile(v, 0.5); }
    const BP = tb.pts;
    // displacement at (x,y): moving-least-squares affine fit of the bar offsets (weights 1/(d^2+25)^2)
    const cache = new Map();
    function correct(x, y) {
      const key = (x * 100 | 0) + ',' + (y * 100 | 0); if (cache.has(key)) return cache.get(key);
      let S = [0, 0, 0, 0, 0, 0], bx = [0, 0, 0], by = [0, 0, 0];   // normal equations (sym 3x3)
      for (const p of BP) {
        const u = p[0] - x, v = p[1] - y, d2 = u * u + v * v, q = 25 / (d2 + 25), w = q * q;
        S[0] += w; S[1] += w * u; S[2] += w * v; S[3] += w * u * u; S[4] += w * u * v; S[5] += w * v * v;
        bx[0] += w * p[2]; bx[1] += w * u * p[2]; bx[2] += w * v * p[2];
        by[0] += w * p[3]; by[1] += w * u * p[3]; by[2] += w * v * p[3];
      }
      const A = [[S[0], S[1], S[2]], [S[1], S[3] + 1e-9 * S[0], S[4]], [S[2], S[4], S[5] + 1e-9 * S[0]]];
      const sx = solve(A.map(r => r.slice()), bx.slice()), sy = solve(A.map(r => r.slice()), by.slice());
      let r;
      if (sx && sy && isFinite(sx[0]) && isFinite(sy[0]) && Math.abs(sx[0]) < 8 && Math.abs(sy[0]) < 8) r = [x + sx[0], y + sy[0]];
      else r = [x + bx[0] / S[0], y + by[0] / S[0]];
      cache.set(key, r); return r;
    }
    const csample = (x, y) => { const q = correct(x, y); return sample(q[0], q[1]); };

    // dark fraction inside 0.75 r; the window may slide up to 0.8 mm to absorb small residual misalignment
    const ST = 0.15, SLIDE = 5, diskCache = {};       // 0.15 mm grid, slide up to 0.75 mm
    function diskFor(rr) {
      const key = rr.toFixed(3); if (diskCache[key]) return diskCache[key];
      const m = Math.round(rr / ST), out = [];
      for (let j = -m; j <= m; j++) for (let i = -m; i <= m; i++) if (i * i + j * j <= m * m) out.push(j, i);
      return (diskCache[key] = out);
    }
    // Fill measure (v4.2): continuous darkness of each grid cell (0 = paper, 1 = as dark as the printed black corner
    // squares). Score = mean darkness over the disk (blur-proof). A bubble whose 90th-percentile darkness stays low
    // (faint grey, pencil smudge) is damped, so it is ignored steadily instead of flickering between frames.
    function rawFill(o, r) {
      const q = correct(o.cx, o.cy), rr = r * 0.75;
      const ring = [];
      for (let a = 0; a < 16; a++) { const ang = a * Math.PI / 8; ring.push(sample(q[0] + Math.cos(ang) * (r + 1.0), q[1] + Math.sin(ang) * (r + 1.0))); }
      const bg = Math.max(70, percentile(ring, 0.75)), span = Math.max(30, bg - inkRef);
      const m = Math.round(rr / ST), c0 = m + SLIDE, n1 = 2 * c0 + 1, g = new Float32Array(n1 * n1), R = c0 * ST;
      for (let j = 0; j < n1; j++) for (let i = 0; i < n1; i++) { let v = (bg - sample(q[0] - R + i * ST, q[1] - R + j * ST)) / span; g[j * n1 + i] = v < 0 ? 0 : v > 1 ? 1 : v; }
      const disk = diskFor(rr), nd = disk.length / 2;
      let best = -1, bestBase = 0;
      for (let oy = -2; oy <= 2; oy += 2) for (let ox = -2; ox <= 2; ox += 2) {       // slide up to 0.3 mm
        let d = 0; const base = (c0 + oy) * n1 + c0 + ox;
        for (let k = 0; k < disk.length; k += 2) d += g[base + disk[k] * n1 + disk[k + 1]];
        if (d > best) { best = d; bestBase = base; }
      }
      const hist = new Uint16Array(65);
      for (let k = 0; k < disk.length; k += 2) hist[(g[bestBase + disk[k] * n1 + disk[k + 1]] * 64) | 0]++;
      let peak = 0;
      for (let b = 0, c = 0, kk = Math.floor(nd * 0.9); b <= 64; b++) { c += hist[b]; if (c > kk) { peak = b / 64; break; } }
      return [best / nd, peak];
    }
    // Normalise against this photo's own pen-ink level (median of the darkest bubble in each row), so glare,
    // shadow or blur that weakens every mark equally does not push real marks under the threshold.
    const RAW = new Map();
    const raw = (o, r) => { let v = RAW.get(o); if (!v) { v = rawFill(o, r); RAW.set(o, v); } return v; };
    let refMean = 0.75, refPeak = 0.9;
    {
      const rows = [];
      const Fx = tpl.fields;
      if (Fx.answers) Fx.answers.questions.forEach(q => rows.push([q.options, Fx.answers.r]));
      for (const k of Object.keys(Fx)) if (Fx[k].type === 'digits') Fx[k].columns.forEach(c => rows.push([c, Fx[k].r]));
      const ms = [], ps = [];
      for (const [opts, r] of rows) { let bm = 0, bp = 0; for (const o of opts) { const v = raw(o, r); if (v[0] > bm) { bm = v[0]; bp = v[1]; } } if (bm > 0.15 && bp > 0.25) { ms.push(bm); ps.push(bp); } }
      if (ms.length >= 3) { ms.sort((x, y) => x - y); ps.sort((x, y) => x - y); refMean = Math.min(1, Math.max(0.3, ms[ms.length >> 1])); refPeak = Math.min(1, Math.max(0.35, ps[ps.length >> 1])); }
    }
    function fill(o, r) {
      const v = raw(o, r);
      let f = v[0] / refMean * 0.8;
      if (v[1] < 0.6 * refPeak) f *= 0.3;          // no real pen ink here (faint grey, pencil, smudge)
      if (f > 0.18 && f < 0.42) ambiguous++;
      return f;
    }
    let ambiguous = 0;
    function pick(opts, r) {
      const sc = opts.map(o => fill(o, r)); const mx = Math.max(...sc), on = [];
      // a second mark counts (= multiple) only if it is at least half as dark as the strongest one in the row
      sc.forEach((s, i) => { if (s >= FILL && s >= mx * 0.5) on.push(i); });
      return { sc, on };
    }

    const F = tpl.fields;
    const out = { ok: true, template_id: tpl.template_id, part: tpl.kind === 'admission' ? 'ADM' : F.answers ? 'MCQ' : 'CQ' };
    if (F.answers) out.answers = F.answers.questions.map(q => {
      const p = pick(q.options, F.answers.r); if (opts.debug && opts.debug.includes(q.q)) out['dbg' + q.q] = p.sc.map(v => v.toFixed(2)) + ' @' + correct(q.options[0].cx, q.options[0].cy).map(v=>v.toFixed(2)) + ' tpl ' + q.options[0].cx + ',' + q.options[0].cy;
      return p.on.length === 0 ? '' : p.on.length > 1 ? '*' : q.options[p.on[0]].value;
    });
    function digits(field) {
      const f = F[field], res = { value: '', ok: true, fromHandwriting: [], unresolved: [] };
      f.columns.forEach((col, c) => {
        const p = pick(col, f.r);
        if (p.on.length === 1) { res.value += String(col[p.on[0]].value); return; }
        const probs = f.boxes ? readBoxDigit(csample, f.boxes[c]) : null;
        if (p.on.length > 1 && probs) {
          const cand = p.on.map(i => col[i].value).sort((a, b) => probs[b] - probs[a]);
          const sum = p.on.reduce((s, i) => s + probs[col[i].value], 0);
          if (probs[cand[0]] / (sum || 1) > 0.8 && probs[cand[0]] > 0.15) { res.value += cand[0]; res.fromHandwriting.push(c); return; }
        }
        if (p.on.length === 0 && probs) {
          let bi = 0; for (let i = 1; i < 10; i++) if (probs[i] > probs[bi]) bi = i;
          if (probs[bi] > 0.9) { res.value += bi; res.fromHandwriting.push(c); return; }
        }
        res.value += '?'; res.ok = false; res.unresolved.push({ col: c, filled: p.on.map(i => col[i].value) });
      });
      return res;
    }
    function choice(field) {
      const f = F[field]; if (!f) return undefined;
      const all = [].concat(...f.columns), p = pick(all, f.r);
      return p.on.length === 1 ? String(all[p.on[0]].value) : (p.on.length ? '*' : '');
    }
    if (F.roll) out.roll = digits('roll');
    if (F.subject_code) out.subject = digits('subject_code');
    if (F.cq_total) out.cq_total = digits('cq_total');
    out.set = choice('set_code'); out.group = choice('group'); out.cls = choice('class');
    out.session = choice('session'); out.batch = choice('batch'); out.exam_type = choice('exam_type');
    if (tpl.kind === 'admission') {           // generic: every bubble field of the template
      out.fields = {};
      for (const k of Object.keys(F)) {
        const f = F[k];
        if (f.type === 'digits') out.fields[k] = digits(k);
        else if (f.type === 'choice') out.fields[k] = choice(k);
        else if (f.type === 'flag') out.fields[k] = fill(f.columns[0][0], f.r) >= FILL;
      }
    }
    out.barsMissed = tb.missed; out.ambiguous = ambiguous; out.H = H; out.corners = best.P; out.ms = Date.now() - t0;
    return out;
  }

  // crop of a sheet region (mm) as RGBA ImageData-like, for thumbnails and prompts
  function crop(img, H, x0, y0, wmm, hmm, k) {
    const W = Math.round(wmm * k), Hh = Math.round(hmm * k), out = new Uint8ClampedArray(W * Hh * 4), d = img.data, iw = img.width, ih = img.height;
    for (let j = 0; j < Hh; j++) for (let i = 0; i < W; i++) {
      const q = apply(H, x0 + (i + 0.5) / k, y0 + (j + 0.5) / k), x = Math.round(q[0]), y = Math.round(q[1]), o = (j * W + i) * 4;
      if (x < 0 || y < 0 || x >= iw || y >= ih) { out[o] = out[o + 1] = out[o + 2] = 255; out[o + 3] = 255; continue; }
      const s = (y * iw + x) * 4; out[o] = d[s]; out[o + 1] = d[s + 1]; out[o + 2] = d[s + 2]; out[o + 3] = 255;
    }
    return { width: W, height: Hh, data: out };
  }

  const API = { findMarkers, read, crop, setDigitModel, setTemplates, apply };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else root.OMR = API;
})(typeof self !== 'undefined' ? self : this);
