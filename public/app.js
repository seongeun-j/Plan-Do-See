'use strict';
/* Plan-Do-See 다이어리 프런트엔드 (바닐라 JS, 빌드 도구 없음)
   규칙: 사용자 입력은 textContent로만 화면에 넣는다. innerHTML은 쓰지 않는다. */

// ---------- DOM 도우미 ----------
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style') Object.assign(el.style, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked' || k === 'selected' || k === 'disabled') el[k] = !!v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  append(el, children);
  return el;
}
function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}
const SVGNS = 'http://www.w3.org/2000/svg';
function icon(d, size = 16, sw = 1.8) {
  const s = document.createElementNS(SVGNS, 'svg');
  s.setAttribute('width', size); s.setAttribute('height', size); s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', sw);
  s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round'); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(SVGNS, 'path'); p.setAttribute('d', d); s.appendChild(p);
  return s;
}
function folderIcon(color) {
  const s = document.createElementNS(SVGNS, 'svg');
  s.setAttribute('width', 18); s.setAttribute('height', 15); s.setAttribute('viewBox', '0 0 24 20'); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(SVGNS, 'path');
  p.setAttribute('d', 'M2 4a2 2 0 0 1 2-2h5l2 2h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z');
  p.setAttribute('fill', color); p.setAttribute('fill-opacity', '0.35'); p.setAttribute('stroke', color); p.setAttribute('stroke-width', '1.5');
  s.appendChild(p);
  return s;
}
const $ = (id) => document.getElementById(id);

// ---------- 서버 호출 ----------
async function api(method, path, body, headers = {}) {
  const opt = { method, headers: { ...headers } };
  if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  const res = await fetch('/api' + path, opt);
  if (res.status === 401) { location.replace('/login'); throw new Error('로그인이 필요해요.'); }
  if (res.status === 204) return null;
  let data = null;
  try { data = await res.json(); } catch { /* 빈 응답 */ }
  if (!res.ok) throw new Error((data && data.error) || `요청이 실패했어요 (${res.status})`);
  return data;
}
function newKey() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const x = [...b].map((v) => v.toString(16).padStart(2, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

// ---------- 시간 (저장은 UTC, 표시·'오늘'은 서울) ----------
const TZ = 'Asia/Seoul';
const WD = ['일', '월', '화', '수', '목', '금', '토'];
const partsFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
function seoul(iso) {
  const p = Object.fromEntries(partsFmt.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hh: Number(p.hour), mm: Number(p.minute), time: `${p.hour}:${p.minute}` };
}
const dParts = (d) => { const [y, m, dd] = d.split('-').map(Number); return { y, m, d: dd, wd: new Date(Date.UTC(y, m - 1, dd)).getUTCDay() }; };
function addDays(d, n) { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }
function mondayOf(d) { const wd = dParts(d).wd; return addDays(d, wd === 0 ? -6 : 1 - wd); }
const md = (d) => { const p = dParts(d); return `${p.m}월 ${p.d}일`; };
const mdShort = (d) => { const p = dParts(d); return `${p.m}/${p.d}`; };
const seoulISO = (d, t) => `${d}T${t}:00+09:00`;
function fmtMin(m) {
  m = Math.round(Number(m) || 0);
  const sign = m < 0 ? '−' : '';
  const a = Math.abs(m); const hh = Math.floor(a / 60); const mm = a % 60;
  if (!hh) return `${sign}${mm}분`;
  return mm ? `${sign}${hh}시간 ${mm}분` : `${sign}${hh}시간`;
}
const PRI = { high: '높음', medium: '보통', low: '낮음' };

// ---------- 상태 ----------
const state = {
  settings: null, spaces: [], today: null,
  view: 'today', dayDate: null,
  planId: null, filter: 'all', q: '', open: new Set(), flashTaskId: null,
  retroStart: null, retroPlanId: null, statKey: 'plan_count',
  calView: 'week', calStart: null, calMonth: null,
  pending: {}, // 할 일별 진행 중인 완료 요청의 Idempotency-Key
};
let ticker = null;

function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.h); toast.h = setTimeout(() => { t.hidden = true; }, 2600);
}
function fail(err) { console.error(err); toast(err.message || '문제가 생겼어요.'); }

// ---------- 설정 적용 ----------
function applySettings() {
  const s = state.settings; const root = document.documentElement;
  root.dataset.theme = s.theme; root.dataset.font = s.font; root.dataset.size = s.font_size;
  $('side-title').textContent = s.diary_title;
  $('crumb-title').textContent = s.diary_title;
  document.title = `${s.diary_title} · Plan-Do-See`;
  // 로그인 화면의 명찰 제목으로 쓴다 (서버는 로그인 전에 사용자 정보를 주지 않음)
  try { localStorage.setItem('pds.diaryTitle', s.diary_title); } catch { /* 저장소를 못 쓰는 브라우저 */ }
}

