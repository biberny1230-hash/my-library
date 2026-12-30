import { parseEpub, openEpub, parseText, decodeText, readPdf, loadPdfLib } from './books.js';
import { openReader } from './reader.js';
import { barcode, wall, hash } from './bars.js';

/* ───────── 저장소 ───────── */
let dbp;
const db = () => dbp ||= new Promise((ok, no) => {
  const r = indexedDB.open('seojae', 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore('books', { keyPath: 'id' });
    r.result.createObjectStore('files');
    r.result.createObjectStore('kv');
  };
  r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); dbp = null; }; r.result.onclose = () => { dbp = null; }; ok(r.result); };
  r.onerror = () => { dbp = null; no(r.error); };
});
async function tx(stores, mode, fn) {
  const d = await db();
  return new Promise((ok, no) => {
    const t = d.transaction(stores, mode); let out;
    const q = fn(t); if (q) q.onsuccess = () => { out = q.result; };
    t.oncomplete = () => ok(out); t.onerror = t.onabort = () => no(t.error || new Error('저장 실패'));
  });
}
const getAll = () => tx('books', 'readonly', t => t.objectStore('books').getAll());
export const saveBook = b => tx('books', 'readwrite', t => { t.objectStore('books').put(b); });
const getFile = id => tx('files', 'readonly', t => t.objectStore('files').get(id));
const putBoth = (b, f) => tx(['books', 'files'], 'readwrite', t => { t.objectStore('books').put(b); t.objectStore('files').put(f, b.id); });
const delBook = id => tx(['books', 'files'], 'readwrite', t => { t.objectStore('books').delete(id); t.objectStore('files').delete(id); });

/* ───────── 도구 ───────── */
export const $ = s => document.querySelector(s);
export function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style') { for (const [a, b] of Object.entries(v)) a.startsWith('--') ? e.style.setProperty(a, b) : e.style[a] = b; }
    else if (k === 'class') e.className = v;
    else if (k in e && k !== 'list') e[k] = v; else e.setAttribute(k, v);
  }
  e.append(...kids.flat(9).filter(x => x != null && x !== false));
  return e;
}
let tt;
export function toast(m, ms = 2600) { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(tt); if (ms) tt = setTimeout(() => t.classList.remove('show'), ms); }
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export const ACC = { orange: ['주황', '#F23C00'], blue: ['파랑', '#1F3DFF'], green: ['초록', '#008A4E'], pink: ['분홍', '#E8206F'], violet: ['보라', '#6A2BE0'] };
export const paint = () => document.documentElement.style.setProperty('--ac', (ACC[S.set.accent] || ACC.orange)[1]);

function ask({ title, value, ok = '확인', no = '취소', red, body }) {
  return new Promise(res => {
    let input; let out = null;
    const d = h('dialog', { onclose: () => { d.remove(); res(out); } },
      h('h2', {}, title),
      body && h('p', { class: 'txt', style: { marginTop: '18px', marginBottom: '0' } }, body),
      value != null && (input = h('input', { class: 'field', value, 'aria-label': title, onkeydown: e => { if (e.key === 'Enter' && !e.isComposing) yes(); } })),
      h('div', { class: 'opts' }, no && h('button', { class: 'btn', onclick: () => d.close() }, no), h('button', { class: 'btn' + (red ? ' red' : ' fill'), onclick: () => yes() }, ok)));
    const yes = () => { out = input ? input.value.trim() : true; d.close(); };
    document.body.append(d); d.showModal(); if (input) { input.focus(); input.select(); }
  });
}

/* ───────── 상태 ───────── */
const S = { books: [], find: null, set: { title: '나만의 전자도서관', view: 'spine', accent: 'orange', shelves: [{ id: 'first', name: '첫 번째 책장' }], font: 'serif', size: 20, lead: 1.9, theme: 'white' } };
export const saveSet = () => tx('kv', 'readwrite', t => { t.objectStore('kv').put(JSON.parse(JSON.stringify(S.set)), 'set'); });
const urls = new Map();
function coverUrl(b) {
  if (!b.cover) return null;
  const old = urls.get(b.id); if (old && old.src === b.cover) return old.url;
  if (old) URL.revokeObjectURL(old.url);
  const url = URL.createObjectURL(new Blob([b.cover], { type: b.coverType || 'image/jpeg' })); urls.set(b.id, { src: b.cover, url }); return url;
}
const shelfOf = b => S.set.shelves.some(s => s.id === b.shelf) ? b.shelf : S.set.shelves[0].id;

