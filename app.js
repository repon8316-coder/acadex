/* ACADEX OMR scanner PWA — app logic */
'use strict';
const VERSION = '4.3.0';
const DEFAULT_API = 'https://script.google.com/macros/s/AKfycby3CVh7cBAuVF8XE2oZ-3N203TVjcWGX1xq1wDBxYs8rYW_Ns3oSWc5ie_RB2_hoIFO-Q/exec';
const SUBJECTS = [['101', 'বাংলা ১ম পত্র'], ['102', 'বাংলা ২য় পত্র'], ['107', 'ইংরেজি ১ম পত্র'], ['108', 'ইংরেজি ২য় পত্র'], ['275', 'তথ্য ও যোগাযোগ প্রযুক্তি (ICT)'],
  ['174', 'পদার্থবিজ্ঞান ১ম পত্র'], ['175', 'পদার্থবিজ্ঞান ২য় পত্র'], ['176', 'রসায়ন ১ম পত্র'], ['177', 'রসায়ন ২য় পত্র'],
  ['178', 'জীববিজ্ঞান ১ম পত্র'], ['179', 'জীববিজ্ঞান ২য় পত্র'], ['265', 'উচ্চতর গণিত ১ম পত্র'], ['266', 'উচ্চতর গণিত ২য় পত্র']];
const SUBJ = Object.fromEntries(SUBJECTS);
const TPL = window.ACX_TEMPLATES;
const EXAM_TYPES = TPL[0].rules.exam_type;            // খাতার বৃত্তের সাথে হুবহু
const SESSIONS = TPL[0].rules.session;

const $ = id => document.getElementById(id);
const bn = s => String(s).replace(/\d/g, d => '০১২৩৪৫৬৭৮৯'[d]);
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem('acx_' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('acx_' + k, JSON.stringify(v)); } catch (e) { toast('ফোনের স্টোরেজে জায়গা নেই!'); } }
};
let CFG = store.get('cfg', { api: DEFAULT_API, pin: '', beep: true });
let EXAMS = store.get('exams', []);
let ACTIVE = store.get('active', null);
let RECS = store.get('recs', []);
let STU = store.get('students', {});
const saveRecs = () => store.set('recs', RECS);
const exam = () => EXAMS.find(e => e.id === ACTIVE) || null;
function toast(m, ms) { const t = $('toast'); t.textContent = m; t.classList.add('show'); clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('show'), ms || 3000); }
if (store.get('theme', null) === 'dark' || (store.get('theme', null) == null && matchMedia('(prefers-color-scheme: dark)').matches)) document.documentElement.classList.add('dark');
$('ver').textContent = VERSION;

/* ---------- engine ---------- */
OMR.setTemplates(TPL);
fetch('digit_model.json').then(r => r.json()).then(OMR.setDigitModel).catch(() => {});

/* ---------- navigation ---------- */
function show(v) {
  document.querySelectorAll('main>section').forEach(s => s.hidden = s.id !== 'v-' + v);
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  if (v !== 'scan') stopCam();
  if (v === 'res') renderRes();
  if (v === 'exam') renderExams();
  if (v === 'set') { $('sPin').value = CFG.pin; $('sApi').value = CFG.api; $('sBeep').textContent = '🔔 শব্দ: ' + (CFG.beep ? 'চালু' : 'বন্ধ'); }
  scrollTo(0, 0);
}
$('nav').onclick = e => { const b = e.target.closest('button'); if (b) show(b.dataset.v); };

/* ---------- modal (promise based) ---------- */
function ask(title, html, buttons, opts) {
  opts = opts || {};
  return new Promise(res => {
    $('md').innerHTML = `<h3>${title}</h3><div>${html || ''}</div>${opts.input ? `<div class="fld"><input id="askIn" ${opts.input}></div>` : ''}<div class="acts">${buttons.map((b, i) => `<button class="btn ${b[2] || ''}" data-i="${i}">${b[0]}</button>`).join('')}</div>`;
    $('ov').hidden = false;
    const inp = $('askIn'); if (inp) { inp.value = opts.value || ''; setTimeout(() => inp.focus(), 50); }
    $('md').onclick = e => {
      const b = e.target.closest('button[data-i]'); if (!b) return;
      const v = buttons[+b.dataset.i][1];
      if (inp && v !== null && opts.validate && !opts.validate(inp.value)) { inp.style.borderColor = 'var(--red)'; return; }
      $('ov').hidden = true; res(inp ? (v === null ? null : inp.value.trim()) : v);
    };
  });
}

