/**
 * 信男藥局 私下訂單系統 — 後端（Google Apps Script，綁定「信男藥局_私下訂單系統_資料庫」）
 *
 * 部署：擴充功能 > Apps Script，貼上本檔與 Setup.gs → 部署 > 新增部署作業 > 網頁應用程式
 *       執行身分：我；存取權：所有人。把網址填進前端 config.js。
 * 金鑰一律放「專案設定 > 指令碼屬性」：LINE_CHANNEL_TOKEN、LINE_GROUP_ID（選用）。
 */

const SHEETS = {
  orders: '訂單', items: '訂單明細', customers: '客戶', quotes: '報價紀錄',
  products: '商品', aliases: '商品別名', payments: '收款紀錄', shipments: '出貨紀錄',
  settings: '設定', staff: '人員', reminders: '回購提醒', milk: '奶水品項',
  priceTable: '報價表', quoteDocs: '報價單', batches: '效期批次', log: '操作紀錄', lineLog: 'LINE群組紀錄'
};

const SESSION_HOURS = 6;
const REMIND_DAYS_BEFORE = 5;
const TZ = 'Asia/Taipei';
const WRITE_ACTIONS = ['createOrder', 'shipOrder', 'markPaid', 'markComplete', 'updateReminder', 'saveQuoteDoc', 'saveBatch', 'deleteBatch', 'updateOrder', 'voidOrder'];
const PROFIT_SS_ID = '1qQ7Z5tbdE980BKkkNjm98pEXC9yrj8fOp188l4p5qNo'; // 蝦皮獲利計算表（唯讀）
const INVENTORY_SS_ID = '1qd8U4C5Hxnuq23oQsUht_7hpGE85lpz2D-nyc8v-_5g'; // 庫存效期盤點系統（唯讀）

/* ---------------- 入口 ---------------- */

function doGet() {
  return json_({ ok: true, service: '信男藥局 私下訂單系統 API' });
}

function doPost(e) {
  let body = {};
  try { body = JSON.parse(e.postData.contents || '{}'); } catch (err) { return json_({ ok: false, error: '格式錯誤' }); }

  // LINE webhook：只記錄群組 ID（機器人被加進群組時），供管理者設定推播對象
  if (body.events && body.destination) return handleLineWebhook_(body);

  const action = body.action;
  try {
    if (action === 'listStaff') return json_({ ok: true, data: listStaffNames_() });
    if (action === 'login') return json_(login_(body.name, body.password));

    const user = checkSession_(body.token);
    if (!user) return json_({ ok: false, error: '登入已過期，請重新登入', code: 'AUTH' });

    const handlers = {
      logout: () => { CacheService.getScriptCache().remove('s_' + body.token); return {}; },
      bootstrap: () => bootstrap_(user),
      searchProducts: () => searchProducts_(body.keyword),
      productIndex: () => productIndex_(),
      productImages: () => productImages_(),
      createOrder: () => withLock_(() => createOrder_(body.order, user)),
      updateOrder: () => withLock_(() => updateOrder_(body.orderNo, body.order, user)),
      voidOrder: () => adminOnly_(user, () => withLock_(() => voidOrder_(body.orderNo, body.reason, user))),
      shipOrder: () => withLock_(() => shipOrder_(body.shipment, user)),
      markPaid: () => withLock_(() => markPaid_(body.payment, user)),
      markComplete: () => withLock_(() => markComplete_(body.orderNo, user)),
      saveBatch: () => withLock_(() => saveBatch_(body.batch, user)),
      deleteBatch: () => withLock_(() => deleteBatch_(body.id, user)),
      saveQuoteDoc: () => withLock_(() => saveQuoteDoc_(body.doc, user)),
      updateReminder: () => withLock_(() => updateReminder_(body.reminder, user)),
      changePassword: () => changePassword_(user, body.oldPassword, body.newPassword),
      // 管理者
      addStaff: () => adminOnly_(user, () => addStaff_(body.name, body.role, body.password)),
      resetPassword: () => adminOnly_(user, () => setPassword_(body.name, body.password)),
      setStaffActive: () => adminOnly_(user, () => setStaffActive_(body.name, body.active)),
      setPlannedPrices: () => adminOnly_(user, () => withLock_(() => setPlannedPrices_(user, body.list || []))),
      setPriceFields: () => adminOnly_(user, () => withLock_(() => setPriceFields_(user, body.list || [], body.label || ''))),
      setPriceCols: () => adminOnly_(user, () => setPriceCols_(user, body.cols || [])),
      addPriceColumn: () => adminOnly_(user, () => withLock_(() => addPriceColumn_(user, body.name))),
      remapBatches: () => adminOnly_(user, () => withLock_(() => remapBatches_(user, !!body.dryRun))),
      profitMilk: () => adminOnly_(user, () => profitMilk_()),
      importBatches: () => adminOnly_(user, () => withLock_(() => importBatches_(user, !!body.dryRun, body.map || {}))),
      addPriceRows: () => adminOnly_(user, () => withLock_(() => addPriceRows_(user, body.rows || [], !!body.dryRun))),
      importPriceItems: () => adminOnly_(user, () => withLock_(() => importPriceItems_(user, body.brands || [], body.category || '', !!body.dryRun))),
      bulkComplete: () => adminOnly_(user, () => withLock_(() => bulkComplete_(user, !!body.dryRun))),
      listStaffAdmin: () => adminOnly_(user, () => readTable_(SHEETS.staff).rows.map(r => ({ 姓名: r['姓名'], 角色: r['角色'], 啟用: r['啟用'] })))
    };
    if (!handlers[action]) return json_({ ok: false, error: '未知的操作：' + action });
    const data = handlers[action]();
    // 寫入後順便回傳最新資料，前端不必再多發一次請求
    if (body.withBoot && WRITE_ACTIONS.indexOf(action) >= 0) return json_({ ok: true, data: data, boot: bootstrap_(user) });
    return json_({ ok: true, data: data });
  } catch (err) {
    return json_({ ok: false, error: String(err.message || err) });
  }
}

