import { describe, expect, it } from 'vitest';
import {
  computeGeometry,
  createWarmThermalState,
  DEFAULT_AMBIENT,
  evaluateOperatingPoint,
  REFERENCE_ENGINES,
  runWotSweep,
  stepThermalState,
  type EngineConfig,
} from '../../src/sim';

describe('Thermodynamics, Energy Balance & Loss Accounting', () => {
  it('enforces exact torque-power relationship P = T * omega across every operating point', () => {
    for (const engine of REFERENCE_ENGINES) {
      const sweep = runWotSweep(engine, DEFAULT_AMBIENT, 100);
      for (const pt of sweep.points) {
        const expectedPowerW = pt.torqueNm * pt.angularVelocityRadS;
        expect(pt.brakePowerW).toBeCloseTo(expectedPowerW, 4);
      }
    }
  });

  it('derives BMEP strictly from IMEP_gross - PMEP - FMEP + CompoundMEP without double-counting', () => {
    const hd13 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd13-i6')!;
    const compoundConfig = { ...hd13, aspiration: 'compound_turbo' as const };

    for (const cfg of [hd13, compoundConfig]) {
      const sweep = runWotSweep(cfg, DEFAULT_AMBIENT, 100);
      for (const pt of sweep.points) {
        expect(pt.imepNetPa).toBeCloseTo(pt.imepGrossPa - pt.pmepPa, 3);
        expect(pt.bmepPa).toBeCloseTo(
          pt.imepNetPa - pt.fmepPa + pt.compoundMepPa,
          3,
        );
        // Verify torque matches BMEP * Vd / (4 * pi)
        const expectedTorque = (pt.bmepPa * sweep.geometry.totalDisplacementM3) / (4 * Math.PI);
        expect(pt.torqueNm).toBeCloseTo(expectedTorque, 3);
      }
    }
  });

  it('strictly obeys the First Law of Thermodynamics (Energy Balance < 1e-6 error) and physically realistic efficiencies', () => {
    for (const engine of REFERENCE_ENGINES) {
      const sweep = runWotSweep(engine, DEFAULT_AMBIENT, 100);
      for (const pt of sweep.points) {
        const eb = pt.energyBalance;
        if (eb.fuelPowerW > 0 && pt.brakePowerW >= 0) {
          const sumOut =
            eb.brakePowerW +
            eb.frictionPowerW +
            eb.pumpingPowerW +
            eb.coolantHeatPowerW +
            eb.exhaustEnthalpyPowerW +
            eb.unburnedFuelPowerW;

          expect(eb.relativeError).toBeLessThan(1e-6);
          expect(sumOut).toBeCloseTo(eb.fuelPowerW, 2);
          // Brake mechanical energy must NEVER exceed fuel chemical energy
          expect(eb.brakePowerW).toBeLessThan(eb.fuelPowerW);
          // Realistic heavy-duty CI thermal efficiency ceiling
          expect(pt.brakeThermalEfficiency).toBeGreaterThan(0.1);
          expect(pt.brakeThermalEfficiency).toBeLessThan(0.56);
        }
      }
    }
  });

  it('produces physically distinct combustion, fuel consumption, and CO2 for LNG Dual-Fuel vs Diesel', () => {
    const diesel13 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd13-i6')!;
    const lng13 = REFERENCE_ENGINES.find((e) => e.id === 'ref-g13-lng')!;

    const ptDiesel = evaluateOperatingPoint(diesel13, 1300, 1.0);
    const ptLng = evaluateOperatingPoint(lng13, 1300, 1.0);

    expect(ptDiesel.bsfcKgPerJ).not.toBeNull();
    expect(ptLng.bsfcKgPerJ).not.toBeNull();
    expect(ptDiesel.specificCo2KgPerJ).not.toBeNull();
    expect(ptLng.specificCo2KgPerJ).not.toBeNull();

    // Because CH4 has ~17% higher LHV (50 MJ/kg vs 42.7 MJ/kg), mass BSFC is lower for LNG
    expect(ptLng.bsfcKgPerJ!).toBeLessThan(ptDiesel.bsfcKgPerJ!);
    // Tank-to-wheel specific CO2 must be notably lower for HPDI LNG than pure diesel
    expect(ptLng.specificCo2KgPerJ!).toBeLessThan(ptDiesel.specificCo2KgPerJ! * 0.85);
  });

  it('handles zero-throttle motoring (engine braking) without NaN or divide-by-zero', () => {
    const hd13 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd13-i6')!;
    const motoring = evaluateOperatingPoint(hd13, 1800, 0);
    expect(motoring.torqueNm).toBeLessThan(0);
    expect(motoring.brakePowerW).toBeLessThan(0);
    expect(motoring.fuelMassFlowKgS).toBe(0);
    expect(motoring.bsfcKgPerJ).toBeNull();
    expect(Number.isFinite(motoring.exhaustTempK)).toBe(true);
    expect(motoring.exhaustTempK).toBeGreaterThan(250);
  });

  it('conserves energy when turbo-compound recovers exhaust enthalpy and drops power under higher exhaust restriction', () => {
    const hd13 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd13-i6')!;
    const single = evaluateOperatingPoint({ ...hd13, aspiration: 'single_turbo' }, 1300, 1.0);
    const compound = evaluateOperatingPoint({ ...hd13, aspiration: 'compound_turbo' }, 1300, 1.0);

    expect(compound.compoundPowerW).toBeGreaterThan(0);
    expect(compound.energyBalance.relativeError).toBeLessThan(1e-6);
    expect(compound.brakeThermalEfficiency).toBeGreaterThan(single.brakeThermalEfficiency);
    expect(compound.exhaustTempK).toBeLessThan(single.exhaustTempK + 30);

    // Physical downstream power-turbine expansion: raising exhaustRestrictionFactor raises p_aftertreatment,
    // reducing PR_pt and reducing recovered compoundPowerW while maintaining First-Law < 1e-6.
    const freeFlow = evaluateOperatingPoint(
      { ...hd13, aspiration: 'compound_turbo', exhaustRestrictionFactor: 0.75 },
      1400,
      1.0,
    );
    const restricted = evaluateOperatingPoint(
      { ...hd13, aspiration: 'compound_turbo', exhaustRestrictionFactor: 1.45 },
      1400,
      1.0,
    );
    expect(restricted.compoundPowerW).toBeLessThan(freeFlow.compoundPowerW);
    expect(freeFlow.energyBalance.relativeError).toBeLessThan(1e-6);
    expect(restricted.energyBalance.relativeError).toBeLessThan(1e-6);
  });

  it('maintains C1-smooth volumetric efficiency across optimalPistonSpeedMs for all cam profiles', () => {
    const hd13 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd13-i6')!;
    const naGasHighOutput = {
      ...hd13,
      fuelType: 'gasoline' as const,
      aspiration: 'naturally_aspirated' as const,
      targetBoostPa: 0,
      compressionRatio: 10.5,
      camProfile: 'high_output' as const,
      redlineRpm: 4000,
      governedPeakPowerRpm: 3500,
    };

    for (const camProfile of ['economy', 'balanced', 'high_output'] as const) {
      const cfg = { ...hd13, camProfile };
      let prevVe = evaluateOperatingPoint(cfg, 600, 1.0).volumetricEfficiency;
      for (let rpm = 615; rpm <= 2100; rpm += 15) {
        const curVe = evaluateOperatingPoint(cfg, rpm, 1.0).volumetricEfficiency;
        const relStep = Math.abs(curVe - prevVe) / prevVe;
        expect(relStep, `${camProfile} @ ${rpm} rpm jumped ${(relStep * 100).toFixed(2)}%`).toBeLessThan(0.015);
        prevVe = curVe;
      }
    }

    // Verify NA Gasoline high_output crosses optimalPistonSpeedMs (9.0 m/s -> ~1710 rpm on 158 mm stroke) smoothly
    let prevGasVe = evaluateOperatingPoint(naGasHighOutput, 1000, 1.0).volumetricEfficiency;
    for (let rpm = 1015; rpm <= 3500; rpm += 15) {
      const curVe = evaluateOperatingPoint(naGasHighOutput, rpm, 1.0).volumetricEfficiency;
      expect(Math.abs(curVe - prevGasVe) / prevGasVe).toBeLessThan(0.015);
      prevGasVe = curVe;
    }
  });

  it('scales 8-node thermal conductances across 1.4 L I3, 12.8 L HD-13 (255-275 C piston), and 24 L V12 with oil-jet & ram-air cooling', () => {
    const hd13 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd13-i6')!;
    const small14I3: EngineConfig = {
      ...hd13,
      id: 'therm-14-i3',
      layout: 'I3',
      cylinders: 3,
      boreM: 0.082,
      strokeM: 0.088,
      conRodLengthM: 0.145,
      compressionRatio: 10.5,
      blockMaterial: 'aluminum',
      headMaterial: 'aluminum',
      pistonMaterial: 'forged_aluminum',
      fuelType: 'gasoline',
      injectionPressurePa: 15e6,
      injectionTimingDegBTDC: 18,
      maxFuelPerCycleKg: 48e-6,
      minLambda: 0.90,
      aspiration: 'single_turbo',
      targetBoostPa: 1.0e5,
      intercoolerEfficiency: 0.78,
      coolingSystem: 'standard',
      lubricationSystem: 'standard',
      idleRpm: 750,
      governedPeakPowerRpm: 5000,
      redlineRpm: 6000,
    };
    const big24V12: EngineConfig = {
      ...hd13,
      id: 'therm-24-v12',
      layout: 'V12',
      cylinders: 12,
      boreM: 0.128,
      strokeM: 0.155,
      conRodLengthM: 0.262,
      maxFuelPerCycleKg: 260e-6,
      coolingSystem: 'arctic_hd',
      lubricationSystem: 'high_pressure_hd',
      aspiration: 'twin_turbo',
      targetBoostPa: 2.1e5,
      governedPeakPowerRpm: 1800,
      redlineRpm: 2150,
    };

    const convergePistonC = (cfg: EngineConfig, speedMs?: number) => {
      const g = computeGeometry(cfg);
      let th = createWarmThermalState(cfg, DEFAULT_AMBIENT);
      for (let i = 0; i < 600; i++) {
        const op = evaluateOperatingPoint(cfg, cfg.governedPeakPowerRpm, 1.0, DEFAULT_AMBIENT, g, {
          thermalNodes: th,
          oilViscosityFmepFactor: th.oilViscosityFmepFactor,
        });
        th = stepThermalState(th, cfg, g, op, DEFAULT_AMBIENT, 0.25, speedMs);
      }
      return { pistonC: th.pistonTempK - 273.15, coolantC: th.coolantTempK - 273.15 };
    };

    const smallEq = convergePistonC(small14I3);
    const hd13Eq = convergePistonC(hd13);
    const bigEq = convergePistonC(big24V12);

    expect(smallEq.pistonC).toBeGreaterThan(200);
    expect(smallEq.pistonC).toBeLessThan(285);
    expect(hd13Eq.pistonC).toBeGreaterThanOrEqual(255);
    expect(hd13Eq.pistonC).toBeLessThanOrEqual(275);
    expect(bigEq.pistonC).toBeGreaterThan(240);
    expect(bigEq.pistonC).toBeLessThan(310);

    // high_pressure_hd lubrication (1.25x piston oil-jet cooling) runs cooler piston crown than standard
    const hd13StdLube = convergePistonC({ ...hd13, lubricationSystem: 'standard' });
    const hd13HpLube = convergePistonC({ ...hd13, lubricationSystem: 'high_pressure_hd' });
    expect(hd13HpLube.pistonC).toBeLessThan(hd13StdLube.pistonC - 15);

    // Optional vehicleSpeedMs ram-air radiator cooling lowers coolant temperature at highway speed vs 0 m/s crawl
    const hotHd16 = { ...REFERENCE_ENGINES[3]!, coolingSystem: 'standard' as const };
    const crawl = convergePistonC(hotHd16, 0);
    const highway = convergePistonC(hotHd16, 25);
    expect(highway.coolantC).toBeLessThan(crawl.coolantC - 3);
  });

  it('enforces physical FMEP & pressure-drop trade-offs for rail pressure, intercooler, con-rod ratio, cooling fan, variable lube, and charge heat-soak', () => {
    const hd13 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd13-i6')!;

    // 1. Exact hydraulic HP rail-pump FMEP trade-off: 3000 bar costs significantly more FMEP than 1200 bar
    const railLow = evaluateOperatingPoint({ ...hd13, injectionPressurePa: 120e6 }, 1500, 1.0);
    const railHigh = evaluateOperatingPoint({ ...hd13, injectionPressurePa: 300e6 }, 1500, 1.0);
    expect(railHigh.fmepPa).toBeGreaterThan(railLow.fmepPa + 25_000);
    expect(railHigh.energyBalance.relativeError).toBeLessThan(1e-6);

    // 2. Intercooler core Δp_ic lowers manifold pressure while cooling intake charge
    const icLow = evaluateOperatingPoint({ ...hd13, intercoolerEfficiency: 0.35 }, 1700, 1.0);
    const icHigh = evaluateOperatingPoint({ ...hd13, intercoolerEfficiency: 0.88 }, 1700, 1.0);
    expect(icHigh.intakePressurePa).toBeLessThan(icLow.intakePressurePa - 4_000);
    expect(icHigh.intakeTempK).toBeLessThan(icLow.intakeTempK - 40);

    // 3. Con-rod length (rodRatioLambda) piston side-thrust FMEP: shorter rod raises FMEP
    const shortRod = evaluateOperatingPoint({ ...hd13, conRodLengthM: hd13.strokeM * 1.48 }, 1700, 1.0);
    const longRod = evaluateOperatingPoint({ ...hd13, conRodLengthM: hd13.strokeM * 2.30 }, 1700, 1.0);
    expect(shortRod.fmepPa).toBeGreaterThan(longRod.fmepPa + 3_000);

    // 4. Thermostat-gated viscous cooling fan (> 92 C) raises FMEP vs normal 85 C coolant
    const warmTh = createWarmThermalState(hd13, DEFAULT_AMBIENT);
    const hotTh = { ...warmTh, coolantTempK: 375.15 }; // 102 C -> viscous fan locked
    const opWarm = evaluateOperatingPoint(hd13, 1700, 1.0, DEFAULT_AMBIENT, undefined, {
      thermalNodes: warmTh,
    });
    const opHotFan = evaluateOperatingPoint(hd13, 1700, 1.0, DEFAULT_AMBIENT, undefined, {
      thermalNodes: hotTh,
    });
    expect(opHotFan.fmepPa).toBeGreaterThan(opWarm.fmepPa + 30_000);
    expect(opHotFan.energyBalance.relativeError).toBeLessThan(1e-6);

    // 5. Variable-displacement oil pump gives part-load FMEP relief vs standard pump
    const stdPart = evaluateOperatingPoint({ ...hd13, lubricationSystem: 'standard' }, 1200, 0.25);
    const varPart = evaluateOperatingPoint({ ...hd13, lubricationSystem: 'variable_displacement' }, 1200, 0.25);
    expect(varPart.fmepPa).toBeLessThan(stdPart.fmepPa - 5_000);

    // 6. Charge-air heat-soak raises intake temperature and lowers trapped air density
    const soakedTh = { ...warmTh, chargeAirTempK: 375.15 };
    const opSoaked = evaluateOperatingPoint(hd13, 1400, 1.0, DEFAULT_AMBIENT, undefined, {
      thermalNodes: soakedTh,
    });
    expect(opSoaked.intakeTempK).toBeGreaterThan(opWarm.intakeTempK + 15);
    expect(opSoaked.intakeAirDensityKgM3).toBeLessThan(opWarm.intakeAirDensityKgM3);
  });
});
