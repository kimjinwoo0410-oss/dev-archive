import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { marked } from 'https://esm.sh/marked@15';
import DOMPurify from 'https://esm.sh/dompurify@3';
import { SUPABASE_URL, SUPABASE_ANON_KEY, SITE } from './config.js';

/* ───────────── 공통 유틸 ───────────── */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const app = $('#app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const md = s => DOMPurify.sanitize(marked.parse(s || '', { gfm: true, breaks: true }));
const clamp = v => Math.max(0, Math.min(100, parseInt(v, 10) || 0));
const safeUrl = u => (/^https?:\/\//i.test(u || '') ? u : '');
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const fmtDate = d => { if (!d) return ''; const [y, m, dd] = String(d).slice(0, 10).split('-'); return `${y}. ${+m}. ${+dd}.`; };
const fmtMonth = ym => { const [y, m] = ym.split('-'); return `${y}년 ${+m}월`; };
const excerpt = (s, n = 140) => String(s || '').replace(/```[\s\S]*?```/g, ' ').replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[#>*_`~|-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const mapBy = list => Object.fromEntries(list.map(x => [x.id, x]));

const KINDS = ['개발 일지', '기능 추가', '버그 수정', '기획', '아이디어', '마일스톤', '회고'];
const STATUSES = ['기획', '진행 중', '일시 중지', '완료'];
const kindClass = k => 'k' + Math.max(0, KINDS.indexOf(k));
const statusClass = s => ({ '기획': 's-plan', '진행 중': 's-active', '일시 중지': 's-pause', '완료': 's-done' }[s] || 's-plan');

let toastTimer;
function toast(m, bad = false) {
  const t = $('#toast'); t.textContent = m; t.className = 'toast show' + (bad ? ' bad' : '');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.className = 'toast'), 2600);
}
function koErr(e) {
  const m = e?.message || String(e);
  if (/Invalid login credentials/i.test(m)) return '이메일 또는 비밀번호가 올바르지 않습니다.';
  if (/Email not confirmed/i.test(m)) return '이메일 인증이 완료되지 않은 계정입니다.';
  if (/does not exist|schema cache/i.test(m)) return '데이터베이스 테이블이 없습니다. Supabase에서 schema.sql을 실행했는지 확인하세요.';
  if (/row-level security|permission denied/i.test(m)) return '권한이 없습니다. 관리자 등록(schema.sql 5번)을 했는지 확인하세요.';
  if (/Failed to fetch|NetworkError/i.test(m)) return '서버에 연결할 수 없습니다. 인터넷 연결이나 config.js의 주소를 확인하세요.';
  return m;
}

/* ───────────── 데이터 저장소: Supabase ───────────── */
function supabaseStore() {
  const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const ok = ({ data, error }) => { if (error) throw error; return data; };
  return {
    demo: false,
    async session() { return (await db.auth.getSession()).data.session; },
    onAuth(cb) { db.auth.onAuthStateChange((_e, s) => cb(s)); },
    async signIn(email, password) { const { error } = await db.auth.signInWithPassword({ email, password }); if (error) throw error; },
    async signOut() { await db.auth.signOut(); },
    async isAdmin() { return !!ok(await db.rpc('is_admin')); },
    async projects() { return ok(await db.from('projects').select('*').order('sort').order('created_at', { ascending: false })); },
    async project(id) { return ok(await db.from('projects').select('*').eq('id', id).maybeSingle()); },
    async entries({ projectId } = {}) {
      let q = db.from('entries').select('*').order('happened_on', { ascending: false }).order('created_at', { ascending: false });
      if (projectId) q = q.eq('project_id', projectId);
      return ok(await q);
    },
    async entry(id) { return ok(await db.from('entries').select('*').eq('id', id).maybeSingle()); },
    async save(table, row) {
      const { id, ...v } = row;
      const q = id ? db.from(table).update(v).eq('id', id) : db.from(table).insert(v);
      return ok(await q.select().single());
    },
    async remove(table, id) { ok(await db.from(table).delete().eq('id', id)); },
  };
}

/* ───────────── 데이터 저장소: 데모 (브라우저 저장) ───────────── */
function demoStore() {
  const KEY = 'devarchive-demo-v1';
  let data = null;
  try { data = JSON.parse(localStorage.getItem(KEY)); } catch { }
  if (!data) data = seedData();
  const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { } };
  let session = null;
  try { session = JSON.parse(sessionStorage.getItem(KEY + '-s')); } catch { }
  const listeners = [];
  const vis = r => !!session || r.published;
  const visEntry = e => !!session || (e.published && (!e.project_id || data.projects.find(p => p.id === e.project_id)?.published));
  const sortE = a => [...a].sort((x, y) => (y.happened_on + y.created_at).localeCompare(x.happened_on + x.created_at));
  return {
    demo: true,
    async session() { return session; },
    onAuth(cb) { listeners.push(cb); },
    async signIn() { session = { user: { id: 'demo', email: 'demo@local' } }; try { sessionStorage.setItem(KEY + '-s', JSON.stringify(session)); } catch { } },
    async signOut() { session = null; try { sessionStorage.removeItem(KEY + '-s'); } catch { } },
    async isAdmin() { return !!session; },
    async projects() { return data.projects.filter(vis).sort((a, b) => a.sort - b.sort || b.created_at.localeCompare(a.created_at)); },
    async project(id) { const p = data.projects.find(p => p.id === id); return p && vis(p) ? p : null; },
    async entries({ projectId } = {}) { let a = sortE(data.entries.filter(visEntry)); if (projectId) a = a.filter(e => e.project_id === projectId); return a; },
    async entry(id) { const e = data.entries.find(e => e.id === id); return e && visEntry(e) ? e : null; },
    async save(table, row) {
      const now = new Date().toISOString(), list = data[table];
      if (row.id) { const i = list.findIndex(x => x.id === row.id); list[i] = { ...list[i], ...row, updated_at: now }; persist(); return list[i]; }
      const r = { ...row, id: uid(), created_at: now, updated_at: now }; list.push(r); persist(); return r;
    },
    async remove(table, id) {
      data[table] = data[table].filter(x => x.id !== id);
      if (table === 'projects') data.entries.forEach(e => { if (e.project_id === id) e.project_id = null; });
      persist();
    },
  };
}

