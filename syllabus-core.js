/* ════════════════════════════════════════════════════════════════════
 * syllabus-core.js — admin.html / teacher.html 共用的課程大綱程式
 * v1.0  2026-12-29  第一階段 1a：Word 工具函式
 * v1.1  2026-12-29  第一階段 1b：標準範本匯入解析 parseStandardSyllabusDocx（需要 mammoth）
 * v1.2  2026-12-29  第一階段 1c：新舊比對欄位、預覽、合併（mergeSyllabusDiff、mergeDigitalInfo）
 * v1.3  2026-12-30  第一階段 1d：校內大綱 Word 組合 buildSyllabusDocxBlob（一般＋數位）、buildDigitalTeachingModes（需要 JSZip）
 * v1.4  2026-12-30  一般課程校內大綱新增「中英對照版」：buildSyllabusDocxBlob 加 lang 參數（'zh' 中文／'bi' 中英對照），
 *                   askSyllabusLang() 下載前選版本；中英版範本 general_output_bilingual.docx（中文版範本不動）
 *
 * 規則：這裡的函式兩個頁面共用，只改這一份。頁面裡不要再複製一份，
 *       也不要寫同名函式（後面定義的會蓋掉這裡的版本）。
 * 載入：<script src="syllabus-core.js?v=1.0"></script>，放在 JSZip、mammoth 之後、頁面主程式之前。
 * ════════════════════════════════════════════════════════════════════ */

const SYLLABUS_CORE_VERSION = '1.4';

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

/* ── 校內大綱 Word 組合（v1.3） ─────────────────────────────────────────
 * 一般課程用 general_output.docx、數位課程用 digital_output.docx（範本由頁面自己下載後傳進來）。
 * 頁面負責：找到開課資料 o、讀大綱 d、讀授課教師與幹部、下載範本；這裡負責把資料填進範本。
 * 原本 admin.html 的 buildFilledSyllabusBlob 與 teacher.html 的 buildMyFilledSyllabusBlob 各有一份，
 * 合併成這一份（以 admin 版為準）。教師端原本數位課程作業繳交少了「報告」、書目少了「必讀／參考」小標，
 * 改用這一份後與管理端一致（2026-12-30 以 digital_output.docx 實際範本核對）。
 */
const SYLLABUS_REQ_LABEL = { req:'必修', sel:'選修', go:'二選一' };

/* ── v1.4 中英對照版（只有一般課程；數位課程一律中文版）─────────────────── */
const SYLLABUS_REQ_LABEL_EN = { req:'Required', sel:'Elective', go:'Choose 1 of 2' };
const SYLLABUS_TEMPLATE_BILINGUAL = 'general_output_bilingual.docx';

// 英文單複數：1 credit／2 credits、1 class hour／2 class hours
function syllabusCreditsEn(n) { return n == null || n === '' ? '' : (Number(n) === 1 ? '1 credit' : `${n} credits`); }
function syllabusHoursEn(n)   { return n == null || n === '' ? '' : (Number(n) === 1 ? '1 class hour' : `${n} class hours`); }

// 下載前選版本：回傳 'zh'（中文版）、'bi'（中英對照版）或 null（取消）。admin／teacher 共用同一個視窗
function askSyllabusLang(note) {
  return new Promise(resolve => {
    const ov = document.createElement('div');
    ov.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:99999;display:flex;align-items:center;justify-content:center';
    const box = document.createElement('div');
    box.style.cssText = 'background:#fff;border-radius:10px;padding:22px 24px;min-width:300px;max-width:420px;box-shadow:0 8px 30px rgba(0,0,0,.25);font-size:14px;color:#222';
    box.innerHTML = '<div style="font-weight:600;font-size:15px;margin-bottom:6px">下載課程大綱</div>'
      + '<div style="color:#666;margin-bottom:16px">請選擇版本' + (note ? '<br><span style="font-size:12.5px">' + escapeXml(note) + '</span>' : '') + '</div>'
      + '<div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap">'
      + '<button type="button" data-v="" class="btn">取消</button>'
      + '<button type="button" data-v="bi" class="btn">中英對照版</button>'
      + '<button type="button" data-v="zh" class="btn btn-pri">中文版</button></div>';
    ov.appendChild(box);
    const done = v => { document.removeEventListener('keydown', onKey); ov.remove(); resolve(v || null); };
    const onKey = e => { if (e.key === 'Escape') done(null); };
    box.querySelectorAll('button').forEach(b => b.onclick = () => done(b.dataset.v));
    ov.onclick = e => { if (e.target === ov) done(null); };
    document.addEventListener('keydown', onKey);
    document.body.appendChild(ov);
    box.querySelector('[data-v="zh"]').focus();
  });
}

