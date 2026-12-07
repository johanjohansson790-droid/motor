# AGENTS.md — Riktlinjer för AI-agenter och utvecklare

Detta dokument anger obligatoriska ingenjörsregler för alla som arbetar vidare i **Engine Works**.

## Kärnprinciper (Icke förhandlingsbara)

1. **Fysikmotorn (`src/sim/`) är 100 % oberoende av UI och grafik**
   * Importera aldrig React, DOM-API:er, `window`, `document` eller `performance.now()` i `src/sim/` (undantag: Web Worker-kommunikation i `src/sim/worker/`).
   * All simulering ska kunna köras identiskt i Node (Vitest), Web Worker och webbläsare.

2. **Strikta SI-enheter internt**
   * All kod i `src/sim/` använder uteslutande `m`, `m³`, `kg`, `s`, `Pa`, `K`, `J`, `W`, `N·m`, `rad/s`, `kg/J`.
   * Alla konverteringar till visningsenheter (`mm`, `L`, `bar`, `MPa`, `°C`, `kW`, `hk`, `g/kWh`, `l/h`, `kg/h`) sker i `src/utils/units.ts`.

3. **Inga magiska effektmultiplikatorer och ingen dubbelräkning**
   * Vridmoment och effekt ska härledas ur fysikaliska samband: `BMEP = IMEP_gross - PMEP - FMEP + CompoundMEP`, `T = BMEP * V_d / (4π)`, `P = T * ω`.
   * Första huvudsatsens energibalans ska alltid uppfylla `|Q_fuel - Σ(outputs)| / Q_fuel < 1e-6` vid drivande drift.
   * Pumpförluster (`PMEP`) och mekanisk friktion (`FMEP`) hålls strikt åtskilda.

4. **Determinism & FPS-oberoende**
   * Dynamometern och framtida dynamiska modeller (Level 2/3) måste använda fast tidssteg `dtS` utan beroende till displayens bildfrekvens.

5. **Vetenskaplig ärlighet & källtransparens**
   * Presentera aldrig Level 1 kvasi-stationära modeller som 1D CFD eller FEA.
   * Hitta aldrig på OEM-specifika motordata som saknar källa; märk data med `verified`, `calculated`, `calibrated` eller `estimated` och uppdatera `SOURCES.md` och `VALIDATION.md`.

6. **Touch-först OLED-design & inga tomma knappar**
   * Alla interaktiva kontroller måste ha minst `44×44 px` tryckyta och fungera utan hover.
   * Lägg aldrig till menyknappar eller vyer som saknar fungerande implementation.

## Obligatorisk verifiering före commit/överlämning

```bash
npm run typecheck
npm run test:unit
npm run build
npm run test:e2e
```

Uppdatera alltid `CHANGELOG.md`, `VALIDATION.md` (vid fysikändringar) och `HANDOFF.md` efter avslutad milstolpe.