const loadImg = (buf, type) => new Promise((ok, no) => { const u = URL.createObjectURL(new Blob([buf], { type })), i = new Image(); i.onload = () => { ok(i); setTimeout(() => URL.revokeObjectURL(u), 0); }; i.onerror = () => { URL.revokeObjectURL(u); no(new Error('그림을 읽지 못함')); }; i.src = u; });
async function shrink(buf, type) {
  const im = await loadImg(buf, type), k = Math.min(1, 700 / Math.max(im.naturalWidth || 500, 1)), W = Math.round((im.naturalWidth || 500) * k), H = Math.round((im.naturalHeight || 725) * k);
  const c = h('canvas', { width: W, height: H }), x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.drawImage(im, 0, 0, W, H);
  return (await new Promise(r => c.toBlob(r, 'image/jpeg', .86))).arrayBuffer();
}

/* ───────── 도서관 화면 ───────── */
const small = () => innerWidth <= 600 || innerHeight <= 500;
const em = t => [...t].reduce((a, c) => a + (c === ' ' ? .28 : /[\u1100-\uFFDC]/.test(c) ? .9 : /[A-Z0-9]/.test(c) ? .64 : .56), 0);
const tone = b => 'tone-' + (b.tone || 'white');
const lastRead = () => S.books.filter(b => b.opened && b.progress < 1).sort((a, b) => b.opened - a.opened)[0];
function spine(b) {
  const k = small() ? .8 : 1, x = hash(b.id), w = Math.round((64 + Math.min(100, (b.len || 0) / 2600)) * k), H = Math.round((374 + x % 6 * 27) * k), room = H - 22 - 74 * k;
  const one = Math.min(w * .46, 54), t = em(b.title), wide = w >= 92 * k; let fs = Math.min(one, room / t);
  const lines = fs < 21 && w > 58 ? 2 : 1; fs = Math.max(lines === 2 ? Math.min(w * .3, room * 1.75 / t) : fs, 17);
  const as = Math.max(17, Math.min(24, fs * .62)), inl = !wide && lines === 1 && b.author && t * fs + (em(b.author) + .8) * as < room, side = wide && lines === 1 && b.author && w > fs * 1.2 + as * 1.35 + 8;
  return h('button', { class: 'spine ' + tone(b), style: { width: w + 'px', height: H + 'px' }, 'aria-label': `${b.title} ${b.author || ''}`, onclick: () => showBook(b) },
    h('span', { class: 'lab', style: { height: room + 'px' } }, h('b', { style: { fontSize: fs + 'px', display: inl ? 'inline' : null, webkitLineClamp: lines } , class: lines === 2 ? 'two' : '' }, b.title), (inl || side) && h('i', { style: { fontSize: as + 'px', display: inl ? 'inline' : null, marginTop: inl ? '.7em' : null } }, b.author)),
    barcode(b, Math.round(w / 3), 'bars'));
}
function front(b) {
  return h('div', { class: 'front' }, h('button', { class: 'ft', onclick: () => showBook(b) }, b.title), b.author && h('p', {}, b.author), h('button', { class: 'go', onclick: () => read(b) }, '이어 읽기' + (b.progress >= .005 ? ` ${Math.round(b.progress * 100)}%` : '')), barcode(b, 76, 'bars'));
}
function cover(b, big) {
  const u = coverUrl(b);
  return h('div', { class: 'cover ' + tone(b) }, u ? h('img', { src: u, alt: b.title }) : [h('span', { class: 'n' }, b.title), b.author && h('span', { class: 'w' }, b.author), barcode(b, big ? 60 : 44, 'bars')]);
}
const holder = b => h('button', { class: 'hold', 'aria-label': `${b.title} ${b.author || ''}`, onclick: () => showBook(b) }, cover(b));
const ios = /iPad|iPhone/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

