/* ════════════════════════════════════════════════════════════════════
 * syllabus-core.js — admin.html / teacher.html 共用的課程大綱程式
 * v1.0  2026-12-29  第一階段 1a：Word 工具函式
 * v1.1  2026-12-29  第一階段 1b：標準範本匯入解析 parseStandardSyllabusDocx（需要 mammoth）
 * v1.2  2026-12-29  第一階段 1c：新舊比對欄位、預覽、合併（mergeSyllabusDiff、mergeDigitalInfo）
 *
 * 規則：這裡的函式兩個頁面共用，只改這一份。頁面裡不要再複製一份，
 *       也不要寫同名函式（後面定義的會蓋掉這裡的版本）。
 * 載入：<script src="syllabus-core.js?v=1.0"></script>，放在 JSZip、mammoth 之後、頁面主程式之前。
 * ════════════════════════════════════════════════════════════════════ */

const SYLLABUS_CORE_VERSION = '1.2';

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

/* ── 標準範本匯入解析（v1.1） ───────────────────────────────────────────
 * 讀老師填好的 standard_input.docx（或格式相近的大綱）：
 *   依 Heading 1 切區塊、依表頭文字找表格、勾選符號判斷校際選課／TA，
 *   回傳 syllabi 一筆資料的形狀（overview_zh、objectives、methods、assessment、weeks、
 *   bibliography、notes、intercollegiate_open、ta_needed、digital_info…）。
 * isDigital=true 時另外讀「數位課程申請書資訊」那張表。
 * 原本 admin.html 的 parseStandardSyllabusDocx 與 teacher.html 的 parseStandardSyllabusDocxForTeacher
 * 兩份合併成這一份（以 admin 版為準：多了評量／進度的文字備援解析、數位課程「教學時數拆分」）。
 */
