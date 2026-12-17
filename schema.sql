-- Plan-Do-See 다이어리 스키마 v3 (contracts/pds-schema-v3.json)
-- 서버가 시작할 때마다 실행된다. 여러 번 실행해도 안전하도록 IF NOT EXISTS / IF EXISTS로 쓴다.
-- 시간은 timestamptz(UTC), 날짜는 Asia/Seoul 달력 날짜, 시간 길이는 정수 분.
--
-- v2(과제 6) DB에서 시작하면:
--   1) users·sessions를 만들고
--   2) 모든 자료 테이블에 user_id(NULL 허용)를 붙이고, 전역 유니크 제약을 사용자별로 바꾼다.
--   3) 주인이 없는(user_id IS NULL) 6번 자료는 아무에게도 보이지 않는다.
--      OWNER_LOGIN_ID로 지정한 아이디가 가입하는 순간 그 계정으로 옮겨진다 (src/auth.js claimV2Data).
--   4) 옮긴 뒤에는 src/db.js finalize()가 user_id를 NOT NULL로 바꾼다.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------- 회원 ----------
CREATE TABLE IF NOT EXISTS users (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  login_id            varchar(30) NOT NULL UNIQUE CHECK (login_id = lower(login_id) AND login_id ~ '^[a-z0-9_]{3,30}$'),
  password_hash       text NOT NULL,
  password_changed_at timestamptz NOT NULL DEFAULT now(),
  created_at          timestamptz NOT NULL DEFAULT now()
);

-- connect-pg-simple이 쓰는 세션 표 (sess 안에 userId)
CREATE TABLE IF NOT EXISTS sessions (
  sid    varchar NOT NULL PRIMARY KEY,
  sess   json NOT NULL,
  expire timestamp(6) NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_expire_idx ON sessions (expire);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions ((sess->>'userId'));

-- ---------- 설정: v2의 한 행짜리 표(id=1)는 settings_v2로 이름을 바꿔 두고 사용자별 표를 새로 만든다 ----------
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = current_schema() AND table_name = 'settings' AND column_name = 'id')
     AND NOT EXISTS (SELECT 1 FROM information_schema.tables
              WHERE table_schema = current_schema() AND table_name = 'settings_v2') THEN
    ALTER TABLE settings RENAME TO settings_v2;
    ALTER TABLE settings_v2 RENAME CONSTRAINT settings_pkey TO settings_v2_pkey;
  END IF;
END $$;

