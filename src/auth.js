'use strict';
// 회원 가입 · 로그인 · 세션 · 접근 제어 (과제 7 1단계)
// - 비밀번호: bcrypt cost 12 (솔트는 bcrypt가 해시마다 새로 만든다 → 같은 비밀번호도 해시가 다르다)
// - 세션: express-session + connect-pg-simple, PostgreSQL sessions 표에 저장
// - 비밀번호·세션 원문은 로그와 응답에 남기지 않는다.
const express = require('express');
const session = require('express-session');
const PgStore = require('connect-pg-simple')(session);
const bcrypt = require('bcrypt');
const { pool, tx, finalize, OWNED_TABLES, schema } = require('./db');

const BCRYPT_COST = 12;
const SESSION_DAYS = 7;
const LOGIN_FAIL = '아이디 또는 비밀번호가 올바르지 않습니다.';
const LOGIN_ID_RE = /^[a-z0-9_]{3,30}$/;
const DEFAULT_SPACES = [['공부', '#5B7FA6', 1], ['운동', '#4E8A63', 2], ['업무', '#B57A35', 3], ['개인', '#A86A80', 4]];

// 없는 아이디로 로그인할 때도 bcrypt 비교를 한 번 해서, 응답 시간으로 아이디 존재 여부를 알 수 없게 한다.
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', BCRYPT_COST);

class AuthError extends Error {
  constructor(msg, status = 400) { super(msg); this.status = status; }
}
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---------- 세션 미들웨어 ----------
function sessionMiddleware() {
  const secret = String(process.env.SESSION_SECRET || '').trim();
  if (secret.length < 32) {
    console.error('SESSION_SECRET 환경 변수가 없거나 너무 짧습니다 (32자 이상). .env 파일이나 Render 환경 변수에 넣어 주세요.');
    process.exit(1);
  }
  const isProd = process.env.NODE_ENV === 'production' || !!process.env.RENDER;
  return session({
    store: new PgStore({ pool, schemaName: schema || 'public', tableName: 'sessions', createTableIfMissing: false, pruneSessionInterval: 15 * 60 }),
    name: 'pds.sid',
    secret,
    resave: false,
    saveUninitialized: false, // 로그인 전에는 세션·쿠키를 만들지 않는다
    cookie: { httpOnly: true, sameSite: 'lax', secure: isProd, maxAge: SESSION_DAYS * 24 * 60 * 60 * 1000 },
  });
}

const promisify = (req, method) => new Promise((resolve, reject) => req.session[method]((err) => (err ? reject(err) : resolve())));

// 세션의 userId로 사용자를 읽는다. 계정이 지워졌거나 비밀번호가 바뀐 뒤의 세션이면 null.
async function currentUser(req) {
  const uid = req.session && req.session.userId;
  if (!uid) return null;
  const { rows } = await pool.query('SELECT id, login_id, password_changed_at FROM users WHERE id = $1', [uid]);
  const u = rows[0];
  if (!u || req.session.pwdAt !== u.password_changed_at.toISOString()) {
    await promisify(req, 'destroy').catch(() => {});
    return null;
  }
  return { id: u.id, login_id: u.login_id };
}

// API: 로그인 안 했으면 401
const requireAuth = wrap(async (req, res, next) => {
  const user = await currentUser(req);
  if (!user) return res.status(401).json({ error: '로그인이 필요해요.' });
  req.user = user;
  next();
});

// 화면: 로그인 안 했으면 로그인 화면으로
const requirePage = wrap(async (req, res, next) => {
  const user = await currentUser(req);
  if (!user) return res.redirect(302, '/login');
  req.user = user;
  next();
});

// ---------- 입력 검사 ----------
function readLoginId(v) {
  if (typeof v !== 'string') throw new AuthError('아이디를 적어 주세요.');
  const id = v.trim().toLowerCase(); // 소문자로 바꿔서 저장·비교 → 대소문자만 다른 아이디는 같은 아이디
  if (!LOGIN_ID_RE.test(id)) throw new AuthError('아이디는 영문 소문자·숫자·_ 3~30자로 만들어 주세요.');
  return id;
}
function readNewPassword(pw, confirm) {
  if (typeof pw !== 'string' || pw.length < 8) throw new AuthError('비밀번호는 8자 이상이어야 해요.');
  if (Buffer.byteLength(pw, 'utf8') > 72) throw new AuthError('비밀번호가 너무 길어요 (72바이트까지).');
  if (confirm !== undefined && pw !== confirm) throw new AuthError('비밀번호 확인이 일치하지 않아요.');
  return pw;
}

// ---------- 6번 자료 옮기기 (T07-C100) ----------
// OWNER_LOGIN_ID로 지정한 아이디가 가입할 때만, 주인 없는(user_id IS NULL) 6번 자료를 그 계정으로 옮긴다.
// 배포 주소가 공개라서 '첫 가입자'에게 주면 남이 먼저 가입해 가져갈 수 있기 때문.
async function claimV2Data(c, userId) {
  const moved = {};
  for (const t of OWNED_TABLES) {
    const r = await c.query(`UPDATE ${t} SET user_id = $1 WHERE user_id IS NULL`, [userId]);
    if (r.rowCount) moved[t] = r.rowCount;
  }
  const v2 = await c.query(`SELECT to_regclass('settings_v2') IS NOT NULL AS has`);
  if (v2.rows[0].has) {
    await c.query(
      `INSERT INTO settings (user_id, diary_title, theme, font, font_size)
       SELECT $1, diary_title, CASE WHEN theme = 'fog' THEN 'paper' ELSE theme END, font, font_size FROM settings_v2 WHERE id = 1
       ON CONFLICT (user_id) DO NOTHING`, [userId]);
  }
  return moved;
}

