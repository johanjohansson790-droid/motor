# ADR-005: Level 2 Dynamisk Turbomodell, Syntetiska Kompressorkartor & Canvas 3D ECU-ytor

* **Datum**: 2026-12-07
* **Status**: Godkänd & Implementerad (Fas 2, `v0.2.0`)

## Kontext

Fas 2 introducerar tre krävande ingenjörsfunktioner som alla måste bibehålla 60+ FPS på iPad Pro 13" (Safari/PWA), strikt UI-frikoppling i `src/sim/`, full bakåtkompatibilitet med sparade Fas 1-motorer i IndexedDB, och vetenskaplig ärlighet enligt `AGENTS.md`:

1. Kompressorkartor med surge/choke/övervarvning samt dynamisk turboinerti ($J_{\text{tc}}\dot{\omega}_{\text{tc}}$).
2. Redigerbara 2D (`8×6`) och 3D ECU-kalibreringsytor med direkta fysikaliska konsekvenser.
3. 8-noders dynamiskt termiskt nätverk och utökade tändstiftsbränslen (Bensin, E85, CNG).

## Beslut

1. **Tydligt märkta syntetiska fysikbaserade kompressorkartor (`isSyntheticMap: true`)**:
   * Eftersom riktiga OEM-bänkkartor från turboleverantörer är proprietära genereras kompressorkartor ur dimensionslösa turbomaskinsprinciper (SAE J1826 korrigerat flöde, $J_{\text{tc}} \propto D^4$, $N_{\max} \propto D^{-1}$, ported-shroud surge-linje, choke-linje och elliptiska $\eta_c$-öar).
   * Varje UI-vy med kompressorkarta visar en obligatorisk proviniensbricka (`"Syntetisk fysikbaserad karta"` / `"Synthetic Physics-Based Map"`).
2. **Stodola-munstycke + rotorinerti i fast 10 ms dynamometersteg**:
   * Integrerar $J_{\text{tc}}\dot{\omega}_{\text{tc}} = \eta_m M_t - M_c - B\omega_{\text{tc}}$ och insugsplenumfyllning vid varje 10 ms-steg i `dynamometer.ts` utan att tynga ner Level 1-WOT-svepet i Motorkonstruktören (`< 1 ms`).
3. **HiDPI HTML5 Canvas isometrisk 3D-yta för ECU-kartor (utan Three.js i Fas 2)**:
   * En roterbar 3D-yta med painter's-algorithm-sortering på HiDPI `<canvas>` ger omedelbar 60–120 Hz touch-rotation, noll WebGL-kontextkostnad och sparar Three.js WebGL 2-bundlekostnaden till Fas 3:s fulla 3D-motor.
4. **Energikonserverande ECU-momentbegränsning & bakåtkompatibilitet**:
   * `EngineConfig.ecuCalibration` och `turboSizeFactor` är valfria fält (`?`), så samtliga befintliga IndexedDB-sparfiler och JSON-backuper från Fas 1 laddas utan migrering.
   * ECU-momentbegränsning skalar ned bränslemassan och löser om termodynamiken så 1:a huvudsatsens energibalans alltid håller (`< 1e-6`).

## Konsekvenser

* **Positivt**: Total produktionsbundle förblir lätt (~137 kB gzip), 100 % offline-kompatibel och omedelbart responsiv vid varje celländring i ECU-mappen.
* **Avvägning**: Kompressorkartor representerar fysikaliskt korrekta generiska trender snarare än specifika katalognummer; detta kommuniceras transparent i UI, `SOURCES.md` och `PHYSICS.md`.