-- 테마: v3 목록 (기본 paper). 6번의 'fog'는 2단계에서 없어져 paper로 옮긴다.
CREATE TABLE IF NOT EXISTS settings (
  user_id     uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  diary_title varchar(20) NOT NULL DEFAULT '나의 Plan-Do-See',
  theme       varchar(20) NOT NULL DEFAULT 'paper',
  font        varchar(20) NOT NULL DEFAULT 'noto'
              CHECK (font IN ('noto','plex','gowun','myeongjo')),
  font_size   char(1) NOT NULL DEFAULT 'm' CHECK (font_size IN ('s','m','l')),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- 1단계에서 만든 표(fog 포함 CHECK, 기본 oasis)를 v3 규칙으로 맞춘다. 매번 실행해도 결과가 같다.
UPDATE settings SET theme = 'paper' WHERE theme NOT IN ('paper','oasis','lav','ink','rose','night');
ALTER TABLE settings DROP CONSTRAINT IF EXISTS settings_theme_check;
ALTER TABLE settings ADD CONSTRAINT settings_theme_check CHECK (theme IN ('paper','oasis','lav','ink','rose','night'));
ALTER TABLE settings ALTER COLUMN theme SET DEFAULT 'paper';

-- ---------- 자료 표 (새 DB는 처음부터 user_id NOT NULL) ----------
CREATE TABLE IF NOT EXISTS spaces (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       varchar(30) NOT NULL,
  color      char(7) NOT NULL CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
  sort_order int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS plans (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  space_id          uuid NULL REFERENCES spaces(id) ON DELETE SET NULL,
  title             varchar(100) NOT NULL,
  start_date        date NOT NULL,
  end_date          date NOT NULL,
  priority          varchar(6) NOT NULL CHECK (priority IN ('high','medium','low')),
  success_criteria  text NOT NULL,
  estimated_minutes int NOT NULL CHECK (estimated_minutes >= 0),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date)
);

CREATE TABLE IF NOT EXISTS retrospectives (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id      uuid NULL REFERENCES plans(id) ON DELETE SET NULL,
  period_start date NOT NULL,
  period_end   date NOT NULL,
  went_well    text NOT NULL DEFAULT '',
  to_improve   text NOT NULL DEFAULT '',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (period_end >= period_start)
);

CREATE TABLE IF NOT EXISTS improvements (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  retrospective_id uuid NOT NULL REFERENCES retrospectives(id) ON DELETE CASCADE,
  text             varchar(200) NOT NULL,
  applied_plan_id  uuid NULL REFERENCES plans(id) ON DELETE SET NULL,
  applied_task_id  uuid NULL,
  applied_at       timestamptz NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS plan_revisions (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id               uuid NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  revision_no           int NOT NULL CHECK (revision_no >= 1),
  snapshot              jsonb NOT NULL,
  changed_fields        text[] NOT NULL DEFAULT '{}',
  source_improvement_id uuid NULL REFERENCES improvements(id) ON DELETE SET NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (plan_id, revision_no)
);

CREATE TABLE IF NOT EXISTS tasks (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id               uuid NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  title                 varchar(200) NOT NULL,
  due_date              date NULL,
  due_time              time NULL,
  priority              varchar(6) NOT NULL CHECK (priority IN ('high','medium','low')),
  tags                  text[] NOT NULL DEFAULT '{}',
  estimated_minutes     int NOT NULL DEFAULT 0 CHECK (estimated_minutes >= 0),
  planned_start         timestamptz NULL,
  status                varchar(10) NOT NULL DEFAULT 'open' CHECK (status IN ('open','done')),
  source_improvement_id uuid NULL REFERENCES improvements(id) ON DELETE SET NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  deleted_at            timestamptz NULL
);
CREATE INDEX IF NOT EXISTS tasks_plan_idx ON tasks (plan_id) WHERE deleted_at IS NULL;

DO $$ BEGIN
  ALTER TABLE improvements
    ADD CONSTRAINT improvements_applied_task_fk
    FOREIGN KEY (applied_task_id) REFERENCES tasks(id) ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS task_completions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  task_id         uuid NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  idempotency_key uuid NOT NULL UNIQUE,
  completed_at    timestamptz NOT NULL DEFAULT now(),
  undone_at       timestamptz NULL
);
-- 살아 있는 완료 기록은 할 일당 1건 (T06-C21)
CREATE UNIQUE INDEX IF NOT EXISTS task_completions_live_uq
  ON task_completions (task_id) WHERE undone_at IS NULL;

CREATE TABLE IF NOT EXISTS execution_logs (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  task_id        uuid NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  started_at     timestamptz NOT NULL,
  ended_at       timestamptz NULL,
  actual_minutes int NULL CHECK (actual_minutes >= 0),
  blocked_reason text NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);
CREATE INDEX IF NOT EXISTS execution_logs_task_idx ON execution_logs (task_id);

CREATE TABLE IF NOT EXISTS daily_moods (
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mood_date  date NOT NULL,
  mood       smallint NOT NULL CHECK (mood BETWEEN 1 AND 3),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS memos (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body           text NOT NULL,
  tags           text[] NOT NULL DEFAULT '{}',
  checklist      jsonb NOT NULL DEFAULT '[]',
  linked_plan_id uuid NULL REFERENCES plans(id) ON DELETE SET NULL,
  linked_task_id uuid NULL REFERENCES tasks(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- ---------- v2 → v3: user_id 붙이기 (이미 있으면 건너뜀) ----------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['spaces','plans','retrospectives','improvements','plan_revisions','tasks',
                           'task_completions','execution_logs','daily_moods','memos'] LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS user_id uuid NULL REFERENCES users(id) ON DELETE CASCADE', t);
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %I (user_id)', t || '_user_idx', t);
  END LOOP;
END $$;

-- 전역 유니크 → 사용자별 유니크
ALTER TABLE spaces DROP CONSTRAINT IF EXISTS spaces_name_key;
CREATE UNIQUE INDEX IF NOT EXISTS spaces_user_name_uq ON spaces (user_id, name);

ALTER TABLE retrospectives DROP CONSTRAINT IF EXISTS retrospectives_period_start_period_end_key;
CREATE UNIQUE INDEX IF NOT EXISTS retrospectives_user_plan_period_uq
  ON retrospectives (user_id, plan_id, period_start, period_end) NULLS NOT DISTINCT;

-- daily_moods: v2의 PK(mood_date, 이름 daily_moods_pkey)를 없애고 (user_id, mood_date)로.
-- 새 PK(daily_moods_user_date_pk)는 user_id가 NOT NULL이 된 뒤 finalize()가 붙인다.
ALTER TABLE daily_moods DROP CONSTRAINT IF EXISTS daily_moods_pkey;
CREATE UNIQUE INDEX IF NOT EXISTS daily_moods_user_date_uq ON daily_moods (user_id, mood_date);