function seedData() {
  const t = new Date().toISOString();
  const p1 = 'demo-p1', p2 = 'demo-p2';
  return {
    projects: [
      { id: p1, name: '트로이메라이', summary: '(샘플) 유니티로 만드는 2D 액션 RPG', description: '## 목표\n이도류 검사 캐릭터를 중심으로 한 횡스크롤 액션 RPG.\n\n- 엔진: Unity\n- 언어: C#\n- 현재 단계: 전투 시스템 프로토타입', status: '진행 중', progress: 35, tech: ['Unity', 'C#'], link: '', sort: 0, published: true, created_at: t, updated_at: t },
      { id: p2, name: 'AI 문진 앱', summary: '(샘플) 안드로이드 기반 AI 자동 문진 시스템', description: '병원 대기 시간에 환자가 증상을 입력하면 AI가 문진표를 정리해주는 앱.', status: '진행 중', progress: 60, tech: ['Android', 'AI'], link: '', sort: 1, published: true, created_at: t, updated_at: t },
    ],
    entries: [
      { id: 'demo-e1', project_id: p1, title: '이도류 기본 콤보 구현', kind: '기능 추가', happened_on: '2026-11-26', body: '좌/우 검을 번갈아 휘두르는 **3단 콤보**를 만들었다.\n\n- 입력 버퍼 0.25초\n- 3타째에 넉백 추가\n\n다음엔 캔슬 타이밍을 조정할 예정.', code: 'if (Input.GetButtonDown("Attack") && comboStep < 3)\n{\n    comboStep++;\n    animator.SetTrigger("Attack" + comboStep);\n}', code_lang: 'C#', published: true, created_at: t, updated_at: t },
      { id: 'demo-e2', project_id: p2, title: '문진 결과 요약 화면 완성', kind: '마일스톤', happened_on: '2026-11-23', body: '환자가 입력한 답변을 카드 형태로 요약해 의료진에게 보여주는 화면을 완성했다.', code: '', code_lang: '', published: true, created_at: t, updated_at: t },
      { id: 'demo-e3', project_id: p1, title: '점프 후 착지 시 미끄러짐 버그', kind: '버그 수정', happened_on: '2026-11-20', body: '착지 순간 마찰이 0이 되는 Physics Material 때문이었다. 지면 판정 시 마찰값을 바꿔서 해결.', code: '', code_lang: '', published: true, created_at: t, updated_at: t },
      { id: 'demo-e4', project_id: p2, title: '다음 단계 로드맵', kind: '기획', happened_on: '2026-11-18', body: '1. 음성 입력 지원\n2. 다국어 문진표\n3. 병원 대시보드 연동', code: '', code_lang: '', published: false, created_at: t, updated_at: t },
    ],
  };
}

/* ───────────── 상태 & 인증 ───────────── */
const configured = SUPABASE_URL && !SUPABASE_URL.includes('YOUR_PROJECT') && SUPABASE_ANON_KEY && !SUPABASE_ANON_KEY.includes('YOUR_');
const store = configured ? supabaseStore() : demoStore();
let session = null, admin = false, epoch = 0;

