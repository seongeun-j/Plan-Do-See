'use strict';
// 자료 API. server.js에서 auth.requireAuth 뒤에 붙는다 → 여기 오는 요청은 모두 req.user가 있다.
// 접근 제어 원칙 (스키마 v3 conventions.ownership):
//   - 모든 조회·수정·삭제에 user_id = 세션 사용자 id (req.user.id) 조건을 붙인다.
//   - 요청 본문·헤더·주소에 들어온 user_id는 읽지 않는다.
//   - 남의 자료는 '없는 자료'와 똑같이 404로 응답한다.
const express = require('express');
const { pool, tx } = require('./db');

const router = express.Router();

// ---------- 입력 검사 ----------
class BadRequest extends Error {
  constructor(msg, status = 400) { super(msg); this.status = status; }
}
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PRIORITIES = ['high', 'medium', 'low'];
// 스키마 v3 테마 목록
const THEMES = ['paper', 'oasis', 'lav', 'ink', 'rose', 'night'];

function text(v, name, max, { required = true } = {}) {
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string') throw new BadRequest(`${name}은(는) 글자여야 해요.`);
  v = v.trim();
  if (required && !v) throw new BadRequest(`${name}을(를) 적어 주세요.`);
  if (max && [...v].length > max) throw new BadRequest(`${name}은(는) ${max}자까지 쓸 수 있어요.`);
  return v;
}
function date(v, name, { required = true } = {}) {
  if (!required && (v === undefined || v === null || v === '')) return null;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new BadRequest(`${name} 날짜 형식이 맞지 않아요.`);
  const d = new Date(v + 'T00:00:00Z');
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) throw new BadRequest(`${name} 날짜가 올바르지 않아요.`);
  return v;
}
function time(v, name) {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(v)) throw new BadRequest(`${name} 시각 형식이 맞지 않아요.`);
  return v;
}
function instant(v, name, { required = true } = {}) {
  if (!required && (v === undefined || v === null || v === '')) return null;
  // 시간대가 붙은 ISO 문자열만 받는다 (예: 2026-12-17T09:00:00+09:00). 저장은 UTC.
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(v)) {
    throw new BadRequest(`${name} 시각 형식이 맞지 않아요.`);
  }
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new BadRequest(`${name} 시각이 올바르지 않아요.`);
  return d.toISOString();
}
function minutes(v, name) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (!Number.isInteger(n) || n < 0 || n > 100000) throw new BadRequest(`${name}은(는) 0 이상의 정수(분)여야 해요.`);
  return n;
}
function oneOf(v, name, list) {
  if (!list.includes(v)) throw new BadRequest(`${name} 값이 올바르지 않아요.`);
  return v;
}
function uuid(v, name, { required = true } = {}) {
  if (!required && (v === undefined || v === null || v === '')) return null;
  if (typeof v !== 'string' || !UUID_RE.test(v)) throw new BadRequest(`${name} ID가 올바르지 않아요.`);
  return v.toLowerCase();
}
function tags(v) {
  if (v === undefined || v === null || v === '') return [];
  const list = Array.isArray(v) ? v : String(v).split(/[,\s]+/);
  const out = [];
  for (const raw of list) {
    if (typeof raw !== 'string') throw new BadRequest('태그는 글자여야 해요.');
    const t = raw.trim().replace(/^#+/, '');
    if (!t) continue;
    if ([...t].length > 30) throw new BadRequest('태그는 30자까지 쓸 수 있어요.');
    if (!out.includes(t)) out.push(t);
  }
  if (out.length > 10) throw new BadRequest('태그는 10개까지 붙일 수 있어요.');
  return out;
}
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// 세션 사용자 id. 요청에 들어온 user_id는 쓰지 않는다.
const me = (req) => req.user.id;

const SEOUL_TODAY = `(now() AT TIME ZONE 'Asia/Seoul')::date`;
const PRI_ORDER = `CASE t.priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END`;
// 스키마 sorting.tasks_default 그대로. 마지막 id가 tie-breaker (T06-C20)
const TASK_ORDER = `t.due_date ASC NULLS LAST, ${PRI_ORDER}, t.created_at ASC, t.id ASC`;
const TASK_SORT_LABEL = '마감일 빠른 순 · 같으면 우선순위 높은 순 · 그다음 먼저 만든 순';

// 하위 조회도 같은 주인의 행만 (l.user_id = t.user_id)
const TASK_COLS = `
  t.id, t.plan_id, t.title, t.due_date, to_char(t.due_time, 'HH24:MI') AS due_time, t.priority, t.tags,
  t.estimated_minutes, t.planned_start, t.status, t.source_improvement_id, t.created_at, t.updated_at,
  (t.status = 'open' AND t.due_date IS NOT NULL AND t.due_date < ${SEOUL_TODAY}) AS is_late,
  EXISTS (SELECT 1 FROM execution_logs l WHERE l.task_id = t.id AND l.user_id = t.user_id AND l.blocked_reason IS NOT NULL) AS is_blocked,
  (SELECT l.blocked_reason FROM execution_logs l WHERE l.task_id = t.id AND l.user_id = t.user_id AND l.blocked_reason IS NOT NULL
     ORDER BY l.started_at DESC LIMIT 1) AS last_blocked_reason,
  COALESCE((SELECT sum(l.actual_minutes) FROM execution_logs l WHERE l.task_id = t.id AND l.user_id = t.user_id), 0)::int AS actual_minutes,
  (SELECT count(*) FROM execution_logs l WHERE l.task_id = t.id AND l.user_id = t.user_id)::int AS log_count`;

async function seoulToday(client = pool) {
  const { rows } = await client.query(`SELECT ${SEOUL_TODAY}::text AS d`);
  return rows[0].d;
}

// 다른 표의 id를 받을 때: 내 자료인지 확인하고, 아니면 404
async function ownPlan(c, uid, id) {
  const r = await c.query('SELECT 1 FROM plans WHERE id = $1 AND user_id = $2', [id, uid]);
  if (!r.rows.length) throw new BadRequest('계획을 찾을 수 없어요.', 404);
}
async function ownSpace(c, uid, id) {
  if (!id) return;
  const r = await c.query('SELECT 1 FROM spaces WHERE id = $1 AND user_id = $2', [id, uid]);
  if (!r.rows.length) throw new BadRequest('스페이스를 찾을 수 없어요.', 404);
}

// ---------- 설정 ----------
router.get('/bootstrap', wrap(async (req, res) => {
  const uid = me(req);
  await pool.query('INSERT INTO settings (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING', [uid]);
  const [settings, spaces, today] = await Promise.all([
    pool.query('SELECT diary_title, theme, font, font_size FROM settings WHERE user_id = $1', [uid]),
    pool.query(`SELECT s.id, s.name, s.color, s.sort_order,
        (SELECT count(*) FROM tasks t JOIN plans p ON p.id = t.plan_id AND p.user_id = t.user_id
          WHERE p.space_id = s.id AND t.user_id = s.user_id AND t.deleted_at IS NULL AND t.status = 'open')::int AS open_tasks
      FROM spaces s WHERE s.user_id = $1 ORDER BY s.sort_order, s.name`, [uid]),
    seoulToday(),
  ]);
  const counts = await pool.query(
    `SELECT (SELECT count(*) FROM plans WHERE user_id = $1)::int AS plans,
            (SELECT count(*) FROM memos WHERE user_id = $1)::int AS memos`, [uid]);
  res.json({ user: { login_id: req.user.login_id }, settings: settings.rows[0], spaces: spaces.rows, today, counts: counts.rows[0] });
}));

router.put('/settings', wrap(async (req, res) => {
  const b = req.body || {};
  const sets = [];
  const vals = [me(req)];
  if (has(b, 'diary_title')) { vals.push(text(b.diary_title, '다이어리 이름', 20)); sets.push(`diary_title = $${vals.length}`); }
  if (has(b, 'theme')) { vals.push(oneOf(b.theme, '테마', THEMES)); sets.push(`theme = $${vals.length}`); }
  if (has(b, 'font')) { vals.push(oneOf(b.font, '글씨체', ['noto', 'plex', 'gowun', 'myeongjo'])); sets.push(`font = $${vals.length}`); }
  if (has(b, 'font_size')) { vals.push(oneOf(b.font_size, '글자 크기', ['s', 'm', 'l'])); sets.push(`font_size = $${vals.length}`); }
  if (!sets.length) throw new BadRequest('바꿀 설정이 없어요.');
  const { rows } = await pool.query(
    `UPDATE settings SET ${sets.join(', ')}, updated_at = now() WHERE user_id = $1
     RETURNING diary_title, theme, font, font_size`, vals);
  if (!rows.length) throw new BadRequest('설정을 찾을 수 없어요.', 404);
  res.json(rows[0]);
}));

// ---------- 계획 (카드 1) ----------
const PLAN_FIELDS = ['title', 'start_date', 'end_date', 'priority', 'success_criteria', 'estimated_minutes'];

function readPlan(b, current) {
  const merged = { ...(current || {}) };
  if (!current || has(b, 'title')) merged.title = text(b.title, '계획 제목', 100);
  if (!current || has(b, 'start_date')) merged.start_date = date(b.start_date, '시작');
  if (!current || has(b, 'end_date')) merged.end_date = date(b.end_date, '끝');
  if (!current || has(b, 'priority')) merged.priority = oneOf(b.priority, '우선순위', PRIORITIES);
  if (!current || has(b, 'success_criteria')) merged.success_criteria = text(b.success_criteria, '성공 기준', 1000);
  if (!current || has(b, 'estimated_minutes')) merged.estimated_minutes = minutes(b.estimated_minutes, '예상 시간');
  if (!current || has(b, 'space_id')) merged.space_id = uuid(b.space_id, '스페이스', { required: false });
  if (merged.end_date < merged.start_date) throw new BadRequest('끝나는 날은 시작하는 날보다 앞설 수 없어요.');
  return merged;
}
const snapshotOf = (p) => Object.fromEntries(PLAN_FIELDS.map((k) => [k, p[k]]));

const PLAN_COLS = `p.id, p.space_id, p.title, p.start_date, p.end_date, p.priority, p.success_criteria,
  p.estimated_minutes, p.created_at, p.updated_at,
  (SELECT count(*) FROM tasks t WHERE t.plan_id = p.id AND t.user_id = p.user_id AND t.deleted_at IS NULL)::int AS task_count,
  (SELECT count(*) FROM tasks t WHERE t.plan_id = p.id AND t.user_id = p.user_id AND t.deleted_at IS NULL AND t.status = 'done')::int AS done_count,
  COALESCE((SELECT sum(l.actual_minutes) FROM execution_logs l JOIN tasks t ON t.id = l.task_id AND t.user_id = l.user_id
     WHERE t.plan_id = p.id AND t.user_id = p.user_id AND t.deleted_at IS NULL), 0)::int AS actual_minutes,
  (SELECT max(r.revision_no) FROM plan_revisions r WHERE r.plan_id = p.id AND r.user_id = p.user_id)::int AS revision_count`;

router.get('/plans', wrap(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${PLAN_COLS} FROM plans p WHERE p.user_id = $1 ORDER BY p.start_date DESC, p.created_at DESC, p.id`, [me(req)]);
  res.json(rows);
}));

router.get('/plans/:id', wrap(async (req, res) => {
  const uid = me(req);
  const id = uuid(req.params.id, '계획');
  const plan = await pool.query(`SELECT ${PLAN_COLS} FROM plans p WHERE p.id = $1 AND p.user_id = $2`, [id, uid]);
  if (!plan.rows.length) throw new BadRequest('계획을 찾을 수 없어요.', 404);
  const revs = await pool.query(
    `SELECT r.id, r.revision_no, r.snapshot, r.changed_fields, r.source_improvement_id, r.created_at, i.text AS improvement_text
       FROM plan_revisions r LEFT JOIN improvements i ON i.id = r.source_improvement_id AND i.user_id = r.user_id
      WHERE r.plan_id = $1 AND r.user_id = $2 ORDER BY r.revision_no DESC`, [id, uid]);
  res.json({ ...plan.rows[0], revisions: revs.rows });
}));

router.post('/plans', wrap(async (req, res) => {
  const uid = me(req);
  const p = readPlan(req.body || {});
  const out = await tx(async (c) => {
    await ownSpace(c, uid, p.space_id);
    const { rows } = await c.query(
      `INSERT INTO plans (user_id, space_id, title, start_date, end_date, priority, success_criteria, estimated_minutes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, title, start_date, end_date, priority, success_criteria, estimated_minutes`,
      [uid, p.space_id, p.title, p.start_date, p.end_date, p.priority, p.success_criteria, p.estimated_minutes]);
    // 처음 세운 계획은 revision 1로 남긴다 (T06-C08)
    await c.query(
      `INSERT INTO plan_revisions (user_id, plan_id, revision_no, snapshot, changed_fields) VALUES ($1, $2, 1, $3, '{}')`,
      [uid, rows[0].id, JSON.stringify(snapshotOf(rows[0]))]);
    return rows[0];
  });
  res.status(201).json(out);
}));

async function revisePlan(c, uid, id, body, sourceImprovementId = null) {
  const cur = await c.query(
    `SELECT id, space_id, title, start_date, end_date, priority, success_criteria, estimated_minutes
       FROM plans WHERE id = $1 AND user_id = $2 FOR UPDATE`, [id, uid]);
  if (!cur.rows.length) throw new BadRequest('계획을 찾을 수 없어요.', 404);
  const before = cur.rows[0];
  const after = readPlan(body, before);
  const changed = PLAN_FIELDS.filter((k) => String(before[k]) !== String(after[k]));
  const spaceChanged = before.space_id !== after.space_id;
  if (!changed.length && !spaceChanged) return { plan: before, revision: null };
  if (spaceChanged) await ownSpace(c, uid, after.space_id);
  const { rows } = await c.query(
    `UPDATE plans SET space_id=$3, title=$4, start_date=$5, end_date=$6, priority=$7, success_criteria=$8,
       estimated_minutes=$9, updated_at=now() WHERE id=$1 AND user_id=$2
     RETURNING id, space_id, title, start_date, end_date, priority, success_criteria, estimated_minutes, updated_at`,
    [id, uid, after.space_id, after.title, after.start_date, after.end_date, after.priority, after.success_criteria, after.estimated_minutes]);
  let revision = null;
  if (changed.length) {
    // 이전 이력은 건드리지 않고, 수정된 뒤의 값을 새 행으로 쌓는다.
    const r = await c.query(
      `INSERT INTO plan_revisions (user_id, plan_id, revision_no, snapshot, changed_fields, source_improvement_id)
       SELECT $2, $1, COALESCE(max(revision_no), 0) + 1, $3, $4, $5 FROM plan_revisions WHERE plan_id = $1
       RETURNING id, revision_no, snapshot, changed_fields, created_at`,
      [id, uid, JSON.stringify(snapshotOf(rows[0])), changed, sourceImprovementId]);
    revision = r.rows[0];
  }
  return { plan: rows[0], revision };
}

router.patch('/plans/:id', wrap(async (req, res) => {
  const id = uuid(req.params.id, '계획');
  const out = await tx((c) => revisePlan(c, me(req), id, req.body || {}));
  res.json(out);
}));

// ---------- 할 일 (카드 2) ----------
router.get('/plans/:id/tasks', wrap(async (req, res) => {
  const uid = me(req);
  const id = uuid(req.params.id, '계획');
  await ownPlan(pool, uid, id); // 남의 계획이면 빈 목록이 아니라 404
  const filter = oneOf(req.query.filter || 'all', '필터', ['all', 'open', 'done', 'late']);
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  const vals = [id, uid];
  const where = ['t.plan_id = $1', 't.user_id = $2', 't.deleted_at IS NULL'];
  if (filter === 'open') where.push(`t.status = 'open'`);
  if (filter === 'done') where.push(`t.status = 'done'`);
  if (filter === 'late') where.push(`t.status = 'open' AND t.due_date < ${SEOUL_TODAY}`);
  if (q) {
    vals.push('%' + q.replace(/[\\%_]/g, (m) => '\\' + m) + '%');
    const n = vals.length;
    where.push(`(t.title ILIKE $${n} ESCAPE '\\' OR EXISTS (SELECT 1 FROM unnest(t.tags) tg WHERE tg ILIKE $${n} ESCAPE '\\'))`);
  }
  const { rows } = await pool.query(`SELECT ${TASK_COLS} FROM tasks t WHERE ${where.join(' AND ')} ORDER BY ${TASK_ORDER}`, vals);
  res.json({ sort: TASK_SORT_LABEL, filter, q, tasks: rows });
}));

function readTask(b, partial) {
  const out = {};
  if (!partial || has(b, 'title')) out.title = text(b.title, '할 일', 200);
  if (!partial || has(b, 'due_date')) out.due_date = date(b.due_date, '마감', { required: false });
  if (!partial || has(b, 'due_time')) out.due_time = time(b.due_time, '마감');
  if (!partial || has(b, 'priority')) out.priority = oneOf(b.priority || 'medium', '우선순위', PRIORITIES);
  if (!partial || has(b, 'tags')) out.tags = tags(b.tags);
  if (!partial || has(b, 'estimated_minutes')) out.estimated_minutes = minutes(b.estimated_minutes ?? 0, '예상 시간');
  if (!partial || has(b, 'planned_start')) out.planned_start = instant(b.planned_start, '계획 시작', { required: false });
  return out;
}

async function getTask(c, uid, id) {
  const { rows } = await c.query(`SELECT ${TASK_COLS} FROM tasks t WHERE t.id = $1 AND t.user_id = $2 AND t.deleted_at IS NULL`, [id, uid]);
  if (!rows.length) throw new BadRequest('할 일을 찾을 수 없어요.', 404);
  return rows[0];
}

router.post('/plans/:id/tasks', wrap(async (req, res) => {
  const uid = me(req);
  const planId = uuid(req.params.id, '계획');
  const t = readTask(req.body || {}, false);
  await ownPlan(pool, uid, planId);
  const { rows } = await pool.query(
    `INSERT INTO tasks (user_id, plan_id, title, due_date, due_time, priority, tags, estimated_minutes, planned_start)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [uid, planId, t.title, t.due_date, t.due_time, t.priority, t.tags, t.estimated_minutes, t.planned_start]);
  res.status(201).json(await getTask(pool, uid, rows[0].id));
}));

