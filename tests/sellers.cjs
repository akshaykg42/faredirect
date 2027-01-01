// Reproduce the accessible text observed in Google Flights booking flows with
// synthetic cards. These are contract tests, not real airline inventory.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const agency = '<div>Book with Priceline<button aria-label="Continue to book with Priceline for 90 US dollars">Continue</button></div>';
const airline = `<div>
  <div>Book with Frontier<span>Airline</span></div>
  <div>Bundle<button aria-label="Continue to book with Frontier, Economy Bundle for 180 US dollars">Continue</button></div>
  <div>Basic<button aria-label="Continue to book with Frontier, Basic Fare for 100 US dollars">Continue</button></div>
</div>`;
const expected = { status: 'found', seller: 'Frontier', price: 100, displayPrice: '$100' };

async function bookingPage(t) {
  const executablePath = process.env.CHROMIUM_PATH ||
    ['/usr/lib/chromium/chromium', '/usr/bin/chromium'].find(file => fs.existsSync(file));
  const browser = await chromium.launch({executablePath});
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(3000);
  await page.route('**/*', route => route.fulfill({contentType: 'text/html', body:'<main></main>'}));
  await page.goto('https://www.google.com/travel/flights/booking?trip=oneway');
  const load = file => page.addScriptTag({path:path.join(__dirname, '../extension', file)});
  await load('locale.js');
  await load('messages.js');
  await load('sellers.js');
  const parse = markup => page.evaluate(html => {
    document.querySelector('main').innerHTML = html;
    return AirlineSellers(document).fare;
  }, markup);
  return { page, load, parse };
}

test('USD booking cards and booking banner', async t => {
  const { page, load, parse } = await bookingPage(t);
  assert.deepEqual(await parse(agency + airline), expected);
  assert.deepEqual(await parse(airline + agency), expected);
  assert.deepEqual(await parse(airline.replace('<span>Airline</span>', '<span aria-label="Airline"></span>')), expected);
  assert.deepEqual(await parse(airline.replace('<span>Airline</span>', '<img alt="Airline">')), expected);
  assert.deepEqual(await parse(airline.replace('<span>Airline</span>', '<img aria-label="Agency" alt="Airline">')), {status:'unavailable'});
  assert.deepEqual(await parse(airline.replace('>Airline<','>\u2066Airline\u2069<')), expected);
  assert.deepEqual(await parse(airline.replace('Book with Frontier<span>Airline</span>', '<div aria-label="Book with Frontier Airline"></div>')), expected);
  assert.deepEqual(await parse(airline.replace('>Airline<','>Airline deals<')), { status:'unavailable' });
  assert.deepEqual(await parse(agency), { status:'unavailable' });
  assert.deepEqual(await parse(airline.replace('>Airline<','>Agency<')), { status:'unavailable' });
  assert.deepEqual(await parse(airline.replace('Bundle<button','Separate tickets<button')), { status:'unavailable' });
  assert.deepEqual(await parse(airline.replace('100 US dollars','1,100 US dollars')), {...expected, price:180, displayPrice:'$180'});
  assert.equal(await parse(airline.replaceAll('US dollars','Canadian dollars')), null);
  assert.equal(await parse('Booking options loading'), null);
  await page.evaluate(() => {
    globalThis.AirlineLookup = { isOneWayBooking: url => url.endsWith('trip=oneway') };
  });
  await load('content.js');
  await parse(agency + airline);
  const banner = page.locator('#ao-booking');
  assert.match(await banner.innerText(), /\$100 USD with Frontier/);
  assert.ok(await page.locator('main').isVisible());
  await page.evaluate(() => { history.pushState({}, '', '?trip=round'); document.body.append(' '); });
  await banner.waitFor({state:'detached'});
});

