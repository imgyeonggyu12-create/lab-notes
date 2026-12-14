'use strict';
const API = (window.API_URL || '').trim();
const STAGES = ['주제 설정', '문헌 검토', '자료 구축', '분석·실험', '논문 작성', '투고·심사'];
const TEMPLATES = {
  '자유 형식': '',
  '실험·분석 기록': '# 목적\n\n# 자료\n- \n\n# 방법·설정\n- \n\n# 결과\n- \n\n# 해석 및 다음 작업\n- ',
  '논문 리뷰': '# 서지정보 (저자, 연도, 학술지, DOI)\n\n# 연구 목적\n\n# 자료·방법\n\n# 주요 결과\n\n# 한계\n\n# 내 연구에 적용할 점\n- ',
  '미팅 정리': '# 논의 내용\n- \n\n# 결정 사항\n- \n\n# 후속 작업\n- '
};
const $ = s => document.querySelector(s);

/* ---------- 날짜 ---------- */
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return ymd(d); };
const today = () => ymd(new Date());
const monday = s => { const d = parse(s); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return ymd(d); };
const md = s => { const d = parse(s); return `${d.getMonth() + 1}/${d.getDate()}`; };
const weekLabel = w => `${md(w)} ~ ${md(addDays(w, 6))}`;
const daysLeft = s => Math.round((parse(s) - parse(today())) / 86400000);
const dday = s => { const n = daysLeft(s); return n === 0 ? 'D-DAY' : n > 0 ? `D-${n}` : `D+${-n}`; };
const stamp = iso => { const d = new Date(iso); return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const uid = type => `${type}:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/* ---------- 저장소 ---------- */
const store = {
  get(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } },
  set(k, v) { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch (e) {} }
};
let token = store.get('ln.token');
let memory = null; // localStorage를 못 쓰는 환경 대비

async function call(action, body = {}) {
  if (!API) return local(action, body);
  const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action, token, ...body }) });
  const j = await r.json();
  if (!j.ok) throw new Error(j.error);
  return j;
}

function local(action, body) {
  const db = memory || JSON.parse(store.get('ln.demo') || '{"members":[],"records":[]}');
  const keep = () => { memory = db; store.set('ln.demo', JSON.stringify(db)); };
  const me = decodeURIComponent(token.split('.')[0] || '');
  if (action === 'login') {
    if (!db.members.includes(body.name)) db.members.push(body.name);
    keep();
    return { ok: true, name: body.name, token: encodeURIComponent(body.name) + '.demo' };
  }
  if (action === 'state') return { ok: true, me: { name: me, admin: true }, members: db.members, records: db.records.filter(r => !r.private || r.owner === me) };
  if (action === 'saveMany') return { ok: true, records: body.records.map(record => local('save', { record }).record) };
  const i = db.records.findIndex(r => r.id === (body.id || body.record.id));
  if (action === 'remove') { if (i >= 0) db.records.splice(i, 1); keep(); return { ok: true }; }
  const now = new Date().toISOString();
  const rec = { ...body.record, owner: i >= 0 ? db.records[i].owner : me, created: i >= 0 ? db.records[i].created : now, updated: now, editor: me };
  i >= 0 ? db.records[i] = rec : db.records.push(rec);
  keep();
  return { ok: true, record: rec };
}

/* ---------- 상태 ---------- */
let S = { me: { name: '', admin: false }, members: [], records: [] };
let snapshot = '';
let loaded = false;
let writes = 0;
const ui = { project: '', person: '', week: monday(today()), note: '', q: '', who: '', mine: false, month: today().slice(0, 7), day: today() };
const drafts = {}; // 화면을 다시 그려도 입력 중인 글을 보존함

const all = type => S.records.filter(r => r.type === type);
const byId = id => S.records.find(r => r.id === id);
const canEdit = r => r.owner === S.me.name || (S.me.admin && !r.private);
const weeklyId = (name, week) => `weekly:${encodeURIComponent(name).slice(0, 90)}:${week}`;
const people = () => [...new Set([...S.members, ...all('project').flatMap(p => [p.lead, ...(p.members || [])]), ...all('log').flatMap(l => l.people || []), ...all('todo').map(t => t.who)])].filter(Boolean);
const projectName = id => (byId(id) || {}).alias || '';
const sortBy = key => (a, b) => String(a[key] || '').localeCompare(String(b[key] || ''));

async function refresh(force) {
  if (!token || writes) return;
  try {
    const j = await call('state');
    if (writes) return;
    const next = JSON.stringify([j.me, j.members, j.records, j.ai]);
    $('#sync').textContent = API ? `${stamp(new Date().toISOString()).split(' ')[1]} 동기화` : '';
    if (next === snapshot && !force) return;
    snapshot = next;
    S = j;
    loaded = true;
    render();
  } catch (e) {
    if (e.message === 'AUTH') return logout();
    $('#sync').textContent = '연결 안 됨';
    if (!loaded) $('#main').replaceChildren(el('div', { class: 'empty' }, `기록을 불러오지 못함. ${e.message}`));
  }
}

async function save(record, message = '저장함') {
  writes++;
  try {
    const { record: saved } = await call('save', { record });
    const i = S.records.findIndex(r => r.id === saved.id);
    i >= 0 ? S.records[i] = saved : S.records.push(saved);
    snapshot = '';
    toast(message);
    return saved;
  } catch (e) {
    if (e.message === 'AUTH') logout(); else toast(`저장 실패. ${e.message}`);
    return null;
  } finally { writes--; }
}

async function remove(id, label) {
  if (!confirm(`${label}을(를) 삭제함. 계속할지 확인 바람.`)) return false;
  writes++;
  try {
    await call('remove', { id });
    S.records = S.records.filter(r => r.id !== id);
    snapshot = '';
    toast('삭제함');
    return true;
  } catch (e) { toast(`삭제 실패. ${e.message}`); return false; }
  finally { writes--; render(); }
}

/* ---------- DOM ---------- */
function el(tag, attrs, ...children) {
  const n = document.createElement(tag);
  let value;
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'value') value = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false && c !== ''));
  if (value !== undefined) n.value = value;
  return n;
}
const btn = (label, onclick, cls) => el('button', { type: 'button', class: cls, onclick }, label);
const empty = text => el('div', { class: 'empty' }, text);

function draftField(tag, key, attrs, initial = '') {
  return el(tag, { ...attrs, 'data-draft': key, value: key in drafts ? drafts[key] : initial, oninput: e => { drafts[key] = e.target.value; } });
}
const clearDrafts = prefix => Object.keys(drafts).filter(k => k.startsWith(prefix)).forEach(k => delete drafts[k]);

let toastTimer;
function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), 2600);
}

/* 간단 서식. # 제목, - 목록, 주소 자동 링크 (innerHTML 미사용) */
function linkify(text) {
  return text.split(/(https?:\/\/[^\s<>"']+)/g).map((p, i) => i % 2 ? el('a', { href: p, target: '_blank', rel: 'noopener noreferrer' }, p) : p);
}
function rich(text) {
  const out = [];
  let list = null;
  for (const line of String(text || '').split('\n')) {
    const item = line.match(/^\s*[-•]\s+(.*)/);
    if (item) {
      if (!list) out.push(list = el('ul'));
      list.append(el('li', null, linkify(item[1])));
      continue;
    }
    list = null;
    const h = line.match(/^#+\s+(.*)/);
    out.push(h ? el('h3', null, h[1]) : el('p', null, linkify(line)));
  }
  return out;
}

/* ---------- 대화상자 ---------- */
function openForm({ title, body, onSave, onDelete, wide }) {
  const d = $('#dialog');
  d.className = wide ? 'wide' : '';
  const submit = el('button', { class: 'primary' }, '저장');
  const form = el('form', { class: 'form', onsubmit: async e => {
    e.preventDefault();
    submit.disabled = true;
    const ok = await onSave(new FormData(form));
    submit.disabled = false;
    if (ok) { d.close(); render(); }
  } }, body, el('div', { class: 'actions' }, submit, btn('닫기', () => d.close()),
    onDelete && btn('삭제', async () => { if (await onDelete()) d.close(); }, 'link')));
  d.replaceChildren(el('h2', null, title), form);
  d.showModal();
}
const field = (label, control) => el('label', null, label, control);
const memberSelect = (name, value, blank) => el('select', { name, value }, blank && el('option', { value: '' }, blank), people().map(m => el('option', { value: m }, m)));

function researchForm(r) {
  const x = r || { stage: 0, progress: 0 };
  const out = el('output', null, `${x.progress}%`);
  openForm({
    title: r ? '연구 수정' : '연구 추가',
    body: [
      field('연구 제목', el('input', { name: 'title', required: true, maxlength: 120, value: x.title || '' })),
      el('div', { class: 'row2' },
        field('현재 단계', el('select', { name: 'stage', value: String(x.stage) }, STAGES.map((s, i) => el('option', { value: String(i) }, s)))),
        field('목표 (학술지, 학회, 마감 등)', el('input', { name: 'goal', maxlength: 120, value: x.goal || '' }))),
      field('전체 진척률', el('input', { type: 'range', name: 'progress', min: 0, max: 100, step: 5, value: String(x.progress), oninput: e => { out.textContent = `${e.target.value}%`; } })),
      out,
      field('지금 하는 작업', el('textarea', { name: 'now', maxlength: 2000, value: x.now || '' })),
      field('막힌 점·도움 필요', el('textarea', { name: 'blocker', maxlength: 2000, value: x.blocker || '' })),
      field('관련 링크 (자료, 코드, 원고)', el('textarea', { name: 'links', maxlength: 2000, value: x.links || '' }))
    ],
    onSave: f => save({ ...x, id: x.id || uid('research'), type: 'research', title: f.get('title').trim(), stage: Number(f.get('stage')), progress: Number(f.get('progress')), goal: f.get('goal'), now: f.get('now'), blocker: f.get('blocker'), links: f.get('links') }),
    onDelete: r && (() => remove(r.id, '연구'))
  });
}

function noteForm(n) {
  const key = `ln.note.${n ? n.id : 'new'}`;
  let x = n || { title: '', body: '', tags: '', date: today() };
  const backup = store.get(key);
  if (backup && confirm('저장하지 않은 작성본이 있음. 불러올지 확인 바람.')) x = { ...x, ...JSON.parse(backup) };
  const title = el('input', { name: 'title', required: true, maxlength: 150, value: x.title });
  const body = el('textarea', { name: 'body', rows: 16, maxlength: 20000, value: x.body });
  const tags = el('input', { name: 'tags', maxlength: 200, value: x.tags, placeholder: '예) 빈집, SAR, 논문리뷰' });
  const keep = () => store.set(key, JSON.stringify({ title: title.value, body: body.value, tags: tags.value }));
  [title, body, tags].forEach(c => c.addEventListener('input', keep));
  openForm({
    wide: true,
    title: n ? '노트 수정' : '새 노트',
    body: [
      !n && field('양식', el('select', { onchange: e => {
        if (body.value.trim() && !confirm('본문을 양식으로 바꿈. 계속할지 확인 바람.')) return;
        body.value = TEMPLATES[e.target.value]; keep();
      } }, Object.keys(TEMPLATES).map(t => el('option', null, t)))),
      field('제목', title),
      el('div', { class: 'row2' }, field('날짜', el('input', { type: 'date', name: 'date', required: true, value: x.date })), field('태그 (쉼표 구분)', tags)),
      field('본문 (# 제목, - 목록 사용 가능)', body),
      (!n || n.owner === S.me.name) && el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'private', checked: !!x.private }), '나만 보기')
    ],
    onSave: async f => {
      const saved = await save({ ...x, id: x.id || uid('note'), type: 'note', title: f.get('title').trim(), body: f.get('body'), tags: f.get('tags'), date: f.get('date'), private: f.get('private') === 'on' });
      if (saved) { store.set(key, ''); ui.note = saved.id; }
      return saved;
    },
    onDelete: n && (async () => { const ok = await remove(n.id, '노트'); if (ok) store.set(key, ''); return ok; })
  });
}

/* ---------- 공통 조각 ---------- */
function weekNav() {
  const move = n => { ui.week = n === 0 ? monday(today()) : addDays(ui.week, n * 7); render(); };
  return el('div', { class: 'week' },
    el('button', { type: 'button', 'aria-label': '이전 주', onclick: () => move(-1) }, '‹'),
    el('b', null, weekLabel(ui.week)),
    el('button', { type: 'button', 'aria-label': '다음 주', onclick: () => move(1) }, '›'),
    ui.week !== monday(today()) && btn('이번 주', () => move(0), 'link'));
}

function researchBlock(r, editable) {
  const line = (label, text, mark) => text && el('div', { class: 'line' }, el('b', null, label), el('div', { class: 'pre' }, mark ? el('mark', null, linkify(text)) : linkify(text)));
  return el('div', { class: 'research' },
    el('div', { class: 'rtitle' }, el('h3', null, r.title), r.goal && el('span', { class: 'small mute' }, r.goal),
      editable && canEdit(r) && btn('수정', () => researchForm(r), 'link'), el('span', { class: 'pct' }, `${Number(r.progress) || 0}%`)),
    el('div', { class: 'track', role: 'img', 'aria-label': `현재 단계 ${STAGES[r.stage]}` },
      STAGES.map((s, i) => el('span', { class: i < r.stage ? 'done' : i === r.stage ? 'now' : '' }, s))),
    line('진행', r.now), line('막힌 점', r.blocker, true), line('링크', r.links),
    el('div', { class: 'small mute' }, `${stamp(r.updated)} 갱신`));
}

function todoRow(t) {
  const late = !t.done && t.due && daysLeft(t.due) < 0;
  return el('div', { class: t.done ? 'todo done' : 'todo' },
    el('input', { type: 'checkbox', checked: !!t.done, 'aria-label': `${t.text} 완료`, onchange: async e => {
      await save({ ...t, done: e.target.checked, doneAt: e.target.checked ? today() : '' }, e.target.checked ? '완료 처리함' : '다시 열었음');
      render();
    } }),
    el('span', { class: 't' }, projectName(t.project) && el('span', { class: 'tag' }, projectName(t.project)), linkify(t.text)),
    el('span', { class: late ? 'small late' : 'small mute' }, [t.who || '공통', t.due && ` ${md(t.due)}까지`].filter(Boolean).join('')),
    btn('삭제', () => remove(t.id, '할 일'), 'link'));
}

function todoAdder(prefix) {
  const text = draftField('input', `${prefix}text`, { placeholder: '할 일 입력', maxlength: 300, 'aria-label': '할 일' });
  const who = el('select', { 'aria-label': '담당자', 'data-draft': `${prefix}who`, value: drafts[`${prefix}who`] || '', onchange: e => { drafts[`${prefix}who`] = e.target.value; } },
    el('option', { value: '' }, '공통'), people().map(m => el('option', { value: m }, m)));
  const due = draftField('input', `${prefix}due`, { type: 'date', 'aria-label': '기한' });
  return el('form', { class: 'inline', onsubmit: async e => {
    e.preventDefault();
    if (!text.value.trim()) return;
    if (await save({ id: uid('todo'), type: 'todo', text: text.value.trim(), who: who.value, due: due.value, done: false, week: ui.week }, '할 일 추가함')) { clearDrafts(prefix); render(); }
  } }, text, who, due, el('button', null, '추가'));
}

/* 랩미팅 메모. 한 줄씩 따로 저장해 동시에 적어도 덮어쓰지 않음 */
function memoColumn(about) {
  const list = all('memo').filter(m => m.week === ui.week && m.about === about).sort(sortBy('created'));
  const key = `memo.${ui.week}.${about}`;
  let sending = false;
  const input = draftField('textarea', key, { placeholder: '메모 입력 후 Enter', maxlength: 3000, 'aria-label': `${about || '전체'} 메모`, onkeydown: e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
  } });
  async function send() {
    const text = input.value.trim();
    if (!text || sending) return;
    sending = true;
    if (await save({ id: uid('memo'), type: 'memo', week: ui.week, about, text }, '메모함')) { delete drafts[key]; input.value = ''; render(); }
    sending = false;
  }
  return [
    list.map(m => el('div', { class: 'memo' }, el('div', { class: 'pre' }, linkify(m.text)),
      el('div', { class: 'meta' }, `${m.owner} ${stamp(m.created)}`,
        about && btn('할 일로', async () => { if (await save({ id: uid('todo'), type: 'todo', text: m.text.slice(0, 300), who: about, due: addDays(ui.week, 7), done: false, week: ui.week }, `${about} 할 일에 추가함`)) render(); }, 'link'),
        canEdit(m) && btn('삭제', () => remove(m.id, '메모'), 'link')))),
    el('div', { class: 'add' }, input, btn('남기기', send))
  ];
}

function weeklyFields(w) {
  return [['한 일', w.done], ['다음 할 일', w.next], ['막힌 점·질문', w.issue, true]]
    .filter(([, v]) => v)
    .map(([label, v, mark]) => el('div', { class: 'field' }, el('b', null, label), mark ? el('div', { class: 'pre' }, el('mark', null, linkify(v))) : el('div', null, rich(v))));
}

/* ---------- 홈 (달력 대시보드) ---------- */
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const holidayOf = date => (HOLIDAYS[date.slice(0, 4)] || {})[date.slice(5)] || '';

/* ---------- 일정 (색, 추가·수정·삭제) ---------- */
const COLORS = { blue: '파랑', red: '빨강', orange: '주황', green: '초록', purple: '보라', gray: '회색' };
const colorOf = e => Object.prototype.hasOwnProperty.call(COLORS, e.color) ? e.color : 'blue';
const dot = e => el('i', { class: `dot c-${colorOf(e)}` });
const swatches = (name, value, onchange) => el('div', { class: 'swatches', role: 'radiogroup', 'aria-label': '색' },
  Object.entries(COLORS).map(([key, label]) => el('input', { type: 'radio', name, value: key, checked: key === value, class: `c-${key}`, 'aria-label': label, title: label, onchange })));

function eventForm(event, date) {
  const x = event || { date: date || ui.day, color: 'blue', who: '' };
  openForm({
    title: event ? '일정 수정' : '일정 추가',
    body: [
      field('일정 이름', el('input', { name: 'title', required: true, maxlength: 120, value: x.title || '' })),
      el('div', { class: 'row2' }, field('날짜', el('input', { type: 'date', name: 'date', required: true, value: x.date })), field('대상', memberSelect('who', x.who || '', '공통'))),
      el('div', null, el('div', { class: 'small mute' }, '색'), swatches('color', colorOf(x)))
    ],
    onSave: async f => {
      const title = f.get('title').trim();
      if (!title) return false;
      const ok = await save({ ...x, id: x.id || uid('event'), type: 'event', title, date: f.get('date'), who: f.get('who'), color: f.get('color') }, event ? '일정 고침' : '일정 추가함');
      if (ok) { ui.day = f.get('date'); ui.month = ui.day.slice(0, 7); }
      return ok;
    },
    onDelete: event && (async () => { const ok = await remove(event.id, '일정'); if (ok) render(); return ok; })
  });
}

function dayItems(date) {
  return [
    ...all('event').filter(e => e.date === date).sort(sortBy('created')).map(e => ({ type: 'event', label: e.title, record: e })),
    ...all('todo').filter(t => t.due === date).sort(sortBy('created')).map(t => ({ type: t.done ? 'task done' : 'task', label: t.text, record: t }))
  ];
}

function calendar() {
  const first = `${ui.month}-01`;
  const start = addDays(first, -parse(first).getDay());
  const d = parse(first);
  const days = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  const cells = Math.ceil((d.getDay() + days) / 7) * 7;
  const move = n => { ui.month = ymd(new Date(d.getFullYear(), d.getMonth() + n, 1)).slice(0, 7); render(); };
  return el('div', { class: 'cal' },
    el('div', { class: 'cal-head' }, el('h1', null, `${d.getFullYear()}년 ${d.getMonth() + 1}월`),
      el('div', { class: 'week' }, el('button', { type: 'button', 'aria-label': '이전 달', onclick: () => move(-1) }, '‹'),
        btn('오늘', () => { ui.month = today().slice(0, 7); ui.day = today(); render(); }),
        el('button', { type: 'button', 'aria-label': '다음 달', onclick: () => move(1) }, '›'),
        btn('+ 일정', () => eventForm(), 'primary'))),
    el('div', { class: 'cal-grid' },
      WEEKDAYS.map(w => el('div', { class: 'cal-wd' }, w)),
      Array.from({ length: cells }, (_, i) => {
        const date = addDays(start, i);
        const items = dayItems(date);
        const holiday = holidayOf(date);
        const cls = ['cal-day', holiday && 'holiday', date.slice(0, 7) !== ui.month && 'out', date === today() && 'today', date === ui.day && 'sel', i % 7 === 0 && 'sun', i % 7 === 6 && 'sat'].filter(Boolean).join(' ');
        return el('div', { class: cls, onclick: () => { ui.day = date; render(); } },
          el('button', { type: 'button', class: 'num', 'aria-pressed': String(date === ui.day), 'aria-label': `${md(date)}${holiday && ` ${holiday}`} 일정 ${items.length}건` }, String(parse(date).getDate())),
          holiday && el('span', { class: 'hname', title: holiday }, holiday),
          items.slice(0, 3).map(x => x.type === 'event'
            ? el('button', { type: 'button', class: `chip event c-${colorOf(x.record)}`, title: `${x.label} (눌러서 수정)`, onclick: e => { e.stopPropagation(); ui.day = date; render(); eventForm(x.record); } }, x.label)
            : el('span', { class: `chip ${x.type}` }, x.label)),
          items.length > 3 && el('span', { class: 'more' }, `+${items.length - 3}`));
      })),
    el('div', { class: 'cal-key small mute' }, el('i', { class: 'dot c-blue' }), '일정 (색은 직접 선택)', el('i', { class: 'task' }), '할 일 기한',
      d.getFullYear() >= 2028 && el('span', null, d.getFullYear() > 2050 ? '공휴일은 2050년까지만 표시됨' : '2028년 이후 공휴일은 현행 법령 기준 계산값 (선거일·임시공휴일 제외)')));
}

function dayPanel() {
  const date = ui.day;
  const items = dayItems(date);
  const title = draftField('input', 'cal.title', { placeholder: '일정 이름', maxlength: 120, 'aria-label': '일정 이름' });
  const who = el('select', { 'aria-label': '대상', 'data-draft': 'cal.who', value: drafts['cal.who'] || '', onchange: e => { drafts['cal.who'] = e.target.value; } },
    el('option', { value: '' }, '공통'), S.members.map(m => el('option', { value: m }, m)));
  return el('div', { class: 'panel' },
    el('h2', null, `${md(date)} (${WEEKDAYS[parse(date).getDay()]})`),
    holidayOf(date) && el('p', { class: 'holiday-name' }, holidayOf(date)),
    items.length ? items.map(x => x.type === 'event'
      ? el('div', { class: 'row' }, dot(x.record), el('span', null, x.label), el('span', { class: 'small mute' }, x.record.who || '공통'),
        el('span', null, btn('수정', () => eventForm(x.record), 'link'), btn('삭제', async () => { if (await remove(x.record.id, '일정')) render(); }, 'link')))
      : todoRow(x.record))
      : el('p', { class: 'small mute' }, '등록한 일정 없음.'),
    el('form', { class: 'quick', onsubmit: async e => {
      e.preventDefault();
      if (!title.value.trim()) return;
      if (await save({ id: uid('event'), type: 'event', title: title.value.trim(), who: who.value, date, color: drafts['cal.color'] || 'blue' }, '일정 추가함')) { delete drafts['cal.title']; render(); }
    } }, title, who, el('button', null, '일정 추가'),
    swatches('cal.color', drafts['cal.color'] || 'blue', e => { drafts['cal.color'] = e.target.value; })));
}

/* ---------- 과제·사람 ---------- */
const STATES = ['진행', '제안', '완료', '중단'];
const lastLog = id => all('log').reduce((m, l) => l.project === id && l.date > m ? l.date : m, '');
const projects = () => all('project').sort((a, b) => STATES.indexOf(a.status) - STATES.indexOf(b.status) || lastLog(b.id).localeCompare(lastLog(a.id)) || a.alias.localeCompare(b.alias));
const logsOf = test => all('log').filter(test).sort((a, b) => b.date.localeCompare(a.date) || String(b.created).localeCompare(String(a.created)));
const openTodos = test => all('todo').filter(t => !t.done && test(t)).sort((a, b) => String(a.due || '9999').localeCompare(String(b.due || '9999')));
const goPerson = name => btn(name, () => { ui.person = name; location.hash = '#people'; render(); }, 'chipbtn');
const goProject = id => projectName(id) && btn(projectName(id), () => { ui.project = id; location.hash = '#projects'; render(); }, 'chipbtn');

function timeline(list, tags) {
  if (!list.length) return el('p', { class: 'small mute' }, '기록 없음.');
  const months = [...new Set(list.map(l => l.date.slice(0, 7)))];
  return months.map((month, i) => el('details', { open: i < 2, class: 'month' },
    el('summary', null, `${month.slice(0, 4)}년 ${Number(month.slice(5))}월 (${list.filter(l => l.date.startsWith(month)).length}건)`),
    list.filter(l => l.date.startsWith(month)).map(l => el('div', { class: 'logrow' },
      el('span', { class: 'small mute' }, md(l.date)),
      el('div', null, el('div', { class: 'pre' }, linkify(l.text)),
        el('div', { class: 'chips' }, tags === 'people' ? (l.people || []).map(goPerson) : goProject(l.project))),
      el('span', null, canEdit(l) && btn('삭제', () => remove(l.id, '기록'), 'link'))))));
}

function projectForm(p) {
  openForm({
    title: '과제 수정',
    body: [
      field('과제 이름', el('input', { name: 'title', required: true, maxlength: 150, value: p.title })),
      el('div', { class: 'row2' }, field('발주처', el('input', { name: 'client', value: p.client, maxlength: 80 })), field('기간', el('input', { name: 'period', value: p.period, maxlength: 80 }))),
      el('div', { class: 'row2' }, field('책임', el('input', { name: 'lead', value: p.lead, maxlength: 20 })), field('상태', el('select', { name: 'status', value: p.status }, STATES.map(s => el('option', null, s))))),
      field('참여 (쉼표 구분)', el('input', { name: 'members', value: (p.members || []).join(', '), maxlength: 300 })),
      field('개요', el('textarea', { name: 'summary', rows: 4, maxlength: 3000, value: p.summary }))
    ],
    onSave: f => save({ ...p, title: f.get('title').trim(), client: f.get('client'), period: f.get('period'), lead: f.get('lead').trim(), status: f.get('status'), members: f.get('members').split(',').map(s => s.trim()).filter(Boolean), summary: f.get('summary') }),
    onDelete: () => remove(p.id, '과제')
  });
}

/* 빠른 입력. 한 줄이 기록 하나. 붙여넣기, 파일 열기, AI 지시문 복사 */
function quickDialog(prefill = '') {
  const d = $('#dialog');
  const today_ = today();
  const text = el('textarea', { rows: 9, value: drafts.quick || prefill, 'aria-label': '빠른 입력', placeholder: '12/14 #종합대책 @경규 @진성 최종보고회 수정사항 정리\n#종합대책 @경규 할일: 거버넌스 보완 ~12/20' });
  const preview = el('div', { class: 'rvs' });
  const status = el('p', { class: 'small mute', role: 'status' });
  const saveBtn = el('button', { type: 'button', class: 'primary' }, '저장');
  let ready = [];
  const paint = () => {
    drafts.quick = text.value;
    const { items } = Quick.parse(text.value, { today: today_, projects: all('project'), people: people() });
    const seen = new Set();
    ready = [];
    const rows = items.map(item => {
      const r = item.record;
      const old = r && byId(r.id);
      const same = r && (seen.has(r.id) || (old && (r.type !== 'project' || ['title', 'alias', 'client', 'period', 'lead', 'members', 'status', 'summary'].every(k => String(old[k]) === String(r[k])))));
      if (r) seen.add(r.id);
      if (item.ok && !same) ready.push(r.type === 'project' && old ? { ...old, ...r } : r);
      const info = !r ? '' : r.type === 'project' ? `과제 ${r.title}` : [r.type === 'todo' ? '할 일' : '기록', md(r.date),
        projectName(r.project) || (items.find(i => i.record && i.record.id === r.project) || { record: {} }).record.alias || '과제 없음',
        r.type === 'todo' ? r.who || '공통' : r.people.join(', '), r.due && `~${md(r.due)}`].filter(Boolean).join(' | ');
      return el('div', { class: item.ok && !same ? 'qp' : 'qp off' },
        el('span', { class: 'small mute' }, [info, same && '이미 있어 건너뜀', ...item.notes].filter(Boolean).join(' · ')),
        el('div', null, r ? (r.type === 'project' ? r.summary : r.text) : item.line));
    });
    preview.replaceChildren(...rows);
    saveBtn.textContent = `${ready.length}건 저장`;
    saveBtn.disabled = !ready.length;
  };
  saveBtn.addEventListener('click', async () => {
    saveBtn.disabled = true;
    if (await saveMany(ready)) { delete drafts.quick; d.close(); render(); } else saveBtn.disabled = false;
  });
  text.addEventListener('input', paint);
  const file = el('input', { type: 'file', accept: '.txt,.md', onchange: async e => { const f = e.target.files[0]; if (f) { text.value = await f.text(); paint(); } } });
  const prompt = () => `아래 대화·회의 내용을 연구실 기록 형식으로 바꿔 줘. 실제로 나온 내용만 쓰고, 한 줄에 하나씩, 설명 없이 줄만 출력해.
형식. YYYY-MM-DD #과제약칭 @이름 내용 (할 일은 내용 앞에 "할일:", 기한은 끝에 ~M/D)
비밀번호, 연락처, 생년월일, 연구자번호, 공유 링크, 개인 사정은 빼.
문장은 개조식(~함, ~임).
과제 약칭. ${projects().map(p => `${p.alias}(${p.title})`).join(', ')}
이름. ${people().join(', ')}
새 과제는 먼저 "과제: 이름 | 약칭 | 발주처 | 기간 | 책임 | 참여(쉼표) | 상태 | 개요" 한 줄로 씀.

내용
`;
  d.className = 'wide';
  d.replaceChildren(el('h2', null, '빠른 입력'), el('div', { class: 'form' },
    el('p', { class: 'small mute' }, '한 줄이 기록 하나임. 날짜(생략하면 오늘), #과제, @이름을 앞에 쓰고 내용을 적음. "할일:" 또는 "~기한"이 있으면 할 일이 됨.'),
    text,
    el('div', { class: 'actions' }, btn('AI 지시문 복사', async () => {
      try { await navigator.clipboard.writeText(prompt()); status.textContent = '복사함. AI 대화창에 붙여넣고 뒤에 단톡·회의 내용을 붙이면 됨. 답변을 위 칸에 넣음.'; }
      catch (e) { status.textContent = '복사하지 못함. 브라우저의 클립보드 권한을 확인해야 함.'; }
    }), field('파일 열기 (.txt)', file)),
    status, preview, el('div', { class: 'actions' }, saveBtn, btn('닫기', () => d.close()))));
  d.showModal();
  paint();
}
const quickButton = prefill => el('button', { type: 'button', class: 'primary', onclick: () => quickDialog(prefill) }, '빠른 입력');

/* ---------- 화면 ---------- */
const views = {
  projects() {
    const list = projects();
    const sel = list.find(p => p.id === ui.project) || list[0];
    const head = el('div', { class: 'head' }, el('h1', null, '과제'), el('div', { class: 'tools' }, quickButton(sel && !drafts.quick ? `#${sel.alias} ` : '')));
    if (!sel) return [head, empty('등록한 과제 없음. 빠른 입력에서 "과제:" 줄로 추가하거나 정리 파일을 열어 저장함.')];
    const todos = openTodos(t => t.project === sel.id);
    const logs = logsOf(l => l.project === sel.id);
    return [head, el('div', { class: 'notes' },
      el('div', { class: 'list' }, list.map(p => el('button', { type: 'button', 'aria-current': p === sel ? 'true' : undefined, onclick: () => { ui.project = p.id; render(); } },
        el('b', null, p.alias), el('span', { class: 'small mute' }, `${p.status} · ${p.client || '-'} · 기록 ${all('log').filter(l => l.project === p.id).length}건`)))),
      el('article', null,
        el('div', { class: 'rtitle' }, el('h2', null, sel.title), canEdit(sel) && btn('수정', () => projectForm(sel), 'link')),
        el('div', { class: 'small mute' }, [sel.status, sel.client, sel.period, sel.lead && `책임 ${sel.lead}`].filter(Boolean).join(' | ')),
        el('div', { class: 'chips' }, [...new Set([sel.lead, ...(sel.members || [])])].filter(Boolean).map(goPerson)),
        sel.summary && el('p', { class: 'summary pre' }, sel.summary),
        todos.length > 0 && el('div', { class: 'section' }, el('h3', null, `남은 할 일 ${todos.length}건`), todos.map(todoRow)),
        el('div', { class: 'section' }, el('h3', null, '진행 기록'), timeline(logs, 'people'))))];
  },

  people() {
    const names = people();
    const sel = names.includes(ui.person) ? ui.person : S.me.name;
    const head = el('div', { class: 'head' }, el('h1', null, '사람'), el('div', { class: 'tools' }, quickButton(sel && !drafts.quick ? `@${sel} ` : '')));
    const mine = projects().filter(p => p.lead === sel || (p.members || []).includes(sel));
    const todos = openTodos(t => t.who === sel);
    const research = all('research').filter(r => r.owner === sel);
    return [head,
      el('div', { class: 'roster' }, names.map(n => el('button', { type: 'button', 'aria-pressed': String(n === sel), onclick: () => { ui.person = n; render(); } }, n))),
      el('h2', null, sel),
      el('div', { class: 'chips' }, mine.map(p => goProject(p.id))),
      research.length > 0 && el('div', { class: 'section' }, el('h3', null, '개인 연구'), research.map(r => researchBlock(r, true))),
      el('div', { class: 'section' }, el('h3', null, `남은 할 일 ${todos.length}건`), todos.length ? todos.map(todoRow) : el('p', { class: 'small mute' }, '남은 할 일 없음.')),
      el('div', { class: 'section' }, el('h3', null, '활동 기록'), timeline(logsOf(l => (l.people || []).includes(sel)), 'project'))];
  },

  home() {
    const week = monday(today());
    const upcoming = all('event').filter(e => daysLeft(e.date) >= 0).sort(sortBy('date')).slice(0, 5);
    const mine = all('todo').filter(t => !t.done && (t.who === S.me.name || !t.who)).sort((a, b) => String(a.due || '9999').localeCompare(String(b.due || '9999')));
    return el('div', { class: 'home' },
      calendar(),
      el('div', { class: 'home-side' },
        dayPanel(),
        el('div', { class: 'panel' }, el('h2', null, '다가오는 일정'),
          upcoming.length ? upcoming.map(e => el('button', { type: 'button', class: daysLeft(e.date) <= 14 ? 'up soon' : 'up', onclick: () => { ui.day = e.date; ui.month = e.date.slice(0, 7); render(); } },
            el('b', null, dday(e.date)), el('span', null, dot(e), ' ', e.title), el('span', { class: 'small mute' }, md(e.date))))
            : el('p', { class: 'small mute' }, '예정된 일정 없음. 달력에서 날짜를 골라 추가함.')),
        el('div', { class: 'panel' }, el('h2', null, `내 할 일 ${mine.length}건`),
          mine.length ? mine.slice(0, 5).map(todoRow) : el('p', { class: 'small mute' }, '남은 할 일 없음.'),
          el('a', { class: 'small', href: '#todos' }, '할 일 전체 보기')),
        el('div', { class: 'panel' }, el('h2', null, '이번 주 연구실'),
          S.members.map(name => {
            const r = all('research').filter(x => x.owner === name).sort((a, b) => b.updated.localeCompare(a.updated))[0];
            const wrote = !!byId(weeklyId(name, week));
            return el('a', { class: 'mate', href: '#status' },
              el('b', null, name), el('span', { class: wrote ? 'small ok' : 'small no' }, wrote ? '주간 기록 완료' : '주간 기록 전'),
              r ? [el('span', { class: 'small mute title' }, r.title), el('span', { class: 'meter' }, el('i', { style: `width:${Number(r.progress) || 0}%` })), el('span', { class: 'small' }, `${Number(r.progress) || 0}%`)]
                : el('span', { class: 'small mute title' }, '등록한 연구 없음'));
          }))));
  },

  status() {
    const week = monday(today());
    const events = all('event').filter(e => daysLeft(e.date) >= 0).sort(sortBy('date')).slice(0, 6);
    const names = [...S.members].sort((a, b) => (b === S.me.name) - (a === S.me.name));
    return [
      el('div', { class: 'head' }, el('h1', null, '연구 현황'), el('div', { class: 'tools' }, el('button', { class: 'primary', onclick: () => researchForm() }, '연구 추가'))),
      events.length > 0 && el('div', { class: 'deadlines' }, events.map(e => el('div', { class: daysLeft(e.date) <= 14 ? 'dl soon' : 'dl' }, el('b', null, dday(e.date)), e.title, el('div', { class: 'small mute' }, `${md(e.date)} ${e.who || '공통'}`)))),
      names.map(name => {
        const mine = all('research').filter(r => r.owner === name).sort(sortBy('created'));
        const wrote = !!byId(weeklyId(name, week));
        return el('section', { class: 'person' },
          el('aside', null, el('h2', null, name), el('div', { class: wrote ? 'small ok' : 'small no' }, wrote ? '이번 주 기록 완료' : '이번 주 기록 전'),
            el('div', { class: 'small mute' }, `남은 할 일 ${all('todo').filter(t => !t.done && t.who === name).length}건`)),
          el('div', null, mine.length ? mine.map(r => researchBlock(r, true)) : empty(name === S.me.name ? '연구 추가를 눌러 진행 중인 연구를 등록하면 여기에 표시됨.' : '등록한 연구 없음.')));
      })
    ];
  },

  weekly() {
    const id = weeklyId(S.me.name, ui.week);
    const cur = byId(id) || {};
    const prev = byId(weeklyId(S.me.name, addDays(ui.week, -7)));
    const p = `wk.${ui.week}.`;
    const done = draftField('textarea', `${p}done`, { rows: 6, maxlength: 6000 }, cur.done);
    const next = draftField('textarea', `${p}next`, { rows: 5, maxlength: 6000 }, cur.next);
    const issue = draftField('textarea', `${p}issue`, { rows: 3, maxlength: 4000 }, cur.issue);
    const others = all('weekly').filter(w => w.week === ui.week && w.owner !== S.me.name).sort(sortBy('owner'));
    return [
      el('div', { class: 'head' }, el('h1', null, '주간 기록'), weekNav()),
      el('div', { class: 'split' },
        el('form', { class: 'form', onsubmit: async e => {
          e.preventDefault();
          if (await save({ ...cur, id, type: 'weekly', week: ui.week, done: done.value, next: next.value, issue: issue.value })) { clearDrafts(p); render(); }
        } },
          el('h2', null, `내 기록 (${S.me.name})`),
          prev && prev.next && el('div', { class: 'prev' }, el('b', null, '지난주에 계획한 일'), rich(prev.next),
            btn('한 일에 가져오기', () => { done.value = [done.value, prev.next].filter(Boolean).join('\n'); drafts[`${p}done`] = done.value; }, 'link')),
          field('한 일', done), field('다음 할 일', next), field('막힌 점·질문', issue),
          el('div', { class: 'actions' }, el('button', { class: 'primary' }, '기록 저장'), cur.updated && el('span', { class: 'small mute' }, `${stamp(cur.updated)} 저장됨`))),
        el('div', null, el('h2', null, '다른 구성원'),
          others.length ? others.map(w => el('div', { class: 'entry' }, el('h3', null, w.owner), weeklyFields(w))) : empty('이 주에 올라온 다른 기록 없음.')))
    ];
  },

  meeting() {
    const open = all('todo').filter(t => !t.done || t.week === ui.week).sort((a, b) => Number(a.done) - Number(b.done) || sortBy('who')(a, b));
    return [
      el('div', { class: 'head' }, el('h1', null, '랩미팅'), weekNav(),
        el('div', { class: 'tools' }, S.me.admin && el('button', { type: 'button', class: 'primary', onclick: meetingImport }, '녹음·전사 정리'), btn('PDF로 저장', pdfDialog), btn('회의록 내려받기', exportMeeting))),
      S.members.map(name => {
        const w = byId(weeklyId(name, ui.week));
        const rs = all('research').filter(r => r.owner === name);
        return el('section', { class: 'meet' },
          el('div', { class: 'body' }, el('h2', null, name),
            rs.map(r => el('div', { class: 'small mute' }, `${r.title} | ${STAGES[r.stage]} ${Number(r.progress) || 0}%`)),
            w ? weeklyFields(w) : el('div', { class: 'field mute' }, '이 주 기록이 아직 없음.')),
          el('div', { class: 'margin' }, memoColumn(name)));
      }),
      el('section', { class: 'meet' },
        el('div', { class: 'body' }, el('h2', null, '할 일'), el('p', { class: 'small mute' }, '끝나지 않은 항목은 다음 주에도 계속 표시됨.'), todoAdder('mt.'), open.map(todoRow)),
        el('div', { class: 'margin' }, el('h3', null, '전체 공지·논의'), memoColumn('')))
    ];
  },

  notes() {
    const results = () => {
      const q = ui.q.trim().toLowerCase();
      return all('note').filter(n => (!ui.who || n.owner === ui.who) && (!q || `${n.title} ${n.body} ${n.tags} ${n.owner}`.toLowerCase().includes(q)))
        .sort((a, b) => b.date.localeCompare(a.date) || b.created.localeCompare(a.created));
    };
    const tags = n => String(n.tags || '').split(',').map(t => t.trim()).filter(Boolean).map(t => el('span', { class: 'tag' }, t));
    const listBox = el('div', { class: 'list' });
    const docBox = el('article', { class: 'doc' });
    const paint = () => {
      const notes = results();
      const sel = notes.find(n => n.id === ui.note) || notes[0];
      listBox.replaceChildren(...(notes.length ? notes.map(n => el('button', { type: 'button', 'aria-current': n === sel ? 'true' : undefined, onclick: () => { ui.note = n.id; paint(); } },
        el('b', null, n.title), el('span', { class: 'small mute' }, `${n.date} ${n.owner}${n.private ? ' (나만 보기)' : ''}`), el('div', null, tags(n)))) : [empty(ui.q || ui.who ? '조건에 맞는 노트 없음.' : '새 노트를 눌러 첫 기록을 남기면 됨.')]));
      if (!sel) return docBox.replaceChildren();
      const comments = all('comment').filter(c => c.ref === sel.id).sort(sortBy('created'));
      const key = `cm.${sel.id}`;
      const input = draftField('textarea', key, { placeholder: '의견 입력', maxlength: 3000, 'aria-label': '의견' });
      docBox.replaceChildren(
        el('h2', null, sel.title),
        el('div', { class: 'small mute' }, `${sel.owner} | ${sel.date} | ${stamp(sel.updated)} 수정`),
        el('div', { class: 'actions' }, canEdit(sel) && btn('수정', () => noteForm(sel)), btn('파일로 내려받기', () => download(`${sel.date} ${sel.title}.md`, `# ${sel.title}\n\n${sel.owner}, ${sel.date}\n\n${sel.body}\n`))),
        el('div', { class: 'content' }, rich(sel.body)),
        el('h3', null, '의견'),
        ...comments.map(c => el('div', { class: 'memo' }, el('div', { class: 'pre' }, linkify(c.text)), el('div', { class: 'meta' }, `${c.owner} ${stamp(c.created)}`, canEdit(c) && btn('삭제', () => remove(c.id, '의견'), 'link')))),
        el('div', { class: 'add' }, input, btn('남기기', async () => {
          if (!input.value.trim()) return;
          if (await save({ id: uid('comment'), type: 'comment', ref: sel.id, text: input.value.trim(), private: !!sel.private }, '의견 남김')) { delete drafts[key]; render(); }
        })));
    };
    paint();
    return [
      el('div', { class: 'head' }, el('h1', null, '노트'),
        el('div', { class: 'tools' },
          el('input', { type: 'search', placeholder: '제목, 본문, 태그 검색', 'aria-label': '노트 검색', 'data-draft': 'notes.q', value: ui.q, oninput: e => { ui.q = e.target.value; paint(); } }),
          el('select', { 'aria-label': '작성자', value: ui.who, onchange: e => { ui.who = e.target.value; paint(); } }, el('option', { value: '' }, '전체 구성원'), S.members.map(m => el('option', { value: m }, m))),
          el('button', { class: 'primary', onclick: () => noteForm() }, '새 노트'))),
      el('div', { class: 'notes' }, listBox, docBox)
    ];
  },

  todos() {
    const list = all('todo').filter(t => !ui.mine || t.who === S.me.name || !t.who).sort((a, b) => String(a.due || '9999').localeCompare(String(b.due || '9999')));
    const open = list.filter(t => !t.done);
    const done = list.filter(t => t.done).sort((a, b) => b.updated.localeCompare(a.updated)).slice(0, 30);
    const events = all('event').sort(sortBy('date'));
    const title = draftField('input', 'ev.title', { placeholder: '학회, 투고 마감, 과제 보고 등', maxlength: 120, 'aria-label': '일정 이름' });
    const who = el('select', { 'aria-label': '대상', 'data-draft': 'ev.who', value: drafts['ev.who'] || '', onchange: e => { drafts['ev.who'] = e.target.value; } }, el('option', { value: '' }, '공통'), S.members.map(m => el('option', { value: m }, m)));
    const date = draftField('input', 'ev.date', { type: 'date', 'aria-label': '날짜' });
    return [
      el('div', { class: 'head' }, el('h1', null, '할 일·일정'),
        el('div', { class: 'tools' }, el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: ui.mine, onchange: e => { ui.mine = e.target.checked; render(); } }), '내 것만 보기'))),
      el('h2', null, `할 일 ${open.length}건`), todoAdder('td.'),
      open.length ? open.map(todoRow) : empty('남은 할 일 없음.'),
      done.length > 0 && el('details', { class: 'section' }, el('summary', null, `완료한 일 ${done.length}건`), done.map(todoRow)),
      el('div', { class: 'section' }, el('h2', null, '일정·마감'),
        el('form', { class: 'inline', onsubmit: async e => {
          e.preventDefault();
          if (!title.value.trim() || !date.value) return toast('일정 이름과 날짜를 모두 입력해야 함');
          if (await save({ id: uid('event'), type: 'event', title: title.value.trim(), who: who.value, date: date.value, color: drafts['ev.color'] || 'blue' }, '일정 추가함')) { clearDrafts('ev.'); render(); }
        } }, title, who, date, el('button', null, '추가')),
        swatches('ev.color', drafts['ev.color'] || 'blue', e => { drafts['ev.color'] = e.target.value; }),
        events.map(ev => el('div', { class: 'todo' }, dot(ev), el('span', null, ev.title), el('span', { class: 'small mute' }, `${ev.date} ${ev.who || '공통'} ${dday(ev.date)}`),
          el('span', null, btn('수정', () => eventForm(ev), 'link'), btn('삭제', async () => { if (await remove(ev.id, '일정')) render(); }, 'link')))))
    ];
  }
};

