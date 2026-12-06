# BWBC 除錯手冊（出問題時照步驟排查，不要從零開始猜）

## 症狀1：「某個功能之前明明有，現在不見了」

**不要做的事**：不要直接假設要重寫這個功能。多數情況下程式碼還在，只是被某次操作蓋掉了，或是這次對話拿到的Project檔案本身就是舊版本。

**標準排查順序（2026-07-04更新，改成GitHub diff優先，比翻commit history快）**：
1. **先確認repo是否可連**：`leetawu-tw/bwbc`是public repo，直接跑：
   ```bash
   curl -s "https://raw.githubusercontent.com/leetawu-tw/bwbc/main/{檔案名}" -o /tmp/gh_latest.html
   diff /mnt/project/{檔案名} /tmp/gh_latest.html
   wc -l /mnt/project/{檔案名} /tmp/gh_latest.html
   ```
   如果diff有大量輸出、行數差異明顯 → **Project裡的檔案是舊版本，問題不是「功能被刪掉」，是「這次對話一開始拿到的基底就缺這段」**。直接改用GitHub版本當基底繼續工作（用`grep -n`定位對應的插入點，把這次要做的修改重新套用上去），不用去猜、不用逐段找程式碼。
2. **如果GitHub上的版本也沒有這個功能**（diff是空的，或GitHub版也缺）→ 才進入下面的對話記錄排查：用`conversation_search`搜尋功能名稱／關鍵表名/關鍵函式名，通常能找到當時完整的開發過程（含中間修正、最終定稿版本），比翻GitHub commit history的訊息更容易看懂脈絡、也更完整（開發對話裡連同「為什麼這樣設計」「後來又修正了什麼bug」都在，commit message通常沒那麼詳細）。
3. 如果對話記錄也找不到，才去 GitHub repo 看 commit history（`https://github.com/leetawu-tw/bwbc/commits/main/{檔案名}`），用 `Ctrl+F` 找有沒有 `remove`、`revert`、`restore`、`clean base` 之類字樣的 commit。
4. 找到含該功能的正確版本後，抽取對應的 HTML/CSS/JS 區塊，移植進**目前最新版本**裡（套用目前的視覺風格與架構），不要整份檔案直接覆蓋蓋過去，否則會連帶失去後來做的其他功能。

**真實案例**：2026-07-04發現`admin.html`缺「課程幹部指派」，一開始用對話記錄排查法（步驟2）成功復原，但後來擴大檢查才發現Project版`admin.html`其實整整缺了6000多行（班級導師/操行/成績/兼課鐘點費/獎學金推薦五大模組），用GitHub diff一次抓出完整落差，比逐個功能翻對話記錄快十倍以上。**這證明步驟1（GitHub diff）該放在最前面**，不要先跳去對話記錄排查——如果一開始就先diff，會直接看到整份檔案缺了什麼，不會像那次一樣「先找到一個功能缺失，修好之後才發現還有更多」。

## 症狀2：上傳/儲存出現 403 或 RLS 相關錯誤

**標準排查順序**：
1. Supabase Dashboard → Storage，確認目標 bucket 是否存在（名稱要完全一致，大小寫敏感）。
2. 確認 bucket 的 Public/Private 設定是否符合預期。
3. 即使是 Public bucket，去 SQL Editor 確認有沒有對應的 INSERT/UPDATE policy（規則見 `conventions.md` 第9條）：
   ```sql
   SELECT * FROM pg_policies WHERE tablename = 'objects';
   ```
4. 確認使用者端 session 是否有效（F12 → Console，看有沒有 401 Unauthorized）。
5. 錯誤訊息本身通常已經講得很清楚（`Bucket not found` / `row-level security` / `403`），先看清楚錯誤文字再排查，不要跳過直接猜。

## 症狀3：Live Server 環境下出現怪異 JS 語法錯誤，但檔案本身語法檢查過關

**症狀特徵**：錯誤通常是 `Unexpected end of input`、`SyntaxError`，且只在瀏覽器透過 Live Server (127.0.0.1) 開啟時發生，直接用 `node --check` 檢查原始檔案卻沒有問題。

**處理方式**：
1. 直接懷疑是某個列印/匯出函式的模板字串裡含有未拆開的 `</body>`、`</html>` 或 `</script>`。
2. Grep 全檔案搜尋這幾個標籤的完整出現位置：
   ```bash
   grep -n "</body>\|</html>\|</script>" 檔案.html
   ```
