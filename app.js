import { LIFF_ID, FIREBASE_CONFIG, DEFAULTS } from './config.js';
import { createStore } from './store.js';
import { pickChoices } from './words.js';

// ====================== 常數 ======================
const TEST_MODE = !LIFF_ID || new URLSearchParams(location.search).has('test');
const COLORS = ['#1f2328', '#e5484d', '#f76b15', '#ffc53d', '#30a46c', '#0090ff', '#8e4ec6', '#a0522d'];
const SIZES = [5, 12, 26];          // 筆刷粗細（畫布寬度 = 1000 單位）
const ERASER_SIZE = 40;
const CHOOSE_MS = 15000;            // 畫家選題時間
const REVEAL_MS = 5000;             // 公布答案停留時間
const FLUSH_MS = 70;                // 筆畫上傳頻率

const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  for (const k of kids) if (k != null) n.append(k);
  return n;
};

// ====================== 狀態 ======================
let store, me, roomCode = null;
let players = {}, game = null, strokes = {}, chat = {};
let unsubs = [];
const attempted = new Set();        // 避免同一個狀態轉換重複嘗試

const path = (p = '') => `rooms/${roomCode}${p ? '/' + p : ''}`;

// ====================== 啟動 ======================
boot();

async function boot() {
  try {
    me = await identify();
    store = await createStore(FIREBASE_CONFIG);
    $('#modeBadge').hidden = !(TEST_MODE || store.mode === 'local');
    $('#modeBadge').textContent = store.mode === 'local' ? '單機測試模式（同瀏覽器分頁連線）' : '測試模式';
    bindUI();
    setInterval(tick, 250);
    const code = (new URLSearchParams(location.search).get('room') || '').toUpperCase();
    if (code) await joinRoom(code);
    else showHome();
  } catch (err) {
    console.error(err);
    showHome('啟動失敗：' + (err?.message || err));
  }
}

async function identify() {
  if (!TEST_MODE) {
    await liff.init({ liffId: LIFF_ID });
    if (!liff.isLoggedIn()) {
      liff.login({ redirectUri: location.href });
      await new Promise(() => {}); // 等待跳轉
    }
    const p = await liff.getProfile();
    // 不把 LINE userId 原文存進公開資料庫，只存雜湊值
    return { uid: await hashId(p.userId), name: p.displayName, pic: p.pictureUrl || '' };
  }
  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem('draw-guess-me')); } catch {}
  if (!saved) {
    saved = { uid: 't' + Math.random().toString(36).slice(2, 10), name: randomName(), pic: '' };
    try { sessionStorage.setItem('draw-guess-me', JSON.stringify(saved)); } catch {}
  }
  return saved;
}

async function hashId(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].slice(0, 10).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function randomName() {
  const a = ['快樂的', '害羞的', '勇敢的', '愛睡的', '好奇的', '貪吃的', '神秘的', '閃亮的'];
  const b = ['小熊', '企鵝', '柴犬', '河馬', '浣熊', '松鼠', '海豹', '狐狸'];
  return a[Math.floor(Math.random() * a.length)] + b[Math.floor(Math.random() * b.length)];
}

// ====================== 畫面切換 ======================
function show(id) {
  for (const v of document.querySelectorAll('.view')) v.hidden = v.id !== id;
  if (id === 'viewGame') requestAnimationFrame(resizeCanvas);
}

function showHome(error) {
  show('viewHome');
  $('#homeHello').textContent = `嗨，${me?.name || ''}！`;
  $('#homeError').hidden = !error;
  $('#homeError').textContent = error || '';
}

let toastTimer;
function toast(msg, ms = 2200) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

// ====================== 房間 ======================
function genCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 去掉容易混淆的 0 O 1 I
  return Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
}

async function createRoom() {
  $('#btnCreate').disabled = true;
  try {
    let code;
    for (let i = 0; i < 10; i++) {
      code = genCode();
      if (!(await store.get(`rooms/${code}/meta`))) break;
    }
    await store.set(`rooms/${code}`, {
      meta: { createdAt: store.now() },
      game: { status: 'lobby', turn: 0, rounds: DEFAULTS.rounds, drawTime: DEFAULTS.drawTime },
    });
    await joinRoom(code);
  } finally {
    $('#btnCreate').disabled = false;
  }
}