router.patch('/tasks/:id', wrap(async (req, res) => {
  const uid = me(req);
  const id = uuid(req.params.id, '할 일');
  const t = readTask(req.body || {}, true);
  const keys = Object.keys(t);
  if (!keys.length) throw new BadRequest('바꿀 내용이 없어요.');
  const sets = keys.map((k, i) => `${k} = $${i + 3}`);
  const { rowCount } = await pool.query(
    `UPDATE tasks SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL`,
    [id, uid, ...keys.map((k) => t[k])]);
  if (!rowCount) throw new BadRequest('할 일을 찾을 수 없어요.', 404);
  res.json(await getTask(pool, uid, id));
}));

router.delete('/tasks/:id', wrap(async (req, res) => {
  const id = uuid(req.params.id, '할 일');
  const { rowCount } = await pool.query(
    'UPDATE tasks SET deleted_at = now(), updated_at = now() WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL', [id, me(req)]);
  if (!rowCount) throw new BadRequest('할 일을 찾을 수 없어요.', 404);
  res.status(204).end();
}));

// 완료: Idempotency-Key + DB 유니크 제약으로 중복을 막는다 (T06-C21, C22)
// (5일 관찰 중: 완료 처리 로직은 6번 그대로이고, 사용자 조건만 붙였다.)
router.post('/tasks/:id/complete', wrap(async (req, res) => {
  const uid = me(req);
  const id = uuid(req.params.id, '할 일');
  const key = req.get('Idempotency-Key');
  if (!key || !UUID_RE.test(key)) throw new BadRequest('Idempotency-Key 헤더(uuid)가 필요해요.');
  const out = await tx(async (c) => {
    // 같은 할 일에 대한 동시 요청은 이 행 잠금에서 차례로 처리된다.
    const task = await c.query('SELECT id FROM tasks WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL FOR UPDATE', [id, uid]);
    if (!task.rows.length) throw new BadRequest('할 일을 찾을 수 없어요.', 404);
    const prev = await c.query('SELECT * FROM task_completions WHERE idempotency_key = $1 AND user_id = $2', [key.toLowerCase(), uid]);
    if (prev.rows.length) {
      if (prev.rows[0].task_id !== id) throw new BadRequest('다른 할 일에 쓴 Idempotency-Key예요.', 409);
      return { completion: prev.rows[0], duplicate: true };
    }
    const ins = await c.query(
      `INSERT INTO task_completions (user_id, task_id, idempotency_key) VALUES ($1, $2, $3)
       ON CONFLICT DO NOTHING RETURNING *`, [uid, id, key.toLowerCase()]);
    if (!ins.rows.length) {
      // 이미 살아 있는 완료 기록이 있다 → 새로 만들지 않는다.
      const live = await c.query('SELECT * FROM task_completions WHERE task_id = $1 AND user_id = $2 AND undone_at IS NULL', [id, uid]);
      return { completion: live.rows[0] || null, duplicate: true };
    }
    await c.query(`UPDATE tasks SET status = 'done', updated_at = now() WHERE id = $1 AND user_id = $2`, [id, uid]);
    return { completion: ins.rows[0], duplicate: false };
  });
  res.status(out.duplicate ? 200 : 201).json({ ...out, task: await getTask(pool, uid, id) });
}));