test('Delhi to Seattle: the primary USD fare wins over its INR equivalent and nearby agencies', async t => {
  const { parse } = await bookingPage(t);
  const jal = `<div><div>Book with JAL<div>Airline</div></div>
    <div>$4,261<span aria-label="Equivalent to 398936 Indian rupees on JAL">₹398,936</span></div>
    <button aria-label="Continue to book with JAL airline for 4261 US dollars (Equivalent to 398936 Indian rupees on JAL)">Continue</button>
    <button>View options</button></div>`;
  const agent = `<div>Book with Booking.com
    <button aria-label="Continue to book with Booking.com for 4157 US dollars">Continue</button></div>`;
  const fare = { status:'found', seller:'JAL', price:4261, displayPrice:'$4,261' };
  assert.deepEqual(await parse(jal + agent), fare);
  assert.deepEqual(await parse(agent + jal.replace('4261 US', '4,261 US').replaceAll('398936 Indian', '398,936 Indian')), fare);
  assert.deepEqual(await parse(jal.replace(' (Equivalent to 398936 Indian rupees on JAL)', '')), fare);
  assert.deepEqual(await parse(jal.replaceAll('JAL', 'British Airways').replace('4261 US', '4,786.50 US')),
    { status:'found', seller:'British Airways', price:4786.5, displayPrice:'$4,786.50' });
  for (const invalid of [
    jal.replace('<div>Airline</div>', ''),
    jal.replace('Book with JAL', 'Book with JAL Travel'),
    jal.replace('on JAL)', 'on Another Seller)'),
    jal.replace('4261 US dollars', '4261 Canadian dollars'),
    jal.replace('4261 US dollars', '398936 Indian rupees').replace('398936 Indian rupees on JAL)', '4261 US dollars on JAL)'),
    jal.replace('on JAL)', 'on JAL) per month'),
    jal.replace('>Continue<', '>Continue anyway<'),
    jal.replace('<button aria-label', '<button disabled aria-label'),
    jal.replace('View options', 'Separate tickets')
  ]) assert.deepEqual(await parse(agent + invalid), {status:'unavailable'});
});

test('a lower fare marked as a mismatch does not displace the matching business fare', async t => {
  const { parse } = await bookingPage(t);
  const option = (name, total, note, action) => `<div><h3>${name}</h3><div>${note}
    <button aria-label="Continue to book with Turkish Airlines, ${name} for ${total} US dollars">${action}</button>
    </div></div>`;
  const card = options => `<div><div>Book with Turkish Airlines<div>Airline</div></div>${options}</div>`;
  const wrong = option('Primefly',1507,'Not included: Business','Continue anyway');
  const business = option('Business Fly',3815,'Cheapest option matching your search','Continue');
  const prime = option('Business Prime',4294,'','Continue');
  const fare = {status:'found', seller:'Turkish Airlines', price:3815, displayPrice:'$3,815'};
  assert.deepEqual(await parse(card(wrong + business + prime)), fare);
  assert.deepEqual(await parse(card(wrong.replace('Continue anyway', 'Continue') + prime + business)), fare);
  assert.deepEqual(await parse(card(wrong.replace('Not included: Business',''))), {status:'unavailable'});
  assert.deepEqual(await parse(card(business + wrong)), fare);
});

test('LATAM regional quotes retain the notice for the selected point of sale', async t => {
  const { parse } = await bookingPage(t);
  const card = (country, quote) => `<div><div>Book with LATAM<div>Airline</div></div>
    <div>Local price subject to ${country} regulations</div>
    <button aria-label="Continue to book with LATAM airline for ${quote}. Local price subject to ${country} regulations">Continue</button></div>`;
  const brazil = card('Brazil', '51 US dollars (Equivalent to 285 Brazilian reals on LATAM)');
  const us = card('United States', '55 US dollars');
  const cheaper = '<div>Book with kiss&amp;fly<button aria-label="Continue to book with kiss&amp;fly for 46 US dollars">Continue</button></div>';
  const fare = {status:'found', seller:'LATAM', price:51, displayPrice:'$51', notice:'Local price subject to Brazil regulations'};
  assert.deepEqual(await parse(cheaper + us + brazil), fare);
  assert.deepEqual(await parse(brazil + us + cheaper), fare);
  assert.deepEqual(await parse(us), {...fare, price:55, displayPrice:'$55', notice:'Local price subject to United States regulations'});
  assert.deepEqual(await parse(cheaper + brazil.replace('>Continue<', '>Self transfer<')), {status:'unavailable'});
  assert.deepEqual(await parse(cheaper + brazil.replace('regulations"', 'regulations per month"')), {status:'unavailable'});
});

