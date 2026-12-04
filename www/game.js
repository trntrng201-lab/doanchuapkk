const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const cfg = Object.assign({ user: '', voice: true, voiceName: '', key: '', total: 90, perCoin: 5 }, JSON.parse(localStorage.getItem('dcl') || '{}'));
const sock = io({ transports: ['websocket'] });
const S = { ans: '', L: [], pat: [], round: 0, left: cfg.total * 60, paused: true, active: false, ended: false,
  guesses: 0, rows: [], score: {}, used: new Set(), last: Date.now(), cool: {}, next: null };

// ---------- Chữ tiếng Việt & chấm màu ----------
const base = c => c.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/Đ/g, 'D');
const clean = t => t.normalize('NFC').toUpperCase().trim();
// green : đúng chữ, đúng dấu, đúng vị trí
// blue  : đúng chữ, đúng vị trí, sai dấu
// yellow: đúng chữ, đúng dấu, sai vị trí
// gray  : không có trong đáp án
function evaluate(g, a) {
  const n = a.length, res = Array(n).fill('gray'), rest = [];
  for (let i = 0; i < n; i++) {
    if (g[i] === a[i]) res[i] = 'green';
    else if (base(g[i]) === base(a[i])) res[i] = 'blue';   // cùng vị trí, cùng chữ gốc, khác dấu
  }
  for (let i = 0; i < n; i++) if (res[i] !== 'green' && res[i] !== 'blue') rest.push(a[i]);
  for (let i = 0; i < n; i++) if (res[i] === 'gray') {
    const k = rest.indexOf(g[i]);                          // đúng chữ + dấu nhưng sai vị trí
    if (k > -1) { res[i] = 'yellow'; rest.splice(k, 1); }
  }
  return res;
}

// ---------- Giọng nói (ưu tiên giọng nữ) ----------
const viVoices = () => (window.speechSynthesis ? speechSynthesis.getVoices() : []).filter(v => /^vi/i.test(v.lang));
function pickVoice() {
  const vs = viVoices();
  return vs.find(v => v.name === cfg.voiceName) || vs.find(v => /hoaimy|hoài my|amily/i.test(v.name)) ||
    vs.find(v => /google/i.test(v.name)) || vs.find(v => !/\bAn\b|\bNam\b/i.test(v.name)) || vs[0];
}
function fillVoices() {
  const vs = viVoices(), cur = (pickVoice() || {}).name;
  $('#s_vn').innerHTML = vs.map(v => `<option ${v.name === cur ? 'selected' : ''}>${esc(v.name)}</option>`).join('') || '<option value="">(không có giọng tiếng Việt)</option>';
}
if (window.speechSynthesis) speechSynthesis.onvoiceschanged = fillVoices;
function speak(t, hi, rate) {   // hi = quan trọng: ngắt câu đang đọc; thường: bỏ qua nếu đang bận
  if (!cfg.voice || !window.speechSynthesis) return;
  const busy = speechSynthesis.speaking || speechSynthesis.pending;
  if (busy && !hi) return;
  if (busy) speechSynthesis.cancel();          // chỉ ngắt khi thật sự đang đọc (cancel lúc rảnh gây trễ)
  const u = new SpeechSynthesisUtterance(t), v = pickVoice();
  u.lang = 'vi-VN'; u.rate = rate || 1.1; u.pitch = 1.1; if (v) u.voice = v;
  speechSynthesis.speak(u);
}
function warm() {   // "làm nóng" giọng đọc (giọng online cần khởi tạo) để lần đọc kết quả không bị trễ
  if (!window.speechSynthesis) return;
  const u = new SpeechSynthesisUtterance('.'), v = pickVoice();
  u.volume = 0; u.lang = 'vi-VN'; if (v) u.voice = v; speechSynthesis.speak(u);
}