async function joinRoom(code) {
  const meta = await store.get(`rooms/${code}/meta`);
  if (!meta) { showHome(`找不到房間 ${code}`); return; }
  leaveRoom(false);
  roomCode = code;

  const url = new URL(location.href);
  url.searchParams.set('room', code);
  history.replaceState(null, '', url);

  const prev = await store.get(path(`players/${me.uid}`));
  await store.set(path(`players/${me.uid}`), {
    name: me.name, pic: me.pic, online: true,
    score: prev?.score || 0,
    joinedAt: prev?.joinedAt || store.now(),
  });
  store.onDisconnectSet(path(`players/${me.uid}/online`), false);

  unsubs = [
    store.on(path('players'), (v) => { players = v || {}; renderAll(); }),
    store.on(path('game'), (v) => { game = v; renderAll(); }),
    store.on(path('strokes'), (v) => { strokes = v || {}; renderBoard(); }),
    store.on(path('chat'), (v) => { chat = v || {}; renderChat(); }),
  ];
}

function leaveRoom(goHome = true) {
  unsubs.forEach((u) => u && u());
  unsubs = [];
  if (roomCode && store) store.set(path(`players/${me.uid}/online`), false);
  roomCode = null; players = {}; game = null; strokes = {}; chat = {};
  if (goHome) {
    const url = new URL(location.href);
    url.searchParams.delete('room');
    history.replaceState(null, '', url);
    showHome();
  }
}

function inviteLink() {
  return TEST_MODE
    ? `${location.origin}${location.pathname}?room=${roomCode}`
    : `https://liff.line.me/${LIFF_ID}?room=${roomCode}`;
}

async function invite() {
  const link = inviteLink();
  if (!TEST_MODE && liff.isApiAvailable('shareTargetPicker')) {
    try {
      const res = await liff.shareTargetPicker([inviteFlex(link)]);
      if (res) toast('邀請已送出！');
      return;
    } catch (err) { console.warn(err); }
  }
  try {
    await navigator.clipboard.writeText(link);
    toast('已複製邀請連結，貼給朋友吧！');
  } catch {
    toast(link, 6000);
  }
}

function inviteFlex(link) {
  return {
    type: 'flex',
    altText: `${me.name} 邀請你玩你畫我猜！房間 ${roomCode}`,
    contents: {
      type: 'bubble',
      body: {
        type: 'box', layout: 'vertical', spacing: 'md',
        contents: [
          { type: 'text', text: '🎨 你畫我猜', weight: 'bold', size: 'xl' },
          { type: 'text', text: `${me.name} 邀請你加入房間`, size: 'sm', color: '#888888', wrap: true },
          { type: 'text', text: roomCode, size: '3xl', weight: 'bold', color: '#06C755', align: 'center' },
        ],
      },
      footer: {
        type: 'box', layout: 'vertical',
        contents: [{ type: 'button', style: 'primary', color: '#06C755', action: { type: 'uri', label: '加入遊戲', uri: link } }],
      },
    },
  };
}

// ====================== 玩家工具 ======================
function present() {
  return Object.entries(players)
    .filter(([, p]) => p.online)
    .map(([uid, p]) => ({ uid, ...p }))
    .sort((a, b) => a.joinedAt - b.joinedAt);
}
const isHost = () => present()[0]?.uid === me.uid;   // 最早加入、仍在線上的人就是房主
const nameOf = (uid) => players[uid]?.name || '玩家';

function avatar(p, uid) {
  if (p?.pic) return el('img', { className: 'avatar', src: p.pic, alt: '' });
  const hue = [...(uid || 'x')].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  const a = el('span', { className: 'avatar', textContent: [...(p?.name || '?')][0] });
  a.style.background = `hsl(${hue} 55% 50%)`;
  return a;
}