async function refreshAuth() {
  session = await store.session();
  admin = session ? await store.isAdmin().catch(() => false) : false;
}

/* ───────────── 레이아웃 ───────────── */
const parts = () => location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);

function renderNav() {
  const r = parts()[0] || 'home';
  const links = [['home', '홈', '#'], ['projects', '프로젝트', '#projects'], ['log', '개발 일지', '#log']];
  $('#nav').innerHTML =
    links.map(([k, l, h]) => `<a href="${h}" class="${r === k || (k === 'projects' && r === 'project') || (k === 'log' && r === 'entry') ? 'on' : ''}">${l}</a>`).join('') +
    (session ? `<a href="#admin" class="nav-admin ${r === 'admin' ? 'on' : ''}">작업실</a><button id="logout" class="btn ghost sm">로그아웃</button>` : '');
  $('#logout')?.addEventListener('click', async () => {
    await store.signOut(); await refreshAuth(); toast('로그아웃했습니다');
    if (location.hash && location.hash !== '#') location.hash = ''; else render();
  });
}

function renderChrome() {
  document.title = SITE.name;
  $('#brand').innerHTML = esc(SITE.name).replace(/^(\S{3})/, '◈ <b>$1</b>');
  $('#demo-banner').hidden = !store.demo;
  $('#footer-text').textContent = `© ${new Date().getFullYear()} ${SITE.owner || SITE.name}`;
  $('#footer-links').innerHTML = [
    safeUrl(SITE.github) && `<a href="${esc(SITE.github)}" target="_blank" rel="noopener">GitHub</a>`,
    SITE.email && `<a href="mailto:${esc(SITE.email)}">Email</a>`,
    `<a href="#admin">관리자</a>`,
  ].filter(Boolean).join('');
}

/* ───────────── 컴포넌트 ───────────── */
const empty = (m, action = '') => `<div class="empty"><p>${m}</p>${action}</div>`;
const privateBadge = r => (r.published ? '' : '<span class="badge-private">비공개</span>');
const progressBar = v => `<div class="progress" role="progressbar" aria-valuenow="${clamp(v)}" aria-valuemin="0" aria-valuemax="100"><div class="progress-bar" style="width:${clamp(v)}%"></div></div>`;
const chips = list => (list || []).map(t => `<span class="chip">${esc(t)}</span>`).join('');

function statsBy(entries) {
  const s = {};
  for (const e of entries) {
    if (!e.project_id) continue;
    const x = (s[e.project_id] ||= { count: 0, last: null });
    x.count++; if (!x.last || e.happened_on > x.last) x.last = e.happened_on;
  }
  return s;
}

function projectCard(p, stats) {
  const st = stats[p.id] || { count: 0, last: null };
  return `<a class="project-card" href="#project/${p.id}">
    <div class="pc-top"><span class="status ${statusClass(p.status)}">${esc(p.status)}</span>${privateBadge(p)}</div>
    <h3>${esc(p.name)}</h3>
    <p class="pc-summary">${esc(p.summary)}</p>
    <div class="pc-progress"><div class="progress-label"><span>진행률</span><b>${clamp(p.progress)}%</b></div>${progressBar(p.progress)}</div>
    <div class="pc-foot"><div class="chips">${chips((p.tech || []).slice(0, 4))}</div><span class="muted small">기록 ${st.count}${st.last ? ` · ${fmtDate(st.last)}` : ''}</span></div>
  </a>`;
}

function entryItem(e, pmap, showProject = true) {
  const p = pmap[e.project_id];
  return `<a class="tl-item" href="#entry/${e.id}">
    <time class="tl-date">${fmtDate(e.happened_on)}</time>
    <div class="tl-body">
      <div class="tl-meta"><span class="kind ${kindClass(e.kind)}">${esc(e.kind)}</span>${showProject && p ? `<span class="tl-project">${esc(p.name)}</span>` : ''}${privateBadge(e)}${e.code ? '<span class="tl-code">&lt;/&gt;</span>' : ''}</div>
      <h3>${esc(e.title)}</h3>
      ${excerpt(e.body) ? `<p>${esc(excerpt(e.body))}</p>` : ''}
    </div>
  </a>`;
}

function groupedTimeline(entries, pmap, showProject = true) {
  if (!entries.length) return empty('아직 기록이 없습니다.');
  const groups = [];
  for (const e of entries) {
    const ym = String(e.happened_on).slice(0, 7);
    if (!groups.length || groups.at(-1).ym !== ym) groups.push({ ym, items: [] });
    groups.at(-1).items.push(e);
  }
  return groups.map(g => `<div class="tl-group"><div class="tl-month">${fmtMonth(g.ym)}<span>${g.items.length}</span></div><div class="timeline">${g.items.map(e => entryItem(e, pmap, showProject)).join('')}</div></div>`).join('');
}

