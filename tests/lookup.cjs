const test = require('node:test');
const assert = require('node:assert/strict');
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
});
test('cancelled checks and cross-origin URLs never create a frame', async () => {
  const [flight] = readSearch(markup([row('3')]), url).flights;
  await assert.rejects(check(flight, AbortSignal.abort()), {name:'AbortError'});
  await assert.rejects(check({...flight,searchUrl:'https://example.com/'}), /Invalid search/);
});