function shelvesView() {
  const q = (S.find || '').trim().toLowerCase(), covers = S.set.view === 'cover', now = q ? null : lastRead();
  const stand = (list, none) => h('div', { class: 'stand' + (covers ? ' covers' : '') }, list.length ? list.map(b => covers ? holder(b) : b === now ? front(b) : spine(b)) : none);
  if (q) { const hit = S.books.filter(b => (b.title + ' ' + (b.author || '')).toLowerCase().includes(q)); return [h('section', { class: 'shelf' }, stand(hit, h('p', { class: 'none' }, '제목이나 지은이가 맞는 책이 없습니다.')), h('div', { class: 'edge' }, h('span', { class: 'btn' }, `찾은 책 ${hit.length}권`)))]; }
  return S.set.shelves.map(s => h('section', { class: 'shelf' },
    stand(S.books.filter(b => shelfOf(b) === s.id).sort((a, b) => a.added - b.added), h('button', { class: 'btn none', onclick: () => pickBooks(s.id) }, '이 책장에 책 넣기')),
    h('div', { class: 'edge' }, h('button', { class: 'btn', onclick: () => editShelf(s) }, s.name))));
}
let install = null; addEventListener('beforeinstallprompt', e => { e.preventDefault(); install = e; if (!$('#layer').children.length) home(); }); addEventListener('appinstalled', () => { install = null; if (!$('#layer').children.length) home(); });
const seen = new Map(); let frontKey = null;
export function home() {
  document.title = S.set.title;
  const H = $('#home'); H.querySelectorAll('.stand').forEach((e, i) => seen.set(i, e.scrollLeft));
  const box = h('div', {}, shelvesView()), per = Math.round(innerWidth / (small() ? 3.4 : 4.2));
  const settle = first => box.querySelectorAll('.stand').forEach((e, i) => { const f = e.querySelector('.front'); e.scrollLeft = first && f ? f.offsetLeft - (e.clientWidth - f.offsetWidth) / 2 : seen.get(i) || 0; });
  H.replaceChildren(
    h('header', { class: 'top' },
      h('button', { class: 'title', 'aria-label': `${S.set.title}, 이름 바꾸기`, onclick: async () => { const v = await ask({ title: '도서관 이름', value: S.set.title, ok: '바꾸기' }); if (v) { S.set.title = v; await saveSet(); home(); } } }, S.set.title),
      S.books.length ? wall([...S.books].sort((a, b) => a.added - b.added), innerHeight <= 500 ? 2 : small() ? 4 : innerWidth > innerHeight ? 3 : 5, per, showBook) : '',
      h('nav', { class: 'menu' },
        h('button', { class: 'btn fill', onclick: () => pickBooks() }, '책 넣기'),
        h('button', { class: 'btn', onclick: () => writeBook() }, '글쓰기'),
        h('button', { class: 'btn', onclick: () => { S.find = S.find == null ? '' : null; home(); $('.find')?.focus(); } }, S.find == null ? '찾기' : '찾기 닫기'),
        h('button', { class: 'btn', onclick: async () => { S.set.view = S.set.view === 'spine' ? 'cover' : 'spine'; await saveSet(); home(); } }, S.set.view === 'spine' ? '표지로 보기' : '책등으로 보기'),
        h('button', { class: 'btn', onclick: showSettings }, '설정')),
      S.find != null ? h('input', { class: 'find', type: 'search', placeholder: '제목, 지은이', 'aria-label': '책 찾기', value: S.find, oninput: e => { S.find = e.target.value; box.replaceChildren(...shelvesView()); } }) : '',
      ios && !standalone() ? h('p', { class: 'notice' }, '사파리의 공유 버튼에서 ‘홈 화면에 추가’를 누르고, 홈 화면에 생긴 도서관을 열어 책을 넣으세요. 여기에 넣은 책은 홈 화면 앱으로 옮겨지지 않습니다.') : '',
      install && !standalone() ? h('button', { class: 'btn white', onclick: async () => { const p = install; install = null; await p.prompt(); home(); } }, '홈 화면에 앱으로 설치') : ''),
    box, h('footer', { class: 'bottom' }, S.find == null ? h('button', { class: 'btn', onclick: addShelf }, '새 책장 놓기') : ''));
  const fk = (lastRead()?.id || '') + innerWidth; settle(fk !== frontKey); frontKey = fk;
}
async function addShelf() { const v = await ask({ title: '새 책장 이름', value: '', ok: '놓기' }); if (v) { const s = { id: uid(), name: v }; S.set.shelves.push(s); await saveSet(); home(); return s; } }
function editShelf(s) {
  const i = S.set.shelves.indexOf(s), close = () => d.close();
  const inp = h('input', { class: 'field', value: s.name, 'aria-label': '책장 이름' });
  const move = async k => { S.set.shelves.splice(i, 1); S.set.shelves.splice(i + k, 0, s); await saveSet(); close(); home(); };
  const d = h('dialog', { onclose: () => d.remove() }, h('h2', {}, '책장'), inp, h('div', { class: 'opts' },
    i > 0 && h('button', { class: 'btn', onclick: () => move(-1) }, '위로'), i < S.set.shelves.length - 1 && h('button', { class: 'btn', onclick: () => move(1) }, '아래로'),
    S.set.shelves.length > 1 && h('button', { class: 'btn red', onclick: async () => { const to = S.set.shelves.find(x => x !== s); close(); if (!await ask({ title: `‘${s.name}’ 책장을 치울까요?`, body: `꽂힌 책은 ‘${to.name}’ 책장으로 옮깁니다.`, ok: '치우기', red: true })) return; for (const b of S.books) if (shelfOf(b) === s.id) { b.shelf = to.id; await saveBook(b); } S.set.shelves.splice(S.set.shelves.indexOf(s), 1); await saveSet(); home(); } }, '치우기'),
    h('button', { class: 'btn fill', onclick: async () => { s.name = inp.value.trim() || s.name; await saveSet(); close(); home(); } }, '저장')));
  document.body.append(d); d.showModal();
}