// ---------- Giao diện ----------
function toast(t) {
  const el = document.createElement('span'); el.textContent = t;
  $('#toasts').appendChild(el);
  while ($('#toasts').children.length > 4) $('#toasts').firstChild.remove();
  setTimeout(() => el.remove(), 6000);
}
const sizeFor = (n, w, max, room) => Math.max(14, Math.min(max, Math.floor(room / (n + (w - 1) * 0.5))));
function layout(mk) {
  let h = '', k = 0;
  S.pat.forEach((len, w) => { if (w) h += '<span class="sp"></span>'; for (let j = 0; j < len; j++, k++) h += mk(k); });
  return h;
}
function drawBoard(all) {
  $('#board').style.setProperty('--b', sizeFor(S.L.length, S.pat.length, 44, 400) + 'px');
  $('#board').innerHTML = layout(i => `<div class="box ${all ? 'on' : ''}">${all ? esc(S.L[i]) : ''}</div>`);
}
function drawRows() {
  $('#rows').style.setProperty('--t', sizeFor(S.L.length, S.pat.length, 34, 250) + 'px');
  $('#rows').innerHTML = S.rows.map(r => `<div class="row"><div class="nm">${esc(r.name)}</div>
    <div class="tiles">${layout(i => `<div class="t ${r.res[i]}">${esc(r.l[i])}</div>`)}</div></div>`).join('');
}
function drawLB() {
  const top = Object.entries(S.score).sort((a, b) => b[1] - a[1]).slice(0, 5);
  $('#lb').innerHTML = '<h4>🏆 ĐOÁN ĐÚNG NHIỀU NHẤT</h4>' +
    (top.map((e, i) => `<div><span>${['🥇', '🥈', '🥉', '4.', '5.'][i]} ${esc(e[0])}</span><b>${e[1]}</b></div>`).join('') || '<div>Chưa có ai</div>');
}
function drawMeta() { $('#rn').textContent = S.round; $('#gc').textContent = S.guesses.toLocaleString('vi-VN'); }
function showWin(html) { $('#win').innerHTML = html; $('#win').classList.remove('hide'); }

// ---------- Vòng chơi (không giới hạn thời gian từng vòng) ----------
function pick() {
  let pool = WORDS.filter(w => !S.used.has(w));
  if (!pool.length) { S.used.clear(); pool = WORDS; }
  const w = pool[Math.floor(Math.random() * pool.length)];
  S.used.add(w); return w;
}
function newRound() {
  if (S.ended) return;
  S.ans = clean(pick()); S.pat = S.ans.split(' ').map(x => [...x].length);
  S.L = [...S.ans.replace(/\s+/g, '')]; S.rows = []; S.dead = new Set(); S.active = true; S.round++;
  $('#win').classList.add('hide'); drawBoard(); drawRows(); drawMeta();
  speak(`Câu số ${S.round}. Đáp án có ${S.pat.length} từ, ${S.L.length} chữ cái.`);
}
function endRound(winner) {
  S.active = false; drawBoard(true);
  if (winner) {
    S.score[winner] = (S.score[winner] || 0) + 1;
    showWin(`<div class="wn">🎉 ${esc(winner)}</div><div>Xuất sắc! Nhanh mắt, nhanh trí, quá tuyệt vời!</div><small>Đáp án: ${esc(S.ans)}</small>`);
    speak(`${winner}. Xuất sắc! Nhanh mắt, nhanh trí, quá tuyệt vời!`, true, 1.15);
  }
  drawLB(); drawMeta();
  S.next = setTimeout(newRound, 3000);
}
const DEBUG = /debug/.test(location.search);
function onGuess(name, text) {
  if (DEBUG) toast(`🛠 ${name}: ${text}`);
  if (!S.active || S.paused || S.ended) return;
  if (/[^\p{L}\p{M}\s]/u.test(text)) return;
  const g = [...clean(text).replace(/\s+/g, '')];
  if (g.length !== S.L.length) { if (DEBUG) toast(`🛠 sai độ dài: ${g.length}/${S.L.length}`); return; }
  const bad = g.find(c => S.dead.has(c));      // đã biết chữ này xám (không có trong đáp án) → không nhận
  if (bad) { if (DEBUG) toast(`🛠 bỏ qua: chữ ${bad} đã xám`); return; }
  S.guesses++;
  const res = evaluate(g, S.L);
  g.forEach((c, i) => { if (res[i] === 'gray' && !S.L.includes(c)) S.dead.add(c); });
  S.rows.unshift({ name, l: g, res }); S.rows = S.rows.slice(0, 6);
  drawRows(); drawMeta();
  if (res.every(r => r === 'green')) endRound(name);
}
function skip() { if (!S.active) return; S.active = false; drawBoard(true); S.next = setTimeout(newRound, 3000); }

