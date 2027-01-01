// A valid price needs an online control, its matching seller heading, and
// an independent airline badge on the same card. An operating carrier is not a seller.
(() => {
  'use strict';
  const {clean, money, settings} = FareLocale;
  const compact = text => clean(text).replaceAll(' ', '').toLowerCase();
  const controls = 'button[aria-label], a[aria-label], [role=button][aria-label]';
  // Strip only a recognized point-of-sale notice, before parsing any equivalent
  // amount. Keep the notice on the offer so sorting can't detach it.
  const country = String.raw`[\p{Lu}\p{Lo}][\p{L}\p{M}’'&-]*(?: (?:de|da|do|of|the|[\p{Lu}\p{Lo}][\p{L}\p{M}’'&-]*)){0,7}`;
  const regional = (prefix, suffix = '') => new RegExp('\\. (' + prefix + country + suffix + ')\\.?$', 'u');
  const formats = {
    en: {
      badge: ['Airline'], heading: /Book with /i, action: /^(?:Continue to book with |Proceed to booking )/i,
      regional: regional('(?:Local price subject to |The local price is subject to |Local pricing is subject to )', ' regulations'),
      more: /^(?:\d+ )?(?:more|other) booking options?$/i,
      different: /continueanyway|notincluded:(?:business|first|premiumeconomy|economy)/,
      separate: /separatetickets|self-?transfer/,
      equivalent: / \(Equivalent to (?:\d[\d,.]* [^()]+|US\$\s*\d[\d,.]*) on (?:the )?([^()]+?)(?: website)?\)\.?$/i,
      offers: [
        /^Continue to book with (?:the airline )?(.+?) \(.+? for (.+)\)$/i,
        /^Continue to book with (?:the airline )?(.+?) for (.+)$/i,
        /^Proceed to booking with (.+?) \((?:Fee|Price): (.+?)\)(?: \(Equivalent to .+\))?$/i
      ]
    },
    es: {
      badge: ['Compañía aérea','Aerolínea'], heading: /Reservar con /i, action: /^Continuar para reservar /i,
      regional: regional('El precio local está sujeto a las normativas de '),
      more: /^(?:\d+ )?(?:más opciones de reserva|opciones de reserva más|opciones más de reserva)$/i,
      different: /continuardetodasformas|continuarigualmente|no(?:se)?inclu(?:ye|ido):/,
      separate: /billetes(?:por)?separado|trasladopor(tu|su)cuenta/,
      equivalent: / \(Equivale(?:nte)? a .+\)\.?$/i,
      offers: [
        /^Continuar para reservar con (.+?) \(.+? por (.+)\)$/i,
        /^Continuar para reservar con (?:la compañía aérea |la aerolínea )?(.+?) por (.+)$/i,
        /^Continuar para reservar por (.+?) con (.+)$/i
      ]
    },
    fr: {
      badge: ['Compagnie aérienne'], heading: /Réserver avec /i, action: /^(?:Continuez|Continuer) (?:la réservation|pour réserver)/i,
      regional: regional('Prix local dépendant de la réglementation du pays suivant ?: '),
      more: /^(?:\d+ )?(?:autres? options? de réservation|options? de réservation supplémentaires?|plus d.options de réservation)$/i,
      different: /continuerquandmême|poursuivrequandmême|noninclus:/,
      separate: /billetsséparés|transfertautonome|correspondanceautonome/,
      equivalent: / \(Équivalent à .+\)\.?$/i,
      offers: [
        /^(?:Continuez|Continuer) (?:la réservation|pour réserver) avec (?:la compagnie aérienne )?(.+?) à (.+)$/i,
        /^(?:Continuez|Continuer) (?:la réservation|pour réserver) à (.+?) avec (?:la compagnie aérienne )?(.+)$/i
      ]
    },
    de: {
      // Refund notes can also start with "Bei".
      badge: ['Fluggesellschaft','Airline'], heading: /Bei .{1,80}? buchen/i, action: /^Weiter,? um /i,
      regional: regional('Der Preis vor Ort unterliegt den Länderbestimmungen in '),
      more: /^(?:\d+ )?weitere Buchungsoption(?:en)?$/i,
      different: /trotzdemweiter|dennochfortfahren|nichtenthalten:/,
      separate: /separatetickets|getrenntetickets|eigenständig(?:er|es)umsteig|selbsttransfer/,
      equivalent: / \(Entspricht .+\)\.?$/i,
      offers: [/^Weiter,? um bei (?:der Fluggesellschaft )?(.+?) für (.+) zu buchen$/i]
    },
    pt: {
      badge: ['Companhia aérea','Empresa aérea'], heading: /Reserv(?:e|ar) com /i, action: /^Continue? para reservar /i,
      regional: regional('Preço local sujeito a regulamentos dos países: '),
      more: /^(?:mais \d+|ver mais|\d+ outras?) opções de reserva$/i,
      different: /continuarmesmoassim|continuaraindaassim|nãoinclu[íi]do:/,
      separate: /passagensseparadas|bilhetesseparados|transferênciaporcontaprópria/,
      equivalent: / \(Equivalente a.+\)\.?$/i,
      offers: [
        /^Continue? para reservar com (?:a companhia aérea |a |o )?(.+?) por (.+)$/i,
        // Google joins the fare family to "de", e.g. "Main Basede 39879".
        /^Continue? para reservar uma passagem [^()\d]{0,80}?de (.+?) \((.+)\)$/i
      ]
    },
    hi: {
      badge: ['एयरलाइन'], heading: / के साथ बुक करें/, action: /जारी रखें.*बुक करें/,
      regional: regional('स्थानीय किराया ', ' के नियमों के अनुसार है'),
      more: /^बुकिंग के \d+ और विकल्प$/,
      different: /फिरभीजारीरखें|शामिलनहीं/,
      separate: /अलग-अलगटिकट|सेल्फ़?ट्रांसफ़?र/,
      equivalent: / \(.+ के बराबर\)\.?$/,
      offers: [
        /^.+?क्लिक करके, (.+?) की फ़्लाइट में, .+? को (.+?) में बुक करें$/,
        /^.+?क्लिक करके, (.+?) की फ़्लाइट (.+?) में बुक करें$/,
        /^.+?क्लिक करके, (.+?) में (.+?) एयरलाइन की फ़्लाइट बुक करें$/
      ]
    }
  };
  function offer(raw, format, prices) {
    const notice = format.regional.exec(raw);
    const label = notice ? raw.slice(0, notice.index) : raw;
    const equivalent = format.equivalent.exec(label);
    const main = equivalent ? label.slice(0, equivalent.index) : label;
    for (const pattern of format.offers) {
      const match = pattern.exec(main);
      if (!match) continue;
      let [, name, amount] = match;
      // Some translations state the amount before the seller.
      if (prices.parse(name) !== null) [name, amount] = [amount, name];
      const price = prices.parse(amount.replace(/\.$/, ''));
      const seller = name.split(',')[0].trim().replace(/ airline$/i, '');
      if (!seller || !price) continue;
      return {seller, price, notice:notice?.[1], equivalentSeller:equivalent?.[1]};
    }
    return null;
  }

  // The lookup needs the count and best fare from the same set of controls.
  globalThis.AirlineSellers = function (doc, expectedCurrency) {
    const config = settings(doc, expectedCurrency);
    if (!config.currency || expectedCurrency && expectedCurrency !== config.currency) return {fare:null, count:0};
    const format = formats[config.lang];
    const more = [...doc.querySelectorAll('[aria-expanded="false"]')].find(el =>
      format.more.test(clean(el.getAttribute('aria-label') || el.textContent)));
    const buttons = [...doc.querySelectorAll(controls)].filter(b => format.action.test(clean(b.getAttribute('aria-label'))));
    const prices = money(config);
    const translated = doc.documentElement.classList.contains('translated-ltr') && config.lang === 'en';
    const t = FareLocale.text(config.lang);
    const badges = format.badge.map(compact);
    let parsed = false;
    let best = null;
    for (const button of buttons) {
      if (button.matches(':disabled,[aria-disabled=true]')) continue;
      const quote = offer(clean(button.getAttribute('aria-label')), format, prices);
      if (!quote) continue;
      const {price, notice} = quote;
      let {seller} = quote;
      let mismatch = format.different.test(compact(button.textContent));
      for (let card = button.parentElement; card && card !== doc.body; card = card.parentElement) {
        const text = clean(card.textContent);
        const flat = compact(text);
        // A cheaper cabin can share a seller heading with a matching fare.
        if (format.different.test(flat) && !buttons.some(b => b !== button && card.contains(b))) mismatch = true;
        const aria = [...card.querySelectorAll('[aria-label]')].map(el => clean(el.getAttribute('aria-label')));
        const headings = aria.filter(value => !format.action.test(value) &&
          (config.lang === 'hi' ? format.heading.test(value) : value.search(format.heading) === 0));
        if (!format.heading.test(text) && !headings.length) continue;
        if (headings.length > 1 || text.split(format.heading).length > 2) break;
        const labels = [...card.querySelectorAll('span,div,b,strong,h2,h3,h4,font'),
          ...[...card.childNodes].filter(node => node.nodeType === 3)].map(el => clean(el.textContent));
        // German fare names follow the seller without a comma.
        if (config.lang === 'de') {
          const title = [...headings, ...labels].find(v => /^Bei .+ buchen(?:Fluggesellschaft|Airline)?$/i.test(v));
          const name = title?.match(/^Bei (.+?) buchen/i)?.[1];
          if (name && seller.startsWith(name + ' ')) seller = name;
        }
        const names = (headings.length ? headings : labels).map(compact);
        let heading = compact(t('book', seller));
        const combined = value => badges.some(badge => value === heading + badge);
        const matches = () => names.some(value => value === heading || combined(value));
        // Chrome may add "Airlines" to a translated button but leave the
        // heading alone. Prefer the complete name if it actually matches.
        if (translated && notice && !matches() && seller.endsWith(' Airlines')) {
          seller = seller.slice(0, -' Airlines'.length);
          heading = compact(t('book', seller));
        }
        if (quote.equivalentSeller && compact(quote.equivalentSeller) !== compact(seller)) break;
        parsed = true;
        if (mismatch || format.separate.test(flat) || !matches()) break;
        const isBadge = value => badges.includes(compact(value));
        if (!names.some(combined) && !labels.some(isBadge) && !aria.some(isBadge) &&
            ![...card.querySelectorAll('img[alt]')].some(img => !img.getAttribute('aria-label') && isBadge(img.alt))) break;
        if (!best || price < best.price) {
          best = {status:'found', seller, price, displayPrice:prices.format(price)};
          if (notice) best.notice = notice;
        }
        break;
      }
    }
    // Google sometimes pre-renders collapsed cards. Their buttons enter the
    // layout only after expansion, even in an offscreen lookup frame.
    const count = buttons.filter(button => button.getClientRects().length).length;
    return {more, count, fare:best || (parsed ? {status:'unavailable'} : null)};
  };
})();
