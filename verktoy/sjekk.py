"""Kvalitetssjekk av hele kmpris.no. Skriver 'OK' og avslutter med kode 0 hvis alt er i orden.

Testene (antall feil per test skrives ut til slutt):
  a  interne lenker som ikke virker (alle statiske sider, ankere og sitemap.xml)
  b  hver skoside har pris, levetid og kr per km
  c  canonical, tittel og beskrivelse finnes, er riktige og ikke duplisert
  d  forsiden (og /rangering/) viser innhold uten JavaScript
  e  dupliserte sider eller sko (data.js, sammenligninger, innhold, sitemap)
  f  klikk ut til butikker og merker telles som anonyme GoatCounter-hendelser (assets/utklikk.js)
  app  appen i index.html (ruter, tomme sider, mobil, JS-feil)
"""
import os, sys, re, glob, html, json, hashlib, subprocess, collections, threading, functools, http.server
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = 'https://kmpris.no/'


def statiske_tester(root):
    """Test a, b, c og e. Leser HTML-filene direkte, uten nettleser."""
    P = collections.defaultdict(list)
    rel = lambda fp: os.path.relpath(fp, root).replace(os.sep, '/')
    files = sorted(f for f in glob.glob(os.path.join(root, '**', '*.html'), recursive=True)
                   if not rel(f).startswith(('kilde/', '.git/')) and not os.path.basename(f).startswith('google'))
    strip = lambda t: re.sub(r'<script\b[^>]*>.*?</script>', '', t, flags=re.S | re.I)
    text = {fp: open(fp, encoding='utf-8').read() for fp in files}
    ids = {}
    def ids_of(fp):
        if fp not in ids:
            ids[fp] = set(re.findall(r'\bid="([^"]+)"', text.get(fp) or open(fp, encoding='utf-8').read()))
        return ids[fp]
    def target_of(fp, path):
        if path.startswith('/'): tg = os.path.join(root, path.lstrip('/'))
        elif path == '': tg = fp
        else: tg = os.path.normpath(os.path.join(os.path.dirname(fp), path))
        if path.endswith('/') or os.path.isdir(tg): tg = os.path.join(tg, 'index.html')
        return tg

    # a) interne lenker
    for fp in files:
        for h in re.findall(r'<a\b[^>]*?\bhref="([^"]*)"', strip(text[fp])):
            h = html.unescape(h).strip()
            if not h or re.match(r'^([a-z]+:|//)', h, re.I): continue
            path, _, frag = h.partition('#'); path = path.split('?')[0]
            tg = target_of(fp, path)
            if not os.path.exists(tg): P['a'].append(f'{rel(fp)}: lenke {h} går til en side som ikke finnes'); continue
            # Forsiden er en app med hash-ruter (testes i app-delen), andre sider har faste ankere
            if frag and rel(tg) != 'index.html' and frag not in ids_of(tg):
                P['a'].append(f'{rel(fp)}: lenke {h}: ankeret #{frag} finnes ikke')
    sm = open(os.path.join(root, 'sitemap.xml'), encoding='utf-8').read()
    locs = re.findall(r'<loc>(.*?)</loc>', sm)
    for u in locs:
        if not u.startswith(SITE): P['a'].append(f'sitemap: {u} er ikke på kmpris.no'); continue
        if not os.path.exists(target_of(root, '/' + u[len(SITE):])): P['a'].append(f'sitemap: {u} finnes ikke')

    # b) skosidene: pris, levetid og kr per km
    sko = sorted(glob.glob(os.path.join(root, 'sko', '*', 'index.html')))
    for fp in sko:
        t = strip(text[fp]); n = rel(fp)
        if not re.search(r'class="bib-num">\s*\d+,\d{2}\s*<small>kr/km', t): P['b'].append(f'{n}: mangler kr per km')
        if not re.search(r'<h2>Priser</h2>.*?<td class="n">(?:ca\. )?\d[\d\s\u00a0]* kr</td>', t, re.S): P['b'].append(f'{n}: mangler pris')
        if not re.search(r'<h2>Levetid</h2>\s*<p>[^<]*<b>\d[\d\s\u00a0]* km</b>', t): P['b'].append(f'{n}: mangler levetid')

    # c) canonical, tittel og beskrivelse
    meta = {}
    for fp in files:
        n = rel(fp)
        if n == '404.html': continue  # 404-siden skal ikke indekseres
        t = text[fp]
        ti = [html.unescape(x).strip() for x in re.findall(r'<title>(.*?)</title>', t, re.S)]
        de = [html.unescape(x).strip() for x in re.findall(r'<meta name="description" content="([^"]*)"', t)]
        ca = re.findall(r'<link rel="canonical" href="([^"]*)"', t)
        if len(ti) != 1 or not ti[0]: P['c'].append(f'{n}: mangler tittel eller har flere')
        if len(de) != 1 or len(de[0]) < 50: P['c'].append(f'{n}: mangler beskrivelse, har flere eller er under 50 tegn')
        want = SITE + ('' if n == 'index.html' else n[:-len('index.html')])
        if len(ca) != 1: P['c'].append(f'{n}: mangler canonical eller har flere')
        elif ca[0] != want: P['c'].append(f'{n}: canonical {ca[0]}, skulle vært {want}')
        meta[n] = (ti[0] if ti else '', de[0] if de else '', ca[0] if ca else '')
    for k, navn in enumerate(['tittel', 'beskrivelse', 'canonical']):
        seen = collections.defaultdict(list)
        for n, v in meta.items():
            if v[k]: seen[v[k]].append(n)
        for v, ns in seen.items():
            if len(ns) > 1: P['c'].append(f'samme {navn} på {len(ns)} sider ({", ".join(ns[:3])}): {v[:70]}')

    # e) dupliserte sider eller sko
    try:
        js = ('const fs=require("fs"),vm=require("vm"),c={};vm.createContext(c);'
              'vm.runInContext(fs.readFileSync(process.argv[1],"utf8")+";this.R=SHOES_RAW;this.V=Object.keys(VEIL);",c);'
              'console.log(JSON.stringify({R:c.R,V:c.V}))')
        d = json.loads(subprocess.run(['node', '-e', js, os.path.join(root, 'kilde', 'data.js')],
                                      capture_output=True, text=True, check=True).stdout)
        rows = collections.Counter((r[0], r[1], r[3]) for r in d['R'])
        P['e'] += [f'data.js: {b} {m} ({g}) står {c} ganger i SHOES_RAW' for (b, m, g), c in rows.items() if c > 1]
        slug = lambda s: re.sub(r'[^a-z0-9]+', '-', s.lower().replace('æ', 'ae').replace('ø', 'o').replace('å', 'a')).strip('-')
        names = collections.defaultdict(set)
        for r in d['R']: names[slug(r[0] + ' ' + r[1])].add(r[0] + ' ' + r[1])
        P['e'] += [f'data.js: ulike navn gir samme skoside /sko/{s}/: {sorted(v)}' for s, v in names.items() if len(v) > 1]
        near = collections.defaultdict(set)
        for s in names: near[re.sub(r'-0(?=-|$)', '', s)].add(s)
        P['e'] += [f'data.js: trolig samme sko under flere navn: {sorted(v)}' for v in near.values() if len(v) > 1]
    except Exception as ex:
        d = None; P['e'].append(f'data.js kunne ikke leses med node: {ex}')
    raw = open(os.path.join(root, 'kilde', 'data.js'), encoding='utf-8').read()
    m = re.search(r'var VEIL = \{(.*?)\n\};', raw, re.S)
    if m:
        keys = collections.Counter(re.findall(r'^\s*"([^"]+)"\s*:', m.group(1), re.M))
        P['e'] += [f'data.js: VEIL har {k} {c} ganger (bare den siste brukes)' for k, c in keys.items() if c > 1]
    pairs = {os.path.basename(os.path.dirname(p)) for p in glob.glob(os.path.join(root, 'sammenlign', '*-vs-*', 'index.html'))}
    for p in sorted(pairs):
        a, b = p.split('-vs-', 1)
        if a == b: P['e'].append(f'sammenlign/{p}: sammenligner skoen med seg selv')
        elif b + '-vs-' + a in pairs and a < b: P['e'].append(f'sammenlign/{p} finnes også motsatt vei')
    body = collections.defaultdict(list)
    for fp in files:
        mm = re.search(r'<main\b.*?</main>', text[fp], re.S)
        if mm: body[hashlib.md5(mm.group(0).encode()).hexdigest()].append(rel(fp))
    P['e'] += [f'samme innhold på {len(v)} sider: {", ".join(v[:4])}' for v in body.values() if len(v) > 1]
    P['e'] += [f'sitemap: {u} står {c} ganger' for u, c in collections.Counter(locs).items() if c > 1]
    # f) klikkmåling: alle sider med GoatCounter skal også laste assets/utklikk.js
    for fp in files:
        if 'data-goatcounter=' in text[fp] and '<script src="/assets/utklikk.js" defer></script>' not in text[fp]:
            P['f'].append(f'{rel(fp)}: laster ikke /assets/utklikk.js')
    info = f'{len(files)} sider, {len(sko)} skosider, {len(pairs)} sammenligninger, {len(locs)} adresser i sitemap'
    return P, info