/* ---------- exams ---------- */
const examLabel = e => `${e.type} · ${SUBJ[e.subject] || e.subject} (${e.subject}) · ${e.date}`;
function renderChip() {
  const e = exam();
  $('examLbl').innerHTML = e ? `<b>${esc(e.type)} — ${esc(SUBJ[e.subject] || e.subject)}</b><small class="mut">${esc(e.date)} · ${e.sets.length > 1 ? 'সেট A–D' : 'একটি সেট'} · MCQ ${bn(e.nq)} · CQ ${bn(e.cqFull)}${e.session ? ' · ' + esc(e.session) : ''}${e.batch ? ' · ' + esc(e.batch) : ''}</small>`
    : '<b>কোনো পরীক্ষা সক্রিয় নেই</b><small class="mut">চাপ দিয়ে পরীক্ষা তৈরি/বাছাই করুন</small>';
  $('hsub').textContent = e ? examLabel(e) : 'MCQ ও CQ খাতা';
}
$('examChip').onclick = () => show('exam');
function renderExams() {
  $('exList').innerHTML = EXAMS.length ? EXAMS.slice().reverse().map(e => {
    const n = RECS.filter(r => r.examId === e.id).length;
    return `<div class="ex ${e.id === ACTIVE ? 'on' : ''}"><div><b>${esc(e.type)} — ${esc(SUBJ[e.subject] || e.subject)}</b><br><span class="mut">${esc(e.date)} · কোড ${e.subject} · ${bn(n)}টি স্ক্যান${e.id === ACTIVE ? ' · <b style="color:var(--org)">সক্রিয়</b>' : ''}</span></div>
      ${e.id === ACTIVE ? '' : `<button class="btn sm g" data-a="act" data-id="${e.id}">সক্রিয়</button>`}<button class="btn sm" data-a="edit" data-id="${e.id}">✎</button><button class="btn sm" data-a="del" data-id="${e.id}">🗑</button></div>`;
  }).join('') : '<p class="mut">এখনো কোনো পরীক্ষা নেই। “নতুন পরীক্ষা” চাপুন।</p>';
}
$('exList').onclick = async e => {
  const b = e.target.closest('button[data-a]'); if (!b) return;
  const ex = EXAMS.find(x => x.id === b.dataset.id);
  if (b.dataset.a === 'act') { ACTIVE = ex.id; store.set('active', ACTIVE); renderExams(); renderChip(); toast('সক্রিয়: ' + examLabel(ex)); }
  if (b.dataset.a === 'edit') openExam(ex);
  if (b.dataset.a === 'del') {
    const n = RECS.filter(r => r.examId === ex.id).length;
    if (await ask('পরীক্ষা মুছবেন?', `${esc(examLabel(ex))}<br>এর ${bn(n)}টি স্ক্যানও এই ফোন থেকে মুছে যাবে (Sheet-এ যা গেছে তা থাকবে)।`, [['না', false], ['মুছুন', true, 'r']])) {
      EXAMS = EXAMS.filter(x => x !== ex); RECS = RECS.filter(r => r.examId !== ex.id); store.set('exams', EXAMS); saveRecs();
      if (ACTIVE === ex.id) { ACTIVE = null; store.set('active', null); } renderExams(); renderChip();
    }
  }
};
let EDIT = null, KEYS = {}, SETTAB = 'A';
$('eType').innerHTML = EXAM_TYPES.map(t => `<option>${t}</option>`).join('');
$('eSub').innerHTML = SUBJECTS.map(([c, n]) => `<option value="${c}">${c} — ${n}</option>`).join('');
$('eSes').innerHTML += SESSIONS.map(s => `<option>${s}</option>`).join('');
function openExam(ex) {
  EDIT = ex || null;
  $('exFormT').textContent = ex ? 'পরীক্ষা সম্পাদনা' : 'নতুন পরীক্ষা';
  $('eType').value = ex ? ex.type : EXAM_TYPES[0];
  $('eDate').value = ex ? ex.date : new Date(Date.now() + 6 * 3600e3).toISOString().slice(0, 10);
  $('eSub').value = ex ? ex.subject : '178';
  $('eSes').value = ex ? ex.session : ''; $('eBat').value = ex ? ex.batch : '';
  $('eNq').value = ex ? ex.nq : 25; $('eNeg').value = ex ? String(ex.neg) : '0'; $('eCq').value = ex ? ex.cqFull : 50;
  $('eSets').value = ex && ex.sets.length > 1 ? '4' : '1';
  KEYS = ex ? JSON.parse(JSON.stringify(ex.keys)) : {}; SETTAB = 'A';
  $('exForm').hidden = false; renderKeys(); $('exForm').scrollIntoView({ behavior: 'smooth' });
}
$('newExam').onclick = () => openExam(null);
$('exCancel').onclick = () => { $('exForm').hidden = true; };
const curSets = () => $('eSets').value === '4' ? ['A', 'B', 'C', 'D'] : ['A'];
function renderKeys() {
  const nq = Math.max(1, Math.min(30, +$('eNq').value || 1)), sets = curSets();
  if (!sets.includes(SETTAB)) SETTAB = 'A';
  $('setTabs').innerHTML = sets.length > 1 ? sets.map(s => `<button class="${s === SETTAB ? 'on' : ''}" data-s="${s}">সেট ${s} ${(KEYS[s] || '').replace(/-/g, '').length >= nq ? '✓' : ''}</button>`).join('') : '';
  const k = (KEYS[SETTAB] || '').padEnd(30, '-');
  $('keyText').value = k.slice(0, nq).replace(/-+$/, '');
  $('keys').innerHTML = Array.from({ length: nq }, (_, i) => `<div class="kq"><b>${bn(i + 1)}</b>${'ABCD'.split('').map(L => `<button data-q="${i}" data-l="${L}" class="${k[i] === L ? 'on' : ''}">${L}</button>`).join('')}</div>`).join('');
}
$('setTabs').onclick = e => { const b = e.target.closest('button[data-s]'); if (b) { SETTAB = b.dataset.s; renderKeys(); } };
$('keys').onclick = e => {
  const b = e.target.closest('button[data-q]'); if (!b) return;
  const a = (KEYS[SETTAB] || '').padEnd(30, '-').split(''); a[+b.dataset.q] = a[+b.dataset.q] === b.dataset.l ? '-' : b.dataset.l;
  KEYS[SETTAB] = a.join(''); renderKeys();
};
$('keyText').oninput = () => {
  const v = $('keyText').value.toUpperCase().replace(/[^ABCD-]/g, '');
  KEYS[SETTAB] = v.padEnd(30, '-').slice(0, 30);
  const nq = +$('eNq').value || 1;
  $('keys').querySelectorAll('button[data-q]').forEach(b => b.classList.toggle('on', KEYS[SETTAB][+b.dataset.q] === b.dataset.l));
  if (v.length >= nq) renderKeys();
};
['eNq', 'eSets'].forEach(id => $(id).addEventListener('change', renderKeys));
$('exSave').onclick = async () => {
  const nq = Math.max(1, Math.min(30, +$('eNq').value || 0)), sets = curSets();
  const miss = sets.filter(s => (KEYS[s] || '').slice(0, nq).replace(/-/g, '').length < nq);
  if (miss.length && !await ask('উত্তরমালা অসম্পূর্ণ', `সেট ${miss.join(', ')}-এর সব উত্তর দেওয়া হয়নি। যেগুলোর উত্তর নেই সেগুলোতে সবাই ০ পাবে। পরে ঠিক করলে নম্বর নিজে থেকে নতুন করে হিসাব হবে।`, [['ফিরে যান', false], ['তবুও সংরক্ষণ', true, 'p']])) return;
  const ex = EDIT || { id: 'e' + Date.now().toString(36), created: new Date().toISOString() };
  Object.assign(ex, { type: $('eType').value, date: $('eDate').value, subject: $('eSub').value, session: $('eSes').value, batch: $('eBat').value,
    nq, neg: +$('eNeg').value, cqFull: Math.max(0, +$('eCq').value || 0), sets, keys: Object.fromEntries(sets.map(s => [s, (KEYS[s] || '').padEnd(30, '-').slice(0, 30)])) });
  if (!EDIT) EXAMS.push(ex);
  if (EDIT) RECS.forEach(r => { if (r.examId === ex.id && r.part === 'MCQ') r.synced = false; });   // নম্বর বদলাতে পারে -> আবার পাঠাতে হবে
  store.set('exams', EXAMS); saveRecs(); ACTIVE = ex.id; store.set('active', ACTIVE);
  $('exForm').hidden = true; renderExams(); renderChip(); updSync(); toast('সংরক্ষিত ও সক্রিয় ✓');
};

