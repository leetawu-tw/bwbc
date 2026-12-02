-- =====================================================================
-- 招生作業 第 10 批：試務文件（工作人員、委員單位職稱、名牌桌牌設定）
-- 2026-12-02
-- 前提：已執行 adm_batch1_review_tables.sql（adm_can_read / adm_can_write、adm_rounds、adm_reviewers、adm_touch_updated_at）
-- 可重複執行：已經執行過舊版本（只有 adm_staff）也沒關係，缺的欄位會補上
--
-- 1. adm_staff  工作人員與面試委員的名牌名單（一梯次一份；名牌、簽到表、午餐統計使用）
--      kind      身分：staff 工作人員／committee 面試委員
--      duty      職務：印在名牌姓名旁的標籤；空白時印「工作人員」或「面試委員」（依身分）
--      shift     出勤時段：all 全天／am 上午／pm 下午
--      lunch     是否用午餐
-- 2. adm_reviewers 加「單位」「職稱」：委員桌牌用
-- 3. adm_rounds 加 badge_settings：名牌與桌牌的設定（標題、尺寸、列印方式…），換電腦也一樣
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. adm_staff
-- ---------------------------------------------------------------------
create table if not exists public.adm_staff (
  id          uuid primary key default gen_random_uuid(),
  round_id    uuid not null references public.adm_rounds(id) on delete cascade,
  name        text not null check (nullif(trim(name), '') is not null),
  duty        text,
  shift       text not null default 'all' check (shift in ('all', 'am', 'pm')),
  lunch       boolean not null default true,
  phone       text,
  note        text,
  sort_order  int not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
alter table public.adm_staff add column if not exists kind text not null default 'staff';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'adm_staff_kind_chk') then
    alter table public.adm_staff add constraint adm_staff_kind_chk check (kind in ('staff', 'committee'));
  end if;
end $$;
create index if not exists adm_staff_round on public.adm_staff (round_id, sort_order);

drop trigger if exists adm_staff_touch on public.adm_staff;
create trigger adm_staff_touch before update on public.adm_staff
  for each row execute function public.adm_touch_updated_at();

-- RLS 與 GRANT（同第 1 批）：讀取 adm_can_read()、寫入 adm_can_write()
alter table public.adm_staff enable row level security;
drop policy if exists adm_staff_select on public.adm_staff;
drop policy if exists adm_staff_insert on public.adm_staff;
drop policy if exists adm_staff_update on public.adm_staff;
drop policy if exists adm_staff_delete on public.adm_staff;
create policy adm_staff_select on public.adm_staff for select to authenticated using (public.adm_can_read());
create policy adm_staff_insert on public.adm_staff for insert to authenticated with check (public.adm_can_write());
create policy adm_staff_update on public.adm_staff for update to authenticated using (public.adm_can_write()) with check (public.adm_can_write());
create policy adm_staff_delete on public.adm_staff for delete to authenticated using (public.adm_can_write());
revoke all on public.adm_staff from anon;
grant select, insert, update, delete on public.adm_staff to authenticated;

-- ---------------------------------------------------------------------
-- 2. adm_reviewers：單位、職稱（委員桌牌）
-- ---------------------------------------------------------------------
alter table public.adm_reviewers add column if not exists affiliation text;   -- 單位，例：福智佛教學院
alter table public.adm_reviewers add column if not exists job_title   text;   -- 職稱，例：教授兼副校長

-- ---------------------------------------------------------------------
-- 3. adm_rounds：名牌與桌牌設定
-- ---------------------------------------------------------------------
alter table public.adm_rounds add column if not exists badge_settings jsonb not null default '{}'::jsonb;

-- ---------------------------------------------------------------------
-- 驗證（請另外單獨執行；SQL Editor 只顯示最後一個結果）
-- ---------------------------------------------------------------------
-- select
--   (select count(*) from information_schema.columns where table_name = 'adm_staff')                    as staff_cols,     -- 預期 12
--   (select count(*) from pg_policies where tablename = 'adm_staff')                                    as staff_policies, -- 預期 4
--   (select relrowsecurity from pg_class where relname = 'adm_staff')                                   as staff_rls,      -- 預期 true
--   (select count(*) from information_schema.columns where table_name = 'adm_reviewers'
--      and column_name in ('affiliation', 'job_title'))                                                 as reviewer_cols,  -- 預期 2
--   (select count(*) from information_schema.columns where table_name = 'adm_rounds'
--      and column_name = 'badge_settings')                                                              as round_col;      -- 預期 1

-- ---------------------------------------------------------------------
-- 還原（需要時才執行）
-- ---------------------------------------------------------------------
-- alter table public.adm_rounds drop column if exists badge_settings;
-- alter table public.adm_reviewers drop column if exists job_title;
-- alter table public.adm_reviewers drop column if exists affiliation;
-- drop table if exists public.adm_staff;
