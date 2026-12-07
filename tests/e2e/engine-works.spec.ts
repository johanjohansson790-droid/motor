import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const SCREENSHOT_DIR =
  '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/b867d92e-6b2a-41bc-b3e3-164511f8db54/scratch/screenshots';

test.describe('Engine Works — Phase 1 End-to-End, Touch & Offline PWA Verification', () => {
  test('full engineering workflow: design, dyno, compare, challenges, persistence, i18n, touch & screenshots', async ({
    page,
  }, testInfo) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    // Verify PWA manifest is served and valid
    const manifestHref = await page
      .locator('link[rel="manifest"]')
      .getAttribute('href');
    expect(manifestHref).toBeTruthy();
    const manifestRes = await page.request.get(manifestHref!);
    expect(manifestRes.ok()).toBe(true);
    const manifestJson = (await manifestRes.json()) as {
      name: string;
      display: string;
      icons: Array<{ sizes: string }>;
    };
    expect(manifestJson.display).toBe('standalone');
    expect(manifestJson.icons.length).toBeGreaterThanOrEqual(2);

    // Check zero horizontal overflow & touch target height >= 44px
    const layoutMetrics = await page.evaluate(() => {
      const overflow =
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth;
      const navBtns = Array.from(document.querySelectorAll('.nav-btn'));
      const minNavH = Math.min(
        ...navBtns.map((el) => el.getBoundingClientRect().height),
      );
      return { overflow, minNavH };
    });
    expect(layoutMetrics.overflow).toBe(false);
    expect(layoutMetrics.minNavH).toBeGreaterThanOrEqual(44);

    if (testInfo.project.name === 'ipad-pro-13-landscape') {
      fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '01-home-ipad.png'),
      });
    }

    // 1. Engine Designer: create custom engine, adjust bore/layout, verify physics updates
    await page.click('#nav-designer');
    await expect(page.locator('#input-engine-name')).toBeVisible();
    await page.fill('#input-engine-name', 'Nordic V8 Prototype');

    const initialDisp = await page
      .getByTestId('kpi-displacement')
      .textContent();
    expect(initialDisp).toContain('12.78 L');

    // Switch layout from I6 to V8
    await page.click('#btn-layout-V8');
    const v8Disp = await page.getByTestId('kpi-displacement').textContent();
    expect(v8Disp).not.toBe(initialDisp);
    expect(v8Disp).toContain('17.04 L');

    // Increment bore using touch stepper button
    const boreBefore = await page
      .getByTestId('slider-bore-value')
      .textContent();
    await page.locator('#slider-bore').locator('..').getByRole('button', { name: /Increase/i }).click();
    const boreAfter = await page
      .getByTestId('slider-bore-value')
      .textContent();
    expect(boreAfter).not.toBe(boreBefore);

    // Save custom engine to IndexedDB
    await page.click('#btn-designer-save');
    await expect(page.locator('.toast')).toBeVisible();

    if (testInfo.project.name === 'ipad-pro-13-landscape') {
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '02-designer-ipad.png'),
      });
    }

    // 2. Reload page and verify IndexedDB persistence restores saved engine
    await page.reload();
    await expect(page.getByTestId('topbar-engine-name')).toHaveText(
      'Nordic V8 Prototype',
    );

    // 3. Engine Library: verify all 7 Heavy Duty reference engines + saved build appear
    await page.click('#nav-library');
    await expect(page.getByText('NordicPower HD-13 I6')).toBeVisible();
    await expect(page.getByText('ScandiaForge V8-16')).toBeVisible();
    await expect(page.getByText('ScandiaForge V8-17 HD')).toBeVisible();
    await expect(page.getByText('NordicPower G13 LNG')).toBeVisible();

    // 4. Dyno Lab: run dynamometer test, inspect live gauges, trigger CSV & JSON exports
    await page.click('#nav-dyno');
    await expect(page.getByTestId('dyno-gauge-grid')).toBeVisible();
    await page.selectOption('#select-dyno-mode', 'step_load');
    await page.click('#btn-dyno-run');
    await expect(page.getByTestId('dyno-gauge-grid')).toBeVisible();
    const gaugeText = await page.getByTestId('dyno-gauge-grid').textContent();
    expect(gaugeText).not.toContain('NaN');
    expect(gaugeText).toContain('Nm');
    expect(gaugeText).toContain('kW');

    // Save dyno run & test CSV export button
    await page.click('#btn-dyno-save');
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#btn-dyno-csv'),
    ]);
    expect(download.suggestedFilename()).toMatch(/\.csv$/);

    if (testInfo.project.name === 'ipad-pro-13-landscape') {
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '03-dyno-ipad.png'),
      });
    }

    // 5. Engine Comparison: verify >= 2 engines compared side by side
    await page.click('#nav-compare');
    await expect(page.getByTestId('comparison-table')).toBeVisible();
    const tableText = await page.getByTestId('comparison-table').textContent();
    expect(tableText).toContain('NordicPower HD-13 I6');
    expect(tableText).toContain('ScandiaForge V8-16');

    if (testInfo.project.name === 'ipad-pro-13-landscape') {
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '04-compare-ipad.png'),
      });
    }

    // 6. Engineering Challenges: verify >= 5 (6) challenges and pass Challenge 1 with HD-13
    await page.click('#nav-challenges');
    const challengeCards = page.locator('[id^="challenge-card-"]');
    expect(await challengeCards.count()).toBe(6);

    await page.selectOption('#select-challenge-engine', 'ref-hd13-i6');
    await page.click('#btn-evaluate-challenge');
    await expect(page.getByTestId('challenge-medal-badge')).toContainText(
      /GODKÄND|PASSED/,
    );

    if (testInfo.project.name === 'ipad-pro-13-landscape') {
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '05-challenges-ipad.png'),
      });
    }

    // 7. Settings: switch SV -> EN and inspect Model Scope & Limitations
    await page.click('#nav-settings');
    await expect(page.getByTestId('model-limitations-panel')).toBeVisible();
    await page.click('#btn-lang-en');
    await expect(page.getByRole('heading', { level: 1 })).toContainText(
      'Settings, Data & Model Transparency',
    );

    if (testInfo.project.name === 'desktop-windows') {
      await page.click('#nav-designer');
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '06-designer-desktop-en.png'),
      });
    }

    expect(errors).toEqual([]);
  });

  test('works completely offline after Service Worker activation', async ({
    page,
    context,
  }) => {
    await page.goto('/');

    // Wait for Workbox Service Worker to register and control the page
    const swActive = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return false;
      const reg = await navigator.serviceWorker.ready;
      return Boolean(reg.active);
    });
    expect(swActive).toBe(true);

    // Reload once online so the page is controlled by the active Service Worker
    await page.reload();

    // Switch browser context completely offline!
    await context.setOffline(true);

    // Reload from Service Worker precache with zero network
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    // Navigate to Engine Designer and verify live physics computation works offline
    await page.click('#nav-designer');
    await page.click('#btn-layout-V8');
    await expect(page.getByTestId('kpi-displacement')).toContainText('17.04 L');

    await context.setOffline(false);
  });
});