// ---------- Đồng hồ đếm ngược toàn buổi ----------
function renderTime() {
  const d = Math.ceil(S.left), p = n => String(n).padStart(2, '0');
  $('#sess').textContent = `${Math.floor(d / 3600)}:${p(Math.floor(d / 60) % 60)}:${p(d % 60)}`;
  $('#sess').style.color = S.left < 300 ? '#d01d4f' : '';
}
function finish() {
  S.ended = true; S.active = false; clearTimeout(S.next); drawBoard(true);
  showWin(`<div class="wn">⏰ Hết giờ!</div><div>Tặng 🌹 hoa hồng (1 xu) +${cfg.perCoin} phút · quà khác: 1 xu = +${cfg.perCoin} phút để chơi tiếp</div>`);
  speak('Hết giờ rồi! Tặng hoa hoặc quà để chơi tiếp nhé!', true);
}
function addTime(min) {
  S.left += min * 60;
  if (S.ended) { S.ended = false; newRound(); }
}
setInterval(() => {
  const now = Date.now(), dt = (now - S.last) / 1000; S.last = now;
  if (!S.paused && !S.ended) { S.left -= dt; if (S.left <= 0) { S.left = 0; finish(); } }
  renderTime();
}, 250);

// ---------- Sự kiện TikTok ----------
function once(kind, name, ms) {  // mỗi người chỉ nêu tên 1 lần / khoảng thời gian
  const k = kind + name, t = Date.now();
  if (t - (S.cool[k] || 0) < ms) return false; S.cool[k] = t; return true;
}
function onGift(name, gift, count, coins) {
  const rose = /^rose$|hoa hồng/i.test(gift);
  const unit = coins > 0 ? coins : 1;                    // xu của 1 quà (hoa hồng = 1 xu; thiếu dữ liệu thì tính 1 xu)
  const total = unit * count, min = total * cfg.perCoin; // 1 xu = perCoin phút
  addTime(min);
  toast(`${rose ? '🌹' : '🎁'} ${name} tặng ${count}× ${gift} (${total} xu = +${min} phút)`);
  speak(`Cảm ơn ${name} đã tặng ${rose ? 'hoa hồng' : gift}, thêm ${min} phút!`, true);
}
sock.on('status', s => { $('#st').textContent = (s.ok ? '✅ ' : '⏳ ') + s.msg; $('#st').title = s.msg; });
sock.on('chat', d => onGuess(d.name, d.text));
sock.on('like', d => { if (once('l', d.name, 60000)) { toast(`❤️ ${d.name} đã thả tim`); speak(`${d.name} đã thả tim`); } });
sock.on('gift', d => onGift(d.name, d.gift, d.count, d.coins));
sock.on('join', d => toast(`👋 ${d.name} đã tham gia`));
sock.on('follow', d => { toast(`➕ ${d.name} đã theo dõi`); speak(`Cảm ơn ${d.name} đã theo dõi`, true); });
sock.on('connect', () => { if (cfg.user && !$('#start').offsetParent) sock.emit('connect-tiktok', { user: cfg.user, key: cfg.key }); });

// ---------- Điều khiển ----------
$('#go').onclick = () => {
  cfg.user = $('#u').value.trim(); cfg.key = $('#k').value.trim(); localStorage.setItem('dcl', JSON.stringify(cfg));
  $('#start').classList.add('hide');
  if (cfg.user) sock.emit('connect-tiktok', { user: cfg.user, key: cfg.key });
  fillVoices(); setTimeout(warm, 6000); S.left = cfg.total * 60; S.last = Date.now(); S.paused = false; newRound(); drawLB();
};
$('#u').value = cfg.user; $('#k').value = cfg.key;
$('#pz').onclick = () => { S.paused = !S.paused; $('#pz').textContent = S.paused ? '▶' : '⏸'; };
$('#sk').onclick = skip;
$('#gear').onclick = () => {
  $('#s_u').value = cfg.user; $('#s_k').value = cfg.key; $('#s_t').value = cfg.total; $('#s_p').value = cfg.perCoin; $('#s_v').checked = cfg.voice; fillVoices();
  $('#set').classList.toggle('hide');
};
$('#save').onclick = () => {
  Object.assign(cfg, { user: $('#s_u').value.trim(), key: $('#s_k').value.trim(), total: +$('#s_t').value || 90, perCoin: +$('#s_p').value || 5, voice: $('#s_v').checked, voiceName: $('#s_vn').value });
  localStorage.setItem('dcl', JSON.stringify(cfg)); $('#set').classList.add('hide');
  cfg.user ? sock.emit('connect-tiktok', { user: cfg.user, key: cfg.key, force: true }) : sock.emit('disconnect-tiktok');
};
$('#rtest').onclick = () => onGift('Bạn', 'Rose', 1, 1);
$('#gtest').onclick = () => onGift('Bạn', 'Quà', 1, 10);
const sendGuess = () => { const v = $('#ti').value.trim(); if (v) { onGuess('Bạn', v); $('#ti').value = ''; } $('#ti').focus(); };
$('#ti').addEventListener('keydown', e => { if (e.key === 'Enter') sendGuess(); });
$('#gbtn').onclick = sendGuess;
renderTime();