// 數位課程「教學方式」與每週時數：由每週教學型態自動計算（畫面預覽、校內大綱、報部大綱共用）
function buildDigitalTeachingModes(weeks, hoursPerWeek, tm){
  tm = tm || {};
  const c = {inperson:0, async:0, sync:0};
  (weeks||[]).forEach(w=>{ if(w.mode && c[w.mode]!==undefined) c[w.mode]++; });
  const A = c.inperson*hoursPerWeek, B = c.sync*hoursPerWeek;
  const weekly = Math.round(((A+B)/18 + Number.EPSILON)*100)/100;
  const lines = [];
  if (tm.material!==false) lines.push('提供線上課程主要及補充教材');
  if (tm.assistant!==false) lines.push('有線上教師與線上助教');
  if (c.inperson>0) lines.push('採用面授教學，次數：'+c.inperson+'次，總時數：A= '+A+'小時');
  lines.push('採用線上非同步教學，即採用本校Moodle遠距教學平台進行線上教學');
  if (c.sync>0) lines.push('提供線上同步教學，即同一時間透過網路視訊連線進行教學次數：'+c.sync+'次，總時數：B= '+B+'小時');
  if ((tm.other_text||'').trim()) lines.push('其它：'+tm.other_text.trim());
  return {counts:c, A, B, weekly, lines};
}

