(() => {
  'use strict';

  const lookup = globalThis.AirlineLookup;
  const batchSize = 6;
  let config;
  let t;
  let enabled = false;
  let current;

  function syncTheme(panel) {
    const rgb = getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g);
    const dark = !rgb || rgb[3] === '0'
      ? matchMedia('(prefers-color-scheme: dark)').matches
      : rgb[0] * .299 + rgb[1] * .587 + rgb[2] * .114 < 128;
    panel.classList.toggle('ao-dark', dark);
  }

  function element(tag, name, text) {
    const node = document.createElement(tag);
    if (name) node.className = 'ao-' + name;
    if (text) node.textContent = text;
    return node;
  }

  function button(name, text, action) {
    const node = element('button', name, text);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }

  function icon(path) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const shape = document.createElementNS(svg.namespaceURI, 'path');
    shape.setAttribute('d', path);
    svg.append(shape);
    return svg;
  }

  function flightRow(flight, fare) {
    const link = element('a', fare ? 'flight' : 'manual');
    link.href = fare?.bookingUrl || lookup.openSearch?.(flight) || flight.bookingUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    // Use the verified booking URL in a new tab. Navigating the search away
    // discards all completed checks. Manual rows may only have a search URL.
    if (!fare?.bookingUrl) {
      link.addEventListener('click', event => {
        if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey &&
            lookup.openFlight?.(flight)) event.preventDefault();
      });
    }
    const times = element('span', 'pair');
    times.append(element('strong', '', flight.departure + ' – ' + flight.arrival),
      element('span', '', flight.airline));
    const route = element('span', 'pair');
    route.append(element('span', '', flight.route),
      element('span', '', [flight.duration, flight.stops].filter(Boolean).join(' · ')));
    const price = element('span', 'price');
    if (fare) {
      price.append(element('strong', '', fare.displayPrice),
        element('span', '', t('book', fare.seller)));
      if (fare.notice) price.append(element('span', '', fare.notice));
    } else {
      price.append(element('strong', '', t('manual')), element('span', '', t('unverified')));
    }
    link.append(times, route, price, icon('M7 17 18 6M7 6h11v11'));
    return link;
  }

  function mount(main, href, source) {
    const panel = element('section');
    panel.id = 'ao-panel';
    panel.translate = false;
    syncTheme(panel);
    panel.setAttribute('aria-label', t('fares'));
    const bar = element('div', 'bar');
    const badge = element('span', 'badge');
    badge.append(icon('m3 10 18-7-7 18-3-8-8-3Zm8 3L21 3'));
    const title = element('div', 'title');
    const hint = element('span', 'hint');
    title.append(element('strong', '', t('title')), hint);
    const toggle = button('switch', '', () => {
      enabled = !enabled;
      update();
    });
    toggle.setAttribute('role', 'switch');
    toggle.setAttribute('aria-label', t('title'));
    toggle.disabled = source.kind !== 'oneway';
    bar.append(badge, title, toggle);
    panel.append(bar);
    main.before(panel);

    let controller;
    function stop() {
      controller?.abort();
      controller = null;
      panel.querySelector('.ao-results')?.remove();
    }

    function update() {
      stop();
      const active = enabled && !toggle.disabled;
      toggle.setAttribute('aria-checked', String(active));
      panel.classList.remove('ao-active');
      if (!active) {
        hint.textContent = source.kind === 'oneway' ? t('intro') : t('oneway');
        return;
      }
      hint.textContent = t('active') + ' · ' + config.currency;
      controller = new AbortController();
      showResults(panel, controller.signal, href);
      panel.classList.add('ao-active');
    }
    update();
    return { main, panel, href, remove() { stop(); panel.remove(); } };
  }

  function showResults(panel, signal, href) {
    const results = element('div', 'results');
    const summary = element('div', 'summary');
    const status = element('span', 'status');
    status.setAttribute('role', 'status');
    const detail = element('span', 'detail');
    const slow = element('span', 'slow', t('slow'));
    slow.setAttribute('role', 'status');
    slow.hidden = true;
    let waitTimer;
    signal.addEventListener('abort', () => clearTimeout(waitTimer), {once:true});
    const progress = element('progress');
    progress.setAttribute('aria-label', t('checking'));
    const rows = element('div', 'list');
    const manual = element('div', 'unchecked');
    const manualRows = new Map();
    manual.append(element('div', 'manual-heading', t('pending')));
    manual.hidden = true;
    const footer = element('div', 'footer');
    const more = button('more', '', () => run(false));
    const retry = button('retry', t('retry'), () => run(true));
    summary.append(status, detail, slow);
    footer.append(more, retry);
    results.append(summary, progress, rows, manual, footer);
    panel.append(results);

    let flights;
    let checked = 0;
    let unavailable = 0;
    const failed = [];
    const matches = [];
    const stale = () => signal.aborted || href !== location.href || !panel.isConnected;

    function failedCheck(flight) {
      failed.push(flight);
      const row = flightRow(flight, null);
      manualRows.set(flight, row);
      manual.append(row);
    }

    function render(busy) {
      clearTimeout(waitTimer);
      slow.hidden = true;
      if (busy) waitTimer = setTimeout(() => {
        if (!stale()) slow.hidden = false;
      }, 10000);
      const count = matches.length;
      const remaining = flights.length - checked;
      progress.max = flights.length;
      progress.value = checked;
      progress.hidden = !busy;
      status.textContent = count ? t(count === 1 ? 'one' : 'count', count)
        : busy ? t('checking')
        : failed.length ? t('unknown') : t('none');
      const numbers = [t('progress', checked, flights.length)];
      if (unavailable) numbers.push(t('unavailable', unavailable));
      if (failed.length) numbers.push(t('failed', failed.length));
      detail.textContent = numbers.join(' · ');
      more.textContent = t('more', Math.min(remaining, batchSize));
      more.hidden = busy || remaining === 0;
      retry.hidden = busy || !failed.length;
      footer.hidden = more.hidden && retry.hidden;
      manual.hidden = !failed.length;
    }

    async function run(retrying) {
      if (stale()) return;
      if (!flights) {
        status.textContent = t('reading');
        detail.textContent = '';
        progress.hidden = footer.hidden = true;
        try {
          // Google can replace the original flights without changing the URL.
          const source = lookup.readSearch(document, href);
          const data = source.needsRefresh ? await lookup.freshSearch(signal) : source;
          if (stale()) return;
          if (data.kind !== 'oneway' || !data.flights.length) {
            throw new Error('No matching flights');
          }
          flights = data.flights;
          retrying = false;
        } catch {
          if (stale()) return;
          status.textContent = t('error');
          detail.textContent = t('restore');
          more.hidden = true;
          footer.hidden = retry.hidden = false;
          return;
        }
      }
      const queue = retrying ? failed.splice(0, batchSize) : flights.slice(checked, checked + batchSize);
      if (retrying) {
        checked -= queue.length;
        for (const flight of queue) {
          manualRows.get(flight)?.remove();
          manualRows.delete(flight);
        }
      }
      render(true);

      async function worker() {
        while (queue.length && !stale()) {
          const flight = queue.shift();
          try {
            const fare = await lookup.check(flight, signal, config);
            if (stale()) return;
            if (fare.status === 'found') {
              const row = flightRow(flight, fare);
              const next = matches.findIndex(item => item.price > fare.price);
              const index = next === -1 ? matches.length : next;
              rows.insertBefore(row, rows.children[index] || null);
              matches.splice(index, 0, fare);
            } else if (fare.status === 'unavailable') {
              unavailable++;
            } else {
              failedCheck(flight);
            }
          } catch {
            if (stale()) return;
            failedCheck(flight);
          }
          checked++;
          render(true);
          if (queue.length) await new Promise(resolve => setTimeout(resolve, 600));
        }
      }
      await Promise.all([worker(), worker()]);
      if (!stale()) render(false);
    }
    run(false);
  }

  // Booking pages load the offers asynchronously. Use the same rules as the
  // comparison list, and never touch the actual checkout buttons.
  function bookingBanner(main) {
    let banner = document.getElementById('ao-booking');
    const fare = main && lookup.isOneWayBooking?.(location.href)
      ? globalThis.AirlineSellers(document) : null;
    if (!fare) {
      banner?.remove();
      return;
    }
    if (!banner) {
      banner = element('aside');
      banner.id = 'ao-booking';
      banner.translate = false;
      banner.setAttribute('role', 'status');
    }
    const amount = fare.displayPrice?.includes(config.currency)
      ? fare.displayPrice : fare.displayPrice + ' ' + config.currency;
    const label = fare.status === 'found'
      ? [t('title'), t('quote', amount, fare.seller), fare.notice, t('booking')].filter(Boolean).join(' · ')
      : t('title') + ' · ' + t('none');
    if (banner.textContent !== label) banner.textContent = label;
    if (banner.nextElementSibling !== main) main.before(banner);
    syncTheme(banner);
  }

  // Google Flights replaces the results in place. Keep the original subtree
  // intact, and never let work from an old route update a subsequent search.
  function reconcile() {
    const href = location.href;
    const main = document.querySelector('main, [role="main"]');
    const next = FareLocale.settings(document);
    if (config?.currency !== next.currency || config?.locale !== next.locale) {
      current?.remove();
      current = null;
      config = next;
      t = FareLocale.text(config.lang);
    }
    if (!config.currency) {
      document.getElementById('ao-booking')?.remove();
      return;
    }
    bookingBanner(location.pathname === '/travel/flights/booking' ? main : null);
    if (current && current.href === href && current.main === main &&
        current.panel.nextElementSibling === main) return;
    current?.remove();
    current = null;
    if (!main || !location.pathname.startsWith('/travel/flights/search')) return;
    let source;
    try {
      source = lookup.readSearch(document, href);
    } catch {
      return;
    }
    if (source.kind !== 'other') current = mount(main, href, source);
  }

  let timer;
  function schedule() {
    if (!timer) timer = setTimeout(() => { timer = null; reconcile(); }, 300);
  }
  const observer = new MutationObserver(schedule);
  observer.observe(document.body, { childList: true, subtree: true, attributeFilter: ['aria-label'] });
  observer.observe(document.documentElement, { attributeFilter: ['lang'] });
  const updateTheme = () => { if (current) syncTheme(current.panel); };
  const themeObserver = new MutationObserver(updateTheme);
  for (const target of [document.documentElement, document.body]) {
    themeObserver.observe(target, { attributes: true, attributeFilter: ['class', 'style'] });
  }
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', updateTheme);
  window.addEventListener('popstate', schedule);
  window.addEventListener('pageshow', schedule);
  window.addEventListener('pagehide', () => { current?.remove(); current = null; });
  window.navigation?.addEventListener('currententrychange', schedule);
  reconcile();
})();
