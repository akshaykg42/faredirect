// Read Google's English booking options. A carrier's name on a flight is
// not evidence that it sells a fare. Require the "Airline" seller label
// beside the same seller named on the online booking control.
globalThis.AirlineSellers = function airlineSellers(doc) {
  const clean = text => (text || '').replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim();
  const compact = text => clean(text).replaceAll(' ', '').toLowerCase();
  const buttons = doc.querySelectorAll('button[aria-label], a[aria-label], [role=button][aria-label]');
  let parsed = 0;
  let best = null;
  for (const button of buttons) {
    const label = clean(button.getAttribute('aria-label'));
    const match = /^Continue to book with (.+?) for (\d+(?:,\d{3})*(?:\.\d{1,2})?) US dollars?\.?$/i.exec(label);
    if (!match || button.matches(':disabled,[aria-disabled=true]')) continue;
    const seller = match[1].split(',')[0].trim();
    const price = Number(match[2].replaceAll(',', ''));
    if (!seller || !(price > 0 && Number.isFinite(price))) continue;

    // Multi-fare offers share a single seller heading. Never search beyond
    // its card, where a neighboring airline could qualify an agency's price.
    const heading = compact('Book with ' + seller);
    for (let card = button.parentElement; card && card !== doc.body; card = card.parentElement) {
      const text = compact(card.textContent);
      const headings = [...card.querySelectorAll('[aria-label^="Book with " i]')]
        .map(el => compact(el.getAttribute('aria-label')));
      if (text.split('bookwith').length > 2 || headings.length > 1) break;
      if (!text.includes(heading) && !headings[0]?.startsWith(heading)) continue;
      parsed++;
      const airline = card.querySelector('[aria-label="Airline" i], img[alt="Airline" i]') ||
        headings[0] === heading + 'airline' ||
        [...card.querySelectorAll('span,div,b,strong')].some(el =>
          compact(el.textContent) === 'airline' || compact(el.textContent) === heading + 'airline') ||
        [...card.childNodes].some(node => node.nodeType === 3 && compact(node.textContent) === heading + 'airline');
      if (!airline || /separatetickets|self-transfer/.test(text)) break;
      if (!best || price < best.price) {
        const displayPrice = price.toLocaleString('en-US', {
          style: 'currency', currency: 'USD', minimumFractionDigits: Number.isInteger(price) ? 0 : 2
        });
        best = { status: 'found', seller, price, displayPrice };
      }
      break;
    }
  }
  return best || (parsed ? { status: 'unavailable' } : null);
};