3. 確認每一處是真正的頁面結尾（只會有一個），還是藏在 JS 模板字串裡（這些都要拆開，見 `conventions.md` 第1條）。

## 症狀4：測試帳號登入卡關（magic link 過期、email rate limit）

**不要做的事**：不要一直重複嘗試重寄 magic link，Supabase 預設 email 發送頻率限制很低（通常 2次/小時），很快就會卡住。

**處理方式（改用密碼登入，不影響正式環境的 magic link）**：
1. 確認測試帳號已存在於 `auth.users`（沒有的話先在 Supabase Dashboard → Authentication → Users 手動建立）。
2. 用 Service Role Key 跑一行指令幫帳號設密碼（不需要透過 email）：
   ```javascript
   // node 腳本，需要 SUPABASE_URL 和 SUPABASE_SERVICE_KEY 環境變數
   const { createClient } = require('@supabase/supabase-js');
   const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY,
     { auth: { autoRefreshToken: false, persistSession: false } });
   const { data } = await sb.auth.admin.listUsers();
   const u = data.users.find(x => x.email === '測試帳號email');
   await sb.auth.admin.updateUserById(u.id, { password: 'test1234' });
   ```
3. 如果該頁面（student.html/teacher.html/admin.html）還沒有密碼登入欄位，加一個（測試用，跟 magic link 並存，正式環境不受影響）。
4. 密碼登入走的是同一套 Supabase Auth session，登入後的權限、RLS 行為跟 magic link 登入完全一致，不會有差異。

## 症狀5：資料庫某一筆資料跟畫面顯示對不上（通常是舊測試資料殘留）

**不要做的事**：不要直接憑印象刪除，先查清楚再動手。

**標準排查順序**：
1. 寫 SQL 先 `SELECT` 出確切的那一筆（含關聯表的外鍵，例如透過學號查到對應的 student_id，再用 student_id 查關聯記錄），跟使用者核對內容無誤（姓名、課程、分數等）。
2. 確認這筆資料有沒有被其他表引用（外鍵依賴），避免刪除後產生孤兒資料。
3. 拿到確切的 id 之後，用 `DELETE FROM 表 WHERE id = '確切的id'` 精準刪除，不要用條件範圍模糊比對（避免刪錯範圍）。
4. 刪除後重新整理畫面驗證。

## 症狀6：畫面捲動時固定表頭（sticky thead）沒有生效

**標準排查順序**：
1. 檢查外層容器是否同時有 `max-height`（明確數值）+ `overflow:auto`，不能只有 `overflow-x:auto`（見 `conventions.md` 第3條）。
2. 確認 `<th>` 本身（不是只有 `<tr>`）有 `position:sticky; top:0;` 並且**自己也設了背景色**（不是只靠繼承），否則捲動時下面的內容會透出來。
3. 確認沒有更外層的祖先元素也設了 `overflow` 非 `visible`，搶走了 sticky 的定位基準（sticky 是相對「最近的有 overflow 設定的祖先」定位，如果中間有別的容器搶先設了 overflow，會在錯誤的地方生效）。

## 症狀7：新建立的帳號密碼登入失敗（舊帳號正常）

**症狀特徵**：帳號在 `auth.users` 裡確認存在、密碼欄位有值、`email_confirmed_at` 也有值，但登入就是失敗。F12 Console 通常會看到 `POST .../token?grant_type=password` 回應碼是 **400 還是 500**，這個區別是判斷方向的關鍵：

- **回 400**：單純密碼或帳號問題，先確認密碼是不是打對。
- **回 500（Internal Server Error）**：幾乎可以肯定是帳號是用 SQL 直接 INSERT 進 `auth.users` 建立的，不是走官方 API，照下面排查。

**標準排查順序**：
1. 確認帳號是否缺 `auth.identities` 記錄：
   ```sql
   SELECT au.id, au.email, ai.provider
   FROM auth.users au
   LEFT JOIN auth.identities ai ON ai.user_id = au.id
   WHERE au.email = '有問題的帳號email';
   ```
   如果 `provider` 是空的，代表缺這張表，照 `conventions.md` 第12條規則補上。
2. 確認幾個 token 欄位是不是 `NULL`（不是空字串）：
   ```sql
   SELECT confirmation_token, recovery_token, email_change_token_new, email_change
   FROM auth.users WHERE email = '有問題的帳號email';
   ```
   任何一個顯示 `null`，照 `conventions.md` 第12條規則的 UPDATE 補成空字串。