/* ---------- 내보내기 ---------- */
function download(name, text) {
  const a = el('a', { href: URL.createObjectURL(new Blob(['﻿' + text], { type: 'text/markdown;charset=utf-8' })), download: name.replace(/[\\/:*?"<>|]/g, ' ') });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function exportMeeting() {
  const out = [`# 랩미팅 회의록 (${weekLabel(ui.week)})`, ''];
  const memos = about => all('memo').filter(m => m.week === ui.week && m.about === about).sort(sortBy('created')).map(m => `- ${m.text.replace(/\n/g, '\n  ')} (${m.owner})`);
  for (const name of S.members) {
    const w = byId(weeklyId(name, ui.week)) || {};
    out.push(`## ${name}`);
    for (const [label, v] of [['한 일', w.done], ['다음 할 일', w.next], ['막힌 점·질문', w.issue]]) if (v) out.push(`### ${label}`, v);
    const m = memos(name);
    if (m.length) out.push('### 회의 메모', ...m);
    out.push('');
  }
  out.push('## 전체 공지·논의', ...memos(''), '', '## 할 일');
  all('todo').filter(t => !t.done || t.week === ui.week).forEach(t => out.push(`- [${t.done ? 'x' : ' '}] ${t.text} (${t.who || '공통'}${t.due ? `, ${t.due}까지` : ''})`));
  download(`랩미팅 ${ui.week}.md`, out.join('\n'));
}

/* ---------- 랩미팅 PDF (브라우저 인쇄의 'PDF로 저장' 사용) ---------- */
function pdfDialog() {
  openForm({
    title: '랩미팅 자료 PDF',
    body: [
      el('label', { class: 'check' }, el('input', { type: 'radio', name: 'kind', value: 'before', checked: true }), '회의 전 자료 (손으로 적을 메모 칸 포함)'),
      el('label', { class: 'check' }, el('input', { type: 'radio', name: 'kind', value: 'after' }), '회의 후 회의록 (남긴 메모 포함)'),
      el('p', { class: 'small mute' }, '저장을 누르면 인쇄 창이 열림. 대상(프린터)을 PDF로 저장으로 선택하면 파일이 만들어짐.')
    ],
    onSave: f => { const after = f.get('kind') === 'after'; setTimeout(() => printMeeting(after), 100); return true; }
  });
}

function buildPrint(after) {
  const week = ui.week;
  const memos = about => all('memo').filter(m => m.week === week && m.about === about).sort(sortBy('created'));
  const todos = name => all('todo').filter(t => (t.who || '') === name && (!t.done || t.week === week || (t.doneAt && t.doneAt >= addDays(week, -7) && t.doneAt <= addDays(week, 6))));
  const todoList = list => list.length > 0 && el('ul', { class: 'p-todos' }, list.map(t => el('li', null, `${t.done ? '☑' : '☐'} ${t.text}${t.due ? ` (${md(t.due)}까지)` : ''}`)));
  const block = (label, node) => node && el('div', { class: 'p-block' }, el('b', null, label), el('div', null, node));
  const memoArea = about => after
    ? block('회의 메모', memos(about).length > 0 && el('ul', null, memos(about).map(m => el('li', { class: 'pre' }, m.text))))
    : el('div', { class: 'p-lines' }, el('b', null, '메모'), el('i'), el('i'), el('i'), el('i'));
  const research = all('research').sort(sortBy('owner'));
  const events = all('event').filter(e => e.date >= week).sort(sortBy('date')).slice(0, 8);
  $('#print').replaceChildren(...[
    el('div', { class: 'p-head' }, el('h1', null, after ? '랩미팅 회의록' : '랩미팅 자료'),
      el('div', null, '농촌계획 및 자원공학 실험실', el('br'), `${week.slice(0, 4)}년 ${weekLabel(week)}`)),
    research.length > 0 && el('table', null,
      el('thead', null, el('tr', null, ['연구자', '연구', '단계', '진척'].map(h => el('th', null, h)))),
      el('tbody', null, research.map(r => el('tr', null, el('td', null, r.owner), el('td', null, r.title), el('td', null, STAGES[r.stage]), el('td', null, `${Number(r.progress) || 0}%`))))),
    events.length > 0 && el('p', { class: 'p-events' }, el('b', null, '주요 일정 '), events.map(e => `${md(e.date)} ${e.title}`).join(', ')),
    ...S.members.map(name => {
      const w = byId(weeklyId(name, week)) || {};
      const blockers = research.filter(r => r.owner === name && r.blocker).map(r => r.blocker).join('\n');
      return el('section', null, el('h2', null, name),
        block('한 일', w.done && rich(w.done)), block('다음 할 일', w.next && rich(w.next)),
        block('막힌 점·질문', (w.issue || blockers) && el('div', { class: 'pre' }, [w.issue, blockers].filter(Boolean).join('\n'))),
        !w.done && !w.next && !w.issue && el('p', null, '이 주 기록 없음.'),
        block('할 일', todoList(todos(name))), memoArea(name));
    }),
    el('section', null, el('h2', null, '전체 공지·논의'), block('공통 할 일', todoList(todos(''))), memoArea(''))
  ].filter(Boolean));
}

function printMeeting(after) {
  buildPrint(after);
  const title = document.title;
  document.title = `랩미팅_${ui.week}_${after ? '회의록' : '자료'}`; // PDF 기본 파일명
  window.addEventListener('afterprint', () => { document.title = title; }, { once: true });
  window.print();
}

/* ---------- 녹음·전사 자동 분배 ---------- */
const AUDIO = { m4a: 'audio/m4a', mp3: 'audio/mp3', wav: 'audio/wav', aac: 'audio/aac', ogg: 'audio/ogg', flac: 'audio/flac' };

function toBase64(blob) {
  return new Promise((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1));
    r.onerror = () => fail(new Error('파일을 읽지 못함'));
    r.readAsDataURL(blob);
  });
}

async function uploadAudio(file, mime, progress) {
  const { uploadId, chunk } = await call('uploadStart', { size: file.size, mime });
  for (let offset = 0; offset < file.size; offset += chunk) {
    progress(`녹음 올리는 중 ${Math.round(offset / file.size * 100)}%`);
    await call('uploadChunk', { uploadId, offset, data: await toBase64(file.slice(offset, offset + chunk)), last: offset + chunk >= file.size });
  }
  return uploadId;
}

function manualPrompt(text) {
  const people = S.members.map(n => `- ${n} (연구 ${all('research').filter(r => r.owner === n).map(r => r.title).join(', ') || '미등록'})`).join('\n');
  return `다음 랩미팅 전사문을 연구자별로 나눠 정리해 줘. 실제로 말한 내용만 쓰고, 누구 얘기인지 불확실하면 unassigned에 넣어. 메모는 개조식(~함, ~임)으로.\n회의 주 ${ui.week}\n연구자 목록\n${people}\n\n아래 JSON 형식으로만 답해.\n{"people":[{"name":"","memos":[""],"todos":[{"text":"","due":"YYYY-MM-DD 또는 빈칸"}]}],"common":[""],"unassigned":[""]}\n\n전사문\n${text}`;
}

/* AI 결과를 검토용 항목 목록으로 바꿈. 형식이 어긋난 값은 버림 */
function toItems(result) {
  const items = [];
  const str = v => typeof v === 'string' ? v.trim() : '';
  const list = v => Array.isArray(v) ? v : [];
  for (const p of list(result && result.people)) {
    const known = S.members.includes(p.name);
    list(p.memos).map(str).filter(Boolean).forEach(text => items.push({ who: known ? p.name : '?', kind: 'memo', text }));
    list(p.todos).forEach(t => str(t && t.text) && items.push({ who: known ? p.name : '?', kind: 'todo', text: str(t.text), due: /^\d{4}-\d{2}-\d{2}$/.test(t.due) ? t.due : '' }));
  }
  list(result && result.common).map(str).filter(Boolean).forEach(text => items.push({ who: '', kind: 'memo', text }));
  list(result && result.unassigned).map(str).filter(Boolean).forEach(text => items.push({ who: '?', kind: 'memo', text }));
  return items;
}

function meetingImport() {
  const d = $('#dialog');
  const week = ui.week;
  const status = el('p', { class: 'small', role: 'status' });
  const file = el('input', { type: 'file', accept: S.ai ? '.m4a,.mp3,.wav,.aac,.ogg,.flac,.txt,.md' : '.txt,.md' });
  const text = el('textarea', { rows: 8, maxlength: 200000, placeholder: '전사문을 붙여넣어도 됨' });
  const answer = el('textarea', { rows: 6, placeholder: 'AI가 답한 JSON을 여기에 붙여넣음' });
  let picked = null;
  file.addEventListener('change', async () => {
    const f = file.files[0];
    picked = null;
    if (!f) return;
    const ext = f.name.split('.').pop().toLowerCase();
    if (ext === 'txt' || ext === 'md') text.value = await f.text();
    else if (AUDIO[ext] && S.ai) picked = { file: f, mime: AUDIO[ext] };
    else status.textContent = '지원하지 않는 파일 형식임.';
  });
  const run = el('button', { type: 'button', class: 'primary', onclick: async () => {
    if (!picked && !text.value.trim()) { status.textContent = '녹음파일을 고르거나 전사문을 넣어야 함.'; return; }
    run.disabled = true;
    try {
      const body = { week };
      if (picked) body.uploadId = await uploadAudio(picked.file, picked.mime, m => { status.textContent = m; });
      else body.text = text.value;
      status.textContent = 'AI가 정리하는 중. 녹음이 길면 몇 분 걸릴 수 있음.';
      const { result } = await call('analyze', body);
      review(toItems(result), week);
    } catch (e) { status.textContent = `정리 실패. ${e.message}`; }
    run.disabled = false;
  } }, '정리하기');
  const manual = [
    el('p', { class: 'small mute' }, '자동 분배용 AI 키가 아직 없음. 아래 순서로 Claude 등 AI 대화창을 이용하면 같은 결과를 낼 수 있음. 녹음파일은 먼저 전사(클로바노트 등)해야 함.'),
    btn('1. 전사문이 담긴 지시문 복사', async () => {
      if (!text.value.trim()) { status.textContent = '전사문을 먼저 넣어야 함.'; return; }
      try { await navigator.clipboard.writeText(manualPrompt(text.value)); status.textContent = '복사함. AI 대화창에 붙여넣으면 됨.'; }
      catch (e) { status.textContent = '복사하지 못함. 브라우저의 클립보드 권한을 확인해야 함.'; }
    }),
    field('2. AI 답변', answer),
    el('button', { type: 'button', class: 'primary', onclick: () => {
      try {
        const s = answer.value;
        review(toItems(JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1))), week);
      } catch (e) { status.textContent = '답변에서 JSON을 읽지 못함. 답변 전체를 붙여넣어야 함.'; }
    } }, '3. 나눠 보기')
  ];
  d.className = 'wide';
  d.replaceChildren(el('h2', null, `녹음·전사 정리 (${weekLabel(week)})`), el('div', { class: 'form' },
    field(S.ai ? '녹음파일 또는 전사 파일 (녹음 200MB까지)' : '전사 파일 (.txt)', file), field('전사문', text),
    S.ai ? [el('p', { class: 'small mute' }, '녹음·전사 내용은 Google Gemini로 전송됨. 무료 등급은 Google이 내용을 제품 개선에 쓸 수 있으므로 민감한 회의는 올리지 말 것.'), run] : manual,
    status, btn('닫기', () => d.close())));
  d.showModal();
}

