"""앱 파일을 고친 뒤 실행: 오프라인 저장 목록(sw.js)을 새로 만든다."""
import os, json, hashlib
A = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
h, L = hashlib.sha1(), []
for r, ds, fs in os.walk(A):
    ds[:] = [d for d in ds if not d.startswith('.') and d != 'tools']
    for f in fs:
        p = os.path.relpath(os.path.join(r, f), A).replace(os.sep, '/')
        if p != 'sw.js' and not p.startswith('.') and not p.endswith(('.txt', '.md')): L.append(p)
L.sort()
for p in L: h.update(p.encode() + open(os.path.join(A, p), 'rb').read())
s = open(os.path.join(A, 'tools/sw.tmpl.js')).read().replace('__V__', 'seojae-' + h.hexdigest()[:10]).replace('__FILES__', json.dumps(['./' if p == 'index.html' else p for p in L]))
open(os.path.join(A, 'sw.js'), 'w').write(s); print(len(L), 'files')