const notFound = () => ({
  title: '찾을 수 없음',
  html: `<div class="empty-page"><div class="big">404</div><h2>페이지를 찾을 수 없습니다</h2><p class="muted">비공개로 바뀌었거나 삭제된 기록일 수 있어요.</p><a class="btn" href="#">홈으로</a></div>`,
});

function bindCopy(root = app) {
  $$('[data-copy]', root).forEach(b => b.addEventListener('click', async () => {
    const text = b.dataset.copy === 'url' ? location.href : b.closest('.code-block').querySelector('code').textContent;
    try { await navigator.clipboard.writeText(text); toast(b.dataset.copy === 'url' ? '링크를 복사했습니다' : '코드를 복사했습니다'); }
    catch { toast('복사하지 못했습니다', true); }
  }));
}

/* ───────────── 공개 페이지 ───────────── */
async function homePage() {
  const [projects, entries] = await Promise.all([store.projects(), store.entries()]);
  const stats = statsBy(entries), pmap = mapBy(projects);
  const active = projects.filter(p => p.status === '진행 중').length;
  const stat = (k, v) => `<div class="stat"><div class="stat-v">${v}</div><div class="stat-k">${k}</div></div>`;
  return {
    title: SITE.name,
    html: `
    <section class="hero">
      <div class="eyebrow">${esc(SITE.eyebrow)}</div>
      <h1>${esc(SITE.headline).replace(/\n/g, '<br>')}</h1>
      <p class="lead">${esc(SITE.intro)}</p>
      <div class="hero-actions"><a class="btn primary" href="#projects">프로젝트 보기</a><a class="btn" href="#log">개발 일지</a></div>
      <div class="stats">${stat('프로젝트', projects.length)}${stat('진행 중', active)}${stat('개발 기록', entries.length)}${stat('최근 업데이트', entries[0] ? fmtDate(entries[0].happened_on) : '—')}</div>
    </section>
    <section class="section">
      <div class="section-head"><h2>프로젝트</h2><a href="#projects" class="more">전체 보기 →</a></div>
      ${projects.length ? `<div class="project-grid">${projects.slice(0, 6).map(p => projectCard(p, stats)).join('')}</div>` : empty('아직 공개된 프로젝트가 없습니다.')}
    </section>
    <section class="section">
      <div class="section-head"><h2>최근 업데이트</h2><a href="#log" class="more">전체 일지 →</a></div>
      ${entries.length ? `<div class="timeline">${entries.slice(0, 6).map(e => entryItem(e, pmap)).join('')}</div>` : empty('아직 공개된 기록이 없습니다.')}
    </section>`,
  };
}

async function projectsPage() {
  const [projects, entries] = await Promise.all([store.projects(), store.entries()]);
  const stats = statsBy(entries);
  return {
    title: '프로젝트',
    html: `
    <div class="page-head"><div class="eyebrow">PROJECTS</div><h1>프로젝트</h1><p class="lead">진행 중인 작업과 완료한 작업의 현황입니다.</p></div>
    <div class="filters" id="status-filter"><button class="pill on" data-s="">전체 <span>${projects.length}</span></button>${STATUSES.map(s => `<button class="pill" data-s="${s}">${s} <span>${projects.filter(p => p.status === s).length}</span></button>`).join('')}</div>
    <div class="project-grid" id="plist"></div>`,
    after() {
      const draw = s => { const list = projects.filter(p => !s || p.status === s); $('#plist').innerHTML = list.map(p => projectCard(p, stats)).join('') || empty('해당하는 프로젝트가 없습니다.'); };
      $$('#status-filter .pill').forEach(b => b.onclick = () => { $$('#status-filter .pill').forEach(x => x.classList.toggle('on', x === b)); draw(b.dataset.s); });
      draw('');
    },
  };
}

