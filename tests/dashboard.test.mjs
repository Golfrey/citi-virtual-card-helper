import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';

let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

function card(uuid, status = 'ACTIVATED') {
  return {
    uuid, cardStatus: status, cardNickName: 'Card ' + uuid, createdDate: '1700000000000',
    realCardDetails: { accountId: 'parent', embossedName: 'Rewards' },
    virtualCardNumber: '0000000000001234', cvvNumber: '999', cardExpiryDate: '01/30',
  };
}

async function dashboard(t, responses, script = { path: 'dist/citi-virtual-card-helper.user.js' }) {
  const page = await browser.newPage();
  page.setDefaultTimeout(3000);
  const errors = [];
  const requests = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  // Intercept every URL so the userscript can only use synthetic responses.
  await page.route('**/*', route => {
    const request = route.request();
    if (request.isNavigationRequest()) {
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' });
    }
    requests.push(request);
    const response = responses.shift();
    return response ? route.fulfill({ json: response }) : route.fulfill({ status: 503 });
  });
  await page.goto('https://online.citi.com/US/ag/dashboard/summary');
  async function open() {
    await page.addScriptTag(script);
    await page.getByLabel('Open Citi Virtual Card Helper').click();
  }
  await open();
  const refresh = () => page.getByRole('button', { name: 'Refresh', exact: true }).click();
  return { page, requests, refresh, open };
}

test('combines pages, masks the cache and filters by visible status', async t => {
  const { page, requests, refresh, open } = await dashboard(t, [
    { virtualCardList: [card('A')], moreVirtualCardNumberFlag: true, nextVirtualCardSequenceNumber: 'a+b' },
    { virtualCardList: [card('B', 'DEACTIVATED')] },
  ]);
  await refresh();
  await page.getByText('Updated 2 cards.').waitFor();
  assert.equal(requests.length, 2);
  assert.equal(new URL(requests[1].url()).searchParams.get('nextVirtualCardSequenceNumber'), 'a+b');
  const search = page.getByRole('searchbox');
  await search.fill('active');
  assert.deepEqual(await page.locator('article h2').allTextContents(), ['Card A']);
  await search.fill('inactive');
  assert.deepEqual(await page.locator('article h2').allTextContents(), ['Card B']);
  const cached = await page.evaluate(() => new Promise(resolve => {
    const db = indexedDB.open('citi-virtual-card-helper');
    db.onsuccess = () => {
      const read = db.result.transaction('virtual-cards').objectStore('virtual-cards').get('all-cards');
      read.onsuccess = () => resolve(read.result.cards);
    };
  }));
  assert.equal(cached[0].last4, '1234');
  assert.doesNotMatch(JSON.stringify(cached), /0000000000001234|cvvNumber|virtualCardNumber/);
  await page.reload();
  await open();
  await page.getByText(/Cached 2 cards.*2 API calls/).waitFor();
  await page.setViewportSize({ width: 375, height: 730 });
  assert.ok(await page.locator('dialog[aria-labelledby="citi-title"]').evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.keyboard.press('Escape');
  await page.locator('dialog[aria-labelledby="citi-title"]').waitFor({ state: 'hidden' });
});

for (const token of [undefined, 'repeat']) {
  test(`rejects ${token ? 'repeated' : 'missing'} page tokens and keeps the last complete list`, async t => {
    const { page, refresh, requests } = await dashboard(t, [
      { virtualCardList: [card('Original')] },
      { virtualCardList: [card('A')], moreVirtualCardNumberFlag: true, nextVirtualCardSequenceNumber: 'repeat' },
      { virtualCardList: [card('B')], moreVirtualCardNumberFlag: true, nextVirtualCardSequenceNumber: token },
    ]);
    await refresh();
    await page.getByText('Updated 1 card.').waitFor();
    await refresh();
    await page.getByText(/list is incomplete/).waitFor();
    assert.equal(requests.length, 3);
    assert.deepEqual(await page.locator('article h2').allTextContents(), ['Card Original']);
  });
}

test('deactivation requires confirmation and survives a failed follow-up refresh', async t => {
  const { page, refresh, requests, open } = await dashboard(t, [
    { virtualCardList: [card('A')] }, {}, { responseStatus: 'SUCCESS' },
  ]);
  await refresh();
  const deactivate = page.getByText('Deactivate card');
  page.once('dialog', dialog => dialog.dismiss());
  await deactivate.click();
  assert.equal(requests.length, 1);
  page.on('dialog', dialog => dialog.accept());
  await deactivate.click();
  await page.getByText(/did not confirm deactivation/).waitFor();
  await deactivate.click();
  await page.getByText(/Card deactivated. List refresh failed/).waitFor();
  assert.equal(await deactivate.count(), 0);
  assert.deepEqual(requests[2].postDataJSON(), { accountId: 'parent', uuid: 'A' });
  await page.reload();
  await open();
  await page.getByText('Inactive (1)').waitFor();
  assert.equal(await deactivate.count(), 0);
});

test('a rolled-back cache write does not turn a successful fetch into a failed refresh', async t => {
  const { page, refresh } = await dashboard(t, [{ virtualCardList: [card('A')] }]);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args);
      request.addEventListener('success', () => this.transaction.abort());
      return request;
    };
  });
  await refresh();
  await page.getByText(/Could not update the local cache/).waitFor();
  await page.getByText(/Loaded 1 card/).waitFor();
  assert.equal(await page.locator('article').count(), 1);
});

