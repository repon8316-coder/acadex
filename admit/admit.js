/* ACADEX — offline admission form scanner (photo -> bubbles by OMR engine + hand-writing by AI -> office checks -> Registrations) */
'use strict';
const VERSION = '1.0.0';
const DEFAULT_API = 'https://script.google.com/macros/s/AKfycby3CVh7cBAuVF8XE2oZ-3N203TVjcWGX1xq1wDBxYs8rYW_Ns3oSWc5ie_RB2_hoIFO-Q/exec';
const TPL = window.ACX_ADM_TEMPLATE;
const $ = id => document.getElementById(id);
const bn = s => String(s).replace(/\d/g, d => '০১২৩৪৫৬৭৮৯'[d]);
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const store = {     // same storage as the marks scanner (same site) -> PIN is shared
  get(k, d) { try { const v = localStorage.getItem('acx_' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('acx_' + k, JSON.stringify(v)); return true; } catch (e) { return false; } }
};
let CFG = Object.assign({ api: DEFAULT_API, pin: '' }, store.get('cfg', {}));
function toast(m, ms) { const t = $('toast'); t.textContent = m; t.classList.add('on'); clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('on'), ms || 3200); }

OMR.setTemplates([TPL]);
fetch('../scan/digit_model.json').then(r => r.json()).then(OMR.setDigitModel).catch(() => {});