// 완료 취소 (T06-C12): 완료 기록은 지우지 않고 undone_at을 채운다.
router.post('/tasks/:id/undo', wrap(async (req, res) => {
  const uid = me(req);
  const id = uuid(req.params.id, '할 일');
  await tx(async (c) => {
    const task = await c.query('SELECT id FROM tasks WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL FOR UPDATE', [id, uid]);
    if (!task.rows.length) throw new BadRequest('할 일을 찾을 수 없어요.', 404);
    await c.query('UPDATE task_completions SET undone_at = now() WHERE task_id = $1 AND user_id = $2 AND undone_at IS NULL', [id, uid]);
    await c.query(`UPDATE tasks SET status = 'open', updated_at = now() WHERE id = $1 AND user_id = $2`, [id, uid]);
  });
  res.json({ task: await getTask(pool, uid, id) });
}));

// ---------- 실행 기록 (카드 3) ----------
const LOG_COLS = `l.id, l.task_id, l.started_at, l.ended_at, l.actual_minutes, l.blocked_reason, l.created_at`;
const MINUTES_BETWEEN = (a, b) => `GREATEST(0, round(extract(epoch FROM (${b} - ${a})) / 60))::int`;

router.get('/tasks/:id/logs', wrap(async (req, res) => {
  const uid = me(req);
  const id = uuid(req.params.id, '할 일');
  await getTask(pool, uid, id); // 남의 할 일이면 404
  const { rows } = await pool.query(
    `SELECT ${LOG_COLS} FROM execution_logs l WHERE l.task_id = $1 AND l.user_id = $2 ORDER BY l.started_at DESC, l.id`, [id, uid]);
  res.json(rows);
}));