/* ---------- scoring ---------- */
function mcqScore(rec, ex) {
  const key = ex.keys[rec.set || 'A'] || ex.keys.A || '';
  let s = 0, right = 0, wrong = 0, blank = 0;
  for (let i = 0; i < ex.nq; i++) {
    const a = rec.answers[i] || '', k = key[i];
    if (!a) blank++;
    else if (k && k !== '-' && a === k) { s += 1; right++; }
    else { s -= ex.neg; wrong++; }
  }
  return { score: Math.max(0, Math.round(s * 100) / 100), right, wrong, blank };
}

/* ---------- camera ---------- */
let stream = null, loopT = null, busy = false, stable = 0, lastQ = null, cool = 0, lastSig = '', sameSheet = false, lostAt = 0, acceptedQ = null;
// ---- steady results: a sheet is accepted only when two reads in a row agree exactly;
//      if reads keep disagreeing, the majority of the last 5 reads decides ----
let reads = [];
let acceptedKey = '', peek = [], lastPeek = 0;     // which student was taken; checks made while locked
const keyOfR = r => [r.part, r.roll.value, r.cls, r.group].join('|');
const fieldsOf = r => ({ part: r.part, roll: r.roll.value, subject: r.subject ? r.subject.value : '', set: r.set || '', group: r.group, cls: r.cls,
  session: r.session, batch: r.batch, exam_type: r.exam_type || '', answers: (r.answers || []).join(','), cq: r.cq_total ? r.cq_total.value : '' });