test('LA 3698 in BRL: localized restrictions stay with the cheapest airline offer', async t => {
  const {page, parse} = await bookingPage(t);
  const cases = [
    ['pt-BR', 'Moeda BRL', 'Reserve com a LATAM', 'Companhia aérea',
      'Continue para reservar com a companhia aérea LATAM por 236 Reais brasileiros',
      'Preço local sujeito a regulamentos dos países: Brasil',
      'Continue para reservar com a companhia aérea LATAM por 260 Reais brasileiros (Equivalente ao preço de 46 Dólares americanos com o parceiro LATAM)',
      'Preço local sujeito a regulamentos dos países: Estados Unidos'],
    ['de', 'Währung BRL', 'Bei LATAM buchen', 'Fluggesellschaft',
      'Weiter, um bei der Fluggesellschaft LATAM für 236 Brasilianische Real zu buchen',
      'Der Preis vor Ort unterliegt den Länderbestimmungen in Brasilien',
      'Weiter, um bei der Fluggesellschaft LATAM für 260 Brasilianische Real zu buchen (Entspricht 46 US-Dollar bei LATAM)',
      'Der Preis vor Ort unterliegt den Länderbestimmungen in Vereinigte Staaten'],
    ['fr', 'Devise BRL', 'Réserver avec LATAM', 'Compagnie aérienne',
      'Continuez la réservation à 236 réals brésiliens avec la compagnie aérienne LATAM',
      'Prix local dépendant de la réglementation du pays suivant : Brésil',
      'Continuez la réservation à 260 réals brésiliens avec la compagnie aérienne LATAM (Équivalent à 46 dollars des États-Unis avec LATAM)',
      'Prix local dépendant de la réglementation du pays suivant : États-Unis'],
    ['es', 'Moneda BRL', 'Reservar con LATAM', 'Compañía aérea',
      'Continuar para reservar con la compañía aérea LATAM por 236 reales brasileños',
      'El precio local está sujeto a las normativas de Brasil',
      'Continuar para reservar con la compañía aérea LATAM por 260 reales brasileños (Equivale a 46 dólares estadounidenses en el sitio web de LATAM)',
      'El precio local está sujeto a las normativas de Estados Unidos'],
    ['hi', 'मुद्रा BRL', 'LATAM के साथ बुक करें', 'एयरलाइन',
      "'जारी रखें' पर क्लिक करके, 236 ब्राज़ीली रियाल में LATAM एयरलाइन की फ़्लाइट बुक करें",
      'स्थानीय किराया ब्राज़ील के नियमों के अनुसार है',
      "'जारी रखें' पर क्लिक करके, 260 ब्राज़ीली रियाल में LATAM एयरलाइन की फ़्लाइट बुक करें (LATAM पर 46 यूएस डॉलर के बराबर)",
      'स्थानीय किराया संयुक्त राज्य के नियमों के अनुसार है'],
    ['en', 'BRL currency', 'Book with LATAM', 'Airline',
      'Continue to book with LATAM Airlines for 236 Brazilian reais',
      'The local price is subject to Brazilian regulations.',
      'Continue to book with LATAM Airlines for 260 Brazilian reais (equivalent to US$46 on the LATAM website)',
      'Local pricing is subject to US regulations.']
  ];
  for (const [lang, field, heading, badge, lower, brazil, higher, us] of cases) {
    await page.evaluate(lang => {
      document.documentElement.lang = lang;
      document.documentElement.className = lang === 'en' ? 'translated-ltr' : '';
      history.replaceState({}, '', '?curr=USD');
    }, lang);
    const footer = `<footer><button aria-label="${field}"></button></footer>`;
    const card = (label, notice) => `<div><div>${heading}<span>${badge}</span></div>
      <div>${notice}</div><button aria-label="${label}. ${notice}">Continue</button></div>`;
    const agency = card(lower.replace('236', '224'), brazil).replaceAll('LATAM', 'kiss&amp;fly').replace(`<span>${badge}</span>`, '');
    const local = card(lower, brazil);
    const foreign = card(higher, us);
    if (lang === 'en') {
      const fullName = local.replace('Book with LATAM', 'Book with LATAM Airlines');
      assert.equal((await parse(fullName+footer))?.seller, 'LATAM Airlines');
      assert.notEqual((await parse(foreign.replace('the LATAM website','the Other website')+footer))?.status, 'found');
    }
    for (const [cards, price, notice] of [[agency+foreign+local,236,brazil],[foreign+agency,260,us]]) {
      const fare = await parse(cards + footer);
      assert.equal(fare?.seller, 'LATAM', lang);
      assert.equal(fare.price, price, lang);
      assert.equal(fare.notice, notice.replace(/\.$/, ''), lang);
    }
    for (const invalid of [local.replace(heading, heading+' Travel'),local.replace('">Continue', ' + 25 BRL">Continue'),
      local.replace(`<span>${badge}</span>`, ''), local.replace('236','0')]) {
      assert.notEqual((await parse(agency+invalid+footer))?.status, 'found', lang);
    }
  }
});

