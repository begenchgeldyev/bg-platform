import assert from 'node:assert/strict';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const baseURL = process.env.SITE_URL || 'http://localhost:8613';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', headless: true });
try {
  for (const width of [320, 768, 1440]) {
    const page = await browser.newPage({ baseURL, viewport: { width, height: 800 } });
    page.setDefaultTimeout(5000);
    await page.route('**/api/ask', (route: { abort(): Promise<void> }) => route.abort());
    await page.goto('/');
    const link = page.locator('footer a[href="/privacy"]');
    await link.press('Enter');
    await page.waitForURL('**/privacy');
    for (const [lang, label, retention] of [
      ['en', 'Privacy', '30 days'],
      ['ru', 'Конфиденциальность', '30 дней'],
    ]) {
      if (lang === 'ru') await page.locator('[data-lang="ru"]').press('Enter');
      await page.locator(`html[lang="${lang}"] main article`).waitFor();
      await page.evaluate(() => document.fonts.ready);
      assert.equal(page.url(), new URL('/privacy', baseURL).href);
      assert.equal(await link.innerText(), label);
      assert.equal((await page.locator('main h1').innerText()).toLowerCase(), label.toLowerCase());
      assert.ok((await page.locator('main').innerText()).includes(retention));
      assert.ok((await page.locator('main').innerText()).includes('FreeIPAPI'));
      assert.equal(await page.locator('dialog:visible,[role="dialog"]:visible').count(), 0);
      assert.ok(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <= innerWidth &&
            Array.from(document.querySelectorAll('footer a')).every((a) => a.getBoundingClientRect().right <= innerWidth),
        ),
      );
    }
    await page.close();
    console.log(`PASS privacy footer, keyboard navigation and EN/RU notice at ${width}px`);
  }
} finally {
  await browser.close();
}
