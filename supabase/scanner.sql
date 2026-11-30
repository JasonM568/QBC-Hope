-- =============================================
-- 人生掃描儀（獨立於 HOPE OS 會員系統之外的對外結緣/導流工具）
--
-- 設計原意：給完全沒有 HOPE OS 帳號的陌生人用（活動現場掃 QR code、
-- 姓名＋手機＋結緣碼即可進入），靠推薦碼病毒擴散拉新，跟現有
-- profiles／auth.users 完全脫鉤，不要混資料模型。
--
-- 業務邏輯（驗證碼格式、到期計算、推薦獎勵）維持跟原始 Code.gs
-- 的 HopeCore 一致，時間欄位沿用 epoch ms（BIGINT），方便邏輯 1:1 搬移。
--
-- 存取方式：前端一律不直連 Supabase，只打 /api/scanner、
-- /api/admin/scanner 兩組 route handler，用 service role 操作，
-- 所以這裡的資料表全部不開 RLS policy（預設拒絕一切直連存取）。
--
-- 本檔可重複執行（idempotent）。
-- =============================================

-- 1. scanner_settings：後台可調整的設定值（取代原本試算表的「設定」工作表）
CREATE TABLE IF NOT EXISTS scanner_settings (
  key TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT now()
);

INSERT INTO scanner_settings (key, label, value) VALUES
  ('refCount', '每位使用者的推薦碼數量', '3'),
  ('refNeed', '推薦幾人可獲得獎勵', '3'),
  ('rewardTier', '推薦獎勵開通的層級', '進階'),
  ('rewardDays', '推薦獎勵的進階天數（0＝永久）', '365'),
  ('refTier', '推薦碼開通的層級', '註冊'),
  ('refDays', '推薦碼開通的有效天數（0＝永久）', '365'),
  ('consentVersion', '個資告知版本（須與網頁 config.js 相同）', '2026-11-v1')
ON CONFLICT (key) DO NOTHING;

-- 2. scanner_codes：結緣碼／推薦碼
CREATE TABLE IF NOT EXISTS scanner_codes (
  code TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('個人', '團體', '推薦')),
  cap INTEGER NOT NULL DEFAULT 1,
  used INTEGER NOT NULL DEFAULT 0,
  tier TEXT NOT NULL DEFAULT '註冊' CHECK (tier IN ('註冊', '進階')),
  days INTEGER,
  until BIGINT,
  devices INTEGER NOT NULL DEFAULT 2,
  source TEXT,
  status TEXT NOT NULL DEFAULT '啟用' CHECK (status IN ('啟用', '停用')),
  owner TEXT,
  created BIGINT NOT NULL,
  note TEXT
);

CREATE INDEX IF NOT EXISTS idx_scanner_codes_owner ON scanner_codes(owner);

-- 3. scanner_users：結緣使用者（跟 HOPE OS 的 profiles 無關）
CREATE TABLE IF NOT EXISTS scanner_users (
  uid TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  line TEXT,
  email TEXT,
  birth TEXT,
  heard TEXT,
  code TEXT,
  source TEXT,
  tier TEXT NOT NULL DEFAULT '註冊' CHECK (tier IN ('註冊', '進階')),
  exp BIGINT,
  plus_exp BIGINT,
  devices INTEGER NOT NULL DEFAULT 2,
  referrer TEXT,
  ref_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT '啟用' CHECK (status IN ('啟用', '停用')),
  consent TEXT,
  created BIGINT NOT NULL,
  last_seen BIGINT
);

CREATE INDEX IF NOT EXISTS idx_scanner_users_referrer ON scanner_users(referrer);

-- 4. scanner_devices：裝置 token（取代帳密登入，手機是識別依據）
CREATE TABLE IF NOT EXISTS scanner_devices (
  token TEXT PRIMARY KEY,
  uid TEXT NOT NULL REFERENCES scanner_users(uid) ON DELETE CASCADE,
  ua TEXT,
  created BIGINT NOT NULL,
  last_seen BIGINT
);

CREATE INDEX IF NOT EXISTS idx_scanner_devices_uid ON scanner_devices(uid);

-- 5. scanner_logs：使用紀錄（只記錄「誰、何時、用了哪個模組」，不存內容）
CREATE TABLE IF NOT EXISTS scanner_logs (
  id BIGSERIAL PRIMARY KEY,
  time BIGINT NOT NULL,
  uid TEXT NOT NULL,
  module TEXT,
  ev TEXT
);

CREATE INDEX IF NOT EXISTS idx_scanner_logs_uid_time ON scanner_logs(uid, time DESC);

-- =============================================
-- RLS：全部拒絕直連，一律透過 service role 的 API route 存取
-- =============================================
ALTER TABLE scanner_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE scanner_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE scanner_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE scanner_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE scanner_logs ENABLE ROW LEVEL SECURITY;
-- 不設任何 policy = 預設拒絕（跟 point_balances/point_transactions 同套做法）

-- =============================================
-- 原子操作 RPC：避免多實例併發下結緣碼超賣／推薦獎勵重複觸發
-- 風格比照 points-system.sql 的 grant_points/consume_points（SECURITY DEFINER + FOR UPDATE）
-- =============================================

