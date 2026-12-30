-- =====================================================================
-- 招生作業 第 11 批：第三階段 通知信範本
-- 2026-12-31
-- 前提：已執行 adm_batch1_review_tables.sql（adm_can_read / adm_can_write、adm_rounds）
-- 可重複執行：已經有的範本不會被覆蓋，只補上還沒有的種類
--
-- 1. adm_mail_templates  通知信範本；每儲存一次就新增一筆，不覆蓋舊的
--      term      1 甄試入學／2 考試入學／0 兩邊共用（簽名檔）
--      kind      score 成績通知／admitted 錄取／waitlisted 備取／rejected 未錄取／signature 簽名檔
--      round_id  空白＝預設範本（同一 term＋kind 最新的一筆就是目前預設）；有值＝只用在該梯次的專用版本
-- 2. adm_rounds 加 notice_settings：每梯次不同的通知資料（榜單網址、最低錄取標準、屆別）
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. adm_mail_templates
-- ---------------------------------------------------------------------
create table if not exists public.adm_mail_templates (
  id          uuid primary key default gen_random_uuid(),
  term        smallint not null check (term in (0, 1, 2)),
  kind        text not null check (kind in ('score', 'admitted', 'waitlisted', 'rejected', 'signature')),
  round_id    uuid references public.adm_rounds(id) on delete cascade,
  subject     text not null default '',
  body_html   text not null check (nullif(trim(body_html), '') is not null),
  note        text,
  created_by  text,
  created_at  timestamptz not null default clock_timestamp(),
  constraint adm_mail_templates_term_kind_chk check ((term = 0) = (kind = 'signature'))
);
create index if not exists adm_mail_templates_latest on public.adm_mail_templates (term, kind, round_id, created_at desc);

-- RLS 與 GRANT：讀取 adm_can_read()、新增 adm_can_write()
-- 不開放修改；只能刪除「梯次專用」的版本，預設範本的舊版本永遠保留，才能還原
alter table public.adm_mail_templates enable row level security;
drop policy if exists adm_mail_templates_select on public.adm_mail_templates;
drop policy if exists adm_mail_templates_insert on public.adm_mail_templates;
drop policy if exists adm_mail_templates_delete on public.adm_mail_templates;
create policy adm_mail_templates_select on public.adm_mail_templates for select to authenticated using (public.adm_can_read());
create policy adm_mail_templates_insert on public.adm_mail_templates for insert to authenticated with check (public.adm_can_write());
create policy adm_mail_templates_delete on public.adm_mail_templates for delete to authenticated using (public.adm_can_write() and round_id is not null);
revoke all on public.adm_mail_templates from anon, authenticated;
grant select, insert, delete on public.adm_mail_templates to authenticated;

-- ---------------------------------------------------------------------
-- 2. adm_rounds：每梯次的通知資料
-- ---------------------------------------------------------------------
alter table public.adm_rounds add column if not exists notice_settings jsonb not null default '{}'::jsonb;

