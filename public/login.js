'use strict';
// 명찰 로그인 · 가입. 서버는 로그인 전에 사용자 정보를 주지 않으므로,
// 명찰 제목(다이어리 이름)은 이 기기의 localStorage에 남겨 둔 값을 쓴다. 없으면 "나의 다이어리".
const TITLE_KEY = 'pds.diaryTitle';
const $ = (id) => document.getElementById(id);
let mode = 'login';

function showTitle() {
  let title = '';
  try { title = (localStorage.getItem(TITLE_KEY) || '').trim(); } catch { /* 저장소를 못 쓰는 브라우저 */ }
  if (!title) title = '나의 다이어리';
  const cut = title.lastIndexOf(' ');
  // 마지막 단어만 파랑 (textContent로 넣어 HTML로 해석되지 않게)
  $('t1').textContent = cut > 0 ? title.slice(0, cut + 1) : '';
  $('t2').textContent = cut > 0 ? title.slice(cut + 1) : title;
}

function setMode(next) {
  mode = next;
  const su = mode === 'signup';
  $('confirm-wrap').hidden = !su;
  $('hint').hidden = !su;
  $('password_confirm').required = su;
  $('password').autocomplete = su ? 'new-password' : 'current-password';
  $('caption').textContent = su ? '새 명찰을 만들어요 · 같은 아이디는 한 번만' : '명찰을 걸면 오늘의 기록이 열려요';
  $('cta').textContent = su ? '명찰 만들기' : '명찰 걸고 들어가기';
  $('flip').textContent = su ? '이미 명찰이 있어요' : '처음이라면 명찰 만들기';
  showError('');
}

function showError(msg) {
  $('err').textContent = msg;
  $('err').hidden = !msg;
}

async function submit(ev) {
  ev.preventDefault();
  const body = { login_id: $('login_id').value, password: $('password').value };
  if (mode === 'signup') {
    body.password_confirm = $('password_confirm').value;
    if (body.password !== body.password_confirm) return showError('비밀번호 확인이 일치하지 않아요.');
  }
  $('cta').disabled = true;
  try {
    const res = await fetch(mode === 'signup' ? '/auth/signup' : '/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      credentials: 'same-origin',
    });
    if (res.ok) { location.replace('/'); return; }
    let data = null; try { data = await res.json(); } catch { /* 빈 응답 */ }
    showError((data && data.error) || '아이디 또는 비밀번호가 올바르지 않습니다.');
    $('password').value = '';
    if (mode === 'signup') $('password_confirm').value = '';
  } catch {
    showError('서버에 연결하지 못했어요. 잠시 뒤 다시 해 주세요.');
  } finally {
    $('cta').disabled = false;
  }
}

showTitle();
$('flip').addEventListener('click', () => setMode(mode === 'login' ? 'signup' : 'login'));
$('form').addEventListener('submit', submit);
