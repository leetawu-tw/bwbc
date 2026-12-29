/* ════════════════════════════════════════════════════════════════════
 * syllabus-core.js — admin.html / teacher.html 共用的課程大綱程式
 * v1.0  2026-12-29  第一階段 1a：Word 工具函式
 *
 * 規則：這裡的函式兩個頁面共用，只改這一份。頁面裡不要再複製一份，
 *       也不要寫同名函式（後面定義的會蓋掉這裡的版本）。
 * 載入：<script src="syllabus-core.js?v=1.0"></script>，放在 JSZip、mammoth 之後、頁面主程式之前。
 * ════════════════════════════════════════════════════════════════════ */

const SYLLABUS_CORE_VERSION = '1.0';

/* ── 文字 ───────────────────────────────────────────────────────────── */

// 放進 Word XML 的文字一律先跳脫
function escapeXml(str) {
  return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

// 多行文字切成一行一個項目（去掉前後空白與空行）
function splitLines(txt) {
  return String(txt||'').split('\n').map(t=>t.trim()).filter(Boolean);
}

// Word 換行的標準寫法：<w:br/> 不能放在 <w:t> 文字裡，
// 要先關掉目前的 run、插入只有 <w:br/> 的 run、再開一個新的 run 接著寫
const WORD_BR = '</w:t></w:r><w:r><w:br/></w:r><w:r><w:t xml:space="preserve">';

// 多個項目用 Word 換行接起來（每一項會先跳脫）；用在範本 {{標記}} 取代成多行內容
function joinBr(items) {
  return (items||[]).map(escapeXml).join(WORD_BR);
}

// 清掉使用者自己打的開頭編號，避免變成「1. 1. XXX」
// 認得：1.  1、  (1)  （1）  (一)  （一）  一、
function stripLeadingNumber(text) {
  return String(text||'').replace(/^\s*([\(（]?\d+[\.．、\)）]|[（(][一二三四五六七八九十]+[)）]|[一二三四五六七八九十]+、)\s*/, '');
}

/* ── 勾選 ───────────────────────────────────────────────────────────── */

// 全系統勾選符號：■ 勾選／□ 未勾（2026-12-28 統一；選項之間用全形空格）
function buildCheckbox(checked, label) { return (checked?'■':'□') + label; }
// 舊名稱：數位報部大綱用的，結果與 buildCheckbox 相同，保留避免改動呼叫處
function buildCheckboxSquare(checked, label) { return buildCheckbox(checked, label); }

/* ── Word 範本操作 ──────────────────────────────────────────────────── */

// 範本字型保險：樣式裡的新細明體一律改標楷體
async function fixTemplateFonts(zip) {
  const f = zip.file('word/styles.xml');
  if (!f) return;
  const st = await f.async('string');
  const fixed = st.replace(/新細明體|細明體|PMingLiU|MingLiU/g, '標楷體');
  if (fixed !== st) zip.file('word/styles.xml', fixed);
}

// 某欄完全沒填時，把「內容段落」和它前面的「標題段落」一起拿掉
function removeSectionIfEmpty(xmlDoc, markerTag, isEmpty) {
  if (!isEmpty) return;
  const contentP = Array.from(xmlDoc.getElementsByTagName('w:p')).find(p => p.textContent.includes('{{'+markerTag+'}}'));
  if (!contentP) return; // 範本裡沒有這個標記（例如舊版範本），什麼都不做
  const headingP = contentP.previousElementSibling;
  const parent = contentP.parentNode;
  parent.removeChild(contentP);
  if (headingP && headingP.tagName === 'w:p' && headingP.parentNode === parent) parent.removeChild(headingP);
}

// 表格動態填列：找到含 markerText 的那一列當樣板，依資料一筆一列複製出來
//  - 標記列之前的列都算表頭（可能有上下兩層），全部保留
//  - 標記列之後的空白預留列刪掉，但遇到還含有其他 {{標記}} 的列（例如加總列）就停，不刪
//  - 格子文字裡的 \n 轉成真正的 Word 換行
//  - 字型：沿用格子原本文字的字型 → 段落預設字型 → 都沒有就用標楷體（避免 Word 退回新細明體）
function fillDynamicTableRows(xmlDoc, markerText, rowsData, buildCells) {
  const NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const trs = Array.from(xmlDoc.getElementsByTagName('w:tr'));
  // 排除「裡面還藏著巢狀表格」的列，才能抓到真正的標記列（數位範本「課程內容大綱及進度」那種）
  const templateTr = trs.find(tr => tr.textContent.includes(markerText) && tr.getElementsByTagName('w:tbl').length === 0);
  if (!templateTr) return;
  const parent = templateTr.parentNode;

  const allRowsInTable = Array.from(parent.getElementsByTagName('w:tr')).filter(tr => tr.parentNode === parent);
  const markerIdx = allRowsInTable.indexOf(templateTr);
  let stopDeleting = false;
  allRowsInTable.forEach((tr, i) => {
    if (i <= markerIdx || stopDeleting) return;
    if (tr.textContent.includes('{{')) { stopDeleting = true; return; }
    parent.removeChild(tr);
  });

  function setCellText(tc, text) {
    let p = tc.getElementsByTagName('w:p')[0];
    if (!p) { p = xmlDoc.createElementNS(NS,'w:p'); tc.appendChild(p); }
    const existingR = p.getElementsByTagName('w:r')[0];
    let rPr = existingR ? existingR.getElementsByTagName('w:rPr')[0] : null;
    if (!rPr) {
      const pPr = p.getElementsByTagName('w:pPr')[0];
      rPr = pPr ? pPr.getElementsByTagName('w:rPr')[0] : null;
    }
    if (!rPr) {
      rPr = xmlDoc.createElementNS(NS,'w:rPr');
      const rFonts = xmlDoc.createElementNS(NS,'w:rFonts');
      rFonts.setAttribute('w:ascii','標楷體'); rFonts.setAttribute('w:eastAsia','標楷體'); rFonts.setAttribute('w:hAnsi','標楷體');
      rPr.appendChild(rFonts);
    }
    Array.from(p.getElementsByTagName('w:r')).forEach(r => r.parentNode.removeChild(r));
    String(text).split('\n').forEach((line, idx) => {
      if (idx > 0) {
        const brRun = xmlDoc.createElementNS(NS,'w:r');
        brRun.appendChild(rPr.cloneNode(true));
        brRun.appendChild(xmlDoc.createElementNS(NS,'w:br'));
        p.appendChild(brRun);
      }
      const r = xmlDoc.createElementNS(NS,'w:r');
      r.appendChild(rPr.cloneNode(true));
      const t = xmlDoc.createElementNS(NS,'w:t');
      t.setAttribute('xml:space','preserve');
      t.textContent = line;
      r.appendChild(t);
      p.appendChild(r);
    });
  }

  rowsData.forEach(item => {
    const newTr = templateTr.cloneNode(true);
    const tcs = Array.from(newTr.getElementsByTagName('w:tc'));
    const cellTexts = buildCells(item);
    tcs.forEach((tc, i) => { setCellText(tc, cellTexts[i] != null ? String(cellTexts[i]) : ''); });
    parent.insertBefore(newTr, templateTr);
  });
  parent.removeChild(templateTr);
}