/* 商品圖：雲端硬碟「私下訂單系統/商品圖/網頁」內的 <品項ID>.webp，只給登入者（data URL，逐檔快取 6 小時） */
function productImages_() {
  const folderId = PropertiesService.getScriptProperties().getProperty('IMG_FOLDER_ID');
  let folder = folderId ? DriveApp.getFolderById(folderId) : null;
  if (!folder) {
    const path = ['私下訂單系統', '商品圖', '網頁'];
    let it = DriveApp.getFoldersByName(path[0]);
    if (!it.hasNext()) return {};
    folder = it.next();
    for (let i = 1; i < path.length; i++) { it = folder.getFoldersByName(path[i]); if (!it.hasNext()) return {}; folder = it.next(); }
    PropertiesService.getScriptProperties().setProperty('IMG_FOLDER_ID', folder.getId());
  }
  const cache = CacheService.getScriptCache(), out = {};
  const files = folder.getFiles();
  while (files.hasNext()) {
    const f = files.next(), m = f.getName().match(/^(Q\d+)\.(webp|png|jpe?g)$/i);
    if (!m) continue;
    const key = 'img_' + f.getId() + '_' + f.getLastUpdated().getTime();
    let url = cache.get(key);
    if (!url) { const b = f.getBlob(); url = 'data:' + b.getContentType() + ';base64,' + Utilities.base64Encode(b.getBytes()); if (url.length < 95000) cache.put(key, url, 21600); }
    out[m[1]] = url;
  }
  return out;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

/* ---------------- 表格工具（以標題列定位欄位） ---------------- */

function sheet_(name) {
  const sh = SpreadsheetApp.getActive().getSheetByName(name);
  if (!sh) throw new Error('找不到分頁：' + name);
  return sh;
}

function readTable_(name) {
  const sh = sheet_(name);
  const values = sh.getDataRange().getValues();
  const headers = (values.shift() || []).map(h => String(h).trim());
  const rows = values
    .map((v, i) => {
      const o = { _row: i + 2 };
      headers.forEach((h, j) => {
        if (!h) return;
        const value = v[j];
        if (h.includes('電話') && typeof value === 'number') {
          const digits = String(value);
          o[h] = /^9\d{8}$/.test(digits) ? '0' + digits : digits;
        } else {
          o[h] = value instanceof Date ? fmtDate_(value) : value;
        }
      });
      return o;
    })
    .filter(o => headers.some(h => h && o[h] !== '' && o[h] !== null));
  return { sh, headers, rows };
}

function writePhone_(cell, value) {
  cell.setNumberFormat('@').setValue(value == null ? '' : String(value));
}

function appendRow_(name, obj) {
  const sh = sheet_(name);
  const headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(h => String(h).trim());
  const phoneCols = [];
  const values = headers.map((h, i) => {
    const value = h in obj ? obj[h] : '';
    if (!h.includes('電話')) return value;
    phoneCols.push(i);
    // 新列尚未設定格式，先用文字前綴保留號碼，再用原值寫入純文字格。
    return value == null || value === '' ? '' : "'" + value;
  });
  sh.appendRow(values);
  if (phoneCols.length && values.some(v => v != null && v !== '')) {
    const row = sh.getLastRow();
    phoneCols.forEach(i => writePhone_(sh.getRange(row, i + 1), obj[headers[i]]));
  }
  dropCache_(name);
}

function updateRow_(table, rowNum, patch) {
  Object.keys(patch).forEach(k => {
    const col = table.headers.indexOf(k);
    if (col < 0) return;
    const cell = table.sh.getRange(rowNum, col + 1);
    if (k.includes('電話')) writePhone_(cell, patch[k]);
    else cell.setValue(patch[k]);
  });
  dropCache_(table.sh.getName());
}

/** 分頁缺少的欄位補在最右邊（只加標題，不動既有資料） */
function ensureCols_(name, cols) {
  const sh = sheet_(name);
  const headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(h => String(h).trim());
  const miss = cols.filter(c => headers.indexOf(c) < 0);
  if (miss.length) { sh.getRange(1, headers.length + 1, 1, miss.length).setValues([miss]); dropCache_(name); }
}

/** B2B 統編與發票抬頭：統編須為 8 位數字；前面加 ' 讓試算表保留開頭的 0 */
function b2bInfo_(o) {
  if (o.type !== 'B2B') return { taxId: '', title: '' };
  const taxId = String(o.customer.taxId || '').replace(/\s/g, ''), title = String(o.customer.title || '').trim().slice(0, 100);
  if (taxId && !/^\d{8}$/.test(taxId)) throw new Error('統編要是 8 位數字');
  return { taxId, title };
}
const txt_ = v => (v ? "'" + v : '');

/** 建單／修改時，把統編與抬頭記到客戶資料（有填才覆寫） */
function saveCustB2b_(cust, c, b) {
  if (!c || (!b.taxId && !b.title)) return;
  const p = {}; if (b.taxId) p['統編'] = txt_(b.taxId); if (b.title) p['發票抬頭'] = b.title;
  updateRow_(cust, c._row, p);
}

/* ---------------- 讀取快取（加速）----------------
 * 每個分頁的內容暫存 60 秒；網頁寫入時立即清掉該分頁的暫存，
 * 有人直接在試算表手動修改時，最多 60 秒後網頁就會看到。
 */
const CACHE_SEC = 60;
function cacheGetJson_(key) {
  const c = CacheService.getScriptCache(), head = c.get(key);
  if (!head) return null;
  const n = Number(head); if (!n) return null;
  const keys = []; for (let i = 0; i < n; i++) keys.push(key + '_' + i);
  const parts = c.getAll(keys); let str = '';
  for (let i = 0; i < n; i++) { if (parts[keys[i]] == null) return null; str += parts[keys[i]]; }
  try { return JSON.parse(str); } catch (e) { return null; }
}
function cachePutJson_(key, value, sec) {
  const str = JSON.stringify(value), size = 25000, obj = {};
  const n = Math.ceil(str.length / size) || 1;
  if (n > 80) return;
  for (let i = 0; i < n; i++) obj[key + '_' + i] = str.slice(i * size, (i + 1) * size);
  try { const c = CacheService.getScriptCache(); c.putAll(obj, sec); c.put(key, String(n), sec); } catch (e) { /* 快取失敗不影響功能 */ }
}
function dropCache_(name) { try { CacheService.getScriptCache().remove('t_' + name); } catch (e) { } }
/** 給畫面用的讀取（有暫存）；寫入流程請直接用 readTable_ 拿最新資料 */
function cachedRows_(name, optional) {
  const key = 't_' + name, hit = cacheGetJson_(key);
  if (hit) return hit;
  const rows = optional && !SpreadsheetApp.getActive().getSheetByName(name) ? [] : readTable_(name).rows;
  cachePutJson_(key, rows, CACHE_SEC);
  return rows;
}

function fmtDate_(d) { return Utilities.formatDate(d, TZ, 'yyyy-MM-dd'); }
function today_() { return fmtDate_(new Date()); }
function now_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm'); }
function addDays_(dateStr, n) { const d = new Date(dateStr + 'T00:00:00+08:00'); d.setDate(d.getDate() + n); return fmtDate_(d); }
function num_(v) { const n = Number(String(v).replace(/[,$\s]/g, '')); return isFinite(n) ? n : 0; }

function nextId_(rows, field, prefix, width) {
  let max = 0;
  rows.forEach(r => { const m = String(r[field] || '').match(new RegExp('^' + prefix + '(\\d+)$')); if (m) max = Math.max(max, +m[1]); });
  return prefix + String(max + 1).padStart(width, '0');
}

function log_(user, action, detail) {
  try { appendRow_(SHEETS.log, { 時間: now_(), 人員: user.name, 操作: action, 內容: detail }); } catch (e) { /* 沒有操作紀錄分頁時略過 */ }
}

/* ---------------- 登入 ---------------- */

function hash_(password, salt) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + '|' + password, Utilities.Charset.UTF_8);
  return bytes.map(b => ('0' + (b & 0xff).toString(16)).slice(-2)).join('');
}

function listStaffNames_() {
  return readTable_(SHEETS.staff).rows.filter(r => r['啟用'] !== false && String(r['啟用']) !== 'FALSE').map(r => r['姓名']);
}

function login_(name, password) {
  const cache = CacheService.getScriptCache();
  const failKey = 'fail_' + name;
  const fails = Number(cache.get(failKey) || 0);
  if (fails >= 5) return { ok: false, error: '密碼錯誤次數過多，請 10 分鐘後再試' };

  const r = readTable_(SHEETS.staff).rows.find(x => x['姓名'] === name);
  if (!r || String(r['啟用']) === 'FALSE' || r['啟用'] === false) return { ok: false, error: '找不到此人員' };
  if (!r['密碼雜湊']) return { ok: false, error: '此人員尚未設定密碼，請管理者設定' };
  if (hash_(String(password || ''), r['鹽']) !== r['密碼雜湊']) {
    cache.put(failKey, String(fails + 1), 600);
    return { ok: false, error: '密碼錯誤' };
  }
  cache.remove(failKey);
  const token = Utilities.getUuid();
  const user = { name: r['姓名'], role: r['角色'] || '一般' };
  cache.put('s_' + token, JSON.stringify(user), SESSION_HOURS * 3600);
  return { ok: true, data: { token, user } };
}