async function parseStandardSyllabusDocx(arrayBuffer, isDigital) {
  const result = await mammoth.convertToHtml({ arrayBuffer });
  const wrap = document.createElement('div');
  wrap.innerHTML = result.value;
  // 修正：Word段落內的手動換行(Shift+Enter)被mammoth轉成<br>標籤，但.textContent抓字時<br>會直接消失、
  // 不會補上換行符，導致前後兩行文字黏在一起。這裡先把所有<br>換成真正的換行字元，後面所有textContent判斷才會正確。
  Array.from(wrap.querySelectorAll('br')).forEach(br => br.replaceWith(document.createTextNode('\n')));

  // 依 H1 切成 {標題: [內容元素...]}
  const sections = {};
  let curKey = null;
  Array.from(wrap.children).forEach(el => {
    if (el.tagName === 'H1') {
      curKey = el.textContent.trim().split('（')[0].trim(); // 去掉「(只有數位課程需要填寫...)」這類括號說明
      sections[curKey] = [];
    } else if (curKey) {
      sections[curKey].push(el);
    }
  });

  // v10.109：Word 自動編號清單會被轉成 <ol>/<ul>，每一項各自一行（原本會黏成一段）
  const elText = (el) => (el.tagName==='OL'||el.tagName==='UL') ? Array.from(el.querySelectorAll('li')).map(li=>li.textContent.trim()).join('\n') : el.textContent;
  const getText = (key) => (sections[key]||[]).filter(el=>el.tagName!=='TABLE').map(el=>elText(el).trim()).filter(Boolean).join('\n');
  // 項目清單解析：Word裡常見兩種寫法——(a)每項各自獨立成一個段落 (b)全部擠在同一段落、用Shift+Enter軟換行分行
  // 這裡統一先把每個段落的文字用\n打散成一行一行，再依「數字.」或「數字、」開頭切出各項目，兩種寫法都能正確處理
  // v10.109：編號除了「1.」「1、」，也認得「(一)」「（一）」「一、」；整段都沒有編號時，每一行各算一項（原本會整段漏掉）
  const LIST_NUM_RE = /^\s*(\d+\s*[.、．]|[（(]\s*[一二三四五六七八九十\d]+\s*[)）]|[一二三四五六七八九十]+\s*、)\s*/;
  const getListItems = (key) => {
    const lines = (sections[key]||[]).filter(el=>el.tagName!=='TABLE')
      .flatMap(el => elText(el).split('\n')).map(l=>l.trim()).filter(Boolean);
    if (!lines.some(l => LIST_NUM_RE.test(l))) return lines;
    const items = [];
    let cur = null;
    lines.forEach(line => {
      if (LIST_NUM_RE.test(line)) {
        if (cur && cur.trim()) items.push(cur.trim());
        cur = line.replace(LIST_NUM_RE, '');
      } else if (cur !== null) {
        cur += ' ' + line;
      }
    });
    if (cur && cur.trim()) items.push(cur.trim());
    return items;
  };

  // 改成全文件掃描所有表格，依表頭內容判斷是哪張表（不依賴標題分段，更耐受文件格式差異）
  // v10.109：格子裡有多個段落時用換行接起來（原本會黏成一行）
  const cellText = (td) => { const ps = Array.from(td.querySelectorAll('p')); return (ps.length > 1 ? ps.map(p=>p.textContent.trim()).filter(Boolean).join('\n') : td.textContent).trim(); };
  const allTables = Array.from(wrap.querySelectorAll('table')).map(t=>
    Array.from(t.querySelectorAll('tr')).map(tr=>Array.from(tr.querySelectorAll('td,th')).map(cellText))
  );
  const findTableByHeader = (mustInclude) => allTables.find(rows => rows[0] && mustInclude.every(kw => rows[0].some(c=>c.includes(kw)))) || [];

  // 課程基本資訊：用正則抓「*課程對象：xxx」「*先備能力...：xxx」
  const basicText = getText('課程基本資訊');
  // v10.109：冒號後只吃同一行的空白（原本 \\s* 會跨行，欄位沒填時會誤抓到下一行，例如課程對象抓到「*先備能力…」）
  const reField = (label) => { const m = basicText.match(new RegExp(label+'[：:][ \\t\u3000]*([^\\n]*)')); return m ? m[1].trim() : ''; };
  const cohort_note = reField('課程對象');
  const prerequisite_note = reField('先備能力[\\/／]知識[\\/／]技能').replace(/（無則留空）$/,'').trim();
  // 勾選判斷：選項前面是 ☒■√✓✔☑ 任一個才算勾選
  const MARK = '[☒■√✓✔☑▣●]';
  const isTicked = (txt, opt) => new RegExp(MARK+'\\s*'+opt).test(txt||'');
  // 教學助理：新版範本是勾選（是否申請教學助理(TA)：□需要，請註明條件：___ □不需要），舊版是打字（是否需要教學助理：需要／不需要）
  let ta_needed = null, ta_requirement_note = '';
  const taNewBlock = (basicText.split(/是否申請教學助理\s*[(（]TA[)）]\s*[：:]/)[1] || '');
  if (taNewBlock) {
    ta_needed = isTicked(taNewBlock,'不需要') ? false : isTicked(taNewBlock,'需要') ? true : null;
    ta_requirement_note = ((taNewBlock.match(/請註明條件\s*[：:]\s*([^\n]*)/)||[])[1]||'').replace(/[_＿]+/g,'').replace(/[□☐☒■√✓✔☑▣●]?\s*不需要.*$/,'').trim();
  } else {
    const taNeededRaw = reField('是否需要教學助理');
    ta_needed = /^不需要/.test(taNeededRaw) ? false : /^需要/.test(taNeededRaw) ? true : null;
    ta_requirement_note = reField('教學助理條件說明').replace(/（選填，無則留空）$/,'').trim();
  }
  // 校際選課（115-2 起）：□提供 □不提供，兩個都沒勾或都勾 = 未選
  const icRaw = reField('校際選課');
  const icYes = isTicked(icRaw,'提供'), icNo = isTicked(icRaw,'不提供');
  const intercollegiate_open = (icNo && !icYes) ? false : (icYes && !icNo) ? true : null;

  // 評量方式表格（依表頭「項目」「比例」判斷，跳過表頭列）
  const asmntRows = findTableByHeader(['項目','比例']).slice(1).filter(r=>r.some(c=>c));
  let assessment = asmntRows.map(r=>({ name:r[0]||'', pct:parseFloat(r[1])||0, desc:r[2]||'' }));
  // 找不到表格 → 改用文字備援解析：逐行嚴格比對「數字. 項目名稱（NN%）：說明」格式
  // （刻意不用getListItems的跨行接續邏輯，因為週教學進度可能沒有獨立標題、混在評量方式底下，
  //   跨行接續會把週次內容誤黏到最後一項評量說明裡）
  if (!assessment.length) {
    const lines = (sections['評量方式']||[]).filter(el=>el.tagName!=='TABLE')
      .flatMap(el => el.textContent.split('\n')).map(l=>l.trim()).filter(Boolean);
    assessment = [];
    lines.forEach(line => {
      const m = line.match(/^\d+[.、]\s*(.*?)[（(]\s*(\d+)\s*%\s*[）)]\s*[:：]?\s*(.*)$/);
      if (m) assessment.push({ name:m[1].trim(), pct:parseFloat(m[2]), desc:m[3].trim() });
    });
  }

  // 教學進度表格（依表頭「週次」「主題」判斷，跳過表頭列）
  const weekTable = findTableByHeader(['週次','主題']);
  const weekRows = weekTable.slice(1);
  // v10.109：依表頭文字找欄位（不依位置）——新版有「授課老師」欄，數位課程另有「教學型態」欄
  const wkHdr = weekTable[0] || [];
  const wkCol = (...kws) => wkHdr.findIndex(c => kws.some(k => c.includes(k)));
  const cTitle = wkCol('主題'), cContent = wkCol('內容'), cTeacher = wkCol('授課老師','授課教師'), cMode = wkCol('教學型態');
  const cell = (r, i) => i >= 0 ? (r[i]||'') : '';
  const matchMode = (txt) => {
    const t = (txt||'').trim();
    if (!t) return '';
    if (t === '非同步') return 'async';
    if (t === '同步') return 'sync';
    if (t.includes('實體')) return 'inperson';
    return '';
  };
  let weeks;
  if (weekRows.length) {
    weeks = weekRows.map((r,i)=>{
      const weekNum = parseInt(r[0]) || (i+1);
      return { week:weekNum, title:cell(r,cTitle), teacher:cell(r,cTeacher), content:cell(r,cContent), mode: matchMode(cell(r,cMode)) };
    });
  } else {
    // 找不到表格 → 全文件掃描抓「第N週：內容」這種寫法的段落（數字前後允許有空格，兩種寫法都吃得下）。
    // 不符合這個格式的行（例如「第一部分：前行」這類分類標題）會被自然跳過，不會誤判成一週。
    const allLines = Array.from(wrap.querySelectorAll('p, li'))
      .flatMap(el => el.textContent.split('\n')).map(l=>l.trim()).filter(Boolean);
    weeks = [];
    allLines.forEach(line => {
      const m = line.match(/^第\s*(\d+)\s*週[：:]\s*(.*)$/);
      if (m) weeks.push({ week: parseInt(m[1]), title: m[2].trim(), teacher:'', content:'', mode:'' });
    });
  }
  while (weeks.length < 16) weeks.push({week:weeks.length+1,title:'',teacher:'',content:'',mode:''});

  // 參考書目：用 H3「必讀」「參考」切
  let bibReq=[], bibOpt=[];
  const bibSection = sections['參考書目']||[];
  let bibMode = null;
  bibSection.forEach(el=>{
    // v10.109：「必讀」「參考」若不是標題格式、只是單獨一行的一般段落，也當成分段標題
    const bt = el.textContent.trim();
    if (el.tagName==='H3' || bt==='必讀' || bt==='參考') { bibMode = bt==='必讀'?'req':(bt==='參考'?'opt':(el.tagName==='H3'?null:bibMode)); }
    else if (bibMode && el.textContent.trim()) {
      const txt = el.textContent.replace(/^\d+[.、]\s*/,'').trim();
      if (!txt || txt.startsWith('※')) return; // v10.109：範本預留的「1. 」空白行不算一筆書目
      if (bibMode==='req') bibReq.push(txt); else bibOpt.push(txt);
    }
  });

  const data = {
    overview_zh: getText('課程概述').replace(/^（請填寫.*）$/,'').trim(),
    cohort_note, prerequisite_note, ta_needed, ta_requirement_note,
    objectives: getListItems('教學目標').map(t=>({text:t})),
    methods: getListItems('教學方法').map(t=>({text:t})),
    assessment, weeks, intercollegiate_open,
    bibliography: { required:bibReq, optional:bibOpt },
    // 新版標題「修課注意事項或其他補充」，舊版標題「備註」也照樣認得
    notes: (getText('修課注意事項或其他補充') || getText('備註')).replace(/^（選填）$/,'').trim(),
    digital_info: {}
  };
  const interactionNote = getText('師生互動方式').replace(/^（選填）$/,'').trim();

  if (isDigital) {
    // 數位課程申請書資訊這張表格本身沒有「欄位/內容」表頭列（第一列就是第一筆資料），
    // 不能再靠「找表頭」去定位表格，改成把全文件所有表格的每一列都攤平掃一次，
    // 直接比對標籤文字（其他表格如評量方式/教學進度的列，標籤對不上這12個key，不會誤蓋到）
    const digRows = allTables.flatMap(rows => rows);
    const map = {};
    digRows.forEach(r=>{ if(r[0]) map[r[0].trim()] = (r[1]||'').trim(); });
    const yn = (label) => { const v=map[label]||''; return /是/.test(v) && !/否/.test(v); };
    const v = (label) => map[label]||'';
    data.digital_info = {
      is_first_application: yn('是否第一次申請開設遠距教學課程'),
      full_english: yn('全英語教學'),
      program_level: [
        ...(/碩士班/.test(v('課程學制（可填多個）'))?['masters']:[]),
        ...(/在職/.test(v('課程學制（可填多個）'))?['masters_inservice']:[])
      ],
      async_platform_url: v('非同步線上平台網址'),
      sync_platform: /Teams/i.test(v('同步線上教學系統'))?'teams' : /Meet/i.test(v('同步線上教學系統'))?'meet' : (v('同步線上教學系統')&&!/本學期無/.test(v('同步線上教學系統'))?'other':''),
      sync_platform_other: '',
      plan_file_url: v('教學計畫檔案連結網址'),
      interaction_methods: (() => {
        const raw = v('師生互動討論方式');
        const otherM = raw.match(/其他（?請說明）?[：:]\s*(.+)/);
        return {
          discussion_board:/討論區/.test(raw),
          office_hours: (raw.match(/教師辦公室時間[：:]\s*([^\n]+)/)||[])[1] || '',
          email: (raw.match(/教師電子信箱[：:]\s*([^\n]+)/)||[])[1] || '',
          ext: (raw.match(/教師校內分機[：:]\s*([^\n]+)/)||[])[1] || '',
          group: (raw.match(/開課社群群組[：:]\s*([^\n]+)/)||[])[1] || '',
          other: otherM ? otherM[1].trim() : ''
        };
      })(),
      assignment_methods: (() => {
        const raw = v('作業繳交方式（可填多個）');
        const otherM = raw.match(/其他做法\s*[（(]?請說明[）)]?\s*[：:]?\s*(.+)/);
        return {
          online_intro:/線上說明/.test(raw), online_realtime:/即時/.test(raw),
          file_upload:/上傳/.test(raw), online_quiz:/測驗/.test(raw),
          grade_query:/成績查詢/.test(raw), other: otherM ? otherM[1].trim() : ''
        };
      })(),
      hours_breakdown: {
        inperson_weeks: parseFloat((v('教學時數拆分-實體（週數/總時數）')||'').split('/')[0])||0,
        inperson_hours: parseFloat((v('教學時數拆分-實體（週數/總時數）')||'').split('/')[1])||0,
        async_weeks: parseFloat((v('教學時數拆分-非同步（週數/總時數）')||'').split('/')[0])||0,
        async_hours: parseFloat((v('教學時數拆分-非同步（週數/總時數）')||'').split('/')[1])||0,
        sync_weeks: parseFloat((v('教學時數拆分-同步（週數/總時數）')||'').split('/')[0])||0,
        sync_hours: parseFloat((v('教學時數拆分-同步（週數/總時數）')||'').split('/')[1])||0
      },
      notes_supplement: v('修課注意事項或其他補充')
    };
  }
  data.digital_info.interaction_note = interactionNote;
  return data;
}