test('a refreshed parent list preserves valid selections and resets removed ones', async t => {
  const other = card('B');
  other.realCardDetails = { accountId: 'other', embossedName: 'Other' };
  const { page, refresh } = await dashboard(t, [
    { virtualCardList: [card('A'), other] },
    { virtualCardList: [card('A'), other, card('C')] },
    { virtualCardList: [other] },
  ]);
  await refresh();
  await page.getByText('Updated 2 cards.').waitFor();
  const parent = page.getByLabel('Parent card');
  await parent.selectOption('parent');
  await refresh();
  await page.getByText('Updated 3 cards.').waitFor();
  assert.equal(await parent.inputValue(), 'parent');
  assert.equal(await page.locator('article').count(), 2);
  await refresh();
  await page.getByText('Updated 1 card.').waitFor();
  assert.equal(await parent.inputValue(), 'ALL');
  assert.deepEqual(await page.locator('article h2').allTextContents(), ['Card B']);
});

test('dragging clamps the measured launcher and does not open the panel', async t => {
  const { page } = await dashboard(t, []);
  await page.keyboard.press('Escape');
  await page.locator('dialog[aria-labelledby="citi-title"]').waitFor({ state: 'hidden' });
  await page.addStyleTag({ content: 'html { font-size: 24px }' });
  const launcher = page.getByLabel('Open Citi Virtual Card Helper');
  const start = await launcher.boundingBox();
  const { width, height } = page.viewportSize();
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(width - 1, height - 1, { steps: 4 });
  await page.mouse.up();
  const box = await launcher.boundingBox();
  assert.equal(box.x + box.width, width - 8);
  assert.equal(box.y + box.height, height - 8);
  assert.equal(await page.locator('dialog[aria-labelledby="citi-title"]').isVisible(), false);
  await launcher.click();
  await page.locator('dialog[aria-labelledby="citi-title"]').waitFor();
});

test('batch deactivation reviews only visible active cards and stops on an uncertain response', async t => {
  const cards = [card('A'), card('B'), card('C'), card('D', 'DEACTIVATED')];
  const { page, refresh, requests } = await dashboard(t, [
    { virtualCardList: cards }, { responseStatus: 'SUCCESS' }, {},
    { virtualCardList: [card('A', 'DEACTIVATED'), ...cards.slice(1)] },
  ]);
  await refresh();
  await page.getByText('Updated 4 cards.').waitFor();
  await page.getByLabel('Select all active (3)').check();
  const search = page.getByRole('searchbox');
  await search.fill('Card B');
  await search.fill('');
  await page.getByText('Deactivate selected (1)').click();
  const review = page.getByRole('dialog', { name: /Deactivate 1 selected/ });
  assert.deepEqual(await review.locator('strong').allTextContents(), ['Card B']);
  await review.getByText('Cancel').click();
  assert.equal(requests.length, 1);
  await page.getByLabel('Select all active (3)').check();
  await page.getByText('Deactivate selected (3)').click();
  await page.getByText('Confirm deactivation (3)').click();
  await page.getByText(/1 of 3 deactivated. 1 skipped/).waitFor();
  assert.deepEqual(requests.filter(r => r.method() === 'POST').map(r => r.postDataJSON().uuid), ['A', 'B']);
  assert.equal(requests.length, 4);
  await page.getByText('Inactive (2)').waitFor();
});

