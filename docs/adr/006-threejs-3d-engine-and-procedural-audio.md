# ADR-006: Parametrisk Three.js WebGL 2 3D-Motor & Fysikdrivet Procedurbaserat Web Audio-Motorljud

* **Datum**: 2026-12-08
* **Status**: Godkänd & Implementerad (Fas 3, `v0.3.0`)

## Kontext

Fas 3 kräver en interaktiv, responsiv 3D-motor och realistiskt, varierat motorljud (där I6, 90° V8, turboladdare och motorbroms tydligt skiljer sig åt) som samtidigt måste fungera **100 % offline i Safari PWA på iPad Pro 13" (M5)** och på **Windows 11 desktop**, utan att bryta kärnprincipen i `AGENTS.md` om strikt UI-/grafikfrikoppling i `src/sim/`.

## Beslut

1. **Procedurell parametrisk 3D-geometri i Three.js (inga statiska `.glb`-modeller)**:
   * All 3D-geometri (block, cylindrar, kolvar, ringar, vevstakar, vevaxel med exakta motvikts- och vevtappsvinklar, topplock, kamaxlar, 2 eller 4 ventiler/cyl, grenrör och alla 6 turbotopologier) genereras parametriskt i `src/renderer/three/engineBuilder.ts` ur `EngineConfig` + `GeometrySummary`.
   * Fördel: Varje millimeter borrning, slaglängd, vevstakslängd, kompressionsförhållande, motortyp (`I3`–`V12`, `BOXER`) och turbostorlek syns omedelbart i 3D utan gigabyte-stora förbakade modellbibliotek, och hela PWA-cachen förblir lätt (~300 kB gzip totalt).
2. **Strikt ren matematisk 3D- & akustikprojektion i `src/sim/`**:
   * `src/sim/visual/visualModel.ts` (cylinderplacering, vevtappsvinklar, $C^1$-ventillyft, förbränningsblixt, 8-noders termisk falskfärg) och `src/sim/audio/audioParams.ts` (tändningsfrekvens $f_{\text{fire}}$, layoutspecifika övertoner, dieselknatter, SI-knackping, turbovissling, surge-flutter, motorbroms) har **noll** beroende till Three.js, React, DOM eller Web Audio och enhetstestas fullständigt i Vitest.
3. **WebGL 2 som primär grafikgrund + lazy-laddad `three-vendor`-chunk + 2D-fallback**:
   * `vite.config.ts` separerar `three` i en egen lazy-laddad chunk (`React.lazy`) som precachas lokalt av Workbox för fullt offlinestöd.
   * `src/renderer/graphicsCapabilities.ts` detekterar WebGL 2 och `navigator.gpu` (WebGPU) utan att importera Three.js i huvudbundlen. Om WebGL 2 saknas faller `EngineScene3D` snyggt tillbaka till skalenlig 2D CAD.
4. **Fysikdrivet procedurljud med Web Audio API (inga statiska ljudloopar)**:
   * `src/audio/ProceduralEngineAudio.ts` syntetiserar ljud i realtid ur `ProceduralAudioParams` via 4 faslåsta layoutoscillatorer, mjuk mättnad, dynamiskt avgasfilter, pulsmodulerat dieselknatter, turbovissling, LFO-surge-flutter och motorbroms-bark genom en masterkompressor.
   * `AudioContext` skapas/återupptas strikt vid explicit användarklick (iPadOS Safari-krav) och tystas automatiskt vid `visibilitychange`.

## Konsekvenser

* **Positivt**: 60–120 FPS interaktiv 3D + realtids-ljud med minimal offline-fotavtryck och strikt GPU-minneshantering (`disposeBuiltEngine3D`).
* **Avvägning**: Procedurella 3D-komponenter är stiliserade tekniska konstruktionsmodeller snarare än skannade gjutdetaljer från enskilda OEM-leverantörer; detta redovisas transparent i `SettingsView` och `TESTING.md`.