3. 兩項都修完，請使用者實際試登入一次驗證，不要只憑 SQL 查詢結果就判斷完成——密碼登入涉及 Supabase 內部驗證邏輯，SQL 層看起來對不代表登入一定會成功。

**這個問題只會發生在**：用 SQL 批次匯入帳密的場景（例如開學前一次性建立大量學生/老師帳號），透過正常的「新增使用者」介面或 Supabase Dashboard 手動建立的帳號不會有這個問題。

## 症狀8：重新上傳Storage檔案後，前端抓到的還是舊內容（無任何錯誤訊息）

**症狀特徵**：修改了某個檔案（如Word範本）的內容，重新上傳到Supabase Storage覆蓋同名檔案，但前端產生/讀取出來的結果還是反映舊版內容，**完全沒有任何錯誤訊息或例外**，畫面上看起來一切正常執行完畢。

**容易誤判的方向（這次踩過、繞了遠路）**：
- ❌ 以為是程式碼裡有重複/孤兒的函式定義 → 比對前後版本程式碼完全一致，排除
- ❌ 以為是檔案本身內容有問題（如標記被拆碎） → 直接拆開檔案XML逐字核對，確認檔案完全正常，排除
- ❌ 以為是JS記憶體變數快取 → 移除快取機制後問題依然存在，排除

**真正根因**：Supabase Storage 的 CDN 快取，跟以上三者都無關。

**標準排查順序**：
1. 先用 `console.log` 直接印出「程式實際抓到手的內容」（例如 `xml.includes('關鍵標記')`），不要憑猜測——這次就是加了這一行才10秒鐘確定問題
2. 確認是CDN快取後，照 `conventions.md` 第14條規則，改用 signed URL + `cache:'no-store'` + 時間戳記繞開快取
3. 套用修正後，務必請使用者實際重新測試一次（不需要無痕視窗，一般重新整理即可，因為問題在CDN/網路層，不是瀏覽器分頁的session/cookie層）

**判斷口訣**：「邏輯對、檔案對，結果還是舊的」= 九成是 Storage CDN 快取，直接加 console.log 驗證，不要靠猜測排查。

## 症狀9：bug 怎麼修都修不好、或畫面出現程式碼裡根本搜不到的內容——本機檔案不是最新版

**這是整個專案開發過程中發生頻率最高的一類問題**，已經發生超過5次（admin登入`sendMagicLink`、教師管理role欄位、照片上傳、`saveProfile`、兼課鐘點費`[[本學期]]`等），值得列在最前面優先排查。

**症狀特徵**：
- 回報的bug/錯誤訊息，跟目前實際程式碼內容完全對不上（例如使用者說看到`[[本學期]]`這個字串，但全專案搜尋找不到這段文字）
- 同一個bug回報了好幾次，每次都「修好」但下次又「壞了」
- 畫面上某個欄位的位置/內容跟程式碼描述的不一致

**根本原因**：使用者測試時用的本機檔案，跟最後一次拿到的修正版檔案不是同一份——可能是download資料夾跟專案資料夾各有一份互相搞混、瀏覽器分頁開著舊版沒重新整理、或中間手動編輯過本機檔案做測試（如改`type`參數）後忘記改回來。

**標準排查順序**：
1. **先不要假設是程式碼邏輯有新bug**，直接請使用者在本機檔案搜尋一段「這次新增、確定不會出現在舊版」的特定文字（如新函式名稱），確認搜得到/搜不到
2. 如果搜不到 → 確認版本不同步，請使用者重新下載最新檔案完整覆蓋本機，**不要急著去改程式碼**
3. 如果搜得到但結果還是不對 → 才是真正的程式碼bug，繼續往下排查

**預防建議**：每次給使用者重大修改的檔案，可以附帶一句「請在VS Code搜尋`某個這次新增的關鍵字`確認真的換成新版」，降低使用者漏看版本不同步的機率。

## 症狀10：要改或新增 view 之前，專案裡的 `views.sql` 與資料庫實際定義不一致

> 補回：原記於 2026-07-03，2026-10-23 從舊對話找回。