/* ───────── 책 넣기 ───────── */
let toShelf = null;
function pickBooks(shelf) { toShelf = shelf || null; $('#pick').value = ''; $('#pick').click(); }
async function addFiles(files, shelf) {
  const bad = []; let n = 0, lastB;
  for (const [i, f] of files.entries()) {
    toast(`${files.length > 1 ? `${i + 1}/${files.length} ` : ''}${f.name} 꽂는 중`, 0);
    try { lastB = await addOne(f, shelf); n++; } catch (e) { console.error(e); bad.push(`${f.name}: ${e?.name === 'QuotaExceededError' ? '기기 저장 공간이 모자랍니다.' : e.user || '파일이 손상됐거나 지원하지 않는 형식입니다.'}`); }
  }
  if (n) { S.find = null; navigator.storage?.persist?.().catch(() => {}); }
  home();
  if (bad.length) { $('#toast').classList.remove('show'); await ask({ title: n ? '일부 책을 넣지 못했습니다' : '책을 넣지 못했습니다', body: bad.join('\n'), no: null }); }
  else toast(n === 1 ? `‘${lastB.title}’ 꽂았습니다` : `${n}권을 꽂았습니다`);
}
async function addOne(f, shelf) {
  const buf = await f.arrayBuffer(), name = f.name.replace(/\.[^.]+$/, '').normalize('NFC'), sig = new TextDecoder('latin1').decode(buf.slice(0, 1024));
  let r, file = buf;
  if (sig.includes('%PDF-')) r = { kind: 'pdf', ...await readPdf(buf.slice(0)) };
  else if (sig.startsWith('PK')) r = { kind: 'epub', ...await parseEpub(buf) };
  else if (/\.(txt|md|markdown)$/i.test(f.name) || f.type.startsWith('text/')) { file = decodeText(buf); r = { kind: 'text', len: file.length }; }
  else throw Object.assign(new Error('type'), { user: 'EPUB, PDF, TXT 파일만 넣을 수 있습니다.' });
  const b = { id: uid(), title: name, author: '', shelf: shelf || S.set.shelves[0].id, added: Date.now(), progress: 0, pos: null, marks: [], lines: [], ...r, };
  b.title = (r.title || '').trim() || name; b.author = (r.author || '').trim();
  if (b.cover) { try { b.cover = await shrink(b.cover, b.coverType); b.coverType = 'image/jpeg'; } catch { b.cover = null; } }
  await putBoth(b, file); S.books.push(b); return b;
}
$('#pick').addEventListener('change', e => { const f = [...e.target.files]; if (f.length) addFiles(f, toShelf); });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); const f = [...(e.dataTransfer?.files || [])]; if (f.length && !$('#layer').children.length) addFiles(f); });