function checkSession_(token) {
  if (!token) return null;
  const s = CacheService.getScriptCache().get('s_' + token);
  return s ? JSON.parse(s) : null;
}

function adminOnly_(user, fn) {
  if (user.role !== '管理者') throw new Error('需要管理者權限');
  return fn();
}

function setPassword_(name, password) {
  if (!password || String(password).length < 6) throw new Error('密碼至少 6 碼');
  const t = readTable_(SHEETS.staff);
  const r = t.rows.find(x => x['姓名'] === name);
  if (!r) throw new Error('找不到人員：' + name);
  const salt = Utilities.getUuid();
  updateRow_(t, r._row, { 鹽: salt, 密碼雜湊: hash_(String(password), salt) });
  return {};
}

function addStaff_(name, role, password) {
  if (!name) throw new Error('請輸入姓名');
  const t = readTable_(SHEETS.staff);
  if (t.rows.some(x => x['姓名'] === name)) throw new Error('已有同名人員');
  appendRow_(SHEETS.staff, { 姓名: name, 角色: role || '一般', 啟用: true, 建立日期: today_() });
  setPassword_(name, password);
  return {};
}

function setStaffActive_(name, active) {
  const t = readTable_(SHEETS.staff);
  const r = t.rows.find(x => x['姓名'] === name);
  if (!r) throw new Error('找不到人員');
  updateRow_(t, r._row, { 啟用: !!active });
  return {};
}

function changePassword_(user, oldPw, newPw) {
  const r = readTable_(SHEETS.staff).rows.find(x => x['姓名'] === user.name);
  if (!r || hash_(String(oldPw || ''), r['鹽']) !== r['密碼雜湊']) throw new Error('目前密碼不正確');
  return setPassword_(user.name, newPw);
}

/* ---------------- 讀取資料 ---------------- */

function bootstrap_(user) {
  let settings = cacheGetJson_('t_' + SHEETS.settings);
  if (!settings) { settings = readSettings_(); cachePutJson_('t_' + SHEETS.settings, settings, CACHE_SEC); }
  const T = n => cachedRows_(n), O = n => cachedRows_(n, true);
  return {
    user, settings, orders: T(SHEETS.orders), items: T(SHEETS.items), customers: T(SHEETS.customers), quotes: T(SHEETS.quotes),
    shipments: T(SHEETS.shipments), payments: T(SHEETS.payments), reminders: O(SHEETS.reminders), milk: O(SHEETS.milk),
    priceTable: O(SHEETS.priceTable), quoteDocs: O(SHEETS.quoteDocs), batches: O(SHEETS.batches), priceCols: priceCols_(), aliases: O(SHEETS.aliases), remindDaysBefore: REMIND_DAYS_BEFORE, today: today_()
  };
}

function optionalTable_(name) {
  return SpreadsheetApp.getActive().getSheetByName(name) ? readTable_(name).rows : [];
}

function readSettings_() {
  const sh = sheet_(SHEETS.settings);
  const v = sh.getDataRange().getValues();
  const headers = v.shift() || [];
  const out = {};
  headers.forEach((h, j) => { if (h) out[String(h).trim()] = v.map(r => r[j]).filter(x => x !== '' && x !== null); });
  return out;
}

/** 商品主檔很大（4,000 多筆），不放進 bootstrap，建單時依關鍵字查前 30 筆 */
function searchProducts_(keyword) {
  const k = String(keyword || '').trim().toLowerCase();
  if (k.length < 1) return [];
  const words = k.split(/\s+/);
  const out = [];
  const rows = readTable_(SHEETS.products).rows;
  for (let i = 0; i < rows.length && out.length < 30; i++) {
    const text = Object.keys(rows[i]).filter(h => h !== '_row').map(h => rows[i][h]).join(' ').toLowerCase();
    if (words.every(w => text.indexOf(w) >= 0)) out.push(rows[i]);
  }
  return out;
}

/**
 * 建單用的精簡商品清單（貨號、品名、成本、品牌、規格），登入後一次下載，前端即時搜尋。
 * 快取 10 分鐘，避免每次都讀 4,000 多列。
 */
function productIndex_() {
  const hit = cacheGetJson_('prodIdx');
  if (hit) return hit;
  const t = readTable_(SHEETS.products);
  const pick = re => t.headers.find(h => re.test(h)) || '';
  const kSku = t.headers.indexOf('商品貨號') >= 0 ? '商品貨號' : pick(/貨號|編號|SKU/i);
  const kName = pick(/商品名稱|品名|名稱/), kCost = pick(/成本/), kBrand = pick(/品牌|廠牌/), kSpec = pick(/規格|容量/);
  const out = t.rows.map(r => [r[kSku] || '', r[kName] || '', kCost ? r[kCost] : '', kBrand ? r[kBrand] : '', kSpec ? r[kSpec] : ''])
    .filter(x => x[0] || x[1]);
  cachePutJson_('prodIdx', out, 600);
  return out;
}

/**
 * 一次性整理舊訂單進度（管理者）：訂單日期早於今天的訂單
 * - 出貨狀態一律改為「已完成」
 * - 付款狀態「待付款」「待確認」「未付款」改為「已付款」
 * 今天建立的訂單不動。dryRun 只回傳會變動的清單，不寫入。
 */
/* 報價單（可修改、儲存）：每張訂單一列，內容存 JSON；只影響報價單，不改訂單。報價單不列折扣。 */
function saveQuoteDoc_(doc, user) {
  if (!doc || !doc.orderNo) throw new Error('缺少訂單編號');
  const ss = SpreadsheetApp.getActive(); const H = ['訂單編號', '客戶', '合計', '內容', '更新時間', '更新人'];
  let sh = ss.getSheetByName(SHEETS.quoteDocs);
  if (!sh) { sh = ss.insertSheet(SHEETS.quoteDocs); sh.getRange(1, 1, 1, H.length).setValues([H]); sh.setFrozenRows(1); }
  const str = v => String(v == null ? '' : v).trim();
  const items = (doc.items || []).filter(i => str(i.name)).map(i => ({ name: str(i.name), unit: str(i.unit), qty: num_(i.qty), price: num_(i.price) }));
  const clean = { orderNo: str(doc.orderNo), date: str(doc.date), customer: str(doc.customer), contact: str(doc.contact), phone: str(doc.phone),
    address: str(doc.address), title: str(doc.title), taxId: str(doc.taxId), tax: doc.tax === 'B2B' ? 'B2B' : 'B2C', items, shipping: num_(doc.shipping), note: str(doc.note), payment: str(doc.payment) };
  // 價格一律含稅（未稅與稅額由總計回推）
  const sum = items.reduce((a, i) => a + i.qty * i.price, 0) + clean.shipping;
  const total = sum;
  const row = { 訂單編號: clean.orderNo, 客戶: clean.customer, 合計: total, 內容: JSON.stringify(clean), 更新時間: now_(), 更新人: user.name };
  const t = readTable_(SHEETS.quoteDocs), old = t.rows.find(r => String(r['訂單編號']) === clean.orderNo);
  if (old) updateRow_(t, old._row, row); else appendRow_(SHEETS.quoteDocs, row);
  log_(user, '儲存報價單', clean.orderNo + ' 合計 ' + total);
  return clean;
}

/* 從「商品」主檔把指定品牌整批加進報價表（不含圖片）。
 * 同名（忽略｜∣|/空白差異）只加一次；報價表已有的貨號或品名跳過；不動既有列。 */
