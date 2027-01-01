// KmPris: bygger én statisk side per skomodell (sko/<slug>/index.html),
// felles stilark (assets/kmpris.css), sitemap.xml og robots.txt.
// Bruk: node verktoy/sider.js   (kjøres automatisk av bygg.py og oppdater.py)
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
const src = f => fs.readFileSync(path.join(root, 'kilde', f), 'utf8');
const ctx = {}; vm.createContext(ctx); vm.runInContext(src('data.js'), ctx);
const { SITE, MODELS, LIFE, SHOES, LIFE_ADJ, PRICES_SOURCE, LIFE_SOURCES } = ctx;
const lifeKm = ctx.lifeKm, lifeAdj = ctx.lifeAdj, perKm = ctx.perKm, group = ctx.group;
let TESTS = {};
try { TESTS = JSON.parse(src('tester.json')); } catch (e) { /* valgfri fil */ }
// Reservepriser (sko som ikke finnes på Prisjakt ennå): {"Merke|Modell|G": {kilde, url, dato}}
let RESERVE = {};
try { RESERVE = JSON.parse(src('reserve.json')); } catch (e) { /* valgfri fil */ }
const resOf = s => (!s.pj && RESERVE[s.brand + '|' + s.name + '|' + s.g]) || null;
const datoNo = d => d ? d.split('-').reverse().join('.') : '';

const BASE = 'https://kmpris.no';
const CAT = {
  daglig: { label: 'Trening', one: 'treningssko', many: 'treningsskoene', color: 'var(--c-daglig)' },
  tempo: { label: 'Tempo', one: 'tempo- og platesko', many: 'tempo- og plateskoene', color: 'var(--c-plate)' },
  konk: { label: 'Konkurranse', one: 'konkurransesko', many: 'konkurranseskoene', color: 'var(--c-konk)' },
  terreng: { label: 'Terreng', one: 'terrengsko', many: 'terrengskoene', color: 'var(--c-terreng)' }
};
const GLABEL = { H: 'Herre', D: 'Dame', U: 'Unisex', X: 'Kjønn ikke oppgitt' };
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const kr = (n, d) => n.toLocaleString('nb-NO', { minimumFractionDigits: d, maximumFractionDigits: d }).replace(/ /g, ' ');
const slugify = s => s.toLowerCase().replace(/æ/g, 'ae').replace(/ø/g, 'o').replace(/å/g, 'a')
  .normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const slugOf = s => slugify(s.brand + ' ' + s.name);
const pjUrl = s => s.pj ? 'https://www.prisjakt.no/product.php?p=' + s.pj
  : 'https://www.prisjakt.no/search?query=' + encodeURIComponent(s.brand + ' ' + s.name);

