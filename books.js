/* 책 파일 읽기: EPUB, PDF, TXT */
const err = m => Object.assign(new Error(m), { user: m });
const xml = s => new DOMParser().parseFromString(s.replace(/^\uFEFF/, ''), 'application/xml');
const tags = (d, n) => [...d.getElementsByTagNameNS('*', n)];
export function join(base, href) {
  const p = (base ? base.split('/') : []);
  for (const s of href.split('/')) { if (s === '..') p.pop(); else if (s !== '.' && s !== '') p.push(s); }
  return p.join('/');
}
const dir = p => p.split('/').slice(0, -1).join('/');
const dec = s => { try { return decodeURIComponent(s); } catch { return s; } };
const file = (z, p) => z.file(p) || z.file(dec(p)) || z.file(new RegExp('^' + dec(p).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i'))[0] || null;
const str = async (z, p) => { const f = file(z, p); if (!f) throw new Error('없는 파일 ' + p); return decodeText((await f.async('uint8array')).buffer); };

export function decodeText(buf) {
  const u = new Uint8Array(buf);
  if (u[0] === 0xFF && u[1] === 0xFE) return new TextDecoder('utf-16le').decode(u);
  if (u[0] === 0xFE && u[1] === 0xFF) return new TextDecoder('utf-16be').decode(u);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(u); } catch { return new TextDecoder('euc-kr').decode(u); }
}

export async function parseEpub(buf) {
  let z; try { z = await JSZip.loadAsync(buf); } catch { throw err('파일이 손상됐습니다.'); }
  if (!z.file('META-INF/container.xml')) throw err('EPUB, PDF, TXT 파일만 넣을 수 있습니다.');
  if (z.file('META-INF/rights.xml') || z.file('META-INF/sinf.xml')) throw err('산 서점의 앱에서만 열리도록 잠긴 책입니다.');
  const enc = z.file('META-INF/encryption.xml');
  if (enc && tags(xml(await enc.async('string')), 'EncryptionMethod').some(m => !/obfuscation|embedding|pdf\/enc#RC/i.test(m.getAttribute('Algorithm') || ''))) throw err('산 서점의 앱에서만 열리도록 잠긴 책입니다.');
  const opf = dec(tags(xml(await str(z, 'META-INF/container.xml')), 'rootfile')[0].getAttribute('full-path')), d = xml(await str(z, opf)), base = dir(opf);
  const man = new Map(tags(d, 'item').map(i => [i.getAttribute('id'), { href: join(base, dec(i.getAttribute('href') || '')), type: i.getAttribute('media-type') || '', props: i.getAttribute('properties') || '' }]));
  const spine = tags(d, 'itemref').map(i => man.get(i.getAttribute('idref'))).filter(i => i && file(z, i.href)).map(i => i.href);
  if (!spine.length) throw err('책 안에 읽을 내용이 없습니다.');
  const one = n => tags(d, n)[0]?.textContent.trim() || '';
  const weights = [];
  for (const s of spine) { const t = (await str(z, s)).replace(/<(head|style|script)[\s\S]*?<\/\1>/gi, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' '); weights.push(Math.max(60, t.length)); }
  /* 차례 */
  let toc = [];
  const at = (b, href) => { const [p, f] = href.split('#'); const i = spine.indexOf(p ? join(b, dec(p)) : ''); return i < 0 ? null : { ch: i, id: f ? dec(f) : null }; };
  try {
    const nav = [...man.values()].find(i => /\bnav\b/.test(i.props));
    if (nav) {
      const n = xml(await str(z, nav.href)), el = tags(n, 'nav').find(x => /toc/.test(x.getAttribute('epub:type') || x.getAttributeNS('http://www.idpf.org/2007/ops', 'type') || '')) || tags(n, 'nav')[0];
      for (const a of tags(el, 'a')) { let k = 0; for (let e = a.parentElement; e && e !== el; e = e.parentElement) if (e.localName === 'ol') k++; const t = at(dir(nav.href), a.getAttribute('href') || ''); if (t) toc.push({ ...t, name: a.textContent.replace(/\s+/g, ' ').trim(), k: Math.max(0, k - 1) }); }
    }
    if (!toc.length) {
      const ncx = man.get(tags(d, 'spine')[0]?.getAttribute('toc')) || [...man.values()].find(i => /ncx/.test(i.type));
      if (ncx) for (const p of tags(xml(await str(z, ncx.href)), 'navPoint')) { let k = 0; for (let e = p.parentElement; e; e = e.parentElement) if (e.localName === 'navPoint') k++; const c = tags(p, 'content')[0], t = at(dir(ncx.href), c?.getAttribute('src') || ''); if (t) toc.push({ ...t, name: tags(p, 'text')[0]?.textContent.replace(/\s+/g, ' ').trim() || '', k }); }
    }
  } catch (e) { console.warn('차례를 읽지 못함', e); }
  toc = toc.filter(t => t.name);
  /* 표지 */
  let c = [...man.values()].find(i => /cover-image/.test(i.props)); 
  if (!c) { const m = tags(d, 'meta').find(m => m.getAttribute('name') === 'cover'); c = m && (man.get(m.getAttribute('content')) || null); }
  if (!c || !/^image/.test(c.type)) c = [...man.entries()].find(([id, i]) => /^image/.test(i.type) && /cover/i.test(id + i.href))?.[1];
  if (!c) { try { const s = await str(z, spine[0]), m = s.match(/<(?:img|image)[^>]+?(?:src|href)=["']([^"']+)/i); if (m && s.replace(/<head[\s\S]*?<\/head>|<[^>]+>|\s/g, '').length < 40) { const p = join(dir(spine[0]), dec(m[1])); c = { href: p, type: mime(p) }; } } catch { } }
  const cf = c && file(z, c.href);
  return { title: one('title'), author: tags(d, 'creator').map(e => e.textContent.trim()).filter(Boolean).slice(0, 3).join(', '), spine, weights, toc, len: weights.reduce((a, b) => a + b, 0), cover: cf ? await cf.async('arraybuffer') : null, coverType: c?.type || 'image/jpeg' };
}
const mime = p => ({ png: 'image/png', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp', avif: 'image/avif' })[p.split('.').pop().toLowerCase()] || 'image/jpeg';

const DROP = new Set(['script', 'style', 'link', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select', 'audio', 'video', 'source', 'base', 'meta', 'title', 'template', 'foreignobject', 'animate', 'set', 'use']);
const KEEP = new Set(['id', 'alt', 'colspan', 'rowspan', 'start', 'lang', 'dir', 'viewbox', 'd', 'x', 'y', 'width', 'height', 'fill', 'stroke', 'stroke-width', 'cx', 'cy', 'r', 'points', 'transform']);
export async function openEpub(buf, b) {
  const z = await JSZip.loadAsync(buf), cache = new Map();
  const img = async p => { if (cache.has(p)) return cache.get(p); const f = file(z, p); const u = f ? URL.createObjectURL(new Blob([await f.async('arraybuffer')], { type: mime(p) })) : null; cache.set(p, u); return u; };
  return {
    count: b.spine.length,
    async chapter(i) {
      const p = b.spine[i], s = await str(z, p); let d = new DOMParser().parseFromString(s, 'application/xhtml+xml');
      if (d.getElementsByTagName('parsererror').length || !d.getElementsByTagNameNS('*', 'body')[0]) d = new DOMParser().parseFromString(s, 'text/html');
      const out = document.createDocumentFragment(), base = dir(p);
      const walk = async (src, dst) => {
        for (const n of src.childNodes) {
          if (n.nodeType === 3 || n.nodeType === 4) { dst.append(document.createTextNode(n.nodeValue)); continue; }
          if (n.nodeType !== 1) continue;
          const t = n.localName.toLowerCase(); if (DROP.has(t)) continue;
          if (t === 'img' || t === 'image' || (t === 'svg' && n.getElementsByTagNameNS('*', 'image').length)) {
            const im = t === 'svg' ? n.getElementsByTagNameNS('*', 'image')[0] : n, r = im.getAttribute('src') || im.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || im.getAttribute('href') || im.getAttribute('xlink:href') || '';
            const u = r && !/^[a-z]+:/i.test(r) ? await img(join(base, dec(r.split('#')[0]))) : null; if (!u) continue;
            const e = new Image(); e.src = u; e.alt = im.getAttribute('alt') || ''; if (n.id) e.id = 'k-' + n.id; const pt = src.textContent.trim(); if (pt && /^(p|span|a|li|td|em|strong)$/i.test(src.localName || '')) e.className = 'inl'; dst.append(e); continue;
          }
          const svg = n.namespaceURI === 'http://www.w3.org/2000/svg', math = n.namespaceURI === 'http://www.w3.org/1998/Math/MathML';
          const e = svg || math ? document.createElementNS(n.namespaceURI, n.localName) : document.createElement(/^(body|html|head)$/.test(t) ? 'div' : t);
          for (const a of n.attributes) { const k = a.name.toLowerCase(); if (!KEEP.has(k)) continue; if ((k === 'width' || k === 'height') && !svg) continue; k === 'id' ? e.id = 'k-' + a.value : e.setAttribute(a.name, a.value); }
          const st = n.getAttribute('style') || '', al = st.match(/text-align\s*:\s*(center|right|left)/i); if (al) { e.style.textAlign = al[1]; e.style.textIndent = '0'; } if (/font-weight\s*:\s*(bold|[6-9]00)/i.test(st)) e.style.fontWeight = '700';
          if (t === 'a') { const hr = n.getAttribute('href'); if (hr && !/^[a-z]+:/i.test(hr)) { const [q, f] = hr.split('#'), c = q ? b.spine.indexOf(join(base, dec(q))) : i; if (c >= 0) { e.dataset.ch = c; if (f) e.dataset.to = dec(f); e.href = '#'; } } }
          dst.append(e); await walk(n, e);
        }
      };
      await walk(d.getElementsByTagNameNS('*', 'body')[0] || d.documentElement, out); return out;
    },
    close() { for (const u of cache.values()) if (u) URL.revokeObjectURL(u); }
  };
}

const HEAD = /^\s*(#{1,3}\s+\S.*|제\s*\d+\s*[장화부편권회](?:[\s.:].{0,40})?|\d+\s*[장화회](?:[\s.:].{0,40})?|(?:프롤로그|에필로그|머리말|맺음말|작가의 말)(?:[\s.:].{0,30})?|chapter\s+\d+(?:[\s.:].{0,40})?)\s*$/i;
export function parseText(s) {
  const out = []; let cur = null; const fresh = name => out.push(cur = { name, ps: [], n: 0 });
  for (const raw of s.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')) {
    const l = raw.trim();
    if (l && HEAD.test(l)) { fresh(l.replace(/^#+\s+/, '')); continue; }
    if (!cur) fresh(null); if (cur.n > 60000) { const nm = cur.name; fresh(null); cur.cont = nm; }
    cur.ps.push(l); cur.n += l.length;
  }
  if (!out.length) fresh(null);
  if (out.length > 1 && !out[0].name && !out[0].n) out.shift();
  for (const c of out) { while (c.ps.length && !c.ps[0]) c.ps.shift(); while (c.ps.length && !c.ps.at(-1)) c.ps.pop(); c.ps = c.ps.filter((p, i) => p || c.ps[i - 1]); c.plain = (c.name || '') + c.ps.join(''); }
  return out;
}
export function openText(s, b) {
  const chs = parseText(s); b.weights = chs.map(c => Math.max(20, c.plain.length)); b.toc = chs.map((c, i) => c.name && { ch: i, id: null, name: c.name, k: 0 }).filter(Boolean);
  return { count: chs.length, async chapter(i) { const f = document.createDocumentFragment(), c = chs[i]; const add = (t, x, k) => { const e = document.createElement(t); e.textContent = x; if (k) e.className = k; f.append(e); }; if (c.name) add('h2', c.name); for (const p of c.ps) p ? add('p', p) : add('p', '', 'gap'); return f; }, close() { } };
}

let lib;
export async function loadPdfLib() { if (!lib) { lib = await import('./lib/pdf.js'); lib.GlobalWorkerOptions.workerSrc = new URL('lib/pdf.worker.js', document.baseURI).href; } return lib; }
export async function openPdf(buf) {
  const L = await loadPdfLib(), u = p => new URL(p, document.baseURI).href;
  try { return await L.getDocument({ data: new Uint8Array(buf), cMapUrl: u('lib/cmaps/'), cMapPacked: true, standardFontDataUrl: u('lib/std/'), isEvalSupported: false }).promise; }
  catch (e) { throw e?.name === 'PasswordException' ? err('암호가 걸린 PDF입니다. 암호를 푼 파일을 넣어주세요.') : e; }
}
export async function readPdf(buf) {
  const d = await openPdf(buf), m = (await d.getMetadata().catch(() => null))?.info || {}, pg = await d.getPage(1), v0 = pg.getViewport({ scale: 1 }), v = pg.getViewport({ scale: 600 / v0.width });
  const c = document.createElement('canvas'); c.width = v.width; c.height = v.height; await pg.render({ canvasContext: c.getContext('2d'), viewport: v }).promise;
  const cover = await (await new Promise(r => c.toBlob(r, 'image/jpeg', .85))).arrayBuffer();
  const toc = [];
  const walk = async (l, k) => { for (const o of l || []) { try { const ds = typeof o.dest === 'string' ? await d.getDestination(o.dest) : o.dest; if (ds) toc.push({ ch: typeof ds[0] === 'number' ? ds[0] : await d.getPageIndex(ds[0]), name: o.title.trim(), k }); } catch { } if (k < 2) await walk(o.items, k + 1); } };
  await walk(await d.getOutline().catch(() => null), 0);
  const t = (m.Title || '').trim(), ok = t && !/untitled|제목 ?없음|microsoft|\.(docx?|hwpx?|indd|pptx?|ai|pdf)$/i.test(t) && !/\uFFFD/.test(t);
  const pages = d.numPages; d.destroy();
  return { title: ok ? t : '', author: ok ? m.Author || '' : '', pages, toc, len: pages * 650, cover, coverType: 'image/jpeg' };
}
