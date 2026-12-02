// 極簡即時資料層：
//   - 有 Firebase 設定 → Firebase Realtime Database（多支手機即時同步）
//   - 沒有 → localStorage（單機測試：同一瀏覽器的多個分頁互相同步）
// 兩者提供相同的介面，遊戲程式不用管底層是哪一種。

const FB = 'https://www.gstatic.com/firebasejs/10.12.2/';

export async function createStore(firebaseConfig) {
  if (firebaseConfig && firebaseConfig.databaseURL) return createFirebaseStore(firebaseConfig);
  return createLocalStore();
}

async function createFirebaseStore(cfg) {
  const { initializeApp } = await import(FB + 'firebase-app.js');
  const d = await import(FB + 'firebase-database.js');
  const db = d.getDatabase(initializeApp(cfg));
  const r = (p) => d.ref(db, p);
  let offset = 0; // 和伺服器的時間差，讓每支手機的倒數計時一致
  d.onValue(r('.info/serverTimeOffset'), (s) => { offset = s.val() || 0; });
  return {
    mode: 'firebase',
    now: () => Date.now() + offset,
    get: async (p) => (await d.get(r(p))).val(),
    set: (p, v) => d.set(r(p), v),
    update: (p, v) => d.update(r(p), v),
    push: (p, v) => d.push(r(p), v).key,
    remove: (p) => d.remove(r(p)),
    on: (p, cb) => d.onValue(r(p), (s) => cb(s.val())),
    transaction: async (p, fn) => (await d.runTransaction(r(p), fn)).committed,
    onDisconnectSet: (p, v) => d.onDisconnect(r(p)).set(v),
  };
}

function createLocalStore() {
  const KEY = 'draw-guess-local-db';
  const clone = (v) => (v == null ? null : JSON.parse(JSON.stringify(v)));
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  const parts = (p) => p.split('/').filter(Boolean);
  const getAt = (t, p) => parts(p).reduce((o, k) => (o == null ? null : (o[k] ?? null)), t);
  const setAt = (t, p, v) => {
    const ks = parts(p);
    let o = t;
    for (const k of ks.slice(0, -1)) {
      if (typeof o[k] !== 'object' || o[k] === null) o[k] = {};
      o = o[k];
    }
    const last = ks[ks.length - 1];
    if (v === null || v === undefined) delete o[last];
    else o[last] = clone(v);
  };

  const listeners = new Set();
  let queued = false;
  const notify = () => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => { queued = false; const t = load(); for (const l of listeners) l.check(t); });
  };
  const save = (t) => { try { localStorage.setItem(KEY, JSON.stringify(t)); } catch {} notify(); };
  window.addEventListener('storage', (e) => { if (e.key === KEY) notify(); });

  let seq = 0;
  const pushKey = () =>
    Date.now().toString(36).padStart(9, '0') + (seq++ % 1679616).toString(36).padStart(4, '0') + Math.random().toString(36).slice(2, 6);

  return {
    mode: 'local',
    now: () => Date.now(),
    get: async (p) => clone(getAt(load(), p)),
    set: async (p, v) => { const t = load(); setAt(t, p, v); save(t); },
    update: async (p, obj) => { const t = load(); for (const [k, v] of Object.entries(obj)) setAt(t, `${p}/${k}`, v); save(t); },
    push: (p, v) => { const k = pushKey(); const t = load(); setAt(t, `${p}/${k}`, v); save(t); return k; },
    remove: async (p) => { const t = load(); setAt(t, p, null); save(t); },
    on: (p, cb) => {
      const l = {
        last: undefined,
        check(t) {
          const v = getAt(t, p);
          const s = JSON.stringify(v);
          if (s !== this.last) { this.last = s; cb(clone(v)); }
        },
      };
      listeners.add(l);
      setTimeout(() => l.check(load()));
      return () => listeners.delete(l);
    },
    transaction: async (p, fn) => {
      const t = load();
      const nv = fn(clone(getAt(t, p)));
      if (nv === undefined) return false;
      setAt(t, p, nv); save(t);
      return true;
    },
    onDisconnectSet: (p, v) => {
      window.addEventListener('pagehide', () => {
        const t = load(); setAt(t, p, v);
        try { localStorage.setItem(KEY, JSON.stringify(t)); } catch {}
      });
    },
  };
}
