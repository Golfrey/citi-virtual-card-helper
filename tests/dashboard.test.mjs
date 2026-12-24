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

async function dashboard(t, responses) {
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
  await page.goto('https://example.test/');
  async function open() {
    await page.addScriptTag({ path: 'dist/citi-virtual-card-helper.user.js' });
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
  assert.ok(await page.locator('dialog').evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.keyboard.press('Escape');
  await page.locator('dialog').waitFor({ state: 'hidden' });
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
  await page.locator('dialog').waitFor({ state: 'hidden' });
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
  assert.equal(await page.locator('dialog').isVisible(), false);
  await launcher.click();
  await page.locator('dialog').waitFor();
});
