'use strict';
const fs = require('fs');
const path = require('path');
const { Pool, types } = require('pg');

// date(1082)는 서울 기준 달력 날짜이므로 JS Date로 바꾸지 않고 'YYYY-MM-DD' 문자열 그대로 쓴다.
// (Date로 바꾸면 서버 시간대에 따라 하루가 밀릴 수 있다.)
types.setTypeParser(1082, (v) => v);

function sslFor(url) {
  let host = '';
  try { host = new URL(url).hostname; } catch { return false; }
  // 로컬 DB나 Render 내부 주소(점 없는 호스트)는 SSL 없이, 외부 주소는 SSL로 접속한다.
  if (host === 'localhost' || host === '127.0.0.1' || !host.includes('.')) return false;
  return { rejectUnauthorized: false };
}

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL 환경 변수가 없습니다. .env 파일이나 Render 환경 변수에 넣어 주세요.');
  process.exit(1);
}

const pool = new Pool({ connectionString: url, ssl: sslFor(url), max: 5 });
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
