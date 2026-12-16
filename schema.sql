-- Plan-Do-See 다이어리 스키마 (contracts/pds-schema-v2.json과 같은 내용)
-- 서버가 시작할 때마다 실행된다. 여러 번 실행해도 안전하도록 IF NOT EXISTS로 쓴다.
-- 시간은 timestamptz(UTC), 날짜는 Asia/Seoul 달력 날짜, 시간 길이는 정수 분.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS settings (
  id          smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  diary_title varchar(20) NOT NULL DEFAULT '나의 Plan-Do-See',
  theme       varchar(20) NOT NULL DEFAULT 'oasis'
              CHECK (theme IN ('oasis','lav','ink','fog','rose','night')),
  font        varchar(20) NOT NULL DEFAULT 'noto'
              CHECK (font IN ('noto','plex','gowun','myeongjo')),
  font_size   char(1) NOT NULL DEFAULT 'm' CHECK (font_size IN ('s','m','l')),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
INSERT INTO settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS spaces (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       varchar(30) NOT NULL UNIQUE,
  color      char(7) NOT NULL CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
  sort_order int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- 분류 폴더 기본값 (예시 데이터가 아니라 디자인 명세의 고정 분류)
INSERT INTO spaces (name, color, sort_order) VALUES
  ('공부', '#5B7FA6', 1), ('운동', '#4E8A63', 2), ('업무', '#B57A35', 3), ('개인', '#A86A80', 4)
ON CONFLICT (name) DO NOTHING;

CREATE TABLE IF NOT EXISTS plans (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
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
  plan_id      uuid NULL REFERENCES plans(id) ON DELETE SET NULL,
  period_start date NOT NULL,
  period_end   date NOT NULL,
  went_well    text NOT NULL DEFAULT '',
  to_improve   text NOT NULL DEFAULT '',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (period_start, period_end),
  CHECK (period_end >= period_start)
);

CREATE TABLE IF NOT EXISTS improvements (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retrospective_id uuid NOT NULL REFERENCES retrospectives(id) ON DELETE CASCADE,
  text             varchar(200) NOT NULL,
  applied_plan_id  uuid NULL REFERENCES plans(id) ON DELETE SET NULL,
  applied_task_id  uuid NULL,
  applied_at       timestamptz NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS plan_revisions (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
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
  mood_date  date PRIMARY KEY,
  mood       smallint NOT NULL CHECK (mood BETWEEN 1 AND 3),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS memos (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  body           text NOT NULL,
  tags           text[] NOT NULL DEFAULT '{}',
  checklist      jsonb NOT NULL DEFAULT '[]',
  linked_plan_id uuid NULL REFERENCES plans(id) ON DELETE SET NULL,
  linked_task_id uuid NULL REFERENCES tasks(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