const sigF = f => JSON.stringify(f);
function voteF(list) {
  const out = {};
  for (const k of Object.keys(list[0])) {
    if (k === 'roll' || k === 'subject' || k === 'cq') {          // digit by digit
      const L = Math.max(...list.map(f => f[k].length)); let v = '';
      for (let i = 0; i < L; i++) { const c = {}; list.forEach(f => { const ch = f[k][i] || '?'; c[ch] = (c[ch] || 0) + 1; }); v += Object.entries(c).sort((a, b) => b[1] - a[1])[0][0]; }
      out[k] = v;
    } else if (k === 'answers') {
      const arr = list.map(f => f.answers.split(',')); out[k] = arr[0].map((_, i) => { const c = {}; arr.forEach(a => c[a[i]] = (c[a[i]] || 0) + 1); return Object.entries(c).sort((a, b) => b[1] - a[1])[0][0]; }).join(',');
    } else { const c = {}; list.forEach(f => c[f[k]] = (c[f[k]] || 0) + 1); out[k] = Object.entries(c).sort((a, b) => b[1] - a[1])[0][0]; }
  }
  return out;
}
const video = $('video'), ovl = $('ovl'), work = $('work');
async function startCam() {
  if (!exam()) { toast('আগে একটি পরীক্ষা তৈরি/সক্রিয় করুন'); show('exam'); return; }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false });
    video.srcObject = stream; await video.play();
    $('camOff').hidden = true; $('hint').hidden = false; $('snap').hidden = $('camStop').hidden = false;
    const tr = stream.getVideoTracks()[0];
    try { const c = tr.getCapabilities && tr.getCapabilities(); if (c && c.focusMode && c.focusMode.includes('continuous')) await tr.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch (e) {}
    stable = 0; lastQ = null; loop();
  } catch (e) { toast('ক্যামেরা চালু হয়নি: ' + e.message, 5000); }
}
function stopCam() {
  clearTimeout(loopT); loopT = null;
  if (stream) stream.getTracks().forEach(t => t.stop()); stream = null;
  $('camOff').hidden = false; $('hint').hidden = true; $('snap').hidden = $('camStop').hidden = true;
  ovl.getContext('2d').clearRect(0, 0, ovl.width, ovl.height);
}
$('camStart').onclick = startCam; $('camStop').onclick = stopCam;
function frame(maxSide) {
  const vw = video.videoWidth, vh = video.videoHeight; if (!vw) return null;
  const s = Math.min(1, maxSide / Math.max(vw, vh)), w = Math.round(vw * s), h = Math.round(vh * s);
  work.width = w; work.height = h; const cx = work.getContext('2d', { willReadFrequently: true });
  cx.drawImage(video, 0, 0, w, h); return { img: cx.getImageData(0, 0, w, h), s };
}
function drawQuad(q, s, color) {
  const r = ovl.getBoundingClientRect(); ovl.width = r.width; ovl.height = r.height;
  const cx = ovl.getContext('2d'); cx.clearRect(0, 0, ovl.width, ovl.height); if (!q) return;
  const vw = video.videoWidth, vh = video.videoHeight, k = Math.max(r.width / vw, r.height / vh), ox = (r.width - vw * k) / 2, oy = (r.height - vh * k) / 2;
  cx.strokeStyle = color; cx.lineWidth = 4; cx.beginPath();
  q.forEach((p, i) => { const x = ox + p[0] / s * k, y = oy + p[1] / s * k; i ? cx.lineTo(x, y) : cx.moveTo(x, y); }); cx.closePath(); cx.stroke();
}
// Fast live loop: look for the 4 corner squares on a small frame every ~40 ms; as soon as they are found
// read the sheet right away — no waiting for steady frames. A blurred or uncertain read is simply retried on the
// next frame, and a read with half-filled-looking bubbles is accepted only when the next frame agrees.
function loop() {
  if (!stream) return;
  if (busy || document.hidden || Date.now() < cool) { loopT = setTimeout(loop, 60); return; }
  const f = frame(800); if (!f) { loopT = setTimeout(loop, 60); return; }
  const qs = OMR.findMarkers(f.img, true);
  if (!qs) {
    stable = 0; lastQ = null; drawQuad(null);
    if (!lostAt) lostAt = Date.now();
    if (Date.now() - lostAt > 300) { sameSheet = false; reads = []; }          // sheet taken away: ready for the next one
    $('hint').textContent = 'খাতাটি ক্যামেরার সামনে ধরুন'; loopT = setTimeout(loop, 40); return;
  }
  lostAt = 0;
  const q = qs[0], diag = Math.hypot(f.img.width, f.img.height);
  // a different sheet slid into view without leaving the frame
  if (sameSheet && acceptedQ && q.reduce((m, p, i) => m + Math.hypot(p[0] - acceptedQ[i][0], p[1] - acceptedQ[i][1]), 0) / 4 > diag * 0.15) { sameSheet = false; reads = []; }
  const mv = lastQ ? Math.max(...q.map((p, i) => Math.hypot(p[0] - lastQ[i][0], p[1] - lastQ[i][1]))) / diag : 1;
  lastQ = q; stable = mv < 0.025 ? stable + 1 : 0;
  drawQuad(q, f.s, stable ? '#1f9d63' : '#ee7a22');
  if (sameSheet) $('hint').textContent = '✓ এই খাতা নেওয়া হয়েছে — সরিয়ে পরেরটা দিন';
  else $('hint').textContent = reads.length ? 'মিলিয়ে দেখছি…' : 'পড়ছি…';
  if (!sameSheet) { lastQ = q; capture(true, qs, f.s, q); return; }   // read at once; a sheet already taken is not read again until it is removed
  // the next sheet can land in the same place without the markers ever being lost (top sheet of a pile taken
  // away, quick swap): keep looking; two reads in a row of another student unlock the scanner for that sheet
  if (Date.now() - lastPeek > 200) {
    lastPeek = Date.now();
    const F2 = frame(1600);
    if (F2) {
      const k2 = F2.s / f.s, pr = OMR.read(F2.img, { quads: qs.map(Q => Q.map(p => [p[0] * k2, p[1] * k2])) });
      if (pr && pr.ok) {
        const k = keyOfR(pr);
        if (k !== acceptedKey) { peek.push(k); if (peek.length >= 2 && peek[peek.length - 1] === peek[peek.length - 2]) { sameSheet = false; reads = []; peek = []; } }
        else peek = [];
      }
    }
  }
  loopT = setTimeout(loop, 40);
}
$('snap').onclick = () => capture(false);
async function capture(auto, quads, sSmall, qSmall) {
  if (busy) return; busy = true; let st = 'done';
  try {
    const f = frame(auto ? 1600 : 2200); if (!f) return;
    const k = quads ? f.s / sSmall : 1;
    st = await handle(f.img, auto, quads ? quads.map(Q => Q.map(p => [p[0] * k, p[1] * k])) : null) || 'done';
    if (auto && st !== 'retry') acceptedQ = qSmall || null;
  } finally {
    busy = false; stable = 0;
    // a failed/uncertain automatic read is retried on the very next frame; after a real result pause briefly
    cool = st === 'retry' ? 0 : st === 'same' ? Date.now() + 700 : Date.now() + 1200;
    if (auto && stream) { clearTimeout(loopT); loopT = setTimeout(loop, st === 'retry' ? 0 : 60); }
  }
}
$('pick').onclick = () => { if (!exam()) { toast('আগে একটি পরীক্ষা তৈরি/সক্রিয় করুন'); show('exam'); return; } $('file').click(); };
$('file').onchange = async () => {
  const fl = $('file').files[0]; $('file').value = ''; if (!fl) return;
  busy = true; toast('পড়ছি…', 1500);
  try {
    const bmp = await createImageBitmap(fl, { imageOrientation: 'from-image' });
    const s = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
    work.width = Math.round(bmp.width * s); work.height = Math.round(bmp.height * s);
    const cx = work.getContext('2d', { willReadFrequently: true }); cx.drawImage(bmp, 0, 0, work.width, work.height);
    await handle(cx.getImageData(0, 0, work.width, work.height), false);
  } catch (e) { toast('ছবি পড়া যায়নি: ' + e.message); } finally { busy = false; }
};

