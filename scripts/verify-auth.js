'use strict';
/* 과제 7 1단계(인증·접근 제어) 검증 스크립트
   사용법 (테스트 DB로 서버를 띄운 뒤):
     ENV_FILE=.env.test node server.js
     ENV_FILE=.env.test node scripts/verify-auth.js [http://localhost:3000]
   - 이름이 vfy_로 시작하는 계정 A·B를 만들고, 끝나면 두 계정을 지운다 (자료는 CASCADE로 함께 지워짐).
   - 결과를 docs/T07-AUTH-VERIFY.md에 요청·응답 형태로 정리한다. 쿠키·세션·해시는 가려서 쓴다. */
require('dotenv').config({ quiet: true, path: process.env.ENV_FILE || '.env' });
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Pool } = require('pg');

const BASE = process.argv[2] || `http://localhost:${process.env.PORT || 3000}`;
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'T07-AUTH-VERIFY.md');
const url = String(process.env.DATABASE_URL || '').trim().replace(/^(['"])(.*)\1$/, '$2');
const pool = new Pool({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false }, ...(process.env.PGSCHEMA ? { options: `-c search_path=${process.env.PGSCHEMA}` } : {}) });

const TABLES = ['spaces', 'plans', 'plan_revisions', 'tasks', 'task_completions', 'execution_logs',
  'retrospectives', 'improvements', 'daily_moods', 'memos'];
const PW = 'Same-Passw0rd!'; // A·B 같은 비밀번호 (해시가 달라야 함)
const suffix = crypto.randomBytes(3).toString('hex');
const A_ID = `vfy_a_${suffix}`;
const B_ID = `vfy_b_${suffix}`;

let pass = 0; let failN = 0;
const md = [];
const results = [];
function check(id, ok, detail = '') {
  if (ok) pass++; else failN++;
  results.push({ id, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${id}${detail ? '  — ' + detail : ''}`);
}

// ---------- 소스 위치 찾기 (거절을 만드는 줄) ----------
const srcCache = {};
function loc(file, needle) {
  if (!srcCache[file]) srcCache[file] = fs.readFileSync(path.join(ROOT, file), 'utf8').split(/\r?\n/);
  const i = srcCache[file].findIndex((l) => l.includes(needle));
  return i < 0 ? `${file} (찾지 못함: ${needle})` : `${file}:${i + 1}`;
}

// ---------- HTTP (쿠키 직접 관리) ----------
const mask = (s) => String(s).replace(/(pds\.sid=s%3A)[^;\s"]+/g, '$1…생략');
const maskId = (s) => String(s).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, (m) => m.slice(0, 8) + '-…');
async function http(method, p, { cookie, body, headers = {}, log = true, note } = {}) {
  const h = { ...headers };
  if (cookie) h.Cookie = cookie;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const res = await fetch(BASE + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
  const raw = await res.text();
  let data = raw; try { data = raw ? JSON.parse(raw) : null; } catch { /* HTML 등 */ }
  const setCookie = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  const newCookie = setCookie.length ? setCookie[0].split(';')[0] : null;
  if (log) {
    const reqHeaders = Object.entries(h).map(([k, v]) => `${k}: ${mask(v)}`).join('\n');
    let shown = typeof data === 'string' ? data.slice(0, 200) : JSON.stringify(data, null, 0);
    if (shown && shown.length > 400) shown = shown.slice(0, 400) + ' …(줄임)';
    md.push('```http',
      `${method} ${p}`,
      ...(reqHeaders ? [reqHeaders] : []),
      ...(body !== undefined ? ['', maskId(JSON.stringify(body, (k, v) => (/password/i.test(k) ? '********' : v)))] : []),
      '',
      `HTTP ${res.status}`,
      ...(res.headers.get('location') ? [`Location: ${res.headers.get('location')}`] : []),
      ...setCookie.map((c) => `Set-Cookie: ${mask(c)}`),
      ...(shown ? ['', maskId(mask(shown))] : []),
      '```');
    if (note) md.push(`> ${note}`, '');
  }
  return { status: res.status, data, cookie: newCookie, setCookie, location: res.headers.get('location') };
}
const ok = async (...a) => { const r = await http(...a); if (r.status >= 400) throw new Error(`${a[0]} ${a[1]} → ${r.status} ${JSON.stringify(r.data)}`); return r; };

async function counts(uid) {
  const out = {};
  for (const t of TABLES) out[t] = (await pool.query(`SELECT count(*)::int AS n FROM ${t} WHERE user_id = $1`, [uid])).rows[0].n;
  return out;
}
async function rowHash(uid) {
  // 그 사용자의 모든 자료 행을 합친 지문 (거절 전후로 내용이 그대로인지)
  const parts = [];
  for (const t of TABLES) parts.push(JSON.stringify((await pool.query(`SELECT * FROM ${t} WHERE user_id = $1 ORDER BY 1, 2`, [uid])).rows));
  return crypto.createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 16);
}
const uidOf = async (login) => (await pool.query('SELECT id FROM users WHERE login_id = $1', [login])).rows[0].id;

async function seed(cookie, tag) {
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const plan = (await ok('POST', '/api/plans', { cookie, log: false, body: { title: `[검증 ${tag}] 계획`, start_date: today, end_date: today, priority: 'high', success_criteria: '검증', estimated_minutes: 60 } })).data;
  const task = (await ok('POST', `/api/plans/${plan.id}/tasks`, { cookie, log: false, body: { title: `[검증 ${tag}] 할 일`, due_date: today, priority: 'medium', estimated_minutes: 30 } })).data;
  const log = (await ok('POST', `/api/tasks/${task.id}/logs`, { cookie, log: false, body: { started_at: `${today}T09:00:00+09:00`, ended_at: `${today}T09:30:00+09:00` } })).data;
  const memo = (await ok('POST', '/api/memos', { cookie, log: false, body: { body: `[검증 ${tag}] 메모` } })).data;
  const retro = (await ok('PUT', '/api/retro', { cookie, log: false, body: { period_start: '2020-01-06', period_end: '2020-01-12', plan_id: plan.id, went_well: tag } })).data;
  const imp = (await ok('POST', `/api/retro/${retro.id}/improvements`, { cookie, log: false, body: { text: `[검증 ${tag}] 개선` } })).data;
  return { plan, task, log, memo, retro, imp };
}

async function main() {
  md.push(`# 과제 7 · 1단계 인증·접근 제어 검증 결과`, '',
    `- 실행: ${new Date().toISOString()} · 대상: \`${BASE}\` (테스트 DB)`,
    `- 스크립트: \`scripts/verify-auth.js\` · 계정 A=\`${A_ID}\`, B=\`${B_ID}\` (끝나면 삭제)`,
    `- 가림 규칙: 세션 쿠키는 \`pds.sid=s%3A…생략\`, 비밀번호는 \`********\`, UUID는 앞 8자리만, 해시는 앞 7자(알고리즘·cost)만`, '');

  // ---------- 1. 로그인 없이 ----------
  md.push('## 1. 로그인 없이 요청하면 거절', '');
  let r = await http('GET', '/api/plans', { note: `거절 위치: ${loc('server.js', "app.use('/api', noStore, auth.requireAuth")} → ${loc('src/auth.js', "res.status(401).json({ error: '로그인이 필요해요.' })")}` });
  check('로그인 없이 API → 401', r.status === 401);
  r = await http('GET', '/', { note: `거절 위치: ${loc('server.js', "auth.requirePage")} → ${loc('src/auth.js', "res.redirect(302, '/login')")}` });
  check('로그인 없이 다이어리 화면 → /login으로 이동', r.status === 302 && r.location === '/login');
  r = await http('GET', '/api/export', { log: false });
  check('로그인 없이 내보내기 → 401', r.status === 401);
  r = await http('GET', '/login', { log: false });
  check('로그인 화면은 열림, 사용자 정보 없음', r.status === 200 && typeof r.data === 'string' && !r.data.includes('vfy_'));

  // ---------- 2. 가입·로그인 ----------
  md.push('## 2. 가입 · 로그인 · 쿠키 속성', '');
  const sa = await http('POST', '/auth/signup', { body: { login_id: A_ID, password: PW, password_confirm: PW } });
  check('A 가입 201', sa.status === 201);
  const sc = sa.setCookie.join(' ');
  check('세션 쿠키 HttpOnly · SameSite=Lax · 7일', /HttpOnly/i.test(sc) && /SameSite=Lax/i.test(sc) && /Expires=/i.test(sc),
    `${mask(sa.setCookie[0] || '')} (Secure는 배포 환경에서만 붙음: ${loc('src/auth.js', 'secure: isProd')})`);
  const sb = await http('POST', '/auth/signup', { log: false, body: { login_id: B_ID, password: PW, password_confirm: PW } });
  check('B 가입 201', sb.status === 201);
  let cA = sa.cookie; let cB = sb.cookie;
  r = await http('POST', '/auth/signup', { body: { login_id: A_ID.toUpperCase(), password: PW, password_confirm: PW },
    note: `대소문자만 다른 같은 아이디 → 409. 위치: ${loc('src/auth.js', '.trim().toLowerCase(); // 소문자로')} , ${loc('src/auth.js', 'ON CONFLICT (login_id) DO NOTHING')}` });
  check('같은 아이디(대문자) 두 번 가입 → 409', r.status === 409);
  const f1 = await http('POST', '/auth/login', { body: { login_id: 'vfy_nobody_' + suffix, password: PW } });
  const f2 = await http('POST', '/auth/login', { body: { login_id: A_ID, password: 'wrong-password' },
    note: `없는 아이디와 틀린 비밀번호의 응답이 같다. 위치: ${loc('src/auth.js', 'if (!u || !ok) throw new AuthError(LOGIN_FAIL, 401)')}` });
  check('로그인 실패 문구 동일', f1.status === 401 && f2.status === 401 && JSON.stringify(f1.data) === JSON.stringify(f2.data)
    && f1.data.error === '아이디 또는 비밀번호가 올바르지 않습니다.');

  const uA = await uidOf(A_ID); const uB = await uidOf(B_ID);

  // ---------- 3. 같은 비밀번호 → 다른 해시 ----------
  md.push('## 3. 같은 비밀번호로 만든 두 계정의 해시', '');
  const hs = (await pool.query('SELECT login_id, password_hash FROM users WHERE id = ANY($1) ORDER BY login_id', [[uA, uB]])).rows;
  md.push('| 계정 | 해시 앞 7자 (알고리즘·cost) | 해시 지문 (sha256 앞 12자) |', '|---|---|---|',
    ...hs.map((x) => `| ${x.login_id} | \`${x.password_hash.slice(0, 7)}\` | \`${crypto.createHash('sha256').update(x.password_hash).digest('hex').slice(0, 12)}\` |`), '',
    `> bcrypt cost 12, 솔트는 해시마다 새로 만든다. 위치: ${loc('src/auth.js', 'const BCRYPT_COST = 12')}`, '');
  check('같은 비밀번호, 다른 해시', hs.length === 2 && hs[0].password_hash !== hs[1].password_hash && hs.every((x) => x.password_hash.startsWith('$2b$12$')));

  // ---------- 4. 서로의 자료에 읽기·수정·삭제 시도 ----------
  const A = await seed(cA, 'A');
  const B = await seed(cB, 'B');
  const beforeA = await counts(uA); const beforeB = await counts(uB);
  const hashA = await rowHash(uA); const hashB = await rowHash(uB);

  const attempts = (o) => [
    ['GET', `/api/plans/${o.plan.id}`, undefined, loc('src/api.js', 'FROM plans p WHERE p.id = $1 AND p.user_id = $2')],
    ['GET', `/api/plans/${o.plan.id}/tasks`, undefined, loc('src/api.js', 'await ownPlan(pool, uid, id); // 남의 계획이면')],
    ['PATCH', `/api/plans/${o.plan.id}`, { title: '덮어쓰기 시도' }, loc('src/api.js', 'FROM plans WHERE id = $1 AND user_id = $2 FOR UPDATE')],
    ['POST', `/api/plans/${o.plan.id}/tasks`, { title: '끼워넣기 시도' }, loc('src/api.js', "const r = await c.query('SELECT 1 FROM plans WHERE id = $1 AND user_id = $2'")],
    ['PATCH', `/api/tasks/${o.task.id}`, { title: '덮어쓰기 시도' }, loc('src/api.js', 'WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL`,')],
    ['DELETE', `/api/tasks/${o.task.id}`, undefined, loc('src/api.js', "WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL', [id, me(req)]")],
    ['POST', `/api/tasks/${o.task.id}/complete`, {}, loc('src/api.js', "deleted_at IS NULL FOR UPDATE', [id, uid]")],
    ['GET', `/api/tasks/${o.task.id}/logs`, undefined, loc('src/api.js', 'await getTask(pool, uid, id); // 남의 할 일이면 404')],
    ['PATCH', `/api/logs/${o.log.id}`, { blocked_reason: '덮어쓰기 시도' }, loc('src/api.js', 'FROM execution_logs WHERE id = $1 AND user_id = $2 FOR UPDATE')],
    ['DELETE', `/api/memos/${o.memo.id}`, undefined, loc('src/api.js', "DELETE FROM memos WHERE id = $1 AND user_id = $2")],
    ['POST', `/api/retro/${o.retro.id}/improvements`, { text: '끼워넣기 시도' }, loc('src/api.js', "SELECT 1 FROM retrospectives WHERE id = $1 AND user_id = $2")],
    ['POST', `/api/improvements/${o.imp.id}/apply`, { plan_id: o.plan.id }, loc('src/api.js', 'SELECT * FROM improvements WHERE id = $1 AND user_id = $2 FOR UPDATE')],
  ];
  for (const [who, cookie, target, tname] of [['B', cB, A, 'A'], ['A', cA, B, 'B']]) {
    md.push(`## 4-${who}. ${who}가 ${tname}의 자료를 읽기·수정·삭제 시도`, '',
      '| 요청 | 응답 | 거절을 만드는 소스 |', '|---|---|---|');
    let all404 = true;
    for (const [m, p, body, where] of attempts(target)) {
      const headers = m === 'POST' && p.endsWith('/complete') ? { 'Idempotency-Key': crypto.randomUUID() } : {};
      const res = await http(m, p, { cookie, body, headers, log: false });
      if (res.status !== 404) all404 = false;
      md.push(`| \`${m} ${maskId(p)}\` | ${res.status} ${res.data && res.data.error ? res.data.error : ''} | ${where} |`);
    }
    md.push('');
    check(`${who} → ${tname} 자료 12가지 요청 모두 404`, all404);
  }
  // 대표 한 건은 요청·응답 전문으로
  md.push('대표 요청 (B가 A의 계획 읽기):', '');
  await http('GET', `/api/plans/${A.plan.id}`, { cookie: cB });
  const afterA = await counts(uA); const afterB = await counts(uB);
  md.push('### 거절 전후 건수', '', '| 표 | A 전 | A 후 | B 전 | B 후 |', '|---|---|---|---|---|',
    ...TABLES.map((t) => `| ${t} | ${beforeA[t]} | ${afterA[t]} | ${beforeB[t]} | ${afterB[t]} |`), '',
    `- A 자료 지문: 전 \`${hashA}\` / 후 \`${await rowHash(uA)}\``,
    `- B 자료 지문: 전 \`${hashB}\` / 후 \`${await rowHash(uB)}\``, '');
  check('거절 전후 A·B 건수 그대로', JSON.stringify(beforeA) === JSON.stringify(afterA) && JSON.stringify(beforeB) === JSON.stringify(afterB));
  check('거절 전후 A·B 내용 그대로', hashA === await rowHash(uA) && hashB === await rowHash(uB));

  // ---------- 5. 다른 user_id를 끼워 보내기 ----------
  md.push('## 5. 헤더·본문·주소에 다른 user_id를 넣어 보내기 (B 로그인, A의 id를 넣음)', '',
    `> 서버는 요청의 user_id를 읽지 않고 세션의 사용자만 쓴다. 위치: ${loc('src/api.js', 'const me = (req) => req.user.id;')} , ${loc('src/auth.js', 'req.user = user;')}`, '');
  r = await http('GET', `/api/plans?user_id=${uA}`, { cookie: cB, headers: { 'X-User-Id': uA } });
  const onlyB = Array.isArray(r.data) && r.data.length > 0 && r.data.every((p) => p.title.startsWith('[검증 B]'));
  check('주소·헤더의 user_id 무시 → B 계획만', r.status === 200 && onlyB);
  r = await http('POST', '/api/plans', { cookie: cB, headers: { 'X-User-Id': uA },
    body: { user_id: uA, title: '[검증 B] user_id 끼워넣기', start_date: '2020-01-06', end_date: '2020-01-12', priority: 'low', success_criteria: 'x', estimated_minutes: 0 } });
  const injectedId = r.status === 201 ? r.data.id : null;
  const owner = injectedId ? (await pool.query('SELECT user_id FROM plans WHERE id = $1', [injectedId])).rows[0].user_id : null;
  check('본문의 user_id 무시 → 새 계획 주인은 B', owner === uB, `DB plans.user_id = ${owner === uB ? 'B' : owner === uA ? 'A (실패)' : owner}`);
  r = await http('GET', '/api/memos', { cookie: cB, headers: { 'X-User-Id': uA }, log: false });
  check('메모 목록도 B 것만', r.status === 200 && r.data.memos.every((m) => m.body.includes('[검증 B]')));

  // ---------- 5-2. 2단계에서 생긴 API: 검색 · 계획 한번에 지우기 ----------
  md.push('## 5-2. 검색과 계획 한번에 지우기도 내 자료만 (B 로그인)', '',
    `> 검색은 세 조회 모두 user_id 조건. 위치: ${loc('src/api.js', "WHERE p.user_id = $1 AND p.title ILIKE $2")}`,
    `> 한번에 지우기는 user_id가 본인인 행만 지운다. 위치: ${loc('src/api.js', "DELETE FROM plans WHERE user_id = $1 AND id = ANY($2::uuid[]) RETURNING id")}`, '');
  r = await http('GET', `/api/search?q=${encodeURIComponent('[검증 A]')}`, { cookie: cB });
  check('B가 A의 제목으로 검색 → 0건', r.status === 200 && r.data.plans.length + r.data.tasks.length + r.data.memos.length === 0);
  r = await http('GET', `/api/search?q=${encodeURIComponent('[검증 B]')}`, { cookie: cB, log: false });
  check('B가 자기 제목으로 검색 → 계획·할 일·메모가 나옴', r.status === 200 && r.data.plans.length > 0 && r.data.tasks.length > 0 && r.data.memos.length > 0
    && [...r.data.plans, ...r.data.tasks].every((x) => x.title.startsWith('[검증 B]')));
  const aPlansBefore = (await pool.query('SELECT count(*)::int AS n FROM plans WHERE user_id = $1', [uA])).rows[0].n;
  r = await http('POST', '/api/plans/bulk-delete', { cookie: cB, body: { plan_ids: [A.plan.id] } });
  check('B가 A 계획을 한번에 지우기 → 0개 지움', r.status === 200 && r.data.deleted === 0);
  r = await http('POST', '/api/plans/bulk-delete', { cookie: cB, body: { plan_ids: [A.plan.id, injectedId] } });
  const aPlansAfter = (await pool.query('SELECT count(*)::int AS n FROM plans WHERE user_id = $1', [uA])).rows[0].n;
  const injLeft = (await pool.query('SELECT count(*)::int AS n FROM plans WHERE id = $1', [injectedId])).rows[0].n;
  check('A·B 계획을 섞어 보내면 B 것만 지워지고 A 계획은 그대로', r.status === 200 && r.data.deleted === 1 && injLeft === 0 && aPlansAfter === aPlansBefore,
    `A 계획 ${aPlansBefore} → ${aPlansAfter}`);

  // ---------- 6. 내보내기 ----------
  md.push('## 6. 내보내기는 내 자료만 (비밀번호 해시·세션 제외)', '');
  r = await http('GET', '/api/export', { cookie: cA, log: false });
  const exp = JSON.stringify(r.data);
  check('A 내보내기에 B 자료 없음', r.status === 200 && !exp.includes(B.plan.id) && !exp.includes(uB));
  check('내보내기에 해시·세션 없음', !/password_hash|"sess"|"sid"|\$2b\$/.test(exp) && !('users' in r.data) && !('sessions' in r.data),
    `키: ${Object.keys(r.data || {}).join(', ')}`);

  // ---------- 7. 로그아웃 뒤 같은 쿠키 ----------
  md.push('## 7. 로그인 상태의 성공 응답 → 로그아웃 → 같은 쿠키로 다시 요청', '');
  r = await http('GET', '/auth/me', { cookie: cA });
  check('로그인 상태 200', r.status === 200 && r.data.login_id === A_ID);
  r = await http('POST', '/auth/logout', { cookie: cA, note: `서버에서 세션 행을 지운다. 위치: ${loc('src/auth.js', "if (req.session) await promisify(req, 'destroy')")}` });
  const sessLeft = (await pool.query(`SELECT count(*)::int AS n FROM sessions WHERE sess->>'userId' = $1`, [uA])).rows[0].n;
  check('로그아웃 204, 서버 세션 행 삭제', r.status === 204 && sessLeft === 0, `A의 남은 세션 행 ${sessLeft}개`);
  r = await http('GET', '/auth/me', { cookie: cA, note: `같은 쿠키라도 세션 행이 없으니 거절. 위치: ${loc('src/auth.js', "res.status(401).json({ error: '로그인이 필요해요.' })")}` });
  check('로그아웃한 쿠키로 다시 요청 → 401', r.status === 401);
  r = await http('GET', '/api/plans', { cookie: cA, log: false });
  check('로그아웃한 쿠키로 자료 API → 401', r.status === 401);

  // ---------- 8. 비밀번호를 바꾸면 다른 세션 모두 풀림 ----------
  md.push('## 8. 비밀번호를 바꾸면 그 사용자의 다른 세션이 모두 지워진다', '');
  const l1 = await ok('POST', '/auth/login', { body: { login_id: A_ID, password: PW }, log: false });
  const l2 = await ok('POST', '/auth/login', { body: { login_id: A_ID, password: PW }, log: false });
  r = await http('POST', '/auth/password', { cookie: l1.cookie,
    body: { current_password: PW, new_password: PW + 'x', new_password_confirm: PW + 'x' }, note: `위치: ${loc('src/auth.js', "DELETE FROM sessions WHERE sess->>'userId' = $1 AND sid <> $2")}` });
  check('비밀번호 변경 200, 다른 세션 1개 이상 삭제', r.status === 200 && r.data.other_sessions_signed_out >= 1);
  r = await http('GET', '/auth/me', { cookie: l2.cookie });
  check('다른 기기 세션 → 401', r.status === 401);
  r = await http('GET', '/auth/me', { cookie: l1.cookie, log: false });
  check('바꾼 기기 세션은 유지 → 200', r.status === 200);
  cA = l1.cookie;

  // ---------- 9. 계정 삭제 ----------
  md.push('## 9. 계정 삭제 → 자료가 함께 지워짐', '');
  r = await http('DELETE', '/auth/account', { cookie: cB, body: { confirm_login_id: 'wrong' }, log: false });
  check('확인 아이디가 틀리면 삭제 안 됨', r.status === 400);
  r = await http('DELETE', '/auth/account', { cookie: cB, body: { confirm_login_id: B_ID }, note: `위치: ${loc('src/auth.js', "DELETE FROM users WHERE id = $1")} (모든 자료 표 user_id ON DELETE CASCADE)` });
  const leftB = await counts(uB);
  const userB = (await pool.query('SELECT 1 FROM users WHERE id = $1', [uB])).rows.length;
  check('B 계정·자료 모두 삭제', r.status === 204 && userB === 0 && Object.values(leftB).every((n) => n === 0));
  r = await http('GET', '/api/plans', { cookie: cB, log: false });
  check('지운 계정의 쿠키 → 401', r.status === 401);
  check('B 삭제 뒤 A 자료는 그대로', JSON.stringify(await counts(uA)) === JSON.stringify(afterA));

  // 정리
  await http('DELETE', '/auth/account', { cookie: cA, body: { confirm_login_id: A_ID }, log: false });
}

main()
  .catch((err) => { failN++; console.error('검증 중단:', err.message); results.push({ id: '검증 중단', ok: false, detail: err.message }); })
  .finally(async () => {
    // 남은 검증 계정 정리 (CASCADE)
    await pool.query(`DELETE FROM sessions WHERE sess->>'userId' IN (SELECT id::text FROM users WHERE login_id IN ($1, $2))`, [A_ID, B_ID]).catch(() => {});
    await pool.query('DELETE FROM users WHERE login_id IN ($1, $2)', [A_ID, B_ID]).catch(() => {});
    await pool.end();
    const summary = ['## 요약', '', `**통과 ${pass} / 실패 ${failN}**`, '', '| 확인 | 결과 | 비고 |', '|---|---|---|',
      ...results.map((x) => `| ${x.id} | ${x.ok ? 'PASS' : '**FAIL**'} | ${mask(x.detail).replace(/\|/g, '\\|')} |`), ''];
    const head = md.splice(0, 6);
    fs.writeFileSync(OUT, [...head, ...summary, ...md].join('\n') + '\n', 'utf8');
    console.log(`\n통과 ${pass} / 실패 ${failN} → ${path.relative(ROOT, OUT)}`);
    process.exit(failN ? 1 : 0);
  });
