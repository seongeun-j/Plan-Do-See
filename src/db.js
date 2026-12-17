'use strict';
const fs = require('fs');
const path = require('path');
const { Pool, types } = require('pg');

// date(1082)는 서울 기준 달력 날짜이므로 JS Date로 바꾸지 않고 'YYYY-MM-DD' 문자열 그대로 쓴다.
// (Date로 바꾸면 서버 시간대에 따라 하루가 밀릴 수 있다.)
types.setTypeParser(1082, (v) => v);

// 환경 변수에 앞뒤 공백·따옴표가 섞여 들어와도 주소만 남긴다.
function cleanUrl(raw) {
  return String(raw || '').trim().replace(/^(['"])(.*)\1$/, '$2').trim();
}

function hostOf(url) {
  try { return new URL(url).hostname; } catch { return ''; }
}

function sslFor(url) {
  const mode = (process.env.PGSSL || '').toLowerCase(); // 'on' | 'off'로 강제할 수 있다
  if (mode === 'off') return false;
  if (mode === 'on') return { rejectUnauthorized: false };
  const host = hostOf(url);
  // 로컬 DB나 Render 내부 주소(점 없는 호스트)만 SSL 없이, 그 밖(외부 주소, 해석 실패)은 SSL로 접속한다.
  if (host === 'localhost' || host === '127.0.0.1' || (host && !host.includes('.'))) return false;
  return { rejectUnauthorized: false };
}

const url = cleanUrl(process.env.DATABASE_URL);
if (!url) {
  console.error('DATABASE_URL 환경 변수가 없습니다. .env 파일이나 Render 환경 변수에 넣어 주세요.');
  process.exit(1);
}
if (!/^postgres(ql)?:\/\//.test(url)) {
  console.error('DATABASE_URL이 postgres:// 또는 postgresql:// 로 시작하지 않습니다. 값을 다시 확인해 주세요.');
  process.exit(1);
}

const ssl = sslFor(url);
// 비밀번호는 빼고 호스트와 SSL 여부만 남긴다 (배포 로그 확인용).
console.log(`DB 연결: host=${hostOf(url) || '(해석 실패)'} ssl=${ssl ? 'on' : 'off'}`);

// PGSCHEMA: 검증용으로 같은 DB 안의 다른 스키마(예: pds_test)만 쓰고 싶을 때. 비워 두면 기본(public).
const schema = String(process.env.PGSCHEMA || '').trim();
if (schema && !/^[a-z_][a-z0-9_]{0,62}$/.test(schema)) {
  console.error('PGSCHEMA는 영문 소문자·숫자·_ 로만 적어 주세요.');
  process.exit(1);
}
if (schema) console.log(`DB 스키마: ${schema}`);

const pool = new Pool({ connectionString: url, ssl, max: 5, ...(schema ? { options: `-c search_path=${schema}` } : {}) });
pool.on('error', (err) => console.error('DB pool error:', err.message));

const OWNED_TABLES = ['spaces', 'plans', 'retrospectives', 'improvements', 'plan_revisions', 'tasks',
  'task_completions', 'execution_logs', 'daily_moods', 'memos'];

async function migrate() {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');
  if (schema) await pool.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
  await pool.query(sql);
  await finalize(pool);
}

// 주인 없는 행(6번 자료)이 다 옮겨진 표만 user_id를 NOT NULL로 바꾼다 (스키마 v3 migration_from_v2 마지막 단계).
async function finalize(c) {
  for (const t of OWNED_TABLES) {
    const col = await c.query(
      `SELECT is_nullable FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = $1 AND column_name = 'user_id'`, [t]);
    if (col.rows[0] && col.rows[0].is_nullable === 'YES') {
      const orphan = await c.query(`SELECT 1 FROM ${t} WHERE user_id IS NULL LIMIT 1`);
      if (!orphan.rows.length) await c.query(`ALTER TABLE ${t} ALTER COLUMN user_id SET NOT NULL`);
    }
  }
  // daily_moods의 기본 키 (user_id, mood_date)
  await c.query(`DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'daily_moods'::regclass AND contype = 'p')
       AND NOT EXISTS (SELECT 1 FROM daily_moods WHERE user_id IS NULL) THEN
      ALTER TABLE daily_moods ADD CONSTRAINT daily_moods_user_date_pk PRIMARY KEY (user_id, mood_date);
    END IF;
  END $$`);
}

async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { pool, migrate, finalize, tx, OWNED_TABLES, schema };