-- ---------------------------------------------------------------------
-- 3. 第一版範本（來源：116學年度甄試入學通知信.docx，保留原有顏色、粗體、底線）
-- ---------------------------------------------------------------------
insert into public.adm_mail_templates (term, kind, subject, body_html, note, created_by)
select v.term, v.kind, v.subject, v.body_html, 'Word 檔原始內容', '系統'
from (values
  (0, 'signature', $q$$q$, $q$<p>福智學校財團法人<br>福智佛教學院招生委員會<br>福智佛教學院 <a href="https://www.bwbc.edu.tw/">https://www.bwbc.edu.tw/</a><br>本校地址：646007雲林縣古坑鄉麻園村平和25號<br>考生服務電話：(05)5828225分機1201、1202<br>網路傳真：0422569888</p>$q$),
  (1, 'score', $q$【成績通知】福智佛教學院{{學年度}}學年度{{入學管道}}$q$, $q$<p>親愛的{{考生編號}}{{姓名}}考生 您好。<br>感謝您參加本校{{學年度}}學年度佛法應用研究所碩士班入學考試！在此通知您，您此次的考試成績如下：<br>◎書審成績為{{書審成績}}、<br>◎面試成績為{{面試成績}}、<br>◎總成績為{{總成績}}分。</p><p><strong>※考試總成績{{總成績計算方式}}。<br>※配分及錄取規定詳見《招生簡章》P4。</strong></p><p><u>我們將於</u><strong><u>{{放榜日期}}</u></strong><u>於本校官網公告本次招生考試榜單，並寄發(正取/備取/未錄取)通知書，請留意公告及收信</u>！</p><p><strong><span style="color:#EE0000">※請回覆本郵件讓我們知道訊息確實送達考生郵箱。</span></strong></p><p>★【招生專區】：<a href="https://www.bwbc.edu.tw/Admissions/">https://www.bwbc.edu.tw/Admissions/</a></p><p><strong><span style="color:#3A7C22">《希望‧新生》四季法語333</span></strong><br><span style="color:#3A7C22">一旦我們的內心調到一個學習的角度，無論面對任何境界，我們只會計算學到了什麼——昇華內心，服務他人。</span><br><span style="color:#3A7C22">我們最在意的是內心的收穫，所謂欲平天下者，先平自心。</span></p><p><span style="color:#3A7C22">敬祝 吉祥如意 ！</span></p>$q$),
  (1, 'admitted', $q${{學年度}}學年度佛法應用研究所錄取通知$q$, $q$<p>親愛的{{考生編號}}{{姓名}}考生：</p><p>感謝您參加本校佛法應用研究所碩士班入學考試，我們欣喜地通知您，此次您以第{{排名}}順位錄取為正取生！</p><p>關於新生報到及相關注意事項:</p><p>一、正取生報到</p><p>1.報到時間：<span style="color:#EE0000">{{報到日期}}上班時間9:00~16:00。</span><br>2.報到地點：福智佛教學院宗德樓1樓聯合辦公室A103 教育處<br>3.檢附資料：<br>　(1)國民身分證正本(驗訖發還)。<br>　(2)畢業證書正本或同等學歷(力)相關證件正本(開學後一週內歸還，若另有用途請即早準備因應)。<br>未依規定完成報到手續者視同自願放棄錄取資格。</p><p>二、注意事項</p><p>1. 錄取生本人無法親自辦理報到者，得填具委託書(招生簡章附表10)，由受託人攜帶委託書、委託人及受託人雙方身分證及新生報到應繳驗之證件，代為辦理手續。<br>2. 持境外學歷或大陸學歷或港澳地區學歷者，繳驗證件時應查驗正本、繳交影本1份（經驗證單位驗證並加蓋戳記之正反面影印本），並依相關辦法及下列規定事項辦理。<br>3. 正、備取生完成報到後，因故擬放棄入學資格者，請填妥「考試入學放棄錄取資格聲明書」(附表 11)。<br>4. 詳細說明及相關規定請參閱【招生報名簡章】拾壹、新生報到及繳驗證件(第6~8頁) 。</p><p>【公告榜單】{{榜單網址}}</p><p>★【招生專區】：<a href="https://www.bwbc.edu.tw/Admissions/">https://www.bwbc.edu.tw/Admissions/</a></p><p>敬祝吉祥如意 ！</p><p><strong><span style="color:#3A7C22">守護自他心中的善/《希望·新生》心之勇士189</span></strong><br><span style="color:#3A7C22">不但守護自己心中的善,也守護、啟發他人心中的善,這是我們做為人,來到這個世界上最美麗的一件事情。因為能夠使自己和他人變得越來越善良、越來越慈悲,就像手捧著光明的燈盞,永遠在傳播著希望。</span></p>$q$),
  (1, 'waitlisted', $q${{學年度}}學年度佛法應用研究所備取通知$q$, $q$<p>親愛的{{考生編號}}{{姓名}}考生：</p><p>感謝您參加本校{{學年度}}學年度佛法應用研究所碩士班入學考試，此次甄試結果您名列<span style="color:#EE0000">備取生</span>，備取順序為第{{順位}}順位。</p><p>若有正取生放棄資格，將依序以電話通知遞補，請密切留意相關訊息。萬一您沒有被錄取，下學期即將啟動{{學年度}}學年度<strong>考試入學</strong>招生，衷心期盼您能再接再厲與我們再續緣分。同時，歡迎您探索本校推出之精彩豐富的推廣教育課程、各式營隊和活動，以及報名學分班等，持續精進，追求卓越！<br>無論結果如何，我們對您的努力深感敬佩，並祝願您在未來有更多美好的機會。</p><p>敬祝吉祥如意！</p><p><strong><span style="color:#3A7C22">正念為導不迷航/心之勇士253</span></strong><br><span style="color:#3A7C22">岸上的燈塔在閃亮，水中的行船便不會迷失方向；</span><br><span style="color:#3A7C22">心中的正念在閃亮，邁出的腳步便不再迷茫。</span></p>$q$),
  (1, 'rejected', $q$感謝您報考{{學年度}}學年度佛法應用研究所{{入學管道}}$q$, $q$<p>親愛的{{考生編號}}{{姓名}}考生：</p><p>感謝您報考本校佛法應用研究所碩士班第{{屆別}}屆{{入學管道}}！<br>在此通知您：此次甄試結果最低錄取標準為<strong>{{最低錄取標準}}</strong>分，因您未達最低標準故未獲錄取；您的努力與對本校的支持，我們由衷深表敬意與感謝。</p><p>歡迎您探索本校推出之精彩豐富的推廣教育課程、各式營隊和活動，以及報名學分班等，持續精進，追求卓越！</p><p>祝福您在未來的道路上吉祥如意！</p><p><strong><span style="color:#3A7C22">希望就在你身邊/心之勇士230</span><br><span style="color:#3A7C22">頭上的星辰，地上的燈塔，心中的善良，都會讓我們感覺到希望。</span></strong></p>$q$),
  (2, 'score', $q$【成績通知】福智佛教學院{{學年度}}學年度{{入學管道}}$q$, $q$<p>親愛的{{考生編號}}{{姓名}}考生 您好。<br>感謝您參加本校{{學年度}}學年度佛法應用研究所碩士班入學考試！在此通知您，您此次的考試成績如下：<br>◎書審成績為{{書審成績}}、<br>◎面試成績為{{面試成績}}、<br>◎總成績為{{總成績}}分。</p><p><strong>※考試總成績{{總成績計算方式}}。<br>※配分及錄取規定詳見《招生簡章》P4。</strong></p><p><u>我們將於</u><strong><u>{{放榜日期}}</u></strong><u>於本校官網公告本次招生考試榜單，並寄發(正取/備取/未錄取)通知書，請留意公告及收信</u>！</p><p><strong><span style="color:#EE0000">※請回覆本郵件讓我們知道訊息確實送達考生郵箱。</span></strong></p><p>★【招生專區】：<a href="https://www.bwbc.edu.tw/Admissions/">https://www.bwbc.edu.tw/Admissions/</a></p><p><strong><span style="color:#3A7C22">《希望‧新生》四季法語333</span></strong><br><span style="color:#3A7C22">一旦我們的內心調到一個學習的角度，無論面對任何境界，我們只會計算學到了什麼——昇華內心，服務他人。</span><br><span style="color:#3A7C22">我們最在意的是內心的收穫，所謂欲平天下者，先平自心。</span></p><p><span style="color:#3A7C22">敬祝 吉祥如意 ！</span></p>$q$),
  (2, 'admitted', $q${{學年度}}學年度佛法應用研究所錄取通知$q$, $q$<p>親愛的{{考生編號}}{{姓名}}考生：</p><p>感謝您參加本校佛法應用研究所碩士班入學考試，我們欣喜地通知您，此次您以第{{排名}}順位錄取為正取生！</p><p>關於新生報到及相關注意事項:</p><p>一、正取生報到</p><p>1.報到時間：<span style="color:#EE0000">{{報到日期}}上班時間9:00~16:00。</span><br>2.報到地點：福智佛教學院宗德樓1樓聯合辦公室A103 教育處<br>3.檢附資料：<br>　(1)國民身分證正本(驗訖發還)。<br>　(2)畢業證書正本或同等學歷(力)相關證件正本(開學後一週內歸還，若另有用途請即早準備因應)。<br>未依規定完成報到手續者視同自願放棄錄取資格。</p><p>二、注意事項</p><p>1. 錄取生本人無法親自辦理報到者，得填具委託書(招生簡章附表10)，由受託人攜帶委託書、委託人及受託人雙方身分證及新生報到應繳驗之證件，代為辦理手續。<br>2. 持境外學歷或大陸學歷或港澳地區學歷者，繳驗證件時應查驗正本、繳交影本1份（經驗證單位驗證並加蓋戳記之正反面影印本），並依相關辦法及下列規定事項辦理。<br>3. 正、備取生完成報到後，因故擬放棄入學資格者，請填妥「考試入學放棄錄取資格聲明書」(附表 11)。<br>4. 詳細說明及相關規定請參閱【招生報名簡章】拾壹、新生報到及繳驗證件(第6~8頁) 。</p><p>【公告榜單】{{榜單網址}}</p><p>★【招生專區】：<a href="https://www.bwbc.edu.tw/Admissions/">https://www.bwbc.edu.tw/Admissions/</a></p><p>敬祝吉祥如意 ！</p><p><strong><span style="color:#3A7C22">守護自他心中的善/《希望·新生》心之勇士189</span></strong><br><span style="color:#3A7C22">不但守護自己心中的善,也守護、啟發他人心中的善,這是我們做為人,來到這個世界上最美麗的一件事情。因為能夠使自己和他人變得越來越善良、越來越慈悲,就像手捧著光明的燈盞,永遠在傳播著希望。</span></p>$q$),
  (2, 'waitlisted', $q${{學年度}}學年度佛法應用研究所備取通知$q$, $q$<p>親愛的{{考生編號}}{{姓名}}考生：</p><p>感謝您參加本校{{學年度}}學年度佛法應用研究所碩士班入學考試，此次考試結果您名列<span style="color:#EE0000">備取生</span>，備取順序為第{{順位}}順位。</p><p>若有正取生放棄資格，將依序以電話通知遞補，請密切留意相關訊息。萬一您沒有被錄取，衷心期盼您能再接再厲與我們再續緣分。同時，歡迎您探索本校推出之精彩豐富的推廣教育課程、各式營隊和活動，以及報名學分班等，持續精進，追求卓越！<br>無論結果如何，我們對您的努力深感敬佩，並祝願您在未來有更多美好的機會。</p><p>敬祝吉祥如意！</p><p><strong><span style="color:#3A7C22">正念為導不迷航/心之勇士253</span></strong><br><span style="color:#3A7C22">岸上的燈塔在閃亮，水中的行船便不會迷失方向；</span><br><span style="color:#3A7C22">心中的正念在閃亮，邁出的腳步便不再迷茫。</span></p>$q$),
  (2, 'rejected', $q$感謝您報考{{學年度}}學年度佛法應用研究所{{入學管道}}$q$, $q$<p>親愛的{{考生編號}}{{姓名}}考生：</p><p>感謝您報考本校佛法應用研究所碩士班第{{屆別}}屆{{入學管道}}！<br>在此通知您：此次考試結果最低錄取標準為<strong>{{最低錄取標準}}</strong>分，因您未達最低標準故未獲錄取；您的努力與對本校的支持，我們由衷深表敬意與感謝。</p><p>歡迎您探索本校推出之精彩豐富的推廣教育課程、各式營隊和活動，以及報名學分班等，持續精進，追求卓越！</p><p>祝福您在未來的道路上吉祥如意！</p><p><strong><span style="color:#3A7C22">希望就在你身邊/心之勇士230</span><br><span style="color:#3A7C22">頭上的星辰，地上的燈塔，心中的善良，都會讓我們感覺到希望。</span></strong></p>$q$)
) as v(term, kind, subject, body_html)
where not exists (
  select 1 from public.adm_mail_templates t where t.term = v.term and t.kind = v.kind and t.round_id is null
);

-- ---------------------------------------------------------------------
-- 驗證（請另外單獨執行；SQL Editor 只顯示最後一個結果）
-- ---------------------------------------------------------------------
-- select
--   (select count(*) from public.adm_mail_templates where round_id is null)                as templates,  -- 第一次執行後預期 9
--   (select count(*) from pg_policies where tablename = 'adm_mail_templates')               as policies,   -- 預期 3
--   (select relrowsecurity from pg_class where relname = 'adm_mail_templates')              as rls,        -- 預期 true
--   (select count(*) from information_schema.columns where table_schema = 'public'
--      and table_name = 'adm_rounds' and column_name = 'notice_settings')                   as round_col;  -- 預期 1

-- ---------------------------------------------------------------------
-- 還原（需要時才執行；會刪除所有範本與舊版本）
-- ---------------------------------------------------------------------
-- alter table public.adm_rounds drop column if exists notice_settings;
-- drop table if exists public.adm_mail_templates;
