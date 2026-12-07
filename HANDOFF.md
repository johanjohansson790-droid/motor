# HANDOFF.md — Överlämningsdokument för fortsatt utveckling (Fas 2+)

Detta dokument är utformat så att en ny utvecklare eller AI-agent omedelbart kan ta över **Engine Works** utan att behöva läsa igenom hela historiken.

---

## 1. Aktuellt läge (Fas 1 komplett)

* **Version**: `0.1.0` — Fas 1 (Fundament och spelbar MVP) är **färdig, byggd och helt verifierad**.
* **Repository**: `johanjohansson790-droid/motor` (branch `main`, pushad till `origin/main`).
* **Verifieringsstatus**:
  * `npm run typecheck`: 0 fel (strict TS + `noUncheckedIndexedAccess`).
  * `npm run test:unit`: 7/7 testsviter, 25/25 tester godkända.
  * `npm run build`: Ren produktionsbundle (`dist/`), Workbox Service Worker med 15 precachade resurser (574 KiB).
  * `npm run test:e2e`: 4/4 Playwright-tester godkända på `ipad-pro-13-landscape` (`1366×1024`, touch, 2× DPR) och `desktop-windows` (`1440×900`), inklusive äkta offline-omstart via Service Worker.
  * Visuell granskning av 6 skärmdumpar genomförd; 5 upptäckta UI-detaljer (canvas textklippning, KPI-radbrytning, nav-bredd, Y-axelmarginal och engelsk tabellrubrik) åtgärdade och återverifierade.

---

## 2. Viktiga tekniska beslut (Se även `docs/adr/`)

1. **Total UI-frikoppling i `src/sim/`**: All fysik körs i SI-enheter, saknar React/DOM-beroenden och är deterministisk.
2. **Ingen dubbelräkning**: `IMEP_gross` kommer ur Dual-cykel + väggvärmeförlust; `PMEP` dras av separat från `FMEP` (modifierad Chen-Flynn); `BMEP` härleds rent. Turbo-compound drar sin axeleffekt direkt från resterande avgasentalpi så 1:a huvudsatsens energibalans alltid håller (`< 1e-6`).
3. **Tunglastbils-ECU**: `src/sim/ecu/ecuModel.ts` tillämpar konstant-effektformning från `0.84 * governedPeakPowerRpm` till `governedPeakPowerRpm`, vilket matchar verkliga europeiska tungmotorer (Volvo D13/D16, Scania DC16) inom ±1–4 %.
4. **2D CAD i Fas 1, Three.js 3D i Fas 3**: `EngineCrossSectionCanvas.tsx` ger exakt skalad kolv-/vevstaksanimation i Fas 1 utan premature Three.js-overhead; `src/sim/boundaries/futureSystems.ts` definierar `EngineVisualSnapshot` och `EngineAudioSnapshot` för Fas 3.
5. **Generisk 17 L V8**: `ScandiaForge V8-17 HD` är uttryckligen märkt som kalibrerat generiskt koncept (se `SOURCES.md`), eftersom verkliga 17 L europeiska lastbilsmotorer är I6 (Volvo D17) och Scania V8 är 16,4 L (DC16).

---

## 3. Kända begränsningar (Avsiktliga för Fas 1)

* Fysisk testning på iPad Pro 13" (M5) Safari/PWA återstår (verifierad i headless Chromium med iPad Pro 13" viewport + touch + Service Worker offline).
* Level 1 turbo är kvasi-stationär (inga dynamiska kompressorkartor, surge/choke eller turbolag än).
* Indikator-diagrammet (`DualCyclePVChart`) är en 6-punkts Dual-cykel, inte vevaxelvinkelupplöst Wiebe-förbränning.
* Endast Diesel och HPDI LNG Dual-Fuel är exponerade i UI (för att inte visa oimplementerade bränslen); bensin, CNG, etanol och vätgas tillkommer med egna fysikmodeller i senare faser.
* `npm install` visade en varning om att `esbuild` postinstall blockerades av miljöns `allowScripts`-policy, men `@esbuild/linux-x64`-binären finns och Vite/Vitest bygger och kör felfritt.

---

## 4. Rekommenderade nästa steg (Fas 2 — Avancerad Fysik)

1. **Level 2 Turbosystem (`src/sim/turbo/`)**:
   * Lägg till parametriserade, tydligt märkta syntetiska kompressorkartor ($\dot{m}_{\text{corr}}$ vs. $\pi_c$ med verkningsgradsöar, surge-linje och choke-linje).
   * Inför turbinens rotationsinerti $J_t \frac{d\omega_t}{dt} = T_{\text{turb}} - T_{\text{comp}} - T_{\text{bearing}}$ i `dynamometer.ts` för autentiskt turbolag och transient respons.
2. **Interaktiva 2D/3D ECU-kartor (`src/sim/ecu/` + ny vy `EcuTuningView.tsx`)**:
   * Ersätt skalära ECU-gränser med redigerbara `rpm × load`-tabeller för bränslemängd, SOI, railtryck, laddtrycksmål och temperatur-derating, med 2D-tabell + interaktiv 3D-yta (Canvas/WebGL).
3. **2D BSFC-konturkarta i Dyno Lab**:
   * Generera fullt `rpm × bmep`-rutnät i Web Worker och rendera klassiska BSFC-isolinjer (öar).
4. **Utökade bränslemodeller**:
   * Implementera Otto/tändstiftsmodell (knackgräns / oktantal + tändningstidpunkt) för Bensin, Etanol och CNG i `src/sim/combustion/`.
5. **Komplettera tester**:
   * Lägg till Vitest-tester för surge/choke-detektion, turbolag-stigtid och 2D ECU-kartinterpolering innan ni går vidare till Fas 3.
