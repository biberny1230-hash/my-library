/* 책의 글 양으로 그리는 바코드. 읽은 만큼 색이 켜진다. */
const NS = 'http://www.w3.org/2000/svg';
export const hash = s => { let x = 7; for (const c of s) x = (x * 31 + c.codePointAt(0)) >>> 0; return x; };
const rng = s => { let a = hash(s) || 1; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; };
const W = [1, 1, 1, 1, 2, 2, 3];
/* 폭 units 를 막대로 정확히 채운다 */
function fill(units, r) { const o = []; let x = 0; while (x < units) { const w = Math.min(units - x, W[r() * W.length | 0]); o.push([x, w, r()]); x += w + 1 + (r() < .14 ? 1 : 0); } return o; }
const el = (n, a) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); return e; };
const box = (u, cls) => el('svg', { viewBox: `0 0 ${u} 100`, preserveAspectRatio: 'none', class: cls, 'aria-hidden': 'true', 'shape-rendering': 'crispEdges' });
const rect = (x, w, h) => `M${x} ${100 - h}h${w}V100h${-w}z`;

export function barcode(b, units, cls = 'bars') {
  const s = box(units, cls), p = (b.progress || 0) * units; let on = '', off = '';
  for (const [x, w] of fill(units, rng(b.id))) x + w / 2 <= p ? on += rect(x, w, 100) : off += rect(x, w, 100);
  s.append(el('path', { d: off, class: 'off' }), el('path', { d: on, class: 'on' })); return s;
}
/* 서가 전체를 채우는 바코드. 책마다 글 양만큼 자리를 차지한다 */
export function wall(books, rows, per, pick) {
  const total = rows * per, sum = books.reduce((a, b) => a + Math.max(b.len || 0, 400), 0), out = Array.from({ length: rows }, () => ({ on: '', off: '' })), map = [];
  let at = 0;
  books.forEach((b, i) => {
    const u = i === books.length - 1 ? total - at : Math.max(4, Math.round(Math.max(b.len || 0, 400) / sum * total)), r = rng(b.id), base = 62 + hash(b.id) % 26, p = (b.progress || 0) * u;
    for (const [x, w, k] of fill(Math.max(0, Math.min(u, total - at) - 1), r)) { const g = at + x, row = g / per | 0, X = g % per; if (row >= rows) break; const h = Math.min(100, Math.round(base - 14 + k * 28)); out[row][x + w / 2 <= p ? 'on' : 'off'] += rect(X, Math.min(w, per - X), h); }
    map.push([at, b]); at += u;
  });
  const d = document.createElement('div'); d.className = 'wall';
  out.forEach((o, i) => { const s = box(per, 'bars'); s.append(el('path', { d: o.off, class: 'off' }), el('path', { d: o.on, class: 'on' })); s.addEventListener('click', e => { const q = s.getBoundingClientRect(), g = i * per + (e.clientX - q.left) / q.width * per; const m = map.filter(m => m[0] <= g).at(-1); if (m) pick(m[1]); }); d.append(s); });
  return d;
}