// ---------- 계정 (로그인 · 세션) ----------
async function authCall(method, path, body) {
  const res = await fetch('/auth' + path, {
    method, credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  let data = null; try { data = await res.json(); } catch { /* 빈 응답 */ }
  if (!res.ok) throw new Error((data && data.error) || `요청이 실패했어요 (${res.status})`);
  return data;
}
async function logout() {
  try { await authCall('POST', '/logout'); } catch { /* 이미 풀린 세션 */ }
  location.replace('/login');
}

// ---------- 사이드바 ----------
const NAV = [
  ['today', '오늘', 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M2 12h2M20 12h2', null],
  ['week', '캘린더', 'M4 6h16v14H4zM4 10h16M9 3v4M15 3v4', null],
  ['plan', '계획 · 할 일', 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01', 'plans'],
  ['diary', '돌아보기', 'M5 4h11l3 3v13H5zM9 10h6M9 14h6', null],
  ['notes', '메모', 'M4 4h16v12l-4 4H4zM8 9h8M8 13h5', 'memos'],
];
const CRUMB = { today: '오늘', week: '캘린더', plan: '계획 · 할 일', diary: '돌아보기', notes: '메모', settings: '설정', help: '사용법' };
const SEARCH_ICON = 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-3.5-3.5';
function renderSide() {
  const t = dParts(state.today);
  $('side-date').textContent = `${t.m}월 ${t.d}일 ${WD[t.wd]}요일`;
  const nav = $('nav'); nav.replaceChildren();
  for (const [id, label, d, countKey] of NAV) {
    const n = countKey && state.counts ? state.counts[countKey] : '';
    nav.appendChild(h('button', { type: 'button', class: 'nav-btn', 'aria-current': state.view === id ? 'page' : null, onClick: () => go(id) },
      icon(d), h('span', null, label), h('span', { class: 'nav-count' }, n || '')));
  }
  // 폰 폭: 아래에 떠 있는 둥근 탭바(아이콘 5개, 선택 탭은 연한 빨강 배경) + 따로 떠 있는 검색 버튼
  const tabs = [['today', '오늘'], ['week', '캘린더'], ['plan', '계획'], ['diary', '돌아보기'], ['notes', '메모']];
  $('tabbar').replaceChildren(
    h('div', { class: 'tabbar-pill' }, tabs.map(([id, label]) => {
      const d = NAV.find((n) => n[0] === id)[2];
      return h('button', { type: 'button', class: 'tab-btn', 'aria-current': state.view === id ? 'page' : null, onClick: () => go(id) }, icon(d, 18), h('span', null, label));
    })),
    h('button', { type: 'button', class: 'tab-search', 'aria-label': '검색하거나 이동하기', onClick: openPalette }, icon(SEARCH_ICON, 18)));
  const sp = $('spaces'); sp.replaceChildren();
  for (const s of state.spaces) {
    const on = state.view === 'space' && state.spaceId === s.id;
    sp.appendChild(h('button', { type: 'button', class: 'space-btn', 'aria-current': on ? 'page' : null, title: `${s.name} · 남은 할 일 ${s.open_tasks}개`,
      onClick: () => go('space', { spaceId: s.id }) },
    folderIcon(s.color), h('span', null, s.name), h('span', { class: 'nav-count' }, s.open_tasks)));
  }
  const loginId = (state.user && state.user.login_id) || '';
  $('acct-id').textContent = loginId;
  $('acct-ini').textContent = loginId.slice(0, 1).toUpperCase();
  const spc = state.spaces.find((x) => x.id === state.spaceId);
  $('crumb-view').textContent = state.view === 'space' ? `스페이스 · ${spc ? spc.name : ''}` : (CRUMB[state.view] || '');
}
async function refreshSpaces() {
  const b = await api('GET', '/bootstrap');
  state.spaces = b.spaces; state.today = b.today; state.counts = b.counts; renderSide();
}

function setMenu(open) {
  document.querySelector('.side').classList.toggle('open', open);
  $('btn-menu').setAttribute('aria-expanded', String(open));
  $('btn-menu').setAttribute('aria-label', open ? '메뉴 닫기' : '메뉴 열기');
}
function go(view, extra = {}) {
  setMenu(false);
  Object.assign(state, { view }, extra);
  render();
}

async function render() {
  clearInterval(ticker); ticker = null;
  renderSide();
  const main = $('main');
  const fixed = state.view === 'today' || state.view === 'notes';
  main.classList.toggle('fixed', fixed);
  const view = $('view');
  view.setAttribute('aria-busy', 'true');
  try {
    let node;
    if (state.view === 'today') node = await viewToday();
    else if (state.view === 'week') node = await viewCalendar();
    else if (state.view === 'plan') node = await viewPlan();
    else if (state.view === 'diary') node = await viewDiary();
    else if (state.view === 'notes') node = await viewNotes();
    else if (state.view === 'space') node = await viewSpace();
    else if (state.view === 'help') node = viewHelp();
    else node = await viewSettings();
    view.replaceChildren(node);
    view.removeAttribute('aria-busy');
    if (!fixed) main.scrollTop = 0;
    if (state.flashTaskId) flashTask();
  } catch (err) {
    view.replaceChildren(h('div', { class: 'empty' }, '화면을 불러오지 못했어요. ', err.message));
  }
}

// ---------- 대화상자 (폼) ----------
// 시각 칸: 브라우저 시각 입력은 한국어에서 '오전/오후'부터 골라야 해서 숫자만 치면 비어 버린다.
// 그래서 글자 칸으로 받고 9:30, 0930, 930, 21시 30분, 오후 9:30, 9:30pm 같은 꼴을 HH:MM으로 바꾼다.
function parseTime(raw) {
  let s = String(raw || '').trim().toLowerCase().replace(/\s+/g, '');
  if (!s) return '';
  let pm = null;
  if (/^(오후|pm|p)|(오후|pm|p)$/.test(s)) pm = true;
  else if (/^(오전|am|a)|(오전|am|a)$/.test(s)) pm = false;
  s = s.replace(/오후|오전|pm|am|p|a/g, '').replace(/분$/, '');
  let m = s.match(/^(\d{1,2})[:.시](\d{1,2})?(?::\d{2})?$/) || s.match(/^(\d{1,2})$/);
  let hh; let mm;
  if (m) { hh = Number(m[1]); mm = Number(m[2] || 0); }
  else if ((m = s.match(/^(\d{3,4})$/))) { hh = Number(s.slice(0, -2)); mm = Number(s.slice(-2)); }
  else return null;
  if (pm === true && hh < 12) hh += 12;
  if (pm === false && hh === 12) hh = 0;
  if (hh > 23 || mm > 59) return null;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}
function field(f) {
  const id = 'f-' + f.name;
  let input;
  if (f.type === 'textarea') input = h('textarea', { id, name: f.name, maxlength: f.max, required: f.required, placeholder: f.placeholder, rows: 3 });
  else if (f.type === 'select') {
    input = h('select', { id, name: f.name, required: f.required },
      f.options.map(([v, l]) => h('option', { value: v, selected: String(v) === String(f.value ?? '') }, l)));
  } else if (f.type === 'time') {
    input = h('input', { id, name: f.name, type: 'text', 'data-time': '1', required: f.required, maxlength: 12, autocomplete: 'off',
      placeholder: f.placeholder || '예: 9:30, 21:30' });
    input.addEventListener('blur', () => { const t = parseTime(input.value); if (t) input.value = t; });
  } else {
    input = h('input', { id, name: f.name, type: f.type || 'text', maxlength: f.max, required: f.required, min: f.min, step: f.step, placeholder: f.placeholder, inputmode: f.inputmode });
  }
  if (f.type !== 'select' && f.value !== undefined && f.value !== null) input.value = f.value;
  return h('div', { class: 'field' }, h('label', { for: id }, f.label), input, f.help ? h('div', { class: 'help' }, f.help) : null);
}
function openForm({ title, fields, submit = '저장', onSubmit, extra }) {
  const dlg = $('dlg');
  const err = h('div', { class: 'dlg-err', role: 'alert' });
  const body = fields.map((f) => (Array.isArray(f) ? h('div', { class: 'field-row' }, f.map(field)) : field(f)));
  const btn = h('button', { type: 'submit', class: 'btn-dark' }, submit);
  const form = h('form', { class: 'dlg', method: 'dialog', novalidate: true },
    h('h2', null, title), extra || null, body, err,
    h('div', { class: 'dlg-acts' }, h('button', { type: 'button', class: 'btn-line', onClick: () => dlg.close() }, '닫기'), btn));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.textContent = '';
    const values = Object.fromEntries(new FormData(form).entries());
    for (const inp of form.querySelectorAll('[data-time]')) {
      const t = parseTime(inp.value);
      if (t === null) { err.textContent = `'${inp.value}'는 시각으로 읽을 수 없어요. 9:30이나 21:30처럼 적어 주세요.`; inp.focus(); return; }
      inp.value = t; values[inp.name] = t;
    }
    btn.disabled = true;
    try { await onSubmit(values); dlg.close(); } catch (ex) { err.textContent = ex.message; } finally { btn.disabled = false; }
  });
  dlg.replaceChildren(form);
  dlg.showModal();
  const first = form.querySelector('input, textarea, select'); if (first) first.focus();
}
const toMinutes = (hh, mm) => {
  const a = hh === '' || hh === undefined ? 0 : Number(hh); const b = mm === '' || mm === undefined ? 0 : Number(mm);
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0) throw new Error('예상 시간은 0 이상의 정수로 적어 주세요.');
  return a * 60 + b;
};
const spaceOptions = () => [['', '없음'], ...state.spaces.map((s) => [s.id, s.name])];

function planForm(plan, preset = {}) {
  const est = plan ? plan.estimated_minutes : 0;
  openForm({
    title: plan ? '계획 고치기' : '새 계획 세우기',
    extra: plan ? h('p', { class: 'small mute', style: { margin: 0 } }, '고쳐도 처음 세운 계획은 "이 계획이 걸어온 길"에 그대로 남아요.') : null,
    fields: [
      { name: 'title', label: '계획 제목', max: 100, required: true, value: plan?.title, placeholder: '지금 실제로 하고 있는 일 하나' },
      [{ name: 'start_date', label: '시작', type: 'date', required: true, value: plan?.start_date || state.today },
        { name: 'end_date', label: '끝', type: 'date', required: true, value: plan?.end_date || addDays(state.today, 13) }],
      [{ name: 'priority', label: '우선순위', type: 'select', value: plan?.priority || 'medium', options: [['high', '높음'], ['medium', '보통'], ['low', '낮음']] },
        { name: 'space_id', label: '스페이스', type: 'select', value: plan?.space_id || preset.space_id || '', options: spaceOptions() }],
      { name: 'success_criteria', label: '이렇게 되면 성공', type: 'textarea', max: 1000, required: true, value: plan?.success_criteria, placeholder: '기간이 끝났을 때 무엇이 되어 있으면 성공인가요?' },
      [{ name: 'est_h', label: '예상 시간 (시간)', type: 'number', min: 0, step: 1, value: Math.floor(est / 60), inputmode: 'numeric' },
        { name: 'est_m', label: '(분)', type: 'number', min: 0, step: 1, value: est % 60, inputmode: 'numeric' }],
    ],
    submit: plan ? '고친 내용 저장' : '계획 저장',
    onSubmit: async (v) => {
      const body = { title: v.title, start_date: v.start_date, end_date: v.end_date, priority: v.priority, space_id: v.space_id || null,
        success_criteria: v.success_criteria, estimated_minutes: toMinutes(v.est_h, v.est_m) };
      if (plan) {
        const r = await api('PATCH', `/plans/${plan.id}`, body);
        toast(r.revision ? `고쳤어요 · ${r.revision.revision_no}번째 기록으로 남겼어요` : '바뀐 내용이 없어요');
      } else {
        const p = await api('POST', '/plans', body);
        state.planId = p.id; toast('계획을 세웠어요');
      }
      await refreshSpaces();
      go('plan');
    },
  });
}

async function taskForm(task, planId) {
  const plans = await api('GET', '/plans');
  if (!plans.length) { toast('먼저 계획을 하나 세워 주세요'); return planForm(); }
  const est = task ? task.estimated_minutes : 0;
  const ps = task && task.planned_start ? seoul(task.planned_start) : null;
  const fields = [
    { name: 'title', label: '할 일', max: 200, required: true, value: task?.title },
    task ? null : { name: 'plan_id', label: '어느 계획의 할 일인가요', type: 'select', value: planId || state.planId || plans[0].id, options: plans.map((p) => [p.id, p.title]) },
    [{ name: 'due_date', label: '마감일', type: 'date', value: task ? task.due_date : (state.view === 'today' ? state.dayDate : '') },
      { name: 'due_time', label: '마감 시각 (선택)', type: 'time', value: task?.due_time || '' }],
    [{ name: 'priority', label: '우선순위', type: 'select', value: task?.priority || 'medium', options: [['high', '높음'], ['medium', '보통'], ['low', '낮음']] },
      { name: 'tags', label: '태그', value: task ? task.tags.join(', ') : '', placeholder: '공부, 복습', help: '쉼표로 나눠 적어요. # 없이' }],
    [{ name: 'est_h', label: '예상 시간 (시간)', type: 'number', min: 0, step: 1, value: Math.floor(est / 60) },
      { name: 'est_m', label: '(분)', type: 'number', min: 0, step: 1, value: est % 60 }],
    [{ name: 'ps_date', label: '타임라인에 올릴 날 (선택)', type: 'date', value: ps ? ps.date : '' },
      { name: 'ps_time', label: '시작 시각', type: 'time', value: ps ? ps.time : '' }],
  ].filter(Boolean);
  openForm({
    title: task ? '할 일 고치기' : '할 일 추가',
    fields,
    submit: task ? '고친 내용 저장' : '추가',
    onSubmit: async (v) => {
      if ((v.ps_date && !v.ps_time) || (!v.ps_date && v.ps_time)) throw new Error('타임라인에 올리려면 날과 시작 시각을 둘 다 적어 주세요.');
      const body = { title: v.title, due_date: v.due_date || null, due_time: v.due_time || null, priority: v.priority, tags: v.tags,
        estimated_minutes: toMinutes(v.est_h, v.est_m), planned_start: v.ps_date ? seoulISO(v.ps_date, v.ps_time) : null };
      if (task) { await api('PATCH', `/tasks/${task.id}`, body); toast('할 일을 고쳤어요'); }
      else { await api('POST', `/plans/${v.plan_id}/tasks`, body); state.planId = v.plan_id; toast('할 일을 추가했어요'); }
      await refreshSpaces();
      render();
    },
  });
}

async function logForm(taskId, log = null) {
  let opts = [];
  if (!taskId && !log) {
    const plans = await api('GET', '/plans');
    for (const p of plans) {
      const r = await api('GET', `/plans/${p.id}/tasks`);
      opts.push(...r.tasks.map((t) => [t.id, `${t.title} · ${p.title}`]));
    }
    if (!opts.length) { toast('먼저 할 일을 하나 만들어 주세요'); return taskForm(); }
  }
  const d = state.view === 'today' && state.dayDate ? state.dayDate : state.today;
  let defStart = ''; let defEnd = '';
  if (log) {
    defStart = seoul(log.started_at).time; defEnd = log.ended_at ? seoul(log.ended_at).time : '';
  } else if (d === state.today) {
    const now = seoul(new Date().toISOString()).time;
    const [hh, mm] = now.split(':').map(Number);
    defEnd = now; defStart = `${String(Math.max(0, hh - 1)).padStart(2, '0')}:${String(hh >= 1 ? mm : 0).padStart(2, '0')}`;
  }
  openForm({
    title: log ? '한 것 고치기' : '오늘 한 것 적기',
    extra: h('p', { class: 'small mute', style: { margin: 0 } }, '실제로 한 시간을 따로 남겨요. 원래 계획 값은 바뀌지 않아요.'),
    fields: [
      taskId || log ? null : { name: 'task_id', label: '어떤 할 일을 했나요', type: 'select', options: opts },
      { name: 'date', label: '날짜', type: 'date', required: true, value: log ? seoul(log.started_at).date : d },
      [{ name: 'start', label: '시작 시각', type: 'time', required: true, value: defStart }, { name: 'end', label: '끝난 시각', type: 'time', required: !log || !!log.ended_at, value: defEnd,
        placeholder: log && !log.ended_at ? '비워 두면 계속 하는 중' : undefined }],
      { name: 'blocked_reason', label: '막혔던 점 (선택)', type: 'textarea', max: 500, placeholder: '막힌 데가 있었다면 적어 두세요', value: log?.blocked_reason || '' },
    ].filter(Boolean),
    submit: log ? '고친 내용 저장' : '기록 남기기',
    onSubmit: async (v) => {
      if (log) {
        if (!v.start || (log.ended_at && !v.end)) throw new Error('시작 시각과 끝난 시각을 적어 주세요.');
        const body = { started_at: seoulISO(v.date, v.start), blocked_reason: v.blocked_reason || null };
        if (v.end) body.ended_at = seoulISO(v.end < v.start ? addDays(v.date, 1) : v.date, v.end);
        await api('PATCH', `/logs/${log.id}`, body);
        toast('기록을 고쳤어요');
        render();
        return;
      }
      if (!v.start || !v.end) throw new Error('시작 시각과 끝난 시각을 적어 주세요.');
      const endDate = v.end < v.start ? addDays(v.date, 1) : v.date; // 자정을 넘긴 기록
      await api('POST', `/tasks/${taskId || v.task_id}/logs`, {
        started_at: seoulISO(v.date, v.start), ended_at: seoulISO(endDate, v.end), blocked_reason: v.blocked_reason || null,
      });
      toast('기록을 남겼어요');
      render();
    },
  });
}

function blockedForm(log) {
  openForm({
    title: '막혔어요',
    extra: h('p', { class: 'small mute', style: { margin: 0 } }, `'${log.task_title}' 기록을 여기서 끝내고, 막힌 이유를 같이 남겨요.`),
    fields: [{ name: 'reason', label: '어디서 막혔나요', type: 'textarea', max: 500, required: true }],
    submit: '남기고 끝내기',
    onSubmit: async (v) => {
      if (!v.reason.trim()) throw new Error('막힌 이유를 한 줄이라도 적어 주세요.');
      await api('POST', `/logs/${log.id}/end`, { blocked_reason: v.reason });
      toast('막힌 이유와 함께 기록을 끝냈어요');
      render();
    },
  });
}

function newRecordMenu() {
  const dlg = $('dlg');
  const pick = (fn) => () => { dlg.close(); fn(); };
  dlg.replaceChildren(h('div', { class: 'dlg' },
    h('h2', null, '무엇을 남길까요?'),
    h('button', { type: 'button', class: 'btn-dark', onClick: pick(() => logForm()) }, '오늘 한 것 적기'),
    h('button', { type: 'button', class: 'btn-acc', onClick: pick(() => taskForm()) }, '할 일 추가'),
    h('button', { type: 'button', class: 'btn-line', onClick: pick(() => go('notes', { focusMemo: true })) }, '메모 남기기'),
    h('button', { type: 'button', class: 'btn-line', onClick: pick(() => planForm()) }, '새 계획 세우기'),
    h('div', { class: 'dlg-acts' }, h('button', { type: 'button', class: 'btn-text', onClick: () => dlg.close() }, '닫기'))));
  dlg.showModal();
}

// ---------- 완료 / 완료 취소 (멱등) ----------
async function toggleTask(task) {
  try {
    if (task.status === 'done' && !state.pending[task.id]) {
      await api('POST', `/tasks/${task.id}/undo`);
      toast('다시 진행 중으로 돌렸어요');
    } else {
      // 같은 할 일에 대한 요청이 끝나기 전까지는 같은 키를 다시 보낸다 → 서버가 한 건만 남긴다.
      const key = state.pending[task.id] || (state.pending[task.id] = newKey());
      try {
        const r = await api('POST', `/tasks/${task.id}/complete`, undefined, { 'Idempotency-Key': key });
        if (!r.duplicate) toast('완료했어요');
      } finally { delete state.pending[task.id]; }
    }
    await refreshSpaces();
    render();
  } catch (err) { fail(err); }
}
function checkBtn(task) {
  const done = task.status === 'done';
  return h('button', {
    type: 'button', class: `check p-${task.priority || 'medium'}${done ? ' on' : ''}`,
    'aria-label': done ? `'${task.title}' 완료 취소` : `'${task.title}' 완료 표시`, 'aria-pressed': done ? 'true' : 'false',
    onClick: () => toggleTask(task),
  }, done ? '✓' : '');
}

// ---------- 오늘 ----------
// 타임라인은 07시부터 그리되, 그날 더 이른 계획·기록이 있으면 그 시각부터 그린다.
const HOUR_PX = 36; const DEFAULT_START_H = 7; const END_H = 24;
function blockPos(startIso, minutesLen, dayDate, startH) {
  const s = seoul(startIso);
  let top = s.date < dayDate ? 0 : (s.hh - startH + s.mm / 60) * HOUR_PX;
  top = Math.max(0, Math.min(top, (END_H - startH) * HOUR_PX - HOUR_PX));
  const hgt = Math.max((minutesLen / 60) * HOUR_PX, HOUR_PX * 0.75);
  return { top, height: Math.min(hgt, (END_H - startH) * HOUR_PX - top) };
}
// 겹치는 블록은 나란히 놓는다 (겹친 묶음 안에서 칸을 나눔).
function layoutLanes(items) {
  items.sort((a, b) => a.top - b.top);
  let group = []; let groupEnd = -1;
  const flush = () => { const n = Math.max(...group.map((g) => g.lane)) + 1; for (const g of group) g.lanes = n; group = []; };
  for (const it of items) {
    if (group.length && it.top >= groupEnd) flush();
    const used = new Set(group.filter((g) => g.top + g.height > it.top).map((g) => g.lane));
    let lane = 0; while (used.has(lane)) lane++;
    it.lane = lane; group.push(it); groupEnd = Math.max(groupEnd, it.top + it.height);
  }
  if (group.length) flush();
  for (const it of items) {
    Object.assign(it.el.style, { top: it.top + 'px', height: it.height + 'px' });
    if (it.lanes > 1) Object.assign(it.el.style, { left: `calc(${(100 / it.lanes) * it.lane}% + 2px)`, right: 'auto', width: `calc(${100 / it.lanes}% - 4px)` });
  }
}

// 태그 칩: 스페이스 색 글씨 + 같은 색 12% 배경. 스페이스가 없으면 첫 태그를 회색으로.
function tagChip(t) {
  if (t.space_name && /^#[0-9a-f]{6}$/i.test(t.space_color || '')) {
    return h('span', { class: 'tchip', style: { color: t.space_color, background: t.space_color + '1F' } }, t.space_name);
  }
  const g = t.tags && t.tags[0];
  if (!g) return null;
  const c = tagColor(g);
  return /^#/.test(c) ? h('span', { class: 'tchip', style: { color: c, background: c + '1F' } }, g)
    : h('span', { class: 'tchip', style: { color: 'var(--mute)', background: 'var(--side)' } }, g);
}

// ---------- 빠른 추가: '내일 3시 스키마 설계 #업무' ----------
// 날짜(오늘·내일·모레·요일·12/20·12월 20일), 시각(3시·3시 반·오후 3시 20분·15:00), #태그를 알아듣고 나머지를 제목으로 쓴다.
// 시각만 있으면 그날 타임라인에, 날짜만 있으면 그날 마감으로 넣는다.
// '3시'처럼 오전·오후 없이 1~7시를 쓰면 오후로 읽는다 (낮 계획이 대부분이라서). 입력칸 아래에 읽은 결과를 미리 보여 준다.
function parseQuick(raw, baseDate) {
  let s = ` ${String(raw || '').replace(/\s+/g, ' ').trim()} `;
  const out = { title: '', date: null, time: null, tags: [] };
  s = s.replace(/\s#([^\s#,]{1,30})/g, (_, g) => { if (!out.tags.includes(g)) out.tags.push(g); return ' '; });
  const take = (re, fn) => { const m = s.match(re); if (m) { fn(m); s = s.replace(m[0], ' '); return true; } return false; };
  const wdIdx = { 일: 0, 월: 1, 화: 2, 수: 3, 목: 4, 금: 5, 토: 6 };
  take(/\s(오늘|내일|모레|글피)\s/, (m) => { out.date = addDays(baseDate, { 오늘: 0, 내일: 1, 모레: 2, 글피: 3 }[m[1]]); })
    || take(/\s(다음\s?주\s)?([월화수목금토일])요일\s/, (m) => {
      const cur = dParts(baseDate).wd; const want = wdIdx[m[2]];
      let diff = (want - cur + 7) % 7;
      if (m[1]) diff = (want === 0 ? 7 : want) - (cur === 0 ? 7 : cur) + 7;
      out.date = addDays(baseDate, diff);
    })
    || take(/\s(?:(\d{4})[-./])?(\d{1,2})(?:[/.]|월\s?)(\d{1,2})일?\s/, (m) => {
      const y = m[1] ? Number(m[1]) : dParts(baseDate).y; const mo = Number(m[2]); const d = Number(m[3]);
      if (mo < 1 || mo > 12 || d < 1 || d > 31) return;
      let iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      if (!m[1] && iso < baseDate) iso = `${y + 1}${iso.slice(4)}`; // 지난 날짜면 내년
      if (addDays(iso, 0) === iso) out.date = iso;
    });
  take(/\s(오전|오후|아침|저녁|밤)?\s?(\d{1,2})시(?:\s?(반|(\d{1,2})분))?\s/, (m) => {
    let hh = Number(m[2]); const mm = m[3] === '반' ? 30 : Number(m[4] || 0);
    const pm = m[1] === '오후' || m[1] === '저녁' || m[1] === '밤'; const am = m[1] === '오전' || m[1] === '아침';
    if (pm && hh < 12) hh += 12; else if (am && hh === 12) hh = 0; else if (!m[1] && hh >= 1 && hh <= 7) hh += 12;
    if (hh <= 23 && mm <= 59) out.time = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  }) || take(/\s(\d{1,2}):(\d{2})\s/, (m) => {
    const hh = Number(m[1]); const mm = Number(m[2]);
    if (hh <= 23 && mm <= 59) out.time = `${String(hh).padStart(2, '0')}:${m[2]}`;
  });
  out.title = s.replace(/\s+/g, ' ').trim();
  if (out.time && !out.date) out.date = baseDate;
  return out;
}

function quickAdd(plans, day, onDone) {
  const active = plans.filter((p) => p.end_date >= day);
  const list = active.length ? active : plans;
  let saved = null; try { saved = localStorage.getItem('pds.quickPlan'); } catch { /* 무시 */ }
  const sel = h('select', { 'aria-label': '넣을 계획' },
    list.length ? list.map((p) => h('option', { value: p.id, selected: p.id === saved }, p.title)) : h('option', { value: '' }, '계획 없음'));
  const input = h('input', { type: 'text', 'aria-label': '빠른 추가', maxlength: 240, placeholder: '새 할 일 — 예: 내일 3시 스키마 설계 #업무', autocomplete: 'off' });
  const hint = h('div', { class: 'quick-hint', 'aria-live': 'polite' });
  const preview = () => {
    if (!input.value.trim()) { hint.textContent = ''; return; }
    const q = parseQuick(input.value, day);
    const bits = [];
    if (q.date) bits.push(`${q.date === state.today ? '오늘' : mdShort(q.date)}${q.time ? ' ' + q.time + ' 타임라인' : ' 마감'}`);
    if (q.tags.length) bits.push(q.tags.map((g) => '#' + g).join(' '));
    hint.textContent = q.title ? `'${q.title}'${bits.length ? ' · ' + bits.join(' · ') : ''} · Enter로 추가` : '할 일 제목도 적어 주세요';
  };
  input.addEventListener('input', preview);
  input.addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    const q = parseQuick(input.value, day);
    try {
      if (!sel.value) { toast('먼저 계획을 하나 세워 주세요'); return planForm(); }
      if (!q.title) throw new Error('할 일 제목을 적어 주세요.');
      input.disabled = true;
      await api('POST', `/plans/${sel.value}/tasks`, {
        title: q.title, priority: 'medium', tags: q.tags.join(', '), estimated_minutes: 0,
        due_date: q.date, due_time: null, planned_start: q.time ? seoulISO(q.date, q.time) : null,
      });
      try { localStorage.setItem('pds.quickPlan', sel.value); } catch { /* 무시 */ }
      toast('할 일을 추가했어요');
      await refreshSpaces();
      onDone();
    } catch (err) { input.disabled = false; fail(err); }
  });
  return [h('label', { class: 'quick' }, h('span', { class: 'plus', 'aria-hidden': 'true' }, '+'), input, sel), hint];
}

