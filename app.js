/* 信男藥局 私下訂單系統 — 前端（單頁，無框架） */
(function () {
  'use strict';
  const API = (window.APP_CONFIG && window.APP_CONFIG.API_URL) || '';
  const DEMO = !API;
  const root = document.getElementById('root');

  const S = {
    token: sessionStorage.getItem('token') || '',
    user: JSON.parse(sessionStorage.getItem('user') || 'null'),
    data: null, route: 'orders', filter: '全部', q: '', sel: null,
    remindTab: 'today', brand: '全部', draft: null, staffList: null, busy: false
  };

  /* ---------- 工具 ---------- */
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const n = v => { const x = Number(String(v == null ? '' : v).replace(/[,$\s]/g, '')); return isFinite(x) ? x : 0; };
  const money = v => (v === '' || v == null) ? '—' : Math.round(n(v)).toLocaleString('en-US');
  const money2 = v => (v === '' || v == null) ? '—' : n(v).toLocaleString('en-US', { maximumFractionDigits: 2 });
  const pct = v => (v === '' || v == null || !isFinite(v)) ? '—' : (v * 100).toFixed(1) + '%';
  // 注音／中文輸入組字中不要重畫畫面，組字結束後再補一次 input
  let IME = false;
  document.addEventListener('compositionstart', () => { IME = true; }, true);
  document.addEventListener('compositionend', e => { IME = false; setTimeout(() => { if (e.target && e.target.isConnected) e.target.dispatchEvent(new Event('input', { bubbles: true })); }, 0); }, true);
  const todayStr = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  const daysBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 864e5);
  const icon = {
    plus: '<path d="M12 5v14M5 12h14"/>',
    list: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 9h8M8 13h8M8 17h5"/>',
    truck: '<path d="M3 7h11v9H3zM14 10h4l3 3v3h-7"/><circle cx="7" cy="18" r="1.6"/><circle cx="17" cy="18" r="1.6"/>',
    bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
    tag: '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.4"/>',
    users: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c.8-3.2 3.3-4.8 6-4.8s5.2 1.6 6 4.8"/><path d="M16 5.2a3 3 0 0 1 0 5.6M18 15.5c1.5.7 2.6 2.2 3 4.5"/>',
    out: '<path d="M14 4h5v16h-5M10 8l-4 4 4 4M6 12h10"/>',
    book: '<path d="M6 3h12a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><circle cx="11.5" cy="10" r="2.6"/><path d="M7.5 17c.6-2 2.2-3 4-3s3.4 1 4 3"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>'
  };
  const svg = (k, s = 22) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icon[k]}</svg>`;

  function toast(msg) {
    const t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = msg;
    document.body.appendChild(t); setTimeout(() => t.remove(), 2600);
  }

  /* ---------- API ---------- */
  async function api(action, payload = {}) {
    if (DEMO) return demoApi(action, payload);
    const res = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action, token: S.token, ...payload }) });
    const j = await res.json();
    if (!j.ok) {
      if (j.code === 'AUTH') { logoutLocal(); throw new Error(j.error); }
      throw new Error(j.error || '發生錯誤');
    }
    if (j.boot) setData(j.boot);
    return j.data;
  }
  /** 寫入：請後端在同一次請求順便回傳最新資料（示範模式則重新讀取） */
  async function write(action, payload) {
    const before = S.data, r = await api(action, { ...payload, withBoot: true });
    if (S.data === before) await load();
    return r;
  }

  // 示範模式：在瀏覽器記憶體模擬後端
  const D = window.DEMO_DATA;
  function demoApi(action, p) {
    return new Promise((ok, fail) => setTimeout(() => {
      try {
        if (action === 'listStaff') return ok(D.staff);
        if (action === 'login') { if (!p.password) throw new Error('請輸入密碼'); return ok({ token: 'demo', user: { name: p.name, role: p.name === '示範管理者' ? '管理者' : '一般' } }); }
        if (action === 'bootstrap') return ok({ user: S.user, settings: D.settings, orders: D.orders, items: D.items, customers: D.customers, quotes: D.quotes, shipments: D.shipments, payments: D.payments, reminders: D.reminders, milk: D.milk, priceTable: D.priceTable, quoteDocs: D.quoteDocs || [], batches: D.batches || [], priceCols: D.priceCols || [], aliases: D.aliases, remindDaysBefore: 5, today: todayStr() });
        if (action === 'productIndex') return ok(D.products.map(x => [x.商品貨號, x.商品名稱, x.成本 != null ? x.成本 : (x.單位成本 || ''), x.品牌 || '', x.規格 || '']));
        if (action === 'searchProducts') { const k = p.keyword.toLowerCase(); return ok(D.products.filter(x => (x.商品名稱 + x.商品貨號).toLowerCase().includes(k))); }
        if (action === 'createOrder') {
          const o = p.order, ymd = (o.date || todayStr()).replace(/-/g, '');
          const seq = D.orders.filter(x => x.訂單編號.startsWith(ymd)).length + 1, no = ymd + '-' + String(seq).padStart(2, '0');
          let c = D.customers.find(x => x.客戶ID === o.customer.id);
          if (!c) { c = { 客戶ID: 'C' + String(D.customers.length + 1).padStart(4, '0'), 姓名: o.customer.name, 電話: o.customer.phone }; D.customers.push(c); }
          if (o.type === 'B2B') { if (o.customer.taxId) c.統編 = o.customer.taxId; if (o.customer.title) c.發票抬頭 = o.customer.title; }
          let goods = 0, cost = 0; o.items.forEach(i => { goods += n(i.qty) * n(i.price); cost += n(i.qty) * n(i.unitCost); });
          const total = goods - n(o.discount) + n(o.shipping);
          D.orders.unshift({ 訂單編號: no, 訂單日期: o.date || todayStr(), 類型: o.type, 統編: o.type === 'B2B' ? o.customer.taxId || '' : '', 發票抬頭: o.type === 'B2B' ? o.customer.title || '' : '', 來源: o.source, 客戶ID: c.客戶ID, 客戶: o.customer.name, 客戶電話: o.customer.phone, 收件人: o.recipient.name, 收件電話: o.recipient.phone, '收件地址/門市': o.recipient.address, 寄送方式: o.shippingMethod, 商品金額: goods, 折扣: n(o.discount), 運費: n(o.shipping), 訂單總額: total, 成本合計: cost, 毛利: goods - n(o.discount) - cost, 毛利率: goods ? (goods - n(o.discount) - cost) / (goods - n(o.discount)) : '', 付款方式: o.paymentMethod, 付款狀態: o.paid ? '已付款' : '待付款', 出貨狀態: '待出貨', 接單人: S.user.name });
          o.items.forEach((i, k) => D.items.push({ 明細ID: no + '-' + (k + 1), 訂單編號: no, 商品貨號: i.sku, 商品名稱: i.name, 數量: n(i.qty), 單價: n(i.price), 小計: n(i.qty) * n(i.price), 成本: n(i.qty) * n(i.unitCost), 贈品: i.gift ? '是' : '' }));
          o.items.filter(i => !i.gift && n(i.cans) > 0).forEach(i => {
            D.reminders.filter(r => r.客戶ID === c.客戶ID && /待聯繫|已聯繫|未出貨/.test(r.狀態)).forEach(r => { r.狀態 = '已回購'; });
            D.reminders.push({ 提醒ID: 'R' + String(D.reminders.length + 1).padStart(5, '0'), 訂單編號: no, 客戶ID: c.客戶ID, 客戶: o.customer.name, 電話: o.customer.phone, 商品: i.name, 總罐數: n(i.cans), 每日罐數: n(o.cansPerDay) || 1, 狀態: '未出貨' });
          });
          return ok({ orderNo: no, customerId: c.客戶ID, total });
        }
        if (action === 'updateOrder') { const o = D.orders.find(x => x.訂單編號 === p.orderNo); const q = p.order; let goods = 0; q.items.forEach(i => { goods += n(i.qty) * n(i.price); }); Object.assign(o, { 類型: q.type, 統編: q.type === 'B2B' ? q.customer.taxId || '' : '', 發票抬頭: q.type === 'B2B' ? q.customer.title || '' : '', 客戶: q.customer.name, 客戶電話: q.customer.phone, 收件人: q.recipient.name, '收件地址/門市': q.recipient.address, 商品金額: goods, 折扣: q.discount, 運費: q.shipping, 訂單總額: goods - n(q.discount) + n(q.shipping), 備註: q.note }); D.items = D.items.filter(i => i.訂單編號 !== p.orderNo).concat(q.items.map((i, k) => ({ 明細ID: p.orderNo + '-' + (k + 1), 訂單編號: p.orderNo, 商品貨號: i.sku, 商品名稱: i.name, 數量: i.qty, 單價: i.price, 小計: n(i.qty) * n(i.price), 成本: n(i.qty) * n(i.unitCost), 贈品: i.gift ? '是' : '' }))); return ok({ orderNo: p.orderNo }); }
        if (action === 'voidOrder') { const o = D.orders.find(x => x.訂單編號 === p.orderNo); o.作廢 = todayStr() + ' ' + S.user.name; return ok({ orderNo: p.orderNo }); }
        if (action === 'setPriceFields') { p.list.forEach(x => { const r = D.priceTable.find(y => y.品項ID === x.id); if (r) Object.assign(r, x.fields); }); return ok({ updated: p.list.length }); }
        if (action === 'setPriceCols') { D.priceCols = p.cols; return ok(p.cols); }
        if (action === 'addPriceColumn') { D.priceTable.forEach(r => r[p.name] = ''); return ok({ name: p.name }); }
        if (action === 'saveBatch') { D.batches = D.batches || []; const b = p.batch; D.batches.push({ 批次ID: 'B' + (D.batches.length + 1), 品項ID: b.itemId, 入庫日期: b.inDate, 效期: b.exp, 數量: b.qty, 備註: b.note }); return ok({}); }
        if (action === 'deleteBatch') { D.batches = (D.batches || []).filter(x => x.批次ID !== p.id); return ok({}); }
        if (action === 'saveQuoteDoc') { D.quoteDocs = D.quoteDocs || []; const d = p.doc, row = { 訂單編號: d.orderNo, 客戶: d.customer, 內容: JSON.stringify(d), 更新時間: todayStr(), 更新人: S.user.name }; const i = D.quoteDocs.findIndex(x => x.訂單編號 === d.orderNo); if (i >= 0) D.quoteDocs[i] = row; else D.quoteDocs.push(row); return ok(d); }
        if (action === 'markComplete') { const o = D.orders.find(x => x.訂單編號 === p.orderNo); o.出貨狀態 = '已完成'; D.shipments.filter(x => x.訂單編號 === p.orderNo).forEach(x => { x.貨況 = '已完成'; x.最後更新 = todayStr(); }); return ok({}); }
        if (action === 'shipOrder') {
          const o = D.orders.find(x => x.訂單編號 === p.shipment.orderNo); const date = p.shipment.date || todayStr();
          Object.assign(o, { 物流商: p.shipment.carrier, 物流單號: p.shipment.trackingNo, 出貨狀態: '已出貨' });
          D.shipments.push({ 出貨ID: 'S' + String(D.shipments.length + 1).padStart(4, '0'), 訂單編號: o.訂單編號, 出貨日期: date, 物流商: p.shipment.carrier, 物流單號: p.shipment.trackingNo });
          D.reminders.filter(r => r.訂單編號 === o.訂單編號 && r.狀態 === '未出貨').forEach(r => { const days = Math.floor(n(r.總罐數) / (n(r.每日罐數) || 1)); r.起算日 = date; r.預計喝完日 = addDays(date, days); r.提醒日 = addDays(r.預計喝完日, -5); r.狀態 = '待聯繫'; });
          return ok({});
        }
        if (action === 'markPaid') { D.orders.find(x => x.訂單編號 === p.payment.orderNo).付款狀態 = '已付款'; D.payments.push({ 訂單編號: p.payment.orderNo, 收款日期: todayStr() }); return ok({}); }
        if (action === 'updateReminder') {
          const r = D.reminders.find(x => x.提醒ID === p.reminder.id);
          if (p.reminder.status) r.狀態 = p.reminder.status;
          if (p.reminder.note !== undefined) r.備註 = p.reminder.note;
          if (p.reminder.cansPerDay) { r.每日罐數 = n(p.reminder.cansPerDay); if (r.起算日) { r.預計喝完日 = addDays(r.起算日, Math.floor(n(r.總罐數) / r.每日罐數)); r.提醒日 = addDays(r.預計喝完日, -5); } }
          r.處理人 = S.user.name; return ok({});
        }
        if (action === 'listStaffAdmin') return ok(D.staff.map(x => ({ 姓名: x, 角色: x === '示範管理者' ? '管理者' : '一般', 啟用: true })));
        if (action === 'addStaff') { D.staff.push(p.name); return ok({}); }
        if (['resetPassword', 'setStaffActive', 'changePassword', 'logout'].includes(action)) return ok({});
        throw new Error('示範模式不支援：' + action);
      } catch (e) { fail(e); }
    }, 150));
  }
  function addDays(s, k) { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + k); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }

  /* ---------- 登入 ---------- */
  async function renderLogin(err = '') {
    root.innerHTML = `${DEMO ? '<div class="demo-bar">示範模式：尚未連接資料庫，畫面中的資料都是遮蔽過的範例</div>' : ''}
      <div class="login-wrap"><form class="login" id="loginForm" autocomplete="off">
        <div class="logo">信</div>
        <div><h1 style="margin:0 0 4px;font-size:22px">私下訂單系統</h1><span class="sub">信男藥局 · 請選擇你的名字並輸入密碼</span></div>
        <fieldset style="border:0;padding:0;margin:0;display:flex;flex-direction:column;gap:8px"><legend class="sec-title" style="margin-bottom:8px">人員</legend><div class="names" id="names"><span class="sub">載入中…</span></div></fieldset>
        <label class="field"><span>密碼</span><input type="password" id="pw" autocomplete="current-password" required></label>
        <div class="err" id="err" role="alert">${esc(err)}</div>
        <button class="btn dark" type="submit" id="loginBtn" disabled>登入</button>
      </form></div>`;
    let picked = '';
    try {
      const names = await api('listStaff');
      const box = document.getElementById('names');
      box.innerHTML = names.length ? names.map(x => `<button type="button" data-name="${esc(x)}" aria-pressed="false">${esc(x)}</button>`).join('') : '<span class="sub">尚未建立人員，請管理者先在 Apps Script 執行 setStaffPassword</span>';
      box.onclick = e => {
        const b = e.target.closest('button[data-name]'); if (!b) return;
        picked = b.dataset.name;
        box.querySelectorAll('button').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); });
        document.getElementById('loginBtn').disabled = false; document.getElementById('pw').focus();
      };
    } catch (e) { document.getElementById('err').textContent = '無法連線：' + e.message; }
    document.getElementById('loginForm').onsubmit = async e => {
      e.preventDefault(); if (!picked) return;
      const btn = document.getElementById('loginBtn'); btn.disabled = true; btn.textContent = '登入中…';
      try {
        const r = await api('login', { name: picked, password: document.getElementById('pw').value });
        S.token = r.token; S.user = r.user;
        sessionStorage.setItem('token', r.token); sessionStorage.setItem('user', JSON.stringify(r.user));
        await load(); go(remindersDue().length ? 'reminders' : 'orders');
      } catch (err2) { document.getElementById('err').textContent = err2.message; btn.disabled = false; btn.textContent = '登入'; }
    };
  }
  function logoutLocal() { S.token = ''; S.user = null; S.data = null; sessionStorage.clear(); renderLogin('請重新登入'); }

  function setData(d) {
    // 已刪除（作廢）的訂單不顯示，資料仍留在試算表
    if (d && d.orders) { const gone = new Set(d.orders.filter(o => o.作廢).map(o => o.訂單編號)); if (gone.size) { d.orders = d.orders.filter(o => !gone.has(o.訂單編號)); d.items = (d.items || []).filter(i => !gone.has(i.訂單編號)); } }
    S.data = d; S.searchIdx = null;
    try { sessionStorage.setItem('boot', JSON.stringify(d)); } catch (e) { /* 空間不足就不暫存 */ }
  }
  async function load() { setData(await api('bootstrap')); }
  /** 重新整理時先用這個分頁上次的資料顯示，背景再更新 */
  function bootFromSession() { try { const b = sessionStorage.getItem('boot'); return b ? JSON.parse(b) : null; } catch (e) { return null; } }
  function refreshInBackground() {
    if (S.refreshing) return; S.refreshing = true;
    load().then(() => {
      S.refreshing = false;
      const a = document.activeElement, typing = a && /INPUT|TEXTAREA|SELECT/.test(a.tagName);
      if (!typing) render(); else if (S.route !== 'create') toast('資料已更新');
    }).catch(e => { S.refreshing = false; toast(e.message); });
  }

  /* ---------- 共用計算 ---------- */
  const orderItems = no => S.data.items.filter(i => i.訂單編號 === no);
  const statusTag = o => {
    if (o.付款狀態 === '待付款' && o.出貨狀態 === '待出貨') return '<span class="tag t-pay">待付款</span>';
    const m = { 待出貨: 't-wait', 已出貨: 't-ship', 配送中: 't-ship', 已取貨: 't-done', 已送達: 't-done', 已完成: 't-done' }[o.出貨狀態] || 't-done';
    return `<span class="tag ${m}">${esc(o.出貨狀態 || '—')}</span>`;
  };
  function remindersDue() {
    const t = todayStr();
    return (S.data.reminders || []).filter(r => r.狀態 === '待聯繫' && r.提醒日 && r.提醒日 <= t);
  }
  const milkRule = name => (S.data.milk || []).find(r => r.關鍵字 && String(name).includes(r.關鍵字));
  const pickKey = (row, re) => Object.keys(row).find(k => re.test(k));

  /* ---------- 版面 ---------- */
  function go(route, sel) { S.route = route; S.sel = sel || null; location.hash = route; render(); }

  function render() {
    if (!S.user) return renderLogin();
    if (!S.data) {
      const cached = bootFromSession();
      if (cached) { S.data = cached; refreshInBackground(); }
      else { root.innerHTML = '<div class="empty">載入中…</div>'; load().then(render).catch(e => toast(e.message)); return; }
    }
    if (!S.prodIdx && !S.prodIdxLoading) setTimeout(() => loadProdIdx(), 300);
    const due = remindersDue().length;
    const links = [
      ['create', 'plus', '建單'], ['orders', 'list', '訂單'], ['customers', 'book', '客戶名單'], ['ship', 'truck', '出貨'],
      ['reminders', 'bell', '奶水回購提醒', due], ['prices', 'tag', '成本報價表']
    ];
    if (S.user.role === '管理者') links.push(['staff', 'users', '人員管理']);
    root.innerHTML = `${DEMO ? '<div class="demo-bar">示範模式：尚未連接資料庫，資料只存在這個分頁，重新整理就會還原</div>' : ''}
      <div class="app">
        <nav class="nav" aria-label="主選單"><div class="logo">信</div>
          ${links.map(([r, ic, label, b]) => `<a href="#${r}" data-go="${r}" aria-label="${label}" title="${label}" class="${S.route === r ? 'on' : ''}" ${S.route === r ? 'aria-current="page"' : ''}>${svg(ic)}${b ? `<span class="badge num">${b}</span>` : ''}</a>`).join('')}
          <span class="spacer"></span>
          <a href="#account" data-go="account" aria-label="我的帳號：${esc(S.user.name)}" title="我的帳號" class="${S.route === 'account' ? 'on' : ''}">${svg('users')}</a>
          <a href="#" data-act="logout" aria-label="登出" title="登出">${svg('out')}</a>
          <span class="me">${esc(S.user.name)}</span>
        </nav>
        <main class="main" id="main"></main>
        <aside class="side" id="side" aria-label="詳情"></aside>
      </div>`;
    root.querySelector('.nav').onclick = e => {
      const a = e.target.closest('a'); if (!a) return; e.preventDefault();
      if (a.dataset.act === 'logout') { api('logout').catch(() => {}); logoutLocal(); return; }
      go(a.dataset.go);
    };
    ({ orders: viewOrders, customers: viewCustomers, create: viewCreate, ship: viewShip, reminders: viewReminders, prices: viewPrices, quote: viewQuote, staff: viewStaff, account: viewAccount }[S.route] || viewOrders)();
  }
  const $main = () => document.getElementById('main');
  const $side = () => document.getElementById('side');

  async function run(btn, fn) {
    if (S.busy) return; S.busy = true; const t = btn && btn.textContent; if (btn) { btn.disabled = true; btn.textContent = '處理中…'; }
    try { await fn(); } catch (e) { toast(e.message); if (btn) { btn.disabled = false; btn.textContent = t; } } finally { S.busy = false; }
  }

  /* ---------- 訂單總覽 ---------- */
  function viewOrders() {
    const all = S.data.orders.slice().sort((a, b) => String(b.訂單編號).localeCompare(String(a.訂單編號)));
    const F = {
      全部: () => true, 待付款: o => o.付款狀態 === '待付款', 待出貨: o => o.出貨狀態 === '待出貨',
      配送中: o => /已出貨|配送中/.test(o.出貨狀態), 已完成: o => /已完成|已取貨|已送達/.test(o.出貨狀態), B2B: o => o.類型 === 'B2B'
    };
    const q = S.q.trim().toLowerCase();
    const list = all.filter(F[S.filter]).filter(o => !q || [o.客戶, o.客戶電話, o.收件人, o.物流單號, o.訂單編號].join(' ').toLowerCase().includes(q));
    $main().innerHTML = `
      <header class="head"><h1>訂單</h1>
        <label class="search">${svg('search', 16)}<input type="search" id="q" placeholder="搜尋客戶、電話、物流單號" value="${esc(S.q)}" aria-label="搜尋訂單"></label></header>
      <div class="pills" role="group" aria-label="篩選">${Object.keys(F).map(k => `<button class="pill ${S.filter === k ? 'on' : ''}" data-f="${k}" aria-pressed="${S.filter === k}">${k} <span class="num">${all.filter(F[k]).length}</span></button>`).join('')}</div>
      <div class="list">${list.length ? list.map(o => {
        const its = orderItems(o.訂單編號), first = its[0];
        const desc = first ? `${esc(first.商品名稱)} × ${esc(first.數量)}${its.length > 1 ? ` 外 ${its.length - 1} 項` : ''}` : '—';
        return `<button class="row ${S.sel === o.訂單編號 ? 'on' : ''}" data-o="${esc(o.訂單編號)}">
          <span class="who"><b>${esc(o.客戶)}${o.類型 === 'B2B' ? ' <span style="font-size:11px;color:var(--accent)">B2B</span>' : ''}</b><span class="meta num">${esc(o.訂單編號)}</span></span>
          <span>${desc}</span><span class="amt num">$${money(o.訂單總額)}</span>${statusTag(o)}</button>`;
      }).join('') : '<div class="empty">沒有符合的訂單</div>'}</div>`;
    $main().querySelector('.pills').onclick = e => { const b = e.target.closest('[data-f]'); if (b) { S.filter = b.dataset.f; viewOrders(); } };
    $main().querySelector('.list').onclick = e => { const b = e.target.closest('[data-o]'); if (b) { S.sel = b.dataset.o; viewOrders(); } };
    const qi = document.getElementById('q'); qi.oninput = () => { if (IME) return; S.q = qi.value; const p = qi.selectionStart; viewOrders(); const n2 = document.getElementById('q'); n2.focus(); n2.setSelectionRange(p, p); };
    sideOrder(S.sel ? S.data.orders.find(o => o.訂單編號 === S.sel) : null);
  }

  function sideOrder(o) {
    const side = $side();
    if (!o) { side.innerHTML = ''; return; }
    const its = orderItems(o.訂單編號);
    const ships = S.data.shipments.filter(s => s.訂單編號 === o.訂單編號);
    const pays = S.data.payments.filter(p => p.訂單編號 === o.訂單編號);
    const ev = [];
    ships.forEach(s => ev.push([s.出貨日期, `已出貨（${s.物流商} ${s.物流單號 || ''}）`]));
    if (/已完成|已取貨|已送達/.test(o.出貨狀態)) ev.push([(ships.map(s => s.最後更新).filter(Boolean).sort().pop()) || '', o.出貨狀態]);
    pays.forEach(p => ev.push([p.收款日期, '已收款']));
    ev.push([o.訂單日期, '建單']);
    ev.sort((a, b) => String(b[0]).localeCompare(String(a[0])));
    const quotes = S.data.quotes.filter(q => q.客戶ID === o.客戶ID).slice(-5).reverse();
    const reminders = (S.data.reminders || []).filter(r => r.訂單編號 === o.訂單編號 && r.預計喝完日);
    side.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:flex-start">
        <div style="display:flex;flex-direction:column;gap:4px"><span class="sub num">${esc(o.訂單編號)} · ${esc(o.來源 || '')}</span><span style="font-size:20px;font-weight:700">${esc(o.客戶)}</span><span class="sub num">${esc(o.客戶電話 || '')}</span></div>
        <button class="close" data-act="close" aria-label="關閉">×</button></div>
      <div style="display:flex;flex-direction:column;gap:8px">
        ${its.map(i => `<div class="kv"><span style="color:var(--ink)">${esc(i.商品名稱)} × ${esc(i.數量)}${i.贈品 ? '（贈品）' : ''}</span><span class="num">${money(i.小計)}</span></div>`).join('')}
        <div class="kv" style="border-top:1px solid var(--bg);padding-top:10px"><b>訂單總額</b><b class="num">$${money(o.訂單總額)}</b></div>
        <div class="kv"><span>收件</span><span style="text-align:right">${esc(o.收件人 || '')} · ${esc(o['收件地址/門市'] || '')}</span></div>
        <div class="kv"><span>付款</span><span>${esc(o.付款方式 || '')} · ${esc(o.付款狀態 || '')}</span></div>
        ${o.統編 || o.發票抬頭 ? `<div class="kv"><span>統編</span><span class="num" style="text-align:right">${esc(String(o.統編 || ''))}${o.發票抬頭 ? ' · ' + esc(o.發票抬頭) : ''}</span></div>` : ''}
      </div>
      <div class="timeline"><div class="sec-title" style="margin-bottom:12px">貨況</div>
        ${ev.map(([d, t]) => `<div class="t"><div class="dot"><i></i><s></s></div><div class="body"><span>${esc(t)}</span><span class="sub num">${esc(String(d || '').slice(5))}</span></div></div>`).join('')}</div>
      ${reminders.length ? `<div class="box">${reminders.map(r => `<div class="kv"><span>奶水預計喝完</span><b class="num">${esc(r.預計喝完日)}</b></div>`).join('')}</div>` : ''}
      <div style="display:flex;flex-direction:column;gap:10px;border-top:1px solid var(--bg);padding-top:18px">
        <span class="sec-title">這位客人的報價紀錄</span>
        ${quotes.length ? quotes.map(q => `<div style="display:grid;grid-template-columns:1.6fr 1fr 1fr;gap:8px;font-size:13px"><span>${esc(q.商品名稱)}</span><span class="num" style="text-align:right;font-weight:600">${money(q.單價)}</span><span class="num sub" style="text-align:right">${esc(q.日期)}</span></div>`).join('') : '<span class="sub">尚無紀錄</span>'}
        <div class="box" style="flex-direction:row;justify-content:space-between;padding:12px 14px"><span>本單毛利</span><b class="num" style="color:var(--accent-ink)">${o.毛利 === '' ? '[成本待補]' : '$' + money(o.毛利) + '（' + pct(n(o.毛利率)) + '）'}</b></div>
      </div>
      <div class="btns">
        ${o.出貨狀態 === '待出貨' ? `<button class="btn" data-act="toShip">出貨</button>` : `<a class="btn" style="display:flex;align-items:center;justify-content:center;text-decoration:none;color:var(--ink)" href="${trackUrl(o)}" target="_blank" rel="noopener">查詢貨況</a>`}
        ${/已出貨|配送中/.test(o.出貨狀態) ? `<button class="btn" data-act="complete">標記已完成</button>` : ''}
        ${o.付款狀態 !== '已付款' ? `<button class="btn dark" data-act="paid">標記已收款</button>` : `<button class="btn dark" disabled>已收款</button>`}
      </div>
      <button class="btn soft" data-act="quote">${quoteDoc(o.訂單編號) ? '報價單（已修改過）· 編輯／匯出' : '報價單 · 編輯／匯出'}</button>
      <div class="btns"><button class="btn" data-act="edit">修改訂單</button>${S.user.role === '管理者' ? `<button class="btn danger" data-act="void">刪除訂單</button>` : ''}</div>`;
    side.onclick = e => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      if (b.dataset.act === 'close') { S.sel = null; viewOrders(); }
      if (b.dataset.act === 'toShip') go('ship', o.訂單編號);
      if (b.dataset.act === 'quote') go('quote', o.訂單編號);
      if (b.dataset.act === 'edit') {
        if (S.draft && !S.draft.editNo && S.draft.items.some(i => i.name) && !confirm('建單頁有一張還沒送出的草稿，修改訂單會取代它，確定？')) return;
        S.draft = draftFromOrder(o); go('create');
      }
      if (b.dataset.act === 'void') {
        const reason = prompt(`刪除訂單 ${o.訂單編號}（${o.客戶} $${money(o.訂單總額)}）\n\n刪除後網頁不再顯示，資料仍保留在試算表。\n請輸入刪除原因（可空白）：`);
        if (reason === null) return;
        run(b, async () => { await write('voidOrder', { orderNo: o.訂單編號, reason }); toast('已刪除訂單 ' + o.訂單編號); S.sel = null; render(); });
      }
      if (b.dataset.act === 'complete') run(b, async () => { await write('markComplete', { orderNo: o.訂單編號 }); toast('已標記完成：' + o.訂單編號); render(); });
      if (b.dataset.act === 'paid') run(b, async () => { await write('markPaid', { payment: { orderNo: o.訂單編號 } }); toast('已標記收款'); render(); });
    };
  }
  function trackUrl(o) {
    const c = o.物流商 || '';
    if (/新竹/.test(c)) return 'https://www.hct.com.tw/search/searchgoods_n.aspx';
    if (/郵/.test(c)) return 'https://postserv.post.gov.tw/pstmail/main_mail.html';
    if (/7-11|賣貨便/.test(c)) return 'https://eservice.7-11.com.tw/e-tracking/search.aspx';
    if (/全家|好賣/.test(c)) return 'https://fmec.famiport.com.tw/FP_Entrance/QueryBox';
    return '#';
  }

  /* ---------- 建單 ---------- */
  function newDraft() {
    return { type: '零售', source: (S.data.settings.來源 || ['LINE 私訊'])[0], date: todayStr(), customer: { id: '', name: '', phone: '', lineName: '', taxId: '', title: '' }, sameRecipient: true,
      recipient: { name: '', phone: '', address: '' }, shippingMethod: '7-11賣貨便', items: [blankItem()], discount: 0, shipping: 0,
      paymentMethod: '匯款', paid: false, last5: '', note: '', makeQuote: false, cansPerDay: 1 };
  }
  /** 把既有訂單轉成建單草稿（修改用） */
  function draftFromOrder(o) {
    const items = orderItems(o.訂單編號).map(i => {
      const qty = n(i.數量), rule = milkRule(i.商品名稱);
      return { sku: i.商品貨號 || '', name: i.商品名稱, spec: i.規格 || '', qty, price: i.單價 === '' ? '' : n(i.單價), unitCost: i.成本 === '' || !qty ? '' : Math.round(n(i.成本) / qty * 100) / 100,
        gift: !!i.贈品, cans: rule && !i.贈品 ? qty * n(rule.每箱罐數) : 0, autoCans: true, costSource: i.成本來源 || '', priceSource: '' };
    });
    const same = (o.收件人 || '') === (o.客戶 || '') && (o.收件電話 || '') === (o.客戶電話 || '');
    return { editNo: o.訂單編號, type: o.類型 || '零售', source: o.來源 || '', date: String(o.訂單日期 || todayStr()).slice(0, 10),
      customer: { id: o.客戶ID || '', name: o.客戶 || '', phone: o.客戶電話 || '', lineName: '', taxId: String(o.統編 || ''), title: o.發票抬頭 || '' }, sameRecipient: same,
      recipient: { name: o.收件人 || '', phone: o.收件電話 || '', address: o['收件地址/門市'] || '' }, shippingMethod: o.寄送方式 || '',
      items: items.length ? items : [blankItem()], discount: n(o.折扣), shipping: n(o.運費), paymentMethod: o.付款方式 || '匯款',
      paid: o.付款狀態 === '已付款', last5: o.匯款末五碼 || '', note: o.備註 || '', makeQuote: false, cansPerDay: 1 };
  }
  function blankItem() { return { sku: '', name: '', qty: 1, price: '', unitCost: '', gift: false, cans: 0, costSource: '', priceSource: '' }; }

  function viewCreate() {
    const d = S.draft || (S.draft = newDraft());
    loadProdIdx();
    const pastOrders = d.customer.id ? S.data.orders.filter(o => o.客戶ID === d.customer.id).length : 0;
    const set = S.data.settings;
    $main().innerHTML = `
      <header class="head"><div style="display:flex;flex-direction:column;gap:4px"><h1>${d.editNo ? '修改訂單' : '建單'}</h1><span class="sub">${d.editNo ? `訂單 ${esc(d.editNo)} · 訂單編號、出貨與收款紀錄不變，品項和金額會照這裡重算` : '手動建立 LINE、電話、批發訂單；確認後才寫入資料庫'}</span></div>
        <div class="pills" role="group" aria-label="訂單類型">${['零售', 'B2B'].map(t => `<button class="pill ${d.type === t ? 'on' : ''}" data-type="${t}" aria-pressed="${d.type === t}">${t === 'B2B' ? 'B2B 批發／機構' : '零售'}</button>`).join('')}</div></header>
      <div style="display:flex;flex-wrap:wrap;gap:14px">
        <div class="card" style="flex:1 1 300px;display:flex;flex-direction:column;gap:12px">
          <div style="display:flex;justify-content:space-between;align-items:center"><span class="sec-title">客戶</span>
            ${d.customer.id ? `<span class="tag t-ship">回購 · 第 ${pastOrders + 1} 次 · ${esc(d.customer.id)}</span> ` : (d.customer.name || d.customer.phone ? '<span class="tag t-wait">新客</span>' : '')}</div>
          <div class="grid2"><label class="field"><span>姓名</span><input data-k="customer.name" value="${esc(d.customer.name)}" placeholder="輸入姓名、電話或 LINE 名稱找舊客戶" autocomplete="off"></label>
            <label class="field"><span>電話</span><input data-k="customer.phone" inputmode="tel" value="${esc(d.customer.phone)}" autocomplete="off"></label></div>
          ${d.type === 'B2B' ? `<div class="grid2"><label class="field"><span>統編</span><input data-k="customer.taxId" value="${esc(d.customer.taxId || '')}" inputmode="numeric" maxlength="8" placeholder="8 位數字" autocomplete="off"></label>
            <label class="field"><span>發票抬頭</span><input data-k="customer.title" value="${esc(d.customer.title || '')}" placeholder="公司或機構全名" autocomplete="off"></label></div>` : ''}
          ${d.customer.id ? '<button class="btn" style="min-height:40px" data-act="unlinkCust">改為新客戶</button>' : ''}
          <div class="grid2"><label class="field"><span>來源</span><select data-k="source">${(set.來源 || ['LINE 官方帳號', 'LINE 私訊', '電話', '批發／機構']).map(x => `<option ${d.source === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label>
            <label class="field"><span>訂單日期</span><input type="date" data-k="date" value="${esc(d.date)}"></label></div>
        </div>
        <div class="card" style="flex:1 1 300px;display:flex;flex-direction:column;gap:12px">
          <span class="sec-title">收件與寄送</span>
          <label class="switch"><span>收件人同訂購人</span><input type="checkbox" data-k="sameRecipient" ${d.sameRecipient ? 'checked' : ''}></label>
          ${d.sameRecipient ? '' : `<div class="grid2"><label class="field"><span>收件人</span><input data-k="recipient.name" value="${esc(d.recipient.name)}"></label><label class="field"><span>收件電話</span><input data-k="recipient.phone" value="${esc(d.recipient.phone)}"></label></div>`}
          <label class="field"><span>寄送方式</span><select data-k="shippingMethod">${shipOptions(d.shippingMethod)}</select></label>
          <label class="field"><span>地址／取件門市</span><input data-k="recipient.address" value="${esc(d.recipient.address)}"></label>
        </div>
      </div>
      ${d.customer.id ? custHistoryCard(d.customer.id) : ''}
      <div class="list" style="padding:12px;position:relative">
        <table class="items"><thead><tr><th style="width:34%">品項</th><th>數量</th><th>單價</th><th>小計</th><th>成本/單位</th><th>奶水罐數</th><th>贈品</th><th></th></tr></thead>
        <tbody>${d.items.map((it, i) => `<tr>
          <td><input data-i="${i}" data-f="name" value="${esc(it.name)}" placeholder="輸入品名或貨號搜尋" aria-label="品項 ${i + 1}">${it.priceSource || it.costSource ? `<div class="sub" style="font-size:11px;margin-top:3px;color:var(--accent)">${esc([it.priceSource, it.costSource].filter(Boolean).join(' · '))}</div>` : ''}</td>
          <td><input class="num" data-i="${i}" data-f="qty" inputmode="numeric" value="${esc(it.qty)}" aria-label="數量"></td>
          <td><input class="num" data-i="${i}" data-f="price" inputmode="decimal" value="${esc(it.price)}" aria-label="單價"></td>
          <td class="num" style="text-align:right;font-weight:600">${money(n(it.qty) * n(it.price))}</td>
          <td><input class="num" data-i="${i}" data-f="unitCost" inputmode="decimal" value="${esc(it.unitCost)}" aria-label="單位成本"></td>
          <td><input class="num" data-i="${i}" data-f="cans" inputmode="numeric" value="${it.cans ? esc(it.cans) : ''}" placeholder="非奶水" aria-label="奶水總罐數"></td>
          <td style="text-align:center"><input type="checkbox" data-i="${i}" data-f="gift" ${it.gift ? 'checked' : ''} aria-label="贈品" style="width:20px;height:20px;accent-color:var(--accent)"></td>
          <td><button class="del" data-del="${i}" aria-label="刪除品項">×</button></td></tr>`).join('')}</tbody></table>
        <button class="btn soft" style="align-self:flex-start;margin:6px" data-act="addItem">＋ 新增品項</button>
        <div id="sug" class="suggest" hidden></div>
      </div>`;
    sideCreate();
    bindCreate();
  }

  function draftTotals(d) {
    let goods = 0, cost = 0, missing = 0;
    d.items.forEach(i => { goods += n(i.qty) * n(i.price); cost += n(i.qty) * n(i.unitCost); if (i.name && i.unitCost === '') missing++; });
    const net = goods - n(d.discount); const profit = net - cost;
    return { goods, cost, total: net + n(d.shipping), profit, rate: net ? profit / net : NaN, missing };
  }

  function sideCreate() {
    const d = S.draft, t = draftTotals(d), set = S.data.settings;
    const milkItems = d.items.filter(i => n(i.cans) > 0 && !i.gift);
    const warns = [];
    if (!d.customer.name) warns.push('請填客戶姓名');
    if (!d.items.some(i => i.name)) warns.push('至少要有一個品項');
    if (t.missing) warns.push(`${t.missing} 個品項沒有成本，毛利會偏高`);
    const noPrice = d.items.filter(i => i.name && !i.gift && i.price === '').length;
    if (noPrice) warns.push(`${noPrice} 個品項還沒填單價`);
    $side().innerHTML = `
      <div style="display:flex;flex-direction:column;gap:4px"><span class="sub">新訂單 · ${esc(d.type)}</span><span style="font-size:20px;font-weight:700">建單預覽</span></div>
      <div style="display:flex;flex-direction:column;gap:12px">
        <div class="kv"><span>商品金額</span><b class="num">${money(t.goods)}</b></div>
        <label class="kv" style="align-items:center"><span>折扣</span><input class="num" data-k="discount" inputmode="decimal" value="${esc(d.discount)}" style="width:110px;min-height:40px;border:0;border-radius:12px;background:var(--bg);text-align:right;padding:0 10px"></label>
        <label class="kv" style="align-items:center"><span>運費</span><input class="num" data-k="shipping" inputmode="decimal" value="${esc(d.shipping)}" style="width:110px;min-height:40px;border:0;border-radius:12px;background:var(--bg);text-align:right;padding:0 10px"></label>
        <div class="kv" style="border-top:1px solid var(--bg);padding-top:12px"><b>訂單總額</b><b class="num" style="font-size:20px">$${money(t.total)}</b></div>
      </div>
      <div class="box"><div class="kv"><span>成本合計</span><span class="num">${money(t.cost)}</span></div>
        <div class="kv"><span>毛利</span><b class="num" style="color:var(--accent-ink)">${money(t.profit)}</b></div>
        <div class="kv"><span>毛利率</span><b class="num" style="color:var(--accent-ink)">${pct(t.rate)}</b></div></div>
      ${milkItems.length ? `<div class="box" style="background:var(--s-wait-bg)"><span class="sec-title" style="color:var(--s-wait)">奶水回購提醒</span>
        <label class="kv" style="align-items:center"><span>客人每天喝幾罐</span><input class="num" data-k="cansPerDay" inputmode="decimal" value="${esc(d.cansPerDay)}" style="width:80px;min-height:40px;border:0;border-radius:12px;background:#fff;text-align:right;padding:0 10px"></label>
        <span style="font-size:13px;color:var(--s-wait)">共 ${milkItems.reduce((a, i) => a + n(i.cans), 0)} 罐，約可喝 ${Math.floor(milkItems.reduce((a, i) => a + n(i.cans), 0) / (n(d.cansPerDay) || 1))} 天；出貨後開始計算，喝完前 ${S.data.remindDaysBefore || 5} 天提醒</span></div>` : ''}
      <div style="display:flex;flex-direction:column;gap:10px">
        <label class="field"><span>付款方式</span><select data-k="paymentMethod">${(set.付款方式 || ['匯款', '貨到付款', '取貨付款', '月結']).map(x => `<option ${d.paymentMethod === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label>
        ${d.paymentMethod === '匯款' ? `<label class="field"><span>匯款末五碼</span><input class="num" data-k="last5" maxlength="5" inputmode="numeric" value="${esc(d.last5)}"></label>` : ''}
        <label class="switch"><span>已收到款項</span><input type="checkbox" data-k="paid" ${d.paid ? 'checked' : ''}></label>
        <label class="switch"><span style="display:flex;flex-direction:column;gap:2px"><b>產生客戶報價單</b><span class="sub" style="font-size:12px">隱藏成本與毛利，可另存 PDF</span></span><input type="checkbox" role="switch" data-k="makeQuote" ${d.makeQuote ? 'checked' : ''}></label>
        <label class="field"><span>備註</span><textarea data-k="note">${esc(d.note)}</textarea></label>
      </div>
      ${warns.length ? `<div class="warnbox"><b>建單前請確認</b><br>${warns.map(esc).join('<br>')}</div>` : ''}
      <div class="btns"><button class="btn" data-act="reset">${d.editNo ? '取消修改' : '清空'}</button><button class="btn dark" data-act="submit" ${!d.customer.name || !d.items.some(i => i.name) ? 'disabled' : ''}>${d.editNo ? '儲存修改' : '確認建單'}</button></div>`;
  }

  function setPath(obj, path, val) { const ks = path.split('.'); let o = obj; ks.slice(0, -1).forEach(k => { o = o[k]; }); o[ks[ks.length - 1]] = val; }

  function bindCreate() {
    const d = S.draft;
    const rerender = (focusSel) => {
      const a = document.activeElement, sel = focusSel || (a && (a.dataset.k ? `[data-k="${a.dataset.k}"]` : a.dataset.f ? `[data-i="${a.dataset.i}"][data-f="${a.dataset.f}"]` : null));
      const pos = a && a.selectionStart; viewCreate();
      if (sel) { const el = document.querySelector(sel); if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch (e) { } } }
    };
    const onField = e => {
      const el = e.target;
      if (el.dataset.k) {
        const v = el.type === 'checkbox' ? el.checked : el.value; setPath(d, el.dataset.k, v);
        if (el.dataset.k === 'customer.name' || el.dataset.k === 'customer.phone') { if (d.customer.id && e.type === 'input') { /* 已綁定舊客戶時只改顯示 */ } }
        if (el.dataset.k === 'customer.taxId' || el.dataset.k === 'customer.title') return;
        if (e.type === 'input' && (el.dataset.k === 'customer.name' || el.dataset.k === 'customer.phone')) {
          // 打字時不重畫整頁（避免注音輸入被打斷），只更新新客標籤、右側預覽與下拉選單
          const tag = el.closest('.card').querySelector('.tag.t-wait, .tag.t-ship');
          if (!d.customer.id) { const has = d.customer.name || d.customer.phone; if (tag && !has) tag.remove(); else if (!tag && has) el.closest('.card').querySelector('.sec-title').insertAdjacentHTML('afterend', '<span class="tag t-wait">新客</span>'); }
          sideCreate(); custSuggest(el); return;
        }
        if (el.type === 'checkbox' || el.tagName === 'SELECT' || e.type === 'input') { if (IME && e.type === 'input') return; rerender(); }
      } else if (el.dataset.f) {
        const it = d.items[+el.dataset.i], f = el.dataset.f;
        it[f] = el.type === 'checkbox' ? el.checked : el.value;
        if (f === 'gift' && it.gift) it.price = 0;
        if (f === 'qty') { const r = milkRule(it.name); if (r && it.autoCans) it.cans = n(it.qty) * n(r.每箱罐數); }
        if (f === 'cans') it.autoCans = false;
        if (f === 'name') { suggest(el, +el.dataset.i); sideCreate(); return; }
        if (el.type === 'checkbox') return rerender();
        // 數字欄：只更新小計與右側，避免打字時跳動
        const tr = el.closest('tr'); tr.children[3].textContent = money(n(it.qty) * n(it.price));
        if (f === 'qty') { const c = tr.querySelector('[data-f="cans"]'); c.value = it.cans || ''; }
        sideCreate();
      }
    };
    const main = $main(), side = $side();
    main.oninput = onField; main.onchange = e => { if (e.target.tagName === 'SELECT' || e.target.type === 'checkbox' || e.target.type === 'date') onField(e); };
    side.oninput = e => { if (IME) return; const el = e.target; if (!el.dataset.k || el.type === 'checkbox' || el.tagName === 'SELECT') return; setPath(d, el.dataset.k, el.value); const sel = `[data-k="${el.dataset.k}"]`, pos = el.selectionStart; sideCreate(); const x = $side().querySelector(sel); if (x) { x.focus(); try { x.setSelectionRange(pos, pos); } catch (e2) { } } };
    side.onchange = e => { const el = e.target; if (el.dataset.k && (el.type === 'checkbox' || el.tagName === 'SELECT')) { setPath(d, el.dataset.k, el.type === 'checkbox' ? el.checked : el.value); sideCreate(); } };
    main.onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.type) { d.type = b.dataset.type; viewCreate(); }
      if (b.dataset.cust) pickCustomer(b.dataset.cust);
      if (b.dataset.addPast != null) { addPastItems([+b.dataset.addPast]); }
      if (b.dataset.act === 'addAllPast') { addPastItems(null); }
      if (b.dataset.useRcpt != null) { useRecipient(custRecipients(d.customer.id)[+b.dataset.useRcpt]); viewCreate(); }
      if (b.dataset.act === 'unlinkCust') { d.customer.id = ''; viewCreate(); }
      if (b.dataset.act === 'addItem') { d.items.push(blankItem()); rerender(`[data-i="${d.items.length - 1}"][data-f="name"]`); }
      if (b.dataset.del != null) { d.items.splice(+b.dataset.del, 1); if (!d.items.length) d.items.push(blankItem()); viewCreate(); }
    };
    side.onclick = e => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      if (b.dataset.act === 'reset') { if (d.editNo) { if (confirm('放棄這次修改？')) { const no = d.editNo; S.draft = null; go('orders', no); } return; } if (confirm('確定清空這張草稿？')) { S.draft = null; viewCreate(); } }
      if (b.dataset.act === 'submit') run(b, submitOrder);
    };
  }

  function pickCustomer(id) {
    const d = S.draft, c = S.data.customers.find(x => x.客戶ID === id); if (!c) return;
    d.customer = { id: c.客戶ID, name: c.姓名, phone: c.電話, lineName: c.LINE名稱 || '', taxId: String(c.統編 || ''), title: c.發票抬頭 || '' };
    const last = S.data.reminders.filter(r => r.客戶ID === c.客戶ID && n(r.每日罐數)).pop(); if (last) d.cansPerDay = n(last.每日罐數);
    const rc = custRecipients(c.客戶ID)[0]; if (rc) useRecipient(rc);
    d.items.forEach(it => applyLastPrice(it)); viewCreate();
  }
  const SHIP_METHODS = ['7-11賣貨便', '全家好賣+', '全家店到店', '新竹物流', '宅配', '郵寄', '自取'];
  function shipOptions(cur) { const l = SHIP_METHODS.slice(); if (cur && !l.includes(cur)) l.unshift(cur); return l.map(x => `<option ${cur === x ? 'selected' : ''}>${esc(x)}</option>`).join(''); }
  const custOrders = id => S.data.orders.filter(o => o.客戶ID === id).sort((a, b) => String(b.訂單日期 + b.訂單編號).localeCompare(String(a.訂單日期 + a.訂單編號)));
  /** 這位客人用過的寄件資料（新到舊、不重複） */
  function custRecipients(id) {
    const seen = {}, out = [];
    custOrders(id).forEach(o => {
      const r = { name: o.收件人 || o.客戶 || '', phone: o.收件電話 || o.客戶電話 || '', address: o['收件地址/門市'] || '', method: o.寄送方式 || '', date: o.訂單日期 };
      const key = [r.name, r.phone, r.address, r.method].join('|'); if (!r.address && !r.method) return;
      if (!seen[key]) { seen[key] = 1; out.push(r); }
    });
    return out;
  }
  function useRecipient(r) {
    const d = S.draft; if (!r) return;
    const same = (!r.name || r.name === d.customer.name) && (!r.phone || String(r.phone).replace(/\D/g, '') === String(d.customer.phone).replace(/\D/g, ''));
    d.sameRecipient = same; d.recipient = { name: r.name, phone: r.phone, address: r.address };
    if (r.method) d.shippingMethod = r.method;
  }
  /** 最近一次訂單的品項（同時列出近 5 張訂單常買的） */
  function custPastItems(id) {
    const os = custOrders(id); if (!os.length) return { last: null, items: [] };
    const last = os[0];
    const items = S.data.items.filter(i => i.訂單編號 === last.訂單編號);
    return { last, items, others: os.slice(1, 5) };
  }
  function custHistoryCard(id) {
    const d = S.draft, { last, items, others } = custPastItems(id), rcs = custRecipients(id);
    if (!last) return '<div class="card sub">這位客人還沒有訂單紀錄</div>';
    const inDraft = it => d.items.some(x => x.name && (x.name === it.商品名稱 || (it.商品貨號 && x.sku === it.商品貨號)));
    return `<div class="card" style="display:flex;flex-direction:column;gap:10px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap"><span class="sec-title">上次購買 <span class="sub" style="font-weight:400">${esc(last.訂單日期)} · ${esc(last.訂單編號)} · 共 ${money(last.訂單總額 || last.商品金額)}</span></span>
        ${items.length ? '<button class="btn soft" data-act="addAllPast">＋ 全部加入這張單</button>' : ''}</div>
      ${items.length ? `<div class="past">${items.map((it, j) => `<div class="past-row"><span><b>${esc(it.商品名稱)}</b>${it.規格 ? ` <span class="sub">${esc(it.規格)}</span>` : ''}${it.贈品 === '是' ? ' <span class="tag t-wait">贈品</span>' : ''}</span><span class="num sub">× ${esc(it.數量)}</span><span class="num">${money(it.單價)}</span>${inDraft(it) ? '<span class="sub">已加入</span>' : `<button class="btn soft sm" data-add-past="${j}">＋ 加入</button>`}</div>`).join('')}</div>` : '<span class="sub">這張訂單沒有明細資料</span>'}
      ${others.length ? `<details><summary class="sub">更早的訂單（${others.length}）</summary>${others.map(o => `<div class="sub" style="padding:4px 0">${esc(o.訂單日期)} · ${esc(S.data.items.filter(i => i.訂單編號 === o.訂單編號).map(i => i.商品名稱 + '×' + i.數量).join('、') || '—')}</div>`).join('')}</details>` : ''}
      ${rcs.length > 1 ? `<div style="display:flex;flex-direction:column;gap:6px"><span class="sub">已帶入最近一次的寄件資料；也可以改用以前的：</span><div style="display:flex;flex-wrap:wrap;gap:6px">${rcs.slice(0, 5).map((r, j) => `<button class="btn soft sm" data-use-rcpt="${j}" style="text-align:left">${esc(r.method)}｜${esc(r.name)}｜${esc(r.address || '—')}</button>`).join('')}</div></div>` : rcs.length ? '<span class="sub">已帶入最近一次的寄件資料，有變動請直接修改右邊欄位</span>' : ''}
    </div>`;
  }
  function addPastItems(idxs) {
    const d = S.draft, { items } = custPastItems(d.customer.id);
    const pick = idxs ? idxs.map(i => items[i]) : items;
    pick.forEach(src => {
      if (!src || d.items.some(x => x.name && (x.name === src.商品名稱 || (src.商品貨號 && x.sku === src.商品貨號)))) return;
      const it = blankItem(); const q = n(src.數量) || 1;
      Object.assign(it, { sku: src.商品貨號 || '', name: src.商品名稱, qty: q, price: n(src.單價), priceSource: '上次購買', gift: src.贈品 === '是' });
      if (src.成本 !== '' && src.成本 != null) { it.unitCost = Math.round(n(src.成本) / q * 100) / 100; it.costSource = '成本：上次訂單'; }
      applyLastPrice(it);
      const rule = milkRule(it.name); if (rule && !it.gift) { it.cans = q * n(rule.每箱罐數); it.autoCans = true; }
      const blank = d.items.findIndex(x => !x.name); if (blank >= 0) d.items[blank] = it; else d.items.push(it);
    });
    viewCreate();
  }
  /** 客戶姓名／電話欄的下拉選單：比對姓名、LINE 名稱、電話數字 */
  function custSuggest(input) {
    const box = document.getElementById('sug'), d = S.draft;
    const k = input.value.trim();
    if (!k || d.customer.id) { box.hidden = true; return; }
    const kn = norm(k), kd = k.replace(/\D/g, '');
    const stats = {}; S.data.orders.forEach(o => { const s0 = stats[o.客戶ID] || (stats[o.客戶ID] = { cnt: 0, last: '' }); s0.cnt++; if (String(o.訂單日期) > s0.last) s0.last = String(o.訂單日期); });
    const hits = S.data.customers.map(c => {
      const nm = norm(c.姓名), ln = norm(c.LINE名稱), ph = String(c.電話 || '').replace(/\D/g, '');
      let sc = -1;
      if (nm.startsWith(kn) || ln.startsWith(kn)) sc = 0; else if (nm.includes(kn) || ln.includes(kn)) sc = 1;
      else if (kd.length >= 3 && ph.includes(kd)) sc = ph.endsWith(kd) || ph.startsWith(kd) ? 0 : 1;
      return [sc, c];
    }).filter(x => x[0] >= 0)
      .sort((a, b) => a[0] - b[0] || ((stats[b[1].客戶ID] || {}).last || '').localeCompare((stats[a[1].客戶ID] || {}).last || ''))
      .slice(0, 30).map(x => x[1]);
    if (!hits.length) { box.innerHTML = `<div class="sug-note">沒有相符的舊客戶，建單時會建立為新客戶</div>`; box.hidden = false; placeSug(box, input); input.onblur = () => setTimeout(() => { box.hidden = true; }, 150); return; }
    box.innerHTML = hits.map((c, j) => { const st = stats[c.客戶ID] || { cnt: 0, last: '' };
      return `<button type="button" data-h="${j}" class="${j === 0 ? 'on' : ''}"><span class="sug-l"><b>${hilite(c.姓名, k)}${c.LINE名稱 && c.LINE名稱 !== c.姓名 ? ` <span class="sub">（LINE：${hilite(c.LINE名稱, k)}）</span>` : ''}</b><span class="sub num">${hilite(c.電話, kd.length >= 3 ? kd : k)} · ${esc(c.客戶ID)}${c.類型 ? ' · ' + esc(c.類型) : ''}</span></span><span class="sug-r"><span>${st.cnt ? '訂過 ' + st.cnt + ' 次' : '尚無訂單'}</span>${st.last ? `<span class="sub">最近 ${esc(st.last)}</span>` : ''}</span></button>`; }).join('');
    box.hidden = false; placeSug(box, input);
    let cur = 0;
    const mark = j => { const bs = box.querySelectorAll('[data-h]'); bs.forEach(x => x.classList.remove('on')); cur = (j + bs.length) % bs.length; bs[cur].classList.add('on'); bs[cur].scrollIntoView({ block: 'nearest' }); };
    box.onmousedown = e => { const b = e.target.closest('[data-h]'); if (!b) return; e.preventDefault(); box.hidden = true; pickCustomer(hits[+b.dataset.h].客戶ID); };
    input.onkeydown = e => {
      if (box.hidden) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); mark(cur + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); mark(cur - 1); }
      else if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); box.hidden = true; pickCustomer(hits[cur].客戶ID); }
      else if (e.key === 'Escape') { box.hidden = true; }
    };
    input.onblur = () => setTimeout(() => { box.hidden = true; }, 150);
  }

  function applyLastPrice(it) {
    const d = S.draft; if (!it.name || !d.customer.id) return;
    const q = S.data.quotes.filter(x => x.客戶ID === d.customer.id && ((it.sku && x.商品貨號 === it.sku) || x.商品名稱 === it.name)).pop();
    if (q) { it.price = n(q.單價); it.priceSource = '上次報價 ' + String(q.日期).slice(5); }
  }

  let sugTimer;
  /** 下拉選單固定在視窗上（不被表格外框裁切）；下方空間不足時往上展開 */
  function placeSug(box, input) {
    const r = input.getBoundingClientRect(), gap = 4, margin = 12;
    const below = window.innerHeight - r.bottom - gap - margin, above = r.top - gap - margin;
    const up = below < 200 && above > below;
    const h = Math.max(140, Math.min(360, up ? above : below));
    box.style.maxHeight = h + 'px';
    box.style.width = Math.max(r.width, 420) + 'px';
    box.style.left = Math.max(margin, Math.min(r.left, window.innerWidth - Math.max(r.width, 420) - margin)) + 'px';
    box.style.top = up ? Math.max(margin, r.top - gap - Math.min(h, box.scrollHeight)) + 'px' : (r.bottom + gap) + 'px';
  }
  window.addEventListener('scroll', e => { const b = document.getElementById('sug'); if (b && !b.hidden && e.target !== b) b.hidden = true; }, true);
  window.addEventListener('resize', () => { const b = document.getElementById('sug'); if (b) b.hidden = true; });
  /* ---------- 品項搜尋：報價表＋商品別名＋商品主檔，全部在瀏覽器即時比對 ---------- */
  // 全形轉半形、轉小寫、去空白與符號，讓「金補體 100」「金補體素(鉻100)」都比得到
  const norm = v => String(v == null ? '' : v).replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .toLowerCase().replace(/[\s　()（）\[\]【】「」.,，。、\-_/+*:：;；'"·]/g, '');
  async function loadProdIdx() {
    if (S.prodIdx || S.prodIdxLoading) return S.prodIdxLoading;
    S.prodIdxLoading = (async () => {
      let rows = [];
      try { rows = await api('productIndex'); }
      catch (e) { try { rows = (await api('searchProducts', { keyword: '' })) || []; } catch (e2) { rows = []; } }
      S.prodIdx = rows.map(r => Array.isArray(r) ? r : [r.商品貨號 || '', r.商品名稱 || r.品名 || '', r.成本 || '', r.品牌 || '', r.規格 || '']);
      S.prodIdxLoading = null; S.searchIdx = null;
    })();
    return S.prodIdxLoading;
  }
  function buildSearchIdx() {
    if (S.searchIdx && S.searchIdx.v === S.data) return S.searchIdx.list;
    const list = [], bySku = {};
    const add = (h, rank) => {
      const key = (h.sku ? 'S' + h.sku : 'N' + norm(h.name)) + '|' + norm(h.name);
      const old = bySku[key];
      if (old) { if (old.cost === '' && h.cost !== '') old.cost = h.cost; if (!old.price && h.price) old.price = h.price; if (h.alias) old.text += ' ' + norm(h.alias); return; }
      h.rank = rank; h.text = norm([h.name, h.sku, h.brand, h.spec, h.alias].join(' ')); h.nn = norm(h.name);
      bySku[key] = h; list.push(h);
    };
    (S.data.priceTable || []).forEach(p => add({ name: pName(p), sku: p.對應蝦皮貨號 || '', cost: pCost(p), price: pPrice(p), brand: p.品牌 || '', spec: p.組合 || '', src: '報價表' }, 0));
    const master = {}; (S.prodIdx || []).forEach(r => { master[r[0]] = r; });
    (S.data.aliases || []).forEach(a => {
      const m = master[a.商品貨號] || [];
      add({ name: a.常用名稱 || m[1] || '', alias: m[1] || '', sku: a.商品貨號 || '', cost: m[2] != null ? m[2] : '', price: '', brand: m[3] || '', spec: '', src: '常用名稱' }, 1);
    });
    (S.prodIdx || []).forEach(r => add({ name: r[1] || r[0], sku: r[0], cost: r[2] == null ? '' : r[2], price: '', brand: r[3] || '', spec: r[4] || '', src: '商品主檔' }, 2));
    S.searchIdx = { v: S.data, list };
    return list;
  }
  function searchItems(k) {
    const words = k.split(/\s+/).map(norm).filter(Boolean); if (!words.length) return [];
    const whole = norm(k), out = [];
    for (const h of buildSearchIdx()) {
      if (!words.every(w => h.text.includes(w))) continue;
      const score = h.rank * 10 + (h.nn.startsWith(whole) ? 0 : h.nn.includes(whole) ? 2 : 4) + Math.min(h.nn.length, 60) / 100;
      out.push([score, h]);
    }
    const all = out.sort((x, y) => x[0] - y[0]).map(x => x[1]);
    const res = all.slice(0, 300); res.total = all.length; return res;
  }
  function hilite(text, k) {
    const t = String(text || ''); const ws = k.split(/\s+/).filter(Boolean).sort((a, b) => b.length - a.length);
    if (!ws.length) return esc(t);
    const re = new RegExp('(' + ws.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'gi');
    return t.split(re).map((part, i) => i % 2 ? '<mark>' + esc(part) + '</mark>' : esc(part)).join('');
  }
  function suggest(input, idx) {
    clearTimeout(sugTimer);
    const box = document.getElementById('sug'); const k = input.value.trim();
    if (!k) { box.hidden = true; return; }
    if (!S.prodIdx) loadProdIdx().then(() => { if (document.activeElement === input && input.value.trim()) suggest(input, idx); });
    sugTimer = setTimeout(() => {
      const hits = searchItems(k);
      if (document.activeElement !== input) return;
      const loading = !S.prodIdx ? '<div class="sug-note">商品主檔載入中，完整結果稍後出現…</div>' : '';
      if (!hits.length) {
        box.innerHTML = loading || `<div class="sug-note">找不到「${esc(k)}」。可試試只打品牌或部分品名，或直接輸入品名後自行填單價與成本</div>`;
        box.hidden = false; placeSug(box, input); return;
      }
      const head = `<div class="sug-note">共 ${hits.total} 筆${hits.total > hits.length ? `，先列前 ${hits.length} 筆；加個關鍵字（例如顏色、入數）可縮小範圍` : ''}</div>`;
      box.innerHTML = head + hits.map((h, j) => `<button type="button" data-h="${j}" class="${j === 0 ? 'on' : ''}"><span class="sug-l"><b>${hilite(h.name, k)}</b><span class="sub">${[h.brand, h.spec].filter(Boolean).map(esc).join(' · ')}${h.brand || h.spec ? ' · ' : ''}<span class="num">${hilite(h.sku, k)}</span></span></span><span class="sug-r">${h.price ? `<span>售 ${money(h.price)}</span>` : ''}${h.cost !== '' && h.cost != null ? `<span class="sub">成本 ${money(h.cost)}</span>` : ''}<span class="tag t-${h.rank}">${h.src}</span></span></button>`).join('') + loading;
      box.hidden = false; placeSug(box, input);
      let cur = 0;
      const pick = j => {
        const h = hits[j], it = S.draft.items[idx];
        it.name = h.name; it.sku = h.sku; it.costSource = '';
        if (h.cost !== '' && h.cost != null) { it.unitCost = n(h.cost); it.costSource = '成本：' + h.src; }
        it.priceSource = ''; if (h.price) { it.price = n(h.price); it.priceSource = '報價表標準價'; }
        applyLastPrice(it);
        const rule = milkRule(it.name); if (rule && !it.gift) { it.cans = n(it.qty) * n(rule.每箱罐數); it.autoCans = true; }
        box.hidden = true; viewCreate();
        const q = document.querySelector(`[data-i="${idx}"][data-f="qty"]`); if (q) { q.focus(); q.select(); }
      };
      const mark = j => { const bs = box.querySelectorAll('[data-h]'); bs.forEach(x => x.classList.remove('on')); cur = (j + bs.length) % bs.length; bs[cur].classList.add('on'); bs[cur].scrollIntoView({ block: 'nearest' }); };
      box.onmousedown = e => { const b = e.target.closest('[data-h]'); if (!b) return; e.preventDefault(); pick(+b.dataset.h); };
      input.onkeydown = e => {
        if (box.hidden) return;
        if (e.key === 'ArrowDown') { e.preventDefault(); mark(cur + 1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); mark(cur - 1); }
        else if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); pick(cur); }
        else if (e.key === 'Escape') { box.hidden = true; }
      };
    }, 120);
    input.onblur = () => setTimeout(() => { box.hidden = true; }, 150);
  }

  async function submitOrder() {
    const d = S.draft;
    if (d.type === 'B2B') { d.customer.taxId = String(d.customer.taxId || '').replace(/\s/g, ''); if (d.customer.taxId && !/^\d{8}$/.test(d.customer.taxId)) throw new Error('統編要是 8 位數字'); }
    const items = d.items.filter(i => i.name).map(i => ({ sku: i.sku, name: i.name, spec: i.spec || "", qty: n(i.qty), price: n(i.price), unitCost: i.unitCost === '' ? '' : n(i.unitCost), gift: !!i.gift, cans: n(i.cans), costSource: i.costSource.replace('成本：', '') }));
    const rec = d.sameRecipient ? { name: d.customer.name, phone: d.customer.phone, address: d.recipient.address } : d.recipient;
    const order = { type: d.type, source: d.source, date: d.date, customer: d.customer, recipient: rec, shippingMethod: d.shippingMethod, items, discount: n(d.discount), shipping: n(d.shipping), paymentMethod: d.paymentMethod, paid: d.paid, last5: d.last5, note: d.note, cansPerDay: n(d.cansPerDay) || 1 };
    if (d.editNo) { const no = d.editNo; await write('updateOrder', { orderNo: no, order }); S.draft = null; S.qd = null; toast('已儲存修改 ' + no); go('orders', no); return; }
    const r = await write('createOrder', { order });
    S.draft = null; toast('已建立訂單 ' + r.orderNo);
    if (d.makeQuote) go('quote', r.orderNo); else go('orders', r.orderNo);
  }

  /* ---------- 報價單：在系統內修改、儲存，再匯出 PDF（不含成本、毛利、折扣；不會改到訂單） ----------
   * 價格一律為含稅，由總計回推未稅與營業稅；B2B 報價單列出未稅／營業稅／總計，B2C 只列總計（含稅） */
  const QUOTE_VALID = '＊本報價單30天內有效';
  function quoteDoc(orderNo) {
    const r = (S.data.quoteDocs || []).find(x => String(x.訂單編號) === String(orderNo));
    if (!r) return null; try { return Object.assign(JSON.parse(r.內容), { _at: r.更新時間, _by: r.更新人 }); } catch (e) { return null; }
  }
  function guessUnit(name) { return /口罩/.test(name) ? '盒' : /眼藥水|罐|奶粉/.test(name) ? '罐' : /奶水|箱/.test(name) ? '箱' : ''; }
  function quoteFromOrder(o) {
    const pay = o.付款方式 === '匯款' ? '匯款完成後出貨' : (o.付款方式 || '');
    return { orderNo: o.訂單編號, date: o.訂單日期, customer: o.客戶 || '', contact: o.收件人 || o.客戶 || '',
      phone: o.收件電話 || o.客戶電話 || '', address: o['收件地址/門市'] || '', title: o.發票抬頭 || '', taxId: String(o.統編 || ''), tax: o.類型 === 'B2B' ? 'B2B' : 'B2C',
      shipping: n(o.運費), note: n(o.運費) ? '' : '宅配免運', payment: pay,
      items: orderItems(o.訂單編號).map(i => ({ name: i.商品名稱 + (i.贈品 ? '（贈品）' : ''), unit: guessUnit(i.商品名稱), qty: n(i.數量), price: n(i.單價) })) };
  }
  function quoteCalc(q) {
    const sum = q.items.reduce((a, i) => a + n(i.qty) * n(i.price), 0) + n(q.shipping);
    // 一律視為含稅金額回推：未稅＝總計÷1.05（四捨五入），營業稅＝總計－未稅
    const net = Math.round(sum / 1.05); return { net, tax: sum - net, total: sum };
  }
  function viewQuote() {
    const o = S.data.orders.find(x => x.訂單編號 === S.sel);
    if (!o) { go('orders'); return; }
    if (!S.qd || S.qd.orderNo !== o.訂單編號) { S.qd = Object.assign(quoteFromOrder(o), quoteDoc(o.訂單編號) || {}); S.qdDirty = false; }
    const q = S.qd, saved = quoteDoc(o.訂單編號), c = quoteCalc(q);
    const fld = (k, label, wide) => `<label class="field${wide ? ' wide' : ''}"><span>${label}</span><input data-f="${k}" value="${esc(q[k] || '')}"></label>`;
    $main().innerHTML = `
      <header class="head"><div style="display:flex;flex-direction:column;gap:4px"><h1>報價單 · ${esc(o.客戶)}</h1>
        <span class="sub num">訂單 ${esc(o.訂單編號)}${saved ? ` · 上次儲存 ${esc(String(saved._at || '').slice(0, 16))} ${esc(saved._by || '')}` : ' · 尚未修改過，內容來自訂單'}${S.qdDirty ? ' · <b style="color:#b45309">有未儲存的修改</b>' : ''}</span></div>
        <button class="btn" data-q="back">← 回訂單</button></header>
      <div class="card qedit">
        <div class="pills" role="group" aria-label="稅別">${[['B2B', 'B2B（列出未稅與營業稅）'], ['B2C', 'B2C（只列含稅總計）']].map(([v, t]) => `<button class="pill ${q.tax === v ? 'on' : ''}" data-tax="${v}" aria-pressed="${q.tax === v}">${t}</button>`).join('')}</div>
        <div class="qgrid">${fld('customer', '客戶名稱')}${fld('date', '報價日期')}${fld('contact', '聯絡人')}${fld('phone', '聯絡電話')}${fld('address', '送貨地址', true)}${q.tax === 'B2B' ? fld('title', '發票抬頭') + fld('taxId', '統編') : ''}</div>
        <table class="qtab"><thead><tr><th>品項</th><th>單位</th><th class="r">價格</th><th class="r">數量</th><th class="r">小計</th><th></th></tr></thead>
          <tbody>${q.items.map((it, i) => `<tr><td><input data-i="${i}" data-k="name" value="${esc(it.name)}" placeholder="品項名稱" aria-label="品項名稱"></td>
            <td><input data-i="${i}" data-k="unit" value="${esc(it.unit || '')}" aria-label="單位"></td>
            <td><input class="num r" data-i="${i}" data-k="price" value="${esc(it.price)}" inputmode="decimal" aria-label="價格"></td>
            <td><input class="num r" data-i="${i}" data-k="qty" value="${esc(it.qty)}" inputmode="decimal" aria-label="數量"></td>
            <td class="r num" id="qs${i}">${money(n(it.qty) * n(it.price))}</td>
            <td><button class="x" data-del="${i}" aria-label="刪除這列" title="刪除這列">×</button></td></tr>`).join('')}</tbody></table>
        <button class="btn soft" style="align-self:flex-start" data-q="add">＋ 新增一列</button>
        <div class="qsum">
          <label class="kv"><span>運費</span><input class="num r" data-f="shipping" value="${esc(q.shipping)}" inputmode="decimal"></label>
          <div class="kv"><span>未稅金額</span><b class="num" id="qnet">${money(c.net)}</b></div>
          <div class="kv"><span>營業稅（5%）</span><b class="num" id="qtax">${money(c.tax)}</b></div>
          <div class="kv" style="font-size:18px"><b>總計</b><b class="num" id="qtotal">$${money(c.total)}</b></div>
        </div>
        <div class="qgrid">${fld('note', '備註', true)}${fld('payment', '付款方式', true)}</div>
        <span class="sub">${QUOTE_VALID}（固定印在報價單下方）</span>
      </div>`;
    $side().innerHTML = `
      <span style="font-size:20px;font-weight:700">報價單</span>
      <span class="sub">這裡的修改只存在報價單，不會改到訂單金額。按「儲存」後，下次打開會是修改後的內容。</span>
      ${n(o.折扣) ? `<div class="box sub">這張訂單有折扣 $${money(o.折扣)}，報價單不顯示折扣；需要的話請直接調整價格。</div>` : ''}
      <div class="btns" style="flex-direction:column"><button class="btn dark" data-q="save">儲存</button>
        <button class="btn" data-q="pdf">匯出 PDF（會先儲存）</button>
        <button class="btn" data-q="reset">還原成訂單內容</button></div>`;
    const recalc = () => {
      q.items.forEach((it, i) => { const e = document.getElementById('qs' + i); if (e) e.textContent = money(n(it.qty) * n(it.price)); });
      const k = quoteCalc(q); document.getElementById('qnet').textContent = money(k.net); document.getElementById('qtax').textContent = money(k.tax); document.getElementById('qtotal').textContent = '$' + money(k.total);
    };
    $main().querySelector('.qedit').oninput = e => {
      const t = e.target; S.qdDirty = true;
      if (t.dataset.k) { q.items[t.dataset.i][t.dataset.k] = t.value; recalc(); }
      else if (t.dataset.f) { q[t.dataset.f] = t.value; recalc(); }
    };
    const save = async () => { const d = await write('saveQuoteDoc', { doc: q }); S.qd = Object.assign({}, d); S.qdDirty = false; return d; };
    const onClick = e => {
      const tb = e.target.closest('[data-tax]'); if (tb) { q.tax = tb.dataset.tax; S.qdDirty = true; viewQuote(); return; }
      const b = e.target.closest('[data-q],[data-del]'); if (!b) return;
      if (b.dataset.del != null) { q.items.splice(+b.dataset.del, 1); S.qdDirty = true; viewQuote(); return; }
      const a = b.dataset.q;
      if (a === 'back') { if (S.qdDirty && !confirm('報價單有修改還沒儲存，確定離開？')) return; S.qd = null; go('orders', o.訂單編號); }
      if (a === 'add') { q.items.push({ name: '', unit: '', qty: 1, price: 0 }); S.qdDirty = true; viewQuote(); const ins = $main().querySelectorAll('[data-k="name"]'); ins[ins.length - 1].focus(); }
      if (a === 'reset') { if (!confirm('把報價單還原成訂單原本的內容？（要按儲存才會生效）')) return; S.qd = quoteFromOrder(o); S.qdDirty = true; viewQuote(); }
      if (a === 'save') run(b, async () => { await save(); toast('報價單已儲存'); viewQuote(); });
      if (a === 'pdf') {
        // 先開視窗（按下的當下開才不會被瀏覽器擋），儲存後再填內容
        const w = window.open('', '_blank'); if (!w) { toast('瀏覽器擋住了報價單視窗，請允許彈出視窗'); return; }
        w.document.write('<p style="font-family:sans-serif;margin:40px">報價單產生中…</p>');
        run(b, async () => { try { const d = await save(); printQuote(d, w); viewQuote(); } catch (e) { w.close(); throw e; } });
      }
    };
    $main().onclick = onClick; $side().onclick = onClick;
  }
  /* 報價單列印頁：韓系簡約風（大量留白、細線、柔和米灰色調，不用格線表格） */
  function printQuote(q, w) {
    const c = quoteCalc(q);
    const lines = q.items.map(i => [i.name, i.unit || '', n(i.price), n(i.qty)]);
    if (n(q.shipping)) lines.push(['運費', '', n(q.shipping), 1]);
    const rows = lines.map((l, i) => `<div class="it"><span class="no">${String(i + 1).padStart(2, '0')}</span>
      <span class="nm">${esc(l[0])}</span><span class="up">$${money(l[2])}${l[1] ? ` <i>/ ${esc(l[1])}</i>` : ''}</span><span class="qt">× ${esc(l[3])}</span><span class="am">${money(l[2] * l[3])}</span></div>`).join('');
    const info = [['客戶名稱', q.customer], ['聯絡人', q.contact], ['聯絡電話', q.phone], ['送貨地址', q.address]];
    if (q.tax === 'B2B') { if (q.title) info.push(['發票抬頭', q.title]); if (q.taxId) info.push(['統一編號', q.taxId]); }
    w.document.open();
    w.document.write(`<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>報價單 ${esc(q.orderNo)}</title>
      <style>
      @page{size:A4;margin:18mm 16mm}
      *{box-sizing:border-box}
      body{font-family:'Pretendard','Noto Sans TC','PingFang TC',sans-serif;color:#2B2B2B;background:#fff;margin:48px auto;max-width:720px;padding:0 28px;font-size:13.5px;line-height:1.6;letter-spacing:.01em}
      .top{display:flex;justify-content:space-between;align-items:flex-end;padding-bottom:28px;border-bottom:1px solid #2B2B2B}
      .eyebrow{font-size:11px;letter-spacing:.32em;color:#9A948C;text-transform:uppercase}
      h1{font-size:28px;font-weight:600;margin:6px 0 0;letter-spacing:.06em}
      .meta{text-align:right;font-size:12px;color:#77716A;display:flex;flex-direction:column;gap:2px}
      .meta b{color:#2B2B2B;font-weight:500;font-variant-numeric:tabular-nums}
      .to{display:grid;grid-template-columns:88px 1fr;row-gap:10px;margin:32px 0 40px}
      .to span:nth-child(odd){color:#9A948C;font-size:12px}
      .sec{font-size:11px;letter-spacing:.28em;color:#9A948C;margin-bottom:6px}
      .it{display:grid;grid-template-columns:36px 1fr auto 64px 96px;align-items:baseline;gap:12px;padding:16px 0;border-bottom:1px solid #EEEAE4}
      .no{color:#BDB6AC;font-size:11px;font-variant-numeric:tabular-nums}
      .nm{font-weight:500}
      .up,.qt{color:#77716A;font-variant-numeric:tabular-nums;font-size:12.5px;text-align:right}
      .up i{font-style:normal;color:#BDB6AC}
      .am{text-align:right;font-variant-numeric:tabular-nums;font-weight:500}
      .sum{margin:28px 0 0 auto;width:280px;display:flex;flex-direction:column;gap:8px}
      .sum div{display:flex;justify-content:space-between;color:#77716A;font-variant-numeric:tabular-nums}
      .sum .tot{margin-top:8px;padding:16px 18px;background:#F6F3EE;border-radius:14px;color:#2B2B2B;align-items:baseline}
      .sum .tot b{font-size:22px;font-weight:600;letter-spacing:.02em}
      .foot{margin-top:48px;padding-top:24px;border-top:1px solid #EEEAE4;display:grid;grid-template-columns:88px 1fr;row-gap:10px;font-size:12.5px}
      .foot span:nth-child(odd){color:#9A948C;font-size:12px}
      .valid{grid-column:span 2;color:#9A948C;font-size:12px;margin-top:6px}
      .brand{margin-top:56px;text-align:center;font-size:11px;letter-spacing:.3em;color:#BDB6AC}
      .pbtn{display:block;margin:32px auto 0;padding:12px 28px;border:0;border-radius:999px;background:#2B2B2B;color:#fff;font-size:13px;letter-spacing:.08em;cursor:pointer}
      @media print{.pbtn{display:none}body{margin:0 auto;padding:0}}
      </style></head><body>
      <div class="top"><div><div class="eyebrow">Quotation</div><h1>信男藥局 報價單</h1></div>
        <div class="meta"><span>報價日期 <b>${esc(String(q.date || '').replace(/-/g, '.'))}</b></span><span>單號 <b>${esc(q.orderNo)}</b></span></div></div>
      <div class="to">${info.map(([k, v]) => `<span>${k}</span><span>${esc(v || '')}</span>`).join('')}</div>
      <div class="sec">ITEMS</div>
      ${rows}
      <div class="sum">
        ${q.tax === 'B2B' ? `<div><span>未稅金額</span><span>${money(c.net)}</span></div><div><span>營業稅 5%</span><span>${money(c.tax)}</span></div>` : ''}
        <div class="tot"><span>總計${q.tax === 'B2B' ? '' : '（含稅）'}</span><b>$${money(c.total)}</b></div>
      </div>
      <div class="foot">
        <span>備註</span><span>${esc(q.note || '—')}</span>
        <span>付款方式</span><span>${esc(q.payment || '—')}</span>
        <span class="valid">＊本報價單30天內有效</span>
      </div>
      <div class="brand">XINNAN PHARMACY</div>
      <button class="pbtn" onclick="print()">列印／另存 PDF</button></body></html>`);
    w.document.close();
  }

  /* ---------- 出貨 ---------- */
  function viewShip() {
    const wait = S.data.orders.filter(o => o.出貨狀態 === '待出貨').sort((a, b) => String(a.訂單編號).localeCompare(String(b.訂單編號)));
    $main().innerHTML = `
      <header class="head"><div style="display:flex;flex-direction:column;gap:4px"><h1>出貨</h1><span class="sub">物流 KEY 單完成後，選訂單填入物流單號，狀態會改為「已出貨」</span></div></header>
      <div class="list">${wait.length ? wait.map(o => {
        const its = orderItems(o.訂單編號);
        return `<button class="row ${S.sel === o.訂單編號 ? 'on' : ''}" data-o="${esc(o.訂單編號)}"><span class="who"><b>${esc(o.收件人 || o.客戶)}</b><span class="meta num">${esc(o.訂單編號)} · ${esc(o.寄送方式 || '')}</span></span>
          <span>${its.map(i => esc(i.商品名稱) + ' × ' + esc(i.數量)).join('、')}</span><span class="amt num">$${money(o.訂單總額)}</span>${statusTag(o)}</button>`;
      }).join('') : '<div class="empty">目前沒有待出貨訂單</div>'}</div>`;
    $main().querySelector('.list').onclick = e => { const b = e.target.closest('[data-o]'); if (b) { S.sel = b.dataset.o; viewShip(); } };
    const o = S.sel && wait.find(x => x.訂單編號 === S.sel);
    if (!o) { $side().innerHTML = ''; return; }
    const carriers = S.data.settings.物流商 && S.data.settings.物流商.length ? S.data.settings.物流商 : ['7-11 賣貨便', '全家 好賣+', '全家 店到店', '新竹物流', '中華郵政', '自取'];
    const guess = carriers.find(c => (o.寄送方式 || '').replace(/\s/g, '').includes(c.replace(/\s/g, '').slice(0, 4))) || carriers[0];
    $side().innerHTML = `
      <div style="display:flex;flex-direction:column;gap:4px"><span class="sub num">${esc(o.訂單編號)}</span><span style="font-size:20px;font-weight:700">確認出貨</span></div>
      <div class="box"><div class="kv"><span>收件人</span><b>${esc(o.收件人)} <span class="num" style="font-weight:400">${esc(o.收件電話 || '')}</span></b></div>
        <div class="kv"><span>地址／門市</span><span style="text-align:right">${esc(o['收件地址/門市'] || '')}</span></div>
        <div class="kv"><span>${/取貨付款|貨到付款/.test(o.付款方式) ? '代收金額' : '訂單總額'}</span><b class="num">$${money(o.訂單總額)}</b></div></div>
      <form id="shipForm" style="display:flex;flex-direction:column;gap:12px">
        <label class="field"><span>物流商</span><select name="carrier">${carriers.map(c => `<option ${c === guess ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
        <label class="field"><span>物流單號／物流條碼</span><input name="trackingNo" class="num" required autocomplete="off"></label>
        <span class="sub" style="font-size:12px">郵局特約戶編號 600047000519 不是物流單號</span>
        <label class="field"><span>出貨日期</span><input name="date" type="date" value="${todayStr()}"></label>
        <div class="btns" style="margin-top:8px"><button type="button" class="btn" data-act="cancel">取消</button><button class="btn dark" type="submit">確認出貨</button></div>
      </form>`;
    const f = document.getElementById('shipForm');
    f.querySelector('[data-act="cancel"]').onclick = () => { S.sel = null; viewShip(); };
    f.onsubmit = e => {
      e.preventDefault();
      const fd = new FormData(f), tn = String(fd.get('trackingNo')).trim();
      if (tn.replace(/\D/g, '') === '600047000519') { toast('這是郵局特約戶編號，請填掛號／託運單號'); return; }
      run(f.querySelector('[type="submit"]'), async () => {
        await write('shipOrder', { shipment: { orderNo: o.訂單編號, carrier: fd.get('carrier'), trackingNo: tn, date: fd.get('date'), cod: /取貨付款|貨到付款/.test(o.付款方式) ? o.訂單總額 : 0 } });
        S.sel = null; toast('已出貨：' + o.訂單編號); viewShip();
      });
    };
  }

  /* ---------- 客戶名單 ---------- */
  function custStats() {
    const st = {};
    S.data.orders.forEach(o => {
      const x = st[o.客戶ID] || (st[o.客戶ID] = { cnt: 0, total: 0, last: '' });
      x.cnt++; x.total += n(o.訂單總額); if (String(o.訂單日期) > x.last) x.last = String(o.訂單日期);
    });
    return st;
  }
  function viewCustomers() {
    S.custQ = S.custQ || ''; S.custSort = S.custSort || 'last'; S.custType = S.custType || '全部';
    const st = custStats(), kq = norm(S.custQ), kd = S.custQ.replace(/\D/g, '');
    const types = ['全部'].concat([...new Set(S.data.customers.map(c => c.類型).filter(Boolean))]);
    let list = S.data.customers.filter(c => S.custType === '全部' || c.類型 === S.custType)
      .filter(c => !kq || norm([c.姓名, c.LINE名稱, c.客戶ID].join(' ')).includes(kq) || (kd.length >= 3 && String(c.電話 || '').replace(/\D/g, '').includes(kd)));
    const g = c => st[c.客戶ID] || { cnt: 0, total: 0, last: '' };
    const sorts = { last: (a, b) => g(b).last.localeCompare(g(a).last), cnt: (a, b) => g(b).cnt - g(a).cnt, total: (a, b) => g(b).total - g(a).total, name: (a, b) => String(a.姓名).localeCompare(String(b.姓名), 'zh-Hant') };
    list = list.sort(sorts[S.custSort]);
    const shown = list.slice(0, 300);
    $main().innerHTML = `
      <header class="head"><div style="display:flex;flex-direction:column;gap:4px"><h1>客戶名單</h1><span class="sub">共 ${S.data.customers.length} 位客戶${list.length !== S.data.customers.length ? `，符合 ${list.length} 位` : ''}；點一下看寄件資料與購買紀錄</span></div>
        <label class="search">${svg('search', 16)}<input type="search" id="cq" placeholder="搜尋姓名、電話、LINE 名稱" value="${esc(S.custQ)}" aria-label="搜尋客戶"></label></header>
      <div style="display:flex;flex-wrap:wrap;gap:10px;justify-content:space-between">
        <div class="pills" role="group" aria-label="客戶類型" id="ctype">${types.map(t => `<button class="pill ${S.custType === t ? 'on' : ''}" data-t="${esc(t)}">${esc(t)}</button>`).join('')}</div>
        <div class="pills" role="group" aria-label="排序" id="csort">${[['last', '最近訂購'], ['cnt', '訂購次數'], ['total', '消費金額'], ['name', '姓名']].map(([k, l]) => `<button class="pill ${S.custSort === k ? 'on' : ''}" data-s="${k}">${l}</button>`).join('')}</div></div>
      <div class="list">${shown.length ? shown.map(c => { const x = g(c);
        return `<button class="row ${S.sel === c.客戶ID ? 'on' : ''}" data-c="${esc(c.客戶ID)}" style="grid-template-columns:1.3fr 1fr .8fr .9fr"><span class="who"><b>${esc(c.姓名)}${c.LINE名稱 && c.LINE名稱 !== c.姓名 ? ` <span class="sub" style="font-weight:400">LINE：${esc(c.LINE名稱)}</span>` : ''}</b><span class="meta num">${esc(c.電話 || '')} · ${esc(c.客戶ID)}${c.類型 ? ' · ' + esc(c.類型) : ''}</span></span>
          <span class="sub">${x.last ? '最近 <span class="num">' + esc(x.last) + '</span>' : '尚無訂單'}</span><span class="num">${x.cnt} 次</span><span class="amt num" style="text-align:right">${money(x.total)}</span></button>`; }).join('') + (list.length > shown.length ? `<div class="empty">只顯示前 300 位，請用搜尋縮小範圍</div>` : '') : '<div class="empty">找不到符合的客戶</div>'}</div>`;
    const qi = document.getElementById('cq'); qi.oninput = () => { if (IME) return; S.custQ = qi.value; const p = qi.selectionStart; viewCustomers(); const n2 = document.getElementById('cq'); n2.focus(); try { n2.setSelectionRange(p, p); } catch (e) { } };
    document.getElementById('ctype').onclick = e => { const b = e.target.closest('[data-t]'); if (b) { S.custType = b.dataset.t; viewCustomers(); } };
    document.getElementById('csort').onclick = e => { const b = e.target.closest('[data-s]'); if (b) { S.custSort = b.dataset.s; viewCustomers(); } };
    $main().querySelector('.list').onclick = e => { const b = e.target.closest('[data-c]'); if (b) { S.sel = b.dataset.c; viewCustomers(); } };
    sideCustomer();
  }
  function sideCustomer() {
    const c = S.sel && S.data.customers.find(x => x.客戶ID === S.sel);
    if (!c) { $side().innerHTML = ''; return; }
    const x = custStats()[c.客戶ID] || { cnt: 0, total: 0, last: '' }, os = custOrders(c.客戶ID), rcs = custRecipients(c.客戶ID);
    const freq = {}; os.forEach(o => orderItems(o.訂單編號).forEach(i => { if (i.贈品 === '是') return; const f = freq[i.商品名稱] || (freq[i.商品名稱] = { q: 0, times: 0 }); f.q += n(i.數量); f.times++; }));
    const top = Object.keys(freq).sort((a, b) => freq[b].times - freq[a].times || freq[b].q - freq[a].q).slice(0, 8);
    const extra = Object.keys(c).filter(k => !/^(_row|客戶ID|姓名|電話|LINE名稱|類型|建立日期)$/.test(k) && c[k] !== '' && c[k] != null);
    const tel = c.電話 && !/\*/.test(c.電話) ? `<a class="num" href="tel:${esc(String(c.電話).replace(/\D/g, ''))}">${esc(c.電話)}</a>` : `<span class="num">${esc(c.電話 || '')}</span>`;
    $side().innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:flex-start"><div style="display:flex;flex-direction:column;gap:4px"><span class="sub num">${esc(c.客戶ID)}${c.類型 ? ' · ' + esc(c.類型) : ''}${c.建立日期 ? ' · 建立 ' + esc(c.建立日期) : ''}</span><h2 style="margin:0">${esc(c.姓名)}</h2>${tel}${c.LINE名稱 ? `<span class="sub">LINE：${esc(c.LINE名稱)}</span>` : ''}</div>
        <button class="close" data-act="close" aria-label="關閉">×</button></div>
      <div class="box"><div class="kv"><span>訂購次數</span><b class="num">${x.cnt} 次</b></div><div class="kv"><span>累計金額</span><b class="num">${money(x.total)}</b></div><div class="kv"><span>最近訂購</span><span class="num">${esc(x.last || '—')}</span></div>
        ${extra.map(k => `<div class="kv"><span>${esc(k)}</span><span>${esc(c[k])}</span></div>`).join('')}</div>
      <div style="display:flex;flex-direction:column;gap:8px"><span class="sec-title">寄件資料</span>
        ${rcs.length ? rcs.slice(0, 5).map((r, j) => `<div class="box" style="gap:2px"><b style="font-size:14px">${esc(r.method || '—')}${j === 0 ? ' <span class="tag t-ship">最近使用</span>' : ''}</b><span>${esc(r.name)} · <span class="num">${esc(r.phone)}</span></span><span class="sub">${esc(r.address || '—')}</span></div>`).join('') : '<span class="sub">尚無寄件紀錄</span>'}</div>
      ${top.length ? `<div style="display:flex;flex-direction:column;gap:6px"><span class="sec-title">常買品項</span>${top.map(k => `<div class="kv"><span>${esc(k)}</span><span class="num sub">買過 ${freq[k].times} 次 · 共 ${freq[k].q}</span></div>`).join('')}</div>` : ''}
      <div style="display:flex;flex-direction:column;gap:8px"><span class="sec-title">訂單紀錄</span>
        ${os.length ? os.slice(0, 20).map(o => `<button class="kv linkrow" data-o="${esc(o.訂單編號)}" style="text-align:left"><span class="num">${esc(o.訂單日期)}</span><span style="flex:1;margin:0 10px">${orderItems(o.訂單編號).map(i => esc(i.商品名稱) + '×' + esc(i.數量)).join('、') || '—'}</span><span class="num">${money(o.訂單總額)}</span></button>`).join('') : '<span class="sub">尚無訂單</span>'}</div>
      <div style="margin-top:auto"><button class="btn dark" style="width:100%" data-act="newOrder">用這位客戶建單</button></div>`;
    $side().onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.act === 'close') { S.sel = null; viewCustomers(); }
      if (b.dataset.o) go('orders', b.dataset.o);
      if (b.dataset.act === 'newOrder') {
        if (S.draft && (S.draft.customer.name || S.draft.items.some(i => i.name)) && !confirm('建單頁有尚未送出的草稿，要清掉並改用這位客戶嗎？')) return;
        const id = c.客戶ID; S.draft = newDraft(); go('create'); pickCustomer(id);
      }
    };
  }

  /* ---------- 奶水回購提醒 ---------- */
  function viewReminders() {
    const t = todayStr(), all = S.data.reminders || [];
    const tabs = {
      today: ['今天要聯繫', r => r.狀態 === '待聯繫' && r.提醒日 && r.提醒日 <= t],
      soon: ['追蹤中', r => r.狀態 === '待聯繫' && r.提醒日 > t],
      contacted: ['已聯繫', r => r.狀態 === '已聯繫'],
      waiting: ['尚未出貨', r => r.狀態 === '未出貨'],
      done: ['已結案', r => /已回購|暫不需要|已過期/.test(r.狀態)]
    };
    const list = all.filter(tabs[S.remindTab][1]).sort((a, b) => String(a.預計喝完日 || '9').localeCompare(String(b.預計喝完日 || '9')));
    $main().innerHTML = `
      <header class="head"><div style="display:flex;flex-direction:column;gap:4px"><h1>奶水回購提醒</h1><span class="sub">依出貨日、罐數與每日飲用量估算喝完日，提前 ${S.data.remindDaysBefore || 5} 天提醒主動詢問</span></div></header>
      <div class="pills" role="group" aria-label="提醒分類">${Object.keys(tabs).map(k => `<button class="pill ${S.remindTab === k ? 'on' : ''}" data-tab="${k}" aria-pressed="${S.remindTab === k}">${tabs[k][0]} <span class="num">${all.filter(tabs[k][1]).length}</span></button>`).join('')}</div>
      <div class="list">${list.length ? list.map(r => {
        const left = r.預計喝完日 ? daysBetween(t, r.預計喝完日) : null;
        const tag = /已回購|暫不需要|已過期/.test(r.狀態) ? `<span class="tag t-done">${esc(r.狀態)}</span>` : left == null ? '<span class="tag t-done">出貨後計算</span>' : left < 0 ? `<span class="tag t-pay">已喝完 ${-left} 天</span>` : left <= 5 ? `<span class="tag t-pay">剩 ${left} 天</span>` : `<span class="tag t-wait">剩 ${left} 天</span>`;
        return `<button class="row ${S.sel === r.提醒ID ? 'on' : ''}" data-r="${esc(r.提醒ID)}"><span class="who"><b>${esc(r.客戶)}</b><span class="meta num">${esc(r.電話 || '')}</span></span>
          <span>${esc(r.商品)} · <span class="num">${esc(r.總罐數)}</span> 罐 · 每天 <span class="num">${esc(r.每日罐數)}</span> 罐</span>
          <span class="amt num" style="font-weight:500">${esc(r.預計喝完日 ? String(r.預計喝完日).slice(5) + ' 喝完' : '—')}</span>${tag}</button>`;
      }).join('') : '<div class="empty">這個分類目前沒有提醒</div>'}</div>`;
    $main().querySelector('.pills').onclick = e => { const b = e.target.closest('[data-tab]'); if (b) { S.remindTab = b.dataset.tab; S.sel = null; viewReminders(); } };
    $main().querySelector('.list').onclick = e => { const b = e.target.closest('[data-r]'); if (b) { S.sel = b.dataset.r; viewReminders(); } };
    const r = S.sel && all.find(x => x.提醒ID === S.sel);
    if (!r) { $side().innerHTML = ''; return; }
    const history = S.data.orders.filter(o => o.客戶ID === r.客戶ID).sort((a, b) => String(b.訂單日期).localeCompare(String(a.訂單日期))).slice(0, 4);
    $side().innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:flex-start"><div style="display:flex;flex-direction:column;gap:4px"><span class="sub num">${esc(r.提醒ID)} · ${esc(r.訂單編號)}</span><span style="font-size:20px;font-weight:700">${esc(r.客戶)}</span>
        ${r.電話 && !/\*/.test(r.電話) ? `<a class="num" href="tel:${esc(String(r.電話).replace(/\D/g, ''))}">${esc(r.電話)}</a>` : `<span class="sub num">${esc(r.電話 || '')}</span>`}</div>
        <button class="close" data-act="close" aria-label="關閉">×</button></div>
      <div class="box"><div class="kv"><span>商品</span><b>${esc(r.商品)}</b></div>
        <div class="kv"><span>總罐數</span><span class="num">${esc(r.總罐數)}</span></div>
        <div class="kv"><span>起算日（出貨）</span><span class="num">${esc(r.起算日 || '尚未出貨')}</span></div>
        <div class="kv"><span>預計喝完</span><b class="num" style="color:var(--accent-ink)">${esc(r.預計喝完日 || '—')}</b></div>
        <label class="kv" style="align-items:center"><span>每天喝幾罐</span><span style="display:flex;gap:6px"><input class="num" id="perDay" inputmode="decimal" value="${esc(r.每日罐數)}" style="width:70px;min-height:40px;border:0;border-radius:12px;background:#fff;text-align:right;padding:0 10px"><button class="btn" style="min-height:40px;background:#fff" data-act="perDay">重算</button></span></label></div>
      <div style="display:flex;flex-direction:column;gap:8px"><span class="sec-title">最近訂單</span>
        ${history.map(o => `<div class="kv"><span class="num">${esc(o.訂單日期)}</span><span>${orderItems(o.訂單編號).map(i => esc(i.商品名稱) + '×' + esc(i.數量)).join('、')}</span></div>`).join('')}</div>
      <label class="field"><span>聯繫紀錄</span><textarea id="rnote" placeholder="例：11/14 LINE 詢問，客人說下週再訂">${esc(r.備註 || '')}</textarea></label>
      ${r.處理人 ? `<span class="sub">上次處理：${esc(r.處理人)} ${esc(r.處理時間 || '')}</span>` : ''}
      <div style="display:flex;flex-direction:column;gap:10px;margin-top:auto">
        <div class="btns"><button class="btn" data-st="暫不需要">暫不需要</button><button class="btn" data-st="已聯繫">已聯繫，等回覆</button></div>
        <button class="btn dark" data-act="reorder">客人要回購 → 建單</button></div>`;
    $side().onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      const note = document.getElementById('rnote').value;
      if (b.dataset.act === 'close') { S.sel = null; viewReminders(); }
      if (b.dataset.st) run(b, async () => { await write('updateReminder', { reminder: { id: r.提醒ID, status: b.dataset.st, note } }); toast('已更新'); viewReminders(); render(); });
      if (b.dataset.act === 'perDay') run(b, async () => { await write('updateReminder', { reminder: { id: r.提醒ID, cansPerDay: document.getElementById('perDay').value, note } }); toast('已重新計算'); viewReminders(); });
      if (b.dataset.act === 'reorder') {
        const c = S.data.customers.find(x => x.客戶ID === r.客戶ID) || { 客戶ID: r.客戶ID, 姓名: r.客戶, 電話: r.電話 };
        const lastItems = orderItems(r.訂單編號).filter(i => !i.贈品);
        S.draft = newDraft(); S.draft.customer = { id: c.客戶ID, name: c.姓名, phone: c.電話, lineName: c.LINE名稱 || '', taxId: String(c.統編 || ''), title: c.發票抬頭 || '' }; S.draft.cansPerDay = n(r.每日罐數) || 1;
        S.draft.note = '奶水回購（提醒 ' + r.提醒ID + '）';
        if (lastItems.length) S.draft.items = lastItems.map(i => { const it = blankItem(); Object.assign(it, { sku: i.商品貨號 || '', name: i.商品名稱, qty: n(i.數量), price: n(i.單價), unitCost: i.成本 !== '' && n(i.數量) ? n(i.成本) / n(i.數量) : '' }); const rule = milkRule(it.name); if (rule) { it.cans = it.qty * n(rule.每箱罐數); it.autoCans = true; } applyLastPrice(it); return it; });
        go('create');
      }
    };
  }

  // 報價表一列 = 一個可賣的組合：建單成本用整組進價（沒有才用單位成本），售價用門市售價（沒有才用定價）
  function pName(p) { return [String(p.品名 || '').includes(p.品牌 || '\u0000') ? '' : p.品牌, p.品名, p.組合].filter(Boolean).join(' '); }
  function pCost(p) { return p['進價（整組）'] !== '' && p['進價（整組）'] != null ? p['進價（整組）'] : p.單位成本; }
  // 網頁用去背小圖：img/products/<品項ID>.webp（原始去背檔在雲端硬碟「商品圖/去背」）
  // 商品圖不放在公開網站：登入後由後端從雲端硬碟「私下訂單系統/商品圖/網頁」讀出（<品項ID>.webp）
  function pImg(p) { return (S.imgs && S.imgs[p.品項ID]) || ''; }
  async function loadImgs() {
    if (S.imgs || S.imgsLoading) return; S.imgsLoading = true;
    try { S.imgs = await api('productImages'); } catch (e) { S.imgs = {}; }
    S.imgsLoading = false; if (S.view === 'prices' || location.hash === '#prices') viewPrices();
  }
  // 建單預設價：私下報價 → 門市售價 → 定價
  function pPrice(p) { const has = v => v !== '' && v != null; return has(p.私下報價) ? p.私下報價 : has(p.門市售價) ? p.門市售價 : p.定價; }
  // 預計漲價小註記：報價表有填「預計新進價／預計新售價」才顯示
  function upNote(p, big) {
    const has = v => v !== '' && v != null && isFinite(n(v)) && n(v) > 0;
    const part = (lbl, nv, ov) => has(nv) ? `${lbl} ${money(nv)}${has(ov) ? `（${n(nv) - n(ov) >= 0 ? '+' : ''}${money(n(nv) - n(ov))}）` : ''}` : '';
    const t = [part('進', p.預計新進價, pCost(p)), part('售', p.預計新售價, pPrice(p))].filter(Boolean).join(' · ');
    return t ? `<span class="upnote${big ? ' big' : ''}">預計漲價　${t}</span>` : '';
  }
  /* ---------- 成本報價表 ---------- */
  function viewPrices() {
    const all = (S.data.priceTable || []).filter(p => !/停產|停用/.test(p.狀態 || ''));
    if (!all.length) {
      $main().innerHTML = `<header class="head"><h1>成本報價表</h1></header><div class="card empty">報價表還沒建立。</div>`;
      $side().innerHTML = ''; return;
    }
    const admin = S.user.role === '管理者';
    S.pChg = S.pChg || {};
    const ORDER = ['補體素', '倍速', '力增', '益富'], rank = b => { const i = ORDER.indexOf(b); return i < 0 ? 99 : i; };
    const brands = [...new Set(all.map(p => p.品牌).filter(Boolean))].map((b, i) => [b, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(x => x[0]);
    if (!brands.includes(S.brand)) S.brand = brands[0];
    const cnt = b => all.filter(p => p.品牌 === b).length;
    const q = S.q.trim();
    const list0 = q ? all.filter(p => [p.品名, p.品牌, p.組合, p.對應蝦皮貨號, p.其他貨號, p.系列, p.搭贈說明].join(' ').includes(q)) : all.filter(p => p.品牌 === S.brand);
    // 依系列排序：系列照設定順序（沒設定的照第一次出現），同系列內 整箱 → 贈罐 → 單罐，再依品名
    const SER = { 補體素: ['均衡', '優蛋白', '鉻100', '慎選', '勝力', '勝佳', '倍力（腫瘤）', '粉裝'], 倍速: ['倍速（腫瘤）', '倍速力（腎臟）', '倍速益（均衡）', '倍速益 高鈣（台版紙箱）', '倍速定（糖尿病）'], 力增: ['多元', '均衡', '鉻100', '洗腎／未洗腎', '雙效蛋白', '糖尿病'], 益富: ['元氣強／易能充', '益力壯', '益力勝'] };
    const firstSeen = {}; list0.forEach((p, i) => { const k = p.品牌 + '|' + (p.系列 || ''); if (!(k in firstSeen)) firstSeen[k] = i; });
    const sRank = p => { const o = SER[p.品牌] || [], i = o.indexOf(p.系列 || ''); return i >= 0 ? i : 100 + firstSeen[p.品牌 + '|' + (p.系列 || '')]; };
    const kind = p => /贈罐/.test(p.組合 || '') ? 1 : /單罐|單包/.test(p.組合 || '') || /單罐|單包|1罐/.test(p.品名 || '') ? 2 : 0;
    const list = list0.map((p, i) => [p, i]).sort((a, b) => (q ? rank(a[0].品牌) - rank(b[0].品牌) || String(a[0].品牌).localeCompare(String(b[0].品牌)) : 0) || sRank(a[0]) - sRank(b[0]) || kind(a[0]) - kind(b[0]) || String(a[0].品名).localeCompare(String(b[0].品名), 'zh-Hant') || a[1] - b[1]).map(x => x[0]);
    // 效期批次
    const batches = S.data.batches || [];
    const bOf = id => batches.filter(b => b.品項ID === id).sort((a, b) => String(a.效期).localeCompare(String(b.效期)));
    const daysLeft = d => daysBetween(todayStr(), d);
    const isMilk = p => /奶水|奶粉/.test(p.分類 || '');
    // 欄位：設定（所有人共用）＋報價表所有可顯示欄位
    const SKIP = ['_row', '品項ID', '品牌', '分類', '系列', '品名', '組合', '圖片路徑', '對應蝦皮貨號', '其他貨號', '狀態', '備註', '搭贈說明'];
    const headers = [...new Set(all.reduce((a, p) => a.concat(Object.keys(p)), []))].filter(k => !SKIP.includes(k));
    const DEF = ['常態成本', '合清成本', '進價（整組）', '私下報價', '門市售價', '定價', '最近效期'];
    const saved = (S.data.priceCols || []).filter(c => c.k === '最近效期' || headers.includes(c.k));
    const cols = saved.length ? saved.slice() : DEF.filter(k => k === '最近效期' || headers.includes(k)).map(k => ({ k, on: true }));
    [...headers, '最近效期'].forEach(k => { if (!cols.some(c => c.k === k)) cols.push({ k, on: false }); });
    S.pCols = S.pCols || cols;
    const val = (p, k) => S.pChg[p.品項ID] && k in S.pChg[p.品項ID] ? S.pChg[p.品項ID][k] : p[k];
    const has = v => v !== '' && v != null;
    // 檢視模式：整欄都空就不顯示；編輯模式：設定開啟的都顯示
    const shown = S.pCols.filter(c => c.on && (S.pEdit || (c.k === '最近效期' ? list.some(p => bOf(p.品項ID).length) : list.some(p => has(p[c.k])))));
    const fmt = (k, v) => !has(v) ? '<span class="dim">—</span>' : isFinite(n(v)) && String(v).trim() !== '' && !/說明|備註/.test(k) ? (k === '毛利率' ? (n(v) * 100).toFixed(1) + '%' : money2(v)) : esc(v);
    const expCell = p => {
      const bs = bOf(p.品項ID).filter(b => n(b.數量) !== 0 || !has(b.數量)); if (!bs.length) return `<span class="exp"><span class="dim">${isMilk(p) ? '未填' : '—'}</span></span>`;
      const d = daysLeft(bs[0].效期);
      return `<span class="exp ${d < 0 ? 'bad' : d <= 90 ? 'warn' : ''}"><b>${esc(bs[0].效期)}</b><small>${bs.length} 批${d < 0 ? ' · 有過期批次' : d <= 90 ? ' · 剩 ' + d + ' 天' : ''}</small></span>`;
    };
    const cell = (p, k) => {
      if (k === '最近效期') return expCell(p);
      if (S.pEdit) { const chg = S.pChg[p.品項ID] && k in S.pChg[p.品項ID]; return `<input class="cell${chg ? ' chg' : ''}" data-id="${esc(p.品項ID)}" data-k="${esc(k)}" value="${esc(val(p, k))}" inputmode="decimal" aria-label="${esc(p.品名)} ${esc(k)}">`; }
      return `<span class="num${k === '私下報價' && has(p[k]) ? ' hi' : ''}">${fmt(k, p[k])}</span>`;
    };
    const gift = p => /贈罐/.test(p.組合 || '') || /贈罐/.test(p.品名 || '');
    const bySeries = list.some(p => p.系列);
    const rowHtml = p => `<div class="prow ${S.sel === p.品項ID ? 'on' : ''}" data-p="${esc(p.品項ID)}">
        <div class="nm"><b>${esc(p.品名)}</b>${gift(p) ? '<span class="gift">贈罐</span>' : ''}${p.狀態 === '待確認' ? ' <span class="tag t-pay" style="font-size:11px">待確認</span>' : ''}
          <div class="meta">${esc([q ? p.品牌 : '', p.組合, p.搭贈說明].filter(Boolean).join(' · '))}</div>${upNote(p)}</div>
        ${shown.map(c => cell(p, c.k)).join('')}</div>`;
    const gridCols = `minmax(170px,2fr) ${shown.map(c => c.k === '最近效期' ? 'minmax(96px,1.1fr)' : 'minmax(72px,1fr)').join(' ')}`;
    const nChg = Object.values(S.pChg).reduce((a, o) => a + Object.keys(o).length, 0);
    $main().innerHTML = `<div class="pwrap">
      <header class="head"><div style="display:flex;flex-direction:column;gap:4px"><h1>成本報價表</h1><span class="sub">${q ? `搜尋「${esc(q)}」· 找到 ${list.length} 個品項` : `${esc(S.brand)} · ${list.length} 個品項`}${S.pEdit ? ' · 編輯中' : ''}</span></div>
        <div class="tool"><label class="search">${svg('search', 16)}<input type="search" id="pq" placeholder="搜尋品名、蝦皮貨號" value="${esc(S.q)}" aria-label="搜尋報價表"></label>
        ${admin ? `<button class="btn" data-t="cols">欄位設定</button>` : ''}
        ${admin ? (S.pEdit ? `<button class="btn" data-t="cancel">取消</button><button class="btn save" data-t="save">儲存${nChg ? `<span class="badge">${nChg} 項修改</span>` : ''}</button>` : `<button class="btn dark" data-t="edit">編輯價格</button>`) : ''}</div></header>
      <div class="pills" role="group" aria-label="品牌">${brands.map(b => `<button class="pill ${!q && S.brand === b ? 'on' : ''}" data-b="${esc(b)}" aria-pressed="${!q && S.brand === b}">${esc(b)} <span class="num" style="opacity:.6">${cnt(b)}</span></button>`).join('')}</div>
      ${S.pEdit ? `<div class="pbar"><span>編輯模式：直接改格子裡的數字，黃色是改過還沒存的</span><span>換品牌分頁不會遺失修改，改完按右上「儲存」</span></div>` : ''}
      <div class="plist" style="--pc:${gridCols}">
        <div class="prow h"><span>品名 · 組合 · 搭贈</span>${shown.map(c => `<span>${esc(c.k)}</span>`).join('')}</div>
        ${list.length ? list.map((p, i) => { const g = (q ? p.品牌 + ' · ' : '') + (p.系列 || ''), pg = i ? (q ? list[i - 1].品牌 + ' · ' : '') + (list[i - 1].系列 || '') : null; return (bySeries && g !== pg && g ? `<div class="grp">${esc(g)}</div>` : '') + rowHtml(p); }).join('') : '<div class="empty">沒有符合的品項</div>'}
      </div>
      ${S.pColsOpen ? colsPop() : ''}</div>`;
    function colsPop() {
      return `<div class="pop" role="dialog" aria-label="欄位設定"><h3>欄位設定</h3><span class="sub">勾選要顯示的欄位，拖曳 ⋮⋮ 或按 ↑↓ 換順序</span>
        <div class="cil">${S.pCols.map((c, i) => `<div class="ci ${c.on ? '' : 'off'}" draggable="true" data-ci="${i}"><span class="grip" aria-hidden="true">⋮⋮</span><label class="nm"><input type="checkbox" data-on="${i}" ${c.on ? 'checked' : ''}> ${esc(c.k)}</label>
          <button class="arr" data-up="${i}" aria-label="上移">↑</button><button class="arr" data-dn="${i}" aria-label="下移">↓</button></div>`).join('')}</div>
        <div class="add"><input id="newCol" placeholder="新增自訂欄位，例：經銷價" maxlength="20"><button class="btn dark" data-t="addcol">新增</button></div>
        <div class="btns"><button class="btn" data-t="colsx">取消</button><button class="btn dark" data-t="colsok">儲存設定</button></div>
        <span class="sub">設定存起來後，大家看到的欄位一樣</span></div>`;
    }
    const m = $main().querySelector('.pwrap');
    m.querySelector('.pills').onclick = e => { const b = e.target.closest('[data-b]'); if (b) { S.brand = b.dataset.b; S.q = ''; S.sel = null; viewPrices(); } };
    m.querySelector('.plist').onclick = e => { if (e.target.closest('input')) return; const b = e.target.closest('[data-p]'); if (b) { S.sel = b.dataset.p; viewPrices(); } };
    m.querySelector('.plist').oninput = e => {
      const t = e.target; if (!t.dataset.id) return;
      const p = all.find(x => x.品項ID === t.dataset.id), k = t.dataset.k, o = S.pChg[p.品項ID] = S.pChg[p.品項ID] || {};
      if (String(t.value) === String(p[k] == null ? '' : p[k])) delete o[k]; else o[k] = t.value;
      if (!Object.keys(o).length) delete S.pChg[p.品項ID];
      t.classList.toggle('chg', k in (S.pChg[p.品項ID] || {}));
      const n2 = Object.values(S.pChg).reduce((a, x) => a + Object.keys(x).length, 0), sb = m.querySelector('[data-t="save"]');
      if (sb) sb.innerHTML = '儲存' + (n2 ? `<span class="badge">${n2} 項修改</span>` : '');
    };
    m.onclick = e => {
      const b = e.target.closest('[data-t],[data-up],[data-dn]'); if (!b) return;
      if (b.dataset.up != null || b.dataset.dn != null) { const i = +(b.dataset.up != null ? b.dataset.up : b.dataset.dn), j = i + (b.dataset.up != null ? -1 : 1); if (j < 0 || j >= S.pCols.length) return; const c = S.pCols.splice(i, 1)[0]; S.pCols.splice(j, 0, c); viewPrices(); return; }
      const t = b.dataset.t;
      if (t === 'edit') { S.pEdit = true; S.pChg = {}; viewPrices(); }
      if (t === 'cancel') { if (Object.keys(S.pChg).length && !confirm('還有修改沒儲存，確定放棄？')) return; S.pEdit = false; S.pChg = {}; viewPrices(); }
      if (t === 'save') {
        const lst = Object.keys(S.pChg).map(id => ({ id, fields: S.pChg[id] }));
        if (!lst.length) { S.pEdit = false; viewPrices(); return; }
        run(b, async () => { const r = await write('setPriceFields', { list: lst, label: '網頁編輯' }); S.pChg = {}; S.pEdit = false; toast(`已儲存 ${r.updated} 個品項`); viewPrices(); });
      }
      if (t === 'cols') { S.pColsOpen = !S.pColsOpen; viewPrices(); }
      if (t === 'colsx') { S.pColsOpen = false; S.pCols = null; viewPrices(); }
      if (t === 'colsok') run(b, async () => { const r = await api('setPriceCols', { cols: S.pCols }); S.data.priceCols = r; S.pCols = null; S.pColsOpen = false; toast('欄位設定已儲存'); viewPrices(); });
      if (t === 'addcol') { const name = document.getElementById('newCol').value.trim(); if (!name) return; run(b, async () => { await api('addPriceColumn', { name }); await load(); S.pCols.push({ k: name, on: true }); toast('已新增欄位「' + name + '」，記得按「儲存設定」'); viewPrices(); }); }
    };
    const pop = m.querySelector('.pop');
    if (pop) {
      pop.onchange = e => { const i = e.target.dataset.on; if (i != null) { S.pCols[+i].on = e.target.checked; viewPrices(); } };
      let from = null;
      pop.ondragstart = e => { const c = e.target.closest('[data-ci]'); if (c) { from = +c.dataset.ci; e.dataTransfer.effectAllowed = 'move'; } };
      pop.ondragover = e => { if (from != null && e.target.closest('[data-ci]')) e.preventDefault(); };
      pop.ondrop = e => { const c = e.target.closest('[data-ci]'); if (from == null || !c) return; e.preventDefault(); const to = +c.dataset.ci, x = S.pCols.splice(from, 1)[0]; S.pCols.splice(to, 0, x); from = null; viewPrices(); };
    }
    const qi = document.getElementById('pq'); qi.oninput = () => { if (IME) return; S.q = qi.value; const p = qi.selectionStart; viewPrices(); const x = document.getElementById('pq'); x.focus(); x.setSelectionRange(p, p); };
    const p = S.sel && all.find(x => x.品項ID === S.sel);
    if (!p) { $side().innerHTML = ''; return; }
    const f = k => `<div class="kv"><span>${esc(k)}</span><b class="num">${p[k] === '' || p[k] == null ? '—' : k === '合清成本' ? money2(p[k]) : k === '毛利率' && isFinite(n(p[k])) ? (n(p[k]) * 100).toFixed(1) + '%' : isFinite(n(p[k])) && /價|成本|運費|毛利$/.test(k) ? money(p[k]) : esc(p[k])}</b></div>`;
    const KNOWN = ['進價（整組）', '單位成本', '常態成本', '合清成本', '私下報價', '門市售價', '定價', '導外價(tina/kuo)', '導外價(星郡)', '兩箱含運價', '毛利率', '運費', '毛利', '一箱罐數', '預計新進價', '預計新售價'];
    const extra = headers.filter(k => !KNOWN.includes(k) && has(p[k]));
    const bs = bOf(p.品項ID), tot = bs.reduce((a, b) => a + n(b.數量), 0);
    $side().innerHTML = `
      <div style="display:flex;flex-direction:column;gap:4px"><span class="sub">${esc(p.品牌)} · ${esc(p.分類 || '')}</span><span style="font-size:20px;font-weight:700">${esc(p.品名)}</span><span class="sub num">${esc(p.組合 || '')}${p.一箱罐數 ? ' · 一箱 ' + esc(p.一箱罐數) + ' 罐' : ''}</span></div>
      ${upNote(p, true)}
      <div style="display:flex;flex-direction:column;gap:10px"><span class="sec-title">成本（內部，報價單不顯示）</span>${has(p.常態成本) ? f('常態成本') + f('合清成本') + '<div class="sub">常態成本＝整箱進價；合清成本＝扣掉促銷贈罐與合約後贈 10% 的實際成本</div>' : ''}${f('進價（整組）')}${has(p.單位成本) ? f('單位成本') : ''}</div>
      <div class="box"><span class="sec-title">售價</span>${f('私下報價')}${f('門市售價')}${f('定價')}${['導外價(tina/kuo)', '導外價(星郡)', '兩箱含運價', '毛利率'].filter(k => has(p[k])).map(f).join('')}${extra.map(f).join('')}</div>
      ${isMilk(p) || bs.length ? `<div class="box" style="gap:8px"><div style="display:flex;justify-content:space-between;align-items:center"><span class="sec-title">效期批次</span><span class="sub">${bs.length ? `${bs.length} 批 · 共 ${money(tot)} 罐` : '尚未填寫'}</span></div>
        <table class="bt"><thead><tr><th>入庫日期</th><th>效期</th><th>數量</th><th></th><th></th></tr></thead><tbody>
        ${bs.map(b => { const d = daysLeft(b.效期); return `<tr><td>${esc(b.入庫日期) || '<span class="dim">未填</span>'}</td><td>${esc(b.效期)}</td><td class="num">${has(b.數量) ? money(b.數量) : '—'}</td>
          <td><span class="tagd ${d < 0 ? 'd-bad' : d <= 90 ? 'd-warn' : 'd-ok'}">${d < 0 ? '已過期' : '剩 ' + d + ' 天'}</span></td><td><button class="del" data-delb="${esc(b.批次ID)}" aria-label="刪除這批">×</button></td></tr>${b.貨號 || b.備註 ? `<tr class="bn"><td colspan="5">${esc([b.貨號, b.備註].filter(Boolean).join(' · '))}</td></tr>` : ''}`; }).join('')}
        </tbody></table>
        <div class="bform"><label><span>入庫日期</span><input type="date" id="bIn" value="${todayStr()}"></label><label><span>效期</span><input type="date" id="bExp"></label>
          <label><span>數量（罐）</span><input id="bQty" inputmode="numeric"></label><label><span>備註（口味、貨號）</span><input id="bNote"></label>
          <button class="btn dark" data-addb="1">加入這一批</button></div>
        <span class="sub" style="font-size:11px">剩 90 天內標橘色</span></div>` : ''}
      <div style="display:flex;flex-direction:column;gap:8px">${f('對應蝦皮貨號')}${has(p.其他貨號) ? f('其他貨號') : ''}${f('搭贈說明')}${p.備註 ? `<div class="sub">${esc(p.備註)}</div>` : ''}</div>
      <div class="btns"><button class="btn dark" data-act="use">用此價格建單</button></div>`;
    $side().onclick = e => {
      const db = e.target.closest('[data-delb]');
      if (db) { const b = bs.find(x => x.批次ID === db.dataset.delb); if (b && confirm(`刪除這一批？\n效期 ${b.效期}，數量 ${b.數量 || '—'}`)) run(db, async () => { await write('deleteBatch', { id: b.批次ID }); toast('已刪除'); viewPrices(); }); return; }
      const ab = e.target.closest('[data-addb]');
      if (ab) {
        const exp = document.getElementById('bExp').value; if (!exp) { toast('請填效期'); return; }
        run(ab, async () => { await write('saveBatch', { batch: { itemId: p.品項ID, inDate: document.getElementById('bIn').value, exp, qty: document.getElementById('bQty').value, note: document.getElementById('bNote').value } }); toast('已加入批次'); viewPrices(); });
        return;
      }
      if (!e.target.closest('[data-act="use"]')) return;
      S.draft = S.draft || newDraft();
      const it = blankItem(); Object.assign(it, { name: pName(p), sku: p.對應蝦皮貨號 || '', price: n(pPrice(p)), unitCost: n(pCost(p)), priceSource: '報價表標準價', costSource: '成本：報價表' });
      const rule = milkRule(it.name); if (rule || /奶水/.test(p.分類 || '')) { it.cans = n(p.一箱罐數) || n(rule && rule.每箱罐數) || 24; it.autoCans = true; }
      if (S.draft.items.length === 1 && !S.draft.items[0].name) S.draft.items = [it]; else S.draft.items.push(it);
      go('create');
    };
  }

  /* ---------- 人員管理（管理者） ---------- */
  async function viewStaff() {
    $main().innerHTML = '<header class="head"><h1>人員管理</h1></header><div class="card empty">載入中…</div>'; $side().innerHTML = '';
    try { S.staffList = await api('listStaffAdmin'); } catch (e) { toast(e.message); return; }
    $main().innerHTML = `<header class="head"><div style="display:flex;flex-direction:column;gap:4px"><h1>人員管理</h1><span class="sub">登入頁只會顯示「啟用」的人員</span></div></header>
      <div class="list">${S.staffList.map(s => `<div class="row" style="grid-template-columns:1.4fr 1fr auto auto"><b>${esc(s.姓名)}</b><span class="sub">${esc(s.角色 || '一般')}</span>
        <button class="btn" style="min-height:40px" data-reset="${esc(s.姓名)}">重設密碼</button>
        <button class="btn" style="min-height:40px" data-active="${esc(s.姓名)}" data-v="${String(s.啟用) === 'false' || s.啟用 === false ? '1' : '0'}">${String(s.啟用) === 'false' || s.啟用 === false ? '啟用' : '停用'}</button></div>`).join('')}</div>`;
    $side().innerHTML = `<span style="font-size:20px;font-weight:700">新增人員</span>
      <form id="addStaff" style="display:flex;flex-direction:column;gap:12px">
        <label class="field"><span>姓名</span><input name="name" required></label>
        <label class="field"><span>角色</span><select name="role"><option>一般</option><option>管理者</option></select></label>
        <label class="field"><span>初始密碼（至少 6 碼）</span><input name="password" type="password" minlength="6" required autocomplete="new-password"></label>
        <button class="btn dark">新增</button></form>`;
    $main().querySelector('.list').onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.reset) { const pw = prompt('輸入 ' + b.dataset.reset + ' 的新密碼（至少 6 碼）'); if (pw) run(b, async () => { await api('resetPassword', { name: b.dataset.reset, password: pw }); toast('已重設'); viewStaff(); }); }
      if (b.dataset.active) run(b, async () => { await api('setStaffActive', { name: b.dataset.active, active: b.dataset.v === '1' }); toast('已更新'); viewStaff(); });
    };
    const f = document.getElementById('addStaff');
    f.onsubmit = e => { e.preventDefault(); const fd = new FormData(f); run(f.querySelector('button'), async () => { await api('addStaff', { name: fd.get('name'), role: fd.get('role'), password: fd.get('password') }); toast('已新增'); viewStaff(); }); };
  }

  function viewAccount() {
    $main().innerHTML = `<header class="head"><div style="display:flex;flex-direction:column;gap:4px"><h1>我的帳號</h1><span class="sub">${esc(S.user.name)} · ${esc(S.user.role)}</span></div></header>
      <form class="card" id="pwForm" style="display:flex;flex-direction:column;gap:12px;max-width:420px">
        <span class="sec-title">變更密碼</span>
        <label class="field"><span>目前密碼</span><input name="old" type="password" required autocomplete="current-password"></label>
        <label class="field"><span>新密碼（至少 6 碼）</span><input name="new1" type="password" minlength="6" required autocomplete="new-password"></label>
        <label class="field"><span>再輸入一次新密碼</span><input name="new2" type="password" minlength="6" required autocomplete="new-password"></label>
        <button class="btn dark">更新密碼</button></form>`;
    $side().innerHTML = '';
    const f = document.getElementById('pwForm');
    f.onsubmit = e => { e.preventDefault(); const fd = new FormData(f); if (fd.get('new1') !== fd.get('new2')) { toast('兩次輸入的新密碼不同'); return; } run(f.querySelector('button'), async () => { await api('changePassword', { oldPassword: fd.get('old'), newPassword: fd.get('new1') }); toast('密碼已更新'); f.reset(); f.querySelector('button').disabled = false; f.querySelector('button').textContent = '更新密碼'; }); };
  }

  /* ---------- 啟動 ---------- */
  window.addEventListener('hashchange', () => { const r = location.hash.slice(1); if (r && r !== S.route && S.user) { S.route = r; S.sel = null; render(); } });
  const h = location.hash.slice(1); if (h) S.route = h;
  if (S.user) render(); else renderLogin();
})();
