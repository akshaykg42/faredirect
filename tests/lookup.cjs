const test = require('node:test');
const assert = require('node:assert/strict');
require('../extension/locale.js');
require('../extension/messages.js');
require('../extension/lookup.js');
const { readSearch, isOneWayBooking, check } = globalThis.AirlineLookup;
const base = 'https://www.google.com/travel/flights/';
const url = base + 'search?tfs=CBwQAhoeEgoyMDI3LTAyLTE4agcIARIDSkZLcgcIARIDTEFYQAFIAXABggELCP___________wGYAQI';
const booking = base + 'booking?tfs=CBwQAho9EgoyMDI3LTAyLTE4Ih0KA0pGSxIKMjAyNy0wMi0xOBoDTEFYKgJBQTIBM2oHCAESA0pGS3IHCAESA0xBWEABSAFwAYIBCwj___________8BmAEC';
const date = [2027, 2, 18];
function row(number) {
  const segment = [];
  Object.assign(segment, {3:'JFK', 6:'LAX', 20:date, 22:['AA',number]});
  const info = ['AA',['American'],[segment],'JFK',date,[11],'LAX',date,[14,28],388];
  info[17] = 'Sn8lpe';
  return [info];
}
function markup(rows) {
  const data = [null, null, [rows]];
  return '<script>AF_initDataCallback({data:' + JSON.stringify(data) + ', sideChannel: {}});</script>';
}
test('selected itinerary link matches Google-generated AA3 one-way URL', () => {
  const input = readSearch(markup([row('3'),row('3'),row('invalid')]), url);
  assert.equal(input.flights.length,1);
  const [flight] = input.flights;
  assert.equal(flight.bookingUrl,booking);
  assert.equal(flight.route,'JFK → LAX');
  assert.equal(flight.arrival,'2:28 PM');
  assert.equal(isOneWayBooking(booking),true);
  assert.equal(isOneWayBooking(booking, flight.id),true);
  assert.equal(isOneWayBooking(booking, 'wrong-id'),false);
  assert.equal(isOneWayBooking(url),false);
});
test('reject malformed links, other origins, round trips and missing identity', () => {
  const text = markup([row('3')]);
  assert.equal(readSearch(text,url.replace('google.com','example.com')).kind,'other');
  assert.equal(readSearch(text,url.replace('GYAQI','GYAQE')).kind,'unsupported');
  assert.equal(readSearch(text,url+'!').kind,'unsupported');
  assert.equal(readSearch(text,booking).kind,'other');
  assert.equal(readSearch('Loading results',url).flights.length,0);
  assert.equal(isOneWayBooking(booking.replace('mAEC','mAEB')),false);
  assert.equal(isOneWayBooking(booking.replace('google.com','example.com')),false);
  assert.equal(isOneWayBooking(booking+'!'),false);
});
test('cancelled checks and cross-origin URLs never create a frame', async () => {
  const [flight] = readSearch(markup([row('3')]), url).flights;
  await assert.rejects(check(flight, AbortSignal.abort()), {name:'AbortError'});
  await assert.rejects(check({...flight,searchUrl:'https://example.com/'}), /Invalid search/);
});

test('localized live rows retain the carrier when Google inserts a transfer warning', () => {
  const warning = 'अपना चेक-इन किया सामान खुद ही ट्रांसफ़र करना';
  const link = {
    getAttribute: () => '353399 भारतीय रुपए से शुरू. Air India और Alaska की 1 स्टॉप वाली फ़्लाइट.',
    parentElement: {
      dataset: {id:'live'},
      innerText: ['2:10 pm','–','6:42 pm',warning,'Air India, Alaskaएयरलाइन: Horizon Air as Alaska Horizon',
        '18 घंटा 2 मिनट','DEL–SEA','1 स्टॉप','1 घंटा 55 मिनट YVR','₹3,53,399',warning].join('\n')
    }
  };
  const [flight] = readSearch({scripts:[],querySelectorAll:() => [link]},url).flights;
  assert.equal(flight.airline, 'Air India, Alaska');
  assert.equal(flight.stops, '1 स्टॉप · ' + warning);
  assert.equal(flight.route, 'DEL → SEA');
});

test('slow booking gets time to settle, currency changes and timeouts release the frame', async t => {
  t.mock.timers.enable({apis:['setTimeout','Date']});
  // Node 22's mock clock reschedules an interval cleared inside its callback.
  let poll;
  t.mock.method(globalThis, 'setInterval', fn => { poll = fn; });
  t.mock.method(globalThis, 'clearInterval', () => { poll = null; });
  const flight = {id:'local Test flight',searchUrl:url};
  const config = {locale:'en',currency:'USD'};
  let currency = 'USD', fare = null, removed = 0;
  const doc = {readyState:'complete', body:{innerText:''}, querySelectorAll(selector) {
    if (selector.startsWith('footer')) return [{getAttribute:() => 'Currency '+currency}];
    return [{getAttribute:() => 'Test flight', click:() => navigate(booking)}];
  }};
  function navigate(href) { doc.URL = href; doc.location = new URL(href); }
  const frame = {contentDocument:doc,style:{},setAttribute(){},remove(){removed++;}};
  globalThis.document = {createElement:() => frame,body:{append:() => navigate(url)}};
  globalThis.AirlineSellers = () => ({fare, count:Number(!!fare)});
  t.after(() => { delete globalThis.document; delete globalThis.AirlineSellers; });
  function tick(ms) {
    for (let i = 0; i < ms; i += 300) { t.mock.timers.tick(300); poll?.(); }
  }
  const slow = check(flight, null, config);
  tick(39000);
  assert.equal(removed,0);
  fare = {status:'found',price:426};
  tick(1200);
  assert.equal((await slow).price,426);
  assert.equal(removed,1);
  const changed = check(flight, null, config);
  tick(1200);
  currency = 'EUR';
  tick(300);
  await assert.rejects(changed,/currency changed/);
  assert.equal(removed,2);
  currency = 'USD';
  fare = null;
  const stalled = check(flight, null, config);
  tick(63000);
  await assert.rejects(stalled,/No booking data/);
  assert.equal(removed,3);
});
