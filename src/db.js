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

const pool = new Pool({ connectionString: url, ssl, max: 5 });
pool.on('error', (err) => console.error('DB pool error:', err.message));

async function migrate() {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');
  await pool.query(sql);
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

module.exports = { pool, migrate, tx };