async function logPage() {
  const [projects, entries] = await Promise.all([store.projects(), store.entries()]);
  const pmap = mapBy(projects);
  return {
    title: '개발 일지',
    html: `
    <div class="page-head"><div class="eyebrow">DEV LOG</div><h1>개발 일지</h1><p class="lead">모든 프로젝트의 개발 과정을 시간순으로 모았습니다.</p></div>
    <div class="toolbar">
      <input id="q" type="search" placeholder="제목 · 내용 검색">
      <select id="fp"><option value="">모든 프로젝트</option>${projects.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select>
      <select id="fk"><option value="">모든 유형</option>${KINDS.map(k => `<option>${k}</option>`).join('')}</select>
    </div>
    <div id="log-list"></div>`,
    after() {
      const draw = () => {
        const q = $('#q').value.trim().toLowerCase(), fp = $('#fp').value, fk = $('#fk').value;
        const list = entries.filter(e => (!fp || e.project_id === fp) && (!fk || e.kind === fk) && (!q || [e.title, e.body, e.code].join(' ').toLowerCase().includes(q)));
        $('#log-list').innerHTML = groupedTimeline(list, pmap);
      };
      $('#q').oninput = draw; $('#fp').onchange = draw; $('#fk').onchange = draw; draw();
    },
  };
}

async function projectPage(id) {
  const p = await store.project(id).catch(() => null);
  if (!p) return notFound();
  const entries = await store.entries({ projectId: id });
  const link = safeUrl(p.link);
  return {
    title: p.name,
    html: `
    <a class="back" href="#projects">← 프로젝트</a>
    <section class="project-hero">
      <div class="pc-top"><span class="status ${statusClass(p.status)}">${esc(p.status)}</span>${privateBadge(p)}</div>
      <h1>${esc(p.name)}</h1>
      <p class="lead">${esc(p.summary)}</p>
      <div class="ph-progress"><div class="progress-label"><span>전체 진행률</span><b>${clamp(p.progress)}%</b></div>${progressBar(p.progress)}</div>
      <div class="ph-meta"><div class="chips">${chips(p.tech)}</div>
        <div class="actions">${link ? `<a class="btn sm" href="${esc(link)}" target="_blank" rel="noopener">링크 열기 ↗</a>` : ''}<button class="btn sm" data-copy="url">공유 링크 복사</button>${admin ? `<a class="btn sm" href="#admin/project/${p.id}">수정</a><a class="btn sm primary" href="#admin/entry/new/${p.id}">+ 기록 추가</a>` : ''}</div>
      </div>
    </section>
    <div class="project-layout">
      <section>${p.description ? `<h2 class="h-sm">소개</h2><div class="prose panel">${md(p.description)}</div>` : ''}</section>
      <section><h2 class="h-sm">개발 타임라인 <span class="muted">${entries.length}</span></h2>${groupedTimeline(entries, {}, false)}</section>
    </div>`,
    after() { bindCopy(); },
  };
}