// params：{ o: 開課資料(v_course_schedule 一列), d: 大綱(syllabi 一列，可為 {}), isDigital,
//           teacherRows: offering_teachers 查詢結果 [{teachers:{name_zh,teacher_type}}], hasTA, templateBuf }
// 回傳 { blob, fileName }
async function buildSyllabusDocxBlob({ o, d, isDigital, teacherRows, hasTA, templateBuf, lang }) {
  d = d || {};
  // v1.4：lang==='bi' 且為一般課程時輸出中英對照（範本由呼叫端依版本下載）；其他情況與原本完全相同
  const bi = lang === 'bi' && !isDigital;
  const L = (zh, en) => bi ? zh + ' ' + en : zh;
  const ot = teacherRows || [];
  const teacherNames = ot.map(t=>t.teachers?.name_zh||'?').join('、') || '（尚未指派）';
  const teacherType = ot[0]?.teachers?.teacher_type;
  const zip = await JSZip.loadAsync(templateBuf);
  await fixTemplateFonts(zip);
  const xmlStr = await zip.file('word/document.xml').async('string');
  const xmlDoc = new DOMParser().parseFromString(xmlStr, 'application/xml');

  // 動態表格：評量方式 / 教學進度
  const assessment = d.assessment || [];
  fillDynamicTableRows(xmlDoc, 'ASSESSMENT_ROWS', assessment, item => [item.name||'', item.pct!=null?String(item.pct):'', item.desc||'']);

  const weeksWithData = (d.weeks||[]).filter(w=>w.title||w.content);
  // v10.109：第4欄「授課老師」（協同授課才需要填；範本只有3欄時多出的值會被忽略）
  fillDynamicTableRows(xmlDoc, 'WEEKS_ROWS', weeksWithData, w => [String(w.week), w.title||'', w.content||'', w.teacher||'']);

  // 每週教學型態統計（一般課程用不到，但先算好給數位課程的表格跟checkbox共用）
  const weekModeCount = {inperson:0,async:0,sync:0};
  (d.weeks||[]).forEach(w=>{ if(w.mode && weekModeCount[w.mode]!==undefined) weekModeCount[w.mode]++; });
  const hoursPerWeek = o.credits || 0;

  if (isDigital) {
    // 數位課程申請書裡「課程內容大綱及進度」是一個巢狀表格（週次/授課內容/實體/非同步/同步時數），
    // 依每週實際填寫的mode，把該週時數(=這門課每週學分數小時)放進對應欄位，其他欄位留空
    fillDynamicTableRows(xmlDoc, 'DGTL_WEEK_TABLE', weeksWithData, w => [
      String(w.week), w.content || w.title || '',
      w.mode==='inperson' ? hoursPerWeek : '',
      w.mode==='async' ? hoursPerWeek : '',
      w.mode==='sync' ? hoursPerWeek : ''
    ]);
  }

  // 師生互動/作業繳交/教材大綱/上課注意事項這4項，任何課程都該有，不是數位課程專屬概念，
  // 所以跟isDigital區塊拆開，搬到序列化之前先算好——這樣才能在還是DOM的階段，把「完全沒填」的欄位整段標題+內容一起刪掉，
  // 而不是留著空白標題卡在那裡，或印出「（未勾選任何選項）」這種在正式文件裡顯得突兀的字樣
  const di = d.digital_info || {};
  const im = di.interaction_methods||{};
  const interactionLines = ['教學平臺討論區'];
  if (im.office_hours) interactionLines.push('教師辦公室時間：'+im.office_hours);
  if (im.email) interactionLines.push('教師電子信箱：'+im.email);
  if (im.ext) interactionLines.push('教師校內分機：'+im.ext);
  if (im.group) interactionLines.push('開課社群群組：'+im.group);
  if (im.other) interactionLines.push('其他：'+im.other);

  const am = di.assignment_methods||{};
  const assignmentOpts = [];
  if (am.online_intro) assignmentOpts.push('提供線上說明作業內容');
  if (am.online_realtime) assignmentOpts.push('線上即時作業填答');
  if (am.file_upload) assignmentOpts.push('作業檔案上傳及下載');
  if (am.report) assignmentOpts.push('報告');
  if (am.online_quiz) assignmentOpts.push('線上測驗');
  if (am.grade_query) assignmentOpts.push('成績查詢');
  if (am.other) assignmentOpts.push('其他：'+am.other);
  // 完全沒勾選時，不再印「（未勾選任何選項）」這種字樣，改成把整段標題+內容從文件裡拿掉(見下面removeSectionIfEmpty)

  // 只有校內大綱(general_output.docx/digital_output.docx)才做「空白就整段隱藏」，
  // 官方報部文件(digital_report_output.docx)是固定格式的申請書，走另一個函式buildDigitalReportBlob，不會被這裡影響
  removeSectionIfEmpty(xmlDoc, 'ASSIGNMENT_METHODS', assignmentOpts.length === 0);
  removeSectionIfEmpty(xmlDoc, 'MATERIAL_OUTLINE', !((di.material_outline||'').trim()));
  removeSectionIfEmpty(xmlDoc, 'CLASS_NOTES', !((di.class_notes||'').trim()));
  // v10.109：師生互動方式（一般課程，自由文字）沒填就整段不印
  const interactionNote = (di.interaction_note||'').trim();
  removeSectionIfEmpty(xmlDoc, 'INTERACTION_NOTE', !interactionNote);

  // 序列化回字串，接著做一般文字置換
  let xml = new XMLSerializer().serializeToString(xmlDoc);

  // Word的文字節點裡 \n 不會變成換行，必須塞真正的 <w:br/> 標記才會換行；
  // 這裡先把每一項分別escape，再用 <w:br/> 接起來（不能整段交給最後迴圈再escape，否則<w:br/>會被跟著轉成文字）
  // <w:br/>不能直接塞進<w:t>文字內容裡(這是不合法的XML巢狀結構，w:t只能放純文字)，
  // 正確做法是用它「關閉目前的文字節點與run、插入一個只放<w:br/>的獨立run、再開一個新的run與文字節點」，
  // 這樣代入到範本原本的<w:t>{{TAG}}</w:t>位置時，前後才能跟原本的<w:r><w:t>...</w:t></w:r>正確接起來
  // joinBr()／splitLines() 改用 syllabus-core.js 的共用版本

  const objectives = joinBr((d.objectives||[]).map((o,i)=>`${i+1}. ${stripLeadingNumber(o.text||o)}`));
  // 數位課程的教學方法完全由系統依每週型態自動產生(不讀 d.methods)，一般課程維持原本自由清單
  const methods = joinBr(isDigital
    ? buildDigitalTeachingModes(d.weeks, hoursPerWeek, (d.digital_info||{}).teaching_modes).lines.map((t,i)=>`${i+1}. ${t}`)
    : (d.methods||[]).map((m,i)=>`${i+1}. ${stripLeadingNumber(m.text||m)}`));
  // 過濾掉空白項目(例如老師點了「+新增參考書目」但沒實際打字)，避免出現「參考 / 2.」這種後面沒內容的空白編號
  const bibReqList = (d.bibliography?.required||[]).filter(b=>(b||'').trim());
  const bibOptList = (d.bibliography?.optional||[]).filter(b=>(b||'').trim());
  const bibReq = joinBr(bibReqList.map((b,i)=>`${i+1}. ${stripLeadingNumber(b)}`));
  const bibOpt = joinBr(bibOptList.map((b,i)=>`${bibReqList.length+i+1}. ${stripLeadingNumber(b)}`)); // 編號接續必讀繼續往下算，不重新從1開始
  // digital_output.docx用的是單一{{BIBLIOGRAPHY}}佔位符（不像general_output.docx分開兩個佔位符），
  // 沿用digital_report_output.docx同一套做法：必讀/參考標題+內容都組進同一段文字裡
  const bibLines = [];
  if (bibReqList.length) { bibLines.push('必讀'); bibReqList.forEach((b,i)=>bibLines.push(`${i+1}. ${stripLeadingNumber(b)}`)); }
  if (bibOptList.length) { bibLines.push('參考'); bibOptList.forEach((b,i)=>bibLines.push(`${bibReqList.length+i+1}. ${stripLeadingNumber(b)}`)); }

  // v10.84 校內大綱(一般課程)新增「授課學期」「是否申請教學助理(TA)」：TA需求優先序＝d.ta_needed(明確指定) > 自動偵測(offering_staff有無TA)
  const taNeededGeneral = (d.ta_needed===true || d.ta_needed===false) ? d.ta_needed : hasTA;
  const taCondText = (d.ta_requirement_note||'').trim();
  const assessmentItems = assessment.map(a=>`${a.name||''}（${a.pct!=null?a.pct:0}%）${a.desc?'　'+a.desc:''}`);
  // NOTES：d.notes跟ta_requirement_note都可能是使用者自己打的多行內容(textarea輸入)，
  // 各自先用\n拆開再攤平成一個陣列，才能正確套用joinBr產生真正的<w:br/>換行(不能直接join('\n')後escapeXml，
  // 那樣換行符號只是原始字元留在XML文字節點裡，Word不會當成真正的換行，全部會擠成一段)
  // 一般課程的教學助理條件改顯示在「是否申請教學助理(TA)」那一行(v10.84)，不再重複放進備註；數位課程維持原樣
  const notesLines = [d.notes, (isDigital && d.ta_requirement_note) ? `教學助理條件：${d.ta_requirement_note}` : '']
    .filter(Boolean).flatMap(s => s.split('\n')).filter(Boolean);

  // raw：值本身已經escape好、可能含真正的<w:br/>標記，最後置換時不能再escape一次
  let rawReplacements = {
    '{{COURSE_NAME}}': escapeXml(o.name_zh||''), '{{COURSE_CODE}}': escapeXml(o.code||''), '{{COURSE_NAME_EN}}': escapeXml(o.name_en||''),
    '{{REQ_TYPE}}': escapeXml((SYLLABUS_REQ_LABEL[o.req_type]||o.req_type||'') + (bi && SYLLABUS_REQ_LABEL_EN[o.req_type] ? ' / ' + SYLLABUS_REQ_LABEL_EN[o.req_type] : '')),
    '{{CREDITS}}': escapeXml(o.credits!=null?String(o.credits):''),
    '{{CREDITS_EN}}': escapeXml(syllabusCreditsEn(o.credits)), '{{HOURS_EN}}': escapeXml(syllabusHoursEn(o.credits)),   // 只有中英版範本有這兩個代碼
    '{{DIGITAL_CHECKBOX}}': escapeXml(buildCheckbox(isDigital,L('是','Yes'))+'　'+buildCheckbox(!isDigital,L('否','No'))),
    '{{AUDIT_CHECKBOX}}': escapeXml((o.is_audit?'■':'□')+L('提供','Open')+'　'+(o.is_audit?'□':'■')+L('不提供','Not open')),
    '{{COHORT_NOTE}}': joinBr(splitLines(d.cohort_note)), '{{PREREQUISITE_NOTE}}': joinBr(splitLines(d.prerequisite_note)),
    '{{INTERCOLLEGIATE_CHECKBOX}}': escapeXml((d.intercollegiate_open===true?'■':'□')+L('提供','Open')+'　'+(d.intercollegiate_open===false?'■':'□')+L('不提供','Not open')),
    '{{INTERACTION_NOTE}}': joinBr(splitLines(interactionNote)),
    '{{SEMESTER_LABEL}}': escapeXml(o.semester_label || ((o.academic_year!=null&&o.semester_num!=null)?(o.academic_year+'-'+o.semester_num):'')),
    '{{TA_YES_CHECKBOX}}': escapeXml(buildCheckbox(taNeededGeneral,L('需要','Yes'))),
    '{{TA_NO_CHECKBOX}}': escapeXml(buildCheckbox(!taNeededGeneral,L('不需要','No'))),
    '{{TA_CONDITION}}': escapeXml(taNeededGeneral && taCondText ? taCondText : '_________________________________'),
    '{{OVERVIEW}}': joinBr(splitLines(d.overview_zh)), '{{OBJECTIVES}}': objectives, '{{METHODS}}': methods,
    '{{BIB_REQUIRED}}': bibReq, '{{BIB_OPTIONAL}}': bibOpt,
    '{{NOTES}}': joinBr(notesLines),
    // 這幾項不分課程類型都共用同一份資料(digital_info裡的欄位，儘管命名沿用舊有的di變數，實際上任何課程都會存取)
    '{{INTERACTION_METHODS}}': joinBr(interactionLines),
    '{{ASSIGNMENT_METHODS}}': joinBr(assignmentOpts),
    '{{ASSESSMENT}}': joinBr(assessmentItems),
    '{{MATERIAL_OUTLINE}}': joinBr((di.material_outline||'').split('\n').filter(Boolean)),
    '{{CLASS_NOTES}}': joinBr((di.class_notes||'').split('\n').filter(Boolean)),
  };

  if (isDigital) {
    const autoMode = Object.entries(weekModeCount).sort((a,b)=>b[1]-a[1])[0][0];
    // 教學時數拆分改成自動計算：週數=該模式統計出來的週數，總時數=週數×每週學分時數，不再讓admin手動輸入
    const hb = {
      inperson_weeks: weekModeCount.inperson, inperson_hours: weekModeCount.inperson * hoursPerWeek,
      async_weeks: weekModeCount.async, async_hours: weekModeCount.async * hoursPerWeek,
      sync_weeks: weekModeCount.sync, sync_hours: weekModeCount.sync * hoursPerWeek
    };
    const weeksSummaryItems = (d.weeks||[]).filter(w=>w.title||w.content)
      .map(w=>`第${w.week}週｜主題：${w.title||''}｜說明：${w.content||''}`);

    // 教學助理需求判斷優先順序：共同欄位(d.ta_needed，admin/老師明確指定) > 數位申請書裡的舊覆寫欄位 > 自動偵測(offering_staff有沒有指派TA)
    const override = di.ta_needed_override;
    const finalTA = (d.ta_needed===true || d.ta_needed===false) ? d.ta_needed
                   : (override==='yes' ? true : override==='no' ? false : hasTA);

    Object.assign(rawReplacements, {
      '{{ACADEMIC_YEAR}}': escapeXml(o.academic_year!=null?String(o.academic_year):''),
      '{{SEMESTER_CHECKBOX}}': escapeXml(buildCheckbox(o.semester_num===1,'上學期')+'  '+buildCheckbox(o.semester_num===2,'下學期')+'  □其他：'),
      '{{FIRST_APPLICATION_CHECKBOX}}': escapeXml(buildCheckbox(!!di.is_first_application,'是')+'  '+buildCheckbox(!di.is_first_application,'否')),
      '{{REQ_TYPE_CHECKBOX}}': escapeXml(buildCheckbox(o.req_type==='req','必修')+'  '+buildCheckbox(o.req_type==='sel'||o.req_type==='go','選修')+'  □其他：'),
      '{{TEACHER_NAME}}': escapeXml(teacherNames),
      '{{TEACHER_TYPE_CHECKBOX}}': escapeXml(buildCheckbox(teacherType==='full_time','專任')+'  '+buildCheckbox(teacherType&&teacherType!=='full_time','兼任')+'  □其他：'),
      '{{TEACHING_MODE_CHECKBOX}}': joinBr([
        buildCheckbox(autoMode==='async'||weekModeCount.inperson+weekModeCount.async+weekModeCount.sync===0,'非同步遠距教學'),
        buildCheckbox(autoMode==='sync','同步遠距教學')
      ]),
      '{{PROGRAM_LEVEL_CHECKBOX}}': escapeXml(buildCheckbox((di.program_level||[]).includes('masters'),'碩士班')+'  '+buildCheckbox((di.program_level||[]).includes('masters_inservice'),'碩士在職專班')),
      '{{MAX_STUDENTS}}': escapeXml(o.max_students!=null?String(o.max_students):''),
      '{{FULL_ENGLISH_CHECKBOX}}': escapeXml(buildCheckbox(!!di.full_english,'是')+'  '+buildCheckbox(!di.full_english,'否')),
      '{{ASYNC_PLATFORM_URL}}': escapeXml(di.async_platform_url||''),
      '{{SYNC_PLATFORM_CHECKBOX}}': joinBr([
        buildCheckbox(di.sync_platform==='teams','Microsoft Teams'),
        buildCheckbox(di.sync_platform==='meet','Google Meet'),
        buildCheckbox(di.sync_platform==='other','其他：'+(di.sync_platform_other||'')),
        buildCheckbox(!di.sync_platform,'本學期無同步遠距教學規劃')
      ]),
      '{{PLAN_FILE_URL}}': escapeXml(di.plan_file_url||''),
      '{{TA_NEEDED_CHECKBOX}}': escapeXml(buildCheckbox(finalTA,'是')+'  '+buildCheckbox(!finalTA,'否')),
      '{{OVERVIEW}}': joinBr(splitLines(d.overview_zh)),
      '{{COHORT_AND_PREREQ}}': joinBr([d.cohort_note,d.prerequisite_note].filter(Boolean).flatMap(splitLines)),
      '{{WEEKS_SUMMARY}}': joinBr(weeksSummaryItems),
      '{{HOURS_INPERSON_CHECKBOX}}': escapeXml(buildCheckbox((hb.inperson_weeks||0)>0,'')),
      '{{HOURS_INPERSON_WEEKS}}': escapeXml(hb.inperson_weeks?String(hb.inperson_weeks):''),
      '{{HOURS_INPERSON_HOURS}}': escapeXml(hb.inperson_hours?String(hb.inperson_hours):''),
      '{{HOURS_ASYNC_CHECKBOX}}': escapeXml(buildCheckbox((hb.async_weeks||0)>0,'')),
      '{{HOURS_ASYNC_WEEKS}}': escapeXml(hb.async_weeks?String(hb.async_weeks):''),
      '{{HOURS_ASYNC_HOURS}}': escapeXml(hb.async_hours?String(hb.async_hours):''),
      '{{HOURS_SYNC_CHECKBOX}}': escapeXml(buildCheckbox((hb.sync_weeks||0)>0,'')),
      '{{HOURS_SYNC_WEEKS}}': escapeXml(hb.sync_weeks?String(hb.sync_weeks):''),
      '{{HOURS_SYNC_HOURS}}': escapeXml(hb.sync_hours?String(hb.sync_hours):''),
      '{{HOURS_OTHER}}': '',
      '{{BIBLIOGRAPHY}}': joinBr(bibLines),
      // v1.3：多行內容改用標準 Word 換行（原本 join('\n') 後換行會消失）
      '{{NOTES_SUPPLEMENT}}': joinBr([di.notes_supplement, d.ta_requirement_note ? `教學助理條件：${d.ta_requirement_note}` : ''].filter(Boolean).flatMap(splitLines))
    });
  }

  for (const [key, val] of Object.entries(rawReplacements)) {
    xml = xml.split(key).join(val);
  }
  zip.file('word/document.xml', xml);

  const blob = await zip.generateAsync({ type:'blob', mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  const fileName = `${o.semester_label}_${o.code}${o.name_zh}課程大綱${bi ? '_中英對照' : ''}.docx`;
  return { blob, fileName };
}