/* ── 新舊比對與合併（v1.2） ─────────────────────────────────────────────
 * 匯入大綱時，若這門課已有大綱，會跳出新舊比對視窗讓使用者逐欄選「舊資料／新匯入」。
 * 這裡只放資料處理：欄位清單、每欄的預覽文字、依選擇合併；比對視窗的畫面各頁面自己做。
 */
const SYDIFF_FIELDS = [
  ['cohort_note','課程對象'], ['prerequisite_note','先備能力/知識/技能'],
  ['intercollegiate_open','校際選課'],
  ['ta_needed','是否申請教學助理(TA)'], ['ta_requirement_note','教學助理條件說明'],
  ['overview_zh','課程概述'],
  ['objectives','教學目標'], ['methods','教學方法'], ['interaction_note','師生互動方式'], ['assessment','評量方式'], ['weeks','教學進度'],
  ['bib_required','參考書目（必讀）'], ['bib_optional','參考書目（參考）'], ['notes','修課注意事項或其他補充']
];

// 比對的欄位清單；數位課程多一欄「數位課程申請書資訊」
function syllabusDiffFields(isDigital) {
  return isDigital ? SYDIFF_FIELDS.concat([['digital_info','數位課程申請書資訊']]) : SYDIFF_FIELDS;
}