test('JetBlue fare families use the airline badge on the enclosing card', async t => {
  const {page, parse} = await bookingPage(t);
  const cases = [
    ['de', 'EUR', 'Bei JetBlue buchen', 'Fluggesellschaft', 404,
      'Weiter, um bei JetBlue Main Base für 404 Euro zu buchen',
      'Bei nicht erstattungsfähigen Preisoptionen wird unter Umständen eine Erstattung der erhobenen Steuern gewährt.'],
    ['pt-BR', 'INR', 'Reserve com a JetBlue', 'Companhia aérea', 39879,
      'Continue para reservar uma passagem Main Basede 39879 Rupias indianas (JetBlue)'],
    ['hi', 'INR', 'JetBlue के साथ बुक करें', 'एयरलाइन', 39879,
      "'जारी रखें' पर क्लिक करके, JetBlue की फ़्लाइट में, Main Base को 39879 भारतीय रुपए में बुक करें"],
    ['fr', 'INR', 'Réserver avec JetBlue', 'Compagnie aérienne', 39879,
      'Continuez la réservation avec JetBlue, Main Base à 39879 roupies indiennes'],
    ['es', 'USD', 'Reservar con JetBlue', 'Compañía aérea', 426,
      'Continuar para reservar con JetBlue (Main Base por 426 dólares estadounidenses)']
  ];
  for (const [lang, currency, heading, badge, price, label, note = ''] of cases) {
    await page.evaluate(lang => { document.documentElement.lang = lang; }, lang);
    const option = (title, value) => `<div><h3>${title}</h3><button aria-label="${label
      .replace('Main Base', title).replace(price, value)}">Continue</button></div>`;
    const card = `<div><div>${heading}<span>${badge}</span></div>
      <div>${option('Main',price+60)}${option('Main Base',price)}<div>${note}</div></div></div>`;
    const agency = card.replaceAll('JetBlue','Opodo').replace(price,price-18).replace(`<span>${badge}</span>`, '');
    const footer = `<footer><button aria-label="Currency ${currency}"></button></footer>`;
    const result = await parse(card+agency+footer);
    assert.equal(result?.seller, 'JetBlue', lang);
    assert.equal(result.price, price, lang);
    assert.notEqual((await parse(agency+footer))?.status, 'found', lang);
    assert.notEqual((await parse(card.replace(heading, heading+' Travel')+footer))?.status, 'found', lang);
  }
});