function importPriceItems_(user, brands, category, dryRun) {
  if (!brands.length) throw new Error('請指定品牌');
  const prod = readTable_(SHEETS.products);
  const pick = re => prod.headers.find(h => re.test(h)) || '';
  const kSku = prod.headers.indexOf('商品貨號') >= 0 ? '商品貨號' : pick(/貨號|編號|SKU/i);
  const kName = pick(/商品名稱|品名|名稱/), kCost = pick(/成本/), kPrivate = pick(/私下標準價/), kList = pick(/蝦皮售價|售價|定價/);
  const pt = readTable_(SHEETS.priceTable);
  const key = s => String(s || '').replace(/[｜∣|\/\s　_\-]/g, '').toLowerCase();
  const haveSku = new Set(pt.rows.map(r => String(r['對應蝦皮貨號'] || '')).filter(Boolean));
  const haveName = new Set(pt.rows.map(r => key(r['品名'])));
  let maxQ = 0; pt.rows.forEach(r => { const m = /^Q(\d+)$/.exec(r['品項ID'] || ''); if (m) maxQ = Math.max(maxQ, +m[1]); });
  const add = [], skipped = { 已存在: 0, 重複: 0, 非商品: 0 };
  prod.rows.forEach(r => {
    const name = String(r[kName] || '').trim(), sku = String(r[kSku] || '').trim();
    const brand = brands.find(b => name.indexOf(b) >= 0); if (!brand) return;
    if (/直播限定|備註品項/.test(name)) { skipped.非商品++; return; }
    if (haveSku.has(sku) || haveName.has(key(name))) { skipped.已存在++; return; }
    if (add.some(a => key(a.品名) === key(name))) { skipped.重複++; return; }
    const m = /(\d+)\s*入/.exec(name);
    add.push({ 品項ID: 'Q' + String(++maxQ).padStart(3, '0'), 品牌: brand, 分類: category, 品名: name, 組合: m ? m[1] + '入' : '',
      '進價（整組）': kCost ? r[kCost] : '', 門市售價: kPrivate ? r[kPrivate] : '', 定價: kList ? r[kList] : '', 對應蝦皮貨號: sku });
  });
  const byBrand = {}; add.forEach(a => byBrand[a.品牌] = (byBrand[a.品牌] || 0) + 1);
  if (dryRun) return { productHeaders: prod.headers, priceCols: [kPrivate, kList], count: add.length, byBrand, skipped, sample: add.slice(0, 5) };
  if (add.length) {
    const sh = pt.sh, start = sh.getLastRow() + 1;
    sh.getRange(start, 1, add.length, pt.headers.length).setValues(add.map(a => pt.headers.map(h => (h in a ? a[h] : ''))));
  }
  dropCache_(SHEETS.priceTable);
  log_(user, '報價表新增品項', JSON.stringify(byBrand));
  return { added: add.length, byBrand, skipped };
}

/* ---------- 報價表欄位設定（存在指令碼屬性，所有人共用）---------- */
function priceCols_() { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('PRICE_COLS') || '[]'); } catch (e) { return []; } }
function setPriceCols_(user, cols) {
  const clean = cols.filter(c => c && c.k).map(c => ({ k: String(c.k).trim(), on: !!c.on }));
  PropertiesService.getScriptProperties().setProperty('PRICE_COLS', JSON.stringify(clean));
  log_(user, '報價表欄位設定', clean.filter(c => c.on).map(c => c.k).join('、'));
  return clean;
}
function addPriceColumn_(user, name) {
  name = String(name || '').trim(); if (!name) throw new Error('請輸入欄位名稱');
  if (/[\n\r]/.test(name) || name.length > 20) throw new Error('欄位名稱太長');
  const sh = sheet_(SHEETS.priceTable);
  const headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(h => String(h).trim());
  if (headers.indexOf(name) >= 0) throw new Error('已經有「' + name + '」欄位');
  sh.getRange(1, headers.length + 1).setValue(name); dropCache_(SHEETS.priceTable);
  log_(user, '報價表新增欄位', name);
  return { name };
}

/* ---------- 效期批次（奶水）---------- */
const BATCH_H = ['批次ID', '品項ID', '品名', '貨號', '入庫日期', '效期', '數量', '備註', '來源', '更新時間', '更新人'];
function batchSheet_() {
  const ss = SpreadsheetApp.getActive(); let sh = ss.getSheetByName(SHEETS.batches);
  if (!sh) { sh = ss.insertSheet(SHEETS.batches); sh.getRange(1, 1, 1, BATCH_H.length).setValues([BATCH_H]); sh.setFrozenRows(1); sh.getRange('E:F').setNumberFormat('@'); }
  return sh;
}
function saveBatch_(b, user) {
  if (!b || !b.itemId) throw new Error('缺少品項');
  const str = v => String(v == null ? '' : v).trim(), d = v => { v = str(v); if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error('日期格式要像 2027-03-01'); return v; };
  const exp = d(b.exp); if (!exp) throw new Error('請填效期');
  batchSheet_();
  const pt = readTable_(SHEETS.priceTable).rows.find(r => r['品項ID'] === b.itemId); if (!pt) throw new Error('找不到品項');
  const t = readTable_(SHEETS.batches);
  const row = { 品項ID: b.itemId, 品名: pt['品名'], 貨號: str(b.sku), 入庫日期: d(b.inDate), 效期: exp, 數量: b.qty === '' || b.qty == null ? '' : num_(b.qty), 備註: str(b.note), 更新時間: now_(), 更新人: user.name };
  const old = b.id && t.rows.find(r => r['批次ID'] === b.id);
  if (old) updateRow_(t, old._row, row);
  else { row.批次ID = nextId_(t.rows, '批次ID', 'B', 5); row.來源 = '手動'; appendRow_(SHEETS.batches, row); }
  log_(user, old ? '修改效期批次' : '新增效期批次', pt['品名'] + ' 效期 ' + exp + ' 數量 ' + row.數量);
  return Object.assign({ 批次ID: old ? b.id : row.批次ID }, row);
}
function deleteBatch_(id, user) {
  const t = readTable_(SHEETS.batches), r = t.rows.find(x => x['批次ID'] === id); if (!r) throw new Error('找不到這個批次');
  t.sh.deleteRow(r._row); dropCache_(SHEETS.batches);
  log_(user, '刪除效期批次', r['品名'] + ' 效期 ' + r['效期'] + ' 數量 ' + r['數量']);
  return { id };
}
/* 讀蝦皮獲利計算表「D營養補充」分頁（唯讀），給奶水品名／貨號核對用 */
function profitMilk_() {
  const sh = SpreadsheetApp.openById(PROFIT_SS_ID).getSheetByName('📦 D營養補充');
  return sh.getDataRange().getDisplayValues().filter(r => r.some(x => x !== ''));
}

/* 貨號 → 報價表品項（主要貨號＋「其他貨號」，以頓號／逗號／空白分隔） */
function skuIndex_(pt, out) {
  pt.forEach(r => String(r['其他貨號'] || '').split(/[、,，\s]+/).concat([String(r['對應蝦皮貨號'] || '')]).map(x => x.trim()).filter(Boolean).forEach(k => { out[k] = r; }));
  return out;
}
/* 依目前貨號對照，把效期批次重新歸到正確品項（只動品項ID、品名） */
function remapBatches_(user, dryRun) {
  const bySku = skuIndex_(readTable_(SHEETS.priceTable).rows, {});
  const t = readTable_(SHEETS.batches), moved = [];
  t.rows.forEach(r => { const p = bySku[String(r['貨號'] || '').trim()]; if (p && p['品項ID'] !== r['品項ID']) moved.push({ r, p }); });
  if (!dryRun) { moved.forEach(x => updateRow_(t, x.r._row, { 品項ID: x.p['品項ID'], 品名: x.p['品名'] })); if (moved.length) log_(user, '效期批次重新歸類', moved.length + ' 筆'); }
  return { moved: moved.map(x => x.r['貨號'] + '：' + x.r['品名'] + ' → ' + x.p['品名']) };
}

