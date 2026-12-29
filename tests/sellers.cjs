// Reproduce the accessible text observed in the English booking flow with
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

test('USD booking cards and booking banner', async t => {
  const executablePath = process.env.CHROMIUM_PATH ||
    ['/usr/lib/chromium/chromium', '/usr/bin/chromium'].find(file => fs.existsSync(file));
  const browser = await chromium.launch({executablePath});
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(3000);
  await page.route('**/*', route => route.fulfill({contentType: 'text/html', body:'<main></main>'}));
  await page.goto('https://www.google.com/travel/flights/booking?trip=oneway');
  const load = file => page.addScriptTag({path:path.join(__dirname, '../extension', file)});
  await load('sellers.js');
  const parse = markup => page.evaluate(html => {
    document.querySelector('main').innerHTML = html;
    return globalThis.AirlineSellers(document);
  }, markup);
  assert.deepEqual(await parse(agency + airline), expected);
  assert.deepEqual(await parse(airline + agency), expected);
  assert.deepEqual(await parse(airline.replace('<span>Airline</span>', '<span aria-label="Airline"></span>')), expected);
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