function greeting() {
  const hh = seoul(new Date().toISOString()).hh;
  if (hh < 5) return '늦은 밤이에요'; if (hh < 12) return '좋은 아침이에요'; if (hh < 18) return '좋은 오후예요'; return '좋은 저녁이에요';
}

async function viewToday() {
  if (!state.dayDate) state.dayDate = state.today;
  const day = state.dayDate;
  const [data, plans] = await Promise.all([api('GET', `/today?date=${day}`), api('GET', '/plans')]);
  const p = dParts(day);
  const isToday = day === state.today;
  const todays = data.tasks;
  const doneN = todays.filter((t) => t.status === 'done').length;

  const mon = mondayOf(day);
  const strip = h('div', { class: 'week-strip', role: 'group', 'aria-label': '이번 주 날짜' },
    Array.from({ length: 7 }, (_, i) => {
      const d = addDays(mon, i); const dp = dParts(d);
      return h('button', { type: 'button', class: `week-day${d === state.today ? ' is-today' : ''}`, 'aria-current': d === day ? 'date' : null, 'aria-label': md(d), onClick: () => { state.dayDate = d; render(); } },
        h('div', { class: 'n' }, dp.d), h('div', { class: 'w' }, WD[dp.wd]));
    }));

  // 타임라인: 왼쪽 계획(점선), 오른쪽 실제로 한 것(채운 블록)
  const earliest = [
    ...todays.filter((t) => t.planned_start && seoul(t.planned_start).date === day).map((t) => seoul(t.planned_start).hh),
    ...data.logs.filter((l) => seoul(l.started_at).date === day).map((l) => seoul(l.started_at).hh),
  ];
  const START_H = Math.min(DEFAULT_START_H, ...earliest);
  const totalH = (END_H - START_H) * HOUR_PX;
  const hours = h('div', { class: 'tl-hours', style: { height: totalH + 'px' } },
    Array.from({ length: END_H - START_H + 1 }, (_, i) => h('div', { style: { top: Math.max(0, i * HOUR_PX - 6) + 'px' } }, `${String(START_H + i).padStart(2, '0')}:00`)));
  const planCol = h('div', { class: 'tl-col', style: { height: totalH + 'px' }, 'aria-label': '계획' });
  const planBlocks = []; const doBlocks = [];
  for (const t of todays) {
    if (!t.planned_start || seoul(t.planned_start).date !== day) continue;
    const s = seoul(t.planned_start);
    const end = seoul(new Date(new Date(t.planned_start).getTime() + t.estimated_minutes * 60000).toISOString());
    const el = h('div', { class: 'blk plan', style: { borderColor: t.space_color || undefined } },
      h('div', { class: 't one' }, t.title), h('div', { class: 's one' }, `${s.time} – ${end.time}`));
    planCol.appendChild(el); planBlocks.push({ el, ...blockPos(t.planned_start, t.estimated_minutes, day, START_H) });
  }
  const doCol = h('div', { class: 'tl-col', style: { height: totalH + 'px' }, 'aria-label': '실제로 한 것' });
  const now = Date.now();
  for (const l of data.logs) {
    const endMs = l.ended_at ? new Date(l.ended_at).getTime() : now;
    const mins = (endMs - new Date(l.started_at).getTime()) / 60000;
    const el = h('div', { class: 'blk do', style: { background: l.space_color || undefined }, title: `${l.task_title} · ${seoul(l.started_at).time}${l.blocked_reason ? ' · 막힘: ' + l.blocked_reason : ''}` },
      h('div', { class: 't one' }, l.task_title, l.ended_at ? '' : ' · 하는 중'),
      h('div', { class: 's one' }, `${seoul(l.started_at).time} – ${l.ended_at ? seoul(l.ended_at).time : '지금'}`, l.blocked_reason ? ' · 막힘' : ''));
    doCol.appendChild(el); doBlocks.push({ el, ...blockPos(l.started_at, mins, day, START_H) });
  }
  layoutLanes(planBlocks); layoutLanes(doBlocks);
  const nowS = seoul(new Date().toISOString());
  if (isToday && nowS.hh >= START_H) {
    doCol.appendChild(h('div', { class: 'tl-line', style: { top: ((nowS.hh - START_H + nowS.mm / 60) * HOUR_PX) + 'px' } }));
  }
  const tlBody = h('div', { class: 'tl-body scr' }, hours, planCol, doCol);

  // 요약 카드 4개 (누르면 해당 화면)
  const nowT = seoul(new Date().toISOString()).time;
  const sched = todays.filter((t) => t.planned_start && seoul(t.planned_start).date === day)
    .sort((a, b) => a.planned_start.localeCompare(b.planned_start));
  const nextSched = (isToday ? sched.find((t) => t.status === 'open' && seoul(t.planned_start).time >= nowT) : null) || sched.find((t) => t.status === 'open');
  const important = todays.filter((t) => t.priority === 'high' && t.status === 'open');
  const lateN = todays.filter((t) => t.is_late).length;
  const imp0 = important[0];
  const sumCards = [
    { label: '일정', c: '#2F6FDB', d: 'M4 6h16v14H4zM4 10h16M9 3v4M15 3v4', n: String(sched.length),
      sub: nextSched ? `다음: ${nextSched.title} ${seoul(nextSched.planned_start).time}` : sched.length ? '모두 지나갔어요' : '타임라인이 비어 있어요',
      go: () => go('week', { calView: 'week', calStart: mondayOf(day) }) },
    { label: '중요', c: 'var(--hot)', d: 'M12 3l9 16H3zM12 10v4M12 17v.5', n: String(important.length),
      sub: imp0 ? `${imp0.title}${imp0.due_time ? ' ' + imp0.due_time + ' 마감' : imp0.is_late ? ' · 지났어요' : ''}` : '우선순위 높은 일이 없어요',
      go: () => (imp0 ? goTask(imp0.plan_id, imp0.id) : go('plan')) },
    { label: '할 일', c: 'var(--mute)', d: 'M9 11l3 3 8-8M20 12v7H4V5h11', n: String(todays.length),
      sub: `${isToday ? '오늘' : mdShort(day)} ${todays.length - lateN} · 지연 ${lateN}`, go: () => go('plan') },
    { label: '연속', c: '#2E8B57', d: 'M12 3c3 4 5 6 5 10a5 5 0 0 1-10 0c0-2 1-4 2-5 0 2 1 3 2 3 0-3 0-5 1-8z', n: `${data.streak}일`,
      sub: data.streak_today ? `오늘까지 ${data.streak}일째 기록` : data.streak ? `오늘 기록하면 ${data.streak + 1}일째` : '오늘 한 것을 적어 보세요',
      go: () => go('diary') },
  ];
  const greet = h('div', { class: 'greet' },
    h('div', { class: 'greet-top' }, h('b', null, isToday ? greeting() : `${p.m}월 ${p.d}일의 기록`),
      h('span', { class: 'small mute' }, `할 일 ${todays.length}개 중 ${doneN}개 완료`)),
    h('div', { class: 'sum-grid' }, sumCards.map((c) => h('button', { type: 'button', class: 'sum-card', onClick: c.go, 'aria-label': `${c.label} ${c.n} · ${c.sub}` },
      h('div', { class: 'l', style: { color: c.c } }, icon(c.d, 13, 2), c.label),
      h('div', { class: 'n' }, c.n),
      h('div', { class: 's one' }, c.sub)))),
    quickAdd(plans, day, () => render()));

  const left = h('section', { class: 'today-left' },
    h('div', { class: 'today-head' },
      h('div', null,
        h('h1', { class: 'h-page' }, isToday ? '오늘' : `${p.m}월 ${p.d}일`),
        h('div', { class: 'mute', style: { fontSize: '13px', marginTop: '2px' } }, `${p.y}년 ${p.m}월 ${p.d}일 ${WD[p.wd]}요일`)),
      h('div', { class: 'acts' },
        isToday ? null : h('button', { type: 'button', class: 'btn-line', onClick: () => { state.dayDate = state.today; render(); } }, '오늘로'),
        h('button', { type: 'button', class: 'btn-line', onClick: () => go('week', { calView: 'week', calStart: mondayOf(day) }) }, '캘린더'),
        h('button', { type: 'button', class: 'btn-hot', onClick: () => taskForm() }, '+ 할 일'))),
    strip,
    greet,
    h('div', { class: 'card timeline-card' },
      h('div', { class: 'tl-legend' }, h('b', { style: { fontSize: '15px' } }, '타임라인'),
        h('span', { class: 'k' }, h('span', { class: 'tl-sw-plan' }), '계획'),
        h('span', { class: 'k' }, h('span', { class: 'tl-sw-do' }), '실제로 한 것'),
        isToday ? h('span', { class: 'tl-now', id: 'tl-now' }, `지금 ${nowS.time}`) : null),
      tlBody));

  // 오른쪽: 지금 하는 중 / 오늘 할 일 / 지난주의 나에게서
  let timer;
  if (data.running) {
    const r = data.running;
    const clock = h('div', { class: 'clock', 'aria-live': 'off' }, '0:00');
    const tick = () => {
      const s = Math.max(0, Math.floor((Date.now() - new Date(r.started_at).getTime()) / 1000));
      const hh = Math.floor(s / 3600); const mm = Math.floor((s % 3600) / 60); const ss = s % 60;
      clock.textContent = hh ? `${hh}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${mm}:${String(ss).padStart(2, '0')}`;
    };
    tick(); ticker = setInterval(tick, 1000);
    timer = h('div', { class: 'timer' },
      h('div', { class: 'lbl' }, '지금 하는 중'),
      h('div', { class: 'one', style: { fontWeight: 600, marginTop: '4px' } }, r.task_title),
      clock,
      h('div', { class: 'acts' },
        h('button', { type: 'button', class: 'btn-acc', onClick: async () => { try { await api('POST', `/logs/${r.id}/end`, {}); toast('기록했어요'); render(); } catch (e) { fail(e); } } }, '끝내기'),
        h('button', { type: 'button', class: 'btn-on-dark', onClick: () => blockedForm(r) }, '막혔어요')));
  } else {
    const open = todays.filter((t) => t.status === 'open');
    const sel = h('select', { 'aria-label': '시작할 할 일' }, open.length ? open.map((t) => h('option', { value: t.id }, t.title)) : h('option', { value: '' }, '오늘 할 일이 없어요'));
    timer = h('div', { class: 'timer' },
      h('div', { class: 'lbl' }, '지금 하는 중'),
      h('div', { style: { fontWeight: 600, marginTop: '4px' } }, '아직 시작한 일이 없어요'),
      sel,
      h('div', { class: 'acts' },
        h('button', { type: 'button', class: 'btn-acc', disabled: !open.length, onClick: async () => {
          try { await api('POST', `/tasks/${sel.value}/logs`, { mode: 'start' }); toast('시작했어요'); render(); } catch (e) { fail(e); }
        } }, '시작하기'),
        h('button', { type: 'button', class: 'btn-on-dark', onClick: () => logForm() }, '지난 것 적기')));
  }

  const list = h('div', { class: 'card list-card' }, h('h2', null, '오늘 할 일'),
    todays.length ? todays.map((t) => {
      let meta = ''; let hot = false;
      if (data.running && data.running.task_id === t.id) meta = '지금 하는 중';
      else if (t.is_late) { meta = `${mdShort(t.due_date)}까지였어요`; hot = true; }
      else if (t.is_blocked && t.status === 'open') { meta = `막힘 · ${t.last_blocked_reason}`; hot = true; }
      else if (t.planned_start) meta = `${seoul(t.planned_start).time} · ${fmtMin(t.estimated_minutes)}`;
      else if (t.due_time) meta = `${t.due_time}까지`;
      else meta = `예상 ${fmtMin(t.estimated_minutes)}`;
      return h('div', { class: 'today-task' }, checkBtn(t),
        h('div', { style: { flex: 1, minWidth: 0 } },
          h('div', { class: `one${t.status === 'done' ? ' done-text' : ''}`, style: { fontSize: '13px', fontWeight: 500 } }, t.title),
          h('div', { class: `meta one${hot ? ' hot' : ''}` }, meta)),
        tagChip(t));
    }) : h('div', { class: 'empty', style: { marginTop: '8px' } }, '이 날 마감이거나 타임라인에 올린 할 일이 없어요. 위 빠른 추가 칸에 적어 보세요.'));

  const hint = data.hint ? h('div', { class: 'hint-card' }, h('div', { class: 'lbl' }, '지난주의 나에게서'), h('p', null, data.hint.text)) : null;
  return h('div', { class: 'row today-row' }, left, h('aside', { class: 'today-right scr' }, timer, list, hint));
}