/* ───────── 책 한 권 ───────── */
function openPage(cls, ...kids) { const p = h('div', { class: 'page ' + cls }, ...kids); $('#layer').replaceChildren(p); $('#home').inert = true; document.body.style.overflow = 'hidden'; return p; }
export function closeLayer() { $('#layer').replaceChildren(); $('#home').inert = false; document.body.style.overflow = ''; home(); }

function showBook(b) {
  const again = () => { const y = $('.page')?.scrollTop || 0; showBook(b); $('.page').scrollTop = y; };
  const upd = async () => { await saveBook(b); again(); };
  const pct = Math.round((b.progress || 0) * 100);
  openPage('book', h('div', { class: 'hero' }, h('div', { class: 'bar' }, h('button', { class: 'btn', onclick: closeLayer }, '도서관으로'), b.kind === 'text' && h('button', { class: 'btn', onclick: () => writeBook(b) }, '글 고치기')),
      b.cover && h('img', { class: 'art', src: coverUrl(b), alt: '' }), h('h1', {}, b.title), b.author && h('p', { class: 'by' }, b.author),
      h('button', { class: 'btn big go', onclick: () => read(b) }, b.progress >= 1 ? '다시 펼치기' : b.opened ? '이어 읽기' + (pct ? ` ${pct}%` : '') : '읽기'),
      barcode(b, Math.round(innerWidth / 6), 'bars')),
    h('div', { class: 'info' },
      h('div', { class: 'set' }, h('h2', {}, '꽂을 책장'), h('div', { class: 'opts' }, S.set.shelves.map(s => h('button', { class: 'btn' + (shelfOf(b) === s.id ? ' on' : ''), 'aria-pressed': shelfOf(b) === s.id, onclick: () => { b.shelf = s.id; upd(); } }, s.name)))),
      h('div', { class: 'set' }, h('h2', {}, '책등'), h('div', { class: 'opts' }, [['white', '흰색'], ['black', '검은색'], ['accent', '강조색']].map(([k, n]) => h('button', { class: 'btn' + ((b.tone || 'white') === k ? ' on' : ''), 'aria-pressed': (b.tone || 'white') === k, onclick: () => { b.tone = k; upd(); } }, n)))),
      h('div', { class: 'set opts' },
        h('button', { class: 'btn', onclick: async () => { const t = await ask({ title: '책 제목', value: b.title, ok: '다음' }); if (t == null) return; const a = await ask({ title: '지은이', value: b.author || '', ok: '바꾸기' }); b.title = t || b.title; if (a != null) b.author = a; upd(); } }, '제목 바꾸기'),
        h('button', { class: 'btn', onclick: () => { const p = $('#pickimg'); p.value = ''; p.onchange = async () => { const f = p.files[0]; if (!f) return; try { b.cover = await shrink(await f.arrayBuffer(), f.type); b.coverType = 'image/jpeg'; upd(); } catch { toast('이 그림은 표지로 쓸 수 없습니다. JPG나 PNG를 골라주세요.'); } }; p.click(); } }, '표지 그림 넣기'),
        b.cover && h('button', { class: 'btn', onclick: () => { b.cover = null; upd(); } }, '표지 그림 빼기'),
        h('button', { class: 'btn red', onclick: async () => { if (await ask({ title: `‘${b.title}’ 책을 버릴까요?`, body: '밑줄과 책갈피도 함께 지워집니다. 되돌릴 수 없습니다.', ok: '버리기', red: true })) { await delBook(b.id); S.books = S.books.filter(x => x !== b); closeLayer(); toast('책을 버렸습니다'); } } }, '버리기'))));
}
async function read(b) {
  try {
    toast('책을 펼치는 중', 0);
    const f = await getFile(b.id); if (f == null) throw new Error('no file');
    b.opened = Date.now(); saveBook(b);
    document.body.style.overflow = 'hidden'; $('#home').inert = true;
    await openReader(b, f, S.set); $('#toast').classList.remove('show');
  } catch (e) { console.error(e); closeLayer(); toast('책을 펼치지 못했습니다. 파일을 다시 넣어주세요.', 4000); }
}

