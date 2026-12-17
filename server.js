'use strict';
// ENV_FILE로 다른 환경 파일을 고를 수 있다 (검증용 테스트 DB: ENV_FILE=.env.test)
require('dotenv').config({ quiet: true, path: process.env.ENV_FILE || '.env' });
const path = require('path');
const express = require('express');
const { migrate } = require('./src/db');
const api = require('./src/api');
const auth = require('./src/auth');

const PUBLIC = path.join(__dirname, 'public');
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

// 보안 헤더: 스크립트는 같은 출처 파일만 실행한다 (인라인 스크립트 금지 → XSS 방어 한 겹 더)
app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com",
      "img-src 'self' data:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'none'",
      "frame-ancestors 'none'",
      "form-action 'self'",
    ].join('; '),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
  });
  next();
});

app.use(express.json({ limit: '100kb' }));
app.get('/healthz', (req, res) => res.json({ ok: true }));

app.use(auth.sessionMiddleware());
const noStore = (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); };

// 로그인 · 가입 API, 그리고 로그인해야 쓰는 자료 API (로그인 안 했으면 401)
app.use('/auth', noStore, auth.router);
app.use('/api', noStore, auth.requireAuth, api);

// 첫 화면 = 명찰 로그인. 이미 로그인했으면 다이어리로.
app.get(['/login', '/login.html'], noStore, async (req, res, next) => {
  try {
    if (await auth.currentUser(req)) return res.redirect(302, '/');
    res.sendFile(path.join(PUBLIC, 'login.html'));
  } catch (err) { next(err); }
});
// 다이어리 화면: 로그인 안 했으면 로그인 화면으로 보낸다
app.get(['/', '/index.html'], noStore, auth.requirePage, (req, res) => res.sendFile(path.join(PUBLIC, 'index.html')));

// 나머지 정적 파일(css·js)만. index.html은 위 경로로만 열린다.
app.use(express.static(PUBLIC, { index: false }));

const port = Number(process.env.PORT) || 3000;

migrate()
  .then(() => {
    app.listen(port, () => console.log(`Plan-Do-See 다이어리: http://localhost:${port}`));
  })
  .catch((err) => {
    console.error('DB 마이그레이션 실패:', err.message);
    process.exit(1);
  });