// ---------- 계획 · 할 일 ----------
function revisionWhat(rev, prev) {
  const s = rev.snapshot;
  if (!prev) return [`${s.title}`, `${md(s.start_date)} – ${md(s.end_date)} · 우선순위 ${PRI[s.priority]} · ${fmtMin(s.estimated_minutes)}`, `성공 기준: ${s.success_criteria}`];
  const p = prev.snapshot; const out = [];
  const L = { title: '제목', start_date: '시작', end_date: '끝', priority: '우선순위', success_criteria: '성공 기준', estimated_minutes: '예상 시간' };
  for (const k of rev.changed_fields) {
    const f = (v) => (k === 'estimated_minutes' ? fmtMin(v) : k === 'priority' ? PRI[v] : k.endsWith('_date') ? md(v) : v);
    out.push(`${L[k] || k} ${f(p[k])} → ${f(s[k])}`);
  }
  return out;
}

async function viewPlan() {
  const plans = await api('GET', '/plans');
  if (!plans.length) {
    return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '16px', maxWidth: '560px' } },
      h('h1', { class: 'h-big' }, '계획 · 할 일'),
      h('div', { class: 'empty' }, '아직 세운 계획이 없어요. 운동·공부·업무처럼 지금 실제로 하고 있는 일 하나를 골라 계획으로 남겨 보세요.'),
      h('div', null, h('button', { type: 'button', class: 'btn-dark', onClick: () => planForm() }, '첫 계획 세우기')));
  }
  if (!plans.some((p) => p.id === state.planId)) state.planId = plans[0].id;
  const plan = await api('GET', `/plans/${state.planId}`);
  const space = state.spaces.find((s) => s.id === plan.space_id);
  const pct = plan.estimated_minutes ? Math.min(100, Math.round((plan.actual_minutes / plan.estimated_minutes) * 100)) : 0;

  const chips = h('div', { class: 'chips' },
    plans.map((p) => h('button', { type: 'button', class: 'pill', 'aria-pressed': p.id === state.planId ? 'true' : 'false',
      onClick: () => { state.planId = p.id; state.open.clear(); render(); } }, p.title)),
    h('button', { type: 'button', class: 'pill', onClick: () => planForm() }, '+ 새 계획'));

  const listBox = h('div', { class: 'task-list', id: 'task-list' });
  const sortLabel = h('div', { class: 'small mute', id: 'sort-label' });
  const search = h('input', { type: 'search', placeholder: '할 일·태그 검색', 'aria-label': '할 일 검색', value: state.q });
  let deb;
  search.addEventListener('input', () => { clearTimeout(deb); deb = setTimeout(() => { state.q = search.value; loadTasks(listBox, sortLabel).catch(fail); }, 250); });
  const FILTERS = [['all', '전체'], ['open', '진행 중'], ['done', '완료'], ['late', '지연']];
  const filterBtns = FILTERS.map(([id, label]) => h('button', { type: 'button', class: 'pill', 'aria-pressed': state.filter === id ? 'true' : 'false',
    onClick: (e) => { state.filter = id; for (const b of e.target.parentNode.querySelectorAll('.pill')) b.setAttribute('aria-pressed', b === e.target ? 'true' : 'false'); loadTasks(listBox, sortLabel).catch(fail); } }, label));

  const revs = plan.revisions;
  const aside = h('aside', { class: 'card plan-aside' },
    h('div', { style: { fontWeight: 700 } }, '이 계획이 걸어온 길'),
    h('div', { class: 'small mute', style: { margin: '4px 0 14px' } }, '고쳐도 처음 세운 계획은 그대로 남아요'),
    revs.map((r, i) => {
      const prev = revs[i + 1];
      const label = r.revision_no === 1 ? '처음 세운 계획' : i === 0 ? '지금' : `${r.revision_no}번째`;
      return h('div', { class: `rev${i === 0 ? ' now' : ''}` }, h('div', { class: 'd' }),
        h('div', { class: 'body' }, h('b', null, label), ' ', h('span', { class: 'mute' }, md(seoul(r.created_at).date), ' ', seoul(r.created_at).time),
          r.improvement_text ? h('div', { class: 'small mute' }, `돌아보기에서: ${r.improvement_text}`) : null,
          h('div', { class: 'what' }, revisionWhat(r, prev).map((line) => h('div', null, line)))));
    }));

  const node = h('div', { class: 'plan-wrap' },
    h('section', { class: 'plan-main' },
      chips,
      h('div', { class: 'plan-title-row' },
        h('div', null,
          h('h1', { class: 'h-big' }, plan.title),
          h('div', { class: 'mute', style: { marginTop: '6px' } }, `${md(plan.start_date)} – ${md(plan.end_date)} · 우선순위 ${PRI[plan.priority]}`, space ? ` · ${space.name}` : '')),
        h('button', { type: 'button', class: 'btn-line', onClick: () => planForm(plan) }, '계획 고치기')),
      h('div', { class: 'kv-grid' },
        h('div', { class: 'kv' }, h('div', { class: 'k' }, '이렇게 되면 성공'), h('div', { class: 'v' }, plan.success_criteria)),
        h('div', { class: 'kv' }, h('div', { class: 'k' }, '예상 시간 / 실제'),
          h('div', { class: 'v' }, `${fmtMin(plan.estimated_minutes)} / ${fmtMin(plan.actual_minutes)}`),
          h('div', { class: 'bar', style: { marginTop: '8px' }, role: 'img', 'aria-label': `예상 대비 실제 ${pct}%` }, h('div', { style: { width: pct + '%' } })))),
      h('div', { class: 'toolbar' },
        h('label', { class: 'search' }, icon('M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-3.5-3.5', 14, 2), search),
        filterBtns,
        h('button', { type: 'button', class: 'btn-dark', style: { minHeight: '40px' }, onClick: () => taskForm(null, plan.id) }, '+ 할 일')),
      sortLabel,
      listBox),
    aside);
  await loadTasks(listBox, sortLabel);
  return node;
}

async function loadTasks(listBox, sortLabel) {
  const qs = new URLSearchParams({ filter: state.filter, q: state.q });
  const r = await api('GET', `/plans/${state.planId}/tasks?${qs}`);
  sortLabel.textContent = `정렬: ${r.sort}`;
  if (!r.tasks.length) {
    listBox.replaceChildren(h('div', { class: 'empty' }, state.q || state.filter !== 'all' ? '조건에 맞는 할 일이 없어요.' : '이 계획에 속한 할 일을 추가해 보세요.'));
    return;
  }
  listBox.replaceChildren(...r.tasks.map((t) => taskItem(t)));
  if (state.flashTaskId) flashTask();
}