// ====================== 遊戲流程（狀態機） ======================
// lobby → choosing → drawing → reveal → choosing … → over
// 每個狀態轉換都用 transaction + turn 編號檢查，多人同時觸發也只會成功一次。

const tx = (fn) => store.transaction(path('game'), (g) => (g ? fn(g) : undefined));

function chatPush(msg) {
  store.push(path('chat'), { ...msg, ts: store.now() });
}
const sysMsg = (text) => chatPush({ kind: 'sys', text });

async function addScore(uid, pts) {
  await store.transaction(path(`players/${uid}/score`), (v) => (v || 0) + pts);
}

async function startGame() {
  const order = shuffle(present().map((p) => p.uid));
  if (order.length < 2) { toast('至少要 2 位玩家才能開始'); return; }
  const reset = {};
  for (const uid of Object.keys(players)) reset[`players/${uid}/score`] = 0;
  await store.update(path(), reset);
  await store.remove(path('strokes'));
  await store.remove(path('chat'));
  const ok = await tx((g) => {
    if (g.status !== 'lobby' && g.status !== 'over') return;
    return {
      ...g, status: 'choosing', turn: (g.turn || 0) + 1,
      order, turnIndex: 0, totalTurns: order.length * g.rounds,
      drawer: order[0], choices: pickChoices(3), used: null,
      word: null, cat: null, correct: null, drawerPts: null,
      endsAt: store.now() + CHOOSE_MS,
    };
  });
  if (ok) sysMsg('遊戲開始！');
}

async function chooseWord(i, auto = false) {
  const T = game.turn;
  let picked;
  const ok = await tx((g) => {
    if (g.status !== 'choosing' || g.turn !== T) return;
    if (!auto && g.drawer !== me.uid) return;
    picked = g.choices[i] || g.choices[0];
    return {
      ...g, status: 'drawing', word: picked.w, cat: picked.c,
      used: [...(g.used || []), picked.w], correct: null,
      endsAt: store.now() + g.drawTime * 1000,
    };
  });
  if (ok) {
    await store.remove(path('strokes'));
    sysMsg(`${nameOf(game.drawer)} 開始作畫！`);
  }
}

async function endTurn() {
  const T = game.turn;
  let drawer, bonus = 0, word;
  const ok = await tx((g) => {
    if (g.status !== 'drawing' || g.turn !== T) return;
    drawer = g.drawer; word = g.word;
    bonus = Object.keys(g.correct || {}).length * 25;
    return { ...g, status: 'reveal', drawerPts: bonus, endsAt: store.now() + REVEAL_MS };
  });
  if (ok) {
    if (bonus) await addScore(drawer, bonus);
    sysMsg(`答案是「${word}」`);
  }
}

async function nextTurn() {
  const T = game.turn;
  const online = (uid) => players[uid]?.online;
  const ok = await tx((g) => {
    if (g.status !== 'reveal' || g.turn !== T) return;
    let i = g.turnIndex + 1;
    while (i < g.totalTurns && !online(g.order[i % g.order.length])) i++;
    const enough = g.order.filter(online).length >= 2;
    if (i >= g.totalTurns || !enough) {
      return { ...g, status: 'over', turn: g.turn + 1, endsAt: null, word: null };
    }
    return {
      ...g, status: 'choosing', turn: g.turn + 1, turnIndex: i,
      drawer: g.order[i % g.order.length], choices: pickChoices(3, g.used || []),
      word: null, cat: null, correct: null, drawerPts: null,
      endsAt: store.now() + CHOOSE_MS,
    };
  });
  if (ok && game?.status === 'over') sysMsg('遊戲結束！');
}

async function backToLobby() {
  await tx((g) => (g.status === 'over' ? { ...g, status: 'lobby', turn: g.turn + 1, endsAt: null } : undefined));
}

