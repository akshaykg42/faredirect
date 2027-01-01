// Run with node --test tests/browser.cjs and Playwright Chromium available.
// No traffic exits the browser. A local isolated world mimics the MV3 content script.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
require('../extension/locale.js');
require('../extension/messages.js');
require('../extension/lookup.js');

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

async function harness(t, url, pageHtml, {mock, flights = [], booking, frameUrl = url, simulate = ""}) {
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
  const links = Object.fromEntries(flights.map(f => [f.rowId, f.bookingUrl]));
  await session.send('Page.addScriptToEvaluateOnNewDocument', {
    worldName: 'airline-only-test',
    source: `if (window !== window.top) {
      document.addEventListener('click', event => {
        const row = event.target.closest('[data-id]');
        if (row) location.href = ${JSON.stringify(links)}[row.dataset.id];
      });
      ${simulate}
    } else window.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = ${JSON.stringify(css)};
      document.head.append(style);
      ${js}
    }, {once:true});`
  });
  // Intercept new booking tabs as well as the search page and lookup frames.
  await page.context().route('**/*', route => {
    const href = route.request().url();
    const contentType = 'text/html; charset=utf-8';
    if (href === url || href === frameUrl) return route.fulfill({
      contentType, body:pageHtml,
      headers:{'content-security-policy':"script-src 'none'"}
    });
    const index = flights.findIndex(f => f.bookingUrl === href);
    if (index < 0) return route.abort();
    return route.fulfill({contentType, body:booking(index, route.request())});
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
    readSearch: () => location.search.includes('round') ? {kind:'unsupported', flights:[]} : {kind:'oneway', flights},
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
  const page = await harness(t, sampleURL, html, {mock:`(${mockedLookup})();`});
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

test('two stalled lookups leave room for the queue, then late results join the sorted list', async t => {
  const mock = `(${mockedLookup})();
    let active = 0;
    AirlineLookup.check = async flight => {
      if (++active > 3) throw Error('too many concurrent checks');
      if (+flight.id < 2) await new Promise(resolve => document.addEventListener('release', resolve, {once:true}));
      active--;
      const price = 100 + Number(flight.id);
      return {status:'found', price, displayPrice:'$'+price, seller:flight.airline, bookingUrl:flight.bookingUrl};
    };`;
  const page = await harness(t, sampleURL, html, {mock});
  await page.getByRole('switch', {name:'Airline only'}).click();
  const prices = page.locator('.ao-price strong');
  await page.getByText('4 of 7 checked', {exact:true}).waitFor({timeout:13000});
  assert.deepEqual(await prices.allTextContents(), ['$102','$103','$104','$105']);
  assert.ok(await page.locator('.ao-more').isHidden());
  await page.evaluate(() => document.dispatchEvent(new Event('release')));
  await page.locator('.ao-more').waitFor();
  assert.deepEqual(await prices.allTextContents(), ['$100','$101','$102','$103','$104','$105']);
  await page.locator('.ao-more').click();
  await page.getByText('7 of 7 checked', {exact:true}).waitFor();
  assert.equal(await prices.count(),7);
});

test('slow checks, unverified prices and agency-only results have distinct states', async t => {
  const mock = `(${mockedLookup.toString()})();
    const lookup = AirlineLookup;
    const flights = lookup.readSearch().flights.slice(0,2);
    lookup.readSearch = () => ({kind:'oneway', flights});
    let failed = false;
    lookup.check = async flight => {
      if (flight.id === '0') {
        await new Promise(resolve => document.addEventListener('prices-ready',resolve,{once:true}));
      } else if (!failed) {
        failed = true;
        throw Error('No booking data received');
      }
      return {status:'unavailable'};
    };`;
  const page = await harness(t, sampleURL, html, {mock});
  const toggle = page.getByRole('switch',{name:'Airline only'});
  await toggle.click();
  const slow = page.locator('.ao-slow');
  await page.locator('.ao-manual').waitFor();
  assert.equal(await slow.isVisible(),false);
  await slow.waitFor({timeout:14000});
  assert.match(await slow.innerText(),/waiting.*Turn off Airline only/i);
  await page.evaluate(() => document.dispatchEvent(new Event('prices-ready')));
  await page.locator('.ao-retry').waitFor();
  assert.equal(await slow.isVisible(),false);
  assert.match(await page.locator('.ao-status').innerText(), /No fares verified/);
  assert.match(await page.locator('.ao-detail').innerText(), /1 without airline offers · 1 failed/);
  assert.equal(await page.locator('.ao-flight').count(),0);
  await page.locator('.ao-retry').click();
  await page.getByText(/2 without airline offers/).waitFor();
  assert.match(await page.locator('.ao-status').innerText(), /No online airline fare identified/);
  assert.equal(await page.locator('.ao-manual, .ao-flight').count(),0);
  assert.equal(await page.locator('.ao-retry').isVisible(),false);
  await toggle.click();
  assert.ok(await page.locator('[role=main]').isVisible());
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

test('identified flights skip search frames, ignore lower agency fares and retain booking links', async t => {
  const file = process.env.SEARCH_FIXTURE;
  const url = file ? read(file+'.url').trim() : searchUrl;
  const markup = file ? read(file+'.html') : searchFixture();
  const flights = globalThis.AirlineLookup.readSearch(markup,url).flights.slice(0,6);
  assert.equal(flights.length,6);
  const bookings = [];
  const page = await harness(t, url, markup, {flights, booking(index, request) {
    bookings.push(request.url());
    return bookingFixture(itineraries[index]);
  }});
  const toggle = page.locator('#ao-panel [role=switch]');
  const searches = [];
  page.on('request', req => {
    if (new URL(req.url()).pathname === '/travel/flights/search') searches.push(req.url());
  });
  await toggle.click();
  await page.locator('#ao-panel .ao-detail').filter({hasText:/6 of/}).waitFor({timeout:45000});
  assert.equal(searches.length,0);
  assert.equal(bookings.length,6);
  assert.equal(new Set(bookings).size,6);
  const prices = page.locator('#ao-panel .ao-flight .ao-price strong');
  assert.deepEqual(await prices.allTextContents(), ['$165','$181','$187','$197','$206','$229']);
  assert.equal(await page.locator('iframe[aria-hidden=true]').count(),0);
  await shot(page,file ? 'replayed-search' : 'fixture-search');
  const first = page.locator('.ao-flight').first();
  const href = await first.getAttribute('href');
  const [booking] = await Promise.all([
    page.context().waitForEvent('page',{timeout:5000}), first.click()
  ]);
  await booking.waitForURL(href);
  assert.match(await booking.locator('main').innerText(), /B6 323/);
  await booking.close();
  assert.equal(page.url(),url);
  assert.equal(await prices.count(),6);
  assert.equal(bookings.length,7); // six comparisons and one booking tab
  await toggle.click();
  await page.locator('[role=main]').first().waitFor();
  await page.goto(flights[0].bookingUrl);
  assert.match(await page.locator('#ao-booking').innerText(), /197/);
});

test('JAL Delhi–Seattle: late results, airport transfer, USD comparison and booking banner', async t => {
  const tfs = 'CBwQAhoeEgoyMDI3LTAzLTAzagcIARIDREVMcgcIARIDU0VBQAFIA3ABggELCP___________wGYAQI';
  const url = 'https://www.google.com/travel/flights/search?tfs=' + tfs + '&hl=en&curr=USD';
  const day = [2027,3,3], tomorrow = [2027,3,4];
  function segment(from, to, date, number) {
    return Object.assign([], {3:from, 6:to, 20:date, 22:['JL',number]});
  }
  function itinerary(id, from, via, number, date, minutes) {
    const legs = [segment('DEL',via,day,number),segment('NRT','SEA',date,'68')];
    const summary = [null,['JAL'],legs,'DEL',day,from,'SEA',date,[10,5],minutes];
    summary[17] = id;
    return [summary];
  }
  const first = itinerary('morning',[4,35],'NRT','740',day,1140);
  const second = itinerary('evening',[19,55],'HND','30',tomorrow,1660);
  const data = rows => `<script>var AF_initDataKeys = ["${tfs}"]</script>
    <script>AF_initDataCallback({data:${JSON.stringify([null,null,[rows]])},sideChannel:{}})</script>`;
  const flights = globalThis.AirlineLookup.readSearch(data([first,second]),url).flights;
  assert.match(flights[1].stops,/HND → NRT .*change airports/);
  const morning = '<div data-id="morning"><div role="link" aria-label="Select flight">JAL</div></div>';
  const evening = `<div data-id="evening">
    <div role="link" aria-label="From 4165 US dollars. 1 stop flight with JAL. Leaves Indira Gandhi International Airport at 7:55 PM on Wednesday, March 3 and arrives at Seattle-Tacoma International Airport at 10:05 AM on Thursday, March 4. Total duration 27 hr 40 min. Layover (1 of 1) is a 11 hr 30 min layover in Tokyo. Transfer here from Haneda Airport to Narita International Airport. Select flight"></div>
    <span>10:05 AM</span><span>+1</span><span>JAL</span><span>JAL</span>
    <span>DEL</span><span>DEL</span>–<span>SEA</span><span>SEA</span></div>`;
  const markup = html.replace('Original results', morning + data([first]));
  // The second itinerary is added after the switch mounts, with no change to
  // the URL or Google's initial data. The lookup frames see both flights.
  const simulate = `document.addEventListener('DOMContentLoaded', () => {
    if (location.pathname !== '/travel/flights/search') return;
    document.querySelector('[role=main]').insertAdjacentHTML('beforeend', ${JSON.stringify(evening)});
  });
  document.addEventListener('click', event => {
    if (event.target.matches('[aria-expanded=false]')) {
      event.target.setAttribute('aria-expanded','true');
      document.querySelector('[hidden]').hidden = false;
    }
  });`;
  const page = await harness(t, url, markup, {flights, simulate, booking(index) {
    const [price,rupees] = index ? [4271,399642] : [4264,399116];
    return `<main>
      <div><div>Book with JAL<div>Airline</div></div>
      <button aria-label="Continue to book with JAL airline for ${price} US dollars (Equivalent to ${rupees} Indian rupees on JAL)">Continue</button></div>
      <button aria-expanded="false">1 more booking option</button>
      <div hidden>Book with Adam Vacations<button aria-label="Continue to book with Adam Vacations for 4128 US dollars (Equivalent to 386351 Indian rupees on Adam Vacations)">Continue</button></div>
    </main>`;
  }});
  const toggle = page.getByRole('switch', {name:'Airline only'});
  await toggle.waitFor();
  let searches = 0;
  page.on('request', req => { if (req.url() === url) searches++; });
  await page.locator('[role=main]').evaluate((el, extra) => el.insertAdjacentHTML('beforeend', extra), evening);
  await toggle.click();
  await page.getByText('2 of 2 checked', {exact:true}).waitFor({timeout:10000});
  assert.equal(searches,1); // Only the text-only evening row requires a search.
  const rows = page.locator('.ao-flight');
  assert.deepEqual(await rows.locator('.ao-price strong').allTextContents(), ['$4,264','$4,271']);
  assert.deepEqual(await rows.locator('.ao-price span').allTextContents(), ['Book with JAL','Book with JAL']);
  assert.match(await rows.first().innerText(), /1 stop via NRT/);
  assert.match(await rows.last().innerText(), /10:05 AM \+1[\s\S]*DEL → SEA[\s\S]*change airports/);
  await t.test('opening the Narita fare preserves both JAL comparisons and the late Google row', async () => {
    const list = () => rows.evaluateAll(links => links.map(a => [a.innerText, a.href]));
    const before = await list();
    const [tab] = await Promise.all([page.waitForEvent('popup'), rows.first().click()]);
    await tab.waitForURL(flights[0].bookingUrl);
    await tab.close();
    assert.deepEqual(await list(), before);
    await toggle.click();
    assert.deepEqual(await page.locator('[role=main] [data-id]:visible').evaluateAll(
      entries => entries.map(el => el.dataset.id)), ['morning','evening']);
  });
  await page.goto(flights[0].bookingUrl);
  assert.match(await page.locator('#ao-booking').innerText(), /\$4,264 USD with JAL/);
});

test('Spanish search keeps EUR through comparison, expanded offers, sorting and the booking banner', async t => {
  const url = searchUrl.replace('hl=en&gl=US&curr=USD','hl=es&gl=ES&curr=EUR');
  const html = searchFixture().replace('lang="en"', 'lang="es"').replaceAll('Select flight','Seleccionar vuelo');
  const flights = globalThis.AirlineLookup.readSearch(html, url).flights;
  const simulate = `document.addEventListener("click", event => {
    if (event.target.getAttribute("aria-expanded") === "false") {
      event.target.setAttribute("aria-expanded","true");
      document.querySelector("template").replaceWith(document.querySelector("template").content.cloneNode(true));
    }
  });`;
  const prices = [234, 209, 275, 180, 211, 190];
  const responses = [];
  const page = await harness(t, url, html, {flights, simulate, booking(i, request) {
    responses.push(request.url());
    const main = request.frame() === page.mainFrame();
    const name = flights[i].airline;
    const fare = `<div><div>Reservar con ${name}<span>Compañía aérea</span></div>
      <button aria-label="Continuar para reservar con la compañía aérea ${name} por ${prices[i]} euros (Equivale a 250 dólares estadounidenses en el sitio web de ${name})">Continuar</button></div>`;
    return `<html lang="es"><main>
      <div>Reservar con Agencia<button aria-label="Continuar para reservar con Agencia por 160 euros">Continuar</button></div>
      ${main ? fare : '<button aria-expanded="false">2 opciones de reserva más</button><template>'+fare+'</template>'}
      </main><footer><button aria-label="Moneda EUR"></button></footer></html>`;
  }});
  const toggle = page.getByRole('switch',{name:'Solo aerolíneas'});
  await toggle.click();
  await page.getByText('6 de 6 verificados',{exact:true}).waitFor({timeout:25000});
  assert.equal(new Set(responses).size,6);
  assert.ok(responses.every(href => href.includes('curr=EUR') && href.includes('hl=es')));
  const list = await page.locator('.ao-price strong').allTextContents();
  assert.deepEqual(list.map(s => s.replace(/\s/g,'')), ['180€','190€','209€','211€','234€','275€']);
  assert.doesNotMatch(await page.locator('#ao-panel').innerText(),/USD|Agencia|\$|Book with/);
  await page.goto(flights[0].bookingUrl);
  assert.match(await page.locator('#ao-booking').innerText(), /Solo aerolíneas .*234\s*€ EUR con American/);
  await page.locator('footer button').evaluate(el => {el.setAttribute('aria-label','Moneda CAD'); el.textContent='CAD'});
  await page.locator('#ao-booking').waitFor({state:'detached'});
});

test('LA 3698: Portuguese search and booking agree on the Brazilian fare despite a stale curr parameter', async t => {
  const token = Buffer.from(new URL(searchUrl).searchParams.get('tfs'),'base64url').toString('latin1')
    .replace('JFK','GRU').replace('LAX','GIG').replace('2027-02-18','2027-04-15');
  const tfs = Buffer.from(token,'latin1').toString('base64url');
  const url = 'https://www.google.com/travel/flights/search?tfs='+tfs+'&hl=pt-BR&gl=US&curr=USD';
  const frameUrl = url.replace('curr=USD','curr=BRL');
  const date = [2027,4,15];
  const segment = Object.assign([],{3:'GRU',6:'GIG',20:date,22:['LA','3698']});
  const summary = [null,['LATAM'],[segment],'GRU',date,[9,45],'GIG',date,[10,50],65];
  summary[17] = 'latam';
  const footer = '<footer><button aria-label="Moeda BRL">Moeda BRL</button></footer>';
  const search = `<html lang="pt-BR"><main>
    <div data-id="latam"><div role="link" aria-label="Selecionar voo">LATAM</div></div>
    <script type="text/plain">var AF_initDataKeys = ["${tfs}"]</script>
    <script type="text/plain">AF_initDataCallback({data:${JSON.stringify([null,null,[[[summary]]]])},sideChannel:{}})</script>
    </main>${footer}</html>`;
  const [flight] = AirlineLookup.readSearch(search,frameUrl).flights;
  const card = (country, price) => `<div><div>Reserve com a LATAM<span>Companhia aérea</span></div>
    <div>Preço local sujeito a regulamentos dos países: ${country}</div>
    <button aria-label="Continue para reservar com a companhia aérea LATAM por ${price}. Preço local sujeito a regulamentos dos países: ${country}">Continuar</button></div>`;
  const booking = `<html lang="pt-BR"><main>
    <div>Reserve com a kiss&amp;fly<button aria-label="Continue para reservar uma passagem de 224 Reais brasileiros (kiss&amp;fly)">Continuar</button></div>
    ${card('Estados Unidos', '260 Reais brasileiros (Equivalente ao preço de 46 Dólares americanos com o parceiro LATAM)')}
    ${card('Brasil','236 Reais brasileiros')}</main>${footer}</html>`;
  const page = await harness(t,url,search,{flights:[flight], frameUrl, booking:() => booking});
  await page.getByRole('switch',{name:'Só companhias aéreas'}).click();
  const result = page.locator('.ao-flight');
  await result.waitFor({timeout:12000});
  assert.match(await result.innerText(), /9:45 – 10:50[\s\S]*GRU → GIG[\s\S]*R\$\s*236[\s\S]*LATAM[\s\S]*Brasil/);
  assert.equal(await result.getAttribute('href'), flight.bookingUrl);
  await page.goto(flight.bookingUrl);
  assert.match(await page.locator('#ao-booking').innerText(),/R\$\s*236 BRL com LATAM · Preço local sujeito a regulamentos dos países: Brasil/);
});