function review(items, week) {
  const d = $('#dialog');
  if (!items.length) { toast('나눌 내용을 찾지 못함'); return; }
  const rows = items.map(item => {
    const use = el('input', { type: 'checkbox', checked: item.who !== '?', 'aria-label': '저장' });
    const who = el('select', { 'aria-label': '연구자', value: item.who, onchange: () => { use.checked = who.value !== '?'; } },
      el('option', { value: '?' }, '미지정'), el('option', { value: '' }, '전체'), S.members.map(m => el('option', { value: m }, m)));
    const kind = el('select', { 'aria-label': '구분', value: item.kind }, el('option', { value: 'memo' }, '메모'), el('option', { value: 'todo' }, '할 일'));
    const text = el('textarea', { rows: 2, maxlength: 3000, value: item.text, 'aria-label': '내용' });
    return { item, use, who, kind, text, node: el('div', { class: 'rv' }, use, who, kind, text) };
  });
  const save = el('button', { type: 'button', class: 'primary', onclick: async () => {
    const records = rows.filter(r => r.use.checked && r.who.value !== '?' && r.text.value.trim()).map(r => r.kind.value === 'memo'
      ? { id: uid('memo'), type: 'memo', week, about: r.who.value, text: r.text.value.trim() }
      : { id: uid('todo'), type: 'todo', week, who: r.who.value, text: r.text.value.trim().slice(0, 300), due: r.item.due || '', done: false });
    if (!records.length) { toast('저장할 항목을 선택해야 함'); return; }
    save.disabled = true;
    if (await saveMany(records)) { d.close(); render(); } else save.disabled = false;
  } }, '선택 항목 저장');
  d.className = 'wide';
  d.replaceChildren(el('h2', null, '분배 결과 확인'),
    el('p', { class: 'small mute' }, 'AI가 잘못 듣거나 잘못 나눌 수 있음. 내용과 담당자를 확인한 뒤 저장해야 함. 미지정 항목은 담당자를 골라야 저장됨.'),
    el('div', { class: 'rvs' }, rows.map(r => r.node)), el('div', { class: 'actions' }, save, btn('닫기', () => d.close())));
}