/* 從「庫存效期盤點系統」的效期批次分頁（唯讀）帶入奶水批次：依產品貨號對到報價表的「對應蝦皮貨號」。
 * 同貨號同效期只取最後更新那筆；無效期、已帶入過的略過。不會改動來源試算表。 */
function importBatches_(user, dryRun, map) {
  const src = SpreadsheetApp.openById(INVENTORY_SS_ID).getSheetByName('效期批次');
  const v = src.getDataRange().getValues(), h = v.shift().map(x => String(x).trim()), c = k => h.indexOf(k);
  const D = x => x instanceof Date ? fmtDate_(x) : String(x || '').trim();
  const pt = readTable_(SHEETS.priceTable).rows, bySku = {};
  skuIndex_(pt, bySku);
  const latest = {};
  v.forEach(r => {
    const sku = String(r[c('產品貨號')] || '').trim(), exp = D(r[c('效期')]);
    if (!/^D/.test(sku) || !/^\d{4}-\d{2}-\d{2}$/.test(exp)) return;
    const k = sku + '|' + exp, upd = D(r[c('最後更新日')]);
    if (!latest[k] || upd >= latest[k].upd) latest[k] = { sku, exp, upd, qty: r[c('批次庫存')], name: String(r[c('商品名稱')] || '') };
  });
  batchSheet_(); const t = readTable_(SHEETS.batches);
  const have = new Set(t.rows.map(r => r['貨號'] + '|' + r['效期']));
  const add = [], unmapped = [];
  let n = 0; t.rows.forEach(r => { const m = /^B(\d+)$/.exec(r['批次ID'] || ''); if (m) n = Math.max(n, +m[1]); });
  Object.keys(latest).forEach(k => {
    const x = latest[k], p = bySku[x.sku] || (map[x.sku] && pt.find(r => r['品項ID'] === map[x.sku]));
    if (!p) { unmapped.push(x.sku + ' ' + x.name.slice(0, 24) + ' 效期 ' + x.exp); return; }
    if (have.has(k)) return;
    add.push({ 批次ID: 'B' + String(++n).padStart(5, '0'), 品項ID: p['品項ID'], 品名: p['品名'], 貨號: x.sku, 入庫日期: '', 效期: x.exp, 數量: x.qty === '' ? '' : num_(x.qty), 備註: '', 來源: '盤點系統帶入（最後盤點 ' + x.upd + '）', 更新時間: now_(), 更新人: user.name });
  });
  if (dryRun) return { add: add.length, sample: add.slice(0, 5), unmapped };
  if (add.length) t.sh.getRange(t.sh.getLastRow() + 1, 1, add.length, t.headers.length).setValues(add.map(a => t.headers.map(k => (k in a ? a[k] : ''))));
  dropCache_(SHEETS.batches);
  log_(user, '帶入效期批次', add.length + ' 筆');
  return { added: add.length, unmapped };
}

/* 報價表手動新增品項（例：倍速贈罐）。rows: [{ 品牌, 分類, 品名, 組合, ... }]；品名＋組合已存在就略過，品項ID 接續 Q### */
function addPriceRows_(user, rows, dryRun) {
  const pt = readTable_(SHEETS.priceTable);
  const key = r => (String(r['品名'] || '') + '#' + String(r['組合'] || '')).replace(/\s/g, '');
  const have = new Set(pt.rows.map(key));
  let maxQ = 0; pt.rows.forEach(r => { const m = /^Q(\d+)$/.exec(r['品項ID'] || ''); if (m) maxQ = Math.max(maxQ, +m[1]); });
  const add = [], skipped = [];
  rows.forEach(r => {
    if (!r['品名']) return;
    if (have.has(key(r))) { skipped.push(r['品名']); return; }
    have.add(key(r)); add.push(Object.assign({}, r, { 品項ID: 'Q' + String(++maxQ).padStart(3, '0') }));
  });
  const extra = [...new Set(add.reduce((a, r) => a.concat(Object.keys(r)), []))].filter(h => pt.headers.indexOf(h) < 0);
  if (dryRun) return { count: add.length, skipped, unknownCols: extra, sample: add.slice(0, 3) };
  if (extra.length) throw new Error('報價表沒有欄位：' + extra.join('、'));
  if (add.length) pt.sh.getRange(pt.sh.getLastRow() + 1, 1, add.length, pt.headers.length).setValues(add.map(a => pt.headers.map(h => (h in a ? a[h] : ''))));
  dropCache_(SHEETS.priceTable);
  log_(user, '報價表新增品項', add.map(a => a.品名).join('、'));
  return { added: add.length, ids: add.map(a => a.品項ID), skipped };
}

/* 報價表批次填價格欄（只限下列欄位；欄位不存在就加在最後）。list: [{ id: 品項ID, fields: { 私下報價: 110 } }] */
function setPriceFields_(user, list, label) {
  // 可改報價表任何既有欄位（品項ID、圖片路徑除外）；下列常用欄位不存在時自動補欄
  const AUTO = ['私下報價', '門市售價', '預計新進價', '預計新售價', '常態成本', '合清成本', '其他貨號', '系列'], LOCK = ['品項ID', '圖片路徑', '_row'];
  const TEXT = ['品牌', '分類', '品名', '組合', '搭贈說明', '對應蝦皮貨號', '其他貨號', '系列', '狀態', '備註'];
  const sh = sheet_(SHEETS.priceTable);
  const headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(h => String(h).trim());
  const need = [...new Set(list.reduce((a, x) => a.concat(Object.keys(x.fields || {})), []))];
  need.forEach(h => { if (LOCK.indexOf(h) >= 0) throw new Error('不允許修改欄位：' + h); if (headers.indexOf(h) < 0) { if (AUTO.indexOf(h) < 0) throw new Error('報價表沒有欄位：' + h); sh.getRange(1, headers.length + 1).setValue(h); headers.push(h); } });
  const isNum = v => /^\s*-?[\d,]+(\.\d+)?\s*$/.test(String(v));
  const t = readTable_(SHEETS.priceTable); let done = 0;
  list.forEach(x => {
    const r = t.rows.find(r => r['品項ID'] === x.id); if (!r) return;
    const patch = {}; Object.keys(x.fields).forEach(k => { const v = x.fields[k]; patch[k] = v === '' || v == null ? '' : TEXT.indexOf(k) < 0 && isNum(v) ? num_(v) : String(v).trim(); });
    updateRow_(t, r._row, patch); done++;
  });
  dropCache_(SHEETS.priceTable);
  log_(user, '報價表填價格', (label ? label + '：' : '') + need.join('、') + ' ' + done + ' 項');
  return { updated: done, fields: need };
}

/* 報價表「預計漲價」：沒有欄位就在最後補上「預計新進價」「預計新售價」，只寫這兩欄 */
function setPlannedPrices_(user, list) {
  const sh = sheet_(SHEETS.priceTable);
  let headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(h => String(h).trim());
  ['預計新進價', '預計新售價'].forEach(h => { if (headers.indexOf(h) < 0) { sh.getRange(1, headers.length + 1).setValue(h); headers.push(h); } });
  const t = readTable_(SHEETS.priceTable); const done = [];
  list.forEach(x => {
    const r = t.rows.find(r => r['品項ID'] === x.id); if (!r) return;
    updateRow_(t, r._row, { 預計新進價: x.cost === '' ? '' : num_(x.cost), 預計新售價: x.price === '' ? '' : num_(x.price) });
    done.push(x.id);
  });
  dropCache_(SHEETS.priceTable);
  log_(user, '預計漲價', done.join('、'));
  return { updated: done };
}

