# FareDirect · Chrome prototype

An experimental extension for one-way searches on the English version of Google Flights. Use US dollars for this release. No account, API key or backend is needed.

## Install on desktop Chrome

1. Run `git clone https://github.com/akshaykg42/faredirect.git` or select **Code → Download ZIP** on GitHub and extract the archive. Keep the folder on your computer. No build step or dependency installation is needed to use the extension.
2. Open `chrome://extensions` in the address bar and enable **Developer mode**.
3. Choose **Load unpacked**. Select the **`extension/`** subfolder inside the repository. It contains `manifest.json`.
4. Reload any existing [Google Flights](https://www.google.com/travel/flights?hl=en&curr=USD) tabs. Choose **One way**, set the language to English and the currency to USD, then run a search.

To update, replace the contents of that folder and click **Reload** on the extension card. To uninstall, select **Remove** on the same card.

## Compare fares

Switch on **Airline only** above Google's search results. The extension replaces the results area while it checks up to six itineraries. Use **Check more** to include subsequent batches. The cheapest airline offer found among the checked flights appears first. Switch off to cancel and restore Google's list.

Open a result, then look for the named airline under **Booking options**. Google may show agencies again on that screen. Confirm the seller, flight number, bags, fare conditions, passengers and final total before paying. The extension never continues to checkout.

## What the prices mean

* The extension looks for an airline label next to a seller and a matching online booking control. An airline logo or the name of the carrier operating a flight is insufficient.
* A partner airline can qualify if Google identifies it as an airline seller. Phone-only and separate-ticket offers are excluded. An agency's price is never substituted when a check fails.
* Prices are quotes displayed by Google for booking with an airline. They can change at checkout, and the airline website may have other inventory. Compare fare inclusions separately.
* Only the list changes. Google's date grid, pricing insights, filters, ranking and alerts still use Google's own prices. For broad coverage, avoid setting a tight maximum price in Google.
* Results cover the flights that Google returns and the extension can identify. Google can omit options, change layouts or fail to load booking choices. A failed lookup means the fare is unknown.

## Privacy and limitations

This Manifest V3 extension is scoped to `https://www.google.com/travel/flights*`. Checks use your current Google session and may cause additional searches and page loads on Google, including in temporary frames. Those requests can appear in Google's activity logs. The extension has no analytics, external fare API or remote storage. Google pages load their usual resources.

This prototype relies on undocumented site behavior. If Google displays a consent screen or an error, turn the switch off and use the regular results. If needed, reload the search. Round trips and multi-city trips are outside this release.

## If a flight check fails

Use **Retry failed checks** or **Check manually**. A manual check opens the matching flight where possible. If Google opens its home page, return to the original search, switch off Airline only and select the flight there. The extension can also show an airline price above the loaded booking options for a one-way flight. Reloading the page resets the comparison switch.

## Run tests

Use Node.js 22 or newer. From the root of the repository, install Playwright and its Chromium browser for testing, then run the Node test suite.

```sh
npm install --no-save --package-lock=false playwright
npx playwright install chromium
node --test tests/lookup.cjs tests/sellers.cjs tests/browser.cjs
```

To use an existing Chromium installation, set `CHROMIUM_PATH` to its executable path and skip the browser download. The default tests use local fixtures and require no Google account.

## Test coverage

We extracted 31 itineraries from a real JFK–LAX search. The browser integration test replayed that search with a simulated selection handler and six synthetic booking pages, each offering a lower agency fare. The list showed only the airline prices in ascending order. Separate tests cover unsupported trips, switching off, retries, seller labels and responsive layout.

This is a preview build. Cloud Chromium policy prevented installing an unpacked extension, so the test ran the manifest scripts in an isolated browser context. Live booking attempts returned a Google error or landed on its homepage. The full live flow and compatibility with other Google layouts remain unverified.
