/* Live camera scanner: finds the sheet, waits until it is steady, captures and reads it automatically. */
const Engine = (() => {
  let w = null, seq = 0; const pending = new Map();
  function worker() {
    if (!w) {
      w = new Worker('worker.js');
      w.onmessage = (e) => { const p = pending.get(e.data.id); if (p) { pending.delete(e.data.id); p(e.data); } };
    }
    return w;
  }
  function call(msg, transfer) {
    return new Promise(res => { const id = ++seq; pending.set(id, res); worker().postMessage(Object.assign({ id }, msg), transfer || []); });
  }
  return {
    detect: (img) => call({ type: 'detect', width: img.width, height: img.height, buffer: img.data.buffer }, [img.data.buffer]),
    read: (img, corners) => call({ type: 'read', width: img.width, height: img.height, buffer: img.data.buffer, corners }, [img.data.buffer]),
    warm: () => worker(),
  };
})();

function imageDataToCanvas(o) {
  const c = document.createElement('canvas'); c.width = o.w; c.height = o.h;
  c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(o.buf), o.w, o.h), 0, 0);
  return c;
}

const Scanner = (() => {
  const el = (id) => document.getElementById(id);
  let stream = null, running = false, opts = null, busy = false, track = null, torch = false;
  let hist = [], pendSig = '', cooldownUntil = 0, lostSince = 0, needLost = false, cardTimer = null;
  const det = document.createElement('canvas'), full = document.createElement('canvas');

  function status(t) { el('scanStatus').textContent = t; }
  function showCard(html, cls, ms) {
    const c = el('scanCard'); c.className = 'scan-card ' + (cls || ''); c.innerHTML = html; c.hidden = false;
    clearTimeout(cardTimer); if (ms) cardTimer = setTimeout(() => { c.hidden = true; }, ms);
  }
  function feedback(good) {
    try { navigator.vibrate && navigator.vibrate(good ? 70 : [60, 60, 60]); } catch (e) {}
    try {
      const ac = feedback.ac || (feedback.ac = new (window.AudioContext || window.webkitAudioContext)());
      const o = ac.createOscillator(), g = ac.createGain(); o.connect(g); g.connect(ac.destination);
      o.frequency.value = good ? 1046 : 330; g.gain.setValueAtTime(0.18, ac.currentTime); g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + 0.18);
      o.start(); o.stop(ac.currentTime + 0.2);
    } catch (e) {}
  }

  function drawOverlay(pts, color) {
    const v = el('video'), cv = el('overlay');
    const W = cv.clientWidth, H = cv.clientHeight; if (cv.width !== W) cv.width = W; if (cv.height !== H) cv.height = H;
    const ctx = cv.getContext('2d'); ctx.clearRect(0, 0, W, H);
    if (!pts || !v.videoWidth) return;
    // object-fit: cover mapping from video pixels to screen
    const s = Math.max(W / v.videoWidth, H / v.videoHeight), ox = (W - v.videoWidth * s) / 2, oy = (H - v.videoHeight * s) / 2;
    const P = pts.map(p => [p[0] * s + ox, p[1] * s + oy]);
    ctx.lineWidth = 4; ctx.strokeStyle = color; ctx.fillStyle = color + '33';
    ctx.beginPath(); P.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = color; P.forEach(p => { ctx.beginPath(); ctx.arc(p[0], p[1], 9, 0, 7); ctx.fill(); });
  }

  async function start(o) {
    opts = o; el('scanner').hidden = false; el('scanExam').textContent = o.title || ''; el('scanCount').textContent = o.countText ? o.countText() : '';
    el('scanCard').hidden = true; document.getElementById('toast').hidden = true; hist = []; needLost = false; cooldownUntil = 0;
    status('ক্যামেরা চালু হচ্ছে…');
    Engine.warm();
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
    } catch (e) {
      status('ক্যামেরা চালু করা যায়নি। ব্রাউজারে ক্যামেরার অনুমতি দিন।'); return;
    }
    const v = el('video'); v.srcObject = stream; await v.play().catch(() => {});
    track = stream.getVideoTracks()[0];
    try {
      const caps = track.getCapabilities ? track.getCapabilities() : {};
      if (caps.focusMode && caps.focusMode.includes('continuous')) track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
      el('torchBtn').hidden = !caps.torch;
    } catch (e) {}
    running = true; status('উত্তরপত্রটি ক্যামেরার সামনে ধরুন');
    loop();
  }

  function stop() {
    running = false;
    if (stream) stream.getTracks().forEach(t => t.stop());
    stream = null; track = null; torch = false; el('torchBtn').classList.remove('on');
    el('scanner').hidden = true; drawOverlay(null);
  }

  async function loop() {
    if (!running) return;
    const v = el('video');
    if (busy || !v.videoWidth || document.hidden) { setTimeout(loop, 80); return; }
    busy = true;
    try {
      const vw = v.videoWidth, vh = v.videoHeight, sc = Math.min(1, 720 / Math.max(vw, vh));
      det.width = Math.round(vw * sc); det.height = Math.round(vh * sc);
      const dctx = det.getContext('2d', { willReadFrequently: true });
      dctx.drawImage(v, 0, 0, det.width, det.height);
      // capture the full frame at the same moment, in case this detection is the steady one
      full.width = vw; full.height = vh;
      const fctx = full.getContext('2d', { willReadFrequently: true }); fctx.drawImage(v, 0, 0, vw, vh);
      const r = await Engine.detect(dctx.getImageData(0, 0, det.width, det.height));
      const pts = r.pts ? r.pts.map(p => [p[0] / sc, p[1] / sc]) : null;
      const now = performance.now();
      if (!pts) {
        hist = []; drawOverlay(null);
        if (!lostSince) lostSince = now;
        if (needLost && now - lostSince > 350) needLost = false;
        if (!needLost && now > cooldownUntil) status('উত্তরপত্রটি ক্যামেরার সামনে ধরুন');
      } else {
        // read at once — no waiting for steady frames. A blurred or unclear read just retries on the next frame;
        // a read with half-filled-looking bubbles is accepted only when the next frame gives the same result.
        lostSince = 0;
        drawOverlay(pts, '#22c55e');
        if (needLost && now > cooldownUntil) needLost = false;      // same sheet kept in view: the app ignores it by signature
        if (!needLost) {
          status('পড়া হচ্ছে…');
          const img = fctx.getImageData(0, 0, vw, vh);
          const res = await Engine.read(img, pts);
          const r = res.result;
          if (!r || !r.ok) {
            status(r && r.reason === 'bars' ? 'কাগজ সোজা করে ধরুন…' : 'আবার চেষ্টা হচ্ছে…');
          } else {
            const sig = [r.roll.value, r.cls, r.group, r.set, r.answers.join('')].join('|');
            if (r.ambiguous && sig !== pendSig) { pendSig = sig; status('আরেকবার মিলিয়ে দেখছি…'); }
            else {
              pendSig = '';
              const out = await opts.onRead(res);        // app decides: saved / ignored / closed
              if (out && out.close) { stop(); return; }
              if (out && out.card) { showCard(out.card, out.cls || 'good', 2600); feedback(out.cls !== 'warn'); }
              el('scanCount').textContent = opts.countText ? opts.countText() : '';
              needLost = true; lostSince = 0; cooldownUntil = performance.now() + (out && out.ignored ? 500 : 900);
              status(out && out.ignored ? 'পরের উত্তরপত্র ধরুন' : 'হয়েছে ✓  পরের উত্তরপত্র ধরুন');
            }
          }
        }
      }
    } catch (e) { console.error(e); }
    busy = false;
    setTimeout(loop, 30);
  }

  function pause() { running = false; }
  function resume() { if (stream && !running) { running = true; loop(); } }

  document.addEventListener('DOMContentLoaded', () => {
    el('scanClose').onclick = () => { stop(); opts && opts.onClose && opts.onClose(); };
    el('torchBtn').onclick = () => {
      if (!track) return; torch = !torch;
      track.applyConstraints({ advanced: [{ torch }] }).catch(() => {}); el('torchBtn').classList.toggle('on', torch);
    };
  });
  return { start, stop, pause, resume, showCard, status };
})();
