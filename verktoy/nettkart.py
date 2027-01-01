"""Setter ærlige datoer i sitemap.xml: <lastmod> endres bare når innholdet på siden er endret.

Kjøres sist av forhandsrender.py, altså ved hvert bygg. Google bruker lastmod bare når datoene stemmer med siden,
og innhold, strukturerte data og lenker regnes som endringer, men ikke datoer i bunnteksten.
Fingeravtrykk og dato per side ligger i kilde/lastmod.json.
"""
import datetime, hashlib, json, os, re

BASE = 'https://kmpris.no'


def avtrykk(html):
    """Det leseren og Google ser: tittel, beskrivelse, strukturerte data og hovedinnholdet med lenker."""
    hode = ''.join(re.findall(r'<title>.*?</title>|<meta name="description" content="[^"]*"|<script type="application/ld\+json">.*?</script>', html, flags=re.S))
    m = re.search(r'<main\b.*?</main>', html, flags=re.S)
    kropp = m.group(0) if m else html
    kropp = re.sub(r'<(script|style)\b.*?</\1>', '', kropp, flags=re.S)
    lenker = ' '.join(re.findall(r'href="([^"]*)"', kropp))
    tekst = re.sub(r'<[^>]+>', ' ', kropp)
    tekst = re.sub(r'\b\d{2}\.\d{2}\.20\d{2}\b', '', tekst)  # «pris per 07.12.2026» er ikke nytt innhold
    return hashlib.sha1(re.sub(r'\s+', ' ', hode + tekst + lenker).encode()).hexdigest()[:12]


def fil(root, url):
    return os.path.join(root, url[len(BASE) + 1:], 'index.html')


def oppdater(root, i_dag=None):
    i_dag = i_dag or datetime.date.today().isoformat()
    lager, sm = os.path.join(root, 'kilde', 'lastmod.json'), os.path.join(root, 'sitemap.xml')
    gammel = json.load(open(lager, encoding='utf-8')) if os.path.exists(lager) else {}
    ny, endret = {}, 0
    for u in re.findall(r'<loc>(.*?)</loc>', open(sm, encoding='utf-8').read()):
        h = avtrykk(open(fil(root, u), encoding='utf-8').read())
        f = gammel.get(u)
        ny[u] = f if f and f[0] == h else [h, i_dag]
        endret += ny[u] is not f
    with open(lager, 'w', encoding='utf-8') as f:
        f.write('{\n' + ',\n'.join('%s: %s' % (json.dumps(u), json.dumps(v)) for u, v in ny.items()) + '\n}\n')
    with open(sm, 'w', encoding='utf-8') as f:
        f.write('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
                + '\n'.join('<url><loc>%s</loc><lastmod>%s</lastmod></url>' % (u, v[1]) for u, v in ny.items()) + '\n</urlset>\n')
    print('Nettkart: %d av %d sider har ny dato' % (endret, len(ny)))


if __name__ == '__main__':
    oppdater(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
