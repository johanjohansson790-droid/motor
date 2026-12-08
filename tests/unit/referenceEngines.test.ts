import { describe, expect, it } from 'vitest';
import { PHYSICS, REFERENCE_ENGINES, runDurabilityTest, runWotSweep } from '../../src/sim';

describe('Heavy Duty Reference Engine Calibration Validation', () => {
  it('provides all 8 required Heavy Duty Edition reference engines', () => {
    expect(REFERENCE_ENGINES).toHaveLength(8);
    expect(REFERENCE_ENGINES[7]?.id).toBe('ref-h13-h2');
  });

  it('calibrates every reference engine within ±8% of its documented power & torque targets, safe limits, and rated B10 > 10,000 h', () => {
    const rows = REFERENCE_ENGINES.map((engine) => {
      const sweep = runWotSweep(engine, undefined, 25);
      const dur = runDurabilityTest(engine, {
        dutyProfile: 'rated_continuous',
        targetHours: 10000,
      });
      return {
        engine,
        sweep,
        dur,
        peakKw: sweep.peakPower.powerW / 1000,
        peakHp: sweep.peakPower.powerW / PHYSICS.METRIC_HP_WATTS,
        peakNm: sweep.peakTorque.torqueNm,
        dispL: sweep.geometry.totalDisplacementM3 * 1000,
        bestBsfcGkWh: sweep.bestBsfc.bsfcKgPerJ * 3.6e9,
      };
    });

    for (const r of rows) {
      console.log(
        `${r.engine.id.padEnd(14)} Vd=${r.dispL.toFixed(2)}L ` +
          `P=${r.peakKw.toFixed(1)}kW (${r.peakHp.toFixed(0)}hk @${r.sweep.peakPower.rpm}) [tgt ${r.engine.provenance?.targetPowerKw}kW] ` +
          `T=${r.peakNm.toFixed(0)}Nm @${r.sweep.peakTorque.rpm} [tgt ${r.engine.provenance?.targetTorqueNm}Nm] ` +
          `BSFC=${r.bestBsfcGkWh.toFixed(1)}g/kWh PCP=${(r.sweep.maxPeakCylinderPressurePa / 1e5).toFixed(0)}bar ` +
          `EGT=${(r.sweep.maxExhaustTempK - 273.15).toFixed(0)}C B10=${r.dur.projectedB10LifeHours.toFixed(0)}h status=${r.sweep.overallStatus}`,
      );
    }

    for (const { engine, sweep, dur, peakKw, peakHp, peakNm, dispL, bestBsfcGkWh } of rows) {
      const prov = engine.provenance!;
      expect(prov).toBeDefined();

      if (prov.targetDisplacementL) {
        expect(Math.abs(dispL - prov.targetDisplacementL)).toBeLessThan(0.08);
      }
      if (prov.targetPowerKw) {
        const relErrPower = Math.abs(peakKw - prov.targetPowerKw) / prov.targetPowerKw;
        expect(
          relErrPower,
          `${engine.name}: simulated ${peakKw.toFixed(1)} kW (${peakHp.toFixed(0)} hk) vs target ${prov.targetPowerKw} kW`,
        ).toBeLessThan(0.08);
      }
      if (prov.targetTorqueNm) {
        const relErrTorque = Math.abs(peakNm - prov.targetTorqueNm) / prov.targetTorqueNm;
        expect(
          relErrTorque,
          `${engine.name}: simulated ${peakNm.toFixed(0)} Nm vs target ${prov.targetTorqueNm} Nm`,
        ).toBeLessThan(0.08);
      }

      // Modern Euro 6 HD diesel/LNG/H2 BSFC range check (g/kWh)
      const expectedMinBsfc =
        engine.fuelType === 'hydrogen'
          ? 60
          : engine.fuelType === 'lng_dual_fuel'
            ? 145
            : 172;
      const expectedMaxBsfc =
        engine.fuelType === 'hydrogen'
          ? 95
          : engine.fuelType === 'lng_dual_fuel'
            ? 190
            : 215;
      expect(
        bestBsfcGkWh,
        `${engine.name}: BSFC ${bestBsfcGkWh.toFixed(1)} g/kWh`,
      ).toBeGreaterThan(expectedMinBsfc);
      expect(
        bestBsfcGkWh,
        `${engine.name}: BSFC ${bestBsfcGkWh.toFixed(1)} g/kWh`,
      ).toBeLessThan(expectedMaxBsfc);

      // Reference production engines should never exceed critical material limits or compressor boundaries on stock tune
      expect(
        sweep.overallStatus,
        `${engine.name}: status=${sweep.overallStatus}, maxPCP=${(sweep.maxPeakCylinderPressurePa / 1e5).toFixed(0)} bar, maxEGT=${(sweep.maxExhaustTempK - 273.15).toFixed(0)} C`,
      ).not.toBe('critical');
      expect(sweep.hasCompressorSurge, `${engine.name}: unexpected compressor surge`).toBe(false);
      expect(sweep.hasCompressorChoke, `${engine.name}: unexpected compressor choke`).toBe(false);
      expect(sweep.hasTurboOverspeed, `${engine.name}: unexpected turbo overspeed`).toBe(false);
      expect(dur.projectedB10LifeHours, `${engine.name}: rated B10`).toBeGreaterThan(10_000);
    }
  });
});