// 每 250ms 執行一次：更新倒數，並在時間到時推進遊戲
function tick() {
  if (!roomCode || !game) return;
  const g = game;
  const now = store.now();
  updateTimer(now);
  if (g.status === 'drawing') renderWordbar();

  const key = `${g.status}:${g.turn}`;
  if (attempted.has(key)) return;
  // 房主或畫家準時觸發，其他人晚 1.5 秒當備援（例如房主斷線）
  const lead = isHost() || g.drawer === me.uid;
  const due = (t) => now >= t + (lead ? 0 : 1500);
  const drawerGone = g.drawer && !players[g.drawer]?.online;

  if (g.status === 'choosing' && (due(g.endsAt) || drawerGone)) {
    attempted.add(key); chooseWord(0, true);
  } else if (g.status === 'drawing') {
    const guessers = (g.order || []).filter((u) => u !== g.drawer && players[u]?.online);
    const allCorrect = guessers.length > 0 && guessers.every((u) => (g.correct || {})[u]);
    if (due(g.endsAt) || allCorrect || drawerGone) { attempted.add(key); endTurn(); }
  } else if (g.status === 'reveal' && due(g.endsAt)) {
    attempted.add(key); nextTurn();
  }
}

// ====================== 猜答案 ======================
const norm = (s) => (s || '').replace(/\s+/g, '').toLowerCase();

function isClose(guess, word) {
  const a = [...norm(guess)], b = [...norm(word)];
  if (b.length < 2 || a.length !== b.length) return false;
  return a.filter((c, i) => c !== b[i]).length === 1;
}

async function submitGuess(e) {
  e.preventDefault();
  const input = $('#guessInput');
  const text = input.value.trim();
  if (!text || !game) return;
  input.value = '';
  const g = game;
  const canGuess = g.status === 'drawing' && g.drawer !== me.uid && !(g.correct || {})[me.uid];

  if (canGuess && norm(text) === norm(g.word)) {
    const T = g.turn;
    let pts = 0;
    const ok = await tx((cur) => {
      if (cur.status !== 'drawing' || cur.turn !== T || (cur.correct || {})[me.uid]) return;
      const remain = Math.max(0, cur.endsAt - store.now());
      pts = 50 + Math.round((50 * remain) / (cur.drawTime * 1000));
      return { ...cur, correct: { ...(cur.correct || {}), [me.uid]: pts } };
    });
    if (ok) {
      await addScore(me.uid, pts);
      chatPush({ kind: 'correct', uid: me.uid, text: `${me.name} 猜對了！ +${pts}` });
      toast(`🎉 答對了！+${pts} 分`);
    }
    return;
  }
  if (canGuess && isClose(text, g.word)) toast('很接近了！再想想 🤏');
  chatPush({ kind: 'guess', uid: me.uid, name: me.name, text: text.slice(0, 40) });
}

// ====================== 畫布 ======================
const cv = $('#board');
const ctx = cv.getContext('2d');
const tool = { color: COLORS[0], size: SIZES[1], eraser: false };
let cur = null;           // 正在畫的筆畫 { sid, c, w, pending: [x,y,...] }
let myStrokeIds = [];

const canDraw = () => game?.status === 'drawing' && game.drawer === me.uid;

function resizeCanvas() {
  const r = cv.getBoundingClientRect();
  if (!r.width) return;
  const dpr = window.devicePixelRatio || 1;
  cv.width = Math.round(r.width * dpr);
  cv.height = Math.round(r.height * dpr);
  renderBoard();
}
new ResizeObserver(resizeCanvas).observe(cv);

function drawSeg(s) {
  const p = s.p;
  if (!p || p.length < 2) return;
  const sx = cv.width / 1000, sy = cv.height / 1000;
  ctx.strokeStyle = ctx.fillStyle = s.c;
  ctx.lineWidth = s.w * sx;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (p.length === 2) {
    ctx.beginPath(); ctx.arc(p[0] * sx, p[1] * sy, (s.w * sx) / 2, 0, Math.PI * 2); ctx.fill();
    return;
  }
  ctx.beginPath(); ctx.moveTo(p[0] * sx, p[1] * sy);
  for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i] * sx, p[i + 1] * sy);
  ctx.stroke();
}

function renderBoard() {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, cv.width, cv.height);
  for (const k of Object.keys(strokes).sort()) drawSeg(strokes[k]);
  if (cur && cur.pending.length) drawSeg(cur);
}