/* ───────── 글쓰기 ───────── */
async function writeBook(b) {
  let text = b ? await getFile(b.id) : '', timer, dirty = false, chain = Promise.resolve();
  const T = h('input', { class: 't', placeholder: '제목', value: b?.title || '', 'aria-label': '제목' }), A = h('input', { class: 'a', placeholder: '지은이', value: b?.author || '', 'aria-label': '지은이' });
  const X = h('textarea', { placeholder: '여기에 쓰면 자동으로 저장됩니다.', value: text, 'aria-label': '본문' });
  const save = () => chain = chain.then(async () => {
    clearTimeout(timer); if (!dirty) return; dirty = false;
    if (!b) { if (!T.value.trim() && !X.value.trim()) return; b = { id: uid(), kind: 'text', shelf: S.set.shelves[0].id, added: Date.now(), progress: 0, pos: null, marks: [], lines: [], cover: null, mine: true }; S.books.push(b); }
    b.title = T.value.trim() || '제목 없는 책'; b.author = A.value.trim(); 
    if (X.value !== text) { moveLines(b, text, X.value); text = X.value; }
    b.len = text.length; await putBoth(b, text);
  }).catch(e => { dirty = true; console.error(e); toast('저장하지 못했습니다. 저장 공간을 확인해주세요.', 4000); });
  const touch = () => { dirty = true; clearTimeout(timer); timer = setTimeout(save, 700); };
  [T, A, X].forEach(e => e.addEventListener('input', touch));
  const hide = () => { if (!X.isConnected) return document.removeEventListener('visibilitychange', hide); if (document.hidden) save(); };
  document.addEventListener('visibilitychange', hide);
  openPage('write', h('div', { class: 'bar' },
    h('button', { class: 'btn', onclick: () => { const s = X.selectionStart, pre = X.value.slice(0, s), ins = (pre && !pre.endsWith('\n') ? '\n\n' : pre && !pre.endsWith('\n\n') ? '\n' : '') + '# '; X.focus(); X.setRangeText(ins, s, X.selectionEnd, 'end'); touch(); } }, '새 장 시작'),
    h('button', { class: 'btn fill', onclick: async () => { await save(); if (dirty) return; b ? showBook(b) : closeLayer(); } }, '다 썼어요')), h('div', { class: 'in' }, T, A, X));
  if (!b) T.focus();
}
/* 글을 고친 뒤에도 밑줄이 제 문장을 따라가게 */
function moveLines(b, before, after) {
  if (!b.lines?.length && !b.marks?.length) return;
  const chs = parseText(after).map(c => c.plain);
  b.lines = b.lines.flatMap(l => { for (const i of [l.ch, ...chs.keys()]) { const s = chs[i]?.indexOf(l.text) ?? -1; if (s >= 0) return [{ ...l, ch: i, s, e: s + l.text.length }]; } return []; });
  b.marks = b.marks.filter(m => m.ch < chs.length);
}