P, info = statiske_tester(root)
f = 'file://' + os.path.join(root, 'index.html')
ids = ['hjem','skoene','metode','velg','storrelse','kjop','om','personvern','red-hare-8-pro','red-hare-7-pro','feidian-challenge',
       'feidian-5-elite','xtep-airflow-2','xtep-pivot-3','xtep-360x-3-lite','xtep-260x-3','xtep-160x-7-pro']
problems = []
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(viewport={'width':1280,'height':1500}); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(f); pg.wait_for_timeout(400)
    for i in ids:
        pg.evaluate(f"location.hash='{i}'"); pg.wait_for_timeout(150)
        t = pg.inner_text('#app')
        if len(t) < 200: problems.append(f'{i}: siden er nesten tom')
        for bad in ['undefined','NaN','null','[object','Infinity']:
            if bad in t: problems.append(f'{i}: {bad}')
        for h in pg.eval_on_selector_all('#app a[href^="#"]','els=>els.map(e=>e.getAttribute("href"))'):
            if h[1:] not in ids: problems.append(f'{i}: lenke {h}')
    pg.evaluate("location.hash='skoene'"); pg.wait_for_timeout(300)
    for h in set(pg.eval_on_selector_all('a.lrow','e=>e.map(x=>x.getAttribute("href"))')):
        if not os.path.exists(os.path.join(root, h.strip('/'), 'index.html')): problems.append('mangler side: ' + h)
    count = pg.inner_text('.count')
    if 'av 324' not in count and 'sko' not in count: problems.append('rangering: ' + count)
    m = b.new_page(viewport={'width':375,'height':900})
    for i in ['hjem','skoene','kjop']:
        m.goto(f + '#' + i); m.wait_for_timeout(300)
        if m.evaluate('document.documentElement.scrollWidth>window.innerWidth+1'): problems.append(f'mobil {i}: sidescroll')
    # d) Uten JavaScript: forsiden og /rangering/ skal ha tekst i HTML (verktoy/forhandsrender.py)
    nj = b.new_context(java_script_enabled=False).new_page()
    for rel, need in [('index.html', 300), (os.path.join('rangering', 'index.html'), 2000)]:
        fp = os.path.join(root, rel)
        if not os.path.exists(fp): P['d'].append(f'uten JS: mangler {rel}'); continue
        nj.goto('file://' + fp)
        if len(nj.inner_text('#app').split()) < need: P['d'].append(f'uten JS: {rel} har for lite tekst')
        if not nj.locator('#app h1').count(): P['d'].append(f'uten JS: {rel} mangler h1')
        if rel == 'index.html':
            if nj.locator('#app a[href^="/sko/"]').count() < 10: P['d'].append('uten JS: forsiden lenker til færre enn 10 skosider')
            if not nj.locator('#app a[href="/rangering/"]').count(): P['d'].append('uten JS: forsiden lenker ikke til /rangering/')
    if nj.locator('#metode').count() != 1 or nj.locator('a.lrow').count() < 100: P['d'].append('uten JS: /rangering/ mangler metode eller rader')
    _re = re
    pages = sorted(glob.glob(os.path.join(root, 'sko', '*', 'index.html')))
    if len(pages) < 150: problems.append(f'bare {len(pages)} skosider')
    pairs = sorted(glob.glob(os.path.join(root, 'sammenlign', '*-vs-*', 'index.html')))
    if len(pairs) < 100: problems.append(f'bare {len(pairs)} sammenligningssider')
    pages += pairs + sorted(glob.glob(os.path.join(root, 'guide', '*', 'index.html')))
    for fp in pages:
        t = open(fp, encoding='utf-8').read()
        for bad in ['undefined', 'NaN', 'Infinity', '[object']:
            if bad in _re.sub(r'<script>.*?</script>', '', t, flags=_re.S): problems.append(f'{os.path.basename(os.path.dirname(fp))}: {bad}')
    # f) klikkmåling i nettleseren, via en lokal webserver så stiene blir som på kmpris.no
    class Stille(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a): pass
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Stille, directory=root))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = 'http://127.0.0.1:%d' % srv.server_address[1]
    cx = b.new_context()
    cx.route(re.compile(r'^https?://(?!127\.0\.0\.1)'), lambda r: r.abort())  # ingen trafikk ut, count.js stubbes
    cx.add_init_script('window.__gc=[];window.goatcounter={count:function(o){window.__gc.push(o)}};'
                       'addEventListener("click",function(e){e.preventDefault()});')
    fp_ = cx.new_page()
    def klikk(url, sel, inject=None):
        fp_.goto(base + url); fp_.wait_for_timeout(300)
        if inject: fp_.evaluate("h=>{var a=document.createElement('a');a.href=h;a.textContent='ut';a.id='ut-test';document.body.appendChild(a)}", inject); sel = '#ut-test'
        fp_.evaluate('window.__gc=[]')
        el = fp_.locator(sel).first
        if not el.count(): return None
        el.evaluate('e=>e.click()')
        return fp_.evaluate('window.__gc')
    s1 = sorted(glob.glob(os.path.join(root, 'sko', '*', 'index.html')))[0]
    slug = os.path.basename(os.path.dirname(s1))
    ev = klikk(f'/sko/{slug}/', 'main a[href^="http"]:not([rel~="me"])')
    if not ev or len(ev) != 1 or ev[0].get('event') is not True or not re.fullmatch(r'ut/[a-z0-9.-]+\.[a-z]+/sko/%s/' % re.escape(slug), ev[0].get('path', '')):
        P['f'].append(f'skoside: klikk på butikklenke ga ikke riktig hendelse: {ev}')
    ev = klikk(f'/sko/{slug}/', 'a[href="/rangering/"]')
    if ev != []: P['f'].append(f'skoside: intern lenke sendte hendelse: {ev}')
    ev = klikk(f'/sko/{slug}/', 'footer a[rel~="me"]')
    if ev != []: P['f'].append(f'skoside: lenke til egen Facebook/X sendte hendelse: {ev}')
    ev = klikk('/', None, inject='https://www.eksempelbutikk.no/produkt/sko?ref=1')
    fp_.evaluate("location.hash='kjop'"); fp_.evaluate('window.__gc=[]'); fp_.locator('#ut-test').evaluate('e=>e.click()')
    ev = fp_.evaluate('window.__gc')
    if ev != [{'path': 'ut/eksempelbutikk.no/#kjop', 'title': 'eksempelbutikk.no', 'event': True}]:
        P['f'].append(f'forsiden #kjop: feil hendelse {ev}')
    # Min skopark skal ikke sende noe om skoene leseren legger inn (søkeparametre, lagrede sko)
    ev = klikk('/min-skopark/?legg=hemmelig-sko', None, inject='https://merke.example.com/x?sko=hemmelig-sko')
    if ev != [{'path': 'ut/merke.example.com/min-skopark/', 'title': 'merke.example.com', 'event': True}]:
        P['f'].append(f'Min skopark: feil eller for mye i hendelsen {ev}')
    # Søket på forsiden: ordene i merke og modell kan stå hver for seg, og en ukjent versjon gir de andre versjonene
    sp_ = b.new_context(); sp_.route(re.compile(r'^https?://(?!127\.0\.0\.1)'), lambda r: r.abort()); fp_ = sp_.new_page()
    for sok, ventet in (('asics nimbus', 'Gel-Nimbus'), ('nb 1080', '1080'), ('pegasus 1', 'Pegasus'), ('finnesikke', None)):
        fp_.goto('about:blank'); fp_.goto(base + '/'); fp_.fill('#fq', sok); fp_.press('#fq', 'Enter'); fp_.wait_for_timeout(250)
        rader = fp_.locator('.ladder').inner_text()
        if (ventet is None) != ('Ingen sko passer' in rader) or (ventet and ventet not in rader):
            P['app'].append(f'søk «{sok}» ga feil treff')
    # Min skopark: pris skrevet rett etter valg av modell skal erstatte forslaget, ikke legges til
    modell = None
    fp_.goto(base + '/min-skopark/'); modell = fp_.locator('#sp-models option').first.get_attribute('value')
    fp_.click('#sp-model'); fp_.keyboard.type(modell); fp_.click('#sp-price'); fp_.wait_for_timeout(100); fp_.keyboard.type('1500')
    if fp_.input_value('#sp-price') != '1500': P['app'].append('Min skopark: prisfeltet ble ' + fp_.input_value('#sp-price'))
    srv.shutdown()
    b.close()
problems += ['JS-feil: ' + e for e in errs]
P['app'] += problems
navn = {'a': 'interne lenker', 'b': 'skosider: pris, levetid, kr/km', 'c': 'canonical, tittel, beskrivelse',
        'd': 'forsiden uten JavaScript', 'e': 'duplikater', 'f': 'klikkmåling ut til butikk', 'app': 'appen (index.html)'}
print(info)
for k in navn: print(f'  {k} {navn[k]}: {len(P[k])} feil')
alle = [f'[{k}] {x}' for k in navn for x in P[k]]
if alle:
    print('FEIL:'); print('\n'.join(alle)); sys.exit(1)
print('OK')