test('local seller names, badges, primary amounts and decimal separators', async t => {
  const {page, parse} = await bookingPage(t);
  const cases = [
    ['es', 'EUR', 'Moneda', 'Finnair', 'Reservar con Finnair', 'Compañía aérea',
      'Continuar para reservar con la compañía aérea Finnair por 1.403,50 euros', 1403.5],
    ['es', 'USD', 'Moneda', 'American', 'Reservar con American', 'Compañía aérea',
      'Continuar para reservar con American (Basic Economy por 436 dólares estadounidenses)', 436],
    ['fr', 'USD', 'Devise', 'Finnair', 'Réserver avec Finnair', 'Compagnie aérienne',
      'Continuez la réservation à 428 dollars des États-Unis avec la compagnie aérienne Finnair (Équivalent à 403 euros avec Finnair)', 428],
    ['fr', 'EUR', 'Devise', 'American', 'Réserver avec American', 'Compagnie aérienne',
      'Continuez la réservation avec American, Basic Economy à 1\u202f245,60 euros', 1245.6],
    ['fr', 'EUR', 'Devise', 'Scoot', 'Réserver avec Scoot', 'Compagnie aérienne',
      'Continuez la réservation à 72 euros avec la compagnie aérienne Scoot (Équivalent à 2580 bahts thaïlandais avec Scoot)', 72],
    ['de', 'USD', 'Währung', 'Finnair', 'Bei Finnair buchen', 'Fluggesellschaft',
      'Weiter, um bei der Fluggesellschaft Finnair für 428 US-Dollar zu buchen (Entspricht 403 Euro bei Finnair)', 428],
    ['de', 'EUR', 'Währung', 'American', 'Bei American buchen', 'Fluggesellschaft',
      'Weiter, um bei American Basic Economy für 1.204,80 Euro zu buchen', 1204.8],
    ['pt-BR', 'BRL', 'Moeda', 'LATAM', 'Reserve com a LATAM', 'Companhia aérea',
      'Continue para reservar com a companhia aérea LATAM por 285 Reais brasileiros', 285],
    ['pt-BR', 'USD', 'Moeda', 'Gol', 'Reserve com a Gol', 'Companhia aérea',
      'Continue para reservar com a companhia aérea Gol por 50 Dólares americanos (Equivalente ao preço de 279 Reais brasileiros com o parceiro Gol)', 50],
    ['hi', 'USD', 'मुद्रा', 'Scoot', 'Scoot के साथ बुक करें', 'एयरलाइन',
      "'जारी रखें' पर क्लिक करके, 88 यूएस डॉलर में Scoot एयरलाइन की फ़्लाइट बुक करें (Scoot पर 2980 थाई बहत के बराबर)", 88],
    ['hi', 'INR', 'मुद्रा', 'JAL', 'JAL के साथ बुक करें', 'एयरलाइन',
      "'जारी रखें' पर क्लिक करके, 3,98,936 भारतीय रुपए में JAL एयरलाइन की फ़्लाइट बुक करें", 398936],
    ['hi', 'INR', 'मुद्रा', 'Scoot', 'Scoot के साथ बुक करें', 'एयरलाइन',
      "'जारी रखें' पर क्लिक करके, 7104 भारतीय रुपए में Scoot एयरलाइन की फ़्लाइट बुक करें (Scoot पर 2580 थाई बहत के बराबर)", 7104],
    ['en', 'JPY', 'Currency', 'JAL', 'Book with JAL', 'Airline',
      'Continue to book with JAL airline for 14123 Japanese yen (Equivalent to 95 US dollars on JAL)', 14123],
    ['en', 'GBP', 'Currency', 'British Airways', 'Book with British Airways', 'Airline',
      'Continue to book with British Airways, Light for 1,234.50 British pounds', 1234.5],
    ['en', 'CAD', 'Currency', 'Air Canada', 'Book with Air Canada', 'Airline',
      'Continue to book with Air Canada for 503 Canadian dollars', 503],
    ['en', 'THB', 'Currency', 'Scoot', 'Book with Scoot', 'Airline',
      'Continue to book with Scoot for 2580 Thai baht', 2580]
  ];
  for (const [lang, currency, field, seller, heading, badge, label, price] of cases) {
    await page.evaluate(lang => {
      document.documentElement.lang = lang;
      history.replaceState({}, '', '?curr=CHF');
    },lang);
    const card = `<div><div>${heading}<div>${badge}</div></div>
      <span aria-label="Entspricht 403 Euro bei Finnair">403 €</span>
      <button aria-label="${label}">Continue</button></div>
      <footer><button aria-label="${field} ${currency}"></button></footer>`;
    const found = await parse(card);
    assert.equal(found?.seller, seller, label);
    assert.equal(found.price, price, label);
    assert.ok(found.displayPrice.length > 1);
    assert.notEqual((await parse(card.replace('<div>'+badge+'</div>','')))?.status, 'found', label);
    assert.notEqual((await parse(card.replace(heading, heading+' Travel')))?.status, 'found', label);
    assert.notEqual((await parse(card.replace(field+' '+currency, field+' NZD')))?.status, 'found', label);
  }
});

test('currency context rejects mixed amounts and malformed grouping', async t => {
  const {page, parse} = await bookingPage(t);
  const pair = '<div>Book with JAL<span>Airline</span><button aria-label="Continue to book with JAL for 92 euros">Continue</button></div>';
  const usd = '<div>Book with Delta<span>Airline</span><button aria-label="Continue to book with Delta for 45 US dollars">Continue</button></div>';
  await page.evaluate(() => history.replaceState({}, '', '?curr=EUR'));
  assert.equal((await parse(usd+pair)).price,92);
  assert.equal(await page.evaluate(() => AirlineSellers(document, 'USD').fare), null);
  for (const wrong of ['9,2 euros','-92 euros','-€92','.92 euros','92 euros per person','92 US dollars (Equivalent to 82 euros on JAL)']) {
    assert.equal(await parse(pair.replace('92 euros',wrong)), null);
  }
});