test('number review waits for explicit reveal and never exports masked cards', async t => {
  const { page, refresh, requests } = await dashboard(t, [
    { virtualCardList: [card('A'), card('B', 'DEACTIVATED')] },
  ]);
  await refresh();
  await page.getByText('Updated 2 cards.').waitFor();
  await page.getByText('Review numbers (2)').click();
  assert.equal(requests.length, 1);
  await page.getByText('Reveal all numbers').click();
  await page.getByText(/key request failed with 503/).waitFor();
  assert.equal(await page.getByText('Export CSV (0)').isDisabled(), true);
  await page.keyboard.press('Escape');
  await page.getByText('Review numbers (2)').click();
  assert.equal(await page.getByText(/key request failed/).isVisible(), false);
});

test('review exports only available numbers, escapes CSV cells and clears on close', async t => {
  // Substitute only the number lookup in an in-memory test build. No banking session is required.
  const { build } = await import('vite');
  const { default: tailwind } = await import('@tailwindcss/vite');
  const { default: solid } = await import('vite-plugin-solid');
  const { resolve } = await import('node:path');
  const result = await build({
    configFile: false,
    logLevel: 'error',
    resolve: { alias: { '@': resolve('src') } },
    plugins: [tailwind(), solid(), {
      name: 'synthetic-number-lookup',
      enforce: 'pre',
      resolveId(source, importer) {
        if (importer?.endsWith('/src/components/NumberReview.tsx') && source.endsWith('/citiVanApi')) {
          return '\0test-card-numbers';
        }
      },
      load(id) {
        if (id !== '\0test-card-numbers') return;
        return `
          export class CardNumberUnavailable extends Error {}
          export async function fetchVirtualCardNumber(card) {
            if (card.id === 'B') throw new CardNumberUnavailable();
            return '0000 0000 0000 1234';
          }
        `;
      },
    }],
    build: { write: false, lib: { entry: 'src/index.tsx', name: 'Fixture', formats: ['iife'] } },
  });
  const bundle = Array.isArray(result) ? result[0] : result;
  const item = { ...card('A'), cardNickName: '=SUM(1,2) "sample"' };
  const { page, refresh } = await dashboard(t, [
    { virtualCardList: [item, card('B', 'DEACTIVATED')] },
  ], { content: bundle.output.find(file => file.type === 'chunk').code });
  await refresh();
  await page.getByText('Updated 2 cards.').waitFor();
  await page.getByText('Review numbers (2)').click();
  await page.getByText('Reveal all numbers').click();
  await page.getByText('0000 0000 0000 1234').waitFor();
  await page.getByText(/1 of 2 available/).waitFor();
  page.once('dialog', dialog => dialog.accept());
  const download = page.waitForEvent('download');
  await page.getByText('Export CSV (1)').click();
  const { readFile } = await import('node:fs/promises');
  const csv = await readFile(await (await download).path(), 'utf8');
  assert.equal(csv.split('\r\n').length, 2);
  assert.match(csv, /"'=SUM\(1,2\) ""sample"""/);
  assert.match(csv, /"0000 0000 0000 1234"/);
  assert.doesNotMatch(csv, /CVV|999|Card B/i);
  await page.keyboard.press('Escape');
  await page.getByText('Review numbers (2)').click();
  assert.equal(await page.getByText('0000 0000 0000 1234').count(), 0);
  assert.equal(await page.getByText('Export CSV (0)').isDisabled(), true);
});