/* ───────── 설정과 백업 ───────── */
async function showSettings() {
  const est = await navigator.storage?.estimate?.().catch(() => null), mb = est ? Math.max(1, Math.round(est.usage / 1048576)) : null;
  let ready = false; try { ready = !!navigator.serviceWorker?.controller || !!(await navigator.serviceWorker?.getRegistration())?.active; } catch { }
  const out = h('div', { class: 'opts' });
  const make = async () => {
    toast('백업 만드는 중', 0);
    try {
      const z = new JSZip(), list = [];
      for (const b of S.books) { const f = await getFile(b.id), { cover, ...m } = b; z.file('files/' + b.id, f, { compression: b.kind === 'text' ? 'DEFLATE' : 'STORE' }); if (cover) z.file('covers/' + b.id, cover); list.push({ ...m, hasCover: !!cover }); }
      z.file('library.json', JSON.stringify({ v: 1, set: S.set, books: list }));
      const d = new Date(), nm = `도서관 백업 ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.zip`;
      const file = new File([await z.generateAsync({ type: 'blob' })], nm, { type: 'application/zip' });
      $('#toast').classList.remove('show');
      out.replaceChildren(h('button', { class: 'btn fill', onclick: async () => {
        if (ios && navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); } catch (e) { if (e.name !== 'AbortError') toast('저장 창을 열지 못했습니다.'); } }
        else { const u = URL.createObjectURL(file); h('a', { href: u, download: nm }).click(); setTimeout(() => URL.revokeObjectURL(u), 60000); }
      } }, '백업을 파일 앱에 저장'));
    } catch (e) { console.error(e); toast('백업을 만들지 못했습니다. 저장 공간을 확인해주세요.', 4000); }
  };
  out.append(h('button', { class: 'btn fill', onclick: make }, '백업 만들기'), h('button', { class: 'btn', onclick: () => { $('#pickzip').value = ''; $('#pickzip').click(); } }, '백업에서 되살리기'));
  openPage('', h('div', { class: 'bar' }, h('button', { class: 'btn', onclick: closeLayer }, '도서관으로')),
    h('div', { class: 'info' }, h('h1', {}, '설정'),
      h('div', { class: 'set' }, h('h2', {}, '강조색'), h('div', { class: 'opts pal' }, Object.entries(ACC).map(([k, [n, c]]) => h('button', { class: 'sw' + ((S.set.accent || 'orange') === k ? ' on' : ''), style: { background: c }, 'aria-label': n, 'aria-pressed': (S.set.accent || 'orange') === k, onclick: async () => { S.set.accent = k; paint(); await saveSet(); showSettings(); } })))),
      h('div', { class: 'set' }, h('h2', {}, ready ? '인터넷 없이 열 준비가 됐습니다' : '아직 인터넷이 필요합니다'), h('p', { class: 'txt' }, ready ? `책 ${S.books.length}권이 이 기기 안에 있습니다.${mb ? ` 저장 공간은 ${mb >= 1024 ? (mb / 1024).toFixed(1) + 'GB' : mb + 'MB'} 쓰고 있습니다.` : ''}` : '인터넷에 연결된 채로 도서관을 닫았다가 한 번 더 열어주세요.')),
      h('div', { class: 'set' }, h('h2', {}, '백업'), h('p', { class: 'txt' }, '책은 이 기기에만 있습니다. 홈 화면에서 도서관을 지우면 책도 함께 사라지니 가끔 백업해두세요.'), out)));
}
$('#pickzip').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return; toast('백업을 되살리는 중', 0);
  try {
    const z = await JSZip.loadAsync(await f.arrayBuffer()), j = z.file('library.json'); if (!j) throw new Error('not backup');
    const { set, books } = JSON.parse(await j.async('string')); let n = 0;
    for (const s of set.shelves) if (!S.set.shelves.some(x => x.id === s.id)) S.set.shelves.push(s); else if (!S.books.some(b => !b.guide)) S.set.shelves.find(x => x.id === s.id).name = s.name;
    if (!S.books.some(b => !b.guide)) S.set = { ...S.set, ...set, shelves: S.set.shelves };
    await saveSet(); paint();
    for (const m of books) {
      if (S.books.some(b => b.id === m.id)) continue; const zf = z.file('files/' + m.id); if (!zf) continue;
      const { hasCover, ...b } = m; b.cover = hasCover ? await z.file('covers/' + m.id).async('arraybuffer') : null;
      await putBoth(b, await zf.async(b.kind === 'text' ? 'string' : 'arraybuffer')); S.books.push(b); n++;
    }
    closeLayer(); toast(n ? `${n}권을 되살렸습니다` : '백업에 있는 책이 이미 다 꽂혀 있습니다');
  } catch (err) { console.error(err); toast('도서관 백업 파일이 아니거나 손상됐습니다.', 4000); }
});