// 시작(타이머) 또는 지난 기록 직접 입력. 계획·할 일 값은 바꾸지 않는다 (T06-C27).
router.post('/tasks/:id/logs', wrap(async (req, res) => {
  const uid = me(req);
  const id = uuid(req.params.id, '할 일');
  const b = req.body || {};
  await getTask(pool, uid, id);
  const blocked = has(b, 'blocked_reason') ? text(b.blocked_reason, '막힌 이유', 500, { required: false }) || null : null;
  if (b.mode === 'start') {
    const running = await pool.query('SELECT 1 FROM execution_logs WHERE user_id = $1 AND ended_at IS NULL LIMIT 1', [uid]);
    if (running.rows.length) throw new BadRequest('이미 하는 중인 일이 있어요. 먼저 끝내기를 눌러 주세요.', 409);
    const { rows } = await pool.query(
      `INSERT INTO execution_logs (user_id, task_id, started_at) VALUES ($1, $2, now()) RETURNING id`, [uid, id]);
    const out = await pool.query(`SELECT ${LOG_COLS} FROM execution_logs l WHERE l.id = $1 AND l.user_id = $2`, [rows[0].id, uid]);
    return res.status(201).json(out.rows[0]);
  }
  const started = instant(b.started_at, '시작');
  const ended = instant(b.ended_at, '끝');
  if (ended < started) throw new BadRequest('끝난 시각은 시작 시각보다 앞설 수 없어요.');
  const { rows } = await pool.query(
    `INSERT INTO execution_logs (user_id, task_id, started_at, ended_at, actual_minutes, blocked_reason)
     VALUES ($1, $2, $3::timestamptz, $4::timestamptz, ${MINUTES_BETWEEN('$3::timestamptz', '$4::timestamptz')}, $5)
     RETURNING ${LOG_COLS.replace(/l\./g, '')}`,
    [uid, id, started, ended, blocked]);
  res.status(201).json(rows[0]);
}));

// 끝내기 / 막혔어요
router.post('/logs/:id/end', wrap(async (req, res) => {
  const id = uuid(req.params.id, '실행 기록');
  const b = req.body || {};
  const blocked = text(b.blocked_reason, '막힌 이유', 500, { required: false }) || null;
  const { rows } = await pool.query(
    `UPDATE execution_logs SET ended_at = now(), actual_minutes = ${MINUTES_BETWEEN('started_at', 'now()')},
       blocked_reason = COALESCE($3, blocked_reason)
     WHERE id = $1 AND user_id = $2 AND ended_at IS NULL RETURNING ${LOG_COLS.replace(/l\./g, '')}`, [id, me(req), blocked]);
  if (!rows.length) throw new BadRequest('하는 중인 기록을 찾을 수 없어요.', 404);
  res.json(rows[0]);
}));

// 기록 고치기: 시작·끝 시각과 막힌 이유. 보낸 값만 바꾸고, 끝난 기록이면 실제 시간을 다시 계산한다.
router.patch('/logs/:id', wrap(async (req, res) => {
  const uid = me(req);
  const id = uuid(req.params.id, '실행 기록');
  const b = req.body || {};
  const row = await tx(async (c) => {
    const cur = await c.query(
      'SELECT started_at, ended_at, blocked_reason FROM execution_logs WHERE id = $1 AND user_id = $2 FOR UPDATE', [id, uid]);
    if (!cur.rows.length) throw new BadRequest('실행 기록을 찾을 수 없어요.', 404);
    const was = cur.rows[0];
    const started = has(b, 'started_at') ? instant(b.started_at, '시작') : was.started_at.toISOString();
    const ended = has(b, 'ended_at') ? (b.ended_at === null ? null : instant(b.ended_at, '끝'))
      : was.ended_at ? was.ended_at.toISOString() : null;
    if (ended !== null && new Date(ended) < new Date(started)) throw new BadRequest('끝난 시각은 시작 시각보다 앞설 수 없어요.');
    if (ended === null && was.ended_at) throw new BadRequest('끝난 기록을 다시 하는 중으로 바꿀 수는 없어요.');
    const blocked = has(b, 'blocked_reason') ? text(b.blocked_reason, '막힌 이유', 500, { required: false }) || null : was.blocked_reason;
    const { rows } = await c.query(
      `UPDATE execution_logs SET started_at = $3::timestamptz, ended_at = $4::timestamptz,
          actual_minutes = CASE WHEN $4::timestamptz IS NULL THEN NULL ELSE ${MINUTES_BETWEEN('$3::timestamptz', '$4::timestamptz')} END,
          blocked_reason = $5
        WHERE id = $1 AND user_id = $2 RETURNING ${LOG_COLS.replace(/l\./g, '')}`, [id, uid, started, ended, blocked]);
    return rows[0];
  });
  res.json(row);
}));

// ---------- 오늘 화면 ----------
router.get('/today', wrap(async (req, res) => {
  const uid = me(req);
  const today = req.query.date ? date(req.query.date, '날짜') : await seoulToday();
  const tasks = await pool.query(
    `SELECT ${TASK_COLS}, p.title AS plan_title, s.color AS space_color, s.name AS space_name
       FROM tasks t JOIN plans p ON p.id = t.plan_id AND p.user_id = t.user_id
       LEFT JOIN spaces s ON s.id = p.space_id AND s.user_id = p.user_id
      WHERE t.user_id = $2 AND t.deleted_at IS NULL AND (
        t.due_date = $1::date
        OR (t.planned_start AT TIME ZONE 'Asia/Seoul')::date = $1::date
        OR (t.status = 'open' AND t.due_date < $1::date)
        OR EXISTS (SELECT 1 FROM execution_logs l WHERE l.task_id = t.id AND l.user_id = t.user_id
                    AND (l.started_at AT TIME ZONE 'Asia/Seoul')::date = $1::date))
      ORDER BY ${TASK_ORDER}`, [today, uid]);
  const logs = await pool.query(
    `SELECT ${LOG_COLS}, t.title AS task_title, s.color AS space_color
       FROM execution_logs l JOIN tasks t ON t.id = l.task_id AND t.user_id = l.user_id
       JOIN plans p ON p.id = t.plan_id AND p.user_id = t.user_id
       LEFT JOIN spaces s ON s.id = p.space_id AND s.user_id = p.user_id
      WHERE l.user_id = $2 AND (l.started_at AT TIME ZONE 'Asia/Seoul')::date = $1::date ORDER BY l.started_at`, [today, uid]);
  const running = await pool.query(
    `SELECT ${LOG_COLS}, t.title AS task_title FROM execution_logs l JOIN tasks t ON t.id = l.task_id AND t.user_id = l.user_id
      WHERE l.user_id = $1 AND l.ended_at IS NULL ORDER BY l.started_at DESC LIMIT 1`, [uid]);
  const hint = await pool.query(
    `SELECT i.text, r.period_start, r.period_end FROM improvements i
       JOIN retrospectives r ON r.id = i.retrospective_id AND r.user_id = i.user_id
      WHERE i.user_id = $2 AND r.period_end < $1::date ORDER BY r.period_end DESC, i.created_at DESC LIMIT 1`, [today, uid]);
  // 요약 카드 '연속': 그날까지 실행 기록을 남긴 날이 며칠째 이어지는지 (그날 기록이 아직 없으면 전날부터 센다)
  const logDays = await pool.query(
    `SELECT DISTINCT ((started_at AT TIME ZONE 'Asia/Seoul')::date)::text AS d FROM execution_logs
      WHERE user_id = $2 AND (started_at AT TIME ZONE 'Asia/Seoul')::date BETWEEN $1::date - 400 AND $1::date`, [today, uid]);
  const set = new Set(logDays.rows.map((r) => r.d));
  let streak = 0; let d = set.has(today) ? today : addDays(today, -1);
  while (set.has(d)) { streak++; d = addDays(d, -1); }
  res.json({ date: today, tasks: tasks.rows, logs: logs.rows, running: running.rows[0] || null, hint: hint.rows[0] || null,
    streak, streak_today: set.has(today) });
}));

