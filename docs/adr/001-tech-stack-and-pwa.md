# ADR-001: Teknikstack, Vanilla CSS OLED-system och Offline-PWA

* **Status**: Godkänd
* **Datum**: 2026-12-07

## Kontext
Engine Works ska fungera smidigt i 60–120 FPS som en installerbar offline-PWA på Apple iPad Pro 13" (M5, Safari, OLED, touch/Apple Pencil) och på Windows 11 desktop, utan krav på backendserver eller externa API:er.

## Beslut
* **Kärna**: TypeScript 5.8 (`strict: true`, `noUncheckedIndexedAccess: true`), React 19, Vite 6.
* **Styling**: Ren Vanilla CSS (`tokens.css`, `layout.css`, `components.css`) utan externa CSS-ramverk eller webbtypsnitt, för maximal kontroll över OLED-svärta, 44×44 px touchytor, `safe-area-inset` och 100 % garanterat offlinestöd.
* **PWA**: `vite-plugin-pwa` (Workbox `generateSW`) som precachar samtliga resurser lokalt, kombinerat med iPadOS-specifika metataggar och PNG/SVG-ikoner.
* **2D CAD i Fas 1, Three.js i Fas 3**: Vi använder en skalenlig HiDPI 2D CAD-canvas i Fas 1 och introducerar Three.js (WebGL 2, valfri WebGPU) i Fas 3 enligt utvecklingsplanen för att hålla Fas 1-bundlen lätt och stabil.

## Konsekvenser
* Minimal produktionsbundle (~115 kB gzip JS, ~3,7 kB gzip CSS).
* Appen laddar och simulerar 100 % offline direkt efter första besöket.
