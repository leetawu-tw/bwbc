-- ═══════════════════════════════════════════════════════════
-- 教師非公開資料（admin v10.125）：電話、本名、論文指導級別
-- teachers 表公開可讀，這些資料不可放在 teachers，所以另開一張只有管理端可讀的表
-- 在 Supabase SQL Editor 整段執行一次即可（可重複執行）
-- ═══════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS teacher_private (
  teacher_id   uuid PRIMARY KEY REFERENCES teachers(id) ON DELETE CASCADE,
  phone        text,
  legal_name   text,
  advisor_rank text,
  updated_at   timestamptz DEFAULT now(),
  updated_by   uuid DEFAULT auth.uid()
);

ALTER TABLE teacher_private ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS teacher_private_read  ON teacher_private;
DROP POLICY IF EXISTS teacher_private_write ON teacher_private;
CREATE POLICY teacher_private_read ON teacher_private FOR SELECT
  USING (current_user_can_read('teachers') OR current_user_can_read('thesis'));
CREATE POLICY teacher_private_write ON teacher_private FOR ALL
  USING (current_user_can_write('teachers')) WITH CHECK (current_user_can_write('teachers'));

REVOKE ALL ON teacher_private FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON teacher_private TO authenticated;
