// Thay socket.io: app tự nối thẳng Euler Stream (WebSocket) để nhận bình luận/quà TikTok Live, không cần server Node.
(function () {
  const H = {}, seen = new Map();
  const fire = (e, d) => (H[e] || []).forEach(f => { try { f(d); } catch (x) { console.error(x); } });
  const status = (ok, msg) => fire('status', { ok, msg });
  const dupe = (k, ms) => {
    const t = Date.now();
    for (const [a, b] of seen) if (t - b > 60000) seen.delete(a);
    if (seen.has(k) && t - seen.get(k) < ms) return true;
    seen.set(k, t); return false;
  };
  const nameOf = d => (d.user && (d.user.nickname || d.user.uniqueId)) || d.nickname || d.uniqueId || 'Ẩn danh';

  let ws = null, gen = 0, timer = null, want = '', tick = null;
  const stat = { frames: 0, bin: 0, read: 0, types: {} };

  function handle(raw, d) {
    const t = String(raw || '').toLowerCase().replace(/[^a-z]/g, '').replace(/^webcast/, '').replace(/message$/, '');
    stat.types[t || '?'] = (stat.types[t || '?'] || 0) + 1;
    if (t === 'chat') {
      const text = String(d.comment != null ? d.comment : (d.content || ''));
      if (d.msgId ? dupe('c' + d.msgId, 60000) : dupe('c' + nameOf(d) + '|' + text, 1500)) return;
      stat.read++; fire('chat', { name: nameOf(d), text });
    } else if (t === 'like') {
      stat.read++; fire('like', { name: nameOf(d), count: d.likeCount || 1, total: d.totalLikeCount });
    } else if (t === 'gift') {
      const gd = d.giftDetails || {};
      const type = gd.giftType !== undefined ? gd.giftType : d.giftType;
      const streak = Number(type) === 1;
      const ending = d.repeatEnd === true || Number(d.repeatEnd) === 1;
      const who = (d.user && (d.user.userId || d.user.uniqueId)) || nameOf(d);
      const gid = d.giftId || gd.id || gd.giftName || d.giftName || '';
      if (streak && !ending) return;
      const key = streak && d.groupId ? 'gg' + who + '|' + d.groupId
        : d.msgId ? 'gm' + d.msgId : d.logId ? 'gl' + d.logId
        : 'gx' + who + '|' + gid + '|' + (d.repeatCount || 1);
      if (dupe(key, d.msgId || d.groupId || d.logId ? 60000 : 3000)) return;
      const coins = Number(gd.diamondCount !== undefined ? gd.diamondCount : d.diamondCount) || 0;
      stat.read++; fire('gift', { name: nameOf(d), gift: gd.giftName || d.giftName || 'quà', count: d.repeatCount || 1, coins });
    } else if (t === 'member') {
      stat.read++; fire('join', { name: nameOf(d) });
    } else if (t === 'social' || t === 'follow') {
      if (t === 'follow' || Number(d.action) === 1 || /follow/i.test(String(d.displayType || d.label || ''))) {
        if (!dupe('f' + nameOf(d), 30000)) { stat.read++; fire('follow', { name: nameOf(d) }); }
      }
    }
  }
  function onFrame(ev) {
    stat.frames++;
    if (typeof ev.data !== 'string') { stat.bin++; return; }
    let j; try { j = JSON.parse(ev.data); } catch (e) { return; }
    const arr = Array.isArray(j) ? j : (j.messages || j.events || [j]);
    for (const m of arr) if (m && typeof m === 'object') handle(m.type || m.event || m.msgType || m.method, m.data || m.payload || m);
  }
  function stop() {
    gen++; clearTimeout(timer); clearInterval(tick); want = '';
    const w = ws; ws = null; if (w) { try { w.close(1000); } catch (e) {} }
  }
  function retry(sec) { const u = want, g = gen, k = lastKey; timer = setTimeout(() => { if (g === gen && want === u) start({ user: u, key: k, retry: true }); }, sec * 1000); }
  let lastKey = '';
  function start(o) {
    let user = String(o.user || '').trim();
    const m = user.match(/tiktok\.com\/@([^\/?\s]+)/i);
    user = (m ? m[1] : user).replace(/^@+/, '').replace(/\s+/g, '');
    const key = String(o.key || '').replace(/^[\s"']+|[\s"']+$/g, '');
    if (!user) return status(false, 'Chưa nhập tên TikTok (bấm ⚙)');
    if (!key) return status(false, 'Cần API key Euler Stream (bấm ⚙ để nhập)');
    if (!o.force && !o.retry && want === user && ws && ws.readyState <= 1) return;
    stop(); const my = gen; want = user; lastKey = key;
    status(false, 'Đang kết nối @' + user + '...');
    let sock;
    try { sock = ws = new WebSocket('wss://ws.eulerstream.com?uniqueId=' + encodeURIComponent(user) + '&apiKey=' + encodeURIComponent(key)); }
    catch (e) { return status(false, 'Không mở được kết nối: ' + e.message); }
    sock.binaryType = 'arraybuffer';
    sock.onopen = () => {
      if (gen !== my) return;
      status(true, 'Đã kết nối TikTok @' + user);
      clearInterval(tick);
      tick = setInterval(() => {
        if (gen !== my) return;
        const ty = Object.entries(stat.types).sort((a, b) => b[1] - a[1]).slice(0, 4).map(e => e[0] + ':' + e[1]).join(' ');
        status(true, `Đã kết nối @${user} · gói ${stat.frames} · đọc được ${stat.read}` + (stat.bin ? ` · nhị phân ${stat.bin}` : '') + (ty ? ` · ${ty}` : ''));
      }, 5000);
    };
    sock.onmessage = ev => { if (gen === my) onFrame(ev); };
    sock.onerror = () => {};
    sock.onclose = ev => {
      if (gen !== my) return;
      clearInterval(tick);
      const c = ev.code; let msg = 'Mất kết nối TikTok', wait = 5;
      if (c === 4404) { msg = '@' + user + ' chưa phát LIVE'; wait = 15; }
      else if (c === 4401) { msg = 'API key Euler không hợp lệ (4401)'; wait = 0; }
      else if (c === 4403) { msg = 'API key không có quyền (4403)'; wait = 0; }
      else if (c === 4429) { msg = 'Quá nhiều kết nối Euler (4429)'; wait = 30; }
      else if (c === 4005) { msg = 'Live đã kết thúc'; wait = 0; }
      else if (c === 4400) { msg = 'Tên TikTok không hợp lệ (4400)'; wait = 0; }
      if (wait) { msg += ', thử lại sau ' + wait + 's'; retry(wait); }
      status(false, msg + ' [' + c + ']');
    };
  }
  window.io = function () {
    const s = {
      on(e, f) { (H[e] = H[e] || []).push(f); if (e === 'connect') setTimeout(() => f(), 0); return s; },
      emit(e, d) { if (e === 'connect-tiktok') start(d || {}); else if (e === 'disconnect-tiktok') { stop(); status(false, 'Đã ngắt kết nối TikTok'); } }
    };
    return s;
  };
})();