// ---------- 돌아보기 (카드 4) ----------
// 스키마 aggregations 정의 그대로. 각 값마다 근거 기록 목록(evidence)을 같이 돌려준다 (T06-C83).
async function aggregate(c, uid, planId) {
  const base = await c.query(
    `SELECT t.id, t.title, t.status, t.due_date, t.estimated_minutes,
            (t.status = 'open' AND t.due_date IS NOT NULL AND t.due_date < ${SEOUL_TODAY}) AS is_late
       FROM tasks t WHERE t.plan_id = $1 AND t.user_id = $2 AND t.deleted_at IS NULL ORDER BY ${TASK_ORDER}`, [planId, uid]);
  const tasks = base.rows;
  const ids = tasks.map((t) => t.id);
  const logs = ids.length ? (await c.query(
    `SELECT l.id, l.task_id, l.started_at, l.ended_at, l.actual_minutes, l.blocked_reason
       FROM execution_logs l WHERE l.task_id = ANY($1::uuid[]) AND l.user_id = $2 ORDER BY l.started_at, l.id`, [ids, uid])).rows : [];
  const title = Object.fromEntries(tasks.map((t) => [t.id, t.title]));
  const ev = (t, extra) => ({ kind: 'task', task_id: t.id, title: t.title, ...extra });

  const done = tasks.filter((t) => t.status === 'done');
  const delayed = tasks.filter((t) => t.is_late);
  const blockedIds = [...new Set(logs.filter((l) => l.blocked_reason).map((l) => l.task_id))];
  const estimated = tasks.reduce((s, t) => s + t.estimated_minutes, 0);
  const withActual = logs.filter((l) => l.actual_minutes !== null);
  const actual = withActual.reduce((s, l) => s + l.actual_minutes, 0);

  return {
    plan_count: { value: tasks.length, evidence: tasks.map((t) => ev(t, { status: t.status })) },
    done_count: { value: done.length, evidence: done.map((t) => ev(t, { status: t.status })) },
    delayed_count: { value: delayed.length, evidence: delayed.map((t) => ev(t, { due_date: t.due_date })) },
    blocked_count: {
      value: blockedIds.length,
      evidence: blockedIds.map((id) => ({
        kind: 'task', task_id: id, title: title[id],
        reasons: logs.filter((l) => l.task_id === id && l.blocked_reason).map((l) => ({ log_id: l.id, reason: l.blocked_reason })),
      })),
    },
    estimated_minutes: { value: estimated, evidence: tasks.map((t) => ev(t, { minutes: t.estimated_minutes })) },
    actual_minutes: {
      value: actual,
      evidence: withActual.map((l) => ({ kind: 'log', log_id: l.id, task_id: l.task_id, title: title[l.task_id], started_at: l.started_at, minutes: l.actual_minutes })),
    },
    diff_minutes: { value: actual - estimated, evidence: [{ kind: 'formula', actual, estimated }] },
  };
}

function addDays(d, n) {
  const x = new Date(d + 'T00:00:00Z');
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
}

router.get('/retro', wrap(async (req, res) => {
  const uid = me(req);
  const start = date(req.query.start, '시작');
  const end = req.query.end ? date(req.query.end, '끝') : addDays(start, 6);
  if (end < start) throw new BadRequest('기간이 올바르지 않아요.');
  const askedPlan = req.query.plan_id ? uuid(req.query.plan_id, '계획') : null;
  if (askedPlan) await ownPlan(pool, uid, askedPlan);
  // 회고는 (사용자, 계획, 기간)마다 하나. 계획을 고르지 않았으면 그 기간에 가장 최근에 쓴 회고.
  const retro = (await pool.query(
    `SELECT id, plan_id, period_start, period_end, went_well, to_improve, updated_at
       FROM retrospectives WHERE user_id = $1 AND period_start = $2 AND period_end = $3
        AND ($4::uuid IS NULL OR plan_id = $4::uuid)
      ORDER BY updated_at DESC LIMIT 1`, [uid, start, end, askedPlan])).rows[0] || null;
  let planId = askedPlan || (retro && retro.plan_id);
  if (!planId) {
    const p = await pool.query(
      `SELECT id FROM plans WHERE user_id = $3 AND start_date <= $2 AND end_date >= $1
        ORDER BY start_date DESC, created_at DESC LIMIT 1`, [start, end, uid]);
    planId = p.rows[0] ? p.rows[0].id : null;
  }
  const stats = planId ? await aggregate(pool, uid, planId) : null;
  const days = Array.from({ length: Math.min(31, (Date.parse(end) - Date.parse(start)) / 86400000 + 1) }, (_, i) => addDays(start, i));
  const moods = await pool.query(
    `SELECT mood_date, mood FROM daily_moods WHERE user_id = $3 AND mood_date BETWEEN $1 AND $2`, [start, end, uid]);
  let bars = days.map((d) => ({ date: d, estimated: 0, actual: 0 }));
  if (planId) {
    const est = await pool.query(
      `SELECT COALESCE((t.planned_start AT TIME ZONE 'Asia/Seoul')::date, t.due_date)::text AS d, sum(t.estimated_minutes)::int AS m
         FROM tasks t WHERE t.plan_id = $1 AND t.user_id = $2 AND t.deleted_at IS NULL GROUP BY 1`, [planId, uid]);
    const act = await pool.query(
      `SELECT ((l.started_at AT TIME ZONE 'Asia/Seoul')::date)::text AS d, sum(l.actual_minutes)::int AS m
         FROM execution_logs l JOIN tasks t ON t.id = l.task_id AND t.user_id = l.user_id
        WHERE t.plan_id = $1 AND l.user_id = $2 AND t.deleted_at IS NULL AND l.actual_minutes IS NOT NULL GROUP BY 1`, [planId, uid]);
    const e = Object.fromEntries(est.rows.map((r) => [r.d, r.m]));
    const a = Object.fromEntries(act.rows.map((r) => [r.d, r.m]));
    bars = days.map((d) => ({ date: d, estimated: e[d] || 0, actual: a[d] || 0 }));
  }
  const improvements = retro ? (await pool.query(
    `SELECT i.id, i.text, i.applied_plan_id, i.applied_task_id, i.applied_at, i.created_at, p.title AS applied_plan_title
       FROM improvements i LEFT JOIN plans p ON p.id = i.applied_plan_id AND p.user_id = i.user_id
      WHERE i.retrospective_id = $1 AND i.user_id = $2 ORDER BY i.created_at, i.id`, [retro.id, uid])).rows : [];
  res.json({ period_start: start, period_end: end, plan_id: planId, retro, stats, days, moods: moods.rows, bars, improvements });
}));

router.put('/retro', wrap(async (req, res) => {
  const uid = me(req);
  const b = req.body || {};
  const start = date(b.period_start, '시작');
  const end = date(b.period_end, '끝');
  if (end < start) throw new BadRequest('기간이 올바르지 않아요.');
  const planId = uuid(b.plan_id, '계획', { required: false });
  if (planId) await ownPlan(pool, uid, planId);
  const wentWell = text(b.went_well, '잘 된 것', 5000, { required: false });
  const toImprove = text(b.to_improve, '아쉬운 것', 5000, { required: false });
  const { rows } = await pool.query(
    `INSERT INTO retrospectives (user_id, plan_id, period_start, period_end, went_well, to_improve)
     VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (user_id, plan_id, period_start, period_end) DO UPDATE
       SET went_well = EXCLUDED.went_well, to_improve = EXCLUDED.to_improve, updated_at = now()
     RETURNING id, plan_id, period_start, period_end, went_well, to_improve, updated_at`,
    [uid, planId, start, end, wentWell, toImprove]);
  res.json(rows[0]);
}));