function pointOf(e) {
  const r = cv.getBoundingClientRect();
  const clamp = (v) => Math.max(0, Math.min(1000, Math.round(v)));
  return [clamp(((e.clientX - r.left) / r.width) * 1000), clamp(((e.clientY - r.top) / r.height) * 1000)];
}

function flush(final = false) {
  if (!cur) return;
  const p = cur.pending;
  if (p.length >= 2 && (final || p.length >= 4)) {
    store.push(path('strokes'), { s: cur.sid, c: cur.c, w: cur.w, p: p.slice() });
    cur.pending = p.slice(-2); // 下一段從最後一點接續，線條才不會斷
  }
}
setInterval(() => flush(false), FLUSH_MS);

cv.addEventListener('pointerdown', (e) => {
  if (!canDraw()) return;
  e.preventDefault();
  cv.setPointerCapture(e.pointerId);
  const sid = `${me.uid}_${Date.now().toString(36)}`;
  cur = { sid, c: tool.eraser ? '#ffffff' : tool.color, w: tool.eraser ? ERASER_SIZE : tool.size, pending: pointOf(e) };
  myStrokeIds.push(sid);
  drawSeg(cur);
});
cv.addEventListener('pointermove', (e) => {
  if (!cur) return;
  const [x, y] = pointOf(e);
  const p = cur.pending;
  const lx = p[p.length - 2], ly = p[p.length - 1];
  if (Math.abs(x - lx) + Math.abs(y - ly) < 3) return;
  p.push(x, y);
  drawSeg({ c: cur.c, w: cur.w, p: [lx, ly, x, y] }); // 本機立即畫出，不用等同步
});
const endStroke = () => {
  if (!cur) return;
  flush(true);
  cur = null;
};
cv.addEventListener('pointerup', endStroke);
cv.addEventListener('pointercancel', endStroke);

function undo() {
  while (myStrokeIds.length) {
    const sid = myStrokeIds.pop();
    const keys = Object.keys(strokes).filter((k) => strokes[k].s === sid);
    if (keys.length) {
      store.update(path('strokes'), Object.fromEntries(keys.map((k) => [k, null])));
      return;
    }
  }
}

// ====================== 繪製 UI ======================
function renderAll() {
  if (!roomCode) return;
  if (!game) return;
  if (game.status === 'lobby') { show('viewLobby'); renderLobby(); }
  else { if ($('#viewGame').hidden) show('viewGame'); renderGame(); }
}

function renderLobby() {
  $('#lobbyCode').textContent = roomCode;
  const list = present();
  $('#lobbyCount').textContent = `(${list.length})`;
  $('#lobbyPlayers').replaceChildren(
    ...list.map((p, i) =>
      el('li', {}, avatar(p, p.uid), el('span', { textContent: p.name + (p.uid === me.uid ? '（你）' : '') }),
        i === 0 ? el('span', { className: 'tag', textContent: '👑 房主' }) : null)),
  );
  const host = isHost();
  $('#setRounds').value = String(game.rounds);
  $('#setTime').value = String(game.drawTime);
  $('#setRounds').disabled = $('#setTime').disabled = !host;
  $('#btnStart').hidden = !host;
  $('#btnStart').disabled = list.length < 2;
  $('#lobbyWait').textContent = host
    ? (list.length < 2 ? '至少需要 2 位玩家，先邀請朋友吧！' : '人到齊了就按開始！')
    : `等待房主 ${list[0]?.name || ''} 開始遊戲…`;
}

function renderGame() {
  const g = game;
  const drawer = g.drawer === me.uid;
  const round = g.order ? Math.floor(g.turnIndex / g.order.length) + 1 : 1;
  $('#roundLabel').textContent = g.status === 'over' ? '遊戲結束' : `第 ${round}/${g.rounds} 輪`;

  const showTools = canDraw();
  $('#tools').hidden = !showTools;
  cv.classList.toggle('can-draw', showTools);
  if (!showTools) cur = null;
  if (g.status !== 'drawing') myStrokeIds = [];

  const guessed = (g.correct || {})[me.uid];
  const input = $('#guessInput');
  input.disabled = g.status === 'drawing' && (drawer || !!guessed);
  input.placeholder = g.status !== 'drawing' ? '聊天…'
    : drawer ? '你是畫家，不能猜喔 🎨'
    : guessed ? '你已經猜對了，等等其他人 ✅'
    : '輸入你的答案…';

  renderWordbar();
  renderOverlay();
  renderScores();
}