**真實案例**：要在 `v_course_schedule` 加欄位 `attendance_affects_grade`，原本想照專案 `views.sql` 改寫後 `CREATE OR REPLACE VIEW`；用 `pg_get_viewdef()` 查出的真實定義卻差了好幾個欄位（多了 `week_pattern`／`target_cohort`／`is_digital`／`is_audit`／`active`／`semester_id`，順序也不同）。直接覆蓋會把後來加上、卻沒同步回檔案的欄位整個蓋掉。

**標準排查**：改 view 之前一律先跑
```sql
SELECT pg_get_viewdef('view名稱', true);
```
拿到真實定義，再在正確位置插入或修改，不要信任 `views.sql`。

**另一個限制**：`CREATE OR REPLACE VIEW` 只能把新欄位加在**最後面**，插在中間會報 `42P16: cannot change name of view column "…" to "…"`。要改順序或名稱，只能 DROP 後重建（先確認沒有其他 view 依賴）。

## 症狀11：功能只在「先去過某個頁面」之後才正常，沒去過就出錯或給錯結果

**真實案例**：公告到期日選「至本學期為止」，如果使用者是直接開「新增公告」、沒有先點過「學期管理」頁面，算出來的到期日是錯的（fallback成6個月後，不是真正的學期結束日）。原因是這個功能讀的是一個全域快取變數（`SEMESTERS_ALL`），這個變數只有「學期管理」頁面的載入函式會去填，其他頁面的功能如果依賴這個快取，在快取還是空陣列`[]`的情況下就會用到fallback值或直接出錯，且**通常不會有任何錯誤訊息**，看起來像是「隨機性的bug」（因為使用者的操作順序每次不一定一樣，有時候剛好先去過那個頁面所以正常，有時候沒有）。

**根本原因**：用「某個頁面自己維護的全域快取陣列」當資料來源，而不是每次都重新查詢，省了API呼叫但犧牲了正確性保證。

**檢查方式**：任何函式如果讀取一個以`_`開頭或看起來像頁面專屬快取的陣列變數（如`SEMESTERS_ALL`、`_gradeSemesters`、`_conductSemesters`），先確認呼叫這個函式時，那個變數**保證**已經被填過，不能只假設「使用者應該會照順序操作」。

**正確做法**：改成呼叫共用的日期判斷函式（`getCurrentSemesterByDate()`，內部自己查詢，不依賴外部先填好的快取），不要依賴其他頁面是否已經被造訪過。

## 症狀12：is_current 這個欄位在同一份檔案裡被多處拿來當「預設學期」用，改一處不夠，要全面搜一次

**真實案例**：2026-07-04 統一「現在學期」判斷邏輯那次，一開始只發現時程提醒卡片跟儀表板用了`is_current`，修完之後才陸續發現操行成績管理、成績登錄、空白課程大綱列印、獎學金推薦新增期間，總共**6個不同的地方**都各自獨立寫了`.find(s=>s.is_current)`這段邏輯決定預設學期，是同一個anti-pattern被複製貼上了很多次。

**標準排查方式**：發現一處`is_current`被誤用當「預設學期」判斷後，**不要只修那一處**，全檔案搜一次：
```bash
grep -n "is_current" admin.html
```
逐一檢查每個出現點的語境——如果是`semesters.is_current`（決定排課可編輯範圍，正確用法，不要動）或`class_advisors.is_current`（決定導師是否現任，跟學期判斷完全無關，不要動）就跳過；如果是拿`semesters.is_current`去猜「現在是哪個學期」當某個功能的預設值，一律換成`getCurrentSemesterByDate()`。

## 症狀13：刪除或修改後，畫面看起來對，但實際沒生效，或切換頁籤後又恢復原狀

> 補回：原記於 2026-07-03（刪除筆數）與 2026-07-07（快取同步），合併為一條，2026-10-23 從舊對話找回。

**情況 A：資料庫根本沒刪到，卻沒有報錯**
`sb.from(...).delete().eq(...)` 刪到 0 筆時**不會回錯誤**（例如被 RLS 擋住、條件對不上）。畫面若直接當成功，就會出現「看起來刪了、重新整理又回來」。
**做法**：刪除與更新都加 `.select()`，檢查回傳筆數；0 筆就當失敗並提示，不要假裝成功。

