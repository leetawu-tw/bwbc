/**
 * 招生通知寄送（安裝在 enroll@bwbc.edu.tw 的 Apps Script 專案「招生通知寄送」）
 * 版本：1.1　2026-12-31（測試收件人可以填多位）
 *
 * 招生作業網頁（admission.html）把每位考生的信交到這裡，存進私人試算表「招生通知寄送紀錄」，
 * 每 5 分鐘檢查一次，時間到就寄出並記錄結果。
 *
 * 安裝：貼上全部程式碼 → 存檔 → 執行 setup → 部署成網頁應用程式（執行身分：我；存取權：任何人）
 * 安全：每次呼叫都拿登入者的通行證去問 Supabase，有招生「寫入」權限才能寄信、「讀取」權限才能看紀錄。
 *       這裡沒有存放 Supabase 的管理金鑰。
 */
const SUPABASE_URL = 'https://pjyjpcumakxevxuxwcyx.supabase.co';
const SUPABASE_KEY = 'sb_publishable_Hxw2qfgBO5BTkX4wG4xeTQ_tEsPG3pc';   // 公開金鑰，與網頁相同
const SENDER = '福智佛教學院招生委員會';
const HEAD = ['id', '梯次', '信件', '模式', '考生代碼', '考生編號', '姓名', '收件人', '主旨', '內容', '預約時間', '狀態', '寄出時間', '說明', '操作者', '建立時間', '內容版本'];
const COL = { id: 0, round: 1, kind: 2, mode: 3, aid: 4, no: 5, name: 6, email: 7, subject: 8, html: 9, at: 10, status: 11, sent: 12, note: 13, by: 14, created: 15, hash: 16 };
const S = { wait: '待寄送', busy: '寄送中', ok: '已寄出', fail: '寄送失敗', cancel: '已取消' };
const LIVE = '正式', DRY = '演練', TEST = '測試';

/* ── 第一次安裝時執行一次；重複執行也沒關係 ── */
function setup() {
  sheet_();
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'processQueue').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('processQueue').timeBased().everyMinutes(5).create();
  console.log('安裝完成。寄送紀錄試算表：' + book_().getUrl());
  console.log('今天還可以寄給幾位收件人：' + MailApp.getRemainingDailyQuota());
}

/* ── 網頁呼叫 ── */
function doGet() { return ContentService.createTextOutput('招生通知寄送程式運作中'); }
function doPost(e) {
  let out;
  try {
    const q = JSON.parse(e.postData.contents);
    const who = auth_(q.token, q.action === 'status' ? ['read', 'write', 'admin'] : ['write', 'admin']);
    const act = { status: status_, test: test_, schedule: schedule_, cancel: cancel_ }[q.action];
    if (!act) throw new Error('不認得的動作');
    out = { ok: true, ...act(q, who) };
  } catch (err) { out = { ok: false, error: String(err && err.message || err) }; }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function auth_(token, allow) {
  if (!token) throw new Error('沒有登入資訊，請重新登入系統');
  const res = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/rpc/adm_perm_level', {
    method: 'post', contentType: 'application/json', payload: '{}', muteHttpExceptions: true,
    headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + token } });
  if (res.getResponseCode() !== 200) throw new Error('登入已過期或無法確認身分，請重新整理網頁再試');
  if (!allow.includes(JSON.parse(res.getContentText()))) throw new Error('您的帳號沒有招生作業的寄信權限');
  // 通行證已由 Supabase 驗證過，這裡只取出 Email 當紀錄
  const part = token.split('.')[1] + '==='.slice((token.split('.')[1].length + 3) % 4);
  return JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(part)).getDataAsString()).email || '';
}

function status_(q) {
  const rows = read_().filter(r => r[COL.round] === q.round && r[COL.mode] !== TEST)
    .map(r => ({ id: r[COL.id], kind: r[COL.kind], mode: r[COL.mode], aid: r[COL.aid], no: r[COL.no], name: r[COL.name], email: r[COL.email], subject: r[COL.subject],
                 at: Number(r[COL.at]), status: r[COL.status], sent: Number(r[COL.sent]) || null, note: r[COL.note], by: r[COL.by], created: Number(r[COL.created]), hash: r[COL.hash] }));
  return { rows, quota: MailApp.getRemainingDailyQuota(), trigger: ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'processQueue') };
}

/* 測試信：立刻寄給測試收件人，不進排程 */
function test_(q, who) {
  const items = check_(q.items, 40);
  const to = testTo_(q.to);
  if (MailApp.getRemainingDailyQuota() < items.length * to.split(',').length) throw new Error('今天可寄的數量不夠');
  items.forEach(x => send_(to, '【測試】' + x.subject, x.html));
  const now = String(Date.now());
  withLock_(() => append_(items.map(x => row_(q, x, TEST, to, now, S.ok, who, now))));
  return { sent: items.length, quota: MailApp.getRemainingDailyQuota() };
}