function renderWordbar() {
  const g = game, wb = $('#wordbar');
  if (!g) return;
  if (g.status === 'choosing') { wb.textContent = `${nameOf(g.drawer)} 正在選題目…`; return; }
  if (g.status === 'reveal' || g.status === 'over') { wb.textContent = g.word ? `答案：${g.word}` : ''; return; }
  if (g.status !== 'drawing') { wb.textContent = ''; return; }
  if (g.drawer === me.uid || (g.correct || {})[me.uid]) {
    wb.replaceChildren(g.drawer === me.uid ? '請畫出：' : '答案：', g.word, ' ', el('span', { className: 'cat', textContent: `(${g.cat})` }));
    return;
  }
  const chars = [...g.word];
  const masked = chars.map(() => '＿');
  const frac = (g.endsAt - store.now()) / (g.drawTime * 1000);
  if (chars.length >= 3 && frac < 0.4) { const i = g.turn % chars.length; masked[i] = chars[i]; }
  wb.replaceChildren(masked.join(' '), ' ', el('span', { className: 'cat', textContent: `${chars.length} 個字・${g.cat}` }));
}

function renderOverlay() {
  const g = game, ov = $('#overlay');
  ov.hidden = false;
  if (g.status === 'choosing') {
    if (g.drawer === me.uid) {
      ov.replaceChildren(
        el('h3', { textContent: '輪到你畫了！選一個題目' }),
        el('div', { className: 'choices' },
          ...g.choices.map((c, i) => {
            const b = el('button', { className: 'choice' }, c.w, el('small', { textContent: c.c }));
            b.onclick = () => chooseWord(i);
            return b;
          })),
        el('p', { className: 'small', textContent: '時間到會自動選第一個' }),
      );
    } else {
      ov.replaceChildren(el('div', { className: 'logo', textContent: '🤔' }), el('h3', { textContent: `${nameOf(g.drawer)} 正在選題目…` }));
    }
  } else if (g.status === 'reveal') {
    const got = Object.entries(g.correct || {}).sort((a, b) => b[1] - a[1]);
    ov.replaceChildren(
      el('div', { textContent: '答案是' }),
      el('div', { className: 'answer', textContent: g.word }),
      got.length
        ? el('ul', {},
            ...got.map(([uid, pts]) => el('li', {}, el('span', { textContent: `✅ ${nameOf(uid)}` }), el('b', { textContent: `+${pts}` }))),
            el('li', {}, el('span', { textContent: `🎨 ${nameOf(g.drawer)}（畫家）` }), el('b', { textContent: `+${g.drawerPts || 0}` })))
        : el('p', { textContent: '沒有人猜到 😢' }),
    );
  } else if (g.status === 'over') {
    const ranking = Object.entries(players).map(([uid, p]) => ({ uid, ...p })).sort((a, b) => b.score - a.score);
    const medal = ['🥇', '🥈', '🥉'];
    const kids = [
      el('h3', { textContent: '🏆 最終排名' }),
      el('ol', {}, ...ranking.map((p, i) =>
        el('li', {}, el('span', { textContent: `${medal[i] || `${i + 1}.`} ${p.name}` }), el('b', { textContent: `${p.score} 分` })))),
    ];
    if (isHost()) {
      const b = el('button', { className: 'btn btn-primary', textContent: '回大廳再玩一次' });
      b.onclick = backToLobby;
      kids.push(b);
    } else kids.push(el('p', { className: 'small', textContent: '等待房主開新局…' }));
    ov.replaceChildren(...kids);
  } else {
    ov.hidden = true;
  }
}

