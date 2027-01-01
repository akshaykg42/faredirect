// Google can keep a saved currency even when a shared link requests another.
(() => {
  'use strict';
  const currencies = new Set(Intl.supportedValuesOf('currency'));
  const languages = new Set(['en', 'es', 'fr', 'de', 'pt', 'hi']);
  const clean = text => (text || '').normalize('NFKC').replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim();
  function displayedCurrency(page) {
    for (const el of page?.querySelectorAll('footer button[aria-label], [role=contentinfo] button[aria-label]') || []) {
      const code = clean(el.getAttribute('aria-label')).match(/\b[A-Z]{3}\b/)?.[0];
      if (currencies.has(code)) return code;
    }
  }
  function settings(doc, fallback = 'USD') {
    const page = typeof doc === 'string' ? null : doc;
    const query = new URL(page ? page.URL : doc).searchParams;
    const tag = (page?.documentElement.lang || query.get('hl') || 'en').replaceAll('_', '-');
    let locale;
    try { locale = new Intl.Locale(tag); } catch { locale = new Intl.Locale('en'); }
    const lang = languages.has(locale.language) ? locale.language : 'en';
    const currency = displayedCurrency(page) || (query.get('curr') || fallback).toUpperCase();
    return {locale: locale.toString(), lang, currency: currencies.has(currency) ? currency : null};
  }

  const cache = new Map();
  function money({locale, currency}) {
    if (!currency) return null;
    const key = locale + '/' + currency;
    if (cache.has(key)) return cache.get(key);
    const fmt = options => new Intl.NumberFormat(locale, {style:'currency', currency, ...options});
    const standard = fmt({});
    const precision = standard.resolvedOptions().maximumFractionDigits;
    const display = fmt({minimumFractionDigits:0});
    const parts = new Intl.NumberFormat(locale).formatToParts(12345.6);
    const decimal = parts.find(p => p.type === 'decimal')?.value || '.';
    const group = clean(parts.find(p => p.type === 'group')?.value) || ' ';
    const normalize = text => clean(text).toLocaleLowerCase(locale).replace(/[.\s-]/g, '');
    const units = new Set([normalize(currency)]);
    for (const currencyDisplay of ['name', 'symbol', 'narrowSymbol']) {
      const nf = fmt({currencyDisplay, minimumFractionDigits:0});
      for (const n of [1, 2, 10]) {
        const token = nf.formatToParts(n).find(p => p.type === 'currency');
        if (token) units.add(normalize(token.value));
      }
    }
    // Google and Chromium use slightly different CLDR spellings.
    const aliases = {
      USD: ['US$', '$US', 'US dollar', 'US dollars', 'dólar estadounidense', 'dólares estadounidenses',
        'dólar americano', 'dólares americanos', 'dollar des États-Unis', 'dollars des États-Unis', 'यूएस डॉलर'],
      INR: ['Indian rupee', 'Indian rupees', 'भारतीय रुपया', 'भारतीय रुपये', 'भारतीय रुपए'],
      BRL: ['Brazilian real', 'Brazilian reals', 'Brazilian reais'],
      GBP: ['British pound', 'British pounds', 'pounds sterling'], JPY:['Japanese yen'], EUR:['euro','euros']
    };
    for (const unit of aliases[currency] || []) units.add(normalize(unit));
    const digits = new Intl.NumberFormat(locale, {useGrouping:false}).format(9876543210);
    function parse(value) {
      // One whole money expression only. Don't pick numbers out of arbitrary
      // text, baggage fees, or the secondary currency in parentheses.
      const text = clean(value).replace(/\p{Nd}/gu, d => digits.includes(d) ? String(9 - digits.indexOf(d)) : d);
      const m = /^([^\d]*?)(\d(?:[\d., '’]*\d)?)([^\d]*)$/.exec(text);
      if (!m || !units.has(normalize(m[1] + m[3])) || /^[−.+-]|[−+-]$/.test(text) ||
          /[−+-]$/.test(m[1].trim()) || (m[1].trim() && m[3].trim())) return null;
      const [whole, fraction, ...extra] = m[2].split(decimal);
      if (extra.length || (fraction !== undefined && (!/^\d+$/.test(fraction) || fraction.length > precision))) return null;
      const groups = whole.split(group);
      if (!groups.every(g => /^\d+$/.test(g))) return null;
      const integer = groups.join('');
      if (groups.length > 1) {
        const western = groups[0].length <= 3 && groups.slice(1).every(g => g.length === 3);
        const indian = (currency === 'INR' || locale.endsWith('-IN')) && groups[0].length <= 2 &&
          groups.at(-1).length === 3 && groups.slice(1, -1).every(g => g.length === 2);
        if (!western && !indian) return null;
      }
      const amount = Number(integer + (fraction ? '.' + fraction : ''));
      return amount > 0 && Number.isSafeInteger(Math.round(amount * 10 ** precision)) ? amount : null;
    }
    const result = {parse, format: n => (Number.isInteger(n) ? display : standard).format(n)};
    cache.set(key, result);
    return result;
  }

  globalThis.FareLocale = {settings, displayedCurrency, money, clean};
})();
