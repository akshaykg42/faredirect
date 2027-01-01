// Isolated-world content script. Google's link and data formats are undocumented.
// Only decode JSON arrays, never run script from responses or insert response HTML.
(() => {
  "use strict";
  const base = "https://www.google.com/travel/flights/";
  const pad = n => String(n).padStart(2, "0");
  const date = parts => parts.map(pad).join("-");

  // Read the wire fields used by Google's tfs links, retaining unrelated
  // fields byte-for-byte so that cabin, travelers and filters stay intact.
  function fields(bytes) {
    const out = [];
    let i = 0;
    function read() {
      let value = 0;
      for (let p = 0; i < bytes.length && p < 70; p += 7) {
        const n = bytes.charCodeAt(i++);
        value += (n & 127) * 2 ** p;
        if (n < 128) return value;
      }
      throw Error("Truncated search");
    }
    while (i < bytes.length) {
      const start = i;
      const tag = read();
      let value;
      switch (tag % 8) {
        case 0: value = read(); break;
        case 1: i += 8; break;
        case 2: {
          const size = read();
          value = bytes.slice(i, i + size);
          i += size;
          break;
        }
        case 5: i += 4; break;
        default: throw Error("Invalid search");
      }
      if (i > bytes.length) throw Error("Invalid field size");
      out.push({ key: Math.floor(tag / 8), value, raw: bytes.slice(start, i) });
    }
    return out;
  }
  function varint(n) {
    return n < 128 ? String.fromCharCode(n) : String.fromCharCode(128 + (n % 128)) + varint(Math.floor(n / 128));
  }
  const field = (key, s) => varint(key * 8 + 2) + varint(s.length) + s;
  const encode = s => btoa(s).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  const decode = s => atob(s.replaceAll("-", "+").replaceAll("_", "/"));
  function oneWay(url) {
    const parts = fields(decode(url.searchParams.get("tfs")));
    const legs = parts.filter(f => f.key === 3);
    const trip = parts.find(f => f.key === 19);
    if (legs.length !== 1 || (trip && trip.value !== 2)) throw Error("Expected a one-way trip");
    return {parts, leg: fields(legs[0].value)};
  }

  function segmentsOf(leg) {
    const segments = leg[2].map(s => ({
      from: s[3], to: s[6], day: date(s[20]), code: s[22][0], number: s[22][1]
    }));
    if (!segments.length || !segments.every(s =>
      /^[A-Z]{3}$/.test(s.from) && /^[A-Z]{3}$/.test(s.to) &&
      /^\d{4}-\d{2}-\d{2}$/.test(s.day) && /^[A-Z0-9]{2}$/.test(s.code) &&
      /^\d{1,5}[A-Z]?$/.test(s.number))) throw Error("Missing flight details");
    return segments;
  }

  function* searchRows(doc) {
    const scripts = typeof doc === "string"
      ? Array.from(doc.matchAll(/<script\b[^>]*>(AF_initDataCallback\([\s\S]*?)<\/script>/gi), m => m[1])
      : Array.from(doc.scripts, n => n.textContent);
    for (const script of scripts) {
      if (!script.startsWith("AF_initDataCallback(")) continue;
      const match = script.match(/\bdata:\s*(\[[\s\S]*\]),\s*sideChannel:/);
      if (!match) continue;
      let data;
      try { data = JSON.parse(match[1]); } catch { continue; }
      for (const index of [2, 3]) {
        const rows = data[index]?.[0];
        if (Array.isArray(rows)) yield* rows;
      }
    }
  }
  function selection(seg) {
    return field(4, field(1, seg.from) + field(2, seg.day) + field(3, seg.to) +
      field(5, seg.code) + field(6, seg.number));
  }
  function booking(url, parts, leg, selectionBytes, token) {
    const selected = leg.map(f => f.raw + (f.key === 2 ? selectionBytes : "")).join("");
    const tfs = parts.map(f => f.key === 3 ? field(3, selected) : f.raw).join("");
    const link = new URL("booking", base);
    link.searchParams.set("tfs", encode(tfs));
    if (token) link.searchParams.set("tfu", encode(field(1, token) + field(2, "\x08\x00") + field(4, "")));
    for (const key of ["hl", "gl", "curr"]) {
      if (url.searchParams.has(key)) link.searchParams.set(key, url.searchParams.get(key));
    }
    return link.href;
  }
  function labels(locale, lang) {
    const time = new Intl.DateTimeFormat(locale, {hour:'numeric', minute:'2-digit', timeZone:'UTC'});
    const unit = name => new Intl.NumberFormat(locale, {style:'unit', unit:name, unitDisplay:'short'});
    const hours = unit('hour'), minutes = unit('minute');
    return {
      t: FareLocale.text(lang),
      time: ([h, m = 0]) => FareLocale.clean(time.format(Date.UTC(2000,0,1,h,m))),
      duration: n => [n >= 60 && hours.format(Math.floor(n / 60)), n % 60 && minutes.format(n % 60)].filter(Boolean).join(' ')
    };
  }
  function flightRecord(row, url, parts, leg, ui) {
    const summary = row[0];
    const segments = segmentsOf(summary);
    const id = segments.map(selection).join("");
    const elapsed = summary[9];
    const days = (Date.parse(date(summary[7])) - Date.parse(date(summary[4]))) / 86400000;
    if (!Number.isFinite(elapsed) || !Number.isFinite(days) ||
      segments[0].day !== leg.find(f => f.key === 2)?.value ||
      typeof summary[17] !== "string" || !/^[a-zA-Z0-9_-]+$/.test(summary[17])) throw Error("Unexpected search result");
    const n = segments.length - 1;
    const connections = segments.slice(1).map((next, i) => segments[i].to === next.from
      ? next.from : segments[i].to + " → " + next.from + " (" + ui.t('change') + ")");
    return {
      id: encode(id), rowId: summary[17], searchUrl: url.href,
      airline: summary[1].join(" · "),
      departure: ui.time(summary[5]),
      arrival: ui.time(summary[8]) + (days > 0 ? " +" + days : days < 0 ? " " + days : ""),
      route: summary[3] + " → " + summary[6],
      duration: ui.duration(elapsed),
      stops: !n ? ui.t('nonstop') : n === 1 ? ui.t('stop',connections[0]) : ui.t('stops',n,connections.join(', ')),
      bookingUrl: booking(url, parts, leg, id, row[1]?.[1])
    };
  }
  function readSearch(doc = document, href = location.href) {
    try {
      const url = new URL(href);
      const other = {kind:"other", flights:[]};
      if (url.origin + url.pathname !== base + "search") return other;
      const {parts, leg} = oneWay(url);
      if (leg.some(f => f.key === 4)) return other;
      // The switch only needs the trip type. Read the list when it is enabled.
      if (doc === null) return {kind:"oneway", flights:[]};
      const live = typeof doc !== "string";
      const known = new Map();
      const initial = live && [...doc.scripts].find(s => s.textContent.startsWith("var AF_initDataKeys"));
      if (!live || initial?.textContent.includes(url.searchParams.get("tfs"))) {
        const {locale, lang} = FareLocale.settings(live ? doc : href);
        const ui = labels(locale, lang);
        for (const row of searchRows(doc)) {
          if (!Array.isArray(row?.[0]?.[2])) continue;
          try {
            const flight = flightRecord(row, url, parts, leg, ui);
            known.set(flight.id, flight);
          } catch { /* Skip incomplete itineraries. */ }
        }
      }
      // Prefer Google's current order and late arrivals over the initial list.
      const rows = live ? liveRows(doc, href, known.values()) : [];
      const flights = rows.length ? rows.map(({node, ...row}) => row) : [...known.values()];
      return {kind:"oneway", flights};
    } catch {
      return {kind:"unsupported", flights:[]};
    }
  }
  async function freshSearch(signal) {
    const url = new URL(location.href);
    if (url.origin + url.pathname !== base + "search") throw Error("Search changed");
    const response = await fetch(url, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(30000)].filter(Boolean)), mode: "same-origin", redirect: "error"
    });
    if (!response.ok) throw Error("Could not refresh the flight list.");
    return readSearch(await response.text(), url.href);
  }
  // During in-page searches Google often replaces the list without updating
  // its serialized result set. Match the full visible itinerary, never price
  // or position. Skip indistinguishable rows.
  const rowSelector = '[data-id] > [role="link"][aria-label], [role="link"][aria-label*="Select flight"]';
  const localId = label => 'local ' + FareLocale.clean(label).replace(/^.*?\.\s+(?=\D)/, '');
  function translatedRow(node, label, href) {
    // Visible desktop rows have the same layout across languages. Match
    // the full accessible itinerary in the frame, even when prices move.
    const lines = node.parentElement.innerText.split('\n').map(FareLocale.clean).filter(Boolean);
    const route = lines.findIndex(l => /^[A-Z]{3}\s*[-–→]\s*[A-Z]{3}$/.test(l));
    if (route < 5 || !lines[route+1] || !/^\d{1,2}:\d{2}/.test(lines[0]) ||
        !/^\d{1,2}:\d{2}/.test(lines[2])) return null;
    // A self-transfer warning can appear between the arrival and the carrier.
    const airline = lines[route-2].split('एयरलाइन:')[0].trim();
    const warnings = lines.slice(3, route-2);
    return {
      id:localId(label), node, rowId:node.parentElement.dataset.id, searchUrl:href, bookingUrl:href,
      departure:lines[0], arrival:lines[2], airline, duration:lines[route-1],
      route:lines[route].replace(/\s*[-–→]\s*/, ' → '), stops:[lines[route+1], ...warnings].join(' · ')
    };
  }
  function liveRows(doc, href, known = []) {
    const byRow = new Map(Array.from(known, f => [f.rowId, f]));
    const rows = new Map();
    for (const node of doc.querySelectorAll(rowSelector)) {
      const rowId = node.parentElement.dataset.id;
      const saved = byRow.get(rowId);
      if (saved) {
        rows.set(saved.id, { ...saved, node });
        continue;
      }
      const label = node.getAttribute("aria-label").replace(/\s+/g, " ").trim();
      const m = label.match(/((Nonstop|\d+ stops?) flight with (.+?)\. Leaves .+? at (\d+:\d\d [AP]M) on .+? and arrives at .+? at (\d+:\d\d [AP]M) on .+?\. Total duration (.+?)\..*?) (?:\d+ carry-on|\d+ checked|Select flight)/i);
      if (!m) {
        const row = translatedRow(node, label, href);
        if (row) rows.set(row.id, rows.has(row.id) ? null : row);
        continue;
      }
      // Google repeats airport codes in accessible text. A carrier like JAL
      // can also appear twice before the actual DEL and SEA airport codes.
      const carriers = m[3].split(/, | and | · /);
      const airports = new Set(Array.from(node.parentElement.querySelectorAll("span,div"), el =>
        el.childElementCount ? "" : el.textContent.trim()).filter(t => /^[A-Z]{3}$/.test(t) && !carriers.includes(t)));
      const route = [...airports].slice(0, 2).join(" → ");
      const timeText = node.parentElement.textContent.replace(/\s+/g, " ");
      const offset = timeText.split(m[5])[1]?.match(/^\s*([+-]\d+)/)?.[1];
      const stops = m[2] + (/Transfer here from /i.test(m[1]) ? " · change airports" : "");
      const id = m[1] + " " + route;
      const entry = { id, route, stops, airline: m[3], departure: m[4],
        arrival: m[5] + (offset ? " " + offset : ""), duration: m[6], searchUrl: href, bookingUrl: href,
        rowId, node };
      if (entry.rowId && rows.get(id)?.rowId === entry.rowId) continue;
      rows.set(id, rows.has(id) ? null : entry);
    }
    return [...rows.values()].filter(Boolean);
  }
  function findRow(doc, flight) {
    if (flight.id.startsWith('local ')) {
      const matches = [...doc.querySelectorAll(rowSelector)].filter(node =>
        localId(node.getAttribute('aria-label')) === flight.id);
      return matches.length === 1 ? matches[0] : null;
    }
    if (flight.id.includes(" ")) return liveRows(doc, flight.searchUrl).find(r => r.id === flight.id)?.node;
    const fresh = readSearch(doc, doc.URL).flights.find(f => f.id === flight.id);
    if (!fresh) {
      const matches = liveRows(doc, flight.searchUrl).filter(r =>
        r.departure === flight.departure && r.arrival === flight.arrival &&
        r.airline === flight.airline && r.route === flight.route && r.duration === flight.duration);
      return matches.length === 1 ? matches[0].node : null;
    }
    return doc.querySelector('[data-id="' + fresh.rowId + '"] > [role="link"][aria-label]');
  }
  function openFlight(flight) {
    if (location.href !== flight.searchUrl) return false;
    const row = findRow(document, flight);
    if (!row) return false;
    row.click();
    return true;
  }
  function isOneWayBooking(href = location.href, expectedId, search, direct = true) {
    try {
      const url = new URL(href);
      if (url.origin + url.pathname !== base + "booking" || url.username || url.password ||
          url.searchParams.getAll("tfs").length !== 1) return false;
      const {parts, leg} = oneWay(url);
      const selected = leg.filter(f => f.key === 4).map(f => f.raw).join("");
      if (search && direct) {
        // Removing the selected segments must recover the original search,
        // including cabin, passengers and filters.
        const original = leg.filter(f => f.key !== 4).map(f => f.raw).join("");
        const trip = parts.map(f => f.key === 3 ? field(3, original) : f.raw).join("");
        if (trip !== decode(search.searchParams.get("tfs")) ||
            url.searchParams.get("gl") !== search.searchParams.get("gl")) return false;
      } else if (search) {
        // Google's selection step can change filters and omit the region.
        const context = list => list.filter(f => f.key === 8 || f.key === 9).map(f => f.raw).join("");
        if (context(parts) !== context(oneWay(search).parts)) return false;
        const region = url.searchParams.get("gl");
        if (region && search.searchParams.has("gl") && region !== search.searchParams.get("gl")) return false;
      }
      // Rows matched by visible text have no encoded segment ID.
      return !!selected && (!expectedId || expectedId.includes(" ") || encode(selected) === expectedId);
    } catch {
      return false;
    }
  }

  async function check(flight, signal, config) {
    signal?.throwIfAborted();
    const search = new URL(flight.searchUrl);
    if (search.origin + search.pathname !== base + "search" || search.username || search.password) {
      throw Error("Invalid search");
    }
    config ||= FareLocale.settings(document);
    // Text-only rows need Google's selection step. Never guess a booking URL.
    if (flight.bookingUrl && flight.id && !flight.id.includes(" ") &&
        isOneWayBooking(flight.bookingUrl, flight.id, search)) {
      try {
        return await lookup(flight, signal, config, search, true);
      } catch {
        // A stale link, redirect or failed load gets one normal search attempt.
        signal?.throwIfAborted();
      }
    }
    return lookup(flight, signal, config, search, false);
  }

  function lookup(flight, signal, config, search, direct) {
    return new Promise((resolve, reject) => {
      signal?.throwIfAborted();
      const url = new URL(direct ? flight.bookingUrl : search);
      url.searchParams.set("hl", config.locale);
      url.searchParams.set("curr", config.currency);
      const frame = document.createElement("iframe");
      frame.setAttribute("aria-hidden", "true");
      frame.tabIndex = -1;
      frame.style.cssText = "position:fixed;left:-2000px;top:0;width:1280px;height:800px;visibility:hidden;pointer-events:none";
      let selected = direct;
      let bookingStarted = false;
      let expandingFrom = -1;
      let lastOffers;
      let stableSince;
      let readySince;
      const abort = () => end(signal.reason || Error("Canceled"));
      const expire = () => end(Error("No booking data received"));
      function end(error, result) {
        clearInterval(poll);
        clearTimeout(timeout);
        signal?.removeEventListener("abort", abort);
        frame.remove();
        if (error) reject(error);
        else resolve(result);
      }
      function inspect() {
        try {
          const doc = frame.contentDocument;
          if (!doc) throw Error("Google Flights is unavailable.");
          if (doc.URL === "about:blank" || doc.readyState !== "complete") {
            lastOffers = null;
            return;
          }
          const page = doc.location.origin + doc.location.pathname;
          // Another tab may have changed the saved currency during this batch.
          const currency = FareLocale.displayedCurrency(doc) || new URL(doc.URL).searchParams.get("curr")?.toUpperCase();
          if (currency && currency !== config.currency) throw Error("Google Flights currency changed");
          if (page === base + "search") {
            if (direct) throw Error("Booking redirected to search");
            if (selected) return;
            if (!readySince) readySince = Date.now();
            if (Date.now() - readySince < 500) return;
            const row = findRow(doc, flight);
            if (!row) return;
            selected = true;
            row.click();
            return;
          }
          if (page !== base + "booking" || !selected) throw Error("Unexpected page");
          if (!isOneWayBooking(doc.URL, flight.id, search, direct)) throw Error("Itinerary changed");
          const text = doc.body.innerText;
          if (/Oops, something went wrong\./.test(text)) throw Error("Booking options failed");
          const {more, fare, count} = AirlineSellers(doc, config.currency);
          const main = doc.querySelector?.('main, [role=main]');
          const busy = /\bGetting prices\b/i.test(text) || main && (
            main.matches('[aria-busy=true]') || main.querySelector('[aria-busy=true]') ||
            main.querySelector('progress, [role=progressbar]')?.checkVisibility({opacityProperty:true,visibilityProperty:true}));
          // A direct URL can show Google's empty landing page. Keep the short
          // deadline until we see evidence of an actual booking loading.
          if (!bookingStarted && (!direct || count || more || busy)) {
            bookingStarted = true;
            clearTimeout(timeout);
            timeout = setTimeout(expire, 60000);
          }
          if (busy) {
            lastOffers = null;
            return;
          }
          if (more) {
            lastOffers = null;
            if (expandingFrom === -1) {
              expandingFrom = count;
              more.click();
            }
            return;
          }
          // The expand control may disappear before the new cards arrive.
          if (!count || count <= expandingFrom) {
            lastOffers = null;
            return;
          }
          // Wait for the set of online offers to stabilize after lazy loading.
          const offers = JSON.stringify([fare, count]);
          if (!fare || offers !== lastOffers) {
            lastOffers = offers;
            stableSince = Date.now();
          } else if (Date.now() - stableSince >= (fare.status === 'unavailable' ? 1800 : 600)) {
            end(null, { ...fare, bookingUrl: doc.URL });
            return;
          }
        } catch (error) { end(error); }
      }
      const poll = setInterval(inspect, 300);
      let timeout = setTimeout(expire, direct ? 12000 : 30000);
      signal?.addEventListener("abort", abort, { once: true });
      frame.src = url.href;
      document.body.append(frame);
    });
  }
  globalThis.AirlineLookup = {readSearch, freshSearch, check, openFlight, isOneWayBooking};
})();
