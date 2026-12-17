'use strict';
/* 6번(v2) → 7번(v3) 자료 옮기기 검증 (T07-C100)
   사용법: ENV_FILE=.env.test node scripts/verify-migration.js
   - PGSCHEMA(예: pds_test) 스키마만 지우고 다시 만든다. 실제 자료가 있는 public 스키마는 읽기만 한다(전후 지문 비교).
   - pds_test에 6번 커밋(49b75a6)의 schema.sql과 6번 형태 자료를 넣고 → 새 서버를 띄워 v3로 바꾼 뒤
     ① 지정 아이디가 아닌 사람이 먼저 가입해도 6번 자료를 못 가져가는지
     ② OWNER_LOGIN_ID로 가입하면 6번 자료가 그 계정으로 옮겨지는지
     ③ 옮긴 뒤 user_id가 NOT NULL이 되는지, 서버를 다시 켜도 문제없는지 확인한다.
   - 결과는 docs/T07-MIGRATION-VERIFY.md */
process.env.ENV_FILE = process.env.ENV_FILE || '.env.test';
require('dotenv').config({ quiet: true, path: process.env.ENV_FILE });
const fs = require('fs');
const path = require('path');
const { execSync, spawn } = require('child_process');
const crypto = require('crypto');
const { Pool } = require('pg');

const ROOT = path.join(__dirname, '..');
const SCHEMA = String(process.env.PGSCHEMA || '');
if (!/^pds_test[a-z0-9_]*$/.test(SCHEMA)) {
  console.error('안전장치: PGSCHEMA가 pds_test로 시작해야 실행합니다 (지금 값: ' + (SCHEMA || '없음') + ')');
  process.exit(1);
}
const OWNER = String(process.env.OWNER_LOGIN_ID || '').toLowerCase();
if (!OWNER) { console.error('OWNER_LOGIN_ID가 필요합니다.'); process.exit(1); }
const PORT = Number(process.env.PORT) || 3001;
const BASE = `http://localhost:${PORT}`;
const url = String(process.env.DATABASE_URL || '').trim().replace(/^(['"])(.*)\1$/, '$2');
const ssl = /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false };
const test = new Pool({ connectionString: url, ssl, max: 2, options: `-c search_path=${SCHEMA}` });
const pub = new Pool({ connectionString: url, ssl, max: 1, options: '-c search_path=public -c default_transaction_read_only=on' });

const TABLES = ['spaces', 'plans', 'plan_revisions', 'tasks', 'task_completions', 'execution_logs',
  'retrospectives', 'improvements', 'daily_moods', 'memos'];
const V2_COMMIT = '49b75a6';
let pass = 0; let failN = 0;
const md = [];
function check(id, ok, detail = '') {
  if (ok) pass++; else failN++;
  md.push(`| ${id} | ${ok ? 'PASS' : '**FAIL**'} | ${String(detail).replace(/\|/g, '\\|')} |`);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${id}${detail ? '  — ' + detail : ''}`);
}

async function publicFingerprint() {
  // public 스키마(실제 다이어리) 표마다 행 수와 내용 지문. 읽기 전용 연결.
  const out = {};
  const tables = (await pub.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1`)).rows.map((r) => r.table_name);
  for (const t of tables) {
    const rows = (await pub.query(`SELECT * FROM public."${t}" ORDER BY 1`)).rows;
    out[t] = `${rows.length}행 ${crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex').slice(0, 10)}`;
  }
  return out;
}
const countsBy = async (cond, vals = []) => {
  const o = {};
  for (const t of TABLES) o[t] = (await test.query(`SELECT count(*)::int AS n FROM ${t} WHERE ${cond}`, vals)).rows[0].n;
  return o;
};
const nullable = async () => Object.fromEntries((await test.query(
  `SELECT table_name, is_nullable FROM information_schema.columns
    WHERE table_schema = $1 AND column_name = 'user_id' AND table_name = ANY($2) ORDER BY 1`, [SCHEMA, TABLES])).rows.map((r) => [r.table_name, r.is_nullable]));

function startServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '';
    const onData = (b) => { log += b.toString(); if (log.includes('http://localhost')) resolve({ child, log: () => log }); };
    child.stdout.on('data', onData); child.stderr.on('data', (b) => { log += b.toString(); });
    child.on('exit', (code) => reject(new Error(`서버 종료 code=${code}\n${log}`)));
    setTimeout(() => reject(new Error('서버 시작 시간 초과\n' + log)), 60000);
  });
}
const stop = (s) => new Promise((r) => { s.child.removeAllListeners('exit'); s.child.on('exit', r); s.child.kill(); });
async function signup(login) {
  const pw = crypto.randomBytes(10).toString('hex');
  const res = await fetch(BASE + '/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login_id: login, password: pw, password_confirm: pw }) });
  const cookie = (res.headers.getSetCookie()[0] || '').split(';')[0];
  return { status: res.status, cookie };
}
const get = async (p, cookie) => { const r = await fetch(BASE + p, { headers: { Cookie: cookie } }); return { status: r.status, data: await r.json().catch(() => null) }; };

async function main() {
  const ver = (await test.query('SHOW server_version_num')).rows[0].server_version_num;
  const sp = (await test.query('SHOW search_path')).rows[0].search_path;
  md.push('# 6번 → 7번 자료 옮기기 검증 (T07-C100)', '',
    `- 실행: ${new Date().toISOString()} · 스크립트 \`scripts/verify-migration.js\``,
    `- 대상: 같은 Render DB의 \`${SCHEMA}\` 스키마 (search_path=${sp}, PostgreSQL ${ver})`,
    `- 6번 스키마: 커밋 \`${V2_COMMIT}\`의 \`schema.sql\` · 지정 아이디(OWNER_LOGIN_ID) = \`${OWNER}\``, '',
    '| 확인 | 결과 | 비고 |', '|---|---|---|');
  check('PostgreSQL 15 이상 (NULLS NOT DISTINCT)', Number(ver) >= 150000, ver);
  check('검증 연결은 테스트 스키마만 봄', sp.replace(/"/g, '') === SCHEMA, sp);

  const pubBefore = await publicFingerprint();

  // 1) 테스트 스키마를 비우고 6번 구조 + 6번 형태 자료
  await test.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await test.query(`CREATE SCHEMA ${SCHEMA}`);
  const v2sql = execSync(`git show ${V2_COMMIT}:schema.sql`, { cwd: ROOT, encoding: 'utf8' });
  await test.query(v2sql);
  const plan = (await test.query(`INSERT INTO plans (space_id, title, start_date, end_date, priority, success_criteria, estimated_minutes)
    SELECT id, '6번 계획', '2026-12-14', '2026-12-20', 'high', '6번 성공 기준', 300 FROM spaces WHERE name = '공부' RETURNING id`)).rows[0].id;
  await test.query(`INSERT INTO plan_revisions (plan_id, revision_no, snapshot) VALUES ($1, 1, '{"title":"6번 계획"}')`, [plan]);
  const t1 = (await test.query(`INSERT INTO tasks (plan_id, title, due_date, priority, estimated_minutes, status) VALUES ($1, '6번 할 일 1', '2026-12-15', 'high', 60, 'done') RETURNING id`, [plan])).rows[0].id;
  await test.query(`INSERT INTO tasks (plan_id, title, due_date, priority, estimated_minutes) VALUES ($1, '6번 할 일 2', '2026-12-16', 'medium', 30)`, [plan]);
  await test.query(`INSERT INTO task_completions (task_id, idempotency_key) VALUES ($1, gen_random_uuid())`, [t1]);
  await test.query(`INSERT INTO execution_logs (task_id, started_at, ended_at, actual_minutes, blocked_reason) VALUES ($1, '2026-12-15T01:00:00Z', '2026-12-15T02:10:00Z', 70, '자료 찾기')`, [t1]);
  const retro = (await test.query(`INSERT INTO retrospectives (plan_id, period_start, period_end, went_well) VALUES ($1, '2026-12-14', '2026-12-20', '6번 회고') RETURNING id`, [plan])).rows[0].id;
  await test.query(`INSERT INTO improvements (retrospective_id, text) VALUES ($1, '6번 개선점')`, [retro]);
  await test.query(`INSERT INTO daily_moods (mood_date, mood) VALUES ('2026-12-15', 3)`);
  await test.query(`INSERT INTO memos (body, tags) VALUES ('6번 메모 #공부', '{공부}')`);
  await test.query(`UPDATE settings SET diary_title = '나의 6번 다이어리', theme = 'ink' WHERE id = 1`);
  const v2Counts = Object.fromEntries(await Promise.all(TABLES.map(async (t) => [t, (await test.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n])));
  md.push('', `6번 형태 자료: ${Object.entries(v2Counts).map(([k, v]) => `${k} ${v}`).join(', ')} · settings(id=1) 다이어리 이름 변경`, '', '| 확인 | 결과 | 비고 |', '|---|---|---|');

  // 2) 새 서버 시작 → schema.sql v3 적용
  let s = await startServer();
  const nul1 = await nullable();
  check('v3 적용 직후: 모든 자료 표에 user_id (아직 NULL 허용)', TABLES.every((t) => nul1[t] === 'YES'), JSON.stringify(nul1));
  const orphan = await countsBy('user_id IS NULL');
  check('6번 자료는 주인 없음 상태로 그대로', JSON.stringify(orphan) === JSON.stringify(v2Counts), JSON.stringify(orphan));
  check('v2 settings는 settings_v2로 보관', (await test.query(`SELECT to_regclass('settings_v2') IS NOT NULL AS ok`)).rows[0].ok);

  // 3) 지정 아이디가 아닌 사람이 먼저 가입
  const other = await signup('vfy_first_stranger');
  const op = await get('/api/plans', other.cookie);
  check('먼저 가입한 다른 사람은 6번 자료를 못 봄', other.status === 201 && op.status === 200 && op.data.length === 0, `계획 ${op.data && op.data.length}개`);
  check('다른 사람 가입 뒤에도 6번 자료는 주인 없음', JSON.stringify(await countsBy('user_id IS NULL')) === JSON.stringify(v2Counts));

  // 4) 지정 아이디로 가입 → 옮겨짐
  const own = await signup(OWNER.toUpperCase()); // 대문자로 적어도 같은 아이디
  const ownerId = (await test.query('SELECT id FROM users WHERE login_id = $1', [OWNER])).rows[0].id;
  const moved = await countsBy('user_id = $1', [ownerId]);
  const expect = { ...v2Counts, spaces: v2Counts.spaces }; // 기본 스페이스 4개는 6번 것을 그대로 받음 (중복 생성 안 함)
  check('지정 아이디 가입 → 6번 자료 전부 그 계정으로', own.status === 201 && JSON.stringify(moved) === JSON.stringify(expect), JSON.stringify(moved));
  check('주인 없는 행 0', Object.values(await countsBy('user_id IS NULL')).every((n) => n === 0));
  const bp = await get('/api/plans', own.cookie);
  const bs = await get('/api/bootstrap', own.cookie);
  check('첫 계정 화면에 6번 계획·설정이 보임', bp.data.some((p) => p.title === '6번 계획') && bs.data.settings.diary_title === '나의 6번 다이어리' && bs.data.settings.theme === 'ink',
    `계획 ${bp.data.length}개, 다이어리 이름 "${bs.data.settings.diary_title}"`);
  const op2 = await get('/api/plans', other.cookie);
  check('다른 사람은 여전히 0개', op2.data.length === 0);
  const nul2 = await nullable();
  check('옮긴 뒤 user_id NOT NULL', TABLES.every((t) => nul2[t] === 'NO'), JSON.stringify(nul2));
  const pk = (await test.query(`SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conrelid = 'daily_moods'::regclass AND contype = 'p'`)).rows[0];
  check('daily_moods 기본 키 (user_id, mood_date)', pk && pk.d === 'PRIMARY KEY (user_id, mood_date)', pk && pk.d);
  await stop(s);

  // 5) 다시 켜도 (schema.sql 두 번째 실행) 문제없음
  s = await startServer();
  const bp2 = await get('/api/plans', own.cookie);
  check('서버 다시 시작: 같은 세션·같은 자료', bp2.status === 200 && bp2.data.length === bp.data.length);
  await stop(s);

  const pubAfter = await publicFingerprint();
  check('실제 다이어리(public 스키마)는 전후 그대로', JSON.stringify(pubBefore) === JSON.stringify(pubAfter),
    Object.entries(pubAfter).map(([k, v]) => `${k} ${v}`).join(', '));
}

main()
  .catch((err) => { failN++; md.push(`| 검증 중단 | **FAIL** | ${err.message.split('\n')[0]} |`); console.error('검증 중단:', err.message); })
  .finally(async () => {
    await test.end(); await pub.end();
    md.push('', `**통과 ${pass} / 실패 ${failN}**`, '');
    fs.writeFileSync(path.join(ROOT, 'docs', 'T07-MIGRATION-VERIFY.md'), md.join('\n'), 'utf8');
    console.log(`\n통과 ${pass} / 실패 ${failN} → docs/T07-MIGRATION-VERIFY.md`);
    process.exit(failN ? 1 : 0);
  });