/* ---------- feedback ---------- */
let AC = null;
function beep(ok) {
  if (navigator.vibrate) navigator.vibrate(ok ? 80 : [60, 60, 60]);
  if (!CFG.beep) return;
  try { AC = AC || new (window.AudioContext || window.webkitAudioContext)(); const o = AC.createOscillator(), g = AC.createGain();
    o.frequency.value = ok ? 1250 : 380; g.gain.value = 0.12; o.connect(g); g.connect(AC.destination); o.start(); o.stop(AC.currentTime + (ok ? 0.12 : 0.3)); } catch (e) {}
}
function cropURL(img, r, x, y, w, h) {
  try { const c = OMR.crop(img, r.H, x, y, w, h, 8), cv = document.createElement('canvas'); cv.width = c.width; cv.height = c.height;
    cv.getContext('2d').putImageData(new ImageData(c.data, c.width, c.height), 0, 0); return cv.toDataURL('image/jpeg', 0.8); } catch (e) { return ''; }
}

/* ---------- handle one read ---------- */
const REASON = { markers: 'চার কোণের কালো চিহ্ন পাওয়া যায়নি', orientation: 'খাতার দিক বোঝা যায়নি', bars: 'পাশের কালো দাগগুলো পরিষ্কার নয় (ভাঁজ/ছায়া?)', shape: 'খাতার আকার মেলেনি' };
async function handle(img, auto, quads) {
  const ex = exam(); if (!ex) return;
  const r = OMR.read(img, quads ? { quads } : {});
  if (!r.ok) {
    if (auto) return 'retry';
    if (!auto) { beep(false); showLast(`<div class="res err"><h3>পড়া যায়নি</h3><p>${REASON[r.reason] || r.reason}। আলো ভালো রেখে, খাতা সমান করে আবার চেষ্টা করুন।</p></div>`); }
    return;
  }
  if (auto) {
    // ক্যামেরায় পরপর দুটি ফ্রেমে হুবহু একই ফল এলে তবেই নেওয়া হবে (না মিললে শেষ ৫টির বেশিরভাগ)
    reads.push(fieldsOf(r)); const n = reads.length;
    let agreed = null;
    if (n >= 2 && sigF(reads[n - 1]) === sigF(reads[n - 2])) agreed = reads[n - 1];
    else if (n >= 5) agreed = voteF(reads.slice(-5));
    if (!agreed) return 'retry';
    reads = [];
    r.roll.value = agreed.roll; r.roll.ok = !agreed.roll.includes('?');
    if (r.subject) { r.subject.value = agreed.subject; r.subject.ok = !agreed.subject.includes('?'); }
    if (r.cq_total) { r.cq_total.value = agreed.cq; r.cq_total.ok = !agreed.cq.includes('?'); }
    r.set = agreed.set; r.group = agreed.group; r.cls = agreed.cls; r.session = agreed.session; r.batch = agreed.batch; r.exam_type = agreed.exam_type;
    if (r.answers) r.answers = agreed.answers.split(',');
  }
  const sig = [r.part, r.roll.value, (r.answers || []).join(''), r.cq_total && r.cq_total.value].join('|');
  if (auto && sig === lastSig) { sameSheet = true; acceptedKey = keyOfR(r); peek = []; return 'same'; }         // একই খাতা এখনো ক্যামেরায়
  lastSig = sig; sameSheet = true; acceptedKey = keyOfR(r); peek = [];
  const tplId = r.template_id, T = TPL.find(t => t.template_id === tplId);
  const rec = { id: 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), examId: ex.id, part: r.part, sheetId: tplId, at: new Date().toISOString(),
    session: r.session, batch: r.batch, group: r.group, cls: r.cls, notes: [] };
  try {
    // রোল
    let roll = r.roll.value;
    if (!r.roll.ok) {
      const f = T.fields.roll, b0 = f.boxes[0], col = f.columns[f.columns.length - 1];
      const url = cropURL(img, r, b0.x - 1.5, b0.y - 1.5, col[0].cx - b0.x + 5, col[9].cy - b0.y + 5);
      roll = await ask('রোল নিশ্চিত করুন', `যন্ত্র পড়েছে: <b class="big">${esc(roll)}</b>${url ? `<br><img src="${url}">` : ''}`, [['বাদ দিন', null], ['ঠিক আছে', 1, 'p']],
        { input: 'inputmode="numeric" maxlength="6" placeholder="৬ অঙ্কের রোল"', value: roll.replace(/\?/g, ''), validate: v => /^\d{6}$/.test(v) });
      if (!roll) return; rec.notes.push('রোল হাতে বসানো');
    }
    rec.roll = roll;
    if (r.part === 'MCQ') {
      rec.answers = r.answers;
      // বিষয় কোড ও পরীক্ষার ধরন মেলানো
      if (r.subject.value !== ex.subject) {
        const ok = await ask('বিষয় কোড মিলছে না', `খাতায়: <b>${esc(r.subject.value)}</b> ${esc(SUBJ[r.subject.value] || '')}<br>সক্রিয় পরীক্ষা: <b>${ex.subject}</b> ${esc(SUBJ[ex.subject])}<br>শিক্ষার্থী সম্ভবত ভুল কোড ভরাট করেছে।`, [['বাদ দিন', false], ['এই পরীক্ষায় রাখুন', true, 'p']]);
        if (!ok) return; rec.notes.push('খাতায় বিষয় কোড ' + r.subject.value);
      }
      if (r.exam_type && r.exam_type !== ex.type) rec.notes.push('খাতায় ধরন: ' + (r.exam_type === '*' ? 'একাধিক' : r.exam_type || 'ফাঁকা'));
      // সেট
      if (ex.sets.length > 1) {
        let s = r.set;
        if (!ex.sets.includes(s)) {
          s = await ask('সেট বোঝা যায়নি', `খাতায় সেট ${s === '*' ? 'একাধিক' : 'ফাঁকা'}। প্রশ্নপত্রের সেট বাছাই করুন:`, [['বাদ', null]].concat(ex.sets.map(x => ['সেট ' + x, x, 'n'])));
          if (!s) return; rec.notes.push('সেট হাতে বাছাই');
        }
        rec.set = s;
      } else rec.set = 'A';
    } else {
      let cq = r.cq_total.value;
      if (!r.cq_total.ok) {
        const f = T.fields.cq_total, b0 = f.boxes[0], col = f.columns[2];
        const url = cropURL(img, r, b0.x - 1.5, b0.y - 1.5, col[0].cx - b0.x + 5, col[9].cy - b0.y + 5);
        cq = await ask('CQ মোট নম্বর', `যন্ত্র পড়েছে: <b class="big">${esc(cq)}</b>${url ? `<br><img src="${url}">` : ''}`, [['বাদ দিন', null], ['ঠিক আছে', 1, 'p']],
          { input: 'inputmode="numeric" maxlength="3"', value: cq.replace(/\?/g, ''), validate: v => /^\d{1,3}$/.test(v) });
        if (cq == null) return; rec.notes.push('CQ হাতে বসানো');
      }
      rec.cq = +cq;
      if (ex.cqFull && rec.cq > ex.cqFull) {
        const ok = await ask('নম্বর পূর্ণমানের বেশি', `CQ মোট ${bn(rec.cq)}, কিন্তু পূর্ণমান ${bn(ex.cqFull)}।`, [['বাদ দিন', false], ['তবুও রাখুন', true, 'p']]);
        if (!ok) return;
      }
    }
    // সেশন/ব্যাচ মিল (তথ্যের জন্য)
    if (ex.session && r.session && r.session !== ex.session) rec.notes.push('খাতায় সেশন ' + r.session);
    if (ex.batch && r.batch && r.batch !== ex.batch) rec.notes.push('খাতায় ব্যাচ ' + r.batch);
    // ডুপ্লিকেট
    const dup = RECS.find(x => x.examId === ex.id && x.roll === rec.roll && x.part === rec.part);
    if (dup) {
      const same = rec.part === 'MCQ' ? dup.answers.join('') === rec.answers.join('') && dup.set === rec.set : dup.cq === rec.cq;
      if (same) { toast(`রোল ${rec.roll}-এর এই খাতা আগেই স্ক্যান হয়েছে`); return; }
      const rep = await ask('এই রোল আগেই স্ক্যান হয়েছে', `রোল <b>${esc(rec.roll)}</b> (${rec.part}) এই পরীক্ষায় আগে স্ক্যান হয়েছে, কিন্তু ফল আলাদা।`, [['আগেরটা রাখুন', false], ['নতুনটা রাখুন', true, 'p']]);
      if (!rep) return;
      RECS = RECS.filter(x => x !== dup);
    }
    RECS.push(rec); saveRecs(); beep(true);
    showLast(resultCard(rec, ex));
    updSync(); syncSoon();
  } finally { }
}
function stopLoopTemp() { clearTimeout(loopT); }
function resumeLoop() { if (stream) { cool = Date.now() + 1500; loopT = setTimeout(loop, 400); } }
function showLast(html) { $('last').innerHTML = html; }
function resultCard(rec, ex) {
  const st = STU[rec.roll], name = st ? st.name : '';
  let body;
  if (rec.part === 'MCQ') {
    const m = mcqScore(rec, ex);
    body = `<div class="big">${bn(m.score)} / ${bn(ex.nq)}</div><div class="kv"><span>সঠিক</span><b>${bn(m.right)}</b><span>ভুল/একাধিক</span><b>${bn(m.wrong)}</b><span>ফাঁকা</span><b>${bn(m.blank)}</b>${ex.sets.length > 1 ? `<span>সেট</span><b>${rec.set}</b>` : ''}</div>`;
  } else body = `<div class="big">CQ ${bn(rec.cq)} / ${bn(ex.cqFull)}</div>`;
  return `<div class="res"><h3>✓ ${rec.part} — রোল ${esc(rec.roll)} ${name ? '· ' + esc(name) : st === undefined && Object.keys(STU).length ? '· <span class="bad">তালিকায় নেই</span>' : ''}</h3>${body}
    ${rec.notes.length ? `<p class="mut">⚠ ${rec.notes.map(esc).join(' · ')}</p>` : ''}<p class="mut">${rec.synced ? '☁ Sheet-এ জমা হয়েছে' : '⏳ Sheet-এ পাঠানো হচ্ছে…'}</p></div>`;
}