/* ---------- fields (same names and values as the online form) ---------- */
const opt = k => TPL.fields[k].columns[0].map(o => o.value);
const LABEL = { 'Exam Batch': 'এক্সাম ব্যাচ (Exam Batch)', 'Revision Batch': 'রিভিশন ব্যাচ (Revision Batch)', HSC: 'এইচএসসি পরীক্ষা (HSC)', Admission: 'ভর্তি পরীক্ষা (Admission)' };
const F = [
  { s: 'A', n: 'studentName', l: 'শিক্ষার্থীর নাম', t: 'text', src: 'ai', r: 1 },
  { s: 'A', n: 'dob', l: 'জন্ম তারিখ', t: 'date', src: 'omr', r: 1 },
  { s: 'A', n: 'className', l: 'বর্তমান শ্রেণি', t: 'select', o: opt('className'), src: 'omr', r: 1 },
  { s: 'A', n: 'group', l: 'বিভাগ (Group)', t: 'select', o: opt('group'), src: 'omr', r: 1 },
  { s: 'A', n: 'fatherName', l: 'পিতার নাম', t: 'text', src: 'ai', r: 1 },
  { s: 'A', n: 'motherName', l: 'মাতার নাম', t: 'text', src: 'ai', r: 1 },
  { s: 'A', n: 'institution', l: 'কলেজ / প্রতিষ্ঠানের নাম', t: 'text', src: 'ai', r: 1 },
  { s: 'A', n: 'parentPhone', l: 'পিতা-মাতার যোগাযোগ নম্বর', t: 'tel', src: 'omr', r: 1 },
  { s: 'A', n: 'email', l: 'ইমেইল (থাকলে)', t: 'email', src: 'ai' },
  { s: 'B', n: 'guardianName', l: 'অভিভাবকের নাম', t: 'text', src: 'ai', r: 1 },
  { s: 'B', n: 'relationship', l: 'শিক্ষার্থীর সাথে সম্পর্ক', t: 'select', o: opt('relationship'), src: 'omr', r: 1 },
  { s: 'B', n: 'guardianPhone', l: 'অভিভাবকের মোবাইল নম্বর', t: 'tel', src: 'omr', r: 1 },
  { s: 'B', n: 'occupation', l: 'অভিভাবকের পেশা', t: 'text', src: 'ai' },
  { s: 'B', n: 'presentAddress', l: 'বর্তমান ঠিকানা', t: 'textarea', src: 'ai', r: 1 },
  { s: 'B', n: 'permanentAddress', l: 'স্থায়ী ঠিকানা', t: 'textarea', src: 'ai', r: 1 },
  { s: 'C', n: 'session', l: 'সেশন (Session)', t: 'select', o: opt('session'), src: 'omr', r: 1 },
  { s: 'C', n: 'batch', l: 'ব্যাচ', t: 'select', o: opt('batch'), src: 'omr', r: 1 },
  { s: 'C', n: 'targetExam', l: 'লক্ষ্য পরীক্ষা', t: 'select', o: opt('targetExam'), src: 'omr', r: 1 },
  { s: 'C', n: 'classTime', l: 'পছন্দের ক্লাসের সময়', t: 'select', o: opt('classTime'), src: 'omr', r: 1 }
];
function buildForm() {
  ['A', 'B', 'C'].forEach(s => {
    $('sec' + s).innerHTML = F.filter(x => x.s === s).map(x => {
      const tag = `<span class="tag ${x.src}" id="tg_${x.n}">${x.src === 'ai' ? 'AI' : 'বৃত্ত'}</span>`;
      let inp;
      if (x.t === 'select') inp = `<select id="f_${x.n}"><option value="">— বাছাই করুন —</option>${x.o.map(v => `<option value="${esc(v)}">${esc(LABEL[v] || v)}</option>`).join('')}</select>`;
      else if (x.t === 'textarea') inp = `<textarea id="f_${x.n}"></textarea>`;
      else inp = `<input id="f_${x.n}" type="${x.t === 'tel' ? 'tel' : x.t}" ${x.t === 'tel' ? 'inputmode="numeric" maxlength="11" placeholder="01XXXXXXXXX"' : ''}>`;
      return `<div class="fld" id="w_${x.n}"><label><span>${x.l}${x.r ? '<i> *</i>' : ''}</span>${tag}</label><img class="crop" id="c_${x.n}" alt="" hidden>${inp}</div>`;
    }).join('');
  });
  F.forEach(x => { const el = $('f_' + x.n); el.addEventListener('input', () => { $('w_' + x.n).classList.remove('warn', 'err'); }); });
}
buildForm();
const val = n => $('f_' + n).value.trim();
function setVal(n, v, warn) {
  $('f_' + n).value = v == null ? '' : v;
  $('w_' + n).classList.toggle('warn', !!warn);
  const tg = $('tg_' + n), x = F.find(f => f.n === n);
  tg.className = 'tag ' + (warn ? 'chk' : x.src);
  tg.textContent = warn ? 'মিলিয়ে নিন' : (x.src === 'ai' ? 'AI' : 'বৃত্ত');
}

/* ---------- views ---------- */
function view(v) {
  ['vStart', 'vReview', 'vDone'].forEach(id => $(id).hidden = id !== v);
  scrollTo(0, 0);
}
function status(kind, txt) {
  const st = $('st'); st.className = 'status ' + kind;
  st.innerHTML = (kind === 'wait' ? '<div class="spin"></div>' : '') + `<span>${txt}</span>`;
}

/* ---------- settings ---------- */
$('setBtn').onclick = () => { const v = $('vSet'); v.hidden = !v.hidden; $('sPin').value = CFG.pin; $('sApi').value = CFG.api; $('sMsg').textContent = 'সংস্করণ ' + VERSION; };
$('sSave').onclick = () => { CFG.pin = $('sPin').value.trim(); CFG.api = $('sApi').value.trim() || DEFAULT_API; store.set('cfg', Object.assign(store.get('cfg', {}), CFG)); $('vSet').hidden = true; toast('সংরক্ষিত'); };
$('sTest').onclick = async () => {
  CFG.pin = $('sPin').value.trim(); CFG.api = $('sApi').value.trim() || DEFAULT_API;
  $('sMsg').textContent = 'পরীক্ষা হচ্ছে…';
  try { const j = await post('ping', {}); $('sMsg').textContent = j.ok ? '✓ সংযোগ ঠিক আছে, PIN সঠিক' : '✗ ' + (j.error || 'সমস্যা'); }
  catch (e) { $('sMsg').textContent = '✗ ইন্টারনেট/লিংকে সমস্যা'; }
};
async function post(action, data) {
  const r = await fetch(CFG.api, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ action, pin: CFG.pin }, data)) });
  return r.json();
}