// 比對視窗裡每一欄顯示的預覽文字
function syllabusDiffPreview(key, d) {
  d = d || {};
  switch(key) {
    case 'cohort_note': case 'prerequisite_note': case 'overview_zh': case 'notes': case 'ta_requirement_note':
      return d[key] || '（空白）';
    case 'ta_needed':
      return d.ta_needed===true ? '需要' : d.ta_needed===false ? '不需要' : '（未指定）';
    case 'intercollegiate_open':
      return d.intercollegiate_open===true ? '提供' : d.intercollegiate_open===false ? '不提供' : '（未選）';
    case 'interaction_note':
      return (d.digital_info||{}).interaction_note || '（空白）';
    case 'objectives': case 'methods':
      return (d[key]||[]).map((o,i)=>`${i+1}. ${o.text||o}`).join('\n') || '（空白）';
    case 'assessment':
      return (d.assessment||[]).map(a=>`${a.name||''}（${a.pct!=null?a.pct:0}%）${a.desc?'　'+a.desc:''}`).join('\n') || '（空白）';
    case 'weeks': {
      const filled = (d.weeks||[]).filter(w=>w.title||w.content);
      return filled.length ? filled.map(w=>`第${w.week}週：${w.title||''}${w.content?'　'+w.content:''}${w.teacher?'　（授課老師：'+w.teacher+'）':''}`).join('\n') : '（空白）';
    }
    case 'bib_required': return (d.bibliography?.required||[]).join('\n') || '（空白）';
    case 'bib_optional': return (d.bibliography?.optional||[]).join('\n') || '（空白）';
    case 'digital_info': return JSON.stringify(d.digital_info||{}, null, 1);
    default: return '';
  }
}