router.post('/retro/:id/improvements', wrap(async (req, res) => {
  const uid = me(req);
  const id = uuid(req.params.id, '돌아보기');
  const t = text((req.body || {}).text, '다음 주엔 이렇게', 200);
  const r = await pool.query('SELECT 1 FROM retrospectives WHERE id = $1 AND user_id = $2', [id, uid]);
  if (!r.rows.length) throw new BadRequest('돌아보기를 찾을 수 없어요.', 404);
  const { rows } = await pool.query(
    `INSERT INTO improvements (user_id, retrospective_id, text) VALUES ($1, $2, $3)
     RETURNING id, text, applied_plan_id, applied_task_id, applied_at, created_at`, [uid, id, t]);
  res.status(201).json(rows[0]);
}));

// 다음 주 계획에 넣기 (T06-C33): 대상 계획에 할 일을 만들고 applied_* 를 채운다. 두 번 눌러도 한 번만.
router.post('/improvements/:id/apply', wrap(async (req, res) => {
  const uid = me(req);
  const id = uuid(req.params.id, '개선점');
  const b = req.body || {};
  const planId = uuid(b.plan_id, '계획');
  const due = date(b.due_date, '마감', { required: false });
  const out = await tx(async (c) => {
    const imp = await c.query('SELECT * FROM improvements WHERE id = $1 AND user_id = $2 FOR UPDATE', [id, uid]);
    if (!imp.rows.length) throw new BadRequest('개선점을 찾을 수 없어요.', 404);
    if (imp.rows[0].applied_task_id) return { improvement: imp.rows[0], duplicate: true };
    await ownPlan(c, uid, planId);
    const task = await c.query(
      `INSERT INTO tasks (user_id, plan_id, title, due_date, priority, tags, source_improvement_id)
       VALUES ($1, $2, $3, $4, 'high', ARRAY['다음주엔이렇게'], $5) RETURNING id`, [uid, planId, imp.rows[0].text, due, id]);
    const upd = await c.query(
      `UPDATE improvements SET applied_plan_id = $3, applied_task_id = $4, applied_at = now()
        WHERE id = $1 AND user_id = $2 RETURNING *`,
      [id, uid, planId, task.rows[0].id]);
    return { improvement: upd.rows[0], duplicate: false };
  });
  res.status(out.duplicate ? 200 : 201).json(out);
}));

router.put('/moods/:date', wrap(async (req, res) => {
  const d = date(req.params.date, '날짜');
  const m = Number((req.body || {}).mood);
  if (![1, 2, 3].includes(m)) throw new BadRequest('기분 값이 올바르지 않아요.');
  const { rows } = await pool.query(
    `INSERT INTO daily_moods (user_id, mood_date, mood) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, mood_date) DO UPDATE SET mood = EXCLUDED.mood, updated_at = now() RETURNING mood_date, mood`,
    [me(req), d, m]);
  res.json(rows[0]);
}));

// ---------- 캘린더 ----------
// 한 주(기본 7일) 동안 날짜별로: 타임라인에 올린 계획(planned_start)과 실제로 한 것(실행 기록)
router.get('/calendar', wrap(async (req, res) => {
  const uid = me(req);
  const start = date(req.query.start, '시작');
  const days = Math.min(42, Math.max(1, Number(req.query.days) || 7)); // 월 달력은 6주(42일)까지
  const end = addDays(start, days - 1);
  const planned = await pool.query(
    `SELECT t.id AS task_id, t.plan_id, t.title, t.planned_start AS start_at,
            t.planned_start + make_interval(mins => GREATEST(t.estimated_minutes, 30)) AS end_at,
            t.status, p.title AS plan_title, s.name AS space_name, s.color AS space_color,
            ((t.planned_start AT TIME ZONE 'Asia/Seoul')::date)::text AS day
       FROM tasks t JOIN plans p ON p.id = t.plan_id AND p.user_id = t.user_id
       LEFT JOIN spaces s ON s.id = p.space_id AND s.user_id = p.user_id
      WHERE t.user_id = $3 AND t.deleted_at IS NULL AND t.planned_start IS NOT NULL
        AND (t.planned_start AT TIME ZONE 'Asia/Seoul')::date BETWEEN $1 AND $2`, [start, end, uid]);
  const done = await pool.query(
    `SELECT l.id AS log_id, l.task_id, t.plan_id, t.title, l.started_at AS start_at, l.ended_at AS end_at, l.actual_minutes,
            l.blocked_reason, p.title AS plan_title, s.name AS space_name, s.color AS space_color,
            ((l.started_at AT TIME ZONE 'Asia/Seoul')::date)::text AS day
       FROM execution_logs l JOIN tasks t ON t.id = l.task_id AND t.user_id = l.user_id
       JOIN plans p ON p.id = t.plan_id AND p.user_id = t.user_id
       LEFT JOIN spaces s ON s.id = p.space_id AND s.user_id = p.user_id
      WHERE l.user_id = $3 AND t.deleted_at IS NULL AND (l.started_at AT TIME ZONE 'Asia/Seoul')::date BETWEEN $1 AND $2`,
    [start, end, uid]);
  const due = await pool.query(
    `SELECT t.id AS task_id, t.plan_id, t.title, t.due_date::text AS day, to_char(t.due_time, 'HH24:MI') AS due_time, t.status,
            p.title AS plan_title, s.name AS space_name, s.color AS space_color
       FROM tasks t JOIN plans p ON p.id = t.plan_id AND p.user_id = t.user_id
       LEFT JOIN spaces s ON s.id = p.space_id AND s.user_id = p.user_id
      WHERE t.user_id = $3 AND t.deleted_at IS NULL AND t.planned_start IS NULL AND t.due_date BETWEEN $1 AND $2`,
    [start, end, uid]);
  const out = Array.from({ length: days }, (_, i) => ({ date: addDays(start, i), events: [] }));
  const byDay = Object.fromEntries(out.map((d) => [d.date, d]));
  for (const r of planned.rows) byDay[r.day]?.events.push({ kind: 'plan', ...r });
  for (const r of done.rows) byDay[r.day]?.events.push({ kind: 'do', ...r });
  for (const r of due.rows) byDay[r.day]?.events.push({ kind: 'due', ...r });
  for (const d of out) {
    d.events.sort((a, b) => String(a.start_at ? new Date(a.start_at).toISOString() : 'z' + (a.due_time || ''))
      .localeCompare(String(b.start_at ? new Date(b.start_at).toISOString() : 'z' + (b.due_time || ''))));
  }
  res.json({ start, end, days: out });
}));