/* ---------- photo ---------- */
$('camBtn').onclick = () => { if (!CFG.pin) { $('setBtn').click(); toast('আগে অ্যাডমিন PIN দিন'); return; } $('camIn').click(); };
$('galBtn').onclick = () => { if (!CFG.pin) { $('setBtn').click(); toast('আগে অ্যাডমিন PIN দিন'); return; } $('galIn').click(); };
$('camIn').onchange = $('galIn').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) processFile(f); };

async function loadImage(file, maxSide) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch (e) { bmp = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = URL.createObjectURL(file); }); }
  const w = bmp.width, h = bmp.height, s = Math.min(1, maxSide / Math.max(w, h));
  const c = document.createElement('canvas'); c.width = Math.round(w * s); c.height = Math.round(h * s);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.getContext('2d').getImageData(0, 0, c.width, c.height);
}
function toCanvas(im) { const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; c.getContext('2d').putImageData(new ImageData(im.data, im.width, im.height), 0, 0); return c; }
const cropURL = (img, H, x, y, w, h, k, q) => toCanvas(OMR.crop(img, H, x, y, w, h, k)).toDataURL('image/jpeg', q || 0.85);
const b64 = url => url.slice(url.indexOf(',') + 1);

let CUR = null;    // { regCode, pageJpeg }
async function processFile(file) {
  view('vReview'); F.forEach(x => setVal(x.n, '')); $('f_note').value = ''; $('needTxt').hidden = true;
  F.forEach(x => $('c_' + x.n).hidden = true); $('pagePrev').src = '';
  $('saveBtn').disabled = true;
  status('wait', 'ছবি পড়া হচ্ছে…');
  await new Promise(r => setTimeout(r, 30));
  let img, r;
  try {
    img = await loadImage(file, 2800);
    r = OMR.read(img);
  } catch (e) { r = { ok: false, reason: 'error', msg: String(e) }; }
  if (!r || !r.ok) {
    const why = { markers: 'চার কোণার কালো বর্গ খুঁজে পাওয়া যায়নি', orientation: 'ফরমটি চেনা যায়নি', bars: 'ছবি ঝাপসা, ফরম বাঁকা, অথবা এটি ভর্তি ফরম নয়' }[r && r.reason] || 'ছবি পড়া যায়নি';
    status('bad', `✗ ${why}। ফরমটি সমান করে রেখে চার কোণাসহ আবার ছবি তুলুন।`);
    $('saveBtn').disabled = true;
    setTimeout(() => { if (confirm(why + '। আবার ছবি তুলবেন?')) $('camIn').click(); else view('vStart'); }, 300);
    return;
  }
  const H = r.H, fd = r.fields;
  const page = cropURL(img, H, 0, 0, TPL.paper.w, TPL.paper.h, 4.6, 0.8);
  $('pagePrev').src = page;
  CUR = { regCode: newCode(), page: b64(page) };

  // ---- bubbles ----
  const need = [];
  const dg = fd.dob, d = dg.value;
  if (/^\d{8}$/.test(d)) {
    const iso = `${d.slice(4)}-${d.slice(2, 4)}-${d.slice(0, 2)}`, t = new Date(Date.UTC(+d.slice(4), +d.slice(2, 4) - 1, +d.slice(0, 2)));
    const okDate = !isNaN(t) && t.toISOString().slice(0, 10) === iso && +d.slice(4) > 1980 && +d.slice(4) < 2025;
    setVal('dob', okDate ? iso : '', !okDate || dg.fromHandwriting.length);
    if (!okDate) need.push('জন্ম তারিখ');
  } else { setVal('dob', '', true); need.push('জন্ম তারিখ'); }
  const phone = (k, label) => {
    const g = fd[k], v = '01' + g.value;
    const ok = /^01\d{9}$/.test(v);
    setVal(k, ok ? v : v.replace(/\?/g, ''), !ok || g.fromHandwriting.length);
    if (!ok) need.push(label);
  };
  phone('parentPhone', 'পিতা-মাতার নম্বর');
  if (fd.sameGuardianPhone && !/\d{9}/.test(fd.guardianPhone.value.replace(/\?/g, ''))) setVal('guardianPhone', val('parentPhone'), !/^01\d{9}$/.test(val('parentPhone')));
  else phone('guardianPhone', 'অভিভাবকের নম্বর');
  ['className', 'group', 'relationship', 'session', 'batch', 'targetExam', 'classTime'].forEach(k => {
    const v = fd[k];
    if (v && v !== '*') setVal(k, v, false);
    else { setVal(k, '', true); need.push(F.find(f => f.n === k).l + (v === '*' ? ' (একাধিক ভরাট)' : ' (ভরাট নেই)')); }
  });
  // crops of the hand-written digit boxes and text fields, beside the inputs
  const boxRow = (k) => { const b = TPL.fields[k].boxes, a = b[0], z = b[b.length - 1]; return [a.x - (k === 'dob' ? 0.6 : 7.6), a.y - 0.6, z.x + z.w - a.x + (k === 'dob' ? 1.2 : 8.2), a.h + 1.2]; };
  ['dob', 'parentPhone', 'guardianPhone'].forEach(k => { const [x, y, w, h] = boxRow(k); showCrop(k, cropURL(img, H, x, y, w, h, 9)); });
  Object.entries(TPL.text_fields).forEach(([k, t]) => showCrop(k, cropURL(img, H, t.x - 0.5, t.y - 0.5, t.w + 1, t.h + 1, 9)));

  // ---- hand-writing by AI ----
  status('wait', 'বৃত্ত পড়া হয়েছে ✓ — এখন AI হাতের লেখা পড়ছে…');
  const A = TPL.handwriting_area;
  let ai = null, aiErr = '';
  try {
    ai = await post('admit_ocr', { image: b64(cropURL(img, H, A.x, A.y, A.w, A.h, 7.5, 0.88)) });
    if (!ai.ok) { aiErr = ai.error || 'AI সমস্যা'; ai = null; }
  } catch (e) { aiErr = 'ইন্টারনেট সংযোগে সমস্যা'; }
  if (ai) {
    Object.entries(ai.fields).forEach(([k, v]) => { if ($('f_' + k)) setVal(k, v, (ai.uncertain || []).includes(k) || (F.find(f => f.n === k).r && !v)); });
    if (fd.sameAddress && val('presentAddress')) setVal('permanentAddress', val('presentAddress'), false);
    F.filter(x => x.src === 'ai' && x.r && !val(x.n)).forEach(x => need.push(x.l));
    (ai.uncertain || []).forEach(k => { const x = F.find(f => f.n === k); if (x && val(k)) need.push(x.l + ' (AI নিশ্চিত নয়)'); });
    status('ok', '✓ ফরম পড়া শেষ। প্রতিটি ঘর ছবির সাথে মিলিয়ে নিন, তারপর জমা দিন।');
  } else {
    F.filter(x => x.src === 'ai').forEach(x => setVal(x.n, '', !!x.r));
    if (fd.sameAddress) $('f_permanentAddress').placeholder = 'বর্তমান ঠিকানার মতোই';
    status('bad', `বৃত্ত পড়া হয়েছে ✓, কিন্তু AI হাতের লেখা পড়তে পারেনি (${esc(aiErr)})। নাম-ঠিকানা ছবি দেখে টাইপ করুন।`);
  }
  if (need.length) { $('needTxt').hidden = false; $('needTxt').innerHTML = '⚠ মিলিয়ে নিন: ' + need.map(esc).join(', '); }
  $('saveBtn').disabled = false;
}
function showCrop(k, url) { const im = $('c_' + k); if (!im) return; im.src = url; im.hidden = false; im.onclick = () => { const w = window.open(); if (w) w.document.write(`<body style="margin:0;background:#222"><img src="${url}" style="width:100%">`); }; }
function newCode() { const ch = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let c = ''; for (let i = 0; i < 5; i++) c += ch[Math.floor(Math.random() * ch.length)]; return 'ACX-' + new Date().getFullYear() + '-' + c; }

