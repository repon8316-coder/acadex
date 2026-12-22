/* OMR reading engine for BH-OMR30-V1 sheets. Pure JavaScript, no dependencies.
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
  function findMarkers(img) {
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
    let best = null;
    for (let a = 0; a < cand.length; a++) for (let b = a + 1; b < cand.length; b++)
      for (let c = b + 1; c < cand.length; c++) for (let d = c + 1; d < cand.length; d++) {
        const q = [cand[a], cand[b], cand[c], cand[d]];
        const areas = q.map(o => o.area); if (Math.max(...areas) / Math.min(...areas) > 4.0) continue;
        const pts = orderClockwise(q.map(o => [o.cx, o.cy]));
        if (!isConvex(pts)) continue;
        const e = [0, 1, 2, 3].map(i => dist(pts[i], pts[(i + 1) % 4]));
        if (Math.max(e[0], e[2]) / Math.min(e[0], e[2]) > 1.8 || Math.max(e[1], e[3]) / Math.min(e[1], e[3]) > 1.8) continue;
        const asp = Math.max(e[0] + e[2], e[1] + e[3]) / Math.min(e[0] + e[2], e[1] + e[3]);
        if (asp < 1.5 || asp > 3.4) continue;
        // marker size must match the quad size (7 mm marker vs ~212 mm span)
        const mside = Math.sqrt(areas.reduce((x, y) => x + y, 0) / 4), span = Math.max(e[0] + e[2], e[1] + e[3]) / 2;
        const ratio = mside / span; if (ratio < 0.018 || ratio > 0.07) continue;
        const A = Math.abs(polyArea(pts));
        if (!best || A > best.A) best = { A, pts };
      }
    if (!best) return null;
    return best.pts.map(p => [p[0] / s, p[1] / s]);
  }

  // refine a marker centre at full resolution (Otsu inside a local window)
  function refineMarker(img, p, rad) {
    const x0 = Math.max(0, Math.round(p[0] - rad)), x1 = Math.min(img.width - 1, Math.round(p[0] + rad));
    const y0 = Math.max(0, Math.round(p[1] - rad)), y1 = Math.min(img.height - 1, Math.round(p[1] + rad));
    const win = lumaWindow(img, x0, y0, x1, y1), WW = x1 - x0 + 1, g = { w: WW, p: win };
    const hist = new Array(256).fill(0); let n = 0;
    for (let i = 0; i < win.length; i++) { hist[win[i]]++; n++; }
    let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sB = 0, wB = 0, best = 0, th = 100;
    for (let i = 0; i < 256; i++) {
      wB += hist[i]; if (!wB) continue; const wF = n - wB; if (!wF) break;
      sB += i * hist[i]; const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) * (mB - mF);
      if (v > best) { best = v; th = i; }
    }
    const W = x1 - x0 + 1, H = y1 - y0 + 1, m = new Uint8Array(W * H);
    for (let i = 0; i < win.length; i++) m[i] = win[i] <= th ? 1 : 0;
    const cs = components(m, W, H, 4);
    if (!cs.length) return p;
    let pick = null, bd = 1e9;
    for (const c of cs) { const d = Math.hypot(c.cx + x0 - p[0], c.cy + y0 - p[1]) - Math.sqrt(c.area); if (d < bd) { bd = d; pick = c; } }
    return [pick.cx + x0, pick.cy + y0];
  }

  // ---------- sampling in sheet (mm) space ----------
  function makeSampler(img, H) {          // bilinear sample of the RED channel, read straight from RGBA
    const w = img.width, h = img.height, p = img.data, w4 = w * 4;
    const h0 = H[0], h1 = H[1], h2 = H[2], h3 = H[3], h4 = H[4], h5 = H[5], h6 = H[6], h7 = H[7], h8 = H[8];
    return function (xmm, ymm) {
      const iz = 1 / (h6 * xmm + h7 * ymm + h8), x = (h0 * xmm + h1 * ymm + h2) * iz, y = (h3 * xmm + h4 * ymm + h5) * iz;
      if (x < 0 || y < 0 || x >= w - 1 || y >= h - 1) return 255;
      const xi = x | 0, yi = y | 0, fx = x - xi, fy = y - yi, i = yi * w4 + xi * 4;
      return (p[i] * (1 - fx) + p[i + 4] * fx) * (1 - fy) + (p[i + w4] * (1 - fx) + p[i + w4 + 4] * fx) * fy;
    };
  }
  function lumaWindow(img, x0, y0, x1, y1) {   // grey values of a small window only
    const W = x1 - x0 + 1, out = new Uint8Array(W * (y1 - y0 + 1)), d = img.data, iw = img.width;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const k = (y * iw + x) * 4; out[(y - y0) * W + x - x0] = (d[k] * 77 + d[k + 1] * 150 + d[k + 2] * 29) >> 8; }
    return out;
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
    const h = new Uint32Array(256);                       // grey levels 0..255: histogram instead of sorting
    for (let i = 0; i < n; i++) { const v = arr[i] | 0; h[v < 0 ? 0 : v > 255 ? 255 : v]++; }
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

  function trackBars(sample, T, markers) {
    const groups = [['answers_left', T.answer_bar_size], ['answers_right', T.answer_bar_size],
                    ['id_left', T.id_bar_size], ['id_right', T.id_right_bar_size]];
    const items = [];
    for (const [g, sz] of groups) T[g].forEach((b, i) => items.push({ g, i, b, sz }));
    const mk = Object.values(markers).map(m => [m.cx, m.cy]);
    items.sort((p, q) => Math.min(...mk.map(m => Math.hypot(p.b.cx - m[0], p.b.cy - m[1]))) - Math.min(...mk.map(m => Math.hypot(q.b.cx - m[0], q.b.cy - m[1]))));
    const found = mk.map(m => [m[0], m[1], 0, 0]);
    const res = {}; let missed = 0;
    for (const [g] of groups) res[g] = new Array(T[g].length);
    for (const it of items) {
      let sw = 0, px = 0, py = 0;
      for (const f of found) { const d = Math.hypot(f[0] - it.b.cx, f[1] - it.b.cy) + 0.5, w = 1 / (d * d * d); sw += w; px += w * f[2]; py += w * f[3]; }
      const pred = [px / sw, py / sw];
      let off = findBar(sample, it.b, it.sz, pred);
      if (!off) { off = pred; missed++; }
      res[it.g][it.i] = off; found.push([it.b.cx, it.b.cy, off[0], off[1]]);
    }
    return { res, missed, total: items.length };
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
  const FILL = 0.45;

  function read(img, tpl, opts) {
    opts = opts || {};
    const t0 = Date.now();
    let pts = opts.corners || findMarkers(img);
    if (!pts) return { ok: false, reason: 'markers' };
    const span = dist(pts[0], pts[2]);
    pts = pts.map(p => refineMarker(img, p, span * 0.03));

    const M = tpl.markers, dstMM = [[M.TL.cx, M.TL.cy], [M.TR.cx, M.TR.cy], [M.BR.cx, M.BR.cy], [M.BL.cx, M.BL.cy]];
    // try the two rotations where the first edge is a long edge, pick by timing-bar darkness
    let best = null;
    for (let r = 0; r < 4; r++) {
      const P = [0, 1, 2, 3].map(i => pts[(i + r) % 4]);
      if (dist(P[0], P[1]) < dist(P[1], P[2])) continue;
      const H = homography(dstMM, P); if (!H) continue;
      const smp = makeSampler(img, H);
      let dark = 0, light = 0;
      for (const b of tpl.timing.answers_left.concat(tpl.timing.answers_right)) {
        dark += smp(b.cx, b.cy);
        light += smp(b.cx + 6.5, b.cy);   // paper/red area next to the bar
      }
      const score = light - dark;
      if (!best || score > best.score) best = { score, H, P };
    }
    if (!best || best.score <= 0) return { ok: false, reason: 'orientation' };
    const H = best.H, sample = makeSampler(img, H);

    // local displacement field from timing bars
    const tb = trackBars(sample, tpl.timing, M);
    if (tb.missed > tb.total * 0.25) return { ok: false, reason: 'bars', missed: tb.missed };
    const T = tpl.timing, off = tb.res;
    const xL = T.answers_left[0].cx, xR = T.answers_right[0].cx, xIL = T.id_left[0].cx, xIR = T.id_right[0].cx;
    const ansRowY = T.answers_left.map(b => b.cy), idRowY = T.id_left.map(b => b.cy);
    function nearestRow(ys, y) { let k = 0; for (let i = 1; i < ys.length; i++) if (Math.abs(ys[i] - y) < Math.abs(ys[k] - y)) k = i; return k; }
    function correct(x, y, region) {
      if (region === 'ans') {
        const k = nearestRow(ansRowY, y), t = (x - xL) / (xR - xL);
        return [x + off.answers_left[k][0] * (1 - t) + off.answers_right[k][0] * t, y + off.answers_left[k][1] * (1 - t) + off.answers_right[k][1] * t];
      }
      // id region: interpolate between the two rows around y, then between left/right bars
      let k = 0; while (k < idRowY.length - 2 && y > idRowY[k + 1]) k++;
      const u = Math.max(0, Math.min(1, (y - idRowY[k]) / (idRowY[k + 1] - idRowY[k])));
      const t = (x - xIL) / (xIR - xIL);
      const lo = (a, i) => off[a][k][i] * (1 - u) + off[a][k + 1][i] * u;
      return [x + lo('id_left', 0) * (1 - t) + lo('id_right', 0) * t, y + lo('id_left', 1) * (1 - t) + lo('id_right', 1) * t];
    }
    const correctedSampler = (region) => (x, y) => { const q = correct(x, y, region); return sample(q[0], q[1]); };

    // bubble fill ratio: dark fraction inside 0.75 r, relative to the local paper level
    let ambiguous = 0;
    function fill(o, r, region) {
      const q = correct(o.cx, o.cy, region), K = 10, rr = r * 0.75;
      const ring = [];
      for (let a = 0; a < 16; a++) { const ang = a * Math.PI / 8; ring.push(sample(q[0] + Math.cos(ang) * (r + 1.0), q[1] + Math.sin(ang) * (r + 1.0))); }
      const bg = Math.max(70, percentile(ring, 0.75));
      let n = 0, d = 0;
      for (let j = -rr; j <= rr; j += 1 / K) for (let i = -rr; i <= rr; i += 1 / K) {
        if (i * i + j * j > rr * rr) continue; n++;
        if (sample(q[0] + i, q[1] + j) < bg * 0.6) d++;
      }
      const f = d / n; if (f > 0.25 && f < 0.6) ambiguous++;   // half-filled look (blur / faint): app double-checks
      return f;
    }
    function pickCol(opts, r, region) {
      const sc = opts.map(o => fill(o, r, region));
      const on = []; sc.forEach((s, i) => { if (s >= FILL) on.push(i); });
      return { scores: sc, on };
    }

    const F = tpl.fields, out = { ok: true };
    // answers
    out.answers = F.answers.questions.map(q => {
      const p = pickCol(q.options, F.answers.r, 'ans');
      if (p.on.length === 0) return '';
      if (p.on.length > 1) return '*';             // multiple = wrong
      return q.options[p.on[0]].value;
    });
    // digit fields with handwriting fallback
    function digits(field) {
      const f = F[field], res = { value: '', ok: true, fromHandwriting: [], unresolved: [] };
      f.columns.forEach((col, c) => {
        const p = pickCol(col, f.r, 'id');
        if (p.on.length === 1) { res.value += String(col[p.on[0]].value); return; }
        const probs = readBoxDigit(correctedSampler('id'), f.boxes[c]);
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
    out.roll = digits('roll');
    out.subject = digits('subject_code');
    function choice(field) {
      const f = F[field], col = f.columns[0];
      const p = pickCol(col, f.r, 'id');
      return p.on.length === 1 ? String(col[p.on[0]].value) : (p.on.length ? '*' : '');
    }
    out.set = choice('set_code'); out.group = choice('group'); out.cls = choice('class');
    out.barsMissed = tb.missed; out.ambiguous = ambiguous;
    out.H = H; out.corners = best.P;
    out.ms = Date.now() - t0;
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

  const API = { findMarkers, read, crop, setDigitModel, apply, _normalizeDigit: normalizeDigit, _mlp: mlp };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else root.OMR = API;
})(typeof self !== 'undefined' ? self : this);