function bulkComplete_(user, dryRun) {
  const t = readTable_(SHEETS.orders);
  const cPay = t.headers.indexOf('付款狀態'), cShip = t.headers.indexOf('出貨狀態');
  if (cPay < 0 || cShip < 0) throw new Error('訂單分頁找不到付款狀態／出貨狀態欄');
  const changes = [];
  t.rows.forEach(r => {
    const imported = r['資料來源'] === '舊表匯入';
    const pay = r['付款狀態'], ship = r['出貨狀態'];
    const past = String(r['訂單日期'] || '') < today_() && String(r['訂單編號'] || '').slice(0, 8) !== today_().replace(/-/g, '');
    const newPay = past && ['待付款', '待確認', '未付款'].indexOf(pay) >= 0 ? '已付款' : pay;
    const newShip = past && ship !== '已完成' ? '已完成' : ship;
    if (newPay !== pay || newShip !== ship) changes.push({ row: r._row, no: r['訂單編號'], date: r['訂單日期'], imported, pay, newPay, ship, newShip });
  });
  if (!dryRun && changes.length) {
    const first = 2, n = t.sh.getLastRow() - 1;
    const payR = t.sh.getRange(first, cPay + 1, n, 1), shipR = t.sh.getRange(first, cShip + 1, n, 1);
    const payV = payR.getValues(), shipV = shipR.getValues();
    changes.forEach(c => { payV[c.row - first][0] = c.newPay; shipV[c.row - first][0] = c.newShip; });
    payR.setValues(payV); shipR.setValues(shipV);
    dropCache_(SHEETS.orders);
    log_(user, '整理舊訂單', '改為完成 ' + changes.length + ' 筆：' + changes.map(c => c.no).join('、').slice(0, 400));
  }
  return { dryRun, count: changes.length, changes: changes.map(c => ({ no: c.no, date: c.date, imported: c.imported, pay: c.pay + (c.pay !== c.newPay ? '→' + c.newPay : ''), ship: c.ship + (c.ship !== c.newShip ? '→' + c.newShip : '') })) };
}

/* ---------------- 建單 ---------------- */

function createOrder_(o, user) {
  if (!o || !o.items || !o.items.length) throw new Error('至少要有一個品項');
  const date = o.date || today_();
  const ymd = date.replace(/-/g, '');

  // 訂單編號：YYYYMMDD-NN（90 以上保留給舊資料補號）
  const orders = readTable_(SHEETS.orders);
  let maxSeq = 0;
  orders.rows.forEach(r => { const m = String(r['訂單編號']).match(new RegExp('^' + ymd + '-(\\d{2})$')); if (m && +m[1] < 90) maxSeq = Math.max(maxSeq, +m[1]); });
  const orderNo = ymd + '-' + String(maxSeq + 1).padStart(2, '0');

  // 客戶：電話完全相符優先，沒有就新增
  const b2b = b2bInfo_(o);
  if (b2b.taxId || b2b.title) { ensureCols_(SHEETS.orders, ['統編', '發票抬頭']); ensureCols_(SHEETS.customers, ['統編', '發票抬頭']); }
  const cust = readTable_(SHEETS.customers);
  const phone = String(o.customer.phone || '').replace(/\D/g, '');
  let c = o.customer.id ? cust.rows.find(r => r['客戶ID'] === o.customer.id) : null;
  if (!c && phone) c = cust.rows.find(r => String(r['電話'] || '').replace(/\D/g, '') === phone);
  let custId = c ? c['客戶ID'] : nextId_(cust.rows, '客戶ID', 'C', 4);
  if (!c) appendRow_(SHEETS.customers, { 客戶ID: custId, 姓名: o.customer.name, 電話: o.customer.phone, LINE名稱: o.customer.lineName || '', 類型: o.type, 建立日期: date, 統編: txt_(b2b.taxId), 發票抬頭: b2b.title });
  else saveCustB2b_(cust, c, b2b);

  let goods = 0, cost = 0;
  o.items.forEach(it => { it.subtotal = num_(it.qty) * num_(it.price); it.costTotal = num_(it.qty) * num_(it.unitCost); goods += it.subtotal; cost += it.costTotal; });
  const discount = num_(o.discount), shipping = num_(o.shipping);
  const total = goods - discount + shipping;
  const profit = goods - discount - cost;

  appendRow_(SHEETS.orders, {
    訂單編號: orderNo, 訂單日期: date, 類型: o.type, 來源: o.source, 客戶ID: custId, 客戶: o.customer.name, 客戶電話: o.customer.phone,
    收件人: o.recipient.name, 收件電話: o.recipient.phone, '收件地址/門市': o.recipient.address, 寄送方式: o.shippingMethod,
    商品金額: goods, 折扣: discount, 運費: shipping, 訂單總額: total, 成本合計: cost, 毛利: profit,
    毛利率: goods ? Math.round(profit / (goods - discount) * 1000) / 1000 : '',
    付款方式: o.paymentMethod, 匯款末五碼: o.last5 || '', 付款狀態: o.paid ? '已付款' : '待付款', 出貨狀態: '待出貨',
    接單人: user.name, 備註: o.note || '', 資料來源: '網站建單', 統編: txt_(b2b.taxId), 發票抬頭: b2b.title
  });

  const quoteRows = [];
  o.items.forEach((it, i) => {
    appendRow_(SHEETS.items, {
      明細ID: orderNo + '-' + String(i + 1).padStart(2, '0'), 訂單編號: orderNo, 商品貨號: it.sku || '', 商品名稱: it.name, 規格: it.spec || '',
      數量: num_(it.qty), 單價: num_(it.price), 小計: it.subtotal, 成本: it.costTotal, 毛利: it.subtotal - it.costTotal,
      成本來源: it.costSource || '', 贈品: it.gift ? '是' : '', 收件人: o.recipient.name, 收件電話: o.recipient.phone, '收件地址/門市': o.recipient.address
    });
    if (!it.gift && num_(it.price) > 0) quoteRows.push(it);
  });

  // 報價紀錄：價格和這位客戶上次不同才記
  const quotes = readTable_(SHEETS.quotes).rows;
  quoteRows.forEach(it => {
    const last = quotes.filter(q => q['客戶ID'] === custId && (q['商品貨號'] === it.sku && it.sku || q['商品名稱'] === it.name)).pop();
    if (!last || num_(last['單價']) !== num_(it.price)) {
      appendRow_(SHEETS.quotes, { 日期: date, 客戶ID: custId, 客戶: o.customer.name, 商品貨號: it.sku || '', 商品名稱: it.name, 規格: it.spec || '', 單價: num_(it.price), 來源: '歷史成交', 訂單編號: orderNo });
    }
  });

  // 奶水回購提醒
  createMilkReminders_(orderNo, custId, o, user);

  log_(user, '建單', orderNo + ' ' + o.customer.name + ' $' + total);
  return { orderNo, customerId: custId, total };
}

/* ---------------- 修改與刪除訂單 ----------------
 * 修改：訂單編號、出貨／付款狀態、物流資料不變；品項整批換成新內容，金額與毛利重算。
 * 還沒出貨的奶水回購提醒會依新品項重建；已出貨的提醒不動。 */