const router = express.Router();

// 가입: 같은 아이디(소문자 기준)는 한 번만
router.post('/signup', wrap(async (req, res) => {
  const b = req.body || {};
  const loginId = readLoginId(b.login_id);
  const pw = readNewPassword(b.password, b.password_confirm);
  const hash = await bcrypt.hash(pw, BCRYPT_COST);
  const owner = String(process.env.OWNER_LOGIN_ID || '').trim().toLowerCase();

  const user = await tx(async (c) => {
    const ins = await c.query(
      `INSERT INTO users (login_id, password_hash) VALUES ($1, $2)
       ON CONFLICT (login_id) DO NOTHING RETURNING id, login_id, password_changed_at`, [loginId, hash]);
    if (!ins.rows.length) throw new AuthError('이미 있는 아이디예요. 다른 아이디를 골라 주세요.', 409);
    const u = ins.rows[0];
    if (owner && loginId === owner) {
      const moved = await claimV2Data(c, u.id);
      if (Object.keys(moved).length) console.log('6번 자료를 첫 계정으로 옮김:', JSON.stringify(moved));
    }
    await c.query('INSERT INTO settings (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING', [u.id]);
    for (const [name, color, order] of DEFAULT_SPACES) {
      await c.query(
        `INSERT INTO spaces (user_id, name, color, sort_order) VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, name) DO NOTHING`, [u.id, name, color, order]);
    }
    return u;
  });
  await finalize(pool).catch((err) => console.error('finalize 실패:', err.message));

  await promisify(req, 'regenerate');
  req.session.userId = user.id;
  req.session.pwdAt = user.password_changed_at.toISOString();
  await promisify(req, 'save');
  res.status(201).json({ login_id: user.login_id });
}));

// 로그인: 아이디가 없을 때와 비밀번호가 틀렸을 때 같은 문구·같은 상태 코드
router.post('/login', wrap(async (req, res) => {
  const b = req.body || {};
  const loginId = typeof b.login_id === 'string' ? b.login_id.trim().toLowerCase() : '';
  const pw = typeof b.password === 'string' ? b.password : '';
  const { rows } = await pool.query(
    'SELECT id, login_id, password_hash, password_changed_at FROM users WHERE login_id = $1', [loginId]);
  const u = rows[0];
  const ok = await bcrypt.compare(pw, u ? u.password_hash : DUMMY_HASH);
  if (!u || !ok) throw new AuthError(LOGIN_FAIL, 401);

  await promisify(req, 'regenerate'); // 세션 고정 공격 방지: 로그인할 때 세션 ID를 새로 받는다
  req.session.userId = u.id;
  req.session.pwdAt = u.password_changed_at.toISOString();
  await promisify(req, 'save');
  res.json({ login_id: u.login_id });
}));

// 로그아웃: 서버의 세션 행을 지운다 → 같은 쿠키로 다시 와도 401
router.post('/logout', wrap(async (req, res) => {
  if (req.session) await promisify(req, 'destroy');
  res.clearCookie('pds.sid', { path: '/' });
  res.status(204).end();
}));

router.get('/me', requireAuth, (req, res) => res.json({ login_id: req.user.login_id }));

// 비밀번호 바꾸기: 지금 세션은 남기고, 이 사용자의 다른 세션은 모두 지운다
router.post('/password', requireAuth, wrap(async (req, res) => {
  const b = req.body || {};
  const { rows } = await pool.query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
  if (!(await bcrypt.compare(typeof b.current_password === 'string' ? b.current_password : '', rows[0].password_hash))) {
    throw new AuthError('지금 비밀번호가 맞지 않아요.', 400);
  }
  const pw = readNewPassword(b.new_password, b.new_password_confirm);
  const hash = await bcrypt.hash(pw, BCRYPT_COST);
  const out = await tx(async (c) => {
    const u = await c.query(
      'UPDATE users SET password_hash = $2, password_changed_at = now() WHERE id = $1 RETURNING password_changed_at',
      [req.user.id, hash]);
    const del = await c.query(`DELETE FROM sessions WHERE sess->>'userId' = $1 AND sid <> $2`, [req.user.id, req.sessionID]);
    return { changedAt: u.rows[0].password_changed_at, signedOut: del.rowCount };
  });
  req.session.pwdAt = out.changedAt.toISOString();
  await promisify(req, 'save');
  res.json({ ok: true, other_sessions_signed_out: out.signedOut });
}));

// 계정 삭제: 확인으로 아이디를 다시 적어야 한다. 모든 자료는 ON DELETE CASCADE로 함께 지워진다.
router.delete('/account', requireAuth, wrap(async (req, res) => {
  const confirm = typeof (req.body || {}).confirm_login_id === 'string' ? req.body.confirm_login_id.trim().toLowerCase() : '';
  if (confirm !== req.user.login_id) throw new AuthError('확인용 아이디가 맞지 않아요.', 400);
  await tx(async (c) => {
    await c.query(`DELETE FROM sessions WHERE sess->>'userId' = $1`, [req.user.id]);
    await c.query('DELETE FROM users WHERE id = $1', [req.user.id]);
  });
  await promisify(req, 'destroy').catch(() => {});
  res.clearCookie('pds.sid', { path: '/' });
  res.status(204).end();
}));

// eslint-disable-next-line no-unused-vars
router.use((err, req, res, next) => {
  if (err instanceof AuthError) return res.status(err.status).json({ error: err.message });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: '요청 형식이 맞지 않아요.' });
  console.error('auth error:', err.message);
  res.status(500).json({ error: '서버에서 문제가 생겼어요. 잠시 뒤에 다시 해 주세요.' });
});

module.exports = { router, sessionMiddleware, requireAuth, requirePage, currentUser };