**情況 B：資料庫刪了，但 JS 快取變數沒同步**
**真實案例**：2026-07-07 學倫審查文件，刪除已上傳的檔案後那一行確實消失，但切到別的審查類別頁籤再切回來，剛刪的檔案又冒出來。
**原因**：頁面資料先整批抓進 JS 變數（如 `ETHICS_UPLOADS`），切頁籤是拿這個變數重畫，不會重新查資料庫。刪除只移除了 DOM、沒更新變數，下次重畫就畫回來。
**做法**：只要畫面資料來自「先整批抓進變數」的模式，刪除或修改要同時做三件事：
```js
async function deleteX(id) {
  const { data, error } = await sb.from('table').delete().eq('id', id).select();
  if (error || !data?.length) { /* 提示失敗，不要往下 */ return; }
  CACHE_VAR = CACHE_VAR.filter(row => row.id !== id);   // 不能漏：只 remove DOM 不夠
  document.getElementById('row-'+id)?.remove();
}
```

## 症狀15：TA（或其他新角色）看到的名單「少幾筆」，而且每個人缺的人不一樣

> 補回：原記於 2026-09-28，後來遺失，2026-12-06 依規則 29 與 course-materials 待辦文件重建。

**症狀特徵**：「TA 課程管理／全班完成度總覽」補完 `enrollments_ta_read` 後，名單能出來了，但「應該 9 人只看到 8 人」，而且每位 TA 缺的人還不一樣（教師、admin 看都正常）。

**原因**：程式用巢狀 select（`enrollments` 帶出 `students(...)`）。外層 `enrollments` 與子表 `students` 是**各自套用 RLS**；`students` 沒有 TA 可讀政策時，被擋的那幾筆子表欄位會安靜地變成 `null`，前端 `.filter(Boolean)` 又把它們濾掉，畫面就少幾筆。每位 TA 因為各自對少數學生碰巧有其他讀取權，缺的人才會不同。

**排查順序**：
1. 看查詢字串有沒有巢狀帶出其他表（`表名(欄位…)`）。
2. 對每一張被帶出的子表查 `pg_policies`，確認該角色有可讀政策。
3. 補政策（2026-10-03 已確認執行並核對）：
```sql
CREATE POLICY students_ta_read ON students
FOR SELECT USING (
  id IN (SELECT e.student_id FROM enrollments e WHERE is_offering_ta(e.offering_id))
);
```
4. 請使用者用兩位不同 TA 帳號各看一次，人數一致才算完成。

詳見 `conventions.md` 規則 29。

## 症狀16：統計頁或填答頁突然多出一批沒人填的題目（或某些課程看不到該有的題目）

**可能原因**：`survey_questions` 是全域題庫。新增分類欄位（如 `kind='remote'`）或新題目後，沒有在讀取題目的地方加篩選。

**標準排查**：
1. `grep -n "survey_questions" admin.html teacher.html survey.html`：列出所有前端讀取點，確認一般統計有 `.neq('kind','remote')`。
2. 在資料庫跑 `SELECT kind, count(*) FROM survey_questions GROUP BY kind;`，確認各分類題數。
3. 填答頁題目不對：在 SQL Editor 執行 `SELECT get_survey_form_by_token('該連結token');`，看回傳的 `is_digital`、`questions[].kind`，確認是函式判斷問題還是前端顯示問題。
4. 看不到遠距題：先確認該課程 `courses.is_digital = true`，再確認該連結 `used=false`（已填過的連結不會再顯示題目）。
5. 出現重複的遠距題：多半是重跑過 `schema/remote_survey.sql` 且題目文字被改過，查 `SELECT sort_order, question_text, count(*) FROM survey_questions WHERE kind='remote' GROUP BY 1,2 HAVING count(*)>1;`，保留一筆其餘刪除（刪除前確認沒有 `survey_responses` 引用）。

詳細設計見 `User_Manual_V14.md` 第 69 節與 `conventions.md` 第 30 條。

## 症狀17：改欄位型別時出現 `cannot alter type of a column used by a generated column`（或「used by a view」）

**原因**：該欄位被生成欄位（如 `students.cohort`＝取學號前 3 碼）或視圖依賴，PostgreSQL 不允許直接改型別。

**排查順序**：
1. 先跑 `conventions.md` 第 31 條的三段查詢，找出所有依賴物件（生成欄位、視圖、索引、policy）。
2. **不要猜生成欄位的計算式**，用 `pg_get_expr` 動態讀出，在同一個 `DO $$ ... $$` 裡「暫存→移除→修改→重建→比對→還原視圖權限」。
3. 失敗時整段會還原，資料不會有任何變動；把錯誤訊息裡的依賴物件名稱補進暫存清單再重跑。
4. 成功後驗證：欄位型別、CHECK、視圖筆數、生成欄位抽樣（`SELECT student_code, cohort ... LIMIT 5`）。