function renderScores() {
  if (!game) return;
  const g = game;
  const list = Object.entries(players).map(([uid, p]) => ({ uid, ...p })).sort((a, b) => b.score - a.score);
  $('#scoreStrip').replaceChildren(
    ...list.map((p) => {
      const li = el('li', {}, avatar(p, p.uid), el('span', { textContent: p.name }), el('b', { textContent: p.score }),
        p.uid === g.drawer && g.status !== 'over' ? '✏️' : null);
      li.classList.toggle('correct', !!(g.correct || {})[p.uid] && g.status !== 'over');
      li.classList.toggle('offline', !p.online);
      return li;
    }),
  );
}

function renderChat() {
  const box = $('#chat');
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  const msgs = Object.keys(chat).sort().slice(-80).map((k) => chat[k]);
  box.replaceChildren(
    ...msgs.map((m) => {
      if (m.kind === 'sys') return el('li', { className: 'sys', textContent: m.text });
      if (m.kind === 'correct') return el('li', { className: 'correct', textContent: `🎉 ${m.text}` });
      return el('li', {}, el('span', { className: 'name', textContent: m.name + '：' }), m.text);
    }),
  );
  if (nearBottom || msgs.length < 6) box.scrollTop = box.scrollHeight;
}

function updateTimer(now) {
  const g = game;
  const lab = $('#timerLabel'), fill = $('#timebarFill');
  if (!g?.endsAt || g.status === 'over' || g.status === 'lobby') {
    lab.textContent = ''; fill.style.width = '0'; return;
  }
  const total = g.status === 'drawing' ? g.drawTime * 1000 : g.status === 'choosing' ? CHOOSE_MS : REVEAL_MS;
  const remain = Math.max(0, g.endsAt - now);
  const low = g.status === 'drawing' && remain < 10000;
  lab.textContent = `${Math.ceil(remain / 1000)}s`;
  lab.classList.toggle('low', low);
  fill.style.width = `${(remain / total) * 100}%`;
  fill.classList.toggle('low', low);
}

// ====================== 綁定按鈕 ======================
function bindUI() {
  $('#btnCreate').onclick = createRoom;
  $('#joinForm').onsubmit = (e) => {
    e.preventDefault();
    const code = $('#joinCode').value.trim().toUpperCase();
    if (code.length === 4) joinRoom(code);
    else toast('請輸入 4 碼房間代碼');
  };
  $('#btnInvite').onclick = invite;
  $('#btnStart').onclick = startGame;
  $('#btnLeaveLobby').onclick = () => leaveRoom();
  $('#btnLeaveGame').onclick = () => { if (confirm('確定要離開遊戲嗎？')) leaveRoom(); };
  $('#setRounds').onchange = (e) => store.update(path('game'), { rounds: Number(e.target.value) });
  $('#setTime').onchange = (e) => store.update(path('game'), { drawTime: Number(e.target.value) });
  $('#guessForm').onsubmit = submitGuess;

  // 畫筆工具
  $('#colors').replaceChildren(
    ...COLORS.map((c) => {
      const b = el('button', { className: 'swatch', title: c });
      b.style.background = c;
      b.onclick = () => { tool.color = c; tool.eraser = false; syncTools(); };
      return b;
    }),
  );
  document.querySelectorAll('.tool[data-size]').forEach((b) => {
    b.onclick = () => { tool.size = SIZES[Number(b.dataset.size)]; tool.eraser = false; syncTools(); };
  });
  $('#btnEraser').onclick = () => { tool.eraser = !tool.eraser; syncTools(); };
  $('#btnUndo').onclick = undo;
  $('#btnClear').onclick = () => { if (canDraw()) store.remove(path('strokes')); };
  syncTools();
}

function syncTools() {
  document.querySelectorAll('.swatch').forEach((b, i) => b.classList.toggle('on', !tool.eraser && COLORS[i] === tool.color));
  document.querySelectorAll('.tool[data-size]').forEach((b) => b.classList.toggle('on', !tool.eraser && SIZES[Number(b.dataset.size)] === tool.size));
  $('#btnEraser').classList.toggle('on', tool.eraser);
}

function shuffle(a) {
  a = a.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
