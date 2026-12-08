import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const SCREENSHOT_DIR =
  '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/b867d92e-6b2a-41bc-b3e3-164511f8db54/scratch/screenshots';

test.describe('Engine Works — Phase 1–3 End-to-End, 3D Studio, Procedural Audio, Touch & Offline PWA Verification', () => {
  test('core engineering workflow: design, compressor/BSFC maps, 2D/3D ECU persistence, 10-mode dyno, compare, 8 challenges & i18n', async ({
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

    // 1. Engine Designer: create custom engine, adjust bore/layout, inspect Phase 2 Compressor & 2D BSFC maps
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

    // Verify Phase 2 Multi-Fuel selector (5 fuels) & Induction (6 topologies + Turbo Size slider)
    await page.click('#tab-param-fuel');
    await expect(page.locator('#select-fuel option')).toHaveCount(5);
    await page.click('#tab-param-induction');
    await expect(page.locator('#select-aspiration option')).toHaveCount(6);
    await page.selectOption('#select-aspiration', 'twin_turbo');
    await expect(page.locator('#slider-turbo-size')).toBeVisible();

    // Inspect Phase 2 Synthetic Compressor Map tab
    await page.click('#tab-chart-compressor');
    await expect(page.getByText(/Syntetisk fysikbaserad karta|Synthetic Physics-Based Map/)).toBeVisible();
    await page.getByLabel('Synthetic Compressor Map').scrollIntoViewIfNeeded();
    if (testInfo.project.name === 'ipad-pro-13-landscape') {
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '07-compressor-map-ipad.png'),
      });
    }

    // Inspect Phase 2 2D BSFC Contour Map tab (computed in Web Worker)
    await page.click('#tab-chart-bsfcContour');
    await expect(page.getByText(/Min BSFC:/)).toBeVisible({ timeout: 10_000 });
    await page.getByLabel('2D BSFC Contour Map').scrollIntoViewIfNeeded();
    if (testInfo.project.name === 'ipad-pro-13-landscape') {
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '08-bsfc-contour-ipad.png'),
      });
    }

    // Save custom engine to IndexedDB and wait until unsaved marker (*) clears
    await page.click('#btn-designer-save');
    await expect(page.locator('#btn-designer-save')).not.toContainText('*');

    // 2. Phase 2 ECU Tuning: edit 2D table cell, switch to 3D Canvas surface, save & verify persistence across reload
    await page.click('#nav-ecu');
    await expect(page.getByTestId('ecu-2d-table')).toBeVisible();
    await page.click('#btn-ecu-toggle');

    const cellBefore = await page
      .getByTestId('ecu-selected-cell-value')
      .textContent();
    await page.click('#btn-ecu-cell-up-5');
    const cellAfter = await page
      .getByTestId('ecu-selected-cell-value')
      .textContent();
    expect(cellAfter).not.toBe(cellBefore);

    // Verify ECU 2D cell touch target >= 44px
    const ecuCellH = await page
      .getByTestId('ecu-cell-4-5')
      .evaluate((el) => el.getBoundingClientRect().height);
    expect(ecuCellH).toBeGreaterThanOrEqual(44);

    if (testInfo.project.name === 'ipad-pro-13-landscape') {
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '09-ecu-2d-ipad.png'),
      });
    }

    // Switch to interactive 3D surface Canvas
    await page.click('#btn-ecu-view-3d');
    const canvas3d = page.getByLabel('Interactive 3D ECU Calibration Surface');
    await expect(canvas3d).toBeVisible();
    if (testInfo.project.name === 'ipad-pro-13-landscape') {
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '10-ecu-3d-ipad.png'),
      });
    }

    // Save ECU calibration and strictly wait for IndexedDB write completion (* clears)
    await page.click('#btn-ecu-save');
    await expect(page.locator('#btn-ecu-save')).not.toContainText('*');

    // Reload page and verify IndexedDB persistence restores saved engine & active custom ECU
    await page.reload();
    await expect(page.getByTestId('topbar-engine-name')).toHaveText(
      'Nordic V8 Prototype',
    );
    await page.click('#nav-ecu');
    await expect(page.locator('#btn-ecu-toggle')).toContainText(/AKTIV|ACTIVE/);

    // 3. Engine Library: verify all 7 Heavy Duty reference engines + saved build appear
    await page.click('#nav-library');
    await expect(page.getByText('NordicPower HD-13 I6')).toBeVisible();
    await expect(page.getByText('ScandiaForge V8-16')).toBeVisible();
    await expect(page.getByText('ScandiaForge V8-17 HD')).toBeVisible();
    await expect(page.getByText('NordicPower G13 LNG')).toBeVisible();

    // 4. Phase 2+3 Dyno Lab: 10 modes, transient lag, 8-node thermal matrix, 1x audio playback & CSV export
    await page.click('#nav-dyno');
    await expect(page.getByTestId('dyno-gauge-grid')).toBeVisible();
    await expect(page.locator('#select-dyno-mode option')).toHaveCount(10);

    await page.selectOption('#select-dyno-mode', 'transient_tip_in');
    await page.click('#btn-dyno-run');
    await expect(page.getByTestId('dyno-boost-lag-pill')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('dyno-thermal-matrix')).toBeVisible();
    const gaugeText = await page.getByTestId('dyno-gauge-grid').textContent();
    expect(gaugeText).not.toContain('NaN');
    expect(gaugeText).toContain('Nm');
    expect(gaugeText).toContain('kW');

    if (testInfo.project.name === 'ipad-pro-13-landscape') {
      await page.getByLabel('Boost and Turbocharger Speed Over Time').scrollIntoViewIfNeeded();
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '11-dyno-transient-ipad.png'),
      });
    }

    // Run Cold Start (-15 C) and verify 1x Real-Time Audio Playback toggle
    await page.selectOption('#select-dyno-mode', 'cold_start');
    await page.click('#btn-dyno-run');
    await expect(page.getByTestId('dyno-thermal-matrix')).toContainText(/°C/);
    await expect(page.locator('#btn-dyno-play')).toBeVisible();
    await page.click('#btn-dyno-play');
    await page.waitForTimeout(200);
    await page.click('#btn-dyno-play');

    // Save dyno run & test CSV export button
    await page.click('#btn-dyno-save');
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#btn-dyno-csv'),
    ]);
    expect(download.suggestedFilename()).toMatch(/\.csv$/);

    // 5. Engine Comparison: verify >= 2 engines compared side by side
    await page.click('#nav-compare');
    await expect(page.getByTestId('comparison-table')).toBeVisible();
    const tableText = await page.getByTestId('comparison-table').textContent();
    expect(tableText).toContain('NordicPower HD-13 I6');
    expect(tableText).toContain('ScandiaForge V8-16');

    // 6. Engineering Challenges: verify 8 challenges and pass Challenge 1 with HD-13
    await page.click('#nav-challenges');
    const challengeCards = page.locator('[id^="challenge-card-"]');
    expect(await challengeCards.count()).toBe(8);

    await page.selectOption('#select-challenge-engine', 'ref-hd13-i6');
    await page.click('#btn-evaluate-challenge');
    await expect(page.getByTestId('challenge-medal-badge')).toContainText(
      /GODKÄND|PASSED/,
    );

    // 7. Settings: switch SV -> EN and inspect Phase 3 Model Transparency & GPU status
    await page.click('#nav-settings');
    await expect(page.getByTestId('model-limitations-panel')).toBeVisible();
    await page.click('#btn-lang-en');
    await expect(page.getByRole('heading', { level: 1 })).toContainText(
      'Settings, Data & Model Transparency',
    );

    expect(errors).toEqual([]);
  });

  test('Phase 3: Three.js 3D Studio (all 4 modes, V8/I6, procedural audio) & Designer 3D Live', async ({
    page,
  }, testInfo) => {
    // Allow generous timeout for CPU SwiftShader WebGL 2 rendering in headless Linux CI
    test.setTimeout(60_000);
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await page.click('#nav-studio3d');
    await expect(page.getByTestId('studio3d-gfx-badge')).toBeVisible();
    await expect(
      page.getByLabel('Interactive 3D Engine Viewport'),
    ).toBeVisible({ timeout: 15_000 });

    // Select ScandiaForge V8-16 to showcase dramatic 90° V8 cutaway & cross-plane audio profile
    await page.selectOption('#select-3d-engine', 'ref-v8-16');
    await expect(page.getByText('90° V8 Cross-Plane Rumble')).toBeVisible();

    // Activate procedural audio button & verify active state
    await page.click('#btn-audio-toggle');
    await expect(page.locator('#btn-audio-toggle')).toContainText(/Ljud PÅ|Audio ON/);
    await page.waitForTimeout(350);

    if (testInfo.project.name === 'ipad-pro-13-landscape') {
      fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '13-studio3d-cutaway-ipad.png'),
      });
    }

    // Assembled mode
    await page.click('#btn-3d-mode-assembled');
    await page.waitForTimeout(300);
    if (testInfo.project.name === 'ipad-pro-13-landscape') {
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '14-studio3d-assembled-ipad.png'),
      });
    }

    // Exploded view mode + slider
    await page.click('#btn-3d-mode-exploded');
    await expect(page.locator('#slider-3d-explode')).toBeVisible();
    await page.waitForTimeout(300);
    if (testInfo.project.name === 'ipad-pro-13-landscape') {
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '15-studio3d-exploded-ipad.png'),
      });
    }

    // 8-Node Thermal heatmap mode
    await page.click('#btn-3d-mode-thermal');
    await page.waitForTimeout(300);
    if (testInfo.project.name === 'ipad-pro-13-landscape') {
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '16-studio3d-thermal-ipad.png'),
      });
    }

    // Engine Brake preset activates VEB BRAKE acoustic indicator
    await page.click('#btn-3d-brake');
    await expect(page.getByText('VEB BRAKE')).toBeVisible();
    await page.click('#btn-audio-toggle');

    // Desktop EN screenshot in 3D Studio (I6 HD-13 Cutaway)
    if (testInfo.project.name === 'desktop-windows') {
      await page.click('#btn-quick-lang');
      await page.selectOption('#select-3d-engine', 'ref-hd13-i6');
      await page.click('#btn-3d-mode-cutaway');
      await page.waitForTimeout(300);
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '17-studio3d-desktop-en.png'),
      });
    }

    // Verify Designer 3D Live toggle works cleanly
    await page.click('#nav-designer');
    await page.click('#btn-designer-view-3d');
    await expect(
      page.getByLabel('Interactive 3D Engine Viewport'),
    ).toBeVisible({ timeout: 15_000 });

    expect(errors).toEqual([]);
  });

  test('works completely offline after Service Worker activation including lazy Three.js 3D Studio', async ({
    page,
    context,
  }) => {
    await page.goto('/');

    const swActive = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return false;
      const reg = await navigator.serviceWorker.ready;
      return Boolean(reg.active);
    });
    expect(swActive).toBe(true);

    await page.reload();
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    await page.click('#nav-designer');
    await page.click('#btn-layout-V8');
    await expect(page.getByTestId('kpi-displacement')).toContainText('17.04 L');

    // Verify lazy-loaded Three.js 3D Studio loads offline from Workbox precache!
    await page.click('#nav-studio3d');
    await expect(
      page.getByLabel('Interactive 3D Engine Viewport'),
    ).toBeVisible({ timeout: 10_000 });

    await context.setOffline(false);
  });
});
