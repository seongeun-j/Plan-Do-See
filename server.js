'use strict';
require('dotenv').config({ quiet: true });
const path = require('path');
const express = require('express');
const { migrate } = require('./src/db');
const api = require('./src/api');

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
app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); }, api);
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

const port = Number(process.env.PORT) || 3000;

migrate()
  .then(() => {
    app.listen(port, () => console.log(`Plan-Do-See 다이어리: http://localhost:${port}`));
  })
  .catch((err) => {
    console.error('DB 마이그레이션 실패:', err.message);
    process.exit(1);
  });