// digital_info 合併：先保留原有資料，再蓋上新的內容。
//  - 巢狀的師生互動、作業繳交、教學時數拆分逐項合併（新的沒有的子欄位保留舊值）
//  - 只有某一端才有的欄位（管理端的教材大綱、上課注意事項、LMS、「報告」勾選…）不會被清掉
//  - interactionNote 有給（包含空字串）就覆寫「師生互動方式」；給 null/undefined 則保留原值
function mergeDigitalInfo(prevDi, incomingDi, interactionNote) {
  const prev = prevDi || {};
  const out = Object.assign({}, prev);
  if (incomingDi) {
    Object.assign(out, incomingDi, {
      interaction_methods: Object.assign({}, prev.interaction_methods, incomingDi.interaction_methods),
      assignment_methods:  Object.assign({}, prev.assignment_methods,  incomingDi.assignment_methods),
      hours_breakdown:     Object.assign({}, prev.hours_breakdown,     incomingDi.hours_breakdown)
    });
  }
  if (interactionNote !== undefined && interactionNote !== null) out.interaction_note = interactionNote;
  return out;
}

// 依使用者在比對視窗的選擇合併新舊兩份大綱
//  choices：{欄位key: 'old'|'new'}，沒選的欄位預設用新匯入
//  digital_info 預設保留舊資料；「師生互動方式」最後才處理，避免被 digital_info 蓋掉
function mergeSyllabusDiff(oldData, newData, choices, isDigital) {
  const oldD = oldData || {}, newD = newData || {}, ch = choices || {};
  const merged = Object.assign({}, newD);
  merged.bibliography = Object.assign({required:[],optional:[]}, newD.bibliography);
  const oldDi = oldD.digital_info || {}, newDi = newD.digital_info || {};
  merged.digital_info = Object.assign({}, oldDi);
  syllabusDiffFields(isDigital).forEach(([key])=>{
    const side = ch[key] || 'new';
    const src = side==='old' ? oldD : newD;
    if (key==='bib_required') merged.bibliography.required = (src.bibliography?.required)||[];
    else if (key==='bib_optional') merged.bibliography.optional = (src.bibliography?.optional)||[];
    else if (key==='interaction_note') { /* 迴圈結束後再處理 */ }
    else if (key==='digital_info') merged.digital_info = side==='old' ? Object.assign({}, oldDi) : mergeDigitalInfo(oldDi, newDi, null);
    else merged[key] = src[key];
  });
  const inSide = ch.interaction_note || 'new';
  merged.digital_info.interaction_note = ((inSide==='old' ? oldDi : newDi).interaction_note) || '';
  return merged;
}
