import { h, $, toast, saveBook, saveSet, closeLayer } from './app.js';
import { barcode } from './bars.js';
import { openEpub, openText, openPdf } from './books.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
let killer = null;

export async function openReader(b, file, set) {
  killer?.();
  const pdf = b.kind === 'pdf', ac = new AbortController(), on = (t, e, f, o) => t.addEventListener(e, f, { signal: ac.signal, ...o });
  b.marks ||= []; b.lines ||= [];
  const stage = h('div', { class: 'stage' }), foot = h('div', { class: 'foot' }), pct = h('div', { class: 'pct' });
  const range = h('input', { type: 'range', min: 0, max: 1000, 'aria-label': '읽은 위치' });
  const pp = b.progress; b.progress = 0; const scrub = h('div', { class: 'scrub' }, barcode(b, Math.round(Math.min(innerWidth, 1100) / 5), 'bars'), barcode(b, Math.round(Math.min(innerWidth, 1100) / 5), 'bars lit'), range); b.progress = pp;
  const markBtn = h('button', { class: 'btn', onclick: () => toggleMark() });
  const under = h('button', { class: 'btn fill big under', hidden: true, onclick: () => addLine() }, '밑줄 긋기');
  const root = h('div', { class: 'reader' + (pdf ? ' pdf' : ''), role: 'document' }, stage, foot,
    h('div', { class: 'rtop' }, h('button', { class: 'btn', onclick: () => close() }, '도서관으로'), h('strong', {}, b.title), markBtn),
    h('div', { class: 'rbot' }, pct, scrub, h('div', { class: 'opts' }, h('button', { class: 'btn', onclick: () => sideToc() }, pdf ? '차례와 책갈피' : '차례와 밑줄'), h('button', { class: 'btn', onclick: () => sideLook() }, pdf ? '화면 색' : '글자 모양'))), under);
  const theme = () => { root.classList.remove('sepia', 'night'); if (set.theme !== 'white') root.classList.add(set.theme); };
  theme();
  let eng, kept = null;
  let st; const store = () => { clearTimeout(st); st = setTimeout(() => saveBook(b).catch(() => toast('읽던 자리를 저장하지 못했습니다.')), 300); };
  const flush = () => { clearTimeout(st); return saveBook(b).catch(() => { }); };
  const ui = v => root.classList.toggle('ui', v);
  const isUi = () => root.classList.contains('ui');
  function close() { killer = null; ac.abort(); eng?.close(); flush(); getSelection()?.removeAllRanges(); CSS.highlights?.clear(); closeLayer(); }
  function kill() { ac.abort(); eng?.close(); }
  function shown() { b.progress = eng.progress(); b.opened = Date.now(); foot.textContent = eng.label(); const p = Math.round(b.progress * 100); pct.textContent = p + '%'; if (document.activeElement !== range || !range.matches(':active')) { range.value = b.progress * 1000; scrub.style.setProperty('--p', b.progress); } markBtn.textContent = eng.marked() ? '책갈피 빼기' : '책갈피 꽂기'; store(); }

  eng = pdf ? await pdfEngine() : await flowEngine();
  $('#layer').replaceChildren(root); killer = kill;
  await eng.start();

  /* 넘기기 */
  let sx, sy, t0, mode = null, busy = false;
  const go = async d => { if (busy) return; busy = true; try { ui(false); await eng.turn(d); } finally { busy = false; } };
  const zoomed = () => (visualViewport?.scale || 1) > 1.02;
  const picked = () => { const s = getSelection(); return s && !s.isCollapsed && s.rangeCount && stage.contains(s.anchorNode); };
  on(stage, 'touchstart', e => { if (e.touches.length > 1 || zoomed()) { mode = 'no'; eng.drag?.(0, true); return; } sx = e.touches[0].clientX; sy = e.touches[0].clientY; t0 = Date.now(); mode = picked() ? 'no' : null; }, { passive: true });
  on(stage, 'touchmove', e => {
    if (mode === 'no' || busy) return; const dx = e.touches[0].clientX - sx, dy = e.touches[0].clientY - sy;
    if (!mode) { if (picked() || Date.now() - t0 > 450) { mode = 'no'; return; } if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.2) mode = 'x'; else if (Math.abs(dy) > 14) { mode = 'no'; return; } }
    if (mode === 'x') { if (e.cancelable) e.preventDefault(); eng.drag?.(dx); }
  }, { passive: false });
  on(stage, 'touchend', e => { if (mode !== 'x') return; mode = null; swiped = Date.now(); const dx = e.changedTouches[0].clientX - sx; if (Math.abs(dx) > 44) go(dx < 0 ? 1 : -1); else eng.drag?.(0, true); });
  on(stage, 'touchcancel', () => { if (mode === 'x') eng.drag?.(0, true); mode = null; });
  let swiped = 0, hadSel = false, ut;
  on(stage, 'pointerdown', () => { hadSel = picked(); });
  on(stage, 'click', e => {
    if (Date.now() - swiped < 350 || picked() || hadSel) { hadSel = false; return; }
    const a = e.target.closest?.('a'); if (a) { e.preventDefault(); if (a.dataset.ch != null) eng.jump({ ch: +a.dataset.ch, id: a.dataset.to || null }); return; }
    if (isUi()) return ui(false); const x = e.clientX / innerWidth; if (zoomed()) return; x < .3 ? go(-1) : x > .7 ? go(1) : ui(true);
  });
  on(document, 'keydown', e => { if ($('.side')) { if (e.key === 'Escape') $('.side').remove(); return; } if (e.target === range) return; if (['ArrowRight', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); go(1); } else if (['ArrowLeft', 'PageUp'].includes(e.key)) { e.preventDefault(); go(-1); } else if (e.key === 'Escape') close(); });
  on(document, 'selectionchange', () => { clearTimeout(ut); if (!pdf && picked()) { kept = eng.pick() || kept; under.hidden = false; } else ut = setTimeout(() => { under.hidden = true; kept = null; }, 400); });
  on(range, 'input', () => { pct.textContent = Math.round(range.value / 10) + '%'; scrub.style.setProperty('--p', range.value / 1000); });
  on(range, 'change', async () => { await eng.seek(range.value / 1000); range.blur(); });
  let rz; on(window, 'resize', () => { if (zoomed()) return; clearTimeout(rz); rz = setTimeout(() => eng.layout(), 150); });
  on(document, 'visibilitychange', () => { if (document.hidden) flush(); });
  on(window, 'pagehide', flush);

  function toggleMark() { eng.marked() ? b.marks = b.marks.filter(m => !eng.here(m)) : b.marks.push({ ...eng.spot(), at: Date.now() }); shown(); }
  function addLine() { const l = (picked() && eng.pick()) || kept; kept = null; getSelection().removeAllRanges(); under.hidden = true; if (l) { b.lines.push({ ...l, at: Date.now() }); eng.paint(); store(); } }

  /* 차례, 책갈피, 밑줄 */
  let tab = 'toc';
  const side = (...k) => { $('.side')?.remove(); const s = h('div', { class: 'side' }, h('div', { class: 'bar' }, h('span'), h('button', { class: 'btn', onclick: () => s.remove() }, '닫기')), h('div', { class: 'in' }, ...k)); root.append(s); return s; };
  function sideToc() {
    const jump = async t => { $('.side')?.remove(); ui(false); await eng.jump(t); };
    const tabs = [['toc', '차례'], ['marks', '책갈피'], !pdf && ['lines', '밑줄']].filter(Boolean), empty = t => h('p', { class: 'txt', style: { marginTop: '48px' } }, t);
    const cur = b.toc?.reduce((a, t, i) => t.ch <= eng.chapter() ? i : a, -1), del = (list, x) => h('button', { class: 'btn', onclick: () => { b[list] = b[list].filter(y => y !== x); eng.paint?.(); shown(); sideToc(); } }, '빼기');
    const where = p => pdf ? `${p.ch + 1}쪽` : `${Math.round(eng.at(p) * 100)}%`;
    const sort = l => [...l].sort((x, y) => x.ch - y.ch || (x.off ?? x.s) - (y.off ?? y.s));
    const list = tab === 'toc' ? (b.toc?.length ? b.toc.map((t, i) => h('div', { class: 'item' + (i === cur ? ' cur' : '') + (t.k ? ' sub' : '') }, h('button', { onclick: () => jump(t) }, t.name))) : empty('이 책에는 차례가 없습니다.'))
      : tab === 'marks' ? (b.marks.length ? sort(b.marks).map(m => h('div', { class: 'item' }, h('button', { onclick: () => jump(m) }, `${where(m)}  ${m.text || ''}`), del('marks', m))) : empty('화면 가운데를 누르고 ‘책갈피 꽂기’를 누르면 여기에 모입니다.'))
        : (b.lines.length ? sort(b.lines).map(l => h('div', { class: 'item' }, h('button', { onclick: () => jump({ ch: l.ch, off: l.s }) }, h('q', {}, l.text)), del('lines', l))) : empty('문장을 길게 눌러 고른 뒤 ‘밑줄 긋기’를 누르면 여기에 모입니다.'));
    const s = side(h('div', { class: 'opts', style: { marginBottom: '24px' } }, tabs.map(([k, n]) => h('button', { class: 'btn' + (tab === k ? ' on' : ''), 'aria-pressed': tab === k, onclick: () => { tab = k; sideToc(); } }, n))), list);
    const c = s.querySelector('.cur'); if (c) s.scrollTop = c.offsetTop - innerHeight / 3;
  }
  function sideLook() {
    const pickRow = (title, key, list, f) => h('div', { class: 'set inr' }, h('h2', {}, title), h('div', { class: 'opts' }, list.map(([v, n]) => h('button', { class: 'btn' + (set[key] === v ? ' on' : ''), 'aria-pressed': set[key] === v, onclick: async () => { set[key] = v; saveSet(); f(); sideLook(); } }, n))));
    const re = () => eng.layout();
    side(!pdf && [pickRow('글꼴', 'font', [['serif', '리디바탕'], ['sans', '프리텐다드']], re),
    h('div', { class: 'set inr' }, h('h2', {}, `글자 크기 ${set.size}`), h('div', { class: 'opts' }, [[-1, '작게'], [1, '크게']].map(([d, n]) => h('button', { class: 'btn', onclick: () => { set.size = clamp(set.size + d, 14, 38); saveSet(); re(); sideLook(); } }, n)))),
    pickRow('줄 사이', 'lead', [[1.6, '좁게'], [1.9, '보통'], [2.25, '넓게']], re)],
      pickRow('화면 색', 'theme', [['white', '흰색'], ['sepia', '미색'], ['night', '검은색']].filter(x => !pdf || x[0] !== 'sepia'), theme),
      !pdf && h('p', { style: { fontFamily: set.font === 'sans' ? 'var(--sans)' : 'var(--serif)', fontSize: set.size + 'px', lineHeight: set.lead, marginTop: '52px', textAlign: 'center' } }, '책을 펼치면 방 안이 조용해지고, 글자들이 천천히 말을 걸어온다.'));
  }

  /* ───────── 글 책 ───────── */
  async function flowEngine() {
    const src = b.kind === 'epub' ? await openEpub(file, b) : openText(file, b), flow = h('div', { class: 'flow' });
    stage.append(flow);
    const W = b.weights, sum = W.reduce((a, c) => a + c, 0), pre = W.reduce((a, c) => (a.push(a.at(-1) + c), a), [0]);
    let ch = clamp(b.pos?.ch || 0, 0, src.count - 1), page = 0, pages = 1, n = 1, w = 1, nodes = [], total = 0, off = 0;
    const setX = (x, slide) => { flow.classList.toggle('slide', !!slide); flow.style.transform = `translate3d(${x}px,0,0)`; };
    const index = () => { nodes = []; total = 0; const t = document.createTreeWalker(flow, NodeFilter.SHOW_TEXT); let k; while (k = t.nextNode()) { if (!k.data.trim()) continue; nodes.push({ k, s: total }); total += k.length; } };
    const locate = o => { let a = 0, z = nodes.length - 1; while (a < z) { const m = (a + z + 1) >> 1; nodes[m].s <= o ? a = m : z = m - 1; } return nodes[a] && { k: nodes[a].k, i: clamp(o - nodes[a].s, 0, nodes[a].k.length) }; };
    const pageOf = o => {
      if (!nodes.length) return 0; const fx = flow.getBoundingClientRect().left - gapHalf;
      for (let t = 0; t < 60 && o < total; t++, o += t < 12 ? 1 : 9) { const p = locate(o), r = document.createRange(); if (p.i >= p.k.length) continue; r.setStart(p.k, p.i); r.setEnd(p.k, p.i + 1); const q = r.getClientRects()[0]; if (q && q.height) return clamp(Math.floor((q.left + 1 - fx) / w), 0, pages - 1); }
      return pages - 1;
    };
    let gapHalf = 0;
    const measure = () => {
      w = stage.clientWidth; n = (w > 960 || (w > 640 && innerHeight <= 500)) && w > stage.clientHeight ? 2 : 1; const margin = w < 600 ? 26 : 64;
      const c = Math.floor(n === 2 ? Math.min(w / 2 - (w < 960 ? 56 : 120), 560) : Math.min(w - margin * 2, 640)), gap = w / n - c; gapHalf = gap / 2;
      flow.className = 'flow' + (set.font === 'sans' ? ' sans' : '');
      Object.assign(flow.style, { width: w - gap + 'px', columnWidth: c + 'px', columnGap: gap + 'px', marginLeft: gapHalf + 'px' });
      flow.style.setProperty('--fs', set.size + 'px'); flow.style.setProperty('--lh', set.lead); flow.style.setProperty('--ih', stage.clientHeight - 8 + 'px');
      setX(0); void flow.offsetWidth; pages = Math.max(1, Math.ceil(Math.round((flow.scrollWidth + gap) / (c + gap) * 100 - 6) / 100 / n));
    };
    /* 이 쪽의 첫 글자 */
    const first = () => { if (page === 0 || !total) return 0; let a = 0, z = total - 1; while (a < z) { const m = (a + z) >> 1; pageOf(m) >= page ? z = m : a = m + 1; } return a; };
    const show = (slide, keep) => { setX(-page * w, slide); if (!keep) off = first(); b.pos = { ch, off, f: pages > 1 ? page / (pages - 1) : 0 }; shown(); };
    const paint = () => { if (!window.Highlight || !CSS.highlights) return; const rs = b.lines.filter(l => l.ch === ch).map(l => { const s = locate(l.s), e = locate(l.e - 1); if (!s || !e) return null; const r = document.createRange(); r.setStart(s.k, s.i); r.setEnd(e.k, Math.min(e.k.length, e.i + 1)); return r; }).filter(Boolean); CSS.highlights.set('line', new Highlight(...rs)); };
    let token = 0;
    async function load(i, to = {}) {
      const my = ++token; const frag = await src.chapter(i); if (my !== token) return; ch = i;
      flow.classList.remove('slide'); flow.replaceChildren(frag); const ims = [...flow.querySelectorAll('img')];
      await Promise.race([Promise.all([...ims.map(x => x.decode?.().catch(() => { })), document.fonts.load(`${set.size}px ${set.font === 'sans' ? 'Pretendard' : 'RIDIBatang'}`, '가').catch(() => { })]), new Promise(r => setTimeout(r, 4000))]);
      if (my !== token) return; index(); measure();
      const el = to.id && document.getElementById('k-' + to.id);
      page = to.end ? pages - 1 : el ? clamp(Math.floor((el.getBoundingClientRect().left + 1 - flow.getBoundingClientRect().left + gapHalf) / w), 0, pages - 1) : to.off != null && total ? pageOf(to.off) : to.f != null ? Math.round(to.f * (pages - 1)) : 0;
      show(false); paint();
    }
    const e = {
      start: () => load(ch, b.pos || {}),
      layout() { const o = off; measure(); page = total ? pageOf(o) : Math.min(page, pages - 1); show(false, true); paint(); },
      drag(dx, back) { setX(-page * w + (back ? 0 : dx), back); },
      async turn(d) {
        const p = page + d;
        if (p >= 0 && p < pages) { page = p; show(true); return; }
        const c = ch + d; if (c < 0 || c >= src.count) { setX(-page * w, true); toast(c < 0 ? '첫 쪽입니다' : '마지막 쪽입니다', 1400); return; }
        await load(c, d < 0 ? { end: true } : {});
      },
      jump: t => load(clamp(t.ch, 0, src.count - 1), t),
      seek(f) { let x = f * sum, i = 0; while (i < W.length - 1 && x >= pre[i + 1]) i++; return load(i, { f: clamp((x - pre[i]) / W[i], 0, 1) }); },
      progress: () => ch === src.count - 1 && page === pages - 1 ? 1 : Math.min(.99, (pre[ch] + W[ch] * page / pages) / sum),
      at: p => (pre[p.ch] + Math.min(W[p.ch], p.off || 0)) / sum,
      label: () => `${page + 1} / ${pages}`, chapter: () => ch,
      spot() { const p = locate(off); let t = ''; if (p) { let i = nodes.findIndex(x => x.k === p.k); t = p.k.data.slice(p.i); while (t.length < 40 && ++i < nodes.length) t += ' ' + nodes[i].k.data; } return { ch, off, text: t.replace(/\s+/g, ' ').trim().slice(0, 40) }; },
      here: m => m.ch === ch && pageOf(m.off) === page, marked: () => b.marks.some(m => m.ch === ch && pageOf(m.off) === page),
      pick() {
        const s = getSelection(); if (!s.rangeCount) return null; const r = s.getRangeAt(0); let a = null, z = null;
        for (const x of nodes) { if (!r.intersectsNode(x.k)) continue; const i = x.k === r.startContainer ? r.startOffset : 0, j = x.k === r.endContainer ? r.endOffset : x.k.length; if (j <= i) continue; a ??= x.s + i; z = x.s + j; }
        if (a == null) return null; let t = ''; for (const x of nodes) { const i = Math.max(a, x.s), j = Math.min(z, x.s + x.k.length); if (j > i) t += x.k.data.slice(i - x.s, j - x.s); } return { ch, s: a, e: z, text: t };
      },
      paint, close: () => { token++; src.close(); }
    }; return e;
  }

  /* ───────── PDF ───────── */
  async function pdfEngine() {
    const doc = await openPdf(file.slice(0)), N = doc.numPages; let i = clamp(b.pos?.ch || 0, 0, N - 1), token = 0, cache = new Map(), dead = false;
    const two = () => stage.clientWidth > stage.clientHeight && ratio < 1; let ratio = 1;
    const start = k => two() ? (k === 0 ? 0 : k - (k + 1) % 2) : k, span = k => !two() || k === 0 ? 1 : Math.min(2, N - k);
    const box = h('div', { style: { display: 'flex' } }); stage.append(box);
    const render = async k => {
      const key = `${k}/${stage.clientWidth}x${stage.clientHeight}/${two()}`; if (cache.has(key)) return cache.get(key);
      const p = (async () => { const pg = await doc.getPage(k + 1), v = pg.getViewport({ scale: 1 }), W = stage.clientWidth / (two() ? 2 : 1), s = Math.min(W / v.width, stage.clientHeight / v.height); let q = Math.max(2, devicePixelRatio) * 1.4; const area = v.width * v.height * s * s; q = Math.min(q, Math.sqrt(12e6 / area)); const vp = pg.getViewport({ scale: s * q }), c = h('canvas', { width: Math.round(vp.width), height: Math.round(vp.height), style: { width: v.width * s + 'px', height: v.height * s + 'px' }, role: 'img', 'aria-label': `${k + 1}쪽` }); await pg.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise; pg.cleanup(); return c; })();
      cache.set(key, p); p.catch(() => cache.delete(key)); while (cache.size > 6) { const [old, op] = cache.entries().next().value; cache.delete(old); op.then(c => { if (!c.isConnected) c.width = c.height = 0; }).catch(() => { }); } return p;
    };
    const show = async () => {
      const my = ++token; i = start(i); const cs = await Promise.all([...Array(span(i)).keys()].map(k => render(i + k))); if (my !== token || dead) return;
      box.style.transform = ''; box.replaceChildren(...cs); b.pos = { ch: i }; shown();
      const nx = i + span(i); for (let k = nx; k < Math.min(N, nx + (two() ? 2 : 1)); k++) render(k).catch(() => { });
    };
    return {
      async start() { const v = (await doc.getPage(Math.min(2, N))).getViewport({ scale: 1 }); ratio = v.width / v.height; await show(); },
      layout: () => show(), drag(dx, back) { box.style.transform = back ? '' : `translateX(${dx}px)`; },
      async turn(d) { const k = d > 0 ? i + span(i) : i === 0 ? -1 : start(i - 1); if (k < 0 || k >= N) { box.style.transform = ''; toast(k < 0 ? '첫 쪽입니다' : '마지막 쪽입니다', 1400); return; } i = k; await show(); },
      jump(t) { i = clamp(t.ch, 0, N - 1); return show(); }, seek(f) { i = Math.round(f * (N - 1)); return show(); },
      progress: () => i + span(i) >= N ? 1 : Math.min(.99, i / Math.max(1, N - 1)), label: () => span(i) > 1 ? `${i + 1}–${i + 2} / ${N}` : `${i + 1} / ${N}`, chapter: () => i + span(i) - 1,
      spot: () => ({ ch: i, off: 0 }), here: m => m.ch >= i && m.ch < i + span(i), marked: () => b.marks.some(m => m.ch >= i && m.ch < i + span(i)),
      close() { dead = true; token++; doc.destroy(); }
    };
  }
}