/* ---------- results ---------- */
function rows(ex) {
  const m = {};
  RECS.filter(r => r.examId === ex.id).forEach(r => { (m[r.roll] = m[r.roll] || { roll: r.roll })[r.part] = r; });
  return Object.values(m).sort((a, b) => a.roll.localeCompare(b.roll));
}
function renderRes() {
  const ex = exam();
  if (!ex) { $('resTitle').textContent = 'ফলাফল'; $('rt').innerHTML = ''; $('resStat').textContent = 'কোনো পরীক্ষা সক্রিয় নেই।'; return; }
  $('resTitle').textContent = examLabel(ex);
  const q = $('rq').value.trim().toLowerCase();
  const R = rows(ex).filter(x => !q || x.roll.includes(q) || ((STU[x.roll] || {}).name || '').toLowerCase().includes(q));
  const all = RECS.filter(r => r.examId === ex.id), uns = all.filter(r => !r.synced).length;
  $('resStat').textContent = `${bn(rows(ex).length)} জন · MCQ ${bn(all.filter(r => r.part === 'MCQ').length)} · CQ ${bn(all.filter(r => r.part === 'CQ').length)} · ${uns ? bn(uns) + 'টি Sheet-এ বাকি' : 'সব Sheet-এ জমা ✓'}`;
  $('rt').innerHTML = R.map(x => {
    const mc = x.MCQ ? mcqScore(x.MCQ, ex).score : null, cq = x.CQ ? x.CQ.cq : null;
    const sy = [x.MCQ, x.CQ].filter(Boolean).every(r => r.synced), err = [x.MCQ, x.CQ].filter(Boolean).find(r => r.err);
    return `<tr data-r="${x.roll}"><td><b>${x.roll}</b></td><td>${esc((STU[x.roll] || {}).name || '')}</td><td>${x.MCQ ? x.MCQ.set : ''}</td><td>${mc == null ? '—' : bn(mc)}</td><td>${cq == null ? '—' : bn(cq)}</td><td><b>${bn((mc || 0) + (cq || 0))}</b></td>
      <td>${err ? `<span class="bad" title="${esc(err.err)}">✕</span>` : sy ? '<span class="ok">✓</span>' : '<span class="no">⏳</span>'}</td></tr>`;
  }).join('') || '<tr><td colspan="7" class="mut" style="text-align:center;padding:24px">এখনো কোনো স্ক্যান নেই</td></tr>';
}
$('rq').oninput = renderRes;
$('rt').onclick = async e => {
  const tr = e.target.closest('tr[data-r]'); if (!tr) return;
  const ex = exam(), x = rows(ex).find(y => y.roll === tr.dataset.r); if (!x) return;
  let h = '';
  if (x.MCQ) { const key = ex.keys[x.MCQ.set] || ''; h += `<p><b>MCQ</b> (সেট ${x.MCQ.set}) — ${bn(mcqScore(x.MCQ, ex).score)}</p><div class="keys">${x.MCQ.answers.slice(0, ex.nq).map((a, i) =>
    `<div class="kq"><b>${bn(i + 1)}</b>&nbsp;${a === '*' ? '<span class="bad">একাধিক</span>' : a ? `<span class="${a === key[i] ? 'ok' : 'bad'}">${a}</span>` : '<span class="mut">ফাঁকা</span>'}<span class="mut">&nbsp;(${key[i] || '-'})</span></div>`).join('')}</div>`; }
  if (x.CQ) h += `<p><b>CQ মোট</b> — ${bn(x.CQ.cq)}</p>`;
  const notes = [x.MCQ, x.CQ].filter(Boolean).flatMap(r => r.notes || []); if (notes.length) h += `<p class="mut">⚠ ${notes.map(esc).join(' · ')}</p>`;
  const errs = [x.MCQ, x.CQ].filter(r => r && r.err).map(r => r.err); if (errs.length) h += `<p class="bad">Sheet: ${errs.map(esc).join(', ')}</p>`;
  const a = await ask(`রোল ${x.roll} ${esc((STU[x.roll] || {}).name || '')}`, h, [['বন্ধ', 0], x.MCQ ? ['MCQ মুছুন', 'MCQ', 'r'] : null, x.CQ ? ['CQ মুছুন', 'CQ', 'r'] : null].filter(Boolean));
  if (a) { RECS = RECS.filter(r => !(r.examId === ex.id && r.roll === x.roll && r.part === a)); saveRecs(); renderRes(); updSync(); toast('এই ফোন থেকে মোছা হয়েছে (Sheet-এ থাকলে সেখান থেকে হাতে মুছুন)', 4500); }
};
$('csv').onclick = () => {
  const ex = exam(); if (!ex) return;
  const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const head = ['Roll', 'Name', 'Set', 'MCQ', 'CQ', 'Total'].concat(Array.from({ length: ex.nq }, (_, i) => 'Q' + (i + 1)));
  const lines = rows(ex).map(x => { const mc = x.MCQ ? mcqScore(x.MCQ, ex).score : ''; const cq = x.CQ ? x.CQ.cq : '';
    return [x.roll, (STU[x.roll] || {}).name || '', x.MCQ ? x.MCQ.set : '', mc, cq, (+mc || 0) + (+cq || 0)].concat(x.MCQ ? x.MCQ.answers.slice(0, ex.nq) : []).map(q).join(','); });
  const blob = new Blob(['﻿' + [head.join(',')].concat(lines).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `ACADEX_${ex.subject}_${ex.date}.csv`; a.click();
};
$('resync').onclick = () => { const ex = exam(); if (!ex) return; RECS.forEach(r => { if (r.examId === ex.id) { r.synced = false; delete r.err; } }); saveRecs(); updSync(); sync(true); };

/* ---------- sync to Google Sheet ---------- */
let syncing = false, syncT = null;
function updSync() {
  const n = RECS.filter(r => !r.synced && !r.err).length, e = RECS.filter(r => r.err).length;
  $('syncBtn').textContent = n ? `☁ ${bn(n)} বাকি` : e ? `⚠ ${bn(e)} ত্রুটি` : '☁ ✓';
  $('syncBtn').classList.toggle('bad', !!(n || e));
}
function syncSoon() { clearTimeout(syncT); syncT = setTimeout(() => sync(false), 800); }
$('syncBtn').onclick = () => sync(true);
addEventListener('online', () => sync(false));
async function sync(loud) {
  if (syncing) return;
  if (!CFG.pin) { if (loud) { toast('সেটিংসে অ্যাডমিন PIN দিন'); show('set'); } return; }
  const todo = RECS.filter(r => !r.synced && (loud || !r.err)).slice(0, 40);
  if (!todo.length) { if (loud) toast('সব Sheet-এ জমা আছে ✓'); return; }
  syncing = true; $('syncBtn').textContent = '☁ পাঠাচ্ছি…';
  try {
    const items = todo.map(r => {
      const ex = EXAMS.find(e => e.id === r.examId); if (!ex) return null;
      const mc = r.part === 'MCQ' ? mcqScore(r, ex) : null;
      return { id: r.id, roll: r.roll, part: r.part, session: r.session && r.session !== '*' ? r.session : '', batch: r.batch && r.batch !== '*' ? r.batch : '',
        className: r.cls && r.cls !== '*' ? r.cls : '', group: r.group && r.group !== '*' ? r.group : '', examType: ex.type, examDate: ex.date, subjectCode: ex.subject,
        set: r.part === 'MCQ' ? r.set : '', score: mc ? mc.score : r.cq, outOf: mc ? ex.nq : ex.cqFull,
        answers: r.part === 'MCQ' ? r.answers.slice(0, ex.nq).map(a => a || '-').join('') : '', sheetId: r.sheetId, note: (r.notes || []).join('; ') };
    }).filter(Boolean);
    const res = await fetch(CFG.api, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'marks', pin: CFG.pin, items }) });
    const j = await res.json();
    if (j.auth === false) { toast('PIN ভুল — সেটিংস দেখুন', 4000); return; }
    if (!j.ok) throw new Error(j.error || 'সার্ভার ত্রুটি');
    (j.results || []).forEach(x => { const r = RECS.find(y => y.id === x.id); if (!r) return; if (x.ok) { r.synced = true; delete r.err; } else r.err = x.error || 'ত্রুটি'; });
    saveRecs();
    if (loud) toast(`${bn(j.results.filter(x => x.ok).length)}টি Sheet-এ জমা হয়েছে`);
    if (RECS.some(r => !r.synced && !r.err)) setTimeout(() => sync(false), 300);
  } catch (e) { if (loud) toast('পাঠানো যায়নি (ইন্টারনেট?) — পরে নিজে থেকে চেষ্টা হবে', 4000); }
  finally {
    syncing = false; updSync();
    if (!$('v-res').hidden) renderRes();
    const card = $('last').querySelector('.res p.mut:last-child'); if (card && RECS.length && RECS[RECS.length - 1].synced) card.textContent = '☁ Sheet-এ জমা হয়েছে';
  }
}
setInterval(() => { if (navigator.onLine) sync(false); }, 60000);