function taskItem(t) {
  const isOpen = state.open.has(t.id);
  const more = h('div', { class: 'task-more', hidden: !isOpen });
  const item = h('div', { class: 'task-item', 'data-task-id': t.id },
    h('div', { class: 'task-row' },
      checkBtn(t),
      h('div', { class: 'title' },
        h('div', { class: `one${t.status === 'done' ? ' done-text' : ''}` }, t.title),
        h('div', { class: 'tags' },
          t.tags.map((g) => { const c = tagColor(g); return h('span', { class: 'tchip', style: /^#/.test(c) ? { color: c, background: c + '1F' } : { color: 'var(--mute)', background: 'var(--side)' } }, g); }),
          h('span', { class: 'one' }, `예상 ${fmtMin(t.estimated_minutes)}`,
            t.actual_minutes ? ` · 실제 ${fmtMin(t.actual_minutes)}` : '',
            t.is_blocked ? ' · 막힘 있었음' : ''))),
      h('span', { class: `due${t.is_late ? ' hot' : ''}` }, t.due_date ? `${mdShort(t.due_date)}${t.due_time ? ' ' + t.due_time : ''}${t.is_late ? ' · 지났어요' : ''}` : '마감 없음'),
      h('span', { class: 'chip' }, PRI[t.priority]),
      h('button', { type: 'button', class: 'btn-text', 'aria-expanded': isOpen ? 'true' : 'false', 'aria-label': `'${t.title}' 자세히`, onClick: async (e) => {
        const btn = e.currentTarget;
        if (state.open.has(t.id)) { state.open.delete(t.id); more.hidden = true; btn.setAttribute('aria-expanded', 'false'); return; }
        state.open.add(t.id); btn.setAttribute('aria-expanded', 'true');
        await fillMore(more, t).catch(fail); more.hidden = false;
      } }, '⋯')),
    more);
  if (isOpen) fillMore(more, t).catch(fail);
  return item;
}

async function fillMore(more, t) {
  const logs = await api('GET', `/tasks/${t.id}/logs`);
  more.replaceChildren(
    h('div', { class: 'small', style: { fontWeight: 600 } }, `오늘 한 것 ${logs.length}건`),
    ...(logs.length ? logs.map((l) => h('div', { class: 'log-line', 'data-log-id': l.id },
      h('b', { class: 'num' }, `${md(seoul(l.started_at).date)} ${seoul(l.started_at).time} – ${l.ended_at ? seoul(l.ended_at).time : '하는 중'}`),
      h('span', null, l.actual_minutes !== null ? fmtMin(l.actual_minutes) : ''),
      l.blocked_reason ? h('span', { class: 'hot' }, `막힘 · ${l.blocked_reason}`) : null,
      h('button', { type: 'button', class: 'btn-text', style: { marginLeft: 'auto' }, 'aria-label': `${md(seoul(l.started_at).date)} ${seoul(l.started_at).time} 기록 고치기`, onClick: () => logForm(t.id, l) }, '고치기'))) : [h('div', { class: 'small mute' }, '아직 실행 기록이 없어요.')]),
    h('div', { class: 'acts' },
      h('button', { type: 'button', class: 'btn-line', onClick: () => logForm(t.id) }, '한 것 적기'),
      t.status === 'open' ? h('button', { type: 'button', class: 'btn-line', onClick: async () => {
        try { await api('POST', `/tasks/${t.id}/logs`, { mode: 'start' }); toast('시작했어요 · 오늘 화면에서 볼 수 있어요'); go('today', { dayDate: state.today }); } catch (e) { fail(e); }
      } }, '지금 시작') : null,
      h('button', { type: 'button', class: 'btn-line', onClick: () => taskForm(t) }, '고치기'),
      h('button', { type: 'button', class: 'btn-text danger', onClick: async () => {
        if (!confirm(`'${t.title}'을(를) 지울까요? 돌아보기 집계에서도 빠져요.`)) return;
        try { await api('DELETE', `/tasks/${t.id}`); toast('지웠어요'); await refreshSpaces(); render(); } catch (e) { fail(e); }
      } }, '지우기')));
}

function flashTask() {
  const el = document.querySelector(`[data-task-id="${CSS.escape(state.flashTaskId)}"]`);
  if (!el) return;
  state.flashTaskId = null;
  el.classList.add('flash');
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  setTimeout(() => el.classList.remove('flash'), 2400);
}

// ---------- 돌아보기 ----------
const STAT_DEFS = [
  ['plan_count', '할 일', (v) => `${v}개`],
  ['done_count', '완료', (v) => `${v}개`],
  ['delayed_count', '지연', (v) => `${v}개`],
  ['blocked_count', '막힘', (v) => `${v}개`],
  ['estimated_minutes', '예상', (v) => fmtShort(v)],
  ['actual_minutes', '실제', (v) => fmtShort(v)],
  ['diff_minutes', '차이', (v) => fmtShort(v, true)],
];
// 숫자 카드용 짧은 표시 (저장 단위는 분, 화면에서만 시간으로)
function fmtShort(m, signed = false) {
  const sign = m < 0 ? '−' : signed && m > 0 ? '+' : '';
  const a = Math.abs(m);
  if (a < 60) return `${sign}${a}분`;
  return `${sign}${(Math.round((a / 60) * 10) / 10).toString()}시간`;
}

async function viewDiary() {
  if (!state.retroStart) state.retroStart = mondayOf(state.today);
  const start = state.retroStart; const end = addDays(start, 6);
  const qs = new URLSearchParams({ start, end });
  if (state.retroPlanId) qs.set('plan_id', state.retroPlanId);
  const [r, plans] = await Promise.all([api('GET', `/retro?${qs}`), api('GET', '/plans')]);
  state.retroPlanId = r.plan_id;

  const head = h('div', { style: { display: 'flex', gap: '12px', alignItems: 'flex-end', flexWrap: 'wrap' } },
    h('div', { style: { flex: 1, minWidth: '220px' } },
      h('div', { class: 'mute', style: { fontSize: '13px' } }, `${md(start)} – ${dParts(end).d}일`),
      h('h1', { class: 'h-big', style: { marginTop: '4px' } }, start <= state.today && state.today <= end ? '이번 주는 어땠나요' : '그 주는 어땠나요')),
    h('div', { style: { display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' } },
      plans.length ? h('select', { class: 'pill', 'aria-label': '돌아볼 계획', onChange: (e) => { state.retroPlanId = e.target.value; render(); } },
        plans.map((p) => h('option', { value: p.id, selected: p.id === r.plan_id }, p.title))) : null,
      h('button', { type: 'button', class: 'pill', 'aria-label': '지난주', onClick: () => { state.retroStart = addDays(start, -7); render(); } }, '‹'),
      h('button', { type: 'button', class: 'pill', onClick: () => { state.retroStart = mondayOf(state.today); render(); } }, '이번 주'),
      h('button', { type: 'button', class: 'pill', 'aria-label': '다음 주', onClick: () => { state.retroStart = addDays(start, 7); render(); } }, '›')));

  if (!r.stats) {
    return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '18px' } }, head,
      h('div', { class: 'empty' }, '돌아볼 계획이 아직 없어요. 계획을 세우고 할 일과 실행 기록을 남기면 여기서 숫자로 모아 볼 수 있어요.'));
  }

  // 숫자 카드 → 누르면 근거 기록 (T06-C83)
  if (!STAT_DEFS.some(([k]) => k === state.statKey)) state.statKey = 'plan_count';
  const evBox = h('div', { class: 'evidence', id: 'evidence' });
  const statBtns = STAT_DEFS.map(([k, label, f]) => h('button', {
    type: 'button', class: 'stat', 'aria-pressed': state.statKey === k ? 'true' : 'false', 'aria-controls': 'evidence',
    onClick: (e) => {
      state.statKey = k;
      for (const b of e.currentTarget.parentNode.children) b.setAttribute('aria-pressed', b === e.currentTarget ? 'true' : 'false');
      fillEvidence(evBox, r);
    },
  }, h('div', { class: 'l' }, label), h('div', { class: 'v' }, f(r.stats[k].value))));
  fillEvidence(evBox, r);

  // 하루의 기분 꺾은선
  const moodBy = Object.fromEntries(r.moods.map((m) => [m.mood_date, m.mood]));
  const days = r.days;
  const n = Math.max(1, days.length - 1);
  const pts = days.map((d, i) => (moodBy[d] ? { x: (i / n) * 100, y: ((3 - moodBy[d]) / 2) * 100, d } : null)).filter(Boolean);
  const plot = h('div', { class: 'mood-plot', role: 'img', 'aria-label': days.map((d) => `${WD[dParts(d).wd]} ${moodBy[d] ? ['', '무거움', '보통', '가벼움'][moodBy[d]] : '기록 없음'}`).join(', ') });
  if (pts.length > 1) {
    const svg = document.createElementNS(SVGNS, 'svg');
    svg.setAttribute('viewBox', '0 0 100 100'); svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('width', '100%'); svg.setAttribute('height', '140'); svg.setAttribute('aria-hidden', 'true');
    const pl = document.createElementNS(SVGNS, 'polyline');
    pl.setAttribute('points', pts.map((p) => `${p.x},${p.y}`).join(' '));
    pl.setAttribute('fill', 'none'); pl.setAttribute('stroke', 'var(--dark)'); pl.setAttribute('stroke-width', '2.5');
    pl.setAttribute('vector-effect', 'non-scaling-stroke'); pl.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(pl); plot.appendChild(svg);
  }
  for (const p of pts) plot.appendChild(h('span', { class: 'mood-dot', style: { left: p.x + '%', top: p.y + '%' } }));
  const moodFig = h('figure', { class: 'card' },
    h('figcaption', null, h('b', null, '하루의 기분'), h('div', { class: 'sub' }, pts.length ? '일기에 고른 기분을 이어 봤어요' : '아래 일기에서 오늘 기분을 골라 보세요')),
    h('div', { class: 'mood-chart' }, h('div', { class: 'mood-axis' }, h('span', null, '가벼움'), h('span', null, '보통'), h('span', null, '무거움')), plot),
    h('div', { class: 'day-labels', style: { paddingLeft: '52px' } }, days.map((d) => h('span', null, WD[dParts(d).wd]))));

  // 예상 vs 실제 막대
  const maxM = Math.max(60, ...r.bars.map((b) => Math.max(b.estimated, b.actual)));
  const barFig = h('figure', { class: 'card' },
    h('figcaption', { style: { display: 'flex', gap: '10px', alignItems: 'flex-start', flexWrap: 'wrap' } },
      h('div', { style: { flex: 1 } }, h('b', null, '예상한 시간 vs 실제 시간'), h('div', { class: 'sub' }, '막대가 더 길면 예상보다 오래 걸린 날')),
      h('span', { class: 'legend' }, h('span', null, h('i', { style: { background: 'var(--acc)' } }), '예상'), h('span', null, h('i', { style: { background: 'var(--dark)' } }), '실제'))),
    h('div', { class: 'bars', role: 'img', 'aria-label': r.bars.map((b) => `${WD[dParts(b.date).wd]} 예상 ${fmtMin(b.estimated)} 실제 ${fmtMin(b.actual)}`).join(', ') },
      r.bars.map((b) => h('div', null,
        h('div', { class: 'e', style: { height: (b.estimated / maxM) * 100 + '%' }, title: `예상 ${fmtMin(b.estimated)}` }),
        h('div', { class: 'a', style: { height: (b.actual / maxM) * 100 + '%' }, title: `실제 ${fmtMin(b.actual)}` })))),
    h('div', { class: 'bar-labels' }, r.bars.map((b) => h('span', null, WD[dParts(b.date).wd]))));

  // 이번 주 일기
  const moodDay = start <= state.today && state.today <= end ? state.today : end;
  const curMood = moodBy[moodDay];
  const wentWell = h('textarea', { id: 'went-well', maxlength: 5000, placeholder: '이번 주에 잘 된 것' }); wentWell.value = r.retro ? r.retro.went_well : '';
  const toImprove = h('textarea', { id: 'to-improve', maxlength: 5000, placeholder: '아쉬웠던 것, 예상과 달랐던 것' }); toImprove.value = r.retro ? r.retro.to_improve : '';
  const saveRetro = async () => api('PUT', '/retro', { period_start: start, period_end: end, plan_id: r.plan_id, went_well: wentWell.value, to_improve: toImprove.value });
  const diary = h('article', { class: 'card diary' },
    h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
      h('b', null, '이번 주 일기'),
      h('span', { class: 'small mute', style: { marginLeft: 'auto' } }, moodDay === state.today ? '오늘 기분' : `${mdShort(moodDay)} 기분`),
      [[3, '가벼움'], [2, '보통'], [1, '무거움']].map(([v, label]) => h('button', { type: 'button', class: 'pill', style: { minHeight: '32px', fontSize: '12px' }, 'aria-pressed': curMood === v ? 'true' : 'false',
        onClick: async () => { try { await api('PUT', `/moods/${moodDay}`, { mood: v }); render(); } catch (e) { fail(e); } } }, label))),
    h('div', { class: 'field' }, h('label', { for: 'went-well' }, '잘 된 것'), wentWell),
    h('div', { class: 'field' }, h('label', { for: 'to-improve' }, '아쉬운 것'), toImprove),
    h('div', null, h('button', { type: 'button', class: 'btn-dark', onClick: async () => { try { await saveRetro(); toast('일기를 저장했어요'); } catch (e) { fail(e); } } }, '일기 저장')));

  // 다음 주엔 이렇게 → 다음 주 계획에 넣기 (T06-C33)
  const nextStart = addDays(end, 1);
  const nextPlans = plans.filter((p) => p.end_date >= nextStart);
  const planChoices = nextPlans.length ? nextPlans : plans;
  const impInput = h('input', { type: 'text', maxlength: 200, placeholder: '다음 주엔 이렇게 해 볼래요', 'aria-label': '다음 주엔 이렇게' });
  const next = h('div', { class: 'next-card' },
    h('div', { class: 'lbl' }, '다음 주엔 이렇게'),
    r.improvements.map((imp) => {
      const sel = h('select', { 'aria-label': '넣을 계획' }, planChoices.map((p) => h('option', { value: p.id, selected: p.id === r.plan_id }, p.title)));
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
        h('div', { class: 'big' }, imp.text),
        imp.applied_task_id
          ? h('div', { class: 'applied' }, `'${imp.applied_plan_title || '계획'}'에 할 일로 들어갔어요 · ${md(seoul(imp.applied_at).date)}`)
          : [sel, h('button', { type: 'button', class: 'btn-acc', onClick: async () => {
            try {
              await api('POST', `/improvements/${imp.id}/apply`, { plan_id: sel.value, due_date: addDays(nextStart, 6) });
              toast('다음 주 계획에 할 일로 넣었어요'); render();
            } catch (e) { fail(e); }
          } }, '다음 주 계획에 넣기')]);
    }),
    h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px', marginTop: r.improvements.length ? '8px' : 0 } },
      impInput,
      h('button', { type: 'button', class: 'btn-on-dark', onClick: async () => {
        try {
          if (!impInput.value.trim()) throw new Error('한 줄 적어 주세요.');
          const saved = await saveRetro();
          await api('POST', `/retro/${saved.id}/improvements`, { text: impInput.value });
          toast('남겼어요'); render();
        } catch (e) { fail(e); }
      } }, '한 줄 남기기')));

  return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '18px' } },
    head,
    h('div', { class: 'stat-grid' }, statBtns),
    evBox,
    h('div', { class: 'charts' }, moodFig, barFig),
    h('div', { class: 'diary-row' }, diary, next));
}