// ---------- 검색 (도구 막대 ⌘K) ----------
// 내 계획 제목, 할 일 제목·태그, 메모 내용에서 찾는다. 종류마다 8개까지.
router.get('/search', wrap(async (req, res) => {
  const uid = me(req);
  const q = String(req.query.q || '').trim().slice(0, 100);
  if (!q) return res.json({ q, plans: [], tasks: [], memos: [] });
  const like = '%' + q.replace(/[\\%_]/g, (ch) => '\\' + ch) + '%';
  const [plans, tasks, memos] = await Promise.all([
    pool.query(`SELECT p.id, p.title, p.start_date, p.end_date FROM plans p
                 WHERE p.user_id = $1 AND p.title ILIKE $2 ORDER BY p.start_date DESC, p.id LIMIT 8`, [uid, like]),
    pool.query(`SELECT t.id, t.plan_id, t.title, t.tags, t.status, t.due_date, p.title AS plan_title
                  FROM tasks t JOIN plans p ON p.id = t.plan_id AND p.user_id = t.user_id
                 WHERE t.user_id = $1 AND t.deleted_at IS NULL
                   AND (t.title ILIKE $2 OR EXISTS (SELECT 1 FROM unnest(t.tags) g WHERE g ILIKE $2))
                 ORDER BY t.status, t.due_date NULLS LAST, t.id LIMIT 8`, [uid, like]),
    pool.query(`SELECT m.id, m.body, m.tags, m.created_at FROM memos m
                 WHERE m.user_id = $1 AND (m.body ILIKE $2 OR EXISTS (SELECT 1 FROM unnest(m.tags) g WHERE g ILIKE $2))
                 ORDER BY m.created_at DESC LIMIT 8`, [uid, like]),
  ]);
  res.json({ q, plans: plans.rows, tasks: tasks.rows, memos: memos.rows });
}));

// ---------- 계획 한번에 지우기 (설정) ----------
// 스키마 v3 bulk_delete: 고른 계획 중 내 것만, 한 트랜잭션에서. 할 일·완료·실행 기록·수정 이력은 CASCADE로 같이 지워진다.
router.post('/plans/bulk-delete', wrap(async (req, res) => {
  const uid = me(req);
  const raw = (req.body || {}).plan_ids;
  if (!Array.isArray(raw) || !raw.length) throw new BadRequest('지울 계획을 골라 주세요.');
  if (raw.length > 200) throw new BadRequest('한 번에 200개까지 지울 수 있어요.');
  const ids = [...new Set(raw.map((v) => uuid(v, '계획')))];
  const out = await tx(async (c) => {
    const counted = await c.query(
      `SELECT count(*)::int AS n FROM tasks WHERE user_id = $1 AND plan_id = ANY($2::uuid[]) AND deleted_at IS NULL`, [uid, ids]);
    // 돌아보기 일기는 계획이 지워지면 plan_id가 비는데(SET NULL), 같은 기간에 계획 없는 일기가 이미 있으면
    // (user_id, plan_id, 기간) 고유 조건에 걸린다. 그런 일기만 먼저 지워 트랜잭션이 깨지지 않게 한다.
    await c.query(
      `DELETE FROM retrospectives r WHERE r.user_id = $1 AND r.plan_id = ANY($2::uuid[]) AND EXISTS (
         SELECT 1 FROM retrospectives o WHERE o.user_id = r.user_id AND o.id <> r.id
            AND o.period_start = r.period_start AND o.period_end = r.period_end
            AND (o.plan_id IS NULL OR (o.plan_id = ANY($2::uuid[]) AND o.id < r.id)))`, [uid, ids]);
    const del = await c.query('DELETE FROM plans WHERE user_id = $1 AND id = ANY($2::uuid[]) RETURNING id', [uid, ids]);
    return { deleted: del.rowCount, tasks: counted.rows[0].n };
  });
  res.json(out);
}));

// ---------- 메모 (스페이스 화면도 씀) ----------
const MEMO_COLS = `m.id, m.body, m.tags, m.checklist, m.linked_plan_id, m.linked_task_id, m.created_at, m.updated_at,
  (SELECT title FROM plans WHERE id = m.linked_plan_id AND user_id = m.user_id) AS linked_plan_title,
  (SELECT title FROM tasks WHERE id = m.linked_task_id AND user_id = m.user_id AND deleted_at IS NULL) AS linked_task_title,
  (SELECT plan_id FROM tasks WHERE id = m.linked_task_id AND user_id = m.user_id AND deleted_at IS NULL) AS linked_task_plan_id`;

// ---------- 스페이스 ----------
router.get('/spaces/:id', wrap(async (req, res) => {
  const uid = me(req);
  const id = uuid(req.params.id, '스페이스');
  const sp = await pool.query('SELECT id, name, color FROM spaces WHERE id = $1 AND user_id = $2', [id, uid]);
  if (!sp.rows.length) throw new BadRequest('스페이스를 찾을 수 없어요.', 404);
  const today = await seoulToday();
  const wd = new Date(today + 'T00:00:00Z').getUTCDay();
  const weekStart = addDays(today, wd === 0 ? -6 : 1 - wd);
  const plans = await pool.query(
    `SELECT ${PLAN_COLS} FROM plans p WHERE p.space_id = $1 AND p.user_id = $2
      ORDER BY p.start_date DESC, p.created_at DESC, p.id`, [id, uid]);
  const tasks = await pool.query(
    `SELECT ${TASK_COLS}, p.title AS plan_title FROM tasks t JOIN plans p ON p.id = t.plan_id AND p.user_id = t.user_id
      WHERE p.space_id = $1 AND t.user_id = $2 AND t.deleted_at IS NULL ORDER BY (t.status = 'done'), ${TASK_ORDER}`, [id, uid]);
  const week = await pool.query(
    `SELECT COALESCE(sum(l.actual_minutes), 0)::int AS m FROM execution_logs l
       JOIN tasks t ON t.id = l.task_id AND t.user_id = l.user_id
       JOIN plans p ON p.id = t.plan_id AND p.user_id = t.user_id
      WHERE p.space_id = $1 AND l.user_id = $4 AND t.deleted_at IS NULL
        AND (l.started_at AT TIME ZONE 'Asia/Seoul')::date BETWEEN $2 AND $3`,
    [id, weekStart, today, uid]);
  const logDays = await pool.query(
    `SELECT DISTINCT ((l.started_at AT TIME ZONE 'Asia/Seoul')::date)::text AS d FROM execution_logs l
       JOIN tasks t ON t.id = l.task_id AND t.user_id = l.user_id
       JOIN plans p ON p.id = t.plan_id AND p.user_id = t.user_id
      WHERE p.space_id = $1 AND l.user_id = $2 AND t.deleted_at IS NULL`, [id, uid]);
  // 연속 기록: 오늘(오늘 기록이 없으면 어제)부터 거꾸로 실행 기록이 있는 날이 이어진 수
  const set = new Set(logDays.rows.map((r) => r.d));
  let streak = 0; let d = set.has(today) ? today : addDays(today, -1);
  while (set.has(d)) { streak++; d = addDays(d, -1); }
  const memos = await pool.query(
    `SELECT ${MEMO_COLS} FROM memos m
       LEFT JOIN plans lp ON lp.id = m.linked_plan_id AND lp.user_id = m.user_id
       LEFT JOIN tasks lt ON lt.id = m.linked_task_id AND lt.user_id = m.user_id
       LEFT JOIN plans ltp ON ltp.id = lt.plan_id AND ltp.user_id = lt.user_id
      WHERE m.user_id = $3 AND ($2 = ANY(m.tags) OR lp.space_id = $1 OR ltp.space_id = $1)
      ORDER BY m.created_at DESC, m.id LIMIT 50`, [id, sp.rows[0].name, uid]);
  res.json({ ...sp.rows[0], week_start: weekStart, week_minutes: week.rows[0].m, streak, plans: plans.rows, tasks: tasks.rows, memos: memos.rows });
}));