## 症狀18：某位老師／學生「不該出現在清單卻出現」或「該出現卻沒出現」

**先不要假設是程式寫死**。先找出清單的篩選規則，再用 SQL 對照該人的資料欄位。例如「兼課鐘點費核銷」的規則是：`teachers.is_adjunct=true 且 active=true`，且（本學期有授課 或 當月已有核銷記錄）；授課是看該學期未停開、啟用的開課的 `offering_teachers`。

**診斷 SQL（一次看清楚）**：
```sql
SELECT t.name_zh, t.is_adjunct, t.active, t.adjunct_rank,
  (SELECT count(*) FROM offering_teachers ot JOIN course_offerings co ON co.id = ot.offering_id
     JOIN semesters s ON s.id = co.semester_id
    WHERE ot.teacher_id = t.id AND s.label = '115-1' AND co.is_active AND NOT co.is_cancelled) AS 授課數
FROM teachers t WHERE t.name_zh IN ('姓名1','姓名2');
```
常見原因：沒勾兼課（有授課也不進清單）、課程已停開但授課教師仍掛著（要排除 `is_cancelled`，見 `conventions.md` 第 34 條）、當月已有核銷記錄所以保留顯示。介面已有黃色提示列與卡片說明，先看那裡。

## 症狀19：調查開放之後才加選的學生（例如學分班）沒有填答連結，畫面上也找不到「產生連結」

**原因**：舊版「🎫 產生填答連結」只在調查為草稿時顯示。

**處理**：
1. 新版開放中的調查有「🎫 補產生連結」按鈕，只替沒有連結的已確認選課建立，並自動略過休學／退學學生。
2. 沒更新程式時，用 SQL 補（`conventions.md` 第 33 條的寫法），完成後重新整理頁面確認連結數。
3. 休學的人若已有連結，先 `SELECT` 預覽（休學／退學且 `used=false`），確認名單後再 `DELETE`。

**驗證**：頁面上「已產生連結：N 份」增加；「查看連結」找得到該同學；複製全部的欄位順序是姓名、課程、連結、Email、備註（學分班同學的 Email 是個人信箱、備註是課程類別）。

## 症狀20：休學的同學在名單上被標成「停修」，或後來才休學的人過去的學期也被標成休學，或被算進選課人數

**原因**（三種常見）：
1. 名單程式沒有依「原因開頭」轉換：休學／退學時選課記錄是 `withdrawn` 且原因開頭「休學」「退學」，程式卻直接顯示「停修」。
2. 拿 `students.status` 的**現在值**去套所有學期，後來才休學的人，過去正常修課的學期也被標成休學。
3. 查詢只抓 `status='confirmed'`，休學者被算進人數，或看不到標記。

**排查順序**：
1. 先查這位學生的歷程與選課：
   ```sql
   SELECT h.old_status, h.new_status, h.changed_at, h.is_applied FROM student_status_history h
   JOIN students s ON s.id=h.student_id WHERE s.student_code='學號' ORDER BY h.changed_at;
   SELECT sm.label, e.status, e.withdraw_reason FROM enrollments e
   JOIN students s ON s.id=e.student_id JOIN semesters sm ON sm.id=e.semester_id WHERE s.student_code='學號' ORDER BY sm.label;
   ```
2. 對照 `conventions.md` 第 35 條：該學期結束當下的學籍是什麼？選課記錄的原因開頭是什麼？
3. 老師端讀不到歷程屬正常（RLS），用「學期已結束只看標記」的折衷；學生端讀不到歷程 → 確認已建 `student_status_history_self_read` policy。
4. 確認各處（第 35 條規則 9 的清單）都已套用同一套規則。

**驗證**：休學同學在休學學期顯示「休學」、在正常學期仍是正常修課；選課總人數不含休學、退學、停修。

## 症狀21：Excel 開啟匯出檔，10 碼學號變成 1.14E+09，或學號被欄寬截斷

**原因**：CSV 沒有欄位型別與欄寬資訊，Excel 把純數字當數值。

**處理**：CSV 學號寫成 `="1142401007"`；需要欄寬時改匯出 `.xlsx` 並設定 `!cols`（`conventions.md` 第 36 條）。已經產生的檔案不會自動改，需重新匯出。