/* ---------- settings ---------- */
$('sSave').onclick = async () => {
  CFG.pin = $('sPin').value.trim(); CFG.api = $('sApi').value.trim() || DEFAULT_API; store.set('cfg', CFG);
  $('sMsg').textContent = 'পরীক্ষা করছি…';
  try { const j = await (await fetch(CFG.api, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'ping', pin: CFG.pin }) })).json();
    $('sMsg').textContent = j.ok ? '✓ সংযোগ ঠিক আছে' : j.auth === false ? '✕ PIN ভুল' : '✕ ' + (j.error || 'সমস্যা'); if (j.ok) { loadStudents(); sync(false); } }
  catch (e) { $('sMsg').textContent = '✕ সার্ভারে পৌঁছানো যায়নি'; }
};
async function loadStudents() {
  try { const j = await (await fetch(CFG.api, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'students', pin: CFG.pin }) })).json();
    if (j.ok) { STU = {}; j.students.forEach(s => STU[s.roll] = s); store.set('students', STU); $('sMsg').textContent = `✓ ${bn(j.students.length)} জন শিক্ষার্থীর তালিকা এসেছে`; } }
  catch (e) { $('sMsg').textContent = '✕ তালিকা আনা যায়নি'; }
}
$('sStu').onclick = loadStudents;
$('sTheme').onclick = () => { const d = document.documentElement.classList.toggle('dark'); store.set('theme', d ? 'dark' : 'light'); };
$('sBeep').onclick = () => { CFG.beep = !CFG.beep; store.set('cfg', CFG); $('sBeep').textContent = '🔔 শব্দ: ' + (CFG.beep ? 'চালু' : 'বন্ধ'); };
$('sWipe').onclick = async () => {
  const n = RECS.filter(r => !r.synced).length;
  if (await ask('সব স্ক্যান মুছবেন?', n ? `<b class="bad">${bn(n)}টি এখনো Sheet-এ যায়নি!</b>` : 'সব Sheet-এ জমা আছে।', [['না', false], ['মুছুন', true, 'r']])) { RECS = []; saveRecs(); updSync(); toast('মোছা হয়েছে'); }
};

/* ---------- start ---------- */
renderChip(); updSync();
if (!EXAMS.length) show('exam'); else if (!CFG.pin) { show('set'); toast('প্রথমে অ্যাডমিন PIN দিন'); }
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
if (CFG.pin && navigator.onLine) { sync(false); if (!Object.keys(STU).length) loadStudents(); }
document.addEventListener('visibilitychange', () => { if (document.hidden) stopCam(); });
