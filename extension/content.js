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

  function element(tag, name, ...children) {
    const node = document.createElement(tag);
    if (name) node.className = 'ao-' + name;
    node.append(...children);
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
    link.href = fare?.bookingUrl || flight.bookingUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    // Manual rows may only have a search URL.
    if (!fare?.bookingUrl) {
      link.addEventListener('click', event => {
        if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey &&
            lookup.openFlight?.(flight)) event.preventDefault();
      });
    }
    const times = element('span', 'pair', element('strong', '', flight.departure + ' – ' + flight.arrival),
      element('span', '', flight.airline));
    const route = element('span', 'pair', element('span', '', flight.route),
      element('span', '', [flight.duration, flight.stops].filter(Boolean).join(' · ')));
    const price = element('span', 'price', element('strong', '', fare ? fare.displayPrice : t('manual')),
      element('span', '', fare ? t('book', fare.seller) : t('unverified')));
    if (fare?.notice) price.append(element('span', '', fare.notice));
    link.append(times, route, price, icon('M7 17 18 6M7 6h11v11'));
    return link;
  }

  function mount(main, href, kind) {
    const panel = element('section');
    panel.id = 'ao-panel';
    panel.translate = false;
    syncTheme(panel);
    panel.setAttribute('aria-label', t('fares'));
    const badge = element('span', 'badge', icon('m3 10 18-7-7 18-3-8-8-3Zm8 3L21 3'));
    const hint = element('span', 'hint');
    const title = element('div', 'title', element('strong', '', t('title')), hint);
    const toggle = button('switch', '', () => {
      enabled = !enabled;
      update();
    });
    toggle.setAttribute('role', 'switch');
    toggle.setAttribute('aria-label', t('title'));
    toggle.disabled = kind !== 'oneway';
    panel.append(element('div', 'bar', badge, title, toggle));
    main.before(panel);

    let controller;
    function update() {
      controller?.abort();
      panel.querySelector('.ao-results')?.remove();
      const active = enabled && !toggle.disabled;
      toggle.setAttribute('aria-checked', String(active));
      panel.classList.remove('ao-active');
      if (!active) {
        hint.textContent = toggle.disabled ? t('oneway') : t('intro');
        return;
      }
      hint.textContent = t('active') + ' · ' + config.currency;
      controller = new AbortController();
      showResults(panel, controller.signal, href);
      panel.classList.add('ao-active');
    }
    update();
    return { main, panel, href, remove() { controller?.abort(); panel.remove(); } };
  }

  function showResults(panel, signal, href) {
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
    const manual = element('div', 'unchecked', element('div', 'manual-heading', t('pending')));
    manual.hidden = true;
    const more = button('more', '', () => run(false));
    const retry = button('retry', t('retry'), () => run(true));
    const footer = element('div', 'footer', more, retry);
    panel.append(element('div', 'results', element('div', 'summary', status, detail, slow),
      progress, rows, manual, footer));

    let flights;
    let unavailable = 0;
    const failed = [];
    const stale = () => signal.aborted || href !== location.href || !panel.isConnected;
    const checked = () => rows.childElementCount + unavailable + failed.length;

    function render(busy) {
      clearTimeout(waitTimer);
      slow.hidden = true;
      if (busy) waitTimer = setTimeout(() => {
        if (!stale()) slow.hidden = false;
      }, 10000);
      const count = rows.childElementCount;
      const done = checked();
      const remaining = flights.length - done;
      progress.max = flights.length;
      progress.value = done;
      progress.hidden = !busy;
      status.textContent = count ? t(count === 1 ? 'one' : 'count', count)
        : busy ? t('checking')
        : failed.length ? t('unknown') : t('none');
      const numbers = [t('progress', done, flights.length)];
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
          let data = lookup.readSearch(document, href);
          if (data.kind === 'oneway' && !data.flights.length) data = await lookup.freshSearch(signal);
          if (stale()) return;
          if (!data.flights.length) throw new Error('No matching flights');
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
      const start = checked();
      const queue = retrying ? failed.splice(0, batchSize).map(({flight, row}) => {
        row.remove();
        return flight;
      }) : flights.slice(start, start + batchSize);
      render(true);

      // If both slots stall, let one extra worker drain the queue. The slow
      // checks keep their original deadlines and can still return valid fares.
      let watchdog, extra;
      function watchProgress() {
        clearTimeout(watchdog);
        if (!extra && queue.length) watchdog = setTimeout(() => {
          if (!stale() && queue.length) extra = worker();
        }, 6000);
      }
      async function worker() {
        while (queue.length && !stale()) {
          const flight = queue.shift();
          const fare = await lookup.check(flight, signal, config).catch(() => null);
          if (stale()) return;
          if (fare?.status === 'unavailable') {
            unavailable++;
          } else if (fare?.status === 'found') {
            const row = flightRow(flight, fare);
            row.dataset.price = fare.price;
            const next = [...rows.children].find(el => Number(el.dataset.price) > fare.price);
            rows.insertBefore(row, next || null);
          } else {
            const row = flightRow(flight, null);
            failed.push({flight, row});
            manual.append(row);
          }
          render(true);
          watchProgress();
          if (queue.length) await new Promise(resolve => setTimeout(resolve, 600));
        }
      }
      const workers = [worker(), worker()];
      watchProgress();
      await Promise.all(workers);
      clearTimeout(watchdog);
      await extra;
      if (!stale()) render(false);
    }
    run(false);
  }

  function bookingBanner(main) {
    let banner = document.getElementById('ao-booking');
    const fare = main && lookup.isOneWayBooking?.(location.href) && AirlineSellers(document).fare;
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
    let label = t('title') + ' · ' + t('none');
    if (fare.status === 'found') {
      let price = fare.displayPrice;
      if (!price.includes(config.currency)) price += ' ' + config.currency;
      label = [t('title'), t('quote', price, fare.seller), fare.notice, t('booking')].filter(Boolean).join(' · ');
    }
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
    const changed = config?.currency !== next.currency || config?.locale !== next.locale;
    if (changed) {
      config = next;
      t = FareLocale.text(config.lang);
    }
    bookingBanner(config.currency && location.pathname === '/travel/flights/booking' && main);
    if (!changed && current && current.href === href && current.main === main &&
        current.panel.nextElementSibling === main) return;
    current?.remove();
    current = null;
    if (!config.currency || !main || location.pathname !== '/travel/flights/search') return;
    const {kind} = lookup.readSearch(null, href);
    if (kind !== 'other') current = mount(main, href, kind);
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
