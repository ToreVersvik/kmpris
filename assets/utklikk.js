/* KmPris: teller klikk på lenker ut til butikker og merker som anonyme hendelser i GoatCounter.
   Sender bare sidens sti og domenet lenken går til, for eksempel «ut/outnorth.no/sko/nike-pegasus-41/».
   Ingen informasjonskapsler, ingen søkeparametre og ingenting fra Min skopark. Se personvernsiden. */
(function () {
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a || !/^https?:$/.test(a.protocol)) return;
    var host = a.hostname.replace(/^www\./, '');
    if (!host || host === location.hostname.replace(/^www\./, '') || host === 'kmpris.no') return;
    if (/(^|\s)me(\s|$)/.test(a.getAttribute('rel') || '')) return; // KmPris' egne profiler (Facebook, X)
    var side = location.pathname;
    if (side === '/' && /^#[A-Za-z0-9_-]+$/.test(location.hash)) side += location.hash; // forsidens ruter, f.eks. /#kjop
    var gc = window.goatcounter;
    if (gc && typeof gc.count === 'function') gc.count({ path: 'ut/' + host + side, title: host, event: true });
  }, true);
})();