async function saveMany(records) {
  for (let i = 0; i < records.length; i += 100) {
    writes++;
    try {
      const j = await call('saveMany', { records: records.slice(i, i + 100) });
      S.records.push(...j.records);
      snapshot = '';
    } catch (e) {
      if (!/알 수 없는 요청/.test(e.message) || records.some(r => r.type === 'log' || r.type === 'project')) { toast(`저장 실패. ${e.message}`); return false; }
      for (const r of records.slice(i, i + 100)) if (!await save(r)) return false; // 서버가 이전 버전인 경우
    } finally { writes--; }
  }
  toast(`${records.length}건 나눠 저장함`);
  return true;
}

/* ---------- 실행 ---------- */
let composing = false;
let pending = false;
function render() {
  if (!token || !loaded) return;
  if (composing) { pending = true; return; } // 한글 조합 중에는 다시 그리지 않음
  const route = location.hash.slice(1) in views ? location.hash.slice(1) : 'home';
  const a = document.activeElement;
  const focus = a && a.dataset && a.dataset.draft && { key: a.dataset.draft, start: a.selectionStart, end: a.selectionEnd };
  const y = window.scrollY;
  $('#me').textContent = S.me.name;
  document.querySelectorAll('#nav a').forEach(n => n.setAttribute('aria-current', n.hash === `#${route}` ? 'page' : 'false'));
  $('#main').replaceChildren(...[views[route]()].flat(Infinity).filter(Boolean));
  if (focus) {
    const n = [...document.querySelectorAll('#main [data-draft]')].find(x => x.dataset.draft === focus.key);
    if (n) { n.focus({ preventScroll: true }); try { n.setSelectionRange(focus.start, focus.end); } catch (e) {} }
  }
  window.scrollTo(0, y);
}
document.addEventListener('compositionstart', () => { composing = true; });
document.addEventListener('compositionend', () => { composing = false; if (pending) { pending = false; setTimeout(render, 0); } });

function show() {
  $('#login').hidden = !!token;
  $('#app').hidden = !token;
  $('#demo').hidden = !!API;
}
function logout() {
  token = '';
  store.set('ln.token', '');
  S = { me: { name: '', admin: false }, members: [], records: [] };
  snapshot = '';
  loaded = false;
  Object.keys(drafts).forEach(k => delete drafts[k]);
  $('#main').replaceChildren();
  if ($('#dialog').open) $('#dialog').close();
  show();
}
$('#logout').addEventListener('click', logout);
$('#loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  const f = new FormData(e.target);
  const b = e.target.querySelector('button');
  b.disabled = true;
  $('#loginError').textContent = '';
  try {
    const j = await call('login', { code: f.get('code'), name: f.get('name').trim(), pin: f.get('pin') });
    token = j.token;
    store.set('ln.token', token);
    e.target.reset();
    show();
    $('#main').replaceChildren(empty('불러오는 중'));
    await refresh(true);
  } catch (err) { $('#loginError').textContent = err.message; }
  b.disabled = false;
});
window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });
setInterval(() => {
  if (document.hidden || $('#dialog').open) return;
  if (location.hash === '#meeting' || Date.now() % 30000 < 8000) refresh();
}, 8000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
show();
refresh(true);