test('stopping a batch permits only the request already in flight', async t => {
  const cards = [card('A'), card('B'), card('C')];
  const { page, refresh } = await dashboard(t, [
    { virtualCardList: cards },
    { virtualCardList: [card('A', 'DEACTIVATED'), ...cards.slice(1)] },
  ]);
  const sent = [];
  let finish;
  const gate = new Promise(resolve => { finish = resolve; });
  await page.route('**/customers/deactivate', async route => {
    sent.push(route.request().postDataJSON().uuid);
    await gate;
    await route.fulfill({ json: { responseStatus: 'SUCCESS' } });
  });
  await refresh();
  await page.getByText('Updated 3 cards.').waitFor();
  await page.getByLabel('Select all active (3)').check();
  await page.getByText('Deactivate selected (3)').click();
  await page.getByText('Confirm deactivation (3)').click();
  await page.getByText('Stop after current card').click();
  finish();
  await page.getByText(/1 of 3 deactivated. 2 skipped/).waitFor();
  assert.deepEqual(sent, ['A']);
});

for (const fallback of [false, true]) {
  test(`in-page sign-in, logout and re-entry without reloading (${fallback ? 'polling' : 'Navigation API'})`, async t => {
    const page = await browser.newPage();
    t.after(() => page.close());
    page.setDefaultTimeout(3000);
    const unexpected = [];
    await page.route('**/*', route => {
      if (!route.request().isNavigationRequest()) unexpected.push(route.request().url());
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><body>Sign in</body>' });
    });
    await page.goto('https://online.citi.com/US/login');
    if (fallback) await page.evaluate(() => Object.defineProperty(window, 'navigation', { value: undefined }));
    await page.addScriptTag({ path: 'dist/citi-virtual-card-helper.user.js' });
    const host = page.locator('#citi-virtual-card-helper-root');
    const launcher = page.getByLabel('Open Citi Virtual Card Helper');
    assert.equal(await host.count(), 0);
    await page.evaluate(() => history.pushState({}, '', '/US/ag/dashboard/summary?from=login'));
    await launcher.click();
    await page.getByRole('searchbox').fill('old session');
    await page.evaluate(() => history.replaceState({}, '', '/US/ag/dashboard/summary/#cards'));
    assert.equal(await host.count(), 1);
    assert.equal(await page.getByRole('searchbox').inputValue(), 'old session');
    await page.evaluate(() => history.replaceState({}, '', '/US/logout'));
    await host.waitFor({ state: 'detached' });
    await page.evaluate(() => history.pushState({}, '', '/US/ag/dashboard/summary'));
    await launcher.click();
    assert.equal(await page.getByRole('searchbox').inputValue(), '');
    await page.goBack();
    await host.waitFor({ state: 'detached' });
    await page.goForward();
    await launcher.waitFor();
    assert.equal(await host.count(), 1);
    assert.deepEqual(unexpected, []);
  });
}

test('repcard root and subpages share one launcher with the summary page', async t => {
  const { page, requests } = await dashboard(t, []);
  const host = page.locator('#citi-virtual-card-helper-root');
  await page.keyboard.press('Escape');
  for (const path of ['/US/nga/repcard/', '/US/nga/repcard/step/2?test=1#details', '/US/nga/repcard']) {
    await page.evaluate(url => history.pushState({}, '', url), path);
    await page.getByLabel('Open Citi Virtual Card Helper').click();
    assert.equal(await host.count(), 1);
    await page.keyboard.press('Escape');
  }
  await page.evaluate(() => history.replaceState({}, '', '/US/nga/repcard-other/'));
  await host.waitFor({ state: 'detached' });
  await page.evaluate(() => history.replaceState({}, '', '/US/nga/repcard/start'));
  await page.reload();
  await page.addScriptTag({ path: 'dist/citi-virtual-card-helper.user.js' });
  await page.getByLabel('Open Citi Virtual Card Helper').click();
  assert.equal(await host.count(), 1);
  assert.equal(requests.length, 0);
});
