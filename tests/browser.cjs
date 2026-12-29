// Run with node --test tests/browser.cjs and Playwright Chromium available.
// No traffic exits the browser. A local isolated world mimics the MV3 content script.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const manifest = JSON.parse(read('extension/manifest.json'));
const content = manifest.content_scripts[0];
const sampleURL = 'https://www.google.com/travel/flights/search?sample=oneway';
const html = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{font:16px Arial,sans-serif;margin:24px auto;padding:0 16px;max-width:980px;color:#202124}
header{margin:10px 0 20px;font-size:18px} small{font-size:14px;color:#555}
</style><header>Sample fares · New York to Los Angeles <small> &nbsp; · &nbsp; One way &nbsp; · &nbsp; Economy</small></header>
<div role="main">Original results</div></html>`;

async function harness(t, url, pageHtml, mock, serve, simulate = "") {
  const executablePath = process.env.CHROMIUM_PATH ||
    ['/usr/lib/chromium/chromium', '/usr/bin/chromium'].find(file => fs.existsSync(file));
  const browser = await chromium.launch({executablePath});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:1240,height:800}});
  page.setDefaultTimeout(6500);
  const session = await page.context().newCDPSession(page);
  const errors = [];
  session.on('Runtime.exceptionThrown', ({exceptionDetails:e}) => errors.push(e.exception?.description || e.text));
  await session.send('Runtime.enable');
  await session.send('Page.enable');
  const js = content.js.map(f => f === 'lookup.js' && mock ? mock : read('extension/' + f)).join('\n;\n');
  const css = content.css.map(f => read('extension/' + f)).join('\n');
  await session.send('Page.addScriptToEvaluateOnNewDocument', {
    worldName: 'airline-only-test',
    source: `if (window !== window.top) { ${simulate} } else window.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = ${JSON.stringify(css)};
      document.head.append(style);
      ${js}
    }, {once:true});`
  });
  await page.route('**/*', route => {
    if (route.request().url() === url) return route.fulfill({
      contentType:'text/html; charset=utf-8', body:pageHtml,
      headers:{'content-security-policy':"script-src 'none'"}
    });
    return serve ? serve(route) : route.abort();
  });
  await page.goto(url);
  t.after(() => assert.deepEqual(errors, []));
  return page;
}

function mockedLookup() {
  const flights = ['American', 'Delta', 'JetBlue', 'Alaska', 'United', 'Frontier', 'Spirit'].map((airline, i) => ({
    id: String(i), airline, route:'JFK → LAX',
    departure:(i+6)+':00 '+(i<6?'AM':'PM'), arrival:((i+9)%12||12)+':18 '+(i<3?'AM':'PM'),
    duration:'6 hr 18 min', stops:'Nonstop', bookingUrl: location.origin+'/travel/flights/booking?id='+i
  }));
  let retry = false;
  globalThis.AirlineLookup = {
    readSearch() {
      return location.search.includes('round') ?
        {kind:'unsupported', flights:[], message:'One way only'} : {kind:'oneway', flights};
    },
    async check(flight) {
      if (flight.id === '1') return {status:'unavailable'};
      if (flight.id === '2' && !retry) { retry = true; throw new Error('server error'); }
      const price = [213, 120, 191, 257, 225, 184, 182][flight.id];
      return {status:'found', price, displayPrice:'$'+price, seller:flight.airline, bookingUrl:flight.bookingUrl};
    }
  };
}

async function shot(page, name) {
  if (!process.env.SHOTS) return;
  fs.mkdirSync(process.env.SHOTS, {recursive:true});
  if (name === 'replayed-search') await page.evaluate(() => {
    const label = document.createElement('div');
    label.textContent = 'Preview · Sample fares';
    label.style.cssText = 'position:absolute;top:14px;left:70px;background:#e5f5ef;color:#00695c;padding:9px 14px;border-radius:20px;font:bold 14px Arial;z-index:9999';
    document.body.append(label);
  });
  await page.mouse.move(0,0);
  await page.screenshot({path:path.join(process.env.SHOTS,name+'.png'),fullPage:true});
}

test('opt in, sort, retry, paginate, restore native results, SPA changes', async t => {
  const page = await harness(t, sampleURL, html, '('+mockedLookup.toString()+')();');
  const toggle = page.getByRole('switch', {name:'Airline only'});
  const native = page.locator('[role=main]');
  const prices = page.locator('#ao-panel .ao-flight .ao-price strong');
  assert.equal(await toggle.getAttribute('aria-checked'), 'false');
  assert.ok(await native.isVisible());
  await toggle.click();
  await native.waitFor({state:'hidden'});
  await page.locator('.ao-retry').waitFor();
  assert.deepEqual(await prices.allTextContents(), ['$184','$213','$225','$257']);
  assert.match(await page.locator('.ao-detail').innerText(), /1 failed/);
  assert.match(await page.locator('.ao-manual').innerText(), /Price unverified/);
  await page.locator('.ao-retry').click();
  await page.locator('.ao-more').waitFor();
  await page.locator('.ao-more').click();
  await page.locator('progress').waitFor({state:'hidden'});
  assert.deepEqual(await prices.allTextContents(), ['$182','$184','$191','$213','$225','$257']);
  assert.match(await page.locator('.ao-flight').first().getAttribute('href'), /booking\?id=6$/);
  await shot(page,'desktop-demo');
  await page.setViewportSize({width:375,height:820});
  await shot(page,'mobile-demo');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await toggle.click();
  await native.waitFor();
  assert.equal(await prices.count(), 0);
  await toggle.click();
  await page.evaluate(() => {history.pushState({}, '', '?round'); document.body.append(' ');});
  await page.locator('#ao-panel button:disabled').waitFor();
  assert.ok(await native.isVisible());
  await page.evaluate(() => {history.pushState({}, '', '/travel/flights/booking'); document.body.append(' ');});
  await page.locator('#ao-panel').waitFor({state:'detached'});
});

// Small synthetic stand-in for the one-way JFK–LAX search. The optional
// SEARCH_FIXTURE prefix lets us replay raw .html and .url files in the same test.
const searchUrl = 'https://www.google.com/travel/flights/search?tfs=CBwQAhoeEgoyMDI3LTAyLTE4agcIARIDSkZLcgcIARIDTEFYQAFIAXABggELCP___________wGYAQI&hl=en&gl=US&curr=USD';
const itineraries = [
  ['AA','3','American',11,28,197], ['B6','323','JetBlue',11,30,165],
  ['DL','771','Delta',17,25,181], ['B6','123','JetBlue',6,29,206],
  ['AA','171','American',6,32,229], ['B6','523','JetBlue',7,32,187]
];
function searchFixture() {
  const day = [2027,2,18];
  const rows = itineraries.map(([code,number,name,hour,mins], i) => {
    const segment = [];
    Object.assign(segment,{3:'JFK',6:'LAX',20:day,22:[code,number,null,name]});
    const summary = [null,[name],[segment],'JFK',day,[hour],'LAX',day,[hour+3,mins],360+mins];
    summary[17] = 'trial'+i;
    return [summary,[null,'flight'+i]];
  });
  const data = [null,null,[rows.slice(0,3)],[rows.slice(3)]];
  return html.replace('Original results', rows.map(([row]) =>
    `<li data-id="${row[17]}" ssk="6:${row[17]}"><div role="link" aria-label="Select flight">${row[1]}</div></li>`).join('') +
    `<script>var AF_initDataKeys = ["${new URL(searchUrl).searchParams.get('tfs')}"]</script>
    <script>AF_initDataCallback({key:'ds:1',data:${JSON.stringify(data)},sideChannel:{}})</script>`);
}
function bookingFixture([code,number,name,hour,mins,price]) {
  const card = (seller, total, label) => `<div>Book with ${seller} <span>${label}</span>
    <button aria-label="Continue to book with ${seller} for ${total} US dollars">Continue</button></div>`;
  return `<!doctype html><html lang="en"><body><main>One way JFK LAX ${code} ${number}
    <h2>Booking options</h2>${card('Agency',94,'')}${card(name,price,'Airline')}</main></body></html>`;
}

test('full lookup through same-origin frames, lower agency fares ignored, booking banner', async t => {
  const file = process.env.SEARCH_FIXTURE;
  const url = file ? read(file+'.url').trim() : searchUrl;
  const markup = file ? read(file+'.html') : searchFixture();
  require('../extension/lookup.js');
  const flights = globalThis.AirlineLookup.readSearch(markup,url).flights.slice(0,6);
  assert.equal(flights.length,6);
  const links = Object.fromEntries(flights.map(f => [f.rowId,f.bookingUrl]));
  // Simulate Google's selection handler. The top-level document and the extension
  // must agree on the selected flight before the seller DOM can be consumed.
  const selection = `document.addEventListener('click', event => {
    const row = event.target.closest('[data-id]');
    if (row) location.href = ${JSON.stringify(links)}[row.dataset.id];
  });`;
  const bookings = [];
  const page = await harness(t, url, markup, null, route => {
    const href = route.request().url();
    const index = flights.findIndex(f => f.bookingUrl === href);
    if (index === -1) return route.abort();
    bookings.push(href);
    return route.fulfill({contentType:'text/html; charset=utf-8',body:bookingFixture(itineraries[index])});
  },selection);
  const toggle = page.locator('#ao-panel [role=switch]');
  await toggle.click();
  await page.locator('#ao-panel .ao-detail').filter({hasText:/6 of/}).waitFor({timeout:45000});
  assert.equal(bookings.length,6);
  assert.equal(new Set(bookings).size,6);
  const prices = page.locator('#ao-panel .ao-flight .ao-price strong');
  assert.deepEqual(await prices.allTextContents(), ['$165','$181','$187','$197','$206','$229']);
  assert.equal(await page.locator('iframe[aria-hidden=true]').count(),0);
  await shot(page,file ? 'replayed-search' : 'fixture-search');
  await toggle.click();
  await page.locator('[role=main]').first().waitFor();
  await page.goto(flights[0].bookingUrl);
  assert.match(await page.locator('#ao-booking').innerText(), /197/);
});