// --- Stilark: CSS fra kilde/head.html + sidespesifikk CSS ---
const head = src('head.html');
const css = [...head.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n') + `
.crumb{font-size:14px;color:var(--muted);margin:28px 0 18px}.crumb a{color:inherit}
.m-head{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);gap:40px;align-items:center}
.m-head .brandline{display:flex;align-items:center;gap:8px;font-size:16px;color:var(--ink-2)}
.m-head .sw{width:10px;height:10px;border-radius:50%;display:inline-block}
.m-grid{display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,1fr);gap:48px;margin-top:56px;align-items:start}
.m-grid .block{margin-top:0}.m-grid .block+.block{margin-top:48px}
.m-side{display:flex;flex-direction:column;gap:24px}
.facts{display:grid;grid-template-columns:auto 1fr;gap:6px 18px;font-size:15px}.facts dt{color:var(--muted)}.facts dd{margin:0;font-weight:600}
.links li a{font-weight:600}
@media (max-width:820px){.m-head,.m-grid{grid-template-columns:1fr;gap:28px}}
.pair-t{width:100%;table-layout:fixed}table.res.pair-t th,table.res.pair-t td,table.res.pair-t a{white-space:normal;overflow-wrap:anywhere}
.res td.n a{white-space:normal}.res td.n:has(a){white-space:normal;min-width:6em}.pair-t th:first-child,.pair-t td:first-child{width:34%}
.m-grid>div{min-width:0}table.res.guide-t td a{white-space:normal}
@media (max-width:520px){.pair-t{font-size:14px}.pair-t th,.pair-t td{padding-left:4px;padding-right:4px}}
`;
fs.mkdirSync(path.join(root, 'assets'), { recursive: true });
fs.writeFileSync(path.join(root, 'assets', 'kmpris.css'), css);
const iconHref = (head.match(/<link rel="icon" href="([^"]+)"/) || [])[1] || '';

// --- Grupper rader per modell ---
const models = new Map();
for (const s of SHOES) {
  const k = s.brand + '|' + s.name;
  if (!models.has(k)) models.set(k, { key: k, brand: s.brand, name: s.name, slug: slugOf(s), rows: [] });
  models.get(k).rows.push(s);
}
if (process.argv.includes('--liste')) {
  console.log(JSON.stringify([...models.values()].map(m => { const g = group(m.rows[0].cat); return { slug: m.slug, name: m.name, brand: m.brand, g, cat: CAT[g].label + 'sko' }; })));
  process.exit(0);
}
const byGroup = {};
for (const s of SHOES) (byGroup[group(s.cat)] = byGroup[group(s.cat)] || []).push(s);
for (const g in byGroup) byGroup[g].sort((a, b) => perKm(a) - perKm(b));
const median = arr => { const v = arr.map(perKm).sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; };

// --- Spesifikasjoner (RunRepeat) og sammenligningspar ---
let SPEC = {};
try { SPEC = JSON.parse(src('spesifikasjoner.json')); } catch (e) { /* valgfri fil */ }
const info = m => {
  const rows = m.rows.slice().sort((a, b) => perKm(a) - perKm(b)), best = rows[0], g = group(best.cat);
  return { m, best, g, rank: byGroup[g].indexOf(best) + 1, min: Math.min(...m.rows.map(r => r.nok)),
    approx: m.rows.some(r => r.approx), km: lifeKm(best), pk: perKm(best), sp: SPEC[m.key] || null, label: m.brand + ' ' + m.name };
};
const INFO = new Map([...models.values()].map(m => [m.key, info(m)]));
const ROM = { I: 1, II: 2, III: 3, IV: 4, V: 5 };
const baseName = n => /\d/.test(n) ? n.replace(/\d+(\.\d+)?/, '#') : n.replace(/\s(II|III|IV|V)$/, ' #');
const verNum = n => { const x = n.match(/\d+(\.\d+)?/); if (x) return +x[0]; const r = n.match(/\s(II|III|IV|V)$/); return r ? ROM[r[1]] : null; };
const PAIRS = new Map(); // nøkkel "a|b" (sortert slug) -> {a, b, kind}
const addPair = (A, B, kind) => {
  if (A.m.slug === B.m.slug) return;
  const [a, b] = A.m.slug < B.m.slug ? [A, B] : [B, A];
  const key = a.m.slug + '|' + b.m.slug;
  if (!PAIRS.has(key) || kind === 'versjon') PAIRS.set(key, { a, b, kind });
};
{
  const all = [...INFO.values()];
  // 1) Ny mot forrige versjon (samme merke og grunnmodell)
  for (const A of all) for (const B of all) {
    if (A.m.brand !== B.m.brand || A.m.slug >= B.m.slug) continue;
    const bA = baseName(A.m.name), bB = baseName(B.m.name);
    if (bA.includes('#') && !/\b0\d/.test(A.m.name) && bA === bB && A.g === B.g && verNum(A.m.name) !== verNum(B.m.name) && Math.abs(verNum(A.m.name) - verNum(B.m.name)) <= 1.01) addPair(A, B, 'versjon');
  }
  // 2) Nærmeste konkurrenter: samme skotype, annet merke, begge med spesifikasjoner
  const dist = (A, B) => Math.abs(Math.log(A.min / B.min)) * 2 + Math.abs((A.sp.hael_mm || 35) - (B.sp.hael_mm || 35)) / 10
    + Math.abs((A.sp.vekt_g || 250) - (B.sp.vekt_g || 250)) / 100 + ((A.sp.plate || '') === (B.sp.plate || '') ? 0 : 0.5);
  for (const A of all) {
    if (!A.sp) continue;
    all.filter(B => B.sp && B.g === A.g && B.m.brand !== A.m.brand).sort((x, y) => dist(A, x) - dist(A, y)).slice(0, 3).forEach(B => addPair(A, B, 'konkurrent'));
  }
  // 3) Faste par som folk søker på (trender: supertrenere, kinesiske merker). Hoppes over hvis en sko mangler.
  const bySlug = new Map(all.map(x => [x.m.slug, x]));
  [['asics-superblast-3', 'adidas-adizero-evo-sl'], ['adidas-adizero-evo-sl', 'asics-novablast-6'], ['asics-novablast-6', 'nike-pegasus-42'],
   ['li-ning-red-hare-8-pro', 'nike-pegasus-42'], ['xtep-160x-7-0-pro', 'nike-vaporfly-4'],
   // Klassiske sammenligninger som folk søker på (lagt til 23.12.2026)
   ['brooks-ghost-18', 'hoka-clifton-11'], ['hoka-clifton-11', 'nike-pegasus-42'], ['asics-gel-nimbus-28', 'hoka-clifton-11'],
   ['asics-novablast-6', 'hoka-mach-7'], ['nike-pegasus-42', 'nike-vomero-18'], ['asics-gel-kayano-33', 'asics-gt-2000-15'],
   ['asics-gel-kayano-33', 'brooks-adrenaline-gts-25'], ['asics-gel-cumulus-28', 'nike-pegasus-42'], ['asics-gel-cumulus-28', 'asics-gel-nimbus-28'],
   ['nike-alphafly-3', 'nike-vaporfly-4'], ['hoka-bondi-9', 'hoka-clifton-11'], ['hoka-speedgoat-7', 'salomon-speedcross-6'],
   ['asics-gel-cumulus-28', 'brooks-ghost-18']]
    .forEach(([x, y]) => { if (bySlug.has(x) && bySlug.has(y)) addPair(bySlug.get(x), bySlug.get(y), 'konkurrent'); });
}
const pairSlug = p => p.a.m.slug + '-vs-' + p.b.m.slug;
const pairsOf = key => [...PAIRS.values()].filter(p => p.a.m.key === key || p.b.m.key === key);
const n1 = x => kr(x, Number.isInteger(x) ? 0 : 1);
const PLATE = { karbon: 'karbonplate', nylon: 'nylonplate', ingen: 'ingen plate', annet: 'annen plate eller stabilisering' };
const DEMP = { myk: 'myk', balansert: 'balansert', fast: 'fast' };
function specRows(sp) {
  if (!sp) return [];
  return [['Vekt (herre US 9)', sp.vekt_g != null ? n1(sp.vekt_g) + ' g' : null], ['Dropp', sp.dropp_mm != null ? n1(sp.dropp_mm) + ' mm' : null],
    ['Stack hæl', sp.hael_mm != null ? n1(sp.hael_mm) + ' mm' : null], ['Stack forfot', sp.forfot_mm != null ? n1(sp.forfot_mm) + ' mm' : null],
    ['Plate', sp.plate ? PLATE[sp.plate] || sp.plate : null], ['Demping', sp.demping ? DEMP[sp.demping] || sp.demping : null], ['Skum', sp.skum || null]].filter(r => r[1]);
}
// Sammenligningene med klikk fra Google (Search Console 30.12.2026). Lite utvalg først, se ToreVersvik/agentbyen#7.
const SKOPARK_LENKE = new Set(['adidas-adizero-adios-pro-5-vs-on-cloudboom-strike-2', 'hoka-rocket-x-3-vs-saucony-endorphin-pro-5']);
function pairPage(p) {
  const { a, b, kind } = p, A = a.label, B = b.label, sa = a.sp || {}, sb = b.sp || {};
  const c = CAT[a.g], same = a.g === b.g;
  const pros = { a: [], b: [] }, facts = [];
  // pris
  if (Math.abs(a.min - b.min) >= 50) { const w = a.min < b.min ? 'a' : 'b', W = w === 'a' ? a : b, L = w === 'a' ? b : a;
    facts.push(`<b>${esc(W.label)}</b> er billigst, fra ${W.approx ? 'ca. ' : ''}${kr(W.min, 0)} kr mot ${L.approx ? 'ca. ' : ''}${kr(L.min, 0)} kr.`); pros[w].push('vil betale minst for skoen'); }
  else facts.push(`Prisen er omtrent lik: fra ${kr(a.min, 0)} kr for ${esc(A)} og ${kr(b.min, 0)} kr for ${esc(B)}.`);
  // per km
  if (Math.abs(a.pk - b.pk) >= 0.1) { const w = a.pk < b.pk ? 'a' : 'b', W = w === 'a' ? a : b, L = w === 'a' ? b : a;
    facts.push(`Per kilometer er <b>${esc(W.label)}</b> billigst: ${kr(W.pk, 2)} kr mot ${kr(L.pk, 2)} kr, regnet med ${W.km} og ${L.km} km levetid.`); pros[w].push('vil ha lavest pris per kilometer over skoens levetid'); }
  // vekt
  if (sa.vekt_g && sb.vekt_g && Math.abs(sa.vekt_g - sb.vekt_g) >= 10) { const w = sa.vekt_g < sb.vekt_g ? 'a' : 'b', W = w === 'a' ? a : b, L = w === 'a' ? b : a;
    facts.push(`<b>${esc(W.label)}</b> er ${Math.round(Math.abs(sa.vekt_g - sb.vekt_g))} gram lettere (${n1(W.sp.vekt_g)} g mot ${n1(L.sp.vekt_g)} g i herre US 9).`); pros[w].push('vil ha en lettere sko'); }
  // stack
  if (sa.hael_mm && sb.hael_mm && Math.abs(sa.hael_mm - sb.hael_mm) >= 3) { const w = sa.hael_mm > sb.hael_mm ? 'a' : 'b', W = w === 'a' ? a : b, L = w === 'a' ? b : a;
    facts.push(`<b>${esc(W.label)}</b> har mer såle under hælen: ${n1(W.sp.hael_mm)} mm mot ${n1(L.sp.hael_mm)} mm.`); pros[w].push('vil ha mest demping under foten'); pros[w === 'a' ? 'b' : 'a'].push('vil ha bedre bakkekontakt og stabilitet'); }
  // dropp
  if (sa.dropp_mm != null && sb.dropp_mm != null && Math.abs(sa.dropp_mm - sb.dropp_mm) >= 2) { const w = sa.dropp_mm < sb.dropp_mm ? 'a' : 'b', W = w === 'a' ? a : b, L = w === 'a' ? b : a;
    facts.push(`Dropp: ${n1(W.sp.dropp_mm)} mm i ${esc(W.label)} og ${n1(L.sp.dropp_mm)} mm i ${esc(L.label)}. Lav dropp passer best hvis du lander midt på eller foran på foten.`); pros[w].push('foretrekker lav dropp'); pros[w === 'a' ? 'b' : 'a'].push('lander på hælen og liker høyere dropp'); }
  // plate
  if (sa.plate && sb.plate && sa.plate !== sb.plate) {
    facts.push(`${esc(A)} har ${PLATE[sa.plate] || sa.plate}, ${esc(B)} har ${PLATE[sb.plate] || sb.plate}.`);
    if (sa.plate === 'karbon') pros.a.push('vil ha karbonplate for fart'); if (sb.plate === 'karbon') pros.b.push('vil ha karbonplate for fart');
  }
  if (sa.demping && sb.demping && sa.demping !== sb.demping) facts.push(`Dempingen er ${DEMP[sa.demping]} i ${esc(A)} og ${DEMP[sb.demping]} i ${esc(B)}, ifølge RunRepeats lab-måling.`);
  // levetid
  if (Math.abs(a.km - b.km) >= 50) { const w = a.km > b.km ? 'a' : 'b', W = w === 'a' ? a : b, L = w === 'a' ? b : a;
    facts.push(`Vi regner med at <b>${esc(W.label)}</b> varer lengst: ${W.km} km mot ${L.km} km.`); pros[w].push('vil at skoen skal vare lengst mulig'); }
  if (kind === 'versjon') { const nyest = verNum(a.m.name) > verNum(b.m.name) ? 'a' : 'b'; pros[nyest].push('vil ha den nyeste versjonen');
    facts.push('Når en ny versjon kommer, blir den forrige ofte satt ned i pris. Følg med på Prisjakt hvis du er fleksibel på versjon.'); }
  if (sa.forfot_mm && sb.forfot_mm && Math.abs(sa.forfot_mm - sb.forfot_mm) >= 3 && !(sa.hael_mm && sb.hael_mm && Math.abs(sa.hael_mm - sb.hael_mm) >= 3)) {
    const w = sa.forfot_mm > sb.forfot_mm ? 'a' : 'b', W = w === 'a' ? a : b, L = w === 'a' ? b : a;
    facts.push(`<b>${esc(W.label)}</b> har mer såle under forfoten: ${n1(W.sp.forfot_mm)} mm mot ${n1(L.sp.forfot_mm)} mm.`); pros[w].push('vil ha mer demping under forfoten'); }
  ['a', 'b'].forEach(k => { if (!pros[k].length) pros[k].push('synes den passer og kjennes best på foten'); });
  const spRows = (() => {
    const ra = specRows(a.sp), rb = specRows(b.sp), names = [...new Set([...ra, ...rb].map(r => r[0]))];
    const get = (rs, n) => (rs.find(r => r[0] === n) || [, '–'])[1];
    return names.map(n => `<tr><td>${esc(n)}</td><td class="n">${esc(get(ra, n))}</td><td class="n">${esc(get(rb, n))}</td></tr>`).join('');
  })();
  const row = (label, fa, fb) => `<tr><td>${label}</td><td class="n">${fa}</td><td class="n">${fb}</td></tr>`;
  const priceCell = x => x.m.rows.slice().sort((q, r) => q.nok - r.nok).map(r => `${esc(GLABEL[r.g])} ${r.approx ? 'ca. ' : ''}${kr(r.nok, 0)} kr`).join('<br>');
  const srcs = [a, b].filter(x => x.sp).map(x => `<a href="${esc(x.sp.kilde)}">${esc(x.label)} hos RunRepeat</a>`).join(' og ');
  const h1 = kind === 'versjon' ? `${esc(A)} eller ${esc(B)}?` : `${esc(A)} vs ${esc(B)}`;
  const lede = kind === 'versjon' ? `Hva er forskjellen på ${esc(A)} og ${esc(B)}? Pris, vekt, demping og pris per kilometer side om side.`
    : `To ${same ? c.one : 'løpesko'} som ofte vurderes mot hverandre. Pris, vekt, demping og pris per kilometer side om side.`;
  const body = `<main class="wrap">