function fillEvidence(box, r) {
  const def = STAT_DEFS.find(([k]) => k === state.statKey);
  const stat = r.stats[state.statKey];
  const goTask = (taskId) => () => go('plan', { planId: r.plan_id, filter: 'all', q: '', flashTaskId: taskId, open: new Set([taskId]) });
  const items = stat.evidence.map((e) => {
    if (e.kind === 'formula') {
      return h('div', { class: 'ev-item' }, h('span', null, `실제 ${fmtMin(e.actual)} − 예상 ${fmtMin(e.estimated)}`), h('span', null, (e.actual - e.estimated > 0 ? '+' : '') + fmtMin(e.actual - e.estimated)));
    }
    let meta = '';
    if (state.statKey === 'plan_count' || state.statKey === 'done_count') meta = e.status === 'done' ? '완료' : '진행 중';
    else if (state.statKey === 'delayed_count') meta = `${mdShort(e.due_date)} 마감 · 아직 안 끝남`;
    else if (state.statKey === 'blocked_count') meta = e.reasons.map((x) => x.reason).join(' / ');
    else if (state.statKey === 'estimated_minutes') meta = fmtMin(e.minutes);
    else if (state.statKey === 'actual_minutes') meta = `${mdShort(seoul(e.started_at).date)} ${seoul(e.started_at).time} · ${fmtMin(e.minutes)}`;
    return h('button', { type: 'button', class: 'ev-item', onClick: goTask(e.task_id), title: '이 할 일로 이동' },
      h('span', { class: 'one' }, e.title), h('span', { class: 'one', style: { maxWidth: '55%' } }, meta));
  });
  box.replaceChildren(
    h('h2', null, `'${def[1]}' 숫자는 이 기록들에서 나왔어요`),
    ...(items.length ? items : [h('div', { class: 'small mute', style: { marginTop: '6px' } }, '해당하는 기록이 없어서 0이에요.')]));
}

// ---------- 캘린더 (주 단위 목록) ----------
// 할 일 하나로 이동 (계획·할 일 화면에서 펼치고 강조)
const goTask = (planId, taskId) => go('plan', { planId, filter: 'all', q: '', flashTaskId: taskId, open: new Set([taskId]) });

async function viewCalendar() {
  const isMonth = state.calView === 'month';
  if (!state.calStart) state.calStart = mondayOf(state.today);
  if (!state.calMonth) state.calMonth = state.today.slice(0, 7);
  const setView = (v) => () => {
    if (v === 'month') state.calMonth = (state.calStart || state.today).slice(0, 7);
    else if (state.calMonth !== state.today.slice(0, 7)) state.calStart = mondayOf(`${state.calMonth}-01`);
    state.calView = v; render();
  };
  const ym = isMonth ? state.calMonth : state.calStart;
  const [y, m] = ym.split('-').map(Number);
  const shiftMonth = (n) => { const d = new Date(Date.UTC(y, m - 1 + n, 1)); state.calMonth = d.toISOString().slice(0, 7); render(); };
  const head = h('div', { class: 'cal-head' },
    h('h1', { style: { margin: 0, fontSize: '26px', fontWeight: 700 } }, `${m}월 `, h('span', { class: 'mute', style: { fontWeight: 500 } }, y)),
    h('div', { class: 'acts' },
      h('button', { type: 'button', class: 'btn-line', 'aria-label': isMonth ? '지난달' : '지난주', onClick: () => { if (isMonth) shiftMonth(-1); else { state.calStart = addDays(state.calStart, -7); render(); } } }, '‹'),
      h('button', { type: 'button', class: 'btn-line', onClick: () => { state.calStart = mondayOf(state.today); state.calMonth = state.today.slice(0, 7); render(); } }, '오늘'),
      h('button', { type: 'button', class: 'btn-line', 'aria-label': isMonth ? '다음 달' : '다음 주', onClick: () => { if (isMonth) shiftMonth(1); else { state.calStart = addDays(state.calStart, 7); render(); } } }, '›'),
      h('div', { class: 'segs', role: 'group', 'aria-label': '보기 방식' },
        h('button', { type: 'button', 'aria-pressed': isMonth ? 'false' : 'true', onClick: setView('week') }, '주'),
        h('button', { type: 'button', 'aria-pressed': isMonth ? 'true' : 'false', onClick: setView('month') }, '월'))));
  return h('div', { style: { display: 'flex', flexDirection: 'column' } }, head, isMonth ? await calMonth(y, m) : await calWeek());
}

const evColor = (e) => (/^#[0-9a-f]{6}$/i.test(e.space_color || '') ? e.space_color : 'var(--mute)');

async function calWeek() {
  const start = state.calStart;
  const r = await api('GET', `/calendar?start=${start}&days=7`);
  return r.days.map((d) => {
    const p = dParts(d.date); const isToday = d.date === state.today;
    return h('div', { class: 'cal-day' },
      h('div', { class: 'cal-date' },
        h('span', { class: 'n', style: { color: isToday ? 'var(--ink)' : 'var(--mute)' } }, p.d),
        h('span', { class: 'w', style: { color: isToday ? 'var(--hot)' : 'var(--mute)' } }, WD[p.wd])),
      h('div', { class: 'cal-events' },
        d.events.length ? d.events.map((e) => {
          const color = evColor(e);
          const startT = e.start_at ? seoul(e.start_at).time : (e.due_time || '마감');
          const endT = e.kind === 'due' ? (e.due_time ? '마감' : '') : e.end_at ? seoul(e.end_at).time : '하는 중';
          const label = e.kind === 'plan' ? `계획${e.space_name ? ' · ' + e.space_name : ''}` : e.kind === 'do' ? `한 것${e.space_name ? ' · ' + e.space_name : ''}${e.blocked_reason ? ' · 막힘' : ''}` : `마감${e.space_name ? ' · ' + e.space_name : ''}`;
          return h('button', { type: 'button', class: `cal-ev ${e.kind}`, onClick: () => goTask(e.plan_id, e.task_id), title: `${e.plan_title} › ${e.title}` },
            h('div', { class: 'time num' }, startT, endT ? h('span', null, ` – ${endT}`) : null),
            h('div', { class: 'bar-v', style: { background: color } }),
            h('div', { style: { minWidth: 0, textAlign: 'left' } },
              h('div', { class: 'lbl', style: { color } }, label),
              h('div', { class: `one${e.status === 'done' && e.kind !== 'do' ? ' done-text' : ''}`, style: { fontWeight: 600 } }, e.title)));
        }) : h('div', { class: 'empty', style: { padding: '14px' } }, '비어 있는 날이에요')));
  });
}

// 월: 월요일 시작, 하루 최대 2개 + "+n개 더", 오늘 강조. 날짜를 누르면 그 주의 주 보기로.
async function calMonth(y, m) {
  const first = `${y}-${String(m).padStart(2, '0')}-01`;
  const gridStart = mondayOf(first);
  const nextFirst = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
  const weeks = Math.ceil((Math.round((Date.parse(nextFirst) - Date.parse(gridStart)) / 86400000)) / 7);
  const r = await api('GET', `/calendar?start=${gridStart}&days=${weeks * 7}`);
  const cells = r.days.map((d) => {
    const inM = d.date >= first && d.date < nextFirst;
    // 같은 할 일이 계획·한 것으로 두 번 나오면 하나만
    const seen = new Set(); const evs = [];
    for (const e of d.events) { if (seen.has(e.task_id)) continue; seen.add(e.task_id); evs.push(e); }
    const p = dParts(d.date);
    return h('button', { type: 'button', class: `m-cell${inM ? '' : ' out'}${d.date === state.today ? ' today' : ''}`,
      'aria-label': `${md(d.date)} ${WD[p.wd]}요일 · 일정 ${evs.length}개`,
      onClick: () => { state.calView = 'week'; state.calStart = mondayOf(d.date); render(); } },
    h('span', { class: 'd' }, p.d),
    evs.slice(0, 2).map((e) => h('div', { class: `m-ev one${e.status === 'done' && e.kind !== 'do' ? ' done-text' : ''}`, style: { borderLeftColor: evColor(e) } }, e.title)),
    evs.length > 2 ? h('div', { class: 'm-more' }, `+${evs.length - 2}개 더`) : null,
    evs.length ? h('div', { class: 'm-dotline', 'aria-hidden': 'true' }, evs.slice(0, 4).map((e) => h('span', { class: 'dot', style: { background: evColor(e) } }))) : null);
  });
  return [
    h('div', { class: 'month-wd', 'aria-hidden': 'true' }, ['월', '화', '수', '목', '금', '토', '일'].map((w) => h('span', null, w))),
    h('div', { class: 'month-grid' }, cells),
  ];
}

// ---------- 스페이스 ----------
async function viewSpace() {
  if (!state.spaceId && state.spaces.length) state.spaceId = state.spaces[0].id;
  const s = await api('GET', `/spaces/${state.spaceId}`);
  const big = folderIcon(s.color); big.setAttribute('width', 52); big.setAttribute('height', 44);
  const openTasks = s.tasks.filter((t) => t.status === 'open');
  return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '18px' } },
    h('div', { style: { display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap' } },
      big,
      h('div', null, h('h1', { class: 'h-big' }, s.name), h('div', { class: 'mute', style: { marginTop: '4px' } }, `할 일 ${s.tasks.length}개 · 메모 ${s.memos.length}개`)),
      h('button', { type: 'button', class: 'btn-dark', style: { marginLeft: 'auto' }, onClick: () => planForm(null, { space_id: s.id }) }, '+ 이 스페이스에 계획 추가')),
    h('div', { class: 'sp-stats' },
      h('div', { class: 'kv' }, h('div', { class: 'k' }, '이번 주 쓴 시간'), h('div', { class: 'big-num' }, fmtMin(s.week_minutes))),
      h('div', { class: 'kv' }, h('div', { class: 'k' }, '남은 할 일'), h('div', { class: 'big-num' }, `${openTasks.length}개`)),
      h('div', { class: 'kv' }, h('div', { class: 'k' }, '연속 기록'), h('div', { class: 'big-num' }, `${s.streak}일`))),
    h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '24px' } },
      h('section', { style: { flex: '3 1 380px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: '10px' } },
        h('b', null, '계획'),
        s.plans.length ? s.plans.map((p) => {
          const pct = p.task_count ? Math.round((p.done_count / p.task_count) * 100) : 0;
          return h('button', { type: 'button', class: 'kv sp-plan', onClick: () => go('plan', { planId: p.id, filter: 'all', q: '' }) },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px' } },
              h('b', { class: 'one', style: { flex: 1, textAlign: 'left' } }, p.title),
              h('span', { class: 'small mute', style: { whiteSpace: 'nowrap' } }, `${mdShort(p.start_date)} – ${mdShort(p.end_date)}`)),
            h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', marginTop: '10px' } },
              h('div', { class: 'bar', style: { flex: 1 }, role: 'img', 'aria-label': `완료 ${pct}%` }, h('div', { style: { width: pct + '%', background: s.color } })),
              h('span', { class: 'small', style: { fontWeight: 600 } }, `${pct}%`)));
        }) : h('div', { class: 'empty' }, '이 스페이스에 속한 계획이 없어요. 계획을 만들 때 스페이스를 고르면 여기 모여요.'),
        h('b', { style: { marginTop: '8px' } }, '할 일'),
        s.tasks.length ? h('div', { class: 'task-list' }, s.tasks.map((t) => h('div', { class: 'task-item', 'data-task-id': t.id },
          h('div', { class: 'task-row' }, checkBtn(t),
            h('div', { class: 'title' }, h('div', { class: `one${t.status === 'done' ? ' done-text' : ''}` }, t.title), h('div', { class: 'tags one' }, t.plan_title)),
            h('span', { class: `due${t.is_late ? ' hot' : ''}` }, t.due_date ? `${mdShort(t.due_date)}${t.is_late ? ' · 지났어요' : ''}` : '마감 없음'))))) : h('div', { class: 'empty' }, '아직 할 일이 없어요.')),
      h('section', { style: { flex: '2 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: '10px' } },
        h('b', null, '메모'),
        s.memos.length ? s.memos.map((m) => memoCard(m, { compact: true })) : h('div', { class: 'empty' }, `아직 이 스페이스에 남긴 메모가 없어요. 메모에 #${s.name} 태그를 붙이면 여기 모여요.`))));
}

// ---------- 메모 ----------
function tagColor(tag) { const s = state.spaces.find((x) => x.name === tag); return s ? s.color : 'var(--mute)'; }

function memoCard(m, { compact = false } = {}) {
  const t = seoul(m.created_at);
  const linkTitle = m.linked_task_title || m.linked_plan_title;
  return h('div', { class: 'memo-card' },
    h('div', { class: 'memo-top' },
      h('span', null, compact ? `${mdShort(t.date)} · ${t.time}` : t.time),
      h('span', { class: 'memo-tags' }, m.tags.map((g) => h('button', { type: 'button', class: 'memo-tag', style: { color: tagColor(g) }, onClick: () => go('notes', { memoTag: g }) }, `#${g}`))),
      compact ? null : h('button', { type: 'button', class: 'btn-text danger', 'aria-label': '메모 지우기', onClick: async () => {
        if (!confirm('이 메모를 지울까요? 되돌릴 수 없어요.')) return;
        try { await api('DELETE', `/memos/${m.id}`); toast('메모를 지웠어요'); await refreshSpaces(); render(); } catch (e) { fail(e); }
      } }, '지우기')),
    m.body ? h('div', { class: 'memo-body' }, m.body) : null,
    m.checklist.map((c, i) => h('label', { class: 'memo-check' },
      h('input', { type: 'checkbox', checked: c.done, onChange: async (e) => {
        try { await api('PATCH', `/memos/${m.id}/checklist/${i}`, { done: e.target.checked }); e.target.nextSibling.classList.toggle('done-text', e.target.checked); } catch (err) { e.target.checked = !e.target.checked; fail(err); }
      } }),
      h('span', { class: c.done ? 'done-text' : '' }, c.text))),
    linkTitle ? h('button', { type: 'button', class: 'memo-link', onClick: () => {
      if (m.linked_task_id) goTask(m.linked_task_plan_id, m.linked_task_id);
      else go('plan', { planId: m.linked_plan_id, filter: 'all', q: '' });
    } }, '↳ ', h('span', { class: 'one' }, linkTitle)) : null);
}

