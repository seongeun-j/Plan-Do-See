'use strict';
/* 통과 기준(T06-Cxx) 자동 확인 스크립트
   사용법: 서버를 띄운 뒤  node scripts/verify.js [http://localhost:3000]
   - 이름이 '[검증]'으로 시작하는 계획과 2020년 1월 둘째 주 회고만 만들고, 끝나면 모두 지운다.
   - 본인의 실제 데이터는 건드리지 않는다. */
require('dotenv').config({ quiet: true, path: process.env.ENV_FILE || '.env' });
// 과제 7부터 API는 로그인이 필요하다 → 검증용 계정(vfy6_…)을 만들어 쓰고 끝나면 지운다 (자료는 CASCADE로 함께 삭제).
const crypto = require('crypto');
const { Pool, types } = require('pg');

types.setTypeParser(1082, (v) => v);
const BASE = process.argv[2] || `http://localhost:${process.env.PORT || 3000}`;
const PREFIX = '[검증]';
const TEST_WEEK = ['2020-01-06', '2020-01-12'];

let pass = 0; let failN = 0;
function check(id, ok, detail = '') {
  if (ok) pass++; else failN++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${id}${detail ? '  — ' + detail : ''}`);
}
let COOKIE = '';
const TEST_LOGIN = `vfy6_${crypto.randomBytes(3).toString('hex')}`;
const TEST_PW = crypto.randomBytes(12).toString('hex');
async function login() {
  const res = await fetch(BASE + '/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login_id: TEST_LOGIN, password: TEST_PW, password_confirm: TEST_PW }) });
  if (res.status !== 201) throw new Error(`검증 계정 가입 실패 ${res.status}`);
  COOKIE = res.headers.getSetCookie()[0].split(';')[0];
}
async function dropAccount() {
  if (!COOKIE) return;
  await fetch(BASE + '/auth/account', { method: 'DELETE', headers: { Cookie: COOKIE, 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm_login_id: TEST_LOGIN }) });
}
async function api(method, path, body, headers = {}) {
  const opt = { method, headers: { ...headers, Cookie: COOKIE } };
  if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  const res = await fetch(BASE + '/api' + path, opt);
  const textBody = await res.text();
  let data = null; try { data = textBody ? JSON.parse(textBody) : null; } catch { data = textBody; }
  return { status: res.status, data, headers: res.headers };
}
const ok = async (...a) => { const r = await api(...a); if (r.status >= 400) throw new Error(`${a[0]} ${a[1]} → ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const dayAdd = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

const pool = new Pool({ connectionString: String(process.env.DATABASE_URL || '').trim().replace(/^(['"])(.*)\1$/, '$2'), ssl: /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL || '') ? false : { rejectUnauthorized: false }, ...(process.env.PGSCHEMA ? { options: `-c search_path=${process.env.PGSCHEMA}` } : {}) });

async function cleanup() {
  await pool.query(`DELETE FROM retrospectives WHERE period_start = $1 AND period_end = $2`, TEST_WEEK);
  await pool.query(`DELETE FROM daily_moods WHERE mood_date BETWEEN $1 AND $2`, TEST_WEEK);
  await pool.query(`DELETE FROM memos WHERE body LIKE $1`, ['%' + PREFIX + '%']);
  await pool.query(`DELETE FROM plans WHERE title LIKE $1`, [PREFIX + '%']);
}

async function main() {
  await cleanup();
  await login();
  const { today } = await ok('GET', '/bootstrap');
  const yesterday = dayAdd(today, -1);

  // ---------- 카드 1 ----------
  const planIn = { title: `${PREFIX} 계획`, start_date: today, end_date: dayAdd(today, 13), priority: 'high', success_criteria: '문제 20개 혼자 풀기', estimated_minutes: 480 };
  const plan = await ok('POST', '/plans', planIn);
  const p1 = await ok('GET', `/plans/${plan.id}`);
  check('T06-C04 기간 저장', p1.start_date === planIn.start_date && p1.end_date === planIn.end_date, `${p1.start_date}~${p1.end_date}`);
  check('T06-C05 우선순위 저장', p1.priority === 'high');
  check('T06-C06 성공 기준 저장', p1.success_criteria === planIn.success_criteria);
  check('T06-C07 예상 시간 저장(분)', p1.estimated_minutes === 480);
  const bad = await api('POST', '/plans', { ...planIn, end_date: dayAdd(today, -3) });
  check('계획: 끝<시작 거부', bad.status === 400);
  await ok('PATCH', `/plans/${plan.id}`, { estimated_minutes: 600, end_date: dayAdd(today, 20) });
  const same = await ok('PATCH', `/plans/${plan.id}`, { estimated_minutes: 600 });
  const p2 = await ok('GET', `/plans/${plan.id}`);
  const rev1 = p2.revisions.find((r) => r.revision_no === 1);
  const rev2 = p2.revisions.find((r) => r.revision_no === 2);
  check('T06-C08 수정 전 계획 보존',
    p2.id === plan.id && p2.estimated_minutes === 600 && rev1 && rev1.snapshot.estimated_minutes === 480 &&
    rev1.snapshot.end_date === planIn.end_date && rev2 && rev2.changed_fields.sort().join() === 'end_date,estimated_minutes' &&
    same.revision === null && p2.revisions.length === 2,
    `revisions=${p2.revisions.length}, rev1.est=${rev1 && rev1.snapshot.estimated_minutes}, now=${p2.estimated_minutes}`);
  const dbRev = await pool.query('SELECT count(*)::int n FROM plan_revisions WHERE plan_id = $1', [plan.id]);
  check('plan_revisions DB 행 수 = 2', dbRev.rows[0].n === 2);

  // ---------- 카드 2 ----------
  const mk = (o) => ok('POST', `/plans/${plan.id}/tasks`, o);
  const tA = await mk({ title: '마감 없음 높음', priority: 'high', tags: ['공부'], estimated_minutes: 30 });
  const tB = await mk({ title: '내일 보통', due_date: dayAdd(today, 1), priority: 'medium', tags: '복습, #그래프', estimated_minutes: 60 });
  const tC = await mk({ title: '내일 높음', due_date: dayAdd(today, 1), priority: 'high', estimated_minutes: 90 });
  const tD = await mk({ title: '어제 마감 지연', due_date: yesterday, due_time: '18:00', priority: 'low', estimated_minutes: 45 });
  const tE = await mk({ title: '내일 높음 2', due_date: dayAdd(today, 1), priority: 'high', estimated_minutes: 15 });
  const tF = await mk({ title: '지울 할 일', due_date: today, priority: 'low', estimated_minutes: 999 });
  check('T06-C09 할 일 생성', [tA, tB, tC, tD, tE, tF].every((t) => t && t.id && t.status === 'open'));
  const edited = await ok('PATCH', `/tasks/${tB.id}`, { title: '내일 보통 (고침)' });
  check('T06-C10 할 일 수정', edited.title === '내일 보통 (고침)' && edited.id === tB.id);
  const doneR = await ok('POST', `/tasks/${tA.id}/complete`, undefined, { 'Idempotency-Key': crypto.randomUUID() });
  check('T06-C11 완료로 변경', doneR.task.status === 'done');
  const undoR = await ok('POST', `/tasks/${tA.id}/undo`);
  const undoneRow = await pool.query('SELECT count(*) FILTER (WHERE undone_at IS NOT NULL)::int u, count(*)::int n FROM task_completions WHERE task_id = $1', [tA.id]);
  check('T06-C12 완료 취소 → 진행 중', undoR.task.status === 'open' && undoneRow.rows[0].u === 1, `completions=${undoneRow.rows[0].n}`);
  const delR = await api('DELETE', `/tasks/${tF.id}`);
  const afterDel = await ok('GET', `/plans/${plan.id}/tasks`);
  const delRow = await pool.query('SELECT deleted_at FROM tasks WHERE id = $1', [tF.id]);
  check('T06-C13 삭제 (소프트 삭제)', delR.status === 204 && !afterDel.tasks.some((t) => t.id === tF.id) && delRow.rows[0].deleted_at !== null);
  const gB = afterDel.tasks.find((t) => t.id === tB.id); const gD = afterDel.tasks.find((t) => t.id === tD.id);
  check('T06-C14 마감일 저장', gB.due_date === dayAdd(today, 1) && gD.due_time === '18:00');
  check('T06-C15 우선순위 저장', gB.priority === 'medium' && gD.priority === 'low');
  check('T06-C16 태그 저장', JSON.stringify(gB.tags) === JSON.stringify(['복습', '그래프']), JSON.stringify(gB.tags));
  check('T06-C17 예상 시간 저장', gB.estimated_minutes === 60);
  const s1 = await ok('GET', `/plans/${plan.id}/tasks?q=${encodeURIComponent('지연')}`);
  const s2 = await ok('GET', `/plans/${plan.id}/tasks?q=${encodeURIComponent('그래프')}`);
  const s3 = await ok('GET', `/plans/${plan.id}/tasks?q=${encodeURIComponent('%')}`);
  check('T06-C18 검색 (제목·태그)', s1.tasks.length === 1 && s1.tasks[0].id === tD.id && s2.tasks.length === 1 && s2.tasks[0].id === tB.id && s3.tasks.length === 0);
  await ok('POST', `/tasks/${tC.id}/complete`, undefined, { 'Idempotency-Key': crypto.randomUUID() });
  const fOpen = await ok('GET', `/plans/${plan.id}/tasks?filter=open`);
  const fDone = await ok('GET', `/plans/${plan.id}/tasks?filter=done`);
  const fLate = await ok('GET', `/plans/${plan.id}/tasks?filter=late`);
  check('T06-C19 필터 (진행 중/완료/지연)',
    fOpen.tasks.length === 4 && fOpen.tasks.every((t) => t.status === 'open') &&
    fDone.tasks.length === 1 && fDone.tasks[0].id === tC.id && fLate.tasks.length === 1 && fLate.tasks[0].id === tD.id);
  const all1 = await ok('GET', `/plans/${plan.id}/tasks`);
  const all2 = await ok('GET', `/plans/${plan.id}/tasks`);
  const expected = [tD.id, tC.id, tE.id, tB.id, tA.id]; // 마감 빠른 순 → 우선순위 → 만든 순, 마감 없음은 마지막
  check('T06-C20 표시한 정렬 기준대로 정렬', all1.sort.includes('마감일 빠른 순') && JSON.stringify(all1.tasks.map((t) => t.id)) === JSON.stringify(expected) &&
    JSON.stringify(all2.tasks.map((t) => t.id)) === JSON.stringify(expected), all1.tasks.map((t) => t.title).join(' > '));

  // ---------- 카드 3 ----------
  const before = await ok('GET', `/plans/${plan.id}`);
  const taskBefore = (await ok('GET', `/plans/${plan.id}/tasks`)).tasks.find((t) => t.id === tB.id);
  const log = await ok('POST', `/tasks/${tB.id}/logs`, { started_at: `${today}T09:00:00+09:00`, ended_at: `${today}T10:25:00+09:00`, blocked_reason: '그래프 개념이 헷갈림' });
  check('T06-C23 시작 시각 저장(UTC)', new Date(log.started_at).toISOString() === new Date(`${today}T00:00:00Z`).toISOString(), log.started_at);
  check('T06-C24 종료 시각 저장', new Date(log.ended_at).toISOString() === new Date(`${today}T01:25:00Z`).toISOString());
  check('T06-C25 실제 소요 시간 저장(분)', log.actual_minutes === 85);
  check('T06-C26 막힘 사유 저장', log.blocked_reason === '그래프 개념이 헷갈림');
  await ok('POST', `/tasks/${tD.id}/logs`, { started_at: `${yesterday}T20:00:00+09:00`, ended_at: `${yesterday}T20:40:00+09:00` });
  const running = await api('GET', '/today');
  let timerOk = true;
  if (!running.data.running) {
    const st = await ok('POST', `/tasks/${tE.id}/logs`, { mode: 'start' });
    const second = await api('POST', `/tasks/${tA.id}/logs`, { mode: 'start' });
    const end = await ok('POST', `/logs/${st.id}/end`, { blocked_reason: '테스트 막힘' });
    timerOk = second.status === 409 && end.ended_at && end.actual_minutes === 0 && end.blocked_reason === '테스트 막힘';
  }
  check('타이머 시작/끝내기/막혔어요', timerOk);
  const after = await ok('GET', `/plans/${plan.id}`);
  const taskAfter = (await ok('GET', `/plans/${plan.id}/tasks`)).tasks.find((t) => t.id === tB.id);
  const planKeys = ['title', 'start_date', 'end_date', 'priority', 'success_criteria', 'estimated_minutes', 'updated_at'];
  const taskKeys = ['title', 'due_date', 'priority', 'estimated_minutes', 'status', 'updated_at'];
  check('T06-C27 실행 기록이 계획 값을 덮어쓰지 않음',
    planKeys.every((k) => String(before[k]) === String(after[k])) && taskKeys.every((k) => String(taskBefore[k]) === String(taskAfter[k])) &&
    after.revisions.length === before.revisions.length);

  const retroBefore = await ok('GET', `/retro?start=${TEST_WEEK[0]}&end=${TEST_WEEK[1]}&plan_id=${plan.id}`);
  const key = crypto.randomUUID();
  const [c1, c2] = await Promise.all([
    api('POST', `/tasks/${tE.id}/complete`, undefined, { 'Idempotency-Key': key }),
    api('POST', `/tasks/${tE.id}/complete`, undefined, { 'Idempotency-Key': key }),
  ]);
  const [c3, c4] = await Promise.all([ // 키가 달라도(새로고침 후 다시 누름) 살아 있는 완료는 1건
    api('POST', `/tasks/${tE.id}/complete`, undefined, { 'Idempotency-Key': crypto.randomUUID() }),
    api('POST', `/tasks/${tE.id}/complete`, undefined, { 'Idempotency-Key': crypto.randomUUID() }),
  ]);
  const comps = await pool.query('SELECT count(*)::int n FROM task_completions WHERE task_id = $1', [tE.id]);
  check('T06-C21 연속 두 번 눌러도 완료 기록 1건',
    comps.rows[0].n === 1 && [c1, c2].filter((r) => r.status === 201).length === 1 && [c3, c4].every((r) => r.status === 200),
    `statuses=${[c1, c2, c3, c4].map((r) => r.status).join(',')}, rows=${comps.rows[0].n}`);
  const noKey = await api('POST', `/tasks/${tE.id}/complete`);
  check('완료: Idempotency-Key 없으면 거부', noKey.status === 400);
  const retroAfter = await ok('GET', `/retro?start=${TEST_WEEK[0]}&end=${TEST_WEEK[1]}&plan_id=${plan.id}`);
  check('T06-C22 회고 완료 수 정확히 +1', retroAfter.stats.done_count.value === retroBefore.stats.done_count.value + 1,
    `${retroBefore.stats.done_count.value} → ${retroAfter.stats.done_count.value}`);

  // ---------- 카드 4 ----------
  const s = retroAfter.stats;
  const live = (await pool.query(`SELECT id, status, due_date, estimated_minutes FROM tasks WHERE plan_id = $1 AND deleted_at IS NULL`, [plan.id])).rows;
  const sumLogs = (await pool.query(`SELECT COALESCE(sum(l.actual_minutes),0)::int m FROM execution_logs l JOIN tasks t ON t.id=l.task_id WHERE t.plan_id=$1 AND t.deleted_at IS NULL`, [plan.id])).rows[0].m;
  const blockedTasks = (await pool.query(`SELECT count(DISTINCT l.task_id)::int n FROM execution_logs l JOIN tasks t ON t.id=l.task_id WHERE t.plan_id=$1 AND t.deleted_at IS NULL AND l.blocked_reason IS NOT NULL`, [plan.id])).rows[0].n;
  const estSum = live.reduce((a, t) => a + t.estimated_minutes, 0);
  check('T06-C28 계획 수 = 삭제 안 된 할 일 수', s.plan_count.value === live.length && s.plan_count.value === 5, `${s.plan_count.value}`);
  check('T06-C29 완료 수 = 완료 상태 할 일 수', s.done_count.value === live.filter((t) => t.status === 'done').length && s.done_count.value === 2);
  check('T06-C30 지연 수 = 미완료 & 마감 < 서울 오늘', s.delayed_count.value === 1 && s.delayed_count.evidence[0].task_id === tD.id);
  check('T06-C31 막힘 수 = 막힘 사유 있는 할 일 수', s.blocked_count.value === blockedTasks && s.blocked_count.value >= 1);
  check('T06-C32 예상/실제/차이', s.estimated_minutes.value === estSum && estSum === 240 && s.actual_minutes.value === sumLogs &&
    s.diff_minutes.value === sumLogs - estSum, `예상 ${estSum}, 실제 ${sumLogs}, 차이 ${s.diff_minutes.value}`);
  const empty = await ok('POST', '/plans', { ...planIn, title: `${PREFIX} 빈 계획` });
  const er = await ok('GET', `/retro?start=${TEST_WEEK[0]}&end=${TEST_WEEK[1]}&plan_id=${empty.id}`);
  check('T06-C32 대상 없으면 0', Object.values(er.stats).every((x) => x.value === 0));
  const evOk = s.plan_count.evidence.length === 5 && s.done_count.evidence.every((e) => [tC.id, tE.id].includes(e.task_id)) &&
    s.actual_minutes.evidence.reduce((a, e) => a + e.minutes, 0) === s.actual_minutes.value &&
    s.estimated_minutes.evidence.reduce((a, e) => a + e.minutes, 0) === s.estimated_minutes.value &&
    s.blocked_count.evidence.every((e) => e.reasons.length > 0);
  check('T06-C83 집계 값마다 근거 기록 (API)', evOk);

  const retro = await ok('PUT', '/retro', { period_start: TEST_WEEK[0], period_end: TEST_WEEK[1], plan_id: plan.id, went_well: '잘 됨', to_improve: '아쉬움' });
  const imp = await ok('POST', `/retro/${retro.id}/improvements`, { text: `${PREFIX} 개념부터 정리하고 풀기` });
  const [a1, a2] = await Promise.all([
    api('POST', `/improvements/${imp.id}/apply`, { plan_id: empty.id, due_date: '2020-01-19' }),
    api('POST', `/improvements/${imp.id}/apply`, { plan_id: empty.id, due_date: '2020-01-19' }),
  ]);
  const carried = await ok('GET', `/plans/${empty.id}/tasks`);
  const impRow = (await pool.query('SELECT * FROM improvements WHERE id = $1', [imp.id])).rows[0];
  check('T06-C33 개선점이 다음 계획에 반영 (한 번만)',
    carried.tasks.length === 1 && carried.tasks[0].source_improvement_id === imp.id && impRow.applied_task_id === carried.tasks[0].id &&
    impRow.applied_plan_id === empty.id && [a1, a2].filter((r) => r.status === 201).length === 1);

  // ---------- 캘린더 · 스페이스 · 메모 (추가 화면) ----------
  const boot = await ok('GET', '/bootstrap');
  const study = boot.spaces.find((x) => x.name === '공부');
  const spPlan = await ok('POST', '/plans', { ...planIn, title: `${PREFIX} 스페이스 계획`, space_id: study.id });
  const linkTitle = `${PREFIX} 연결용 할 일`;
  const spTask = await ok('POST', `/plans/${spPlan.id}/tasks`, { title: linkTitle, priority: 'medium', estimated_minutes: 50, planned_start: `${today}T19:30:00+09:00` });
  await ok('POST', `/tasks/${spTask.id}/logs`, { started_at: `${today}T19:35:00+09:00`, ended_at: `${today}T20:05:00+09:00` });
  // 기록 고치기: 시각을 바꾸면 실제 시간을 다시 계산, 거꾸로 된 시각은 거절
  const fixLog = await ok('POST', `/tasks/${spTask.id}/logs`, { started_at: `${today}T08:00:00+09:00`, ended_at: `${today}T08:10:00+09:00` });
  const fixed = await ok('PATCH', `/logs/${fixLog.id}`, { started_at: `${today}T08:00:00+09:00`, ended_at: `${today}T09:15:00+09:00`, blocked_reason: '검증 막힘' });
  const badFix = await api('PATCH', `/logs/${fixLog.id}`, { ended_at: `${today}T07:00:00+09:00` });
  const keep = await ok('PATCH', `/logs/${fixLog.id}`, { blocked_reason: '' });
  check('기록 고치기: 시각 바꾸면 실제 시간 다시 계산', fixed.actual_minutes === 75 && fixed.blocked_reason === '검증 막힘' && badFix.status === 400 &&
    keep.actual_minutes === 75 && keep.blocked_reason === null);
  await pool.query('DELETE FROM execution_logs WHERE id = $1', [fixLog.id]);
  const wd = new Date(today + 'T00:00:00Z').getUTCDay();
  const monday = dayAdd(today, wd === 0 ? -6 : 1 - wd);
  const cal = await ok('GET', `/calendar?start=${monday}&days=7`);
  const calDay = cal.days.find((x) => x.date === today);
  const evPlan = calDay.events.find((e) => e.kind === 'plan' && e.task_id === spTask.id);
  const evDo = calDay.events.find((e) => e.kind === 'do' && e.task_id === spTask.id);
  check('캘린더: 계획·한 것이 그날에 보임', cal.days.length === 7 && evPlan && evDo && evPlan.plan_id === spPlan.id && evDo.actual_minutes === 30 && evPlan.space_name === '공부');

  const memoIn = `${PREFIX} 오늘 정리 #공부 #검증태그 [[${linkTitle}]] <script>alert(1)</script>\n- [ ] 첫째 줄\n- [x] 둘째 줄`;
  const memo = await ok('POST', '/memos', { body: memoIn });
  check('메모: 태그·연결·체크리스트 나누기',
    JSON.stringify(memo.tags) === JSON.stringify(['공부', '검증태그']) && memo.linked_task_id === spTask.id && memo.link_found &&
    memo.checklist.length === 2 && memo.checklist[0].done === false && memo.checklist[1].done === true &&
    !memo.body.includes('- [ ]') && memo.body.includes('<script>alert(1)</script>'));
  const toggled = await ok('PATCH', `/memos/${memo.id}/checklist/0`, { done: true });
  const badIdx = await api('PATCH', `/memos/${memo.id}/checklist/5`, { done: true });
  check('메모: 체크리스트 체크', toggled.checklist[0].done === true && toggled.checklist[1].done === true && badIdx.status === 404);
  const list = await ok('GET', `/memos?tag=${encodeURIComponent('검증태그')}`);
  check('메모: 태그로 거르기·태그 목록·잔디', list.memos.length === 1 && list.memos[0].id === memo.id && list.tags.some((t) => t.tag === '검증태그') &&
    list.heat.some((x) => x.date === today && x.n >= 2));
  const noLink = await ok('POST', '/memos', { body: `${PREFIX} 없는 [[아무 데도 없는 제목]]` });
  check('메모: 없는 제목은 연결하지 않음', noLink.link_found === false && noLink.linked_task_id === null && noLink.linked_plan_id === null);

  const space = await ok('GET', `/spaces/${study.id}`);
  check('스페이스: 계획·할 일·메모·이번 주 시간·연속 기록',
    space.plans.some((p) => p.id === spPlan.id) && space.tasks.some((t) => t.id === spTask.id) && space.memos.some((m) => m.id === memo.id) &&
    space.week_minutes >= 30 && space.streak >= 1);
  const delMemo = await api('DELETE', `/memos/${noLink.id}`);
  check('메모: 지우기', delMemo.status === 204 && (await api('DELETE', `/memos/${noLink.id}`)).status === 404);

  // ---------- 카드 5 (자동으로 볼 수 있는 것) ----------
  const xss = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
  const xt = await ok('POST', `/plans/${plan.id}/tasks`, { title: xss, priority: 'low' });
  check('T06-C57 스크립트 문자열을 그대로 저장/반환', xt.title === xss);
  const page = await fetch(BASE + '/');
  const csp = page.headers.get('content-security-policy') || '';
  check('보안 헤더: CSP script-src self', csp.includes("script-src 'self'"));
  const ex = await api('GET', '/export');
  const keys = ['exportedAt', 'schemaVersion', 'settings', 'spaces', 'plans', 'plan_revisions', 'tasks', 'task_completions', 'execution_logs', 'retrospectives', 'improvements', 'daily_moods', 'memos'];
  check('T06-C36 내보내기 JSON 한 파일', ex.status === 200 && /attachment; filename="plan-do-see-\d{8}\.json"/.test(ex.headers.get('content-disposition') || '') &&
    keys.every((k) => k in ex.data) && ex.data.schemaVersion === 3 && ex.data.plans.some((p) => p.id === plan.id));
  const p3 = await ok('GET', `/plans/${plan.id}`);
  check('T06-C35 다시 읽어도 같은 ID·날짜·값·단위', p3.id === plan.id && p3.start_date === today && p3.estimated_minutes === 600);
  const leaked = JSON.stringify(ex.data).includes(process.env.DATABASE_URL);
  check('T06-C58 응답에 DB 주소 없음', !leaked);
}

main()
  .catch((err) => { failN++; console.error('오류:', err.message); })
  .finally(async () => {
    await cleanup().catch((e) => console.error('정리 실패:', e.message));
    await dropAccount().catch((e) => console.error('검증 계정 정리 실패:', e.message));
    await pool.end();
    console.log(`\n통과 ${pass} · 실패 ${failN}  (테스트 데이터는 모두 지웠어요)`);
    process.exitCode = failN ? 1 : 0;
  });