/* ───────── 시작 ───────── */
const GUIDE = `# 책 넣기

위쪽의 ‘책 넣기’를 누르면 파일 앱이 열립니다. EPUB, PDF, TXT 파일을 고르면 책장에 꽂힙니다. 여러 권을 한꺼번에 골라도 됩니다.

책등의 두께는 글의 길이를 따릅니다. 긴 책일수록 두껍습니다.

맨 위의 바코드는 꽂힌 책 전부의 글입니다. 읽은 만큼 막대에 색이 켜집니다.

서점 앱에서 산 전자책은 그 앱에서만 열리도록 잠겨 있어서 가져올 수 없습니다.

# 읽기

화면 오른쪽을 누르면 다음 쪽, 왼쪽을 누르면 이전 쪽입니다. 손가락으로 밀어도 넘어갑니다.

가운데를 누르면 차례, 글자 모양, 책갈피가 나옵니다.

문장을 길게 눌러 고른 다음 ‘밑줄 긋기’를 누르면 밑줄이 남습니다. 모아둔 밑줄은 차례 화면에서 볼 수 있습니다.

# 나만의 책 쓰기

‘글쓰기’를 누르고 제목과 글을 적으면 그대로 한 권의 책이 됩니다. 쓰는 동안 자동으로 저장됩니다.

줄 맨 앞에 #을 붙이면 새 장이 시작되고 차례에 들어갑니다.

표지 그림과 책등은 책을 눌러서 바꿀 수 있습니다. 도서관 전체의 강조색은 설정에 있습니다.

# 책장 정리

‘새 책장 놓기’로 책장을 늘리고, 책장 이름을 누르면 이름과 순서를 바꿀 수 있습니다. 맨 위의 도서관 이름도 누르면 바뀝니다.

# 백업

책은 이 기기 안에만 있습니다. 아이패드와 휴대폰은 책장이 따로라서, 한쪽에서 만든 백업을 다른 쪽에서 되살리면 책과 밑줄이 옮겨집니다. 홈 화면에서 도서관을 지우면 책도 사라집니다. 설정에서 가끔 백업을 만들어 파일 앱에 저장해두세요.
`;
(async () => {
  try {
    const set = await tx('kv', 'readonly', t => t.objectStore('kv').get('set'));
    if (set) Object.assign(S.set, set);
    if (S.set.title === '나의 서재') S.set.title = '나만의 전자도서관';
    paint();
    S.books = await getAll();
    if (!set) {
      const b = { id: 'guide', guide: true, kind: 'text', title: '도서관 사용법', author: '', shelf: 'first', added: Date.now(), progress: 0, pos: null, marks: [], lines: [], cover: null , len: GUIDE.length };
      await putBoth(b, GUIDE); S.books = [b]; await saveSet();
    }
    home();
  } catch (e) { console.error(e); $('#home').replaceChildren(h('h1', { class: 'title' }, '도서관을 열지 못했습니다'), h('p', { class: 'notice' }, '사파리의 개인정보 보호 브라우징에서는 책을 저장할 수 없습니다. 일반 창이나 홈 화면 앱에서 열어주세요.')); }
  let rw = innerWidth; addEventListener('resize', () => { if (innerWidth !== rw && !$('#layer').children.length) { rw = innerWidth; if (document.activeElement?.className !== 'find') home(); } });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(console.error);
})();