function dayLabel(d) {
  if (d === state.today) return `오늘 · ${md(d)}`;
  if (d === addDays(state.today, -1)) return `어제 · ${md(d)}`;
  return md(d);
}

async function viewNotes() {
  const qs = state.memoTag ? `?tag=${encodeURIComponent(state.memoTag)}` : '';
  const r = await api('GET', `/memos${qs}`);
  const ta = h('textarea', { 'aria-label': '새 메모', placeholder: '떠오른 걸 바로 적어 두세요', rows: 3, maxlength: 5000 });
  const insert = (s) => () => {
    const a = ta.selectionStart; const b = ta.selectionEnd;
    ta.value = ta.value.slice(0, a) + s + ta.value.slice(b);
    ta.focus(); ta.selectionStart = ta.selectionEnd = a + s.length;
  };
  const save = async () => {
    try {
      if (!ta.value.trim()) throw new Error('메모를 적어 주세요.');
      const m = await api('POST', '/memos', { body: ta.value });
      toast(m.link_text && !m.link_found ? `'${m.link_text}'과(와) 같은 이름의 계획·할 일이 없어 연결은 빠졌어요` : '남겼어요');
      await refreshSpaces(); render();
    } catch (e) { fail(e); }
  };
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); } });

  // 날짜별로 묶기
  const groups = [];
  for (const m of r.memos) {
    const d = seoul(m.created_at).date;
    const g = groups[groups.length - 1];
    if (g && g.date === d) g.items.push(m); else groups.push({ date: d, items: [m] });
  }

  // 최근 12주 잔디 (월요일 시작, 7행)
  const heatBy = Object.fromEntries(r.heat.map((x) => [x.date, x.n]));
  const gridStart = addDays(mondayOf(r.today), -77);
  const maxN = Math.max(1, ...r.heat.map((x) => x.n));
  const cells = Array.from({ length: 84 }, (_, i) => {
    const d = addDays(gridStart, i); const n = heatBy[d] || 0;
    const future = d > r.today;
    return h('span', { class: 'heat-cell', title: future ? '' : `${md(d)} · ${n}건`,
      style: { background: n ? 'var(--dark)' : 'var(--line)', opacity: future ? 0.25 : n ? String(0.3 + 0.7 * (n / maxN)) : '1' } });
  });
  const monthPrefix = r.today.slice(0, 7);
  const monthDays = r.heat.filter((x) => x.date.startsWith(monthPrefix) && x.n > 0).length;
  let streak = 0; let d = heatBy[r.today] ? r.today : addDays(r.today, -1);
  while (heatBy[d]) { streak++; d = addDays(d, -1); }

  const node = h('div', { class: 'row' },
    h('section', { class: 'today-left' },
      h('div', { style: { display: 'flex', alignItems: 'baseline', gap: '10px' } },
        h('h1', { class: 'h-big' }, '메모'),
        state.memoTag ? h('button', { type: 'button', class: 'pill', style: { minHeight: '32px' }, onClick: () => go('notes', { memoTag: null }) }, `#${state.memoTag} ✕`) : null),
      h('div', { class: 'memo-input' },
        ta,
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginTop: '6px' } },
          h('button', { type: 'button', class: 'chip', onClick: insert('#') }, '# 태그'),
          h('button', { type: 'button', class: 'chip', onClick: insert('[[') }, '[[ 계획·할 일 연결'),
          h('button', { type: 'button', class: 'chip', onClick: insert('\n- [ ] ') }, '☐ 체크리스트'),
          h('span', { class: 'small mute' }, '[[제목]]은 같은 이름의 할 일·계획에 연결돼요'),
          h('button', { type: 'button', class: 'btn-dark', style: { marginLeft: 'auto', minHeight: '36px' }, onClick: save }, '남기기'))),
      h('div', { class: 'memo-stream scr' },
        groups.length ? groups.map((g) => h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
          h('div', { class: 'small mute', style: { fontWeight: 600, padding: '6px 2px 0' } }, dayLabel(g.date)),
          g.items.map((m) => memoCard(m)))) : h('div', { class: 'empty' }, state.memoTag ? `#${state.memoTag} 메모가 없어요.` : '아직 남긴 메모가 없어요. 위에 적고 남기기를 눌러 보세요.'))),
    h('aside', { class: 'today-right scr' },
      h('div', { class: 'card list-card' },
        h('b', null, '기록한 날'), h('div', { class: 'small mute', style: { margin: '2px 0 12px' } }, '최근 12주 · 메모와 실행 기록 · 진할수록 많이 남긴 날'),
        h('div', { class: 'heat', role: 'img', 'aria-label': `최근 12주 동안 기록한 날 ${r.heat.filter((x) => x.n).length}일` }, cells),
        h('div', { style: { fontSize: '12px', marginTop: '12px' } }, '이번 달 ', h('b', null, `${monthDays}일`), ' 기록 · 연속 ', h('b', null, `${streak}일`))),
      h('div', { class: 'card list-card' },
        h('b', null, '태그'),
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '10px' } },
          r.tags.length ? r.tags.map((t) => h('button', { type: 'button', class: 'tag-pill', 'aria-pressed': state.memoTag === t.tag ? 'true' : 'false', onClick: () => go('notes', { memoTag: state.memoTag === t.tag ? null : t.tag }) },
            `#${t.tag} `, h('span', { class: 'mute' }, t.n))) : h('span', { class: 'small mute' }, '메모에 #태그를 붙이면 여기 모여요'))),
      h('div', { class: 'hint-card' },
        h('div', { class: 'lbl' }, '1년 전 오늘'),
        r.year_ago.length ? r.year_ago.map((m) => h('p', null, m.body || m.checklist.map((c) => c.text).join(', ')))
          : h('p', null, '아직 기록이 없어요. 오늘 남긴 메모가 내년 이맘때 여기 떠요.'))));
  if (state.focusMemo) { state.focusMemo = false; setTimeout(() => ta.focus(), 0); }
  return node;
}

// ---------- 설정 ----------
const THEMES = {
  paper: ['Paper & Red', ['#E9E9E7', '#F7F7F7', '#FFFFFF', '#FBD9D3', '#161616']],
  oasis: ['Muted Oasis', ['#819B85', '#EAE5D3', '#F4F1E6', '#C3C0AA', '#52796C']],
  lav: ['Lavender Mood', ['#A49AB4', '#EEEAF0', '#F8F6F1', '#B9C4D2', '#6E6390']],
  ink: ['Oat & Ink', ['#5A554F', '#E4E0D5', '#EFECE4', '#D42A19', '#111111']],
  rose: ['Rose White', ['#F1E4E0', '#FBF6F4', '#FFFFFF', '#E9CFC7', '#9A5248']],
  night: ['Night', ['#0E0F0E', '#161716', '#1B1C1B', '#A3A39E', '#C9D7A3']],
};
const FONTS = {
  noto: ['기본 고딕 · Noto Sans KR', "Inter, 'Noto Sans KR', sans-serif"],
  plex: ['단정한 고딕 · IBM Plex Sans KR', "'IBM Plex Sans KR', sans-serif"],
  gowun: ['둥근 손글씨 느낌 · 고운돋움', "'Gowun Dodum', sans-serif"],
  myeongjo: ['일기장 명조 · 나눔명조', "'Nanum Myeongjo', serif"],
};
const SIZES = { s: ['작게', '13px'], m: ['보통', '14px'], l: ['크게', '16px'] };

async function saveSetting(patch) {
  try { state.settings = await api('PUT', '/settings', patch); applySettings(); render(); } catch (e) { fail(e); }
}
async function viewSettings() {
  const s = state.settings;
  const plans = await api('GET', '/plans');
  const title = h('input', { id: 'diary-title', type: 'text', maxlength: 20, value: s.diary_title });
  title.addEventListener('change', () => saveSetting({ diary_title: title.value }));
  return h('div', { class: 'settings' },
    h('h1', { class: 'h-page' }, '설정'),
    h('button', { type: 'button', class: 'help-link', onClick: () => go('help') },
      icon('M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17v.5', 22),
      h('span', null, h('b', null, '사용법 보기'), h('small', null, '처음이라면 여기서 Plan-Do-See 쓰는 순서를 확인하세요')),
      h('span', { 'aria-hidden': 'true', style: { fontSize: '18px' } }, '›')),
    viewAccount(),
    h('section', null, h('label', { for: 'diary-title', style: { fontWeight: 700 } }, '다이어리 이름'), title, h('div', { class: 'small mute' }, '왼쪽 위와 로그인 화면 명찰에 보여요 · 20자까지')),
    h('section', null,
      h('div', null, h('b', null, '테마'), h('div', { class: 'mute', style: { fontSize: '13px', marginTop: '4px' } }, '고르면 배경부터 버튼까지 전체 색이 바뀌어요')),
      h('div', { class: 'theme-grid' }, Object.entries(THEMES).map(([k, [name, sw]]) => h('button', { type: 'button', class: 'theme-btn', 'aria-pressed': s.theme === k ? 'true' : 'false', onClick: () => saveSetting({ theme: k }) },
        h('div', { class: 'theme-sw' }, sw.map((c) => h('div', { style: { background: c } }))),
        h('div', { class: 'nm' }, h('b', null, name), h('span', { class: 'small mute' }, s.theme === k ? '사용 중' : '')))))),
    h('section', null, h('b', null, '글씨체'),
      h('div', { class: 'font-grid' }, Object.entries(FONTS).map(([k, [name, css]]) => h('button', { type: 'button', class: 'font-btn', 'aria-pressed': s.font === k ? 'true' : 'false', onClick: () => saveSetting({ font: k }) },
        h('div', { class: 'sample', style: { fontFamily: css } }, '가나다 Aa 16'), h('div', { class: 'small mute', style: { marginTop: '6px' } }, name))))),
    h('section', null, h('b', null, '글자 크기'),
      h('div', { class: 'seg' }, Object.entries(SIZES).map(([k, [label, px]]) => h('button', { type: 'button', 'aria-pressed': s.font_size === k ? 'true' : 'false', style: { fontSize: px }, onClick: () => saveSetting({ font_size: k }) }, label)))),
    h('section', { class: 'rows-card' },
      h('div', null, h('span', null, '한 주의 시작'), h('b', null, '월요일')),
      h('div', null, h('span', null, '시간대'), h('b', null, '서울 (UTC+9)')),
      h('div', null, h('span', null, '내 데이터 전체를 파일 하나로 받기'), h('a', { class: 'btn-dark', href: '/api/export', style: { display: 'inline-flex', alignItems: 'center', textDecoration: 'none' } }, '내보내기 (.json)'))),
    bulkDelete(plans));
}

// 계정: 아이디, 비밀번호 바꾸기, 로그아웃, 계정 삭제 (확인 상자에서 아이디를 입력해야 지워짐)
function viewAccount() {
  const loginId = (state.user && state.user.login_id) || '';
  const pw = (id, label, auto) => h('input', { id, type: 'password', 'aria-label': label, placeholder: label, autocomplete: auto, maxlength: 72 });
  const pwForm = h('form', { class: 'pw-grid', hidden: true },
    pw('pw-cur', '지금 비밀번호', 'current-password'),
    pw('pw-new', '새 비밀번호 (8자 이상)', 'new-password'),
    pw('pw-new2', '새 비밀번호 확인', 'new-password'),
    h('div', { class: 'foot' }, h('span', null, '바꾸면 다른 기기에 남아 있는 로그인도 모두 풀려요'), h('button', { type: 'submit', class: 'btn-dark', style: { minHeight: '36px' } }, '저장')));
  pwForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const r = await authCall('POST', '/password', {
        current_password: $('pw-cur').value, new_password: $('pw-new').value, new_password_confirm: $('pw-new2').value });
      pwForm.reset(); pwForm.hidden = true; pwBtn.setAttribute('aria-expanded', 'false');
      toast(`비밀번호를 바꿨어요. 다른 기기 로그인 ${r.other_sessions_signed_out}개를 풀었어요.`);
    } catch (err) { fail(err); }
  });
  const pwBtn = h('button', { type: 'button', class: 'btn-line', 'aria-expanded': 'false', 'aria-controls': 'pw-form', onClick: () => {
    pwForm.hidden = !pwForm.hidden; pwBtn.setAttribute('aria-expanded', String(!pwForm.hidden)); if (!pwForm.hidden) $('pw-cur').focus();
  } }, '바꾸기');
  pwForm.id = 'pw-form';

  const typed = h('input', { type: 'text', 'aria-label': '확인을 위해 아이디 입력', placeholder: loginId, autocomplete: 'off', maxlength: 30 });
  const confirmBox = h('div', { class: 'confirm-box', role: 'alertdialog', 'aria-label': '계정 삭제 확인', hidden: true },
    h('b', null, '정말 계정을 지울까요?'),
    h('p', null, '계획, 할 일, 기록, 메모, 돌아보기 일기가 모두 함께 지워지고 되돌릴 수 없어요. 필요하면 먼저 내보내기로 받아 두세요.'),
    h('label', { class: 'small mute', style: { display: 'flex', flexDirection: 'column', gap: '4px' } }, '확인을 위해 아이디를 입력하세요', typed),
    h('div', { class: 'acts' },
      h('button', { type: 'button', class: 'btn-line', onClick: () => { confirmBox.hidden = true; typed.value = ''; } }, '취소'),
      h('button', { type: 'button', class: 'btn-danger-fill', onClick: async () => {
        try {
          await authCall('DELETE', '/account', { confirm_login_id: typed.value });
          try { localStorage.removeItem('pds.diaryTitle'); localStorage.removeItem('pds.quickPlan'); } catch { /* 무시 */ }
          location.replace('/login');
        } catch (err) { fail(err); }
      } }, '계정과 자료 모두 지우기')));
  return h('section', null,
    h('b', null, '계정'),
    h('div', { class: 'rows-card' },
      h('div', null, h('span', null, '아이디'), h('b', { class: 'num', style: { fontWeight: 500 } }, loginId)),
      h('div', null, h('span', null, '비밀번호'), pwBtn),
      pwForm,
      h('div', null, h('span', null, '로그아웃'), h('button', { type: 'button', class: 'btn-line', onClick: logout }, '로그아웃')),
      h('div', null,
        h('span', null, '계정 삭제', h('span', { class: 'sub' }, '계정을 지우면 계획, 할 일, 기록, 메모가 모두 함께 지워지고 되돌릴 수 없어요')),
        h('button', { type: 'button', class: 'btn-danger', style: { minHeight: '36px' }, onClick: () => { confirmBox.hidden = false; typed.focus(); } }, '계정 삭제')),
      confirmBox));
}