function updateOrder_(orderNo, o, user) {
  if (!o || !o.items || !o.items.length) throw new Error('至少要有一個品項');
  const orders = readTable_(SHEETS.orders);
  const r = orders.rows.find(x => x['訂單編號'] === orderNo);
  if (!r) throw new Error('找不到訂單：' + orderNo);
  if (r['作廢']) throw new Error('這張訂單已刪除');
  const date = o.date || r['訂單日期'];

  const b2b = b2bInfo_(o);
  if (b2b.taxId || b2b.title || r['統編'] || r['發票抬頭']) { ensureCols_(SHEETS.orders, ['統編', '發票抬頭']); ensureCols_(SHEETS.customers, ['統編', '發票抬頭']); }
  const cust = readTable_(SHEETS.customers);
  const phone = String(o.customer.phone || '').replace(/\D/g, '');
  let c = o.customer.id ? cust.rows.find(x => x['客戶ID'] === o.customer.id) : null;
  if (!c && phone) c = cust.rows.find(x => String(x['電話'] || '').replace(/\D/g, '') === phone);
  const custId = c ? c['客戶ID'] : nextId_(cust.rows, '客戶ID', 'C', 4);
  if (!c) appendRow_(SHEETS.customers, { 客戶ID: custId, 姓名: o.customer.name, 電話: o.customer.phone, LINE名稱: o.customer.lineName || '', 類型: o.type, 建立日期: date, 統編: txt_(b2b.taxId), 發票抬頭: b2b.title });
  else saveCustB2b_(cust, c, b2b);

  let goods = 0, cost = 0;
  o.items.forEach(it => { it.subtotal = num_(it.qty) * num_(it.price); it.costTotal = num_(it.qty) * num_(it.unitCost); goods += it.subtotal; cost += it.costTotal; });
  const discount = num_(o.discount), shipping = num_(o.shipping), total = goods - discount + shipping, profit = goods - discount - cost;
  const before = '$' + r['訂單總額'];
  const patch = {
    訂單日期: date, 類型: o.type, 來源: o.source, 客戶ID: custId, 客戶: o.customer.name, 客戶電話: o.customer.phone,
    收件人: o.recipient.name, 收件電話: o.recipient.phone, '收件地址/門市': o.recipient.address, 寄送方式: o.shippingMethod,
    商品金額: goods, 折扣: discount, 運費: shipping, 訂單總額: total, 成本合計: cost, 毛利: profit,
    毛利率: goods ? Math.round(profit / (goods - discount) * 1000) / 1000 : '',
    付款方式: o.paymentMethod, 匯款末五碼: o.last5 || '', 備註: o.note || '', 統編: txt_(b2b.taxId), 發票抬頭: b2b.title
  };
  const ot = readTable_(SHEETS.orders);
  if (o.paid && r['付款狀態'] === '待付款') patch['付款狀態'] = '已付款';
  updateRow_(ot, r._row, patch);

  // 品項：刪掉舊明細（由下往上刪），再依新內容寫入
  const it = readTable_(SHEETS.items);
  it.rows.filter(x => x['訂單編號'] === orderNo).map(x => x._row).sort((a, b) => b - a).forEach(n => it.sh.deleteRow(n));
  dropCache_(SHEETS.items);
  o.items.forEach((x, i) => appendRow_(SHEETS.items, {
    明細ID: orderNo + '-' + String(i + 1).padStart(2, '0'), 訂單編號: orderNo, 商品貨號: x.sku || '', 商品名稱: x.name, 規格: x.spec || '',
    數量: num_(x.qty), 單價: num_(x.price), 小計: x.subtotal, 成本: x.costTotal, 毛利: x.subtotal - x.costTotal,
    成本來源: x.costSource || '', 贈品: x.gift ? '是' : '', 收件人: o.recipient.name, 收件電話: o.recipient.phone, '收件地址/門市': o.recipient.address
  }));

  // 還沒出貨的奶水提醒：刪掉重建
  if (r['出貨狀態'] === '待出貨' && SpreadsheetApp.getActive().getSheetByName(SHEETS.reminders)) {
    const t = readTable_(SHEETS.reminders);
    t.rows.filter(x => x['訂單編號'] === orderNo && x['狀態'] === '未出貨').map(x => x._row).sort((a, b) => b - a).forEach(n => t.sh.deleteRow(n));
    dropCache_(SHEETS.reminders);
    createMilkReminders_(orderNo, custId, o, user);
  }
  log_(user, '修改訂單', orderNo + ' ' + o.customer.name + ' ' + before + ' → $' + total);
  return { orderNo, total };
}

/* 刪除訂單＝作廢：資料保留在試算表（「作廢」欄寫上時間、人、原因），網頁不再顯示；未完成的回購提醒改為「已取消」 */
function voidOrder_(orderNo, reason, user) {
  const sh = sheet_(SHEETS.orders);
  const headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(h => String(h).trim());
  if (headers.indexOf('作廢') < 0) sh.getRange(1, headers.length + 1).setValue('作廢');
  const orders = readTable_(SHEETS.orders);
  const r = orders.rows.find(x => x['訂單編號'] === orderNo);
  if (!r) throw new Error('找不到訂單：' + orderNo);
  if (r['作廢']) throw new Error('這張訂單已經刪除過了');
  const note = now_() + ' ' + user.name + (reason ? '：' + String(reason).slice(0, 100) : '');
  updateRow_(orders, r._row, { 作廢: note });
  if (SpreadsheetApp.getActive().getSheetByName(SHEETS.reminders)) {
    const t = readTable_(SHEETS.reminders);
    t.rows.filter(x => x['訂單編號'] === orderNo && /未出貨|待聯繫|已聯繫/.test(x['狀態'] || ''))
      .forEach(x => updateRow_(t, x._row, { 狀態: '已取消', 處理人: user.name, 處理時間: now_(), 備註: '訂單已刪除' }));
  }
  log_(user, '刪除訂單', orderNo + ' ' + r['客戶'] + ' $' + r['訂單總額'] + (reason ? '（' + reason + '）' : ''));
  return { orderNo };
}

/* ---------------- 出貨與收款 ---------------- */

function shipOrder_(s, user) {
  const orders = readTable_(SHEETS.orders);
  const r = orders.rows.find(x => x['訂單編號'] === s.orderNo);
  if (!r) throw new Error('找不到訂單：' + s.orderNo);
  const date = s.date || today_();
  const ship = readTable_(SHEETS.shipments);
  const id = nextId_(ship.rows, '出貨ID', 'S', 4);
  appendRow_(SHEETS.shipments, { 出貨ID: id, 訂單編號: s.orderNo, 出貨日期: date, 物流商: s.carrier, 物流單號: s.trackingNo, 收件人: r['收件人'], 代收金額: num_(s.cod), 處理人: user.name, 備註: s.note || '' });
  updateRow_(orders, r._row, { 物流商: s.carrier, 物流單號: s.trackingNo, 出貨狀態: '已出貨' });
  startMilkReminders_(s.orderNo, date);
  log_(user, '出貨', s.orderNo + ' ' + s.carrier + ' ' + s.trackingNo);
  return { shipmentId: id };
}

function markPaid_(p, user) {
  const orders = readTable_(SHEETS.orders);
  const r = orders.rows.find(x => x['訂單編號'] === p.orderNo);
  if (!r) throw new Error('找不到訂單：' + p.orderNo);
  const pay = readTable_(SHEETS.payments);
  const id = nextId_(pay.rows, '收款ID', 'P', 4);
  appendRow_(SHEETS.payments, { 收款ID: id, 訂單編號: p.orderNo, 收款日期: p.date || today_(), 金額: num_(p.amount || r['訂單總額']), 付款方式: p.method || r['付款方式'], 匯款末五碼: p.last5 || '', 處理人: user.name, 備註: p.note || '' });
  updateRow_(orders, r._row, { 付款狀態: '已付款' });
  log_(user, '收款', p.orderNo);
  return { paymentId: id };
}

/** 已出貨／配送中 → 已完成（同時更新出貨紀錄的貨況） */
function markComplete_(orderNo, user) {
  const orders = readTable_(SHEETS.orders);
  const r = orders.rows.find(x => x['訂單編號'] === orderNo);
  if (!r) throw new Error('找不到訂單：' + orderNo);
  if (r['出貨狀態'] === '待出貨') throw new Error('這張訂單還沒出貨，請先到「出貨」填物流單號');
  updateRow_(orders, r._row, { 出貨狀態: '已完成' });
  const ships = readTable_(SHEETS.shipments);
  ships.rows.filter(x => x['訂單編號'] === orderNo).forEach(x => updateRow_(ships, x._row, { 貨況: '已完成', 最後更新: today_() }));
  log_(user, '完成', orderNo);
  return {};
}