-- 1. scanner_claim_code：原子消耗一個結緣碼名額（register 跟 redeem 共用）
--    失敗時 RAISE EXCEPTION 丟出跟 HopeCore.codeState() 一樣的字串，TS 端用 error.message 對應回 CODE_MSG。
CREATE OR REPLACE FUNCTION public.scanner_claim_code(
  p_code TEXT,
  p_now BIGINT
)
RETURNS scanner_codes
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row scanner_codes;
BEGIN
  SELECT * INTO v_row FROM scanner_codes WHERE code = p_code FOR UPDATE;
  IF v_row IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;
  IF v_row.status <> '啟用' THEN
    RAISE EXCEPTION 'DISABLED';
  END IF;
  IF v_row.until IS NOT NULL AND v_row.until > 0 AND v_row.until < p_now THEN
    RAISE EXCEPTION 'EXPIRED';
  END IF;
  IF v_row.used >= v_row.cap THEN
    RAISE EXCEPTION 'FULL';
  END IF;
  UPDATE scanner_codes SET used = used + 1 WHERE code = p_code RETURNING * INTO v_row;
  RETURN v_row;
END;
$$;

GRANT EXECUTE ON FUNCTION public.scanner_claim_code(TEXT, BIGINT) TO service_role;

-- 2. scanner_bump_referral：原子遞增推薦人數，滿額時原子套用升級獎勵
--    邏輯對應 Code.gs register() 裡「if (row.kind === '推薦' && row.owner) {...}」那段
CREATE OR REPLACE FUNCTION public.scanner_bump_referral(
  p_owner_uid TEXT,
  p_now BIGINT,
  p_ref_need INTEGER,
  p_reward_tier TEXT,
  p_reward_days BIGINT
)
RETURNS scanner_users
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row scanner_users;
  v_new_count INTEGER;
  v_new_plus_exp BIGINT;
  v_new_exp BIGINT;
  v_already_reward BOOLEAN;
BEGIN
  SELECT * INTO v_row FROM scanner_users WHERE uid = p_owner_uid FOR UPDATE;
  IF v_row IS NULL THEN
    RAISE EXCEPTION 'OWNER_NOT_FOUND';
  END IF;

  v_new_count := COALESCE(v_row.ref_count, 0) + 1;
  v_already_reward := (v_row.tier = p_reward_tier AND (v_row.plus_exp IS NULL OR v_row.plus_exp >= p_now));

  IF v_new_count = p_ref_need AND NOT v_already_reward THEN
    v_new_plus_exp := CASE WHEN p_reward_days > 0 THEN p_now + p_reward_days * 86400000 ELSE NULL END;
    v_new_exp := v_row.exp;
    IF v_row.exp IS NOT NULL AND v_new_plus_exp IS NOT NULL AND v_row.exp < v_new_plus_exp THEN
      v_new_exp := v_new_plus_exp;
    END IF;
    UPDATE scanner_users
      SET ref_count = v_new_count, tier = p_reward_tier, plus_exp = v_new_plus_exp, exp = v_new_exp
      WHERE uid = p_owner_uid
      RETURNING * INTO v_row;
  ELSE
    UPDATE scanner_users SET ref_count = v_new_count WHERE uid = p_owner_uid RETURNING * INTO v_row;
  END IF;

  RETURN v_row;
END;
$$;

GRANT EXECUTE ON FUNCTION public.scanner_bump_referral(TEXT, BIGINT, INTEGER, TEXT, BIGINT) TO service_role;

-- =============================================
-- 開發者測試模式的資料隔離欄位
-- 全部有預設值，既有列不受影響；is_test 用來讓測試資料跟正式資料分開統計/顯示。
-- is_test 的隔離靠 app 層傳遞保證（結緣碼 is_test → 使用者 is_test → 該使用者產生的推薦碼 is_test），
-- 不修改 scanner_claim_code／scanner_bump_referral 這兩個已上線的原子 RPC。
-- =============================================

ALTER TABLE scanner_codes
  ADD COLUMN IF NOT EXISTS is_test BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE scanner_users
  ADD COLUMN IF NOT EXISTS is_test BOOLEAN NOT NULL DEFAULT false;

-- 開發者測試碼入場後綁定的測試身分；不對 profiles 加 FK，維持與 HOPE OS 會員系統脫鉤
ALTER TABLE scanner_users
  ADD COLUMN IF NOT EXISTS tester_profile_id UUID;

CREATE INDEX IF NOT EXISTS idx_scanner_codes_is_test ON scanner_codes (is_test);
CREATE INDEX IF NOT EXISTS idx_scanner_users_is_test ON scanner_users (is_test);

-- 指定名單：手機查詢專屬結緣碼；姓名只供後台辨識，不參與查詢比對。
CREATE TABLE IF NOT EXISTS scanner_whitelist (
  phone TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  batch TEXT NOT NULL,
  code TEXT NOT NULL REFERENCES scanner_codes(code),
  created BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_scanner_whitelist_batch ON scanner_whitelist(batch);
ALTER TABLE scanner_whitelist ENABLE ROW LEVEL SECURITY;