/* ---------- save ---------- */
$('cancelBtn').onclick = () => { if (confirm('এই ফরমটি বাতিল করবেন?')) view('vStart'); };
$('saveBtn').onclick = async () => {
  let bad = [];
  F.forEach(x => {
    const v = val(x.n); let ok = !x.r || !!v;
    if (v && x.t === 'tel') ok = /^01\d{9}$/.test(v);
    if (v && x.t === 'email') ok = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
    $('w_' + x.n).classList.toggle('err', !ok);
    if (!ok) bad.push(x.l);
  });
  if (bad.length) { toast('ঠিক করুন: ' + bad.join(', '), 5000); document.querySelector('.fld.err').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
  const reg = { regCode: CUR.regCode };
  F.forEach(x => reg[x.n] = val(x.n));
  reg.signName = reg.studentName;
  const item = { reg, image: CUR.page, note: val('note') };
  $('saveBtn').disabled = true; $('saveBtn').textContent = 'জমা হচ্ছে…';
  const ok = await send(item);
  $('saveBtn').textContent = '✓ যাচাই হয়েছে — জমা দিন';
  if (ok === true) done(reg.regCode, false);
  else { queuePush(item); done(reg.regCode, true, ok); }
};
async function send(item) {
  try { const j = await post('admit_save', item); return j.ok ? true : (j.error || 'সমস্যা'); }
  catch (e) { return 'ইন্টারনেট নেই'; }
}
function done(code, queued, why) {
  $('doneCode').textContent = code;
  $('doneTxt').textContent = queued ? `এখন জমা হয়নি (${why}) — ফোনে রাখা আছে। ইন্টারনেট এলে শুরুর পাতা থেকে “আবার পাঠান” চাপুন।`
    : 'অ্যাডমিন পাতায় “অপেক্ষমাণ” তালিকায় দেখা যাবে। সেখান থেকে ফি বসিয়ে Approve করলে রোল তৈরি হবে।';
  view('vDone'); renderQueue();
}
$('nextBtn').onclick = () => { view('vStart'); $('camBtn').click(); };

/* ---------- offline queue ---------- */
function queuePush(item) { const q = store.get('admit_queue', []); q.push(item); if (!store.set('admit_queue', q)) { item.image = ''; store.set('admit_queue', q); } }
function renderQueue() {
  const q = store.get('admit_queue', []);
  $('queue').hidden = !q.length;
  $('queue').innerHTML = q.length ? `<p class="q">⏳ ${bn(q.length)}টি ফরম এখনো পাঠানো হয়নি: ${q.map(i => esc(i.reg.studentName || i.reg.regCode)).join(', ')}</p><button class="btn n" id="qSend" style="width:100%">⟳ আবার পাঠান</button>` : '';
  if (q.length) $('qSend').onclick = async () => {
    const left = [];
    for (const it of store.get('admit_queue', [])) { if ((await send(it)) !== true) left.push(it); }
    store.set('admit_queue', left); renderQueue();
    toast(left.length ? `${bn(left.length)}টি এখনো যায়নি` : 'সব পাঠানো হয়েছে ✓');
  };
}
renderQueue();
if (!CFG.pin) $('setBtn').click();