// ---------- 메모 ----------
// 입력 한 덩어리에서 #태그, [[연결]], 체크리스트(- [ ] / - [x]) 줄을 나눈다.
function parseMemo(raw) {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  const checklist = [];
  const keep = [];
  for (const line of lines) {
    const m = line.match(/^\s*(?:[-*]\s*)?(?:\[( |x|X)\]|(☐|☑))\s+(.+)$/);
    if (m) checklist.push({ text: m[3].trim().slice(0, 200), done: m[1] ? m[1] !== ' ' : m[2] === '☑' });
    else keep.push(line);
  }
  const body = keep.join('\n').trim();
  const tagSet = [];
  for (const t of body.matchAll(/(^|\s)#([^\s#[\]]{1,30})/g)) if (!tagSet.includes(t[2])) tagSet.push(t[2]);
  // 제목 안에 ']'가 있어도 되도록 가장 가까운 ']]'(뒤에 ']'가 더 없는 것)까지를 제목으로 본다.
  const link = (body.match(/\[\[(.{1,200}?)\]\](?!\])/) || [])[1];
  return { body, tags: tagSet.slice(0, 10), checklist: checklist.slice(0, 30), link: link ? link.trim() : null };
}

// [[연결]]은 내 할 일·계획 제목에서만 찾는다
async function findLink(uid, text) {
  if (!text) return { plan: null, task: null };
  const task = await pool.query(
    `SELECT id FROM tasks WHERE user_id = $2 AND deleted_at IS NULL AND lower(title) = lower($1) ORDER BY created_at DESC LIMIT 1`, [text, uid]);
  if (task.rows.length) return { plan: null, task: task.rows[0].id };
  const plan = await pool.query(
    `SELECT id FROM plans WHERE user_id = $2 AND lower(title) = lower($1) ORDER BY created_at DESC LIMIT 1`, [text, uid]);
  if (plan.rows.length) return { plan: plan.rows[0].id, task: null };
  return { plan: null, task: null };
}

router.get('/memos', wrap(async (req, res) => {
  const uid = me(req);
  const tag = typeof req.query.tag === 'string' ? req.query.tag.trim().replace(/^#/, '').slice(0, 30) : '';
  const vals = [uid]; let where = 'WHERE m.user_id = $1';
  if (tag) { vals.push(tag); where += ' AND $2 = ANY(m.tags)'; }
  const memos = await pool.query(`SELECT ${MEMO_COLS} FROM memos m ${where} ORDER BY m.created_at DESC, m.id LIMIT 200`, vals);
  const today = await seoulToday();
  const from = addDays(today, -83);
  const heat = await pool.query(
    `SELECT d::text AS date, count(*)::int AS n FROM (
        SELECT (created_at AT TIME ZONE 'Asia/Seoul')::date AS d FROM memos WHERE user_id = $3
        UNION ALL
        SELECT (l.started_at AT TIME ZONE 'Asia/Seoul')::date FROM execution_logs l
          JOIN tasks t ON t.id = l.task_id AND t.user_id = l.user_id
         WHERE l.user_id = $3 AND t.deleted_at IS NULL
      ) x WHERE d BETWEEN $1 AND $2 GROUP BY d`, [from, today, uid]);
  const tags = await pool.query(
    `SELECT tg AS tag, count(*)::int AS n FROM memos, unnest(tags) tg WHERE user_id = $1 GROUP BY tg ORDER BY n DESC, tg LIMIT 30`, [uid]);
  const yearAgo = await pool.query(
    `SELECT ${MEMO_COLS} FROM memos m
      WHERE m.user_id = $2 AND (m.created_at AT TIME ZONE 'Asia/Seoul')::date = ($1::date - interval '1 year')::date
      ORDER BY m.created_at`, [today, uid]);
  res.json({ today, heat_from: from, heat: heat.rows, tags: tags.rows, year_ago: yearAgo.rows, memos: memos.rows, tag });
}));

async function getMemo(uid, id) {
  const { rows } = await pool.query(`SELECT ${MEMO_COLS} FROM memos m WHERE m.id = $1 AND m.user_id = $2`, [id, uid]);
  if (!rows.length) throw new BadRequest('메모를 찾을 수 없어요.', 404);
  return rows[0];
}

router.post('/memos', wrap(async (req, res) => {
  const uid = me(req);
  const raw = text((req.body || {}).body, '메모', 5000);
  const p = parseMemo(raw);
  if (!p.body && !p.checklist.length) throw new BadRequest('메모를 적어 주세요.');
  const link = await findLink(uid, p.link);
  const { rows } = await pool.query(
    `INSERT INTO memos (user_id, body, tags, checklist, linked_plan_id, linked_task_id) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [uid, p.body, p.tags, JSON.stringify(p.checklist), link.plan, link.task]);
  const memo = await getMemo(uid, rows[0].id);
  res.status(201).json({ ...memo, link_text: p.link, link_found: !!(link.plan || link.task) });
}));

// 체크리스트 한 줄 체크/해제
router.patch('/memos/:id/checklist/:idx', wrap(async (req, res) => {
  const uid = me(req);
  const id = uuid(req.params.id, '메모');
  const idx = Number(req.params.idx);
  if (!Number.isInteger(idx) || idx < 0 || idx > 100) throw new BadRequest('체크리스트 줄이 올바르지 않아요.');
  const done = !!(req.body || {}).done;
  const { rowCount } = await pool.query(
    `UPDATE memos SET checklist = jsonb_set(checklist, ARRAY[$2::text, 'done'], to_jsonb($3::boolean)), updated_at = now()
      WHERE id = $1 AND user_id = $4 AND jsonb_array_length(checklist) > $2`, [id, idx, done, uid]);
  if (!rowCount) throw new BadRequest('체크리스트 줄을 찾을 수 없어요.', 404);
  res.json(await getMemo(uid, id));
}));

router.delete('/memos/:id', wrap(async (req, res) => {
  const id = uuid(req.params.id, '메모');
  const { rowCount } = await pool.query('DELETE FROM memos WHERE id = $1 AND user_id = $2', [id, me(req)]);
  if (!rowCount) throw new BadRequest('메모를 찾을 수 없어요.', 404);
  res.status(204).end();
}));

// ---------- 내보내기 (T06-C36): 내 자료만, 비밀번호 해시·세션 제외 ----------
const EXPORT_TABLES = ['spaces', 'plans', 'plan_revisions', 'tasks', 'task_completions',
  'execution_logs', 'retrospectives', 'improvements', 'daily_moods', 'memos'];

router.get('/export', wrap(async (req, res) => {
  const uid = me(req);
  const out = { exportedAt: new Date().toISOString(), schemaVersion: 3, user: { login_id: req.user.login_id } };
  await tx(async (c) => {
    await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    out.settings = (await c.query(
      'SELECT diary_title, theme, font, font_size, updated_at FROM settings WHERE user_id = $1', [uid])).rows[0] || null;
    for (const t of EXPORT_TABLES) {
      const order = { daily_moods: 'mood_date', task_completions: 'completed_at, id' }[t] || 'created_at, id';
      out[t] = (await c.query(`SELECT * FROM ${t} WHERE user_id = $1 ORDER BY ${order}`, [uid])).rows;
    }
  });
  const stamp = (await seoulToday()).replace(/-/g, '');
  res.set('Content-Disposition', `attachment; filename="plan-do-see-${stamp}.json"`);
  res.type('application/json').send(JSON.stringify(out, null, 2));
}));

// ---------- 오류 ----------
router.use((req, res) => res.status(404).json({ error: '없는 주소예요.' }));
// eslint-disable-next-line no-unused-vars
router.use((err, req, res, next) => {
  if (err instanceof BadRequest) return res.status(err.status).json({ error: err.message });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: '요청 형식이 맞지 않아요.' });
  if (err.code === '23505') return res.status(409).json({ error: '이미 있는 값이에요.' });
  if (err.code === '23503') return res.status(400).json({ error: '연결된 기록을 찾을 수 없어요.' });
  if (err.code === '23514' || err.code === '22P02' || err.code === '22007' || err.code === '22008') {
    return res.status(400).json({ error: '입력값이 규칙에 맞지 않아요.' });
  }
  // 오류 메시지만 남긴다 (요청 본문·쿠키는 로그에 쓰지 않음)
  console.error('api error:', err.message);
  res.status(500).json({ error: '서버에서 문제가 생겼어요. 잠시 뒤에 다시 해 주세요.' });
});

module.exports = router;