// 계획 한번에 지우기: 본인 계획만, 서버에서 한 트랜잭션으로 (스키마 v3 bulk_delete)
function bulkDelete(plans) {
  const sel = new Set();
  const countEl = h('span', { class: 'small mute', style: { flex: 'none' } });
  const msg = h('span', { class: 'small mute', style: { flex: 1 } }, plans.length ? '지울 계획을 골라 주세요' : '지울 계획이 없어요');
  const askBtn = h('button', { type: 'button', class: 'btn-danger', disabled: true }, '선택한 계획 지우기');
  const boxes = plans.map((p) => h('input', { type: 'checkbox', 'data-id': p.id, onChange: (e) => { if (e.target.checked) sel.add(p.id); else sel.delete(p.id); sync(); } }));
  const all = h('input', { type: 'checkbox', disabled: !plans.length, onChange: (e) => { for (const b of boxes) { b.checked = e.target.checked; if (b.checked) sel.add(b.dataset.id); else sel.delete(b.dataset.id); } sync(); } });
  const confirmBox = h('div', { class: 'confirm-box', role: 'alertdialog', 'aria-label': '계획 삭제 확인', hidden: true });
  function sync() {
    countEl.textContent = `${sel.size}개 선택됨`;
    all.checked = plans.length > 0 && sel.size === plans.length;
    askBtn.disabled = sel.size === 0;
    confirmBox.hidden = true;
  }
  askBtn.addEventListener('click', () => {
    const chosen = plans.filter((p) => sel.has(p.id));
    const taskN = chosen.reduce((a, p) => a + p.task_count, 0);
    const go2 = h('button', { type: 'button', class: 'btn-danger-fill' }, '지우기');
    go2.addEventListener('click', async () => {
      go2.disabled = true;
      try {
        const r = await api('POST', '/plans/bulk-delete', { plan_ids: chosen.map((p) => p.id) });
        if (chosen.some((p) => p.id === state.planId)) state.planId = null;
        toast(`계획 ${r.deleted}개와 할 일 ${r.tasks}개를 지웠어요`);
        await refreshSpaces(); render();
      } catch (err) { go2.disabled = false; fail(err); }
    });
    confirmBox.replaceChildren(
      h('b', null, `계획 ${chosen.length}개를 지울까요?`),
      h('p', null, `계획에 들어 있는 할 일 ${taskN}개와 실행 기록, 완료 기록, 수정 이력이 함께 지워지고 되돌릴 수 없어요.`),
      h('p', { style: { color: 'var(--danger)', fontWeight: 600 } }, '5일 관찰 기간 중이라면 지우지 마세요. 관찰 기록도 같이 사라져요.'),
      h('div', { class: 'acts' }, h('button', { type: 'button', class: 'btn-line', onClick: () => { confirmBox.hidden = true; } }, '취소'), go2));
    confirmBox.hidden = false;
    go2.focus();
  });
  sync();
  return h('section', null,
    h('div', null, h('b', null, '계획 한번에 지우기'),
      h('div', { class: 'mute', style: { fontSize: '13px', marginTop: '4px' } }, '고른 계획과 그 안의 할 일·실행 기록이 함께 지워져요. 지우기 전에 내보내기로 백업해 두세요.')),
    h('div', { class: 'rows-card' },
      h('label', { class: 'sel' }, all, h('span', null, h('b', null, '전체 선택')), countEl),
      plans.map((p, i) => h('label', { class: 'sel' }, boxes[i], h('span', { class: 'one' }, p.title), h('span', { class: 'small mute', style: { whiteSpace: 'nowrap' } }, `할 일 ${p.task_count}개`))),
      h('div', null, msg, askBtn),
      confirmBox));
}

// ---------- 사용법 ----------
function viewHelp() {
  const steps = [
    ['계획 · 할 일', '계획 만들기', '기간, 우선순위, 이렇게 되면 성공(성공 기준), 예상 시간을 정해요. 나중에 고쳐도 처음 세운 계획은 \'이 계획이 걸어온 길\'에 남아요.'],
    ['계획 · 할 일', '할 일 넣기', '계획 안에 할 일을 추가하고 마감일, 우선순위, 태그, 예상 시간을 적어요. 오늘 화면의 빠른 추가 칸에 \'내일 3시 스키마 설계 #업무\'처럼 적어도 돼요.'],
    ['오늘', '하면서 기록하기', '할 일을 시작하면 타이머가 돌아가요. 끝내기를 누르면 실제로 걸린 시간이 타임라인 오른쪽 칸에 쌓여요.'],
    ['오늘', '막히면 바로 남기기', '\'막혔어요\'를 누르고 이유를 한 줄 적어요. 돌아보기의 막힘 숫자가 이 기록에서 나와요.'],
    ['돌아보기', '한 주 돌아보기', '숫자 카드를 누르면 그 숫자가 어떤 기록에서 나왔는지 보여요. 기분을 고르고 잘 된 것, 아쉬운 것을 적어요.'],
    ['돌아보기', '다음 주로 넘기기', '\'다음 주엔 이렇게\'에 한 줄을 쓰고 \'다음 주 계획에 넣기\'를 누르면 계획의 할 일이 되고, 다음 주 오늘 화면에 다시 떠요.'],
    ['메모 · 설정', '나에게 맞추기', '떠오른 생각은 메모에 #태그와 함께 남기고, 설정에서 이름, 테마, 글씨체, 글자 크기를 바꿔요.'],
  ];
  const faq = [
    ['완료를 실수로 눌렀어요', '체크를 한 번 더 누르면 완료가 취소되고, 돌아보기 숫자도 함께 돌아가요.'],
    ['다른 사람이 내 다이어리를 볼 수 있나요?', '로그인한 본인만 볼 수 있어요. 남의 계정 자료는 열리지 않아요.'],
    ['기록을 옮기거나 백업하고 싶어요', '설정 › 내보내기(.json)로 내 자료 전체를 파일 하나로 받을 수 있어요.'],
  ];
  const tone = (i) => (i < 2 ? ['var(--chip)', 'var(--chip-ink)'] : i < 4 ? ['var(--dark)', 'var(--dark-ink)'] : ['var(--side)', 'var(--ink)']);
  return h('div', { class: 'settings', style: { gap: '18px' } },
    h('button', { type: 'button', class: 'btn-text', style: { alignSelf: 'flex-start', fontSize: '13px', padding: '6px 0' }, onClick: () => go('settings') }, '‹ 설정으로'),
    h('div', null, h('h1', { class: 'h-page', style: { fontWeight: 650 } }, '사용법'), h('div', { class: 'mute', style: { marginTop: '6px' } }, '계획하고(Plan), 하고(Do), 돌아보는(See) 순서대로 따라 해 보세요')),
    h('ol', { style: { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '18px' } },
      steps.map(([where, t, b], i) => h('li', { class: 'help-step' },
        h('div', { class: 'n', 'aria-hidden': 'true', style: { background: tone(i)[0], color: tone(i)[1] } }, i + 1),
        h('div', { style: { minWidth: 0 } }, h('div', { class: 'where' }, where), h('b', { style: { display: 'block', marginTop: '2px' } }, t), h('p', null, b))))),
    h('div', { class: 'faq' }, h('b', null, '자주 묻는 것'),
      faq.map(([q, a]) => h('div', null, h('div', { style: { fontWeight: 600 } }, q), h('p', null, a)))));
}

// ---------- 검색하거나 이동하기 (Ctrl/⌘K) ----------
// 화면 이름으로 바로 이동 + 내 계획·할 일·메모 검색 (/api/search, 본인 자료만)
function openPalette() {
  const dlg = $('pal');
  if (dlg.open) return;
  setMenu(false);
  const input = h('input', { type: 'search', 'aria-label': '검색어', placeholder: '계획·할 일·메모를 찾거나 화면 이름을 적어요', autocomplete: 'off', maxlength: 100,
    role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'pal-list' });
  const list = h('div', { class: 'pal-list', id: 'pal-list', role: 'listbox', 'aria-label': '결과' });
  let items = []; let idx = 0; let seq = 0; let deb;
  const screens = [
    ...NAV.map(([id, label]) => [label, () => go(id)]),
    ['설정', () => go('settings')], ['사용법', () => go('help')],
    ...state.spaces.map((sp) => [`스페이스 · ${sp.name}`, () => go('space', { spaceId: sp.id })]),
  ];
  const close = () => dlg.close();
  const pick = (fn) => { close(); fn(); };
  const mark = () => items.forEach((it, i) => { it.el.setAttribute('aria-selected', i === idx ? 'true' : 'false'); if (i === idx) { it.el.scrollIntoView({ block: 'nearest' }); input.setAttribute('aria-activedescendant', it.el.id); } });
  function draw(groups) {
    items = []; idx = 0;
    const kids = [];
    for (const [label, rows] of groups) {
      if (!rows.length) continue;
      kids.push(h('div', { class: 'pal-grp', role: 'presentation' }, label));
      for (const [t, meta, fn] of rows) {
        const el = h('button', { type: 'button', class: 'pal-item', role: 'option', id: `pal-${items.length}`, tabindex: '-1', onClick: () => pick(fn) },
          h('span', { class: 't one' }, t), meta ? h('span', { class: 'm one' }, meta) : null);
        items.push({ el, fn }); kids.push(el);
      }
    }
    list.replaceChildren(...(kids.length ? kids : [h('div', { class: 'pal-empty' }, input.value.trim() ? '찾는 자료가 없어요.' : '')]));
    mark();
  }
  async function update() {
    const q = input.value.trim(); const ql = q.toLowerCase();
    const scr = screens.filter(([l]) => !q || l.toLowerCase().includes(ql)).map(([l, fn]) => [l, '화면', fn]);
    if (!q) { draw([['화면으로 이동', scr]]); return; }
    draw([['화면으로 이동', scr]]);
    const my = ++seq;
    try {
      const r = await api('GET', `/search?q=${encodeURIComponent(q)}`);
      if (my !== seq) return;
      draw([
        ['화면으로 이동', scr],
        ['계획', r.plans.map((p) => [p.title, `${mdShort(p.start_date)} – ${mdShort(p.end_date)}`, () => go('plan', { planId: p.id, filter: 'all', q: '' })])],
        ['할 일', r.tasks.map((t) => [t.title, `${t.plan_title}${t.status === 'done' ? ' · 완료' : ''}`, () => goTask(t.plan_id, t.id)])],
        ['메모', r.memos.map((m) => [(m.body || '').split('\n')[0] || '(체크리스트)', `${mdShort(seoul(m.created_at).date)}${m.tags.length ? ' · #' + m.tags.join(' #') : ''}`, () => go('notes', { memoTag: null })])],
      ]);
    } catch (e) { if (my === seq) fail(e); }
  }
  input.addEventListener('input', () => { clearTimeout(deb); deb = setTimeout(update, 180); });
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); if (items.length) { idx = (idx + 1) % items.length; mark(); } }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (items.length) { idx = (idx - 1 + items.length) % items.length; mark(); } }
    else if (e.key === 'Enter') { e.preventDefault(); clearTimeout(deb); if (items[idx]) pick(items[idx].fn); }
  });
  dlg.replaceChildren(h('div', { class: 'pal' },
    h('label', { class: 'pal-in' }, icon(SEARCH_ICON, 16), input),
    list,
    h('div', { class: 'pal-foot' }, h('span', null, '↑↓ 고르기'), h('span', null, 'Enter 열기'), h('span', null, 'Esc 닫기'))));
  dlg.onclick = (e) => { if (e.target === dlg) close(); };
  dlg.showModal();
  update();
  input.focus();
}

// ---------- 시작 ----------
async function boot() {
  $('btn-new').addEventListener('click', () => { setMenu(false); newRecordMenu(); });
  $('btn-new-m').addEventListener('click', () => { setMenu(false); newRecordMenu(); });
  $('btn-menu').addEventListener('click', () => setMenu(!document.querySelector('.side').classList.contains('open')));
  $('btn-settings').addEventListener('click', () => go('settings'));
  $('btn-logout').addEventListener('click', logout);
  $('btn-search').addEventListener('click', openPalette);
  const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  $('search-key').textContent = mac ? '⌘K' : 'Ctrl K';
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      if ($('dlg').open) return;
      openPalette();
    }
  });
  try {
    const b = await api('GET', '/bootstrap');
    state.settings = b.settings; state.spaces = b.spaces; state.today = b.today; state.counts = b.counts; state.user = b.user;
    applySettings();
    await render();
  } catch (err) {
    $('view').replaceChildren(h('div', { class: 'empty' }, '서버에 연결하지 못했어요. 잠시 뒤 새로고침해 주세요. (', err.message, ')'));
  }
}
boot();
