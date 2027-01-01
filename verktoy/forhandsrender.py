"""Forhåndsrendrer forsiden og rangeringen slik at teksten står i HTML også uten JavaScript.

Kjøres av bygg.py og oppdater.py etter at index.html og sider.js er bygget:
- index.html: #app fylles med forsiden (samme HTML som JavaScript lager), og «Priser sist sjekket» fylles inn.
- rangering/index.html: egen side med hele rangeringen og metoden (#metode), med egen tittel og canonical.
Når JavaScript kjører, bytter render() ut innholdet som før, så siden oppfører seg likt for vanlige lesere.
Uten JavaScript peker lenkene til rangeringen og metoden på /rangering/, og lenker til modellsider på /sko/<slug>/.
Beregningen av pris per km er uendret: HTML-en lages av de samme funksjonene i kilde/render.js.
"""
import os, re, sys, html as _html
from playwright.sync_api import sync_playwright

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BASE = 'https://kmpris.no'
index_path = os.path.join(root, 'index.html')
src = open(index_path, encoding='utf-8').read()
if '<div id="app"></div>' not in src:
    sys.exit('forhandsrender: fant ikke tom <div id="app"></div> i index.html (kjør bygg.py først)')

with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('file://' + index_path)
    pg.wait_for_timeout(200)
    data = pg.evaluate('''() => {
      var front = frontPage();
      resetState(); state.limit = 100000; animateNext = false;
      var rank = home();
      var models = {};
      MODELS.forEach(function(m){ var s = primary(m); if (s) models[m.id] = shoeHref(s); });
      return { front: front, rank: rank, models: models, updated: SITE.updated,
               modelCount: MODEL_COUNT, brandCount: BRAND_LIST.length };
    }''')
    b.close()
if errs:
    sys.exit('forhandsrender: JS-feil: ' + '; '.join(errs))

SPECIAL = {'skoene': '/rangering/', 'metode': '/rangering/#metode', 'hjem': '/'}

def static_links(h, prefix_other):
    """Bytt hash-lenker til ekte adresser. prefix_other='/' gir /#velg osv. (brukes utenfor forsiden)."""
    def fix(m):
        k = m.group(1)
        if k in SPECIAL: return 'href="%s"' % SPECIAL[k]
        if k in data['models']: return 'href="%s"' % data['models'][k]
        return 'href="%s#%s"' % (prefix_other, k)
    return re.sub(r'href="#([A-Za-z0-9_-]+)"', fix, h)

updated = 'Priser og forhandlere sist sjekket %s.' % data['updated']
start, end = src.index('<header'), src.index('<script data-goatcounter')

# --- Forsiden ---
front = src.replace('<div id="app"></div>', '<div id="app">' + static_links(data['front'], '') + '</div>', 1)
front = front.replace('<span id="updated"></span>', '<span id="updated">' + updated + '</span>', 1)
open(index_path, 'w', encoding='utf-8').write(front)

# --- /rangering/ ---
title = 'Løpesko rangert etter pris per km | KmPris'
desc = ('Alle %d løpesko fra %d merker rangert etter pris per kilometer, regnet med veiledende pris og '
        'forventet levetid. Se også hvordan vi regner.') % (data['modelCount'], data['brandCount'])
url = BASE + '/rangering/'
chrome = src[start:end]
chrome = static_links(chrome, '/')
chrome = chrome.replace('<div id="app"></div>', '<div id="app">' + static_links(data['rank'], '/') + '</div>', 1)
chrome = chrome.replace('<span id="updated"></span>', '<span id="updated">' + updated + '</span>', 1)
rank = src[:start] + chrome + src[end:]
e = _html.escape
rank = re.sub(r'<title>.*?</title>', '<title>%s</title>' % e(title), rank, count=1)
rank = re.sub(r'<meta name="description" content="[^"]*">', '<meta name="description" content="%s">' % e(desc), rank, count=1)
rank = re.sub(r'<link rel="canonical" href="[^"]*">', '<link rel="canonical" href="%s">' % url, rank, count=1)
rank = re.sub(r'<meta property="og:title" content="[^"]*">', '<meta property="og:title" content="%s">' % e(title), rank, count=1)
rank = re.sub(r'<meta property="og:description" content="[^"]*">', '<meta property="og:description" content="%s">' % e(desc), rank, count=1)
rank = re.sub(r'<meta property="og:url" content="[^"]*">', '<meta property="og:url" content="%s">' % url, rank, count=1)
assert ('<link rel="canonical" href="%s">' % url) in rank
os.makedirs(os.path.join(root, 'rangering'), exist_ok=True)
open(os.path.join(root, 'rangering', 'index.html'), 'w', encoding='utf-8').write(rank)
print('Forhåndsrendret: forsiden (%d kB) og /rangering/ (%d kB)' % (len(front) // 1024, len(rank) // 1024))

sys.path.insert(0, os.path.join(root, 'verktoy'))
import nettkart
nettkart.oppdater(root)
