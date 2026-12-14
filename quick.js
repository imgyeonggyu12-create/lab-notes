'use strict';
/* 빠른 입력. 한 줄이 기록 하나가 됨. 화면과 무관한 해석 부분 */
(function (root) {
  const pad = n => String(n).padStart(2, '0');
  const hash = s => { let a = 2166136261, b = 5381; for (const c of s) { const k = c.codePointAt(0); a = Math.imul(a ^ k, 16777619) >>> 0; b = (Math.imul(b, 33) ^ k) >>> 0; } return a.toString(36) + b.toString(36); };
  const DATE = /^(?:(\d{4})-(\d{1,2})-(\d{1,2})|(\d{1,2})\/(\d{1,2}))(?=\s|$)/;

  function iso(y, m, d) {
    const t = new Date(y, m - 1, d);
    return t.getMonth() === m - 1 && t.getDate() === d ? `${y}-${pad(m)}-${pad(d)}` : '';
  }
  /* 연도를 안 쓰면 기준일에서 가장 가까운 해로 봄 */
  function near(m, d, base) {
    const y = Number(base.slice(0, 4));
    return [y - 1, y, y + 1].map(v => iso(v, m, d)).filter(Boolean)
      .sort((a, b) => Math.abs(Date.parse(a) - Date.parse(base)) - Math.abs(Date.parse(b) - Date.parse(base)))[0] || '';
  }
  function readDate(s, base) {
    const m = s.match(DATE);
    if (!m) return null;
    const value = m[1] ? iso(+m[1], +m[2], +m[3]) : near(+m[4], +m[5], base);
    return value ? { value, length: m[0].length } : null;
  }

  const norm = s => String(s || '').replace(/[\s_·.-]/g, '').toLowerCase();
  function findProject(key, projects) {
    const k = norm(key);
    const exact = projects.filter(p => norm(p.alias) === k || norm(p.title) === k);
    if (exact.length === 1) return exact[0];
    const part = projects.filter(p => norm(p.alias).includes(k) || norm(p.title).includes(k));
    return part.length === 1 ? part[0] : null;
  }
  function findPerson(key, people) {
    if (people.includes(key)) return key;
    const hit = people.filter(n => n.endsWith(key) || n.startsWith(key + ' '));
    return hit.length === 1 ? hit[0] : '';
  }

  /* 반환. { items: [{ line, record, notes[], ok }], skipped } */
  function parse(text, { today, projects = [], people = [] }) {
    const known = projects.slice();
    const names = people.slice();
    const items = [];
    const lines = String(text || '').split('\n').map(s => s.trim().replace(/^[-•*]\s+/, '')).filter(s => s && !s.startsWith('//') && !s.startsWith('```'));
    const isProject = s => /^과제\s*:/.test(s);

    for (const line of lines.filter(isProject)) {
      const [title, alias, client, period, lead, members, status, summary] = line.replace(/^과제\s*:/, '').split('|').map(s => s.trim());
      if (!title) { items.push({ line, notes: ['과제 이름이 없음'], ok: false }); continue; }
      const short = (alias || title).replace(/\s+/g, '');
      const old = known.find(p => norm(p.alias) === norm(short));
      const record = {
        id: old ? old.id : `project:${hash(norm(short))}`, type: 'project', title, alias: short, client: client || '', period: period || '',
        lead: lead || '', members: (members || '').split(',').map(s => s.trim()).filter(Boolean), status: status || '진행', summary: summary || ''
      };
      if (old) known.splice(known.indexOf(old), 1);
      known.push(record);
      [record.lead, ...record.members].forEach(n => n && !names.includes(n) && names.push(n));
      items.push({ line, record, notes: old ? ['기존 과제를 고침'] : [], ok: true });
    }

    for (const line of lines.filter(s => !isProject(s))) {
      const notes = [];
      let rest = line;
      const head = readDate(rest, today);
      const date = head ? head.value : today;
      if (head) rest = rest.slice(head.length).trim();

      let project = '';
      const who = [];
      let due = '';
      rest = rest.replace(/(^|\s)~\s*((?:\d{4}-\d{1,2}-\d{1,2})|(?:\d{1,2}\/\d{1,2}))(?=\s|$)/, (all, sp, v) => {
        const r = readDate(v, date);
        if (r) due = r.value;
        return r ? sp : all;
      });
      /* #과제와 @이름은 줄 앞쪽에 이어서 쓴 것만 해석함. 본문 속 기호는 그대로 둠 */
      let m;
      while ((m = rest.trim().match(/^([#@])([^\s#@]+)\s*/))) {
        rest = rest.trim().slice(m[0].length);
        if (m[1] === '#') {
          const p = findProject(m[2], known);
          if (p) project = p.id; else notes.push(`과제 '${m[2]}'를 찾지 못함`);
        } else {
          let name = findPerson(m[2], names);
          if (!name) { name = m[2]; names.push(name); notes.push(`새 이름 '${name}'`); }
          if (!who.includes(name)) who.push(name);
        }
      }
      let body = rest.trim();
      const task = /^할\s?일\s*[:：]\s*/.test(body) || !!due;
      body = body.replace(/^할\s?일\s*[:：]\s*/, '').trim();
      if (!body) { items.push({ line, notes: ['내용이 없음'], ok: false }); continue; }
      const ok = !notes.some(n => n.startsWith('과제'));
      if (task) {
        for (const name of who.length ? who : ['']) {
          items.push({ line, notes, ok, record: { id: `todo:${hash([project, name, body, due].join('|'))}`, type: 'todo', text: body.slice(0, 300), who: name, due, project, date, done: false } });
        }
      } else {
        items.push({ line, notes, ok, record: { id: `log:${date}:${hash([project, body].join('|'))}`, type: 'log', date, project, people: who, text: body.slice(0, 3000) } });
      }
    }
    return { items };
  }

  const api = { parse, findProject };
  if (typeof module !== 'undefined') module.exports = api; else root.Quick = api;
})(this);