## 症狀22：改了程式，下載出來的 Excel／畫面還是舊格式

**先做**：不要先改程式。請使用者在「更新紀錄」確認第一項是不是這次新增的內容；再確認本機檔案已覆蓋並 Ctrl+F5。2026-10-23 就發生一次：下載的點名記錄 Excel 欄位是舊版的「學號／姓名／類別」，原因是本機 `teacher.html` 還沒換成新版。與 SKILL.md 核心提醒第 0 條同一類。

## 症狀23：休學學期在成績單或學生修課紀錄「整段不見」

**原因**：休學學期可能完全沒有選課記錄（開學前就沒註冊），只靠選課記錄產生的清單自然沒有那一學期。

**排查順序**：
1. 確認該生有 `student_status_history` 記錄，且該學期結束日當下的狀態是 `leave`（`conventions.md` 第 35 條規則 5、7）。
2. 學生端看不到：確認已執行 `student_status_history_self_read` policy。
3. 成績單看不到：確認成績彙總的範圍包含該學期；累計成績單最下方會寫「休學學期：…」。
4. 完全沒有歷程的人不會被推算，需先補登記錄。

**驗證**：學生端「歷年已選課程」出現「本學期：休學」，並有「累計休學 N 學期」；成績單標示休學學期。

## 症狀24：教學意見調查「🤖 AI 分析」出現錯誤

| 錯誤訊息 | 原因與處理 |
|---|---|
| Failed to send a request to the Edge Function | 函式名稱不是 `survey-ai-analysis`、沒部署成功，或網路擋住；到 Supabase Edge Functions 確認列表有這個函式 |
| 僅限管理者使用 | 登入帳號的 `users.role` 不是 admin／director |
| 未登入 | session 失效，重新登入 |
| 伺服器尚未設定 ANTHROPIC_API_KEY | Edge Functions → Secrets 沒有這一筆，或名稱拼錯 |
| Anthropic API 錯誤：… | 金鑰錯誤／已到期、帳戶餘額不足、模型名稱不存在（可用 Secret `ANTHROPIC_MODEL` 改） |
| 資料過長 | 單門課回饋太多，程式已限每題 60 則、每則 400 字，仍超過時再調低 |
| AI 回傳格式無法解析 | 偶發，按「🔄 重新分析」；若某門課一直失敗，單獨檢查該課的回饋文字 |

**驗證**：畫面出現「整份調查總覽」與各課程卡片，「⬇ 下載 Word」可開啟。

---

## 症狀25：遠距教學課程申請，按「Word／PDF」匯出時跳出「教學活動尚未填齊」

**這不是 bug。** 數位課程的報部文件「教學活動」欄是必填項目，匯出前程式會檢查每週有沒有填；有缺的週次會列在視窗裡。
- 「返回填寫」：回去補資料。
- 「仍要匯出」：先匯出看排版（缺的欄位會是空白），不要直接送報部。
- 補法：教師端「我的教學」→ 該課程的課程大綱（週次）填入每週的授課內容、教學活動、時數。

---

## 症狀26：系統匯出的遠距教學課程申請書，跟老師自己提供的版本差很多

**原因**：老師另外做了新版，系統裡的資料沒同步（不是匯出程式的問題）。比對時看這幾類：
1. **基本資料**：英文課名、教師姓名（系統用 `name_zh`，例如「釋如亨」）、師資來源（開課記錄編輯視窗）、課程教學計畫檔案連結。
2. **大綱內容**：課程概述、教學目標、教材大綱、適合對象——在課程大綱（syllabi）裡。
3. **週次與時數**：週次數是否與老師版一致（老師版是 18 週，系統可能只有 16 週）；實體／非同步／同步時數；第 6、7 欄的合計與「每週平均時數」是由週次時數自動算出。
4. **其他欄位**：成績評量、作業繳交方式、師生互動、學習管理系統勾選、修課／上課注意事項。
5. **系統沒有的欄位**：同步週的「OH」（Office Hour）標記目前沒有欄位，已列入待辦。
處理順序：先確認哪一份是最新版→請老師到教師端更新，或由行政代為輸入→重新匯出比對。

---

## 症狀27：頁面一進去學期下拉就落在還沒開始的下一學期（例如現在 115-1 卻顯示 115-2）

**原因**：預設值取了學期清單的第一筆（清單由新到舊排序）。**修法**：改用 `getCurrentSemesterByDate()`，見 conventions 規則 46。

