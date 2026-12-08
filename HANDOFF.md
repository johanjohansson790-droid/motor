# HANDOFF.md — Överlämningsdokument för fortsatt utveckling (Fas 4+)

Detta dokument är utformat så att en ny utvecklare eller AI-agent omedelbart kan ta över **Engine Works** utan att behöva läsa igenom hela historiken.

---

## 1. Aktuellt läge (Fas 3 komplett — `v0.3.0`)

* **Version**: `0.3.0` — Fas 3 (Visuell 3D-Motor & Procedurbaserat Motorljud) är **färdig, byggd och fullständigt verifierad**.
* **Repository**: `johanjohansson790-droid/motor` (branch `main`).
* **Verifieringsstatus**:
  * `npm run typecheck`: 0 fel (strict TS + `noUncheckedIndexedAccess`).
  * `npm run test:unit`: **12/12 testsviter, 44/44 tester godkända** (inkl. 3D-cylinderkinematik för alla 9 arkitekturer, exakt låst vevstakslängd, ventillyft, 8-noders termisk RGB samt procedurakustik för I6 vs 90° V8, dieselknatter, turbovissling, surge och motorbroms).
  * `npm run build`: Ren produktionsbuild med separat lazy-laddad `three-vendor`-chunk (`137,6 kB` gzip) och Workbox Service Worker med 17 precachade offline-resurser (`1,26 MB`).
  * `npm run test:e2e`: **6/6 Playwright-tester godkända** (3 sviter × 2 projekt: `ipad-pro-13-landscape` `1366×1024`, touch, 2× DPR och `desktop-windows` `1440×900`), inkl. alla 4 3D-visningslägen, ljudaktivering, Designer 3D Live, Dyno 1× uppspelning och äkta offline-laddning av Three.js 3D Studio.

---

## 2. Viktiga tekniska beslut (Se `docs/adr/001`–`006`)

1. **Total UI-frikoppling i `src/sim/`**: `src/sim/visual/visualModel.ts` och `src/sim/audio/audioParams.ts` har noll beroende till Three.js, DOM eller Web Audio och enhetstestas i Node.
2. **Procedurell parametrisk Three.js-motor (ADR-006)**: All 3D-geometri genereras live ur `EngineConfig` + `GeometrySummary` med strikt GPU-städning (`disposeBuiltEngine3D`) och automatisk 2D CAD-fallback om WebGL 2 saknas.
3. **Lazy-laddad `three-vendor`-chunk + lätt GPU-probe**: `src/renderer/graphicsCapabilities.ts` detekterar WebGL 2 / `navigator.gpu` utan att dra in Three.js i huvudbundlen.
4. **Fysikdrivet Web Audio-procedurljud**: `ProceduralEngineAudio` syntetiserar ljud i realtid utan ljudfiler, aktiveras strikt på användargest (iPadOS Safari) och tystas vid `visibilitychange`.

---

## 3. Kända begränsningar (Avsiktliga t.o.m. Fas 3)

* Fysisk lyssning och 120 Hz ProMotion/Apple Pencil-provning på fysisk **iPad Pro 13" (M5)** återstår (verifierad i headless Chromium med WebGL 2 + touch + Service Worker offline).
* Kumulativt långtidsslitage/utmattningsskador och full lastbilsdrivlina (12–16-växlad låda, lång vägprofil) kommer i Fas 4.
* Vevaxelvinkelupplöst 0D Wiebe-förbränning (Level 3) och vätgas (`hydrogen`) planeras i Fas 4.

---

## 4. Rekommenderade nästa steg (Fas 4 — Fordonssimulering, Hållbarhet & Utökade Bränslen)

1. **Full lastbils- och fordonssimulering (`src/sim/vehicle/`)**:
   * Utöka `gradeCheck.ts` till en deterministisk tidsstegsbaserad **lastbilssimulator** (`40 t`, `64 t`, `74 t` och anpassad bruttovikt) med 12- och 16-växlade tunglastbilsväxellådor (I-Shift/Opticruise-typ), valbara slutväxlar (`2.31`–`3.73`), hjulradie, automatisk växlingslogik och motorbromsning i långa nedförsbackar.
   * Interaktiv **`Fordonstest`-vy** (`VehicleTestView.tsx`) med vägprofil (t.ex. motorväg, nordisk timmerbacke 4,5 %, alppass upp/ned), live-växelindikator, bränsleförbrukning i `L/100 km`, bromstemperatur och ljudkoppling!
2. **Kumulativt slitage & hållbarhetslabb (`src/sim/durability/`)**:
   * Implementera `ComponentWearState` från `src/sim/boundaries/futureSystems.ts`: deterministisk utmattningsackumulator över drifttimmar (ram-/vevlager, kolvkronor, topplockspackning, turbo, överhettning, smörjningsbrist) kopplad till uthållighetstester i Dyno Lab och fordonstester.
3. **Vätgas (`hydrogen`) & valfri Level 3 Wiebe-förbränning**:
   * Lägg till fysikalisk vätgasmodell ($Q_{\text{LHV}} = 120\text{ MJ/kg}$, magerförbränning $\lambda \approx 2.0\text{–}3.5$, noll tank-to-wheel $\text{CO}_2$, baktändnings-/knackgräns) samt valfri 0D Wiebe $p(\theta)$-kurva i Web Worker.
