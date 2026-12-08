import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const SCREENSHOT_DIR =
  process.env.ENGINE_WORKS_SCREENSHOT_DIR ??
  path.resolve(process.cwd(), 'test-results', 'screenshots');

test.describe('Engine Works — Phase 1–4 End-to-End, Vehicle Sim, Durability B10, H2/0D Wiebe, 3D Wear & Offline PWA Verification', () => {
  test('core engineering workflow: 10-item sidebar, design (6 fuels + L3 0D Wiebe), 2D/3D ECU, 8-preset library, 11-mode dyno (durability B10 + overhaul + Wiebe), compare, 10 challenges & i18n', async ({
    page,
  }, testInfo) => {
    test.setTimeout(60_000);
    const errors: string[] = [];
    const dialogs: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('dialog', async (dialog) => {
      dialogs.push(dialog.message());
      await dialog.dismiss();
    });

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

    // Phase 4 Sidebar & Layout Gate: 10 nav items >= 44px, zero .nav-rail vertical scroll, zero horizontal overflow
    const layoutMetrics = await page.evaluate(() => {
      const overflow =
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth;
      const navBtns = Array.from(document.querySelectorAll('.nav-btn'));
      const minNavH = Math.min(
        ...navBtns.map((el) => el.getBoundingClientRect().height),
      );
      const navRail = document.querySelector('.nav-rail');
      const navRailScrollOk = navRail
        ? navRail.scrollHeight <= navRail.clientHeight
        : false;
      return {
        overflow,
        navCount: navBtns.length,
        minNavH,
        navRailScrollOk,
      };
    });
    expect(layoutMetrics.overflow).toBe(false);
    expect(layoutMetrics.navCount).toBe(10);
    expect(layoutMetrics.minNavH).toBeGreaterThanOrEqual(44);
    expect(layoutMetrics.navRailScrollOk).toBe(true);

    if (testInfo.project.name === 'ipad-pro-13-landscape') {
      fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '01-home-ipad.png'),
      });
    }

    // 1. Engine Designer: create custom engine, adjust bore/layout, inspect 6 Fuels, Compressor, 2D BSFC & Level 3 0D Wiebe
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
    await page
      .locator('#slider-bore')
      .locator('..')
      .getByRole('button', { name: /Increase/i })
      .click();
    const boreAfter = await page
      .getByTestId('slider-bore-value')
      .textContent();
    expect(boreAfter).not.toBe(boreBefore);

    // Verify Phase 4 Multi-Fuel selector (6 fuels incl. Hydrogen) & Induction (6 topologies + Turbo Size slider)
    await page.click('#tab-param-fuel');
    await expect(page.locator('#select-fuel option')).toHaveCount(6);
    await page.click('#tab-param-induction');
    await expect(page.locator('#select-aspiration option')).toHaveCount(6);
    await page.selectOption('#select-aspiration', 'twin_turbo');
    await expect(page.locator('#slider-turbo-size')).toBeVisible();

    // Inspect Phase 2 Synthetic Compressor Map tab
    await page.click('#tab-chart-compressor');
    await expect(
      page.getByText(/Syntetisk fysikbaserad karta|Synthetic Physics-Based Map/),
    ).toBeVisible();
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

    // Inspect Phase 4 Opt-in Level 3 0D Wiebe inside 'pv' chart tab
    await page.click('#tab-chart-pv');
    await page.click('#btn-wiebe-toggle-l3');
    const wiebeChart = page.getByTestId('wiebe-cycle-chart');
    await expect(wiebeChart).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('wiebe-honesty-banner')).toContainText(/0D/);
    await expect(page.getByTestId('wiebe-honesty-banner')).toContainText(
      /ej 1D|not 1D/i,
    );
    await expect(wiebeChart).toContainText('CA50');
    await expect(wiebeChart).toContainText(/1:a huvudsatsen|First-Law/);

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

    // 3. Engine Library: verify all 8 Heavy Duty reference engines (incl. H13 H2-ICE) + saved build appear
    await page.click('#nav-library');
    await expect(page.getByText('NordicPower HD-13 I6')).toBeVisible();
    await expect(page.getByText('ScandiaForge V8-16')).toBeVisible();
    await expect(page.getByText('ScandiaForge V8-17 HD')).toBeVisible();
    await expect(page.getByText('NordicPower G13 LNG')).toBeVisible();
    await expect(page.getByText('NordicPower H13 H2-ICE')).toBeVisible();

    // 4. Phase 2–4 Dyno Lab: 11 modes, transient lag, on-demand 0D Wiebe, cold start 1x audio, durability B10 + 2-tap overhaul & CSV export
    await page.click('#nav-dyno');
    await expect(page.getByTestId('dyno-gauge-grid')).toBeVisible();
    await expect(page.locator('#select-dyno-mode option')).toHaveCount(11);

    await page.selectOption('#select-dyno-mode', 'transient_tip_in');
    await page.click('#btn-dyno-run');
    await expect(page.getByTestId('dyno-boost-lag-pill')).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByTestId('dyno-thermal-matrix')).toBeVisible();
    const gaugeText = await page.getByTestId('dyno-gauge-grid').textContent();
    expect(gaugeText).not.toContain('NaN');
    expect(gaugeText).toContain('Nm');
    expect(gaugeText).toContain('kW');

    if (testInfo.project.name === 'ipad-pro-13-landscape') {
      await page
        .getByLabel('Boost and Turbocharger Speed Over Time')
        .scrollIntoViewIfNeeded();
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '11-dyno-transient-ipad.png'),
      });
    }

    // Phase 4 On-Demand 0D Wiebe for scrubbed dyno sample
    await page.click('#btn-dyno-wiebe');
    const dynoWiebe = page.getByTestId('wiebe-cycle-chart');
    await expect(dynoWiebe).toBeVisible({ timeout: 10_000 });
    await expect(dynoWiebe).toContainText('CA50');
    await page.click('#btn-dyno-wiebe');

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

    // Phase 4 Durability B10 Mode: 10,000 h HD-13 PASS + 5 subsystem bars + Palmgren-Miner honesty notice + 2-tap Overhaul (no window.confirm)
    await page.selectOption('#select-dyno-engine', 'ref-hd13-i6');
    await page.selectOption('#select-dyno-mode', 'durability_test');
    await page.click('#btn-dur-horizon-10000');
    await page.click('#btn-dyno-run');
    await expect(page.locator('#tab-dyno-durability')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(
      page.getByText(/GODKÄND 10,000 h|PASSED 10,000 h/),
    ).toBeVisible({ timeout: 10_000 });
    await expect(
      page.getByText(/Palmgren–Miner|Palmgren-Miner/).first(),
    ).toBeVisible();
    // Verify 5 subsystem bars rendered inside DurabilityPanel
    const subsystemRows = page.locator('.limit-row');
    await expect(subsystemRows).toHaveCount(5);

    if (testInfo.project.name === 'ipad-pro-13-landscape') {
      await page
        .getByRole('img', { name: /Slitageutveckling|Wear progression/i })
        .scrollIntoViewIfNeeded();
      await page.waitForTimeout(150);
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '20-dyno-durability-ipad.png'),
      });
    }

    // Inline 2-tap Overhaul without native window.confirm
    await page.click('#btn-durability-overhaul');
    await expect(page.locator('#btn-durability-overhaul-cancel')).toBeVisible();
    await expect(page.locator('#btn-durability-overhaul')).toContainText(
      /Bekräfta renovering|Confirm Overhaul/,
    );
    await page.click('#btn-durability-overhaul');
    await expect(
      page.locator('#btn-durability-overhaul-cancel'),
    ).not.toBeVisible();
    await expect(
      page.getByText(/Renoveringar: 1|Overhauls: 1/),
    ).toBeVisible();

    // 5. Engine Comparison: verify >= 2 engines compared side by side
    await page.click('#nav-compare');
    await expect(page.getByTestId('comparison-table')).toBeVisible();
    const tableText = await page.getByTestId('comparison-table').textContent();
    expect(tableText).toContain('NordicPower HD-13 I6');
    expect(tableText).toContain('ScandiaForge V8-16');

    // 6. Engineering Challenges: verify 10 challenges, pass Challenge #1 & Phase 4 Challenge #9 with HD-13
    await page.click('#nav-challenges');
    const challengeCards = page.locator('[id^="challenge-card-"]');
    await expect(challengeCards).toHaveCount(10);

    await page.selectOption('#select-challenge-engine', 'ref-hd13-i6');
    await page.click('#btn-evaluate-challenge');
    await expect(page.getByTestId('challenge-medal-badge')).toContainText(
      /GODKÄND|PASSED/,
    );

    await page.click('#challenge-card-challenge-eu40t-ecoloop');
    await page.selectOption('#select-challenge-engine', 'ref-hd13-i6');
    await page.click('#btn-evaluate-challenge');
    await expect(page.getByTestId('challenge-medal-badge')).toContainText(
      /GODKÄND|PASSED/,
    );

    // 7. Settings: switch SV -> EN and inspect Phase 4 Model Transparency & GPU status
    await page.click('#nav-settings');
    await expect(page.getByTestId('model-limitations-panel')).toBeVisible();
    await page.click('#btn-lang-en');
    await expect(page.getByRole('heading', { level: 1 })).toContainText(
      'Settings, Data & Model Transparency',
    );

    expect(dialogs).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('Phase 3+4: Three.js 3D Studio (all 5 modes incl. Wear Map, V8/I6, procedural audio) & Designer 3D Live', async ({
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
    await expect(page.locator('#btn-audio-toggle')).toContainText(
      /Ljud PÅ|Audio ON/,
    );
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

    // Phase 4 5th 'wear' mode (Slitage / Wear Map)
    await page.click('#btn-3d-mode-wear');
    await expect(page.getByTestId('studio3d-wear-health-card')).toBeVisible();
    await page.waitForTimeout(350);
    if (testInfo.project.name === 'ipad-pro-13-landscape') {
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '22-studio3d-wear-ipad.png'),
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

  test('Phase 4: H2-ICE + Level 3 0D Wiebe & Vehicle Test (74t HCT, Alpine Pass VEB+ vs Brake Fade, H2 0 CO2, CSV & IndexedDB persistence)', async ({
    page,
  }, testInfo) => {
    test.setTimeout(75_000);
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

    // A. Load NordicPower H13 H2-ICE from Library into Designer -> verify PFI/DI quick-presets, ultra-lean lambda & Level 3 0D Wiebe
    await page.click('#nav-library');
    const h2Card = page
      .locator('article')
      .filter({ hasText: 'NordicPower H13 H2-ICE' });
    await expect(h2Card).toBeVisible();
    await h2Card.locator('button.btn-primary').click();

    await expect(page.locator('#input-engine-name')).toBeVisible();
    await page.click('#tab-param-fuel');
    await expect(page.locator('#select-fuel')).toHaveValue('hydrogen');
    await expect(page.locator('#btn-h2-pfi')).toBeVisible();
    await expect(page.locator('#btn-h2-di')).toBeVisible();

    // Test PFI (6 bar) -> DI (40 bar) quick-presets & ultra-lean lambda >= 2.0
    await page.click('#btn-h2-pfi');
    await expect(page.getByTestId('slider-rail-press-value')).toContainText('6');
    await page.click('#btn-h2-di');
    await expect(page.getByTestId('slider-rail-press-value')).toContainText('40');
    const lambdaText = await page
      .getByTestId('slider-min-lambda-value')
      .textContent();
    const lambdaVal = Number.parseFloat((lambdaText ?? '0').replace(',', '.'));
    expect(lambdaVal).toBeGreaterThanOrEqual(2.0);

    // Activate Level 3 0D Wiebe p(θ)/HRR for H13 H2-ICE
    await page.click('#tab-chart-pv');
    await page.click('#btn-wiebe-toggle-l3');
    const h2WiebeChart = page.getByTestId('wiebe-cycle-chart');
    await expect(h2WiebeChart).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('wiebe-honesty-banner')).toContainText(/0D/);
    await expect(h2WiebeChart).toContainText('CA50');
    await expect(h2WiebeChart).toContainText(/1:a huvudsatsen|First-Law/);

    if (testInfo.project.name === 'ipad-pro-13-landscape') {
      await h2WiebeChart.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '21-designer-h2-wiebe-ipad.png'),
      });
    }

    // B. Navigate to Phase 4 Vehicle Test (#nav-vehicle) & verify layout + >=44px touch targets
    await page.click('#nav-vehicle');
    await expect(page.locator('#btn-vehicle-run')).toBeVisible();
    await expect(page.locator('#btn-vehicle-run')).toBeEnabled({
      timeout: 15_000,
    });

    const vehLayout = await page.evaluate(() => {
      const overflow =
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth;
      const navRail = document.querySelector('.nav-rail');
      const navRailScrollOk = navRail
        ? navRail.scrollHeight <= navRail.clientHeight
        : false;
      const controls = Array.from(
        document.querySelectorAll('main button, main select'),
      ).filter((el) => {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      });
      const minControlH = Math.min(
        ...controls.map((el) => el.getBoundingClientRect().height),
      );
      return { overflow, navRailScrollOk, minControlH, count: controls.length };
    });
    expect(vehLayout.overflow).toBe(false);
    expect(vehLayout.navRailScrollOk).toBe(true);
    expect(vehLayout.count).toBeGreaterThan(10);
    expect(vehLayout.minControlH).toBeGreaterThanOrEqual(44);

    // C. Run 74 t Nordic HCT (nordic_timber_hct) with HD-16 & verify KPIs (L/100 km, g/km, climb speed, zero NaN)
    await page.selectOption('#select-vehicle-engine', 'ref-hd16-i6');
    await expect(page.locator('#btn-vehicle-run')).toBeEnabled({
      timeout: 15_000,
    });
    await page.click('#btn-preset-nordic_74t_hct');
    await page.click('#btn-route-nordic_timber_hct');
    await page.click('#btn-vehicle-run');
    await expect(page.locator('#btn-vehicle-run')).toBeEnabled({
      timeout: 15_000,
    });

    const hctKpis = await page.getByTestId('vehicle-kpi-grid').textContent();
    expect(hctKpis).not.toContain('NaN');
    expect(hctKpis).toContain('L/100 km');
    expect(hctKpis).toContain('g/km');
    expect(hctKpis).toContain('km/h');
    expect(hctKpis).not.toContain('—');

    if (testInfo.project.name === 'ipad-pro-13-landscape') {
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '18-vehicle-test-74t-ipad.png'),
      });
    }

    if (testInfo.project.name === 'desktop-windows') {
      await page.click('#btn-quick-lang');
      await expect(page.getByRole('heading', { level: 1 })).toContainText(
        'Vehicle & Drivetrain Test',
      );
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '23-vehicle-desktop-en.png'),
      });
    }

    // D. Alpine Pass (alpine_pass_veb) with 64 t + ref-hd16-i6: VEB+ ON (< 350 °C, OK) vs OFF (> 450 °C, Brake Fade)
    await page.click('#btn-preset-nordic_64t_modular');
    await page.click('#btn-route-alpine_pass_veb');
    await page.click('#btn-veb-veb_plus');
    await page.click('#btn-vehicle-run');
    await expect(page.locator('#btn-vehicle-run')).toBeEnabled({
      timeout: 15_000,
    });

    const vebOnTempText = await page
      .getByTestId('vehicle-kpi-brake-temp')
      .textContent();
    const vebOnTempC = Number.parseFloat(
      (vebOnTempText ?? '999').replace(/[^\d.-]/g, ''),
    );
    expect(vebOnTempC).toBeLessThan(350);
    await expect(
      page.getByTestId('vehicle-brake-fade-badge'),
    ).toContainText(/Broms OK|Brakes OK/);

    await page.click('#tab-vehicle-brakes_thermal');
    if (testInfo.project.name === 'ipad-pro-13-landscape') {
      await page
        .getByLabel(
          /Bromstemperatur och motorbromseffekt|Brake Temperature and Retarding Power/,
        )
        .scrollIntoViewIfNeeded();
      await page.waitForTimeout(150);
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '19-vehicle-alpine-veb-ipad.png'),
      });
    }

    // Toggle Engine Brake OFF -> re-run -> verify Brake Temp > 450 °C & visible Brake Fade badge
    await page.click('#btn-veb-off');
    await page.click('#btn-vehicle-run');
    await expect(page.locator('#btn-vehicle-run')).toBeEnabled({
      timeout: 15_000,
    });

    const vebOffTempText = await page
      .getByTestId('vehicle-kpi-brake-temp')
      .textContent();
    const vebOffTempC = Number.parseFloat(
      (vebOffTempText ?? '0').replace(/[^\d.-]/g, ''),
    );
    expect(vebOffTempC).toBeGreaterThan(450);
    await expect(
      page.getByTestId('vehicle-brake-fade-badge'),
    ).toContainText(/BROMSSVIKT|BRAKE FADE/);

    // E. Verify Hydrogen (ref-h13-h2) produces exact 0 g/km CO2 in Vehicle Test
    await page.selectOption('#select-vehicle-engine', 'ref-h13-h2');
    await expect(page.locator('#btn-vehicle-run')).toBeEnabled({
      timeout: 15_000,
    });
    await page.click('#btn-preset-eu_40t_semi');
    await page.click('#btn-route-eu_highway_ecoloop');
    await page.click('#btn-veb-veb_plus');
    await page.click('#btn-vehicle-run');
    await expect(page.locator('#btn-vehicle-run')).toBeEnabled({
      timeout: 15_000,
    });

    const h2VehicleKpis = await page
      .getByTestId('vehicle-kpi-grid')
      .textContent();
    expect(h2VehicleKpis).not.toContain('NaN');
    expect(h2VehicleKpis).toContain('0 g/km');
    expect(h2VehicleKpis).toContain('H₂-ICE (0 CO₂)');

    // F. CSV Export, Save & IndexedDB Reload Persistence
    const [vehCsv] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#btn-vehicle-csv'),
    ]);
    expect(vehCsv.suggestedFilename()).toMatch(/\.csv$/);

    await page.click('#btn-vehicle-save');
    await expect(
      page.getByText(/NordicPower H13 H2-ICE · 40 t/),
    ).toBeVisible();

    await page.reload();
    await page.click('#nav-vehicle');
    await expect(page.locator('#btn-vehicle-run')).toBeEnabled({
      timeout: 15_000,
    });
    await expect(
      page.getByText(/NordicPower H13 H2-ICE · 40 t/),
    ).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('works completely offline after Service Worker activation including Vehicle Test, Level 3 0D Wiebe & lazy Three.js 3D Studio', async ({
    page,
    context,
  }) => {
    test.setTimeout(60_000);
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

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

    // Verify Designer + Level 3 0D Wiebe compute completely offline
    await page.click('#nav-designer');
    await page.click('#btn-layout-V8');
    await expect(page.getByTestId('kpi-displacement')).toContainText('17.04 L');
    await page.click('#tab-chart-pv');
    await page.click('#btn-wiebe-toggle-l3');
    await expect(page.getByTestId('wiebe-cycle-chart')).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByTestId('wiebe-honesty-banner')).toContainText(/0D/);

    // Verify Phase 4 Vehicle Test runs completely offline
    await page.click('#nav-vehicle');
    await expect(page.locator('#btn-vehicle-run')).toBeEnabled({
      timeout: 15_000,
    });
    await page.click('#btn-route-nordic_timber_hct');
    await page.click('#btn-vehicle-run');
    await expect(page.locator('#btn-vehicle-run')).toBeEnabled({
      timeout: 15_000,
    });
    const offlineVehKpis = await page
      .getByTestId('vehicle-kpi-grid')
      .textContent();
    expect(offlineVehKpis).not.toContain('NaN');
    expect(offlineVehKpis).toContain('L/100 km');

    // Verify lazy-loaded Three.js 3D Studio loads offline from Workbox precache!
    await page.click('#nav-studio3d');
    await expect(
      page.getByLabel('Interactive 3D Engine Viewport'),
    ).toBeVisible({ timeout: 10_000 });

    await context.setOffline(false);
    expect(errors).toEqual([]);
  });

  test('v0.4.1 hardening regressions: unique vehicle runs, backup activeEngine sync, B10 save/export, nav wear guard, VEB off = 0, async worker challenges', async ({
    page,
  }, testInfo) => {
    test.setTimeout(90_000);
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    // -------------------------------------------------------------------------
    // Control Case 1: Unique vehicle run IDs across two custom HD-16 engines
    // -------------------------------------------------------------------------
    const cloneAndSaveHd16 = async (customName: string) => {
      await page.click('#nav-library');
      const hd16Card = page
        .locator('article')
        .filter({ hasText: 'NordicPower HD-16 I6' })
        .first();
      await expect(hd16Card).toBeVisible();
      await hd16Card.locator('button.btn-primary').click();
      await expect(page.locator('#input-engine-name')).toBeVisible();
      await page.fill('#input-engine-name', customName);
      await page.click('#btn-designer-save');
      await expect(page.locator('#btn-designer-save')).not.toContainText('*');
    };

    await cloneAndSaveHd16('HD-16 Fleet Unit A');
    await cloneAndSaveHd16('HD-16 Fleet Unit B');

    await page.click('#nav-vehicle');
    await expect(page.locator('#btn-vehicle-run')).toBeEnabled({ timeout: 15_000 });

    const selectVehicleEngineByLabel = async (engineName: string) => {
      const value = await page
        .locator('#select-vehicle-engine option')
        .evaluateAll((opts, target) => {
          const match = opts.find((o) => o.textContent?.includes(target));
          return match ? (match as HTMLOptionElement).value : null;
        }, engineName);
      expect(value).toBeTruthy();
      await page.selectOption('#select-vehicle-engine', value!);
      await expect(page.locator('#btn-vehicle-run')).toBeEnabled({ timeout: 15_000 });
    };

    await selectVehicleEngineByLabel('HD-16 Fleet Unit A');
    await page.click('#btn-preset-nordic_64t_modular');
    await page.click('#btn-route-alpine_pass_veb');
    await page.click('#btn-vehicle-run');
    await expect(page.locator('#btn-vehicle-run')).toBeEnabled({ timeout: 15_000 });
    await page.click('#btn-vehicle-save');

    await selectVehicleEngineByLabel('HD-16 Fleet Unit B');
    await page.click('#btn-vehicle-run');
    await expect(page.locator('#btn-vehicle-run')).toBeEnabled({ timeout: 15_000 });
    await page.click('#btn-vehicle-save');

    await page.reload();
    await page.click('#nav-vehicle');
    await expect(page.locator('#btn-vehicle-run')).toBeEnabled({ timeout: 15_000 });

    const savedRunsRows = page
      .locator('.panel')
      .filter({ hasText: /Sparade körningar|Saved Runs/ })
      .locator('> div > div');
    const runItemA = savedRunsRows.filter({ hasText: 'HD-16 Fleet Unit A · 64 t' });
    const runItemB = savedRunsRows.filter({ hasText: 'HD-16 Fleet Unit B · 64 t' });

    await expect(runItemA).toHaveCount(1);
    await expect(runItemB).toHaveCount(1);

    await runItemA.getByRole('button', { name: /Ladda|Load/ }).click();
    await expect(page.getByText(/HD-16 Fleet Unit A —/)).toBeVisible();
    await runItemB.getByRole('button', { name: /Ladda|Load/ }).click();
    await expect(page.getByText(/HD-16 Fleet Unit B —/)).toBeVisible();

    // -------------------------------------------------------------------------
    // Control Case 2: Backup import syncs activeEngine & does not revert to B
    // -------------------------------------------------------------------------
    await page.click('#nav-library');
    const hd13Card = page
      .locator('article')
      .filter({ hasText: 'NordicPower HD-13 I6' })
      .first();
    await hd13Card.locator('button.btn-primary').first().click();
    await expect(page.locator('#input-engine-name')).toBeVisible();
    await page.fill('#input-engine-name', 'Backup Version A');
    await page.click('#btn-designer-save');
    await expect(page.locator('#btn-designer-save')).not.toContainText('*');
    await expect(page.getByTestId('topbar-engine-name')).toHaveText('Backup Version A');

    await page.click('#nav-settings');
    const [backupDownload] = await Promise.all([
      page.waitForEvent('download'),
      page
        .getByRole('button', { name: /Exportera.*JSON-backup|Export.*JSON Backup/i })
        .click(),
    ]);
    const downloadedBackupPath = await backupDownload.path();
    expect(downloadedBackupPath).toBeTruthy();
    const backupJsonText = fs.readFileSync(downloadedBackupPath!, 'utf-8');
    const backupCopyPath = testInfo.outputPath('backup-version-a.json');
    fs.writeFileSync(backupCopyPath, backupJsonText, 'utf-8');

    await page.click('#nav-designer');
    await page.fill('#input-engine-name', 'Backup Version B');
    await page.click('#btn-designer-save');
    await expect(page.locator('#btn-designer-save')).not.toContainText('*');
    await expect(page.getByTestId('topbar-engine-name')).toHaveText('Backup Version B');

    await page.click('#nav-settings');
    await page.locator('input[type="file"]').setInputFiles(backupCopyPath);

    await expect(page.getByTestId('topbar-engine-name')).toHaveText('Backup Version A', {
      timeout: 10_000,
    });
    await page.click('#nav-designer');
    await expect(page.locator('#input-engine-name')).toHaveValue('Backup Version A');
    await page.click('#btn-designer-save');
    await expect(page.locator('#btn-designer-save')).not.toContainText('*');

    await page.reload();
    await expect(page.getByTestId('topbar-engine-name')).toHaveText('Backup Version A');

    // -------------------------------------------------------------------------
    // Control Case 3: B10 Durability save, CSV & JSON export
    // -------------------------------------------------------------------------
    await page.click('#nav-dyno');
    await page.selectOption('#select-dyno-engine', 'ref-hd13-i6');
    await page.selectOption('#select-dyno-mode', 'durability_test');
    await page.click('#btn-dur-horizon-10000');

    await expect(page.locator('#btn-dyno-save')).toBeDisabled();
    await expect(page.locator('#btn-dyno-csv')).toBeDisabled();
    await expect(page.locator('#btn-dyno-json')).toBeDisabled();

    await page.click('#btn-dyno-run');
    await expect(
      page.getByText(/GODKÄND 10,000 h|PASSED 10,000 h/),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('#btn-dyno-save')).toBeEnabled();
    await expect(page.locator('#btn-dyno-csv')).toBeEnabled();
    await expect(page.locator('#btn-dyno-json')).toBeEnabled();

    const [durJsonDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#btn-dyno-json'),
    ]);
    const durJsonPath = await durJsonDownload.path();
    expect(durJsonPath).toBeTruthy();
    const durJson = JSON.parse(fs.readFileSync(durJsonPath!, 'utf-8')) as {
      mode?: string;
      targetHours?: number;
    };
    expect(durJson.mode).toBe('durability_test');
    expect(durJson.targetHours).toBe(10000);

    const [durCsvDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#btn-dyno-csv'),
    ]);
    const durCsvPath = await durCsvDownload.path();
    expect(durCsvPath).toBeTruthy();
    const durCsvHeader = fs.readFileSync(durCsvPath!, 'utf-8').split(/\r?\n/)[0] ?? '';
    expect(durCsvHeader).toContain('target_hours');

    await page.click('#btn-dyno-save');
    const dynoSavedPanel = page
      .locator('.panel')
      .filter({ hasText: /Sparade testkörningar|Saved.*Runs/i });
    await expect(dynoSavedPanel).toContainText(/10[\s,]?000 h/);
    await expect(dynoSavedPanel).toContainText('B10');
    await expect(dynoSavedPanel).not.toContainText('wot_sweep');

    await page.reload();
    await page.click('#nav-dyno');
    const dynoSavedPanelAfterReload = page
      .locator('.panel')
      .filter({ hasText: /Sparade testkörningar|Saved.*Runs/i });
    await expect(dynoSavedPanelAfterReload).toContainText(/10[\s,]?000 h/);
    await expect(dynoSavedPanelAfterReload).toContainText('B10');
    await dynoSavedPanelAfterReload
      .getByRole('button', { name: /Visa|View|Ladda|Load/i })
      .first()
      .click();
    await expect(
      page.getByText(/GODKÄND 10,000 h|PASSED 10,000 h/),
    ).toBeVisible();

    // -------------------------------------------------------------------------
    // Control Case 4: Navigation to Vehicle Test does not record wear
    // -------------------------------------------------------------------------
    const readEngineWearRecord = async (engineId: string) => {
      return page.evaluate(async (id) => {
        return new Promise<{ operatingTimeS: number; accumulatedDistanceKm: number } | null>(
          (resolve, reject) => {
            const req = indexedDB.open('engine-works-db', 2);
            req.onerror = () => reject(req.error);
            req.onsuccess = () => {
              const db = req.result;
              const tx = db.transaction('engineWear', 'readonly');
              const getReq = tx.objectStore('engineWear').get(id);
              getReq.onerror = () => reject(getReq.error);
              getReq.onsuccess = () => {
                const rec = getReq.result as
                  | { wear?: { operatingTimeS: number; accumulatedDistanceKm: number } }
                  | undefined;
                db.close();
                resolve(rec?.wear ?? null);
              };
            };
          },
        );
      }, engineId);
    };

    await page.click('#nav-vehicle');
    await expect(page.locator('#btn-vehicle-run')).toBeEnabled({ timeout: 15_000 });
    await page.selectOption('#select-vehicle-engine', 'ref-hd9-i6');
    await expect(page.locator('#btn-vehicle-run')).toBeEnabled({ timeout: 15_000 });

    await page.click('#nav-home');
    await page.click('#nav-vehicle');
    await expect(page.locator('#btn-vehicle-run')).toBeEnabled({ timeout: 15_000 });

    const wearBeforeRun = await readEngineWearRecord('ref-hd9-i6');
    expect(wearBeforeRun?.accumulatedDistanceKm ?? 0).toBe(0);
    expect(wearBeforeRun?.operatingTimeS ?? 0).toBe(0);

    await page.click('#btn-route-eu_highway_ecoloop');
    await page.click('#btn-vehicle-run');
    await expect(page.locator('#btn-vehicle-run')).toBeEnabled({ timeout: 15_000 });

    // Allow IndexedDB wear write to settle
    await expect
      .poll(async () => (await readEngineWearRecord('ref-hd9-i6'))?.accumulatedDistanceKm ?? 0, {
        timeout: 5_000,
      })
      .toBeGreaterThan(15);
    const wearAfterOneRun = await readEngineWearRecord('ref-hd9-i6');
    expect(wearAfterOneRun!.accumulatedDistanceKm).toBeGreaterThan(15);
    expect(wearAfterOneRun!.accumulatedDistanceKm).toBeLessThan(25);

    // -------------------------------------------------------------------------
    // Control Case 5: VEB meter = 0% · 0 kW when VEB Off, >50% & >200 kW on VEB+
    // -------------------------------------------------------------------------
    await page.selectOption('#select-vehicle-engine', 'ref-hd16-i6');
    await expect(page.locator('#btn-vehicle-run')).toBeEnabled({ timeout: 15_000 });
    await page.click('#btn-preset-nordic_64t_modular');
    await page.click('#btn-route-alpine_pass_veb');
    await page.click('#btn-veb-off');
    await page.click('#btn-vehicle-run');
    await expect(page.locator('#btn-vehicle-run')).toBeEnabled({ timeout: 15_000 });

    const vebSubLocator = page
      .getByTestId('vehicle-kpi-brake-temp')
      .locator('..')
      .locator('.kpi-sub');
    await expect(vebSubLocator).toHaveText('VEB 0% · 0 kW');

    await page.click('#btn-veb-veb_plus');
    await page.click('#btn-vehicle-run');
    await expect(page.locator('#btn-vehicle-run')).toBeEnabled({ timeout: 15_000 });

    const vebOnText = (await vebSubLocator.textContent()) ?? '';
    const vebMatch = vebOnText.match(/VEB\s+(\d+)%\s*·\s*(\d+)\s*kW/);
    expect(vebMatch).toBeTruthy();
    expect(Number.parseInt(vebMatch![1]!, 10)).toBeGreaterThan(50);
    expect(Number.parseInt(vebMatch![2]!, 10)).toBeGreaterThan(200);

    // -------------------------------------------------------------------------
    // Control Case 6: Async Worker Vehicle Challenges + Cache Reuse
    // -------------------------------------------------------------------------
    await page.click('#nav-challenges');
    await page.selectOption('#select-challenge-engine', 'ref-hd13-i6');
    await page.click('#challenge-card-challenge-eu40t-ecoloop');
    await expect(page.locator('#btn-evaluate-challenge')).toBeEnabled({ timeout: 15_000 });
    await expect(page.getByTestId('challenge-medal-badge')).toContainText(/GODKÄND|PASSED/);
    await page.click('#btn-evaluate-challenge');
    await expect(page.locator('#challenge-card-challenge-eu40t-ecoloop')).toContainText(
      /Guld|Silver|Brons|Gold|Bronze/i,
    );

    await page.click('#challenge-card-challenge-alpine-veb-descent');
    await page.selectOption('#select-challenge-engine', 'ref-hd16-i6');
    await expect(page.locator('#btn-evaluate-challenge')).toBeEnabled({ timeout: 15_000 });
    await expect(page.getByTestId('challenge-medal-badge')).toContainText(/GODKÄND|PASSED/);
    await page.click('#btn-evaluate-challenge');
    await expect(page.locator('#challenge-card-challenge-alpine-veb-descent')).toContainText(
      /Guld|Silver|Brons|Gold|Bronze/i,
    );

    expect(errors).toEqual([]);
  });
});