/* 預約：q.mode 正式／演練；演練時全部寄到 q.to */
function schedule_(q, who) {
  if (q.mode !== LIVE && q.mode !== DRY) throw new Error('沒有指定正式或演練');
  const live = q.mode === LIVE, items = check_(q.items, 200), at = Number(q.at);
  if (!(at > Date.now() - 10 * 60e3) || at > Date.now() + 180 * 864e5) throw new Error('預約時間不正確');
  const to = live ? '' : testTo_(q.to);
  if (live) items.forEach(x => { if (!mailOk_(x.email)) throw new Error(`${x.no} 的 Email 格式不對`); });
  if (new Set(items.map(x => x.aid)).size !== items.length) throw new Error('名單裡有重複的考生');
  return withLock_(() => {
    // 同一梯次、同一種信、同一位考生：還沒寄的不能再排；已寄出的要明確指定重寄
    const same = read_().filter(r => r[COL.round] === q.round && r[COL.kind] === q.kind && r[COL.mode] === q.mode);
    const clash = items.filter(x => same.some(r => r[COL.aid] === x.aid && (r[COL.status] === S.wait || (live && !x.resend && (r[COL.status] === S.ok || r[COL.status] === S.busy)))));
    if (clash.length) throw new Error('這些考生已經預約或寄過，沒有排入任何信件：' + clash.map(x => x.no).join('、'));
    append_(items.map(x => row_(q, x, q.mode, live ? x.email : to, String(at), S.wait, who, '')));
    return { queued: items.length };
  });
}

function cancel_(q, who) {
  return withLock_(() => {
    const sh = sheet_(), rows = read_(); let n = 0;
    rows.forEach((r, i) => {
      if (r[COL.round] !== q.round || r[COL.kind] !== q.kind || r[COL.mode] !== q.mode || r[COL.status] !== S.wait) return;
      set_(sh, i + 2, S.cancel, '', '由 ' + who + ' 取消'); n++;
    });
    return { cancelled: n };
  });
}

/* ── 每 5 分鐘自動執行 ── */
function processQueue() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const sh = sheet_(), start = Date.now(), rows = read_();
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (r[COL.status] !== S.wait || Number(r[COL.at]) > Date.now()) continue;
      if (Date.now() - start > 4 * 60e3) return;               // 接近執行時間上限，剩下的下一輪再寄
      if (MailApp.getRemainingDailyQuota() < r[COL.email].split(',').length) return;        // 今天額度用完，明天繼續
      // 先標記「寄送中」並存檔再寄；萬一中途中斷，不會自動重寄造成考生收到兩封
      set_(sh, i + 2, S.busy, '', ''); SpreadsheetApp.flush();
      let err = '';
      try { send_(r[COL.email], (r[COL.mode] === DRY ? `【演練】${r[COL.no]} ` : '') + r[COL.subject], r[COL.html]); }
      catch (e) { err = String(e && e.message || e); }
      set_(sh, i + 2, err ? S.fail : S.ok, err ? '' : String(Date.now()), err); SpreadsheetApp.flush();
    }
  } finally { lock.releaseLock(); }
}

/* ── 小工具 ── */
function send_(to, subject, html) { MailApp.sendEmail({ to, subject, htmlBody: html, body: text_(html), name: SENDER }); }
function text_(h) {
  return h.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li)>/gi, '\n').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;|\u00a0/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').trim();
}
function mailOk_(s) { return /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(String(s || '')); }   // 不允許逗號，避免一格塞多位收件人
// 測試收件人：可用逗號、分號、空白或換行分隔，最多 5 位（考生的 Email 仍只能一位）
function testTo_(s) {
  const a = [...new Set(String(s || '').split(/[\s,;，；、]+/).filter(Boolean))];
  if (!a.length || !a.every(mailOk_)) throw new Error('測試收件人的 Email 格式不對');
  if (a.length > 5) throw new Error('測試收件人最多 5 位');
  return a.join(',');
}
function check_(items, max) {
  if (!Array.isArray(items) || !items.length) throw new Error('沒有要寄的信');
  if (items.length > max) throw new Error('一次最多 ' + max + ' 封');
  items.forEach(x => { if (!x.aid || !x.subject || !x.html) throw new Error((x.no || '') + ' 的信件內容不完整');
    if (x.html.length > 45000) throw new Error('信件內容太長'); if (/\{\{|\}\}/.test(x.subject + x.html)) throw new Error((x.no || '') + ' 的信還有沒換掉的欄位'); });
  return items;
}
function row_(q, x, mode, email, at, status, who, sent) {
  return [Utilities.getUuid(), q.round, q.kind, mode, x.aid, x.no, x.name, email, x.subject, x.html, at, status, sent, '', who, String(Date.now()), q.hash || ''].map(v => String(v == null ? '' : v));
}
function book_() {
  const P = PropertiesService.getScriptProperties(), id = P.getProperty('SHEET_ID');
  if (id) return SpreadsheetApp.openById(id);
  const b = SpreadsheetApp.create('招生通知寄送紀錄（請勿手動修改）'); P.setProperty('SHEET_ID', b.getId()); return b;
}
function sheet_() {
  const sh = book_().getSheets()[0];
  if (!sh.getLastRow()) { sh.getRange(1, 1, 1, HEAD.length).setNumberFormat('@').setValues([HEAD]); sh.setFrozenRows(1); }
  return sh;
}
function read_() { const sh = sheet_(), n = sh.getLastRow() - 1; return n > 0 ? sh.getRange(2, 1, n, HEAD.length).getValues().map(r => r.map(String)) : []; }
function append_(rows) {
  const sh = sheet_(), a = sh.getLastRow() + 1, need = a + rows.length - 1 - sh.getMaxRows();
  if (need > 0) sh.insertRowsAfter(sh.getMaxRows(), need);
  sh.getRange(a, 1, rows.length, HEAD.length).setNumberFormat('@').setValues(rows);   // 純文字格式，避免「116-1」被當成日期
  SpreadsheetApp.flush();
}
function set_(sh, row, status, sent, note) { sh.getRange(row, COL.status + 1, 1, 3).setNumberFormat('@').setValues([[status, sent, note]]); }
function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('系統正在寄送其他信件，請過一分鐘再試');
  try { return fn(); } finally { lock.releaseLock(); }
}
