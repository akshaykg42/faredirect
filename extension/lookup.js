// Isolated-world content script. Google's link and data formats are undocumented.
// Only decode JSON arrays, never run script from responses or insert response HTML.
(() => {
  "use strict";
  const base = "https://www.google.com/travel/flights/";
  const unsupported = message => ({ kind: "unsupported", flights: [], message });
  const pad = n => String(n).padStart(2, "0");
  const date = parts => parts.map(pad).join("-");
  const clock = ([h, m = 0]) => (h % 12 || 12) + ":" + pad(m) + (h < 12 ? " AM" : " PM");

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

  function datasets(doc) {
    const scripts = typeof doc === "string"
      ? Array.from(doc.matchAll(/<script\b[^>]*>(AF_initDataCallback\([\s\S]*?)<\/script>/gi), m => m[1])
      : Array.from(doc.scripts, n => n.textContent);
    const data = [];
    for (const script of scripts) {
      if (!script.startsWith("AF_initDataCallback(")) continue;
      const match = script.match(/\bdata:\s*(\[[\s\S]*\]),\s*sideChannel:/);
      if (match) {
        try { data.push(JSON.parse(match[1])); } catch { /* ignore unrelated records */ }
      }
    }
    return data;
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
  function flightRecord(row, url, parts, leg) {
    const summary = row[0];
    const segments = segmentsOf(summary);
    const id = segments.map(selection).join("");
    const elapsed = summary[9];
    const days = (Date.parse(date(summary[7])) - Date.parse(date(summary[4]))) / 86400000;
    if (!Number.isFinite(elapsed) || !Number.isFinite(days) ||
      segments[0].day !== leg.find(f => f.key === 2)?.value ||
      !/^[a-zA-Z0-9_-]+$/.test(summary[17])) throw Error("Unexpected search result");
    const n = segments.length - 1;
    return {
      id: encode(id), rowId: summary[17], searchUrl: url.href,
      airline: summary[1].join(" · "),
      departure: clock(summary[5]),
      arrival: clock(summary[8]) + (days > 0 ? " +" + days : days < 0 ? " " + days : ""),
      route: summary[3] + " → " + summary[6],
      duration: [elapsed >= 60 && Math.floor(elapsed / 60) + " hr", elapsed % 60 && elapsed % 60 + " min"].filter(Boolean).join(" "),
      stops: n ? n + (n === 1 ? " stop" : " stops") + " via " + segments.slice(1).map(s => s.from).join(", ") : "Nonstop",
      bookingUrl: booking(url, parts, leg, id, row[1]?.[1])
    };
  }
  function readSearch(doc = document, href = location.href) {
    try {
      const url = new URL(href);
      if (url.origin + url.pathname !== base + "search") return { kind: "other", flights: [] };
      const tfs = url.searchParams.get("tfs");
      if (!tfs) return unsupported("Run a one-way flight search to get started.");
      const parts = fields(decode(tfs));
      const legs = parts.filter(f => f.key === 3);
      const trip = parts.find(f => f.key === 19);
      if (legs.length !== 1 || trip && trip.value !== 2) return unsupported("Choose a one-way trip to check airline prices.");
      const leg = fields(legs[0].value);
      if (leg.some(f => f.key === 4)) return { kind: "other", flights: [] };
      if (typeof doc !== "string") {
        const initial = Array.from(doc.scripts).find(s => s.textContent.startsWith("var AF_initDataKeys"));
        if (!initial?.textContent.includes(tfs)) {
          const flights = currentRows(doc, href);
          return { kind: "oneway", flights, needsRefresh: !flights.length };
        }
      }
      const flights = new Map();
      for (const data of datasets(doc)) {
        for (const index of [2, 3]) {
          const rows = data[index]?.[0];
          if (!Array.isArray(rows)) continue;
          for (const row of rows) {
            if (!Array.isArray(row?.[0]?.[2])) continue;
            try {
              const f = flightRecord(row, url, parts, leg);
              flights.set(f.id, f);
            } catch { /* Never guess the identity of an unsupported row. */ }
          }
        }
      }
      if (!flights.size && typeof doc !== "string") {
        const rows = currentRows(doc, href);
        return { kind: "oneway", flights: rows, needsRefresh: !rows.length };
      }
      return { kind: "oneway", flights: [...flights.values()] };
    } catch {
      return unsupported("Could not read this Google Flights search.");
    }
  }
  async function freshSearch(signal) {
    const url = new URL(location.href);
    if (url.origin + url.pathname !== base + "search") throw Error("Search changed");
    const rows = currentRows(document, url.href);
    if (rows.length) return {kind: "oneway", flights: rows};
    const response = await fetch(url, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(30000)].filter(Boolean)), mode: "same-origin", redirect: "error"
    });
    if (!response.ok) throw Error("Could not refresh the flight list.");
    return readSearch(await response.text(), url.href);
  }
  // During in-page searches Google often replaces the list without updating
  // its serialized result set. Match the full visible itinerary, never price
  // or position. Skip indistinguishable rows.
  function liveRows(doc, href) {
    const rows = new Map();
    for (const node of doc.querySelectorAll('[role="link"][aria-label*="Select flight"]')) {
      const label = node.getAttribute("aria-label").replace(/\s+/g, " ").trim();
      const m = label.match(/((Nonstop|\d+ stops?) flight with (.+?)\. Leaves .+? at (\d+:\d\d [AP]M) on .+? and arrives at .+? at (\d+:\d\d [AP]M) on .+?\. Total duration (.+?)\..*?) (?:\d+ carry-on|\d+ checked|Select flight)/i);
      if (!m) continue;
      const airports = Array.from(node.parentElement.querySelectorAll("span,div"), el =>
        el.childElementCount ? "" : el.textContent.trim()).filter(t => /^[A-Z]{3}$/.test(t));
      const route = airports.slice(0, 2).join(" → ");
      const id = m[1] + " " + route;
      const entry = { id, route, stops: m[2], airline: m[3], departure: m[4],
        arrival: m[5], duration: m[6], searchUrl: href, bookingUrl: href,
        rowId: node.parentElement.dataset.id, node };
      if (entry.rowId && rows.get(id)?.rowId === entry.rowId) continue;
      rows.set(id, rows.has(id) ? null : entry);
    }
    return [...rows.values()].filter(Boolean);
  }
  function currentRows(doc, href) {
    const rows = liveRows(doc, href);
    return rows.map(({ node, ...row }) => row);
  }
  function findRow(doc, flight) {
    if (flight.id.includes(" ")) return liveRows(doc, flight.searchUrl).find(r => r.id === flight.id)?.node;
    const fresh = readSearch(doc, doc.URL).flights.find(f => f.id === flight.id);
    if (!fresh) {
      const matches = liveRows(doc, flight.searchUrl).filter(r =>
        r.departure === flight.departure && r.arrival === flight.arrival.split(" +")[0] &&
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
  function selectionId(href) {
    const token = new URL(href).searchParams.get("tfs");
    const trip = fields(decode(token)).filter(f => f.key === 3);
    if (trip.length !== 1) return null;
    return encode(fields(trip[0].value).filter(f => f.key === 4).map(f => f.raw).join(""));
  }

  function check(flight, signal) {
    return new Promise((resolve, reject) => {
      signal?.throwIfAborted();
      const url = new URL(flight.searchUrl);
      if (url.origin + url.pathname !== base + "search") throw Error("Invalid search");
      url.searchParams.set("hl", "en");
      url.searchParams.set("curr", "USD");
      const frame = document.createElement("iframe");
      frame.setAttribute("aria-hidden", "true");
      frame.tabIndex = -1;
      frame.style.cssText = "position:fixed;left:-2000px;top:0;width:1280px;height:800px;visibility:hidden;pointer-events:none";
      let selected = false;
      let expanded = false;
      let lastOffers;
      let stableSince;
      let readySince;
      const abort = () => end(signal.reason || Error("Canceled"));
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
          if (doc.URL === "about:blank" || doc.readyState !== "complete") return;
          const page = doc.location.origin + doc.location.pathname;
          if (page === base + "search") {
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
          const id = selectionId(doc.URL);
          if (!id || !isOneWayBooking(doc.URL) || (!flight.id.includes(" ") && flight.id !== id)) throw Error("Itinerary changed");
          const more = Array.from(doc.querySelectorAll('[aria-expanded="false"]')).find(el =>
            /^(?:\d+ )?more booking options?$/i.test((el.getAttribute("aria-label") || el.textContent).trim()));
          if (more) {
            lastOffers = null;
            if (!expanded) more.click();
            expanded = true;
            return;
          }
          const result = globalThis.AirlineSellers(doc);
          // Wait for the set of online offers to stabilize after lazy loading.
          const offers = JSON.stringify([result, doc.querySelectorAll('[aria-label^="Continue to book with"]').length]);
          if (!result || offers !== lastOffers) {
            lastOffers = offers;
            stableSince = Date.now();
          } else if (Date.now() - stableSince >= 600) {
            end(null, { ...result, bookingUrl: doc.URL });
            return;
          }
          if (/Oops, something went wrong\./.test(doc.body.innerText)) throw Error("Booking options failed");
        } catch (error) { end(error); }
      }
      const poll = setInterval(inspect, 300);
      const timeout = setTimeout(() => end(Error("No booking data received")), 30000);
      signal?.addEventListener("abort", abort, { once: true });
      frame.src = url.href;
      document.body.append(frame);
    });
  }
  function isOneWayBooking(href = location.href) {
    try {
      const url = new URL(href);
      const trip = fields(decode(url.searchParams.get("tfs"))).find(f => f.key === 19);
      return url.origin + url.pathname === base + "booking" && (!trip || trip.value === 2) && !!selectionId(href);
    } catch {
      return false;
    }
  }
  globalThis.AirlineLookup = { readSearch, freshSearch, check, openFlight, isOneWayBooking, openSearch: f => f.bookingUrl };
})();