/* ---------------- 奶水回購提醒 ---------------- */

/** 「奶水品項」分頁：關鍵字｜每箱罐數（含贈）。品名含任一關鍵字即視為奶水 */
function milkRule_(name) {
  const rules = optionalTable_(SHEETS.milk);
  return rules.find(r => r['關鍵字'] && String(name).indexOf(String(r['關鍵字'])) >= 0) || null;
}

function createMilkReminders_(orderNo, custId, o, user) {
  if (!SpreadsheetApp.getActive().getSheetByName(SHEETS.reminders)) return;
  const t = readTable_(SHEETS.reminders);
  // 同一位客人又買奶水 → 舊的提醒自動結案
  const milkItems = o.items.filter(it => !it.gift && (num_(it.cans) > 0 || milkRule_(it.name)));
  if (!milkItems.length) return;
  t.rows.filter(r => r['客戶ID'] === custId && (r['狀態'] === '待聯繫' || r['狀態'] === '已聯繫' || r['狀態'] === '未出貨'))
    .forEach(r => updateRow_(t, r._row, { 狀態: '已回購', 處理人: user.name, 處理時間: now_(), 備註: '新訂單 ' + orderNo }));

  let n = +nextId_(t.rows, '提醒ID', 'R', 5).slice(1) - 1;
  milkItems.forEach(it => {
    const rule = milkRule_(it.name);
    const cans = num_(it.cans) || num_(it.qty) * num_(rule ? rule['每箱罐數'] : 24);
    const perDay = num_(o.cansPerDay) || customerCansPerDay_(custId) || 1;
    n += 1;
    appendRow_(SHEETS.reminders, {
      提醒ID: 'R' + String(n).padStart(5, '0'), 訂單編號: orderNo, 客戶ID: custId, 客戶: o.customer.name, 電話: o.customer.phone,
      商品: it.name, 總罐數: cans, 每日罐數: perDay, 起算日: '', 預計喝完日: '', 提醒日: '', 狀態: '未出貨', 建立時間: now_()
    });
  });
}

function customerCansPerDay_(custId) {
  const r = optionalTable_(SHEETS.reminders).filter(x => x['客戶ID'] === custId && num_(x['每日罐數']) > 0).pop();
  return r ? num_(r['每日罐數']) : 0;
}

/** 出貨後開始計算喝完日 */
function startMilkReminders_(orderNo, shipDate) {
  if (!SpreadsheetApp.getActive().getSheetByName(SHEETS.reminders)) return;
  const t = readTable_(SHEETS.reminders);
  t.rows.filter(r => r['訂單編號'] === orderNo && r['狀態'] === '未出貨').forEach(r => {
    const days = Math.floor(num_(r['總罐數']) / (num_(r['每日罐數']) || 1));
    const end = addDays_(shipDate, days);
    updateRow_(t, r._row, { 起算日: shipDate, 預計喝完日: end, 提醒日: addDays_(end, -REMIND_DAYS_BEFORE), 狀態: '待聯繫' });
  });
}

function updateReminder_(p, user) {
  const t = readTable_(SHEETS.reminders);
  const r = t.rows.find(x => x['提醒ID'] === p.id);
  if (!r) throw new Error('找不到提醒');
  const patch = { 處理人: user.name, 處理時間: now_() };
  if (p.status) patch['狀態'] = p.status;
  if (p.note !== undefined) patch['備註'] = p.note;
  if (p.cansPerDay) {
    const perDay = num_(p.cansPerDay);
    patch['每日罐數'] = perDay;
    if (r['起算日']) {
      const end = addDays_(r['起算日'], Math.floor(num_(r['總罐數']) / perDay));
      patch['預計喝完日'] = end; patch['提醒日'] = addDays_(end, -REMIND_DAYS_BEFORE);
    }
  }
  updateRow_(t, r._row, patch);
  return {};
}

/** 每天早上由時間觸發器執行：把今天到期的提醒推到 LINE 員工群組 */
function dailyReminderPush() {
  const t = readTable_(SHEETS.reminders);
  const today = today_();
  const due = t.rows.filter(r => r['狀態'] === '待聯繫' && r['提醒日'] && r['提醒日'] <= today && r['已推播'] !== today);
  if (!due.length) return;
  const lines = due.map(r => '・' + r['客戶'] + '｜' + r['商品'] + '｜預計 ' + String(r['預計喝完日']).slice(5) + ' 喝完');
  const text = '【奶水回購提醒】今天有 ' + due.length + ' 位客人可以主動詢問：\n' + lines.join('\n') + '\n\n處理後請到系統「回購提醒」標記。';
  pushLine_(text);
  due.forEach(r => updateRow_(t, r._row, { 已推播: today }));
}

/**
 * 推播到 LINE 員工群組。優先走 Cloudflare 中介（xinnan-line-relay，群組 ID 存在 Cloudflare）；
 * 未設定中介時才直接呼叫 LINE。指令碼屬性：RELAY_ADMIN_TOKEN（必填）、RELAY_URL（選填）。
 */
const RELAY_DEFAULT_URL = 'https://xinnan-line-relay.174kuo.workers.dev';
function pushLine_(text) {
  const props = PropertiesService.getScriptProperties();
  const body = text.slice(0, 4900);
  const relayToken = props.getProperty('RELAY_ADMIN_TOKEN');
  if (relayToken) {
    const url = (props.getProperty('RELAY_URL') || RELAY_DEFAULT_URL).replace(/\/$/, '') + '/push/test';
    const res = UrlFetchApp.fetch(url, {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { Authorization: 'Bearer ' + relayToken },
      payload: JSON.stringify({ text: body })
    });
    if (res.getResponseCode() !== 200) throw new Error('LINE 推播失敗（中介回應 ' + res.getResponseCode() + '）');
    return;
  }
  const token = props.getProperty('LINE_CHANNEL_TOKEN');
  const to = props.getProperty('LINE_GROUP_ID');
  if (!token || !to) { console.log('未設定 RELAY_ADMIN_TOKEN 或 LINE_CHANNEL_TOKEN / LINE_GROUP_ID，略過推播'); return; }
  UrlFetchApp.fetch('https://api.line.me/v2/bot/message/push', {
    method: 'post', contentType: 'application/json', headers: { Authorization: 'Bearer ' + token },
    payload: JSON.stringify({ to: to, messages: [{ type: 'text', text: body }] })
  });
}

/** 手動執行：送一則測試訊息到目前設定的群組（不含客戶資料） */
function testLinePush() {
  pushLine_('【私下訂單系統】LINE 群組推播測試成功');
  console.log('已送出測試訊息，請到 LINE 群組確認');
}

/** 機器人被加入群組時記下群組 ID；管理者確認後手動填入指令碼屬性 LINE_GROUP_ID */
function handleLineWebhook_(body) {
  (body.events || []).forEach(ev => {
    if (ev.source && ev.source.groupId && (ev.type === 'join' || ev.type === 'message')) {
      const sh = SpreadsheetApp.getActive().getSheetByName(SHEETS.lineLog);
      if (sh) {
        const ids = sh.getRange(1, 1, Math.max(sh.getLastRow(), 1), 1).getValues().map(r => r[0]);
        if (ids.indexOf(ev.source.groupId) < 0) sh.appendRow([ev.source.groupId, now_(), ev.type]);
      }
    }
  });
  return json_({ ok: true });
}
