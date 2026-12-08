# TESTING.md — Teststrategi och Verifieringsresultat (Fas 1–3)

## Automatiserade testkommandon

```bash
npm run typecheck   # Strikt TypeScript (strict + noUncheckedIndexedAccess)
npm run test:unit   # Vitest enhets-, fysik-, stabilitets- och lagringstester
npm run build       # Produktionsbygge inkl. Service Worker, PWA-manifest & lazy Three.js-chunk
npm run test:e2e    # Playwright E2E-, 3D-, ljud-, touch- och offline-PWA-testning
npm test            # Kör hela kedjan ovan i följd
```

---

## 1. Enhets- och Fysiktester (Vitest — 12 sviter, 44 tester)

| Testfil | Vad som verifieras |
| :--- | :--- |
| `tests/unit/geometry.test.ts` | Exakt slagvolym mot officiella mått (Volvo D11/D13/D16, Scania DC16), TDC/BDC-villkor, kompressionsförhållande, kolvhastighet och analytisk toppacceleration |
| `tests/unit/thermodynamics.test.ts` | $P_b = T\omega$, $\text{BMEP} = \text{IMEP}_n - \text{FMEP} + \text{MEP}_{\text{tc}}$, 1:a huvudsatsens energibalans ($< 10^{-6}$), Diesel vs. HPDI LNG, motorbroms, turbo-compound |
| `tests/unit/stability.test.ts` | Fuzz- och gränsfall (`NaN`, `Infinity`, negativa tryck/temperaturer, 0 rpm) samt alla 9 motorkonfigurationer (`I3`–`V12`, `BOXER`) |
| `tests/unit/dyno.test.ts` | Bit-identisk determinism, FPS-oberoende, dynamometerlägen samt 30-kolumners CSV och JSON (`schemaVersion: 2`) export utan `NaN` |
| `tests/unit/referenceEngines.test.ts` | Samtliga 7 referensmotorer inom ±4,1 % med aktiva Level 2 kompressorkartor och 0 surge/choke |
| `tests/unit/challenges.test.ts` | 74-tons backtagningsfysik samt lösbarhet och poängsättning för samtliga 8 utmaningar |
| `tests/unit/storage.test.ts` | IndexedDB CRUD, full JSON backup/restore round-trip samt korruptionsskydd |
| `tests/unit/turboMap.test.ts` | Syntetiska kompressorkartor för 6 laddtyper, surge/choke, dynamiskt turbolag, $-15^\circ\text{C}$ kallstart, motorbroms och 2D BSFC-konturkarta |
| `tests/unit/ecuMaps.test.ts` | `8 × 6` 2D ECU-generering, bilinjär interpolering, utjämning/skalning och energikonserverande momentbegränsning |
| `tests/unit/multiFuel.test.ts` | 1:a huvudsatsen ($< 10^{-6}$) över alla 5 bränslen, E85 förångningskylning, CNG gasundanträngning & 125 RON, samt SI-spjällvakuum-PMEP |
| `tests/unit/visualModel.test.ts` *(Fas 3)* | Icke-överlappande 3D-cylinderplacering för alla 9 arkitekturer, exakt $C^1$-ventillyft per takt, exakt låst vevstakslängd $L$ (fel $< 10^{-6}$) över hela 720°-cykeln, och 8-noders termisk RGB-skala |
| `tests/unit/audioParams.test.ts` *(Fas 3)* | Exakt tändningsfrekvens $f_{\text{fire}}$ (`60 Hz` I6 vs `80 Hz` V8 @ 1 200 rpm), tydligt starkare cross-plane V8 sub-harmonik, CI dieselknatter vs SI-bensin, SI-knackping, turbovissling, surge-flutter och motorbroms-bark |

---

## 2. Integrations-, 3D-, Ljud-, Touch- och Offline-tester (Playwright — 6 tester)

Körs mot det verkliga produktionsbygget (`vite preview` på `127.0.0.1:4173`) i två projekt:
1. **`ipad-pro-13-landscape`**: `1366 × 1024`, `hasTouch: true`, `deviceScaleFactor: 2`
2. **`desktop-windows`**: `1440 × 900`, `hasTouch: false`, `deviceScaleFactor: 1`

Verifierade scenarier i `tests/e2e/engine-works.spec.ts`:
* Samtliga Fas 1 & Fas 2-flöden (PWA-manifest, `≥ 44 px` touchytor, 0 horisontellt överspill, Motorkonstruktör, 5 bränslen, 6 laddtyper, Syntetisk Kompressorkarta, 2D BSFC-karta, 2D/3D ECU-persistens, 10 dyno-lägen, 8 utmaningar, SV/EN).
* **Fas 3 — 3D Studio & Procedurljud**:
  * Lazy-laddar `three-vendor` och monterar WebGL 2 3D-scenen (med noll `pageerror`).
  * Verifierar alla 4 visningslägen (`Genomskärning`, `Monterad`, `Sprängskiss` med reglage, `Termisk vy`).
  * Aktiverar procedurbaserat motorljud (`#btn-audio-toggle`) och testar `VEB Motorbroms`-läget (verifierar `VEB BRAKE`-indikator).
  * Verifierar **3D Live**-växlaren i Motorkonstruktören och **1× Realtidsuppspelning** i Dyno Lab.
  * **Äkta Offline-PWA-test inkl. 3D**: Laddar om sidan helt offline (`context.setOffline(true)`) och öppnar `3D Studio` direkt från Workbox Service Worker-cachen utan nätverk.

---

## 3. Återstående fysisk enhetsverifiering

Eftersom denna utvecklingsmiljö kör headless Chromium på Linux kvarstår manuell verifiering på fysisk Apple-hårdvara:
* Lyssna på det procedurbaserade motorljudet (I6 vs 90° V8, turbovissling, motorbroms) genom fysiska högtalare/hörlurar på **iPad Pro 13" (M5) Safari** och **Windows 11**.
* Verifiera 60–120 Hz touch-orbit, pinch-zoom och standalone PWA-installation på fysisk iPad Pro.
