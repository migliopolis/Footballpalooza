/* Site traffic: counts page views with GoatCounter (goatcounter.com), no cookies, no personal data.
   The site is one page with # addresses (#now/column/..., #now/team/...), so each address is counted as its own page.
   Stays off until GC_CODE is set to the GoatCounter site code, and never counts views on localhost. */
(function () {
  const GC_CODE = 'footballpalooza';   // https://footballpalooza.goatcounter.com
  if (!GC_CODE || /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return;
  window.goatcounter = { no_onload: true };
  // the page a view is counted under: the # address, minus anything after a ?, or "/" for the front page
  const page = () => { const h = location.hash.slice(1).split('?')[0].replace(/\/+$/, ''); return '/' + (h || ''); };
  let last = null;
  function count() {
    const p = page();
    if (p === last || !window.goatcounter.count) return;
    last = p;
    window.goatcounter.count({ path: p, title: document.title });
  }
  const s = document.createElement('script');
  s.async = true;
  s.src = '//gc.zgo.at/count.js';
  s.dataset.goatcounter = `https://${GC_CODE}.goatcounter.com/count`;
  s.onload = count;
  document.head.appendChild(s);
  window.addEventListener('hashchange', count);
})();