<p class="crumb"><a href="/sammenlign/">Sammenlign</a> › ${esc(c.label)} › ${esc(a.m.name)} vs ${esc(b.m.name)}</p>
<div class="stack"><h1>${h1}</h1><p class="lede">${lede}</p></div>
<div class="m-grid"><div>
<div class="block"><h2>Kort fortalt</h2><ul class="plain">${facts.map(f => `<li>${f}</li>`).join('')}</ul></div>
<div class="block"><h2>Side om side</h2>
<table class="res pair-t"><thead><tr><th></th><th class="n"><a href="/sko/${a.m.slug}/">${esc(A)}</a></th><th class="n"><a href="/sko/${b.m.slug}/">${esc(B)}</a></th></tr></thead><tbody>
${row('Veil. pris', priceCell(a), priceCell(b))}
${row('Pris per km', `<b>${kr(a.pk, 2)} kr</b>`, `<b>${kr(b.pk, 2)} kr</b>`)}
${row('Levetid (anslag)', a.km + ' km', b.km + ' km')}
${row('Plass i rangeringen', `${a.rank} av ${byGroup[a.g].length} ${CAT[a.g].many}`, `${b.rank} av ${byGroup[b.g].length} ${CAT[b.g].many}`)}
${spRows}</tbody></table>
<p class="small">Prisene er veiledende pris (ordinær pris uten tilbud) per ${esc(PRICES_SOURCE.date)}. I butikkene er skoene ofte billigere på tilbud.${srcs ? ' Vekt, dropp, stack og demping er lab-målinger fra ' + srcs + '.' : ''}</p></div>
<div class="block"><h2>Hvilken skal du velge?</h2>
<h3>Velg ${esc(A)} hvis du</h3><ul class="plain">${pros.a.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
<h3>Velg ${esc(B)} hvis du</h3><ul class="plain">${pros.b.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
<p class="small">Tallene sier ikke alt. Passform, bredde og hvordan skoen kjennes på din fot betyr mest. Prøv begge hvis du kan.</p></div>
</div>
<aside class="m-side">
<div class="fit"><b>Prøv før du kjøper.</b> En sko som ikke passer, er aldri billig, uansett pris per kilometer. <a href="/#velg">Slik velger du riktig sko</a>.</div>
<div class="stack"><h3>Les mer</h3><ul class="plain links"><li><a href="/sko/${a.m.slug}/">Alt om ${esc(A)}</a></li><li><a href="/sko/${b.m.slug}/">Alt om ${esc(B)}</a></li>
<li><a href="/sammenlign/?sko=${a.m.slug},${b.m.slug}" rel="nofollow">Legg til flere sko i sammenligningen</a></li></ul></div>
${SKOPARK_LENKE.has(pairSlug(p)) ? '<p class="small">Har du en av dem? I <a href="/min-skopark/">Min skopark</a> ser du hva skoene dine faktisk koster per km.</p>\n' : ''}</aside></div></main>`;
  const slug = pairSlug(p), url = `${BASE}/sammenlign/${slug}/`;
  const desc = `${A} vs ${B}: fra ${kr(a.min, 0)} mot ${kr(b.min, 0)} kr, ${kr(a.pk, 2)} mot ${kr(b.pk, 2)} kr per km`
    + (sa.vekt_g && sb.vekt_g ? `, ${n1(sa.vekt_g)} mot ${n1(sb.vekt_g)} g` : '') + (sa.dropp_mm != null && sb.dropp_mm != null ? `, dropp ${n1(sa.dropp_mm)} mot ${n1(sb.dropp_mm)} mm` : '') + '. Se hvilken som passer deg.';
  const descFit = fitDesc(desc, ' Se hvilken som passer deg.');
  const title = kind === 'versjon'
    ? fitTitle(`${A} eller ${B}: forskjeller og pris | KmPris`, `${A} eller ${B}: forskjeller og pris`, `${A} eller ${B}?`, `${a.m.name} eller ${b.m.name}: forskjeller og pris | KmPris`, `${a.m.name} eller ${b.m.name}: forskjeller og pris`, `${a.m.name} eller ${b.m.name}: pris per km`, `${A} vs ${B}`)
    : fitTitle(`${A} vs ${B}: pris, vekt og demping | KmPris`, `${A} vs ${B}: pris, vekt og demping`, `${A} vs ${B}: pris og vekt`, `${a.m.name} vs ${b.m.name}: pris, vekt og demping`, `${a.m.name} vs ${b.m.name}: pris og vekt`, `${A} vs ${B}`);
  fs.mkdirSync(path.join(root, 'sammenlign', slug), { recursive: true });
  fs.writeFileSync(path.join(root, 'sammenlign', slug, 'index.html'), page({ title, desc: descFit, url, body, img: a.m.slug, nav: 'cmp', ld: crumbs([['KmPris', BASE + '/'], ['Sammenlign', BASE + '/sammenlign/'], [`${A} vs ${B}`, url]]) }));
  return url;
}

// Hold titler og beskrivelser innenfor det Google viser (ca. 60 og 155 tegn).
const fitTitle = (...alts) => alts.find(x => x.length <= 60) || alts.slice().sort((a, b) => a.length - b.length)[0];
const fitDesc = (d, ...cut) => { for (const c of cut) { if (d.length <= 158) break; d = d.replace(c, '').replace(/\s+$/, ''); } return d; };
const ldJson = o => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`;
const crumbs = items => ldJson({ '@context': 'https://schema.org', '@type': 'BreadcrumbList',
  itemListElement: items.map((x, i) => ({ '@type': 'ListItem', position: i + 1, name: x[0], item: x[1] })) });
function page({ title, desc, url, body, img, nav, ld }) {
  nav = nav || 'skoene';
  // aria-current="page" bare på selve siden lenken peker til; "true" markerer seksjonen siden hører til.
  const cur = (key, href) => nav !== key ? '' : (url === BASE + href ? ' aria-current="page"' : ' aria-current="true"');
  return `<!doctype html><html lang="no"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(desc)}"><link rel="canonical" href="${url}">
<meta name="theme-color" content="#FFFFFF"><meta property="og:type" content="article"><meta property="og:site_name" content="KmPris">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${url}"><meta property="og:locale" content="nb_NO">
<meta property="og:image" content="${BASE}/assets/og/${img || 'kmpris'}.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="${iconHref}"><link rel="stylesheet" href="/assets/kmpris.css">${ld || ''}</head><body>
<header class="site-head"><div class="wrap"><a class="logo" href="/" aria-label="KmPris, til forsiden"><span class="km">Km</span>Pris</a>
<nav class="main" aria-label="Hovedmeny"><a href="/rangering/"${cur('skoene', '/rangering/')}>Rangering</a><a href="/#velg">Velg sko</a><a href="/sammenlign/"${cur('cmp', '/sammenlign/')}>Sammenlign</a><a href="/min-skopark/"${cur('skopark', '/min-skopark/')}>Min skopark</a><a href="/#kjop">Butikker</a><a href="/#om">Om KmPris</a></nav></div></header><script>(function(){var n=document.querySelector("nav.main");if(!n)return;function f(){n.classList.toggle("end",n.scrollLeft+n.clientWidth>=n.scrollWidth-4)}n.addEventListener("scroll",f,{passive:true});addEventListener("resize",f);addEventListener("hashchange",function(){setTimeout(function(){var a=n.querySelector("[aria-current=page]");if(a&&n.scrollWidth>n.clientWidth)n.scrollLeft=a.offsetLeft-12;f()},0)});var a=n.querySelector("[aria-current=page]");if(a&&n.scrollWidth>n.clientWidth)n.scrollLeft=a.offsetLeft-12;f()})();</script>
${body}
<footer><div class="wrap"><span>KmPris (Kilometerpris) er uavhengig og ikke tilknyttet merkene, distributørene eller butikkene som nevnes. Siden tjener ingen provisjon i dag. Hvis det endrer seg, merkes lenkene tydelig.</span>
<span>Laget av Tore i Telemark. <a href="/#personvern">Personvern</a> · <a href="/#om">Om KmPris</a> · <a href="mailto:post@kmpris.no">post@kmpris.no</a> · Følg oss på <a href="https://www.facebook.com/kmprisno" rel="me noopener">Facebook</a> og <a href="https://x.com/KmPris_no" rel="me noopener">X</a></span>
<span>Guider: <a href="/guide/beste-lopesko/">Beste løpesko 2027</a> · <a href="/guide/billige-lopesko/">Billige løpesko</a> · <a href="/guide/lopesko-dame/">Løpesko dame</a> · <a href="/guide/lopesko-herre/">Løpesko herre</a> · <a href="/guide/lopesko-nybegynner/">Nybegynnere</a> · <a href="/guide/terrengsko/">Terrengsko</a> · <a href="/guide/stabile-lopesko/">Stabile løpesko</a></span>
<span>Priser sist sjekket ${esc(SITE.updated)}.</span></div></footer>
<script data-goatcounter="https://kmpris.goatcounter.com/count" async src="//gc.zgo.at/count.js"></script><script src="/assets/utklikk.js" defer></script></body></html>`;
}

const urls = [BASE + '/', BASE + '/rangering/']; // /rangering/ lages av verktoy/forhandsrender.py
const SUPER = ['Asics|Superblast 3', 'Adidas|Adizero Evo SL', 'On|Cloudmonster 3 Hyper', 'Hoka|Mach X 3']; // supertrenere, se guide/supertrenere
let count = 0;
fs.rmSync(path.join(root, 'sko'), { recursive: true, force: true });
for (const m of models.values()) {
  const rows = m.rows.slice().sort((a, b) => perKm(a) - perKm(b));
  const best = rows[0], g = group(best.cat), c = CAT[g];
  const list = byGroup[g], rank = list.indexOf(best) + 1;
  const km = lifeKm(best), adj = lifeAdj(best), base = LIFE[best.cat].km;
  const rich = MODELS.find(x => x.id === best.detail) || null;
  const url = `${BASE}/sko/${m.slug}/`;
  const fullName = `${m.brand} ${m.name}`;
  const minPrice = Math.min(...rows.map(r => r.nok));
  const approx = rows.some(r => r.approx);
  const allApprox = rows.every(r => r.approx);

  const priceRows = rows.map(r => `<tr><td>${esc(GLABEL[r.g])}</td><td class="n">${r.approx ? 'ca. ' : ''}${kr(r.nok, 0)} kr</td><td class="n"><b>${kr(perKm(r), 2)}</b></td>
<td class="n"><a href="${rich && rich.shop && !r.pj ? esc(rich.shop) : resOf(r) ? esc(resOf(r).url) : pjUrl(r)}" rel="nofollow">${rich && rich.shop && !r.pj ? esc(rich.shopName || 'Butikken') : resOf(r) ? esc(resOf(r).kilde) : 'Prisjakt'} ↗</a></td></tr>`).join('');
  const res = rows.map(resOf).find(Boolean) || null;
  const resText = res ? `Ca.-pris fra ${esc(res.kilde)} ${esc(datoNo(res.dato))}, fordi modellen ikke finnes på Prisjakt ennå.` : '';

  const lifeText = adj
    ? `<p>Vi regner med <b>${km} km</b>. Standard for ${c.one} er ${base} km. Justert fordi en uavhengig lab-test målte yttersålen: ${kr(adj.t, 1)} mm tykk (snitt ${kr(adj.at, 1)} mm) og ${kr(adj.w, 1)} mm slitasje i slipetesten (snitt ${kr(adj.aw, 1)} mm, lavere er bedre). Kilde: <a href="${esc(adj.src)}">RunRepeat</a>.</p>`
    : `<p>Vi regner med <b>${km} km</b>, standardlevetiden for ${c.one}. Vi har ikke funnet lab-målinger av yttersålen på denne modellen ennå.</p>`;

  const tests = [];
  if (adj) tests.push(['RunRepeat: lab-test med målinger', adj.src]);
  if (rich) (rich.sources || []).forEach(s => tests.push(s));
  (TESTS[m.key] || []).forEach(s => tests.push(s));
  const seen = new Set(); const testList = tests.filter(t => !seen.has(t[1]) && seen.add(t[1]));
  const testsHtml = (testList.length ? '<ul class="plain links">' + testList.map(t => `<li><a href="${esc(t[1])}">${esc(t[0])}</a></li>`).join('') + '</ul>'
    : '<p class="small">Vi har ikke samlet tester av denne modellen ennå.</p>') +
    `<p class="small">Finn flere: <a href="https://www.google.com/search?q=${encodeURIComponent(fullName + ' review')}">søk etter tester av ${esc(fullName)}</a>.</p>`;

  const cheaper = list.filter(s => s.brand + '|' + s.name !== m.key && perKm(s) < perKm(best));
  const alts = cheaper.length ? cheaper : list.filter(s => s.brand + '|' + s.name !== m.key);
  const altTitle = cheaper.length ? 'Billigere per km blant ' + c.many : 'Nærmeste konkurrenter blant ' + c.many;
  const altSeen = new Set(), altPick = [];
  for (const s of alts) { const k = s.brand + '|' + s.name; if (!altSeen.has(k)) { altSeen.add(k); altPick.push(s); } if (altPick.length === 6) break; }
  const altHtml = '<table class="res"><thead><tr><th>Sko</th><th class="n">Pris</th><th class="n">kr/km</th></tr></thead><tbody>' +
    altPick.map(s => `<tr><td><a href="/sko/${slugOf(s)}/">${esc(s.brand)} ${esc(s.name)}</a><br><span class="small">${esc(GLABEL[s.g])} · ${lifeKm(s)} km</span></td><td class="n">${s.approx ? 'ca. ' : ''}${kr(s.nok, 0)}</td><td class="n"><b>${kr(perKm(s), 2)}</b></td></tr>`).join('') + '</tbody></table>';

  const richHtml = rich ? `<div class="block"><h2>Om skoen</h2><p>${esc(rich.about)}</p>
${rich.fits && rich.fits.length ? '<h3>Passer til</h3><ul class="plain">' + rich.fits.map(x => `<li>${esc(x)}</li>`).join('') + '</ul>' : ''}
${rich.know && rich.know.length ? '<h3>Verdt å vite</h3><ul class="plain">' + rich.know.map(x => `<li>${esc(x)}</li>`).join('') + '</ul>' : ''}
${rich.testers ? `<h3>Hva testerne sier</h3><p>${esc(rich.testers)}</p>` : ''}
${rich.specs && rich.specs.length ? '<dl class="facts">' + rich.specs.map(x => `<dt>${esc(x[0])}</dt><dd>${esc(x[1])}</dd>`).join('') + '</dl>' : ''}
</div>` : '';

  const spR = specRows(SPEC[m.key]);
  const specHtml = spR.length ? `<div class="block"><h2>Spesifikasjoner</h2><dl class="facts">${spR.map(r => `<dt>${esc(r[0])}</dt><dd>${esc(r[1])}</dd>`).join('')}</dl>
<p class="small">Lab-målinger fra <a href="${esc(SPEC[m.key].kilde)}">RunRepeat</a>. Vekten gjelder herre US 9.</p></div>` : '';
  const guideHtml = g === 'konk' ? `<div class="block"><h2>Maraton i ${esc(m.name)}</h2><p>Et maraton i ${esc(m.name)} koster ${kr(perKm(best) * 42.195, 0)} kr i skoslitasje, regnet med ${km} km levetid. <a href="/guide/maraton-supersko/">Se hva et maraton koster i alle konkurranseskoene</a>.</p></div>` : SUPER.includes(m.key) ? `<div class="block"><h2>Supertrenere</h2><p>${esc(m.name)} er en supertrener: treningssko med superskum og høy såle. <a href="/guide/supertrenere/">Se alle supertrenerne side om side</a>.</p></div>` : '';
  const myPairs = pairsOf(m.key);
  const pairHtml = myPairs.length ? `<div class="block"><h2>Sammenlignet med</h2><ul class="plain links">${myPairs.map(p => { const o = p.a.m.key === m.key ? p.b : p.a;
    return `<li><a href="/sammenlign/${pairSlug(p)}/">${esc(m.brand + ' ' + m.name)} vs ${esc(o.label)}</a></li>`; }).join('')}</ul></div>` : '';
  const sameBrand = [...models.values()].filter(x => x.brand === m.brand && x.key !== m.key).sort((x, y) => x.name.localeCompare(y.name, 'nb'));
  const brandHtml = sameBrand.length ? `<div class="block"><h2>Flere løpesko fra ${esc(m.brand)}</h2><ul class="plain links">${sameBrand.map(x =>
    `<li><a href="/sko/${x.slug}/">${esc(x.brand + ' ' + x.name)}</a></li>`).join('')}</ul></div>` : '';
  const med = median(list);
  const body = `<main class="wrap">
<p class="crumb"><a href="/rangering/">Rangering</a> › ${esc(c.label)} › ${esc(m.name)}</p>
<div class="m-head"><div class="stack">
<span class="brandline"><i class="sw" style="background:${c.color}"></i>${esc(c.label)}sko fra ${esc(m.brand)}</span>
<h1>${esc(m.name)}</h1>
<p class="lede">Fra ${approx ? 'ca. ' : ''}${kr(minPrice, 0)} kr. ${rows.length > 1 && new Set(rows.map(r => r.nok)).size > 1 ? 'Egen pris for ' + rows.map(r => GLABEL[r.g].toLowerCase()).join(' og ') + '. ' : ''}Veiledende pris per ${esc(PRICES_SOURCE.date)}.${allApprox ? ' Omregnet fra euro, se kilde under.' : ' I butikkene er den ofte billigere på tilbud.'}</p></div>
<div class="bib big-km"><div class="bib-top"><span>KmPris</span><span>${rows.length > 1 ? esc(GLABEL[best.g]) : ''}</span></div>
<div class="bib-num">${kr(perKm(best), 2)}<small>kr/km</small></div>
<p class="bib-foot">Plass ${rank} av ${list.length} blant ${c.many}, regnet med ${km} km levetid.</p></div></div>

<div class="m-grid"><div>
<div class="block"><h2>Priser</h2>
<table class="res"><thead><tr><th>Variant</th><th class="n">Veiledende</th><th class="n">kr/km</th><th class="n">Dagens pris</th></tr></thead><tbody>${priceRows}</tbody></table>
<p class="small">${allApprox ? (rich && rich.priceSrc ? esc(rich.priceSrc) + '. ' : '') + 'Prisen er omregnet fra euro og kan avvike.' : 'Veiledende pris (ordinær pris uten tilbud) fra ' + esc(rows[0].src || 'norske forhandlere') + ', sjekket ' + esc(PRICES_SOURCE.date) + '.'} Finner du skoen billigere på tilbud, kan du regne ut din egen kilometerpris under.</p></div>
<div class="block"><h2>Levetid</h2>${lifeText}
<p class="small">Hvor lenge en sko varer, avhenger mye av vekt, underlag og løpsstil. <a href="/rangering/#metode">Les hvordan vi regner</a> eller <a href="/guide/levetid-lopesko/">hvor lenge løpesko holder</a>.</p></div>
${richHtml}
${specHtml}
${pairHtml}
${guideHtml}
<div class="block"><h2>Tester og omtaler</h2>${testsHtml}</div>
${brandHtml}
</div>
<aside class="m-side">
<div class="fit"><b>Prøv før du kjøper.</b> En sko som ikke passer, er aldri billig, uansett pris per kilometer. Prøv den i butikk eller kjøp der det er enkelt å returnere. <a href="/#velg">Slik velger du riktig sko</a> · <a href="/#storrelse">Finn riktig størrelse</a>.</div>
<p class="small"><a href="/sammenlign/?sko=${m.slug}"><b>Sammenlign med andre sko</b></a></p>
<p class="small"><b>Har du denne skoen?</b> <a href="/min-skopark/?legg=${m.slug}">Legg den i Min skopark</a> og følg med på hva den faktisk koster deg per km.</p>
<div class="calc"><h3>Regn selv</h3><p class="small">Fant du et annet tilbud, eller tror du skoen varer lenger for deg?</p>
<div class="calc-inputs"><label for="cp">Pris i kr<input id="cp" type="number" min="1" inputmode="numeric" value="${best.nok}"></label>
<label for="ck">Levetid i km<input id="ck" type="number" min="1" step="10" inputmode="numeric" value="${km}"></label></div>
<p class="calc-result"><b id="cr">${kr(perKm(best), 2)}<small> kr/km</small></b></p>
<p class="small" id="cm">Midten av ${c.many} ligger på ${kr(med, 2)} kr/km.</p></div>
<div class="stack"><h3>${esc(altTitle)}</h3>${altHtml}<p class="small"><a href="/rangering/">Se hele rangeringen</a></p></div>
</aside></div></main>
<script>(function(){var p=document.getElementById('cp'),k=document.getElementById('ck'),r=document.getElementById('cr'),m=document.getElementById('cm'),med=${med.toFixed(4)};
function u(){var v=(+p.value)/(+k.value);if(!isFinite(v)||v<=0){r.innerHTML='–';return;}r.innerHTML=v.toLocaleString('nb-NO',{minimumFractionDigits:2,maximumFractionDigits:2})+'<small> kr/km</small>';
m.textContent=(v<=med?'Billigere':'Dyrere')+' enn midten av ${c.many} ('+med.toLocaleString('nb-NO',{minimumFractionDigits:2,maximumFractionDigits:2})+' kr/km).';}
p.addEventListener('input',u);k.addEventListener('input',u);})();</script>`;

  const desc = `${fullName} koster fra ${approx ? 'ca. ' : ''}${kr(minPrice, 0)} kr og ${kr(perKm(best), 2)} kr per kilometer med ${km} km levetid. Plass ${rank} av ${list.length} blant ${c.many}. Priser, levetid og tester.`;
  const pk = kr(perKm(best), 2);
  const html = page({ title: fitTitle(`${fullName}: ${pk} kr per km | KmPris`, `${fullName}: ${pk} kr per km`, `${m.name}: ${pk} kr per km`),
    desc: fitDesc(desc, ' Priser, levetid og tester.'), url, body, img: m.slug,
    ld: crumbs([['KmPris', BASE + '/'], ['Rangering', BASE + '/rangering/'], [fullName, url]]) });
  fs.mkdirSync(path.join(root, 'sko', m.slug), { recursive: true });
  fs.writeFileSync(path.join(root, 'sko', m.slug, 'index.html'), html);
  urls.push(url); count++;
}

// --- Sammenlign ---
{
  const list = [...models.values()].map(m => {
    const rows = m.rows.slice().sort((a, b) => perKm(a) - perKm(b)); const best = rows[0]; const g = group(best.cat);
    const a = lifeAdj(best);
    return { slug: m.slug, label: m.brand + ' ' + m.name, brand: m.brand, name: m.name, cat: CAT[g].label,
      rank: byGroup[g].indexOf(best) + 1, of: byGroup[g].length, price: best.nok, approx: !!best.approx,
      variants: rows.map(r => ({ g: GLABEL[r.g], nok: r.nok })), life: lifeKm(best), perKm: +perKm(best).toFixed(4),
      adj: a ? { w: a.w, t: a.t, aw: a.aw, at: a.at, src: a.src } : null, pj: pjUrl(best) };
  }).sort((a, b) => a.label.localeCompare(b.label, 'nb'));
  const body = `<script>window.KM_CMP=${JSON.stringify(list).replace(/</g, '\\u003c')};</script>\n` + src('sammenlign.html');
  fs.mkdirSync(path.join(root, 'sammenlign'), { recursive: true });
  fs.writeFileSync(path.join(root, 'sammenlign', 'index.html'), page({ title: 'Sammenlign løpesko: pris, levetid og pris per km | KmPris',
    desc: 'Sammenlign 2 til 5 løpesko side om side: veiledende pris, levetid, pris per kilometer og hva 1 000 km koster i hver sko.',
    url: BASE + '/sammenlign/', body, nav: 'cmp' }));
  urls.push(BASE + '/sammenlign/');
}
// --- Sammenligningspar (sammenlign/<a>-vs-<b>/) ---
{
  const dir = path.join(root, 'sammenlign');
  for (const d of fs.existsSync(dir) ? fs.readdirSync(dir) : []) if (d.includes('-vs-')) fs.rmSync(path.join(dir, d), { recursive: true, force: true });
  let n = 0;
  for (const p of PAIRS.values()) { urls.push(pairPage(p)); n++; }
  console.log(`${n} sammenligningssider bygget`);
}
// --- Min skopark ---
{
  const list = [...models.values()].map(m => { const r = m.rows.slice().sort((a, b) => a.nok - b.nok)[0]; const g = group(r.cat);
    return { label: m.brand + ' ' + m.name, slug: m.slug, cat: CAT[g].label.toLowerCase(), price: r.nok, life: lifeKm(r) }; })
    .sort((a, b) => a.label.localeCompare(b.label, 'nb'));
  const body = `<script>window.KM_MODELS=${JSON.stringify(list).replace(/</g, '\\u003c')};</script>\n` + src('skopark.html');
  fs.mkdirSync(path.join(root, 'min-skopark'), { recursive: true });
  fs.writeFileSync(path.join(root, 'min-skopark', 'index.html'), page({ title: 'Min skopark: pris per km og levetid på dine sko | KmPris',
    desc: 'Hold oversikt over løpeskoene dine: hva de faktisk koster per km, og hvor mange km de holdt. Gratis, uten konto, lagres bare på din enhet.',
    url: BASE + '/min-skopark/', body, nav: 'skopark' }));
  urls.push(BASE + '/min-skopark/');
}
// --- Guider (guide/<slug>/): samlesider som svarer på spørsmål løpere søker på ---
const guide = (slug, { title, desc, name, body }) => {
  const url = `${BASE}/guide/${slug}/`;
  fs.mkdirSync(path.join(root, 'guide', slug), { recursive: true });
  fs.writeFileSync(path.join(root, 'guide', slug, 'index.html'), page({ title, desc: fitDesc(desc), url, body, nav: 'guide',
    ld: crumbs([['KmPris', BASE + '/'], ['Guider', BASE + '/guide/'], [name, url]]) }));
  urls.push(url);
};
fs.rmSync(path.join(root, 'guide'), { recursive: true, force: true });
const fit = '<div class="fit"><b>Prøv før du kjøper.</b> En sko som ikke passer, er aldri billig, uansett pris per kilometer. <a href="/#velg">Slik velger du riktig sko</a>.</div>';
const pairLinks = keys => { const seen = new Set();
  return [...PAIRS.values()].filter(p => keys.includes(p.a.m.key) || keys.includes(p.b.m.key)).filter(p => !seen.has(pairSlug(p)) && seen.add(pairSlug(p)))
    .map(p => `<li><a href="/sammenlign/${pairSlug(p)}/">${esc(p.a.label)} vs ${esc(p.b.label)}</a></li>`).join(''); };
// Supertrenere
{
  const list = SUPER.map(k => INFO.get(k)).filter(Boolean).sort((a, b) => a.pk - b.pk);
  if (list.length >= 2) {
    const cheap = list[0], dear = list[list.length - 1];
    const medD = median(byGroup.daglig), medK = median(byGroup.konk);
    const plate = sp => sp && sp.plate ? (sp.plate === 'ingen' ? 'Ingen' : sp.plate === 'annet' ? 'Annen' : PLATE[sp.plate] || sp.plate) : '–';
    const rows = list.map(x => `<tr><td><a href="/sko/${x.m.slug}/">${esc(x.label)}</a></td><td class="n">${x.approx ? 'ca. ' : ''}${kr(x.min, 0)} kr</td><td class="n">${x.km} km</td><td class="n"><b>${kr(x.pk, 2)}</b></td>`
      + `<td class="n">${x.sp && x.sp.vekt_g ? n1(x.sp.vekt_g) + ' g' : '–'}</td><td class="n">${x.sp && x.sp.hael_mm ? n1(x.sp.hael_mm) + ' mm' : '–'}</td><td>${esc(plate(x.sp))}</td></tr>`).join('');
    const body = `<main class="wrap">
<p class="crumb"><a href="/">KmPris</a> › <a href="/guide/">Guider</a> › Supertrenere</p>
<div class="stack"><h1>Supertrenere: hva koster de per kilometer?</h1>
<p class="lede">Supertrenere er treningssko med spenstig superskum og høy såle, men uten karbonplate. De er laget for både rolige turer og tempo, og er blant de mest omtalte løpeskoene i 2026. Her er de vi har i rangeringen, regnet i pris per kilometer.</p></div>
<div class="m-grid"><div>
<div class="block"><h2>Kort fortalt</h2><ul class="plain">
<li><b>${esc(cheap.label)}</b> er billigst per kilometer blant supertrenerne: ${kr(cheap.pk, 2)} kr, regnet med ${cheap.km} km levetid.</li>
<li>${esc(dear.label)} koster mest per kilometer: ${kr(dear.pk, 2)} kr.</li>
<li>Til sammenligning ligger midten av treningsskoene på ${kr(medD, 2)} kr/km og midten av konkurranseskoene på ${kr(medK, 2)} kr/km.</li>
<li>Bruker du en supertrener både til rolige turer og tempoøkter, kan den erstatte to par sko på trening. Til konkurranse velger de fleste fortsatt en sko med karbonplate.</li></ul></div>
<div class="block"><h2>Side om side</h2>
<div class="tablewrap"><table class="res guide-t"><thead><tr><th>Sko</th><th class="n">Veil. pris</th><th class="n">Levetid</th><th class="n">kr/km</th><th class="n">Vekt</th><th class="n">Stack hæl</th><th>Plate</th></tr></thead><tbody>${rows}</tbody></table></div>
<p class="small">Veiledende pris (ordinær pris uten tilbud) per ${esc(PRICES_SOURCE.date)}. Levetiden er vårt anslag, justert etter lab-målinger av yttersålen der de finnes. Vekt (herre US 9) og stack er lab-målinger fra RunRepeat. Sortert etter pris per km.</p></div>
<div class="block"><h2>Hva er en supertrener?</h2>
<p>En supertrener bruker samme type lette, spenstige skum som konkurranseskoene, men har bredere plattform og mer gummi under. Den tåler derfor mer trening enn en ren konkurransesko. De fleste mangler karbonplate, men noen har en mykere plate eller annen stabilisering.</p>
<p>Fordi skummet er mykt og sålen høy, føles mange av dem ustødige i krappe svinger og på glatt føre. Prøv dem gjerne på en vanlig tur før du tar dem med på intervaller.</p></div>
<div class="block"><h2>Sammenligninger</h2><ul class="plain links">${pairLinks(SUPER)}</ul></div>
</div>
<aside class="m-side">${fit}
<div class="stack"><h3>Les mer</h3><ul class="plain links"><li><a href="/guide/levetid-lopesko/">Hvor lenge holder løpesko?</a></li><li><a href="/guide/maraton-supersko/">Hva koster et maraton i supersko?</a></li><li><a href="/rangering/">Hele rangeringen</a></li><li><a href="/sammenlign/?sko=${list.map(x => x.m.slug).join(',')}" rel="nofollow">Sammenlign supertrenerne i verktøyet</a></li></ul></div>
</aside></div></main>`;
    guide('supertrenere', { title: 'Supertrenere: pris per km og sammenligning | KmPris', name: 'Supertrenere',
      desc: `Supertrenere sammenlignet: ${list.map(x => x.m.name).join(', ')}. Veiledende pris, levetid, vekt og pris per kilometer side om side.`, body });
  }
}

// Levetid
{
  const adj = [...INFO.values()].map(x => ({ x, a: lifeAdj(x.best) })).filter(o => o.a);
  const longest = adj.slice().sort((p, q) => q.a.f - p.a.f || q.x.km - p.x.km).slice(0, 6);
  const shortest = adj.slice().sort((p, q) => p.a.f - q.a.f || p.x.km - q.x.km).slice(0, 6);
  const tbl = arr => `<div class="tablewrap"><table class="res guide-t"><thead><tr><th>Sko</th><th class="n">Standard</th><th class="n">Anslag</th><th class="n">Slitasje</th></tr></thead><tbody>${arr.map(o =>
    `<tr><td><a href="/sko/${o.x.m.slug}/">${esc(o.x.label)}</a><br><span class="small">${esc(CAT[o.x.g].label)}</span></td><td class="n">${LIFE[o.x.best.cat].km} km</td><td class="n">${o.x.km} km</td><td class="n">${kr(o.a.w, 1)} mm</td></tr>`).join('')}</tbody></table></div>`;
  const lifeRows = Object.keys(LIFE).map(k => `<tr><td>${esc(LIFE[k].label)}</td><td>${esc(LIFE[k].range)}</td><td class="n">${LIFE[k].km} km</td></tr>`).join('');
  const body = `<main class="wrap">
<p class="crumb"><a href="/">KmPris</a> › <a href="/guide/">Guider</a> › Levetid</p>
<div class="stack"><h1>Hvor lenge holder løpesko?</h1>
<p class="lede">De fleste løpesko holder mellom 300 og 800 kilometer. Konkurransesko med superskum slites raskest, vanlige treningssko lengst. Her er tallene KmPris regner med, og hvordan du ser at skoen er slitt.</p></div>
<div class="m-grid"><div>
<div class="block"><h2>Levetid per skotype</h2>
<div class="tablewrap"><table class="res guide-t"><thead><tr><th>Skotype</th><th>Publiserte tommelfingerregler</th><th class="n">Vi regner med</th></tr></thead><tbody>${lifeRows}</tbody></table></div>
<p class="small">Standardtallet ligger omtrent midt i spennet fra kildene: ${LIFE_SOURCES.map(x => `<a href="${esc(x[1])}">${esc(x[0])}</a>`).join(', ')}. Vekt, underlag og løpsstil gir store utslag, så tallene er anslag.</p></div>
<div class="block"><h2>Justert etter lab-målinger</h2>
<p>For ${adj.length} av skoene i rangeringen har RunRepeat målt hvor tykk yttersålen er, og hvor mye den slites i en standard slipetest. Tykk og slitesterk gummi gir lengre levetid enn standarden for skotypen, tynn eller myk gummi kortere, med maks 25 % opp eller ned. Målingene gjelder yttersålen, ikke hvor fort dempingen blir flat.</p>
<h3>Varer lengst i forhold til skotypen</h3>${tbl(longest)}
<h3>Slites raskest i forhold til skotypen</h3>${tbl(shortest)}
<p class="small">Slitasje i lab er hvor mange millimeter gummi slipetesten tok bort. Lavere er bedre.</p></div>
<div class="block"><h2>Slik ser du at skoen er slitt</h2><ul class="plain">
<li>Yttersålen er slitt gjennom, eller mønsteret er borte under hæl eller forfot.</li>
<li>Dempingen føles flat, eller mellomsålen har fått rynker og sprekker på siden.</li>
<li>Skoen står skjevt når du setter den på bordet og ser bakfra.</li>
<li>Du får nye vondter i legger, knær eller føtter uten annen forklaring.</li></ul>
<p class="small">Det er summen av tegnene som teller. En sko kan ha mye gummi igjen og likevel ha flat demping.</p></div>
<div class="block"><h2>Få skoen til å vare lenger</h2><ul class="plain">
<li>Bruk løpeskoene til løping, ikke til hverdags. Gåing sliter også.</li>
<li>Mange bytter mellom to par, så skummet får hvile mellom øktene.</li>
<li>Tørk våte sko i romtemperatur med avispapir inni, ikke på ovnen.</li>
<li>Spar konkurranseskoene til konkurranser og viktige økter.</li></ul></div>
</div>
<aside class="m-side">${fit}
<div class="calc"><h3>Hold telling</h3><p class="small">I <a href="/min-skopark/">Min skopark</a> kan du legge inn skoene dine og kilometerne du har løpt. Da ser du hva de faktisk koster deg per km, og når de nærmer seg slutten. Bruker du Strava eller en GPS-klokke, kan du også registrere skoene som utstyr der.</p></div>
<div class="stack"><h3>Les mer</h3><ul class="plain links"><li><a href="/rangering/#metode">Slik regner KmPris</a></li><li><a href="/guide/supertrenere/">Supertrenere: pris per km</a></li><li><a href="/guide/maraton-supersko/">Hva koster et maraton i supersko?</a></li><li><a href="/rangering/">Hele rangeringen</a></li></ul></div>
</aside></div></main>`;
  guide('levetid-lopesko', { title: 'Hvor lenge holder løpesko? Levetid i km | KmPris', name: 'Levetid',
    desc: `Hvor mange km holder løpesko? Treningssko ca. ${LIFE.daglig.km} km, terrengsko ${LIFE.terreng.km} km og konkurransesko ${LIFE.konk.km} km. Se hvilke sko som varer lengst i lab-testene.`, body });
}

// Hva koster et maraton i supersko?
{
  const MAR = 42.195;
  const list = [...INFO.values()].filter(x => x.g === 'konk').sort((a, b) => a.pk - b.pk);
  const day = [...INFO.values()].filter(x => x.g === 'daglig').sort((a, b) => a.pk - b.pk)[0];
  if (list.length >= 3 && day) {
    const cheap = list[0], dear = list[list.length - 1];
    const medK = median(byGroup.konk);
    const rows = list.map(x => `<tr><td><a href="/sko/${x.m.slug}/">${esc(x.label)}</a></td><td class="n">${kr(x.pk * MAR, 0)} kr</td><td class="n">${kr(x.km / MAR, 1)}</td><td class="n">${x.approx ? 'ca. ' : ''}${kr(x.min, 0)} kr</td><td class="n">${x.km} km</td></tr>`).join('');
    const body = `<main class="wrap">
<p class="crumb"><a href="/">KmPris</a> › <a href="/guide/">Guider</a> › Maraton i supersko</p>
<div class="stack"><h1>Hva koster et maraton i supersko?</h1>
<p class="lede">Konkurransesko med karbonplate og superskum koster ofte over 3 000 kr og holder rundt ${LIFE.konk.km} km. Deler du prisen på levetiden, får du hva selve maratonløpet koster deg i skoslitasje.</p></div>
<div class="m-grid"><div>
<div class="block"><h2>Kort fortalt</h2><ul class="plain">
<li>Et maraton (42,2 km) i <b>${esc(dear.label)}</b> koster ${kr(dear.pk * MAR, 0)} kr i skoslitasje, regnet med ${dear.km} km levetid. Det er den dyreste per kilometer blant konkurranseskoene vi har.</li>
<li>I <b>${esc(cheap.label)}</b> koster det samme løpet ${kr(cheap.pk * MAR, 0)} kr.</li>
<li>Midten av konkurranseskoene ligger på ${kr(medK * MAR, 0)} kr per maraton.</li>
<li>Til sammenligning: i den billigste treningsskoen per km, ${esc(day.label)}, koster 42,2 km ${kr(day.pk * MAR, 0)} kr.</li>
<li>Et par konkurransesko holder typisk til 5–8 maraton før skummet er brukt opp, hvis du bare bruker dem til løp.</li></ul></div>
<div class="block"><h2>Alle konkurranseskoene</h2>
<div class="tablewrap"><table class="res guide-t"><thead><tr><th>Sko</th><th class="n">Per maraton</th><th class="n">Antall løp</th><th class="n">Veil. pris</th><th class="n">Levetid</th></tr></thead><tbody>${rows}</tbody></table></div>
<p class="small">Per maraton er pris per km ganger 42,195 km. Antall løp er levetiden delt på 42,195 km. Veiledende pris (ordinær pris uten tilbud) per ${esc(PRICES_SOURCE.date)}. Levetiden er vårt anslag, justert etter lab-målinger av yttersålen der de finnes. <a href="/guide/levetid-lopesko/">Les mer om levetid</a>.</p></div>
<div class="block"><h2>Er det verdt det?</h2>
<p>Konkurransesko er laget for å gjøre deg raskere, ikke for å vare. Mange løpere sparer dem til konkurranser og noen få viktige økter, og trener i en billigere sko resten av tiden. Da er det maratonprisen over som teller, ikke kilometerprisen på trening.</p>
<p>Bruker du konkurranseskoene på langturer også, går de raskere opp. En langtur på 30 km koster da omtrent like mye per kilometer som selve løpet. Vil du ha superskum på trening, er en <a href="/guide/supertrenere/">supertrener</a> ofte billigere per km.</p></div>
</div>
<aside class="m-side">${fit}
<div class="stack"><h3>Les mer</h3><ul class="plain links"><li><a href="/guide/levetid-lopesko/">Hvor lenge holder løpesko?</a></li><li><a href="/guide/supertrenere/">Supertrenere: pris per km</a></li><li><a href="/rangering/">Hele rangeringen</a></li></ul></div>
</aside></div></main>`;
    guide('maraton-supersko', { title: 'Hva koster et maraton i supersko? | KmPris', name: 'Maraton i supersko',
      desc: `Et maraton i konkurransesko koster ${kr(cheap.pk * MAR, 0)}–${kr(dear.pk * MAR, 0)} kr i skoslitasje. Se pris per maraton og hvor mange løp hver konkurransesko holder.`, body });
  }
}

// Løpesko for nybegynnere (januar-guiden i markedsplanen 2027)
{
  const all = [...INFO.values()].filter(x => x.g === 'daglig').sort((a, b) => a.pk - b.pk);
  const list = all.slice(0, 10);
  const stab = all.filter(x => x.best.cat === 'stabil').slice(0, 3);
  if (list.length >= 5) {
    const cheap = list[0], medD = median(byGroup.daglig);
    const type = x => x.best.cat === 'stabil' ? 'Stabil' : 'Nøytral';
    const rows = list.map(x => `<tr><td><a href="/sko/${x.m.slug}/">${esc(x.label)}</a><br><span class="small">${type(x)}</span></td><td class="n">${x.approx ? 'ca. ' : ''}${kr(x.min, 0)} kr</td><td class="n">${x.km} km</td><td class="n"><b>${kr(x.pk, 2)}</b></td></tr>`).join('');
    const body = `<main class="wrap">
<p class="crumb"><a href="/">KmPris</a> › <a href="/guide/">Guider</a> › Nybegynnere</p>
<div class="stack"><h1>Løpesko for nybegynnere: billigst per kilometer</h1>
<p class="lede">Skal du begynne å løpe, trenger du ikke den dyreste skoen. Du trenger én god treningssko som passer foten din og tåler mange turer. Her er treningsskoene som koster minst per kilometer, og hva du bør tenke på før du kjøper.</p></div>
<div class="m-grid"><div>
<div class="block"><h2>Kort fortalt</h2><ul class="plain">
<li><b>${esc(cheap.label)}</b> er treningsskoen med lavest pris per kilometer: ${kr(cheap.pk, 2)} kr, regnet med ${cheap.km} km levetid.</li>
<li>Midten av alle treningsskoene ligger på ${kr(medD, 2)} kr/km.</li>
<li>Som nybegynner holder det med én vanlig treningssko. Konkurransesko og platesko er laget for fart, ikke for å vare, og koster mye mer per km.</li>
<li>Løper du tre turer à 5 km i uka, holder en treningssko på ${cheap.km} km i omtrent ${Math.round(cheap.km / 15)} uker.</li></ul></div>
<div class="block"><h2>De 10 billigste treningsskoene per km</h2>
<div class="tablewrap"><table class="res guide-t"><thead><tr><th>Sko</th><th class="n">Veil. pris</th><th class="n">Levetid</th><th class="n">kr/km</th></tr></thead><tbody>${rows}</tbody></table></div>
<p class="small">Veiledende pris (ordinær pris uten tilbud) per ${esc(PRICES_SOURCE.date)}, laveste av herre- og damemodell der begge finnes. Levetiden er vårt anslag, justert etter lab-målinger av yttersålen der de finnes. Nøytral og stabil er skotypen. <a href="/rangering/#metode">Slik regner KmPris</a>.</p></div>
${stab.length ? `<div class="block"><h2>Trenger du støtte?</h2>
<p>Stabile sko har litt fastere materiale eller bredere plattform som skal begrense at foten ruller innover. De fleste nybegynnere klarer seg fint med en nøytral sko. Har du hatt vondt i knær eller legger når du har gått eller løpt før, kan det være verdt å prøve en stabil sko i butikken. Billigst per km blant de stabile: ${stab.map(x => `<a href="/sko/${x.m.slug}/">${esc(x.label)}</a> (${kr(x.pk, 2)} kr/km)`).join(', ')}.</p></div>` : ''}
<div class="block"><h2>Slik velger du første løpesko</h2><ul class="plain">
<li><b>Passform først.</b> Det skal være en tommelbredde foran stortåa, og hælen skal sitte fast uten å gnage. En sko som gir gnagsår, blir dyr uansett pris.</li>
<li><b>Prøv sent på dagen.</b> Føttene hovner litt utover dagen og når du løper. Ta med sokkene du skal løpe i.</li>
<li><b>Velg en vanlig treningssko.</b> Den har nok demping til rolige turer og tåler flest kilometer.</li>
<li><b>Fjorårsmodellen er ofte et godt kjøp.</b> Forskjellen mellom to versjoner er som regel liten, og prisen kan være lavere.</li>
<li><b>Hold telling.</b> Etter noen hundre km er det lurt å kjenne etter om dempingen er flat. <a href="/guide/levetid-lopesko/">Slik ser du at skoen er slitt</a>.</li></ul></div>
</div>
<aside class="m-side">${fit}
<div class="calc"><h3>Hold telling</h3><p class="small">I <a href="/min-skopark/">Min skopark</a> kan du legge inn skoene og kilometerne dine og se hva de faktisk koster deg per km.</p></div>
<div class="stack"><h3>Les mer</h3><ul class="plain links"><li><a href="/guide/levetid-lopesko/">Hvor lenge holder løpesko?</a></li><li><a href="/#velg">Slik velger du riktig sko</a></li><li><a href="/rangering/">Hele rangeringen</a></li><li><a href="/sammenlign/?sko=${list.slice(0, 4).map(x => x.m.slug).join(',')}" rel="nofollow">Sammenlign de fire billigste</a></li></ul></div>
</aside></div></main>`;
    guide('lopesko-nybegynner', { title: 'Løpesko for nybegynnere: 10 billige valg | KmPris', name: 'Nybegynnere',
      desc: `Første løpesko? ${cheap.label} er billigst per km blant treningsskoene (${kr(cheap.pk, 2)} kr). Se de 10 billigste og hvordan du velger riktig sko.`, body });
  }
}

// --- Vekstguider (januar 2027): sider for de store søkene «beste løpesko», «billige løpesko», «løpesko dame/herre»,
// «terrengsko» og «stabile løpesko». Alt regnes fra data.js, ingen nye tall.
{
  const YEAR = 2027;
  const typeOf = x => ({ daglig: 'Trening', stabil: 'Stabil', tempo: 'Tempo', konk: 'Konkurranse', terreng: 'Terreng' })[x.best ? x.best.cat : x.cat];
  const mTable = (list, withType) => `<div class="tablewrap"><table class="res guide-t"><thead><tr><th>Sko</th><th class="n">Veil. pris</th><th class="n">Levetid</th><th class="n">kr/km</th></tr></thead><tbody>${
    list.map(x => `<tr><td><a href="/sko/${x.m.slug}/">${esc(x.label)}</a>${withType ? `<br><span class="small">${typeOf(x)}</span>` : ''}</td><td class="n">${x.approx ? 'ca. ' : ''}${kr(x.min, 0)} kr</td><td class="n">${x.km} km</td><td class="n"><b>${kr(x.pk, 2)}</b></td></tr>`).join('')}</tbody></table></div>`;
  const sTable = rows => `<div class="tablewrap"><table class="res guide-t"><thead><tr><th>Sko</th><th class="n">Veil. pris</th><th class="n">Levetid</th><th class="n">kr/km</th></tr></thead><tbody>${
    rows.map(s => `<tr><td><a href="/sko/${slugOf(s)}/">${esc(s.brand + ' ' + s.name)}</a><br><span class="small">${GLABEL[s.g]}</span></td><td class="n">${s.approx ? 'ca. ' : ''}${kr(s.nok, 0)} kr</td><td class="n">${lifeKm(s)} km</td><td class="n"><b>${kr(perKm(s), 2)}</b></td></tr>`).join('')}</tbody></table></div>`;
  const note = `<p class="small">Veiledende pris (ordinær pris uten tilbud) per ${esc(PRICES_SOURCE.date)}. Levetiden er vårt anslag, justert etter lab-målinger av yttersålen der de finnes. <a href="/rangering/#metode">Slik regner KmPris</a>.</p>`;
  const more = (skip) => `<div class="stack"><h3>Flere guider</h3><ul class="plain links">${[
    ['beste-lopesko', `Beste løpesko ${YEAR} etter pris per km`], ['billige-lopesko', 'Billige løpesko'], ['lopesko-dame', 'Løpesko dame'],
    ['lopesko-herre', 'Løpesko herre'], ['lopesko-nybegynner', 'Løpesko for nybegynnere'], ['stabile-lopesko', 'Stabile løpesko'],
    ['terrengsko', 'Terrengsko'], ['levetid-lopesko', 'Hvor lenge holder løpesko?']].filter(([s]) => s !== skip)
    .map(([s, t]) => `<li><a href="/guide/${s}/">${t}</a></li>`).join('')}<li><a href="/rangering/">Hele rangeringen</a></li></ul></div>`;
  const shell = (crumb, h1, lede, main, skip) => `<main class="wrap">
<p class="crumb"><a href="/">KmPris</a> › <a href="/guide/">Guider</a> › ${crumb}</p>
<div class="stack"><h1>${h1}</h1>
<p class="lede">${lede}</p></div>
<div class="m-grid"><div>
${main}
</div>
<aside class="m-side">${fit}
<div class="calc"><h3>Hold telling</h3><p class="small">I <a href="/min-skopark/">Min skopark</a> kan du legge inn skoene og kilometerne dine og se hva de faktisk koster deg per km.</p></div>
${more(skip)}
</aside></div></main>`;
  const all = [...INFO.values()];
  const cls = {
    daglig: all.filter(x => x.g === 'daglig' && x.best.cat !== 'stabil'),
    stabil: all.filter(x => x.best.cat === 'stabil'),
    tempo: all.filter(x => x.g === 'tempo'), konk: all.filter(x => x.g === 'konk'), terreng: all.filter(x => x.g === 'terreng') };
  for (const k in cls) cls[k].sort((a, b) => a.pk - b.pk);
  const CLS = [['daglig', 'Treningssko (nøytrale)', 'til rolige turer og mesteparten av treningen'], ['stabil', 'Stabile treningssko', 'for deg som vil ha litt mer støtte'],
    ['tempo', 'Tempo- og platesko', 'til intervaller og raske økter'], ['konk', 'Konkurransesko', 'til løp og konkurranser'], ['terreng', 'Terrengsko', 'til sti, skog og fjell']];

  // Beste løpesko (etter pris per km)
  if (CLS.every(([k]) => cls[k].length >= 3)) {
    const top = CLS.map(([k]) => cls[k][0]);
    const main = `<div class="block"><h2>Kort fortalt</h2><ul class="plain">${CLS.map(([k, t], i) => `<li><b>${t}:</b> <a href="/sko/${top[i].m.slug}/">${esc(top[i].label)}</a>, ${kr(top[i].pk, 2)} kr/km.</li>`).join('')}</ul>
<p class="small">«Beste» betyr her lavest pris per kilometer: veiledende pris delt på hvor mange km skoen holder. Hvilken sko som er best for deg, avgjøres av passformen.</p></div>
${CLS.map(([k, t, d]) => `<div class="block"><h2>${t}</h2><p>De fem billigste per km ${d}.</p>${mTable(cls[k].slice(0, 5))}</div>`).join('\n')}
${note}
<div class="block"><h2>Hvorfor pris per km?</h2><p>En sko til 1 200 kr som holder 800 km, koster 1,50 kr per km. En sko til 900 kr som holder 400 km, koster 2,25 kr per km. Den dyreste skoen på hylla er altså ikke alltid den dyreste å løpe i. Derfor rangerer KmPris ${all.length} modeller etter hva de koster per kilometer, ikke bare etter prislappen.</p></div>`;
    guide('beste-lopesko', { title: `Beste løpesko ${YEAR}: billigst per km i hver klasse | KmPris`, name: 'Beste løpesko',
      desc: `Beste løpesko ${YEAR} etter pris per km: ${top[0].label} (trening), ${top[2].label} (tempo), ${top[3].label} (konkurranse) og ${top[4].label} (terreng).`,
      body: shell('Beste løpesko', `Beste løpesko ${YEAR}: billigst per kilometer`, `Vi har regnet ut hva ${all.length} løpesko koster per kilometer, fra veiledende pris og forventet levetid. Her er de fem billigste per km i hver klasse: trening, stabil, tempo, konkurranse og terreng.`, main, 'beste-lopesko') });
  }

  // Billige løpesko (laveste veiledende pris)
  {
    const byPrice = all.filter(x => !x.approx).sort((a, b) => a.min - b.min || a.pk - b.pk).slice(0, 15);
    const cheapKm = all.slice().sort((a, b) => a.pk - b.pk)[0];
    const main = `<div class="block"><h2>Kort fortalt</h2><ul class="plain">
<li>Lavest veiledende pris: <a href="/sko/${byPrice[0].m.slug}/">${esc(byPrice[0].label)}</a> til ${kr(byPrice[0].min, 0)} kr.</li>
<li>Billigst per kilometer av alle ${all.length} modellene: <a href="/sko/${cheapKm.m.slug}/">${esc(cheapKm.label)}</a>, ${kr(cheapKm.pk, 2)} kr/km.</li>
<li>Lav pris og lav pris per km er ikke alltid det samme. En billig sko som slites fort, kan koste mer per tur enn en dyrere sko som holder lenge.</li></ul></div>
<div class="block"><h2>De 15 rimeligste løpeskoene</h2><p>Sortert etter laveste veiledende pris, med pris per km ved siden av.</p>${mTable(byPrice, true)}${note}</div>
<div class="block"><h2>Slik får du løpesko billigere</h2><ul class="plain">
<li><b>Kjøp fjorårsmodellen.</b> Forskjellen mellom to versjoner er som regel liten, og den eldre går ofte ned i pris når den nye kommer.</li>
<li><b>Velg en vanlig treningssko.</b> Den tåler flest kilometer. Platesko og konkurransesko er laget for fart og koster mye mer per km.</li>
<li><b>Bruk skoen til det den er laget for.</b> Terrengsko på asfalt og konkurransesko på rolige turer slites fortere.</li>
<li><b>Hold telling.</b> Da ser du når skoen faktisk er slitt, og kaster den ikke for tidlig. <a href="/guide/levetid-lopesko/">Slik ser du at skoen er slitt</a>.</li></ul></div>`;
    guide('billige-lopesko', { title: 'Billige løpesko: de rimeligste, og billigst per km | KmPris', name: 'Billige løpesko',
      desc: `Billige løpesko: ${byPrice[0].label} har lavest veiledende pris (${kr(byPrice[0].min, 0)} kr). Se de 15 rimeligste og hvilke som koster minst per km.`,
      body: shell('Billige løpesko', 'Billige løpesko: de rimeligste, og billigst per km', 'Leter du etter billige løpesko? Her er de 15 modellene med lavest veiledende pris, og hva de faktisk koster per kilometer når du regner med hvor lenge de holder.', main, 'billige-lopesko') });
  }

  // Løpesko dame og herre (per kjønn, laveste pris per km i hver klasse)
  for (const [slug, G, word, crumb] of [['lopesko-dame', 'D', 'dame', 'Dame'], ['lopesko-herre', 'H', 'herre', 'Herre']]) {
    const rows = SHOES.filter(s => (s.g === G || s.g === 'U') && !s.nopris);
    const k5 = k => rows.filter(s => k === 'daglig' ? group(s.cat) === 'daglig' && s.cat !== 'stabil' : k === 'stabil' ? s.cat === 'stabil' : group(s.cat) === k)
      .sort((a, b) => perKm(a) - perKm(b)).slice(0, 5);
    const lists = CLS.map(([k]) => k5(k));
    if (lists.some(l => l.length < 3)) continue;
    const main = `<div class="block"><h2>Kort fortalt</h2><ul class="plain">${CLS.map(([k, t], i) => `<li><b>${t}:</b> <a href="/sko/${slugOf(lists[i][0])}/">${esc(lists[i][0].brand + ' ' + lists[i][0].name)}</a>, ${kr(perKm(lists[i][0]), 2)} kr/km.</li>`).join('')}</ul>
<p class="small">Prisene gjelder ${word}modellen, eller unisex der skoen bare selges slik. Herre- og damemodellen av samme sko kan ha ulik pris.</p></div>
${CLS.map(([k, t, d], i) => `<div class="block"><h2>${t} for ${word}</h2><p>De fem billigste per km ${d}.</p>${sTable(lists[i])}</div>`).join('\n')}
${note}
<div class="block"><h2>${crumb}modell eller herremodell?</h2><p>${G === 'D' ? 'Damemodeller er som regel litt smalere i hælen og har litt mykere demping, fordi de er laget for lettere løpere. Passer ikke damemodellen, er det helt greit å prøve herremodellen i tilsvarende størrelse, og omvendt.' : 'Herremodeller er som regel litt bredere og har litt fastere demping. Har du smal fot, kan damemodellen i tilsvarende størrelse passe bedre. Det er helt greit å velge den som passer.'}</p></div>`;
    guide(slug, { title: `Løpesko ${word}: billigst per km i hver klasse (${YEAR}) | KmPris`, name: `Løpesko ${word}`,
      desc: `Løpesko ${word} ${YEAR}: ${lists[0][0].brand} ${lists[0][0].name} er billigst per km blant treningsskoene (${kr(perKm(lists[0][0]), 2)} kr). Se topp 5 i hver klasse.`,
      body: shell(crumb, `Løpesko ${word}: billigst per kilometer`, `Her er løpeskoene for ${word} som koster minst per kilometer i hver klasse, regnet fra veiledende pris og forventet levetid. ${rows.length} ${word}- og unisexmodeller er med.`, main, slug) });
  }

  // Terrengsko og stabile løpesko (topp 10)
  for (const [slug, k, word, crumb, lede, tips] of [
    ['terrengsko', 'terreng', 'terrengsko', 'Terrengsko', 'Terrengsko slites på andre måter enn asfaltsko: stein, røtter og grus tar på yttersålen. Her er terrengskoene som koster minst per kilometer.',
      ['<b>Grep etter underlaget.</b> Dype knotter biter i gjørme og myk sti, men slites fort på asfalt og grus.', '<b>Stein og fjell krever mer beskyttelse.</b> En steinplate eller kraftigere overdel tåler mer.', '<b>Vinter?</b> Vanlige terrengsko er ikke piggsko. På is trenger du brodder eller sko med pigger.']],
    ['stabile-lopesko', 'stabil', 'stabile løpesko', 'Stabile løpesko', 'Stabile løpesko har fastere materiale eller bredere plattform som skal begrense at foten ruller innover. Her er de stabile treningsskoene som koster minst per kilometer.',
      ['<b>De fleste klarer seg med en nøytral sko.</b> Stabil sko er et alternativ hvis du har hatt vondt i knær eller legger.', '<b>Prøv i butikk.</b> Stabiliteten kjennes ulikt fra merke til merke.', '<b>Pris per km er omtrent som for nøytrale sko.</b> Stabile sko trenger ikke å være dyrere å løpe i.']]]) {
    const list = cls[k].slice(0, 10);
    if (list.length < 5) continue;
    const main = `<div class="block"><h2>Kort fortalt</h2><ul class="plain"><li><a href="/sko/${list[0].m.slug}/">${esc(list[0].label)}</a> er billigst per km: ${kr(list[0].pk, 2)} kr, regnet med ${list[0].km} km levetid.</li><li>Midten av alle ${cls[k].length} ${word} ligger på ${kr(cls[k][Math.floor(cls[k].length / 2)].pk, 2)} kr/km.</li></ul></div>
<div class="block"><h2>De 10 billigste ${word} per km</h2>${mTable(list)}${note}</div>
<div class="block"><h2>Tenk på dette</h2><ul class="plain">${tips.map(t => `<li>${t}</li>`).join('')}</ul></div>`;
    guide(slug, { title: `${crumb} ${YEAR}: 10 billigst per km | KmPris`, name: crumb,
      desc: `${crumb} ${YEAR}: ${list[0].label} er billigst per km (${kr(list[0].pk, 2)} kr). Se de 10 billigste ${word} per kilometer, med veiledende pris og levetid.`,
      body: shell(crumb, `${crumb}: billigst per kilometer`, lede, main, slug) });
  }
}

// --- 404-side (GitHub Pages viser /404.html for adresser som ikke finnes) ---
{
  const list = [...models.values()].map(m => ({ s: m.slug, l: m.brand + ' ' + m.name })).sort((a, b) => a.l.localeCompare(b.l, 'nb'));
  const body = `<main class="wrap"><div class="block"><h1>Fant ikke siden</h1>
<p class="lede" id="nf-msg">Adressen finnes ikke på KmPris. Kanskje skoen har fått ny versjon, eller den er tatt ut av rangeringen til vi har en bekreftet veiledende pris.</p>
<ul class="plain links" id="nf-hits"></ul>
<p><a href="/rangering/"><b>Se hele rangeringen</b></a> · <a href="/sammenlign/">Sammenlign sko</a> · <a href="/">Til forsiden</a></p></div></main>
<script>(function(){var M=${JSON.stringify(list).replace(/</g, '\\u003c')};
var p=location.pathname,m=p.match(/^\\/sammenlign\\/(.+?)-vs-(.+?)\\/?$/);
function hits(slug){var w=slug.split('-'),best=[];M.forEach(function(x){var n=0,xs=x.s.split('-');for(var i=0;i<w.length&&i<xs.length&&w[i]===xs[i];i++)n++;if(n>=2||(n>=1&&w.length===1))best.push([n,x]);});
best.sort(function(a,b){return b[0]-a[0];});return best.slice(0,6).map(function(b){return b[1];});}
if(m){var ok=[m[1],m[2]].filter(function(s){return M.some(function(x){return x.s===s;});});
if(ok.length===2){location.replace('/sammenlign/?sko='+ok.join(','));return;}}
var s=(p.match(/^\\/sko\\/([^\\/]+)/)||[])[1];if(!s)return;var h=hits(s),ul=document.getElementById('nf-hits');
if(h.length){document.getElementById('nf-msg').textContent='Denne skosiden finnes ikke lenger. Kanskje du leter etter en av disse:';
h.forEach(function(x){var li=document.createElement('li'),a=document.createElement('a');a.href='/sko/'+x.s+'/';a.textContent=x.l;li.appendChild(a);ul.appendChild(li);});}})();</script>`;
  const html = page({ title: 'Fant ikke siden | KmPris', desc: 'Siden finnes ikke på KmPris.', url: BASE + '/404.html', body })
    .replace(/<link rel="canonical"[^>]*>/, '<meta name="robots" content="noindex">');
  fs.writeFileSync(path.join(root, '404.html'), html);
}
// Håndskrevne sider i kilde/statisk/ (f.eks. testguidene og /guide/) kopieres inn etter at guide/ er bygget på nytt,
// slik at de ikke forsvinner ved neste bygg. Hver index.html kommer med i nettkartet.
(function copyStatic(dir, rel) {
  if (!fs.existsSync(dir)) return;
  for (const f of fs.readdirSync(dir).sort()) {
    const src = path.join(dir, f), r = rel ? rel + '/' + f : f;
    if (fs.statSync(src).isDirectory()) { copyStatic(src, r); continue; }
    fs.mkdirSync(path.dirname(path.join(root, r)), { recursive: true });
    fs.copyFileSync(src, path.join(root, r));
    if (f === 'index.html') urls.push(`${BASE}/${path.dirname(r) === '.' ? '' : path.dirname(r) + '/'}`);
  }
})(path.join(root, 'kilde', 'statisk'), '');
const today = new Date().toISOString().slice(0, 10);
fs.writeFileSync(path.join(root, 'sitemap.xml'), '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
  urls.map(u => `<url><loc>${u}</loc><lastmod>${today}</lastmod></url>`).join('\n') + '\n</urlset>\n');
fs.writeFileSync(path.join(root, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${BASE}/sitemap.xml\n`);
console.log(`${count} skosider bygget, sitemap med ${urls.length} adresser`);
