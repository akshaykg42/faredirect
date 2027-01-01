# FareDirect

A Chrome extension that sorts one-way [Google Flights](https://www.google.com/travel/flights) results by the lowest fare an airline sells directly.

## Install

1. Run `git clone https://github.com/akshaykg42/faredirect.git`.
2. Open `chrome://extensions` and enable **Developer mode**.
3. Click **Load unpacked**, select `faredirect/extension`, then refresh Google Flights.

After an update, click **Reload** on the extension card and refresh Google Flights.

## Use

Turn on **Airline only** to check six flights at a time. Verified fares open in a new tab. Choose the named airline under **Booking options**. A partner airline may sell the ticket.

Turn the switch off to restore Google’s list. Failed checks can be retried. Searches use your Google session and may appear in your activity.

FareDirect uses the currency shown on Google Flights. Supported languages include English, Spanish, French, German, Brazilian Portuguese, and Hindi.

## Test

Use Node.js 22 or later.

```sh
npm install --no-save --package-lock=false playwright
npx playwright install chromium
node --test tests/*.cjs
```