---

## 症狀28：單元（或題目）順序不對，▲▼ 按了沒反應或換錯

**原因**：舊版 ▲▼ 只交換兩列的 `sort_order`，但交換後本機物件的 `sort_order` 沒更新；連續調整時會用到舊值而寫錯，兩列順序值相同時交換更是毫無作用。
**修法**：改成「整批重新編號、只寫回有變動的列」，見 conventions 規則 47 第 7 點；單元管理已在 teacher v3.48 修正（拖曳＋▲▼共用 `reorderUnits`）。
**仍有此缺陷的地方**：教師端出題的題目順序（`moveQuestion`），之後要改。
**臨時補救**：在 Supabase 對該課程的 `teaching_units` 依希望的順序手動重設 `sort_order`（0、1、2…）。

---

## 症狀29：校庫填報的數字和預期對不上

**先不要改程式**，依表別照下列順序查：

| 表 | 先看哪裡 | 常見原因 |
|---|---|---|
| 學14 | 畫面「① 合計核對」的在學人數與進表人數 | 缺生日／性別（明細黃底）；基準日之後才休學、畢業的人仍算在學（明細會註明）；學號不是 8 碼或 `student_type` 不是 regular |
| 學14 | 看錯欄 | 一列 57 欄、大多是 0，用逗號分隔的結果很難對欄；用 Python 或畫面的預覽表逐欄列出非 0 值再核對（2026-10-28 就是看錯欄位） |
| 校14 | 「開課明細」灰底列 | 被當成暑修或 0 學分排除；課程修別設錯（`go` 算選修）；停開的課本來就不列 |
| 校15 | 畫面上的「適用 XXX 級」 | `graduation_requirements` 的 `cohort_from`／`cohort_to` 範圍沒涵蓋該學年度 |
| 教12 | 編輯視窗「依課表估算明細」 | 老師沒有掛在 `offering_teachers`；角色不是「主講」；大綱「授課教師」寫法跟系統姓名不同；職級未設定所以基本時數空白 |

**驗證用 SQL（學14 單人）**：
```sql
SELECT student_code, name_zh, student_type, status, cohort, left(student_code,3) AS code_year,
       gender, birth_date, date_part('year', age(DATE '2026-10-15', birth_date))::int AS age_at_base
FROM students WHERE student_code IN ('學號1','學號2') LIMIT 10;
```

**補充說明存不進去**：toast 出現「請確認已執行 udb_report_notes.sql」→ 表或 GRANT 沒建（規則43）。教12「載入失敗」→ 還沒執行 `schema/udb_teacher_load.sql`。


## 症狀30：發表會公開頁（event.html）打不開、顯示「尚未公開」或內容是舊的

**先不要改程式**，依畫面看到的訊息對照：

| 看到什麼 | 原因 | 做法 |
|---|---|---|
| Netlify 英文「Page not found」 | `event.html` 還沒 push／部署（2026-12-06 真實案例：「開啟公開頁」仍是 404） | `git add event.html`、commit、push；到 Netlify Deploys 等狀態變 Published |
| 「網址不完整」 | 網址缺 `?e=代碼` | 用後台「🔗 開啟公開頁」或重新掃 QR Code |
| 「尚未公開」 | `public_schedule` 還是空的，或按過「停止公開」 | 後台「④ 對外公開」按「🚀 更新發布」 |
| 「載入失敗」 | view `v_presentation_public` 沒建或沒 GRANT anon | 執行 `event_public.sql`；F12 看 `rest/v1/v_presentation_public` 的回應碼 |
| 海報圖破圖／下載失敗 | bucket 不是 public，或上傳失敗 | `SELECT id, public FROM storage.buckets WHERE id='presentation-files';` 應為 true；重按「更新發布」 |
| 議程或海報是舊的 | 公開版是快照，改了流程或海報後沒再按「更新發布」 | 再按一次 |
| 「發布失敗：沒有更新到任何資料」 | RLS 擋住（症狀13） | 確認登入帳號是 admin／有權限 |
| 「發布失敗：資料庫還沒有 public_schedule 欄位」 | SQL 沒跑 | 執行 `event_public.sql`（可重複執行） |

**QR Code 掃了沒反應**：先確認上面「已部署」「已發布」兩件事。QR Code 指向正式站網址，從 localhost 測試後台不影響網址，但網站沒部署前一定掃不到。
