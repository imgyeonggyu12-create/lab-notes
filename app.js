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
const ui = { week: monday(today()), note: '', q: '', who: '', mine: false };
const drafts = {}; // 화면을 다시 그려도 입력 중인 글을 보존함

const all = type => S.records.filter(r => r.type === type);
const byId = id => S.records.find(r => r.id === id);
const canEdit = r => r.owner === S.me.name || (S.me.admin && !r.private);
const weeklyId = (name, week) => `weekly:${encodeURIComponent(name).slice(0, 90)}:${week}`;
const sortBy = key => (a, b) => String(a[key] || '').localeCompare(String(b[key] || ''));

async function refresh(force) {
  if (!token || writes) return;
  try {
    const j = await call('state');
    if (writes) return;
    const next = JSON.stringify([j.me, j.members, j.records]);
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
const memberSelect = (name, value, blank) => el('select', { name, value }, blank && el('option', { value: '' }, blank), S.members.map(m => el('option', { value: m }, m)));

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
    el('span', { class: 't' }, linkify(t.text)),
    el('span', { class: late ? 'small late' : 'small mute' }, [t.who || '공통', t.due && ` ${md(t.due)}까지`].filter(Boolean).join('')),
    btn('삭제', () => remove(t.id, '할 일'), 'link'));
}

function todoAdder(prefix) {
  const text = draftField('input', `${prefix}text`, { placeholder: '할 일 입력', maxlength: 300, 'aria-label': '할 일' });
  const who = el('select', { 'aria-label': '담당자', 'data-draft': `${prefix}who`, value: drafts[`${prefix}who`] || '', onchange: e => { drafts[`${prefix}who`] = e.target.value; } },
    el('option', { value: '' }, '공통'), S.members.map(m => el('option', { value: m }, m)));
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

/* ---------- 화면 ---------- */
const views = {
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
        el('div', { class: 'tools' }, btn('회의록 내려받기', exportMeeting), btn('인쇄', () => window.print()))),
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
          if (await save({ id: uid('event'), type: 'event', title: title.value.trim(), who: who.value, date: date.value }, '일정 추가함')) { clearDrafts('ev.'); render(); }
        } }, title, who, date, el('button', null, '추가')),
        events.map(ev => el('div', { class: 'todo' }, el('span'), el('span', null, ev.title), el('span', { class: 'small mute' }, `${ev.date} ${ev.who || '공통'} ${dday(ev.date)}`), btn('삭제', () => remove(ev.id, '일정'), 'link'))))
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

/* ---------- 실행 ---------- */
let composing = false;
let pending = false;
function render() {
  if (!token || !loaded) return;
  if (composing) { pending = true; return; } // 한글 조합 중에는 다시 그리지 않음
  const route = location.hash.slice(1) in views ? location.hash.slice(1) : 'status';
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