async function entryPage(id) {
  const e = await store.entry(id).catch(() => null);
  if (!e) return notFound();
  const p = e.project_id ? await store.project(e.project_id).catch(() => null) : null;
  let older = null, newer = null;
  if (p) {
    const list = await store.entries({ projectId: p.id });
    const i = list.findIndex(x => x.id === e.id);
    older = list[i + 1]; newer = list[i - 1];
  }
  return {
    title: e.title,
    html: `
    <article class="entry">
      <a class="back" href="${p ? `#project/${p.id}` : '#log'}">← ${p ? esc(p.name) : '개발 일지'}</a>
      <header class="entry-head">
        <div class="tl-meta"><span class="kind ${kindClass(e.kind)}">${esc(e.kind)}</span>${p ? `<a class="tl-project" href="#project/${p.id}">${esc(p.name)}</a>` : ''}${privateBadge(e)}</div>
        <h1>${esc(e.title)}</h1>
        <div class="entry-sub"><time>${fmtDate(e.happened_on)}</time><div class="actions"><button class="btn sm" data-copy="url">공유 링크 복사</button>${admin ? `<a class="btn sm" href="#admin/entry/${e.id}">수정</a>` : ''}</div></div>
      </header>
      ${e.body ? `<div class="prose">${md(e.body)}</div>` : ''}
      ${e.code ? `<div class="code-block"><div class="code-head"><span>${esc(e.code_lang || 'code')}</span><button class="btn ghost sm" data-copy="code">복사</button></div><pre><code>${esc(e.code)}</code></pre></div>` : ''}
      ${p ? `<nav class="entry-nav">${older ? `<a href="#entry/${older.id}"><small>← 이전 기록</small><span>${esc(older.title)}</span></a>` : '<span></span>'}${newer ? `<a class="next" href="#entry/${newer.id}"><small>다음 기록 →</small><span>${esc(newer.title)}</span></a>` : '<span></span>'}</nav>` : ''}
    </article>`,
    after() { bindCopy(); },
  };
}

/* ───────────── 관리자 ───────────── */
function loginView() {
  return {
    title: '관리자 로그인',
    html: `<div class="auth-wrap"><form id="login" class="panel auth">
      <div class="eyebrow">ADMIN</div><h2>관리자 로그인</h2>
      <p class="muted small">${store.demo ? '데모 모드: 아무 이메일/비밀번호나 입력하면 로그인됩니다.' : '사이트 주인만 로그인할 수 있습니다.'}</p>
      <label>이메일<input type="email" name="email" required autocomplete="username"></label>
      <label>비밀번호<input type="password" name="password" required autocomplete="current-password"></label>
      <button class="btn primary block">로그인</button><p class="form-msg" id="form-msg"></p>
    </form></div>`,
    after() {
      $('#login').onsubmit = async ev => {
        ev.preventDefault();
        const f = new FormData(ev.target), btn = ev.target.querySelector('button');
        btn.disabled = true; $('#form-msg').textContent = '';
        try { await store.signIn(f.get('email'), f.get('password')); await refreshAuth(); toast('로그인했습니다'); render(); }
        catch (err) { $('#form-msg').textContent = koErr(err); btn.disabled = false; }
      };
    },
  };
}

const noAccess = () => ({
  title: '권한 없음',
  html: `<div class="empty-page"><h2>관리자 권한이 없는 계정입니다</h2><p class="muted">Supabase SQL Editor에서 schema.sql의 5번(관리자 등록)을 실행했는지 확인하세요.</p></div>`,
});

async function dashboard() {
  const [projects, entries] = await Promise.all([store.projects(), store.entries()]);
  const pmap = mapBy(projects), stats = statsBy(entries);
  const stat = (k, v) => `<div class="stat"><div class="stat-v">${v}</div><div class="stat-k">${k}</div></div>`;
  return {
    title: '작업실',
    html: `
    <div class="page-head row"><div><div class="eyebrow">WORKSPACE</div><h1>작업실</h1></div>
      <div class="actions"><a class="btn" href="#admin/project/new">+ 새 프로젝트</a><a class="btn primary" href="#admin/entry/new">+ 새 기록</a></div></div>
    <div class="stats compact">${stat('전체 기록', entries.length)}${stat('공개 기록', entries.filter(e => e.published).length)}${stat('비공개 기록', entries.filter(e => !e.published).length)}${stat('프로젝트', projects.length)}</div>
    <section class="section">
      <div class="section-head"><h2>프로젝트</h2></div>
      ${projects.length ? `<div class="table">${projects.map(p => `
        <div class="tr">
          <div class="td grow"><a href="#project/${p.id}" class="strong">${esc(p.name)}</a><div class="muted small">${esc(p.summary)}</div></div>
          <div class="td"><span class="status ${statusClass(p.status)}">${esc(p.status)}</span></div>
          <div class="td w-prog">${progressBar(p.progress)}<span class="small muted">${clamp(p.progress)}%</span></div>
          <div class="td small muted">기록 ${stats[p.id]?.count || 0}</div>
          <label class="td switch"><input type="checkbox" data-toggle="projects:${p.id}" ${p.published ? 'checked' : ''}><span>공개</span></label>
          <div class="td"><a class="btn sm" href="#admin/project/${p.id}">수정</a></div>
        </div>`).join('')}</div>` : empty('프로젝트를 먼저 만들어 보세요.', '<a class="btn primary" href="#admin/project/new">+ 새 프로젝트</a>')}
    </section>
    <section class="section">
      <div class="section-head"><h2>개발 기록</h2><input id="aq" type="search" class="search-sm" placeholder="검색"></div>
      <div class="table" id="alist"></div>
    </section>`,
    after() {
      const draw = () => {
        const q = $('#aq').value.trim().toLowerCase();
        const list = entries.filter(e => !q || [e.title, e.body, pmap[e.project_id]?.name].join(' ').toLowerCase().includes(q));
        $('#alist').innerHTML = list.map(e => `
          <div class="tr">
            <div class="td small muted w-date">${fmtDate(e.happened_on)}</div>
            <div class="td grow"><a href="#entry/${e.id}" class="strong">${esc(e.title)}</a><div class="muted small">${esc(pmap[e.project_id]?.name || '프로젝트 없음')}</div></div>
            <div class="td"><span class="kind ${kindClass(e.kind)}">${esc(e.kind)}</span></div>
            <label class="td switch"><input type="checkbox" data-toggle="entries:${e.id}" ${e.published ? 'checked' : ''}><span>공개</span></label>
            <div class="td"><a class="btn sm" href="#admin/entry/${e.id}">수정</a></div>
          </div>`).join('') || empty('기록이 없습니다.');
      };
      $('#aq').oninput = draw; draw();
      $('.page', app).addEventListener('change', async ev => {
        const t = ev.target.dataset?.toggle; if (!t) return;
        const [table, id] = t.split(':');
        try {
          await store.save(table, { id, published: ev.target.checked });
          const list = table === 'projects' ? projects : entries; const r = list.find(x => x.id === id); if (r) r.published = ev.target.checked;
          toast(ev.target.checked ? '공개로 전환했습니다' : '비공개로 전환했습니다');
        } catch (err) { ev.target.checked = !ev.target.checked; toast(koErr(err), true); }
      });
    },
  };
}

const mdField = (name, label, value, rows = 12) => `
  <div class="md-field">
    <div class="md-head"><span class="label">${label}</span><div class="tabs"><button type="button" class="tab on" data-tab="write">작성</button><button type="button" class="tab" data-tab="preview">미리보기</button></div></div>
    <textarea name="${name}" rows="${rows}">${esc(value)}</textarea>
    <div class="prose md-preview" hidden></div>
    <p class="hint">마크다운 지원 — # 제목 · **굵게** · - 목록 · \`코드\` · [링크](https://…) · ![이미지](이미지 주소)</p>
  </div>`;

function bindMd() {
  $$('.md-field').forEach(f => {
    const ta = $('textarea', f), pv = $('.md-preview', f);
    $$('.tab', f).forEach(t => t.onclick = () => {
      const prev = t.dataset.tab === 'preview';
      $$('.tab', f).forEach(x => x.classList.toggle('on', x === t));
      ta.hidden = prev; pv.hidden = !prev;
      if (prev) pv.innerHTML = md(ta.value) || '<p class="muted">내용이 없습니다.</p>';
    });
  });
}

function bindDelete(table, id, label) {
  $('#del')?.addEventListener('click', async () => {
    if (!confirm(`${label}을(를) 삭제할까요? 되돌릴 수 없습니다.`)) return;
    try { await store.remove(table, id); toast('삭제했습니다'); location.hash = '#admin'; }
    catch (err) { toast(koErr(err), true); }
  });
}

async function projectForm(id) {
  const p = id === 'new' ? { name: '', summary: '', description: '', status: '진행 중', progress: 0, tech: [], link: '', sort: 0, published: false } : await store.project(id).catch(() => null);
  if (!p) return notFound();
  return {
    title: p.id ? '프로젝트 수정' : '새 프로젝트',
    html: `
    <a class="back" href="#admin">← 작업실</a>
    <form id="pform" class="form panel">
      <h1 class="h-form">${p.id ? '프로젝트 수정' : '새 프로젝트'}</h1>
      <label>프로젝트 이름<input name="name" required value="${esc(p.name)}" placeholder="예: 트로이메라이"></label>
      <label>한 줄 소개<input name="summary" value="${esc(p.summary)}" placeholder="카드에 표시되는 짧은 설명"></label>
      <div class="grid2">
        <label>상태<select name="status">${STATUSES.map(s => `<option ${s === p.status ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
        <label>진행률 <b id="pv">${clamp(p.progress)}%</b><input type="range" name="progress" min="0" max="100" step="5" value="${clamp(p.progress)}"></label>
      </div>
      <div class="grid2">
        <label>사용 기술 (쉼표로 구분)<input name="tech" value="${esc((p.tech || []).join(', '))}" placeholder="Unity, C#"></label>
        <label>링크 (GitHub, 데모 등)<input name="link" type="url" value="${esc(p.link)}" placeholder="https://"></label>
      </div>
      ${mdField('description', '상세 소개', p.description, 8)}
      <div class="grid2">
        <label>정렬 순서 (작을수록 앞)<input name="sort" type="number" value="${p.sort || 0}"></label>
        <label class="check"><input type="checkbox" name="published" ${p.published ? 'checked' : ''}> 공개 사이트에 표시</label>
      </div>
      <div class="form-actions">${p.id ? '<button type="button" id="del" class="btn danger">삭제</button>' : '<span></span>'}<button class="btn primary">저장</button></div>
    </form>`,
    after() {
      bindMd();
      const r = $('#pform [name=progress]'); r.oninput = () => ($('#pv').textContent = r.value + '%');
      bindDelete('projects', p.id, '프로젝트');
      $('#pform').onsubmit = async ev => {
        ev.preventDefault();
        const f = new FormData(ev.target), btn = ev.submitter || $('#pform .btn.primary');
        const row = {
          name: String(f.get('name')).trim(), summary: String(f.get('summary')).trim(), description: String(f.get('description')),
          status: f.get('status'), progress: clamp(f.get('progress')),
          tech: String(f.get('tech')).split(',').map(s => s.trim()).filter(Boolean),
          link: String(f.get('link')).trim(), sort: parseInt(f.get('sort'), 10) || 0, published: f.has('published'),
        };
        if (p.id) row.id = p.id;
        btn.disabled = true;
        try { const saved = await store.save('projects', row); toast('저장했습니다'); location.hash = '#project/' + saved.id; }
        catch (err) { toast(koErr(err), true); btn.disabled = false; }
      };
    },
  };
}

async function entryForm(id, presetProject) {
  const projects = await store.projects();
  const e = id === 'new'
    ? { title: '', kind: '개발 일지', happened_on: today(), body: '', code: '', code_lang: '', published: false, project_id: presetProject || projects[0]?.id || null }
    : await store.entry(id).catch(() => null);
  if (!e) return notFound();
  return {
    title: e.id ? '기록 수정' : '새 기록',
    html: `
    <a class="back" href="#admin">← 작업실</a>
    <form id="eform" class="form panel">
      <h1 class="h-form">${e.id ? '기록 수정' : '새 개발 기록'}</h1>
      <label>제목<input name="title" required value="${esc(e.title)}" placeholder="오늘 한 작업을 한 줄로"></label>
      <div class="grid3">
        <label>프로젝트<select name="project_id"><option value="">프로젝트 없음</option>${projects.map(p => `<option value="${p.id}" ${p.id === e.project_id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
        <label>유형<select name="kind">${KINDS.map(k => `<option ${k === e.kind ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
        <label>날짜<input type="date" name="happened_on" required value="${esc(e.happened_on)}"></label>
      </div>
      ${mdField('body', '내용', e.body, 14)}
      <details class="code-details" ${e.code ? 'open' : ''}>
        <summary>코드 첨부 ${e.code ? '' : '(선택)'}</summary>
        <label>언어<input name="code_lang" value="${esc(e.code_lang)}" placeholder="C#, Kotlin, Python…"></label>
        <label>코드<textarea name="code" rows="10" class="mono" spellcheck="false">${esc(e.code)}</textarea></label>
      </details>
      <label class="check"><input type="checkbox" name="published" ${e.published ? 'checked' : ''}> 공개 사이트에 게시 <span class="muted small">(내용과 코드 모두 공개 · 프로젝트도 공개 상태여야 보임)</span></label>
      <div class="form-actions">${e.id ? '<button type="button" id="del" class="btn danger">삭제</button>' : '<span></span>'}<button class="btn primary">저장</button></div>
    </form>`,
    after() {
      bindMd();
      bindDelete('entries', e.id, '기록');
      $('#eform').onsubmit = async ev => {
        ev.preventDefault();
        const f = new FormData(ev.target), btn = ev.submitter || $('#eform .btn.primary');
        const row = {
          title: String(f.get('title')).trim(), project_id: f.get('project_id') || null, kind: f.get('kind'),
          happened_on: f.get('happened_on'), body: String(f.get('body')), code: String(f.get('code')),
          code_lang: String(f.get('code_lang')).trim(), published: f.has('published'),
        };
        if (e.id) row.id = e.id;
        btn.disabled = true;
        try { const saved = await store.save('entries', row); toast('저장했습니다'); location.hash = '#entry/' + saved.id; }
        catch (err) { toast(koErr(err), true); btn.disabled = false; }
      };
    },
  };
}

/* ───────────── 라우터 ───────────── */
async function route() {
  const [r = 'home', a, b, c] = parts();
  switch (r) {
    case 'home': return homePage();
    case 'projects': return projectsPage();
    case 'log': return logPage();
    case 'project': return projectPage(a);
    case 'entry': return entryPage(a);
    case 'admin':
      if (!session) return loginView();
      if (!admin) return noAccess();
      if (a === 'project' && b) return projectForm(b);
      if (a === 'entry' && b) return entryForm(b, c);
      return dashboard();
    default: return notFound();
  }
}

async function render() {
  const my = ++epoch;
  renderNav();
  app.innerHTML = '<div class="loading"><span></span></div>';
  let view;
  try { view = await route(); }
  catch (err) {
    view = { title: '오류', html: `<div class="empty-page"><h2>불러오지 못했습니다</h2><p class="muted">${esc(koErr(err))}</p><button class="btn" onclick="location.reload()">다시 시도</button></div>` };
  }
  if (my !== epoch) return;
  document.title = view.title === SITE.name ? SITE.name : `${view.title} | ${SITE.name}`;
  app.innerHTML = `<div class="page">${view.html}</div>`;
  window.scrollTo(0, 0);
  view.after?.();
}

/* ───────────── 시작 ───────────── */
renderChrome();
await refreshAuth();
store.onAuth(s => setTimeout(async () => {
  if ((s?.user?.id || null) === (session?.user?.id || null)) return;
  await refreshAuth(); render();
}, 0));
window.addEventListener('hashchange', render);
render();
