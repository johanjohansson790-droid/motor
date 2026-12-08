import React, { Suspense, useEffect, useMemo, useState } from 'react';
import { BsfcContourChart } from '../components/charts/BsfcContourChart';
import { CompressorMapChart } from '../components/charts/CompressorMapChart';
import {
  BsfcEfficiencyChart,
  DualCyclePVChart,
  EnergyBalanceCard,
  MepBreakdownChart,
  PowerTorqueChart,
  WiebeCycleChart,
} from '../components/charts/PerformanceCharts';
import { EngineCrossSectionCanvas } from '../components/EngineCrossSectionCanvas';
import { PrecisionSlider } from '../components/PrecisionSlider';

const LazyEngineScene3D = React.lazy(
  () => import('../renderer/three/EngineScene3D'),
);
import type { Dict } from '../i18n';
import { FUEL_SPECS, LAYOUT_SPECS, PARAM_LIMITS } from '../sim/constants';
import type {
  AspirationType,
  BlockMaterialId,
  BsfcContourMap,
  CamProfileId,
  CoolingSystemId,
  DynoSweepResult,
  EngineConfig,
  EngineLayout,
  FuelType,
  HeadMaterialId,
  LubricationSystemId,
  PistonMaterialId,
  WiebeCycleResult,
} from '../sim/types';
import { simClient } from '../sim/worker/simClient';
import {
  formatBsfc,
  formatPowerDual,
  formatPowerPrimary,
  formatPressure,
  formatTempC,
  Units,
  type UnitPreferences,
} from '../utils/units';

type DesignerParamTab = 'geometry' | 'valvetrain' | 'fuel' | 'induction';
type DesignerChartTab =
  | 'power'
  | 'bsfc'
  | 'bsfcContour'
  | 'compressor'
  | 'mep'
  | 'energy'
  | 'pv';

export interface EngineDesignerViewProps {
  lang?: 'sv' | 'en';
  dict: Dict;
  units: UnitPreferences;
  config: EngineConfig;
  sweep: DynoSweepResult;
  hasUnsavedChanges: boolean;
  onChange: (next: EngineConfig) => void;
  onSave: () => void;
  onSaveAsCopy: () => void;
  onSendToDyno: () => void;
  onOpenEcu: () => void;
  onResetNew: () => void;
}

const ALL_LAYOUTS: EngineLayout[] = [
  'I6',
  'V8',
  'I5',
  'I4',
  'I3',
  'V6',
  'V10',
  'V12',
  'BOXER',
];

export const EngineDesignerView: React.FC<EngineDesignerViewProps> = ({
  lang = 'sv',
  dict,
  units,
  config,
  sweep,
  hasUnsavedChanges,
  onChange,
  onSave,
  onSaveAsCopy,
  onSendToDyno,
  onOpenEcu,
  onResetNew,
}) => {
  const [paramTab, setParamTab] = useState<DesignerParamTab>('geometry');
  const [chartTab, setChartTab] = useState<DesignerChartTab>('power');
  const [visualMode, setVisualMode] = useState<'2d' | '3d'>('2d');
  const [previewRpm, setPreviewRpm] = useState<number>(1200);
  const [bsfcMap, setBsfcMap] = useState<BsfcContourMap | null>(null);
  const [bsfcLoading, setBsfcLoading] = useState<boolean>(false);
  const [pvMode, setPvMode] = useState<'l1' | 'l3'>('l1');
  const [wiebePointMode, setWiebePointMode] = useState<'power' | 'torque'>('power');
  const [wiebeResult, setWiebeResult] = useState<WiebeCycleResult | null>(null);
  const [wiebeLoading, setWiebeLoading] = useState<boolean>(false);

  const fuelSpec = FUEL_SPECS[config.fuelType] ?? FUEL_SPECS.diesel;
  const isSI = fuelSpec.cycleType === 'spark_ignition';
  const isH2 = config.fuelType === 'hydrogen';

  // Compute 2D BSFC contour map off-main-thread whenever user views the BSFC Map tab
  useEffect(() => {
    if (chartTab !== 'bsfcContour') return;
    let cancelled = false;
    setBsfcLoading(true);
    simClient
      .generateBsfcMapAsync(config)
      .then((m) => {
        if (!cancelled) {
          setBsfcMap(m);
          setBsfcLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) setBsfcLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [chartTab, config]);

  // Compute opt-in Level 3 0D Wiebe cycle off-main-thread ONLY when user enables L3 in p-V tab
  useEffect(() => {
    if (chartTab !== 'pv' || pvMode !== 'l3') return;
    let cancelled = false;
    const targetRpm =
      wiebePointMode === 'torque' ? sweep.peakTorque.rpm : sweep.peakPower.rpm;
    setWiebeLoading(true);
    simClient
      .runWiebeCycleAsync(config, targetRpm, 1.0)
      .then((res) => {
        if (!cancelled) {
          setWiebeResult(res);
          setWiebeLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) setWiebeLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [chartTab, pvMode, wiebePointMode, config, sweep.peakPower.rpm, sweep.peakTorque.rpm]);

  const patch = (partial: Partial<EngineConfig>) => {
    onChange({
      ...config,
      ...partial,
      updatedAt: Date.now(),
    });
  };

  const handleLayoutChange = (layout: EngineLayout) => {
    const spec = LAYOUT_SPECS[layout];
    patch({
      layout,
      cylinders: spec.defaultCylinders,
      bankAngleDeg: spec.defaultBankAngleDeg,
    });
  };

  const handleFuelChange = (nextFuel: FuelType) => {
    const nextSpec = FUEL_SPECS[nextFuel] ?? FUEL_SPECS.diesel;
    const nextIsSI = nextSpec.cycleType === 'spark_ignition';
    const wasSI = isSI;

    if (nextFuel === 'hydrogen') {
      // Ultra-lean heavy-duty H2-ICE LP-DI starting calibration
      patch({
        fuelType: 'hydrogen',
        pilotFuelEnergyShare: 0,
        compressionRatio: 11.5,
        injectionPressurePa: 40e5, // 40 bar LP-DI (zero intake air displacement)
        injectionTimingDegBTDC: 10.0,
        minLambda: 2.25,
        targetBoostPa:
          config.aspiration === 'naturally_aspirated'
            ? 0
            : Math.min(Math.max(config.targetBoostPa, 2.0e5), 2.5e5),
        governedPeakPowerRpm: Math.min(Math.max(config.governedPeakPowerRpm, 1500), 2200),
        redlineRpm: Math.min(Math.max(config.redlineRpm, 2200), 2800),
      });
    } else if (nextIsSI && !wasSI) {
      // Transition CI -> SI with physically sound starting calibration
      const defaultCr =
        nextFuel === 'cng' ? 12.4 : nextFuel === 'ethanol_e85' ? 11.2 : 9.8;
      patch({
        fuelType: nextFuel,
        pilotFuelEnergyShare: 0,
        compressionRatio: defaultCr,
        injectionPressurePa: nextFuel === 'cng' ? 12e5 : 30e6,
        injectionTimingDegBTDC: nextSpec.nominalTimingDegBTDC - 2,
        minLambda: 0.92,
        targetBoostPa: Math.min(config.targetBoostPa, 1.1e5),
        governedPeakPowerRpm: Math.max(config.governedPeakPowerRpm, 2400),
        redlineRpm: Math.max(config.redlineRpm, 3200),
      });
    } else if (!nextIsSI && wasSI) {
      // Transition SI -> CI (Diesel / HPDI LNG)
      patch({
        fuelType: nextFuel,
        pilotFuelEnergyShare: nextFuel === 'lng_dual_fuel' ? 0.08 : 0,
        compressionRatio: 17.8,
        injectionPressurePa: 200e6,
        injectionTimingDegBTDC: 6.0,
        minLambda: 1.32,
        targetBoostPa: config.aspiration === 'naturally_aspirated' ? 0 : Math.max(config.targetBoostPa, 2.2e5),
        governedPeakPowerRpm: Math.min(config.governedPeakPowerRpm, 1800),
        redlineRpm: Math.min(config.redlineRpm, 2300),
      });
    } else {
      // Same combustion family switch (e.g., Gasoline -> E85 -> CNG, H2 -> CNG, or Diesel -> LNG)
      const clampedCr = Math.min(
        nextSpec.crBounds.max,
        Math.max(nextSpec.crBounds.min, config.compressionRatio),
      );
      patch({
        fuelType: nextFuel,
        pilotFuelEnergyShare: nextFuel === 'lng_dual_fuel' ? 0.08 : 0,
        compressionRatio: clampedCr,
        minLambda:
          config.fuelType === 'hydrogen' && nextIsSI
            ? 0.94
            : config.minLambda,
      });
    }
  };

  const handleStrokeChangeMm = (strokeMm: number) => {
    const strokeM = Units.mmToM(strokeMm);
    const minRod = strokeM * PARAM_LIMITS.minRodToStrokeRatio;
    const maxRod = strokeM * PARAM_LIMITS.maxRodToStrokeRatio;
    const clampedRod = Math.min(maxRod, Math.max(minRod, config.conRodLengthM));
    patch({ strokeM, conRodLengthM: clampedRod });
  };

  // Pick worst utilization per limit across full WOT sweep for honest engineering status
  const worstLimits = useMemo(() => {
    const map = new Map<string, (typeof sweep.points)[number]['limits'][number]>();
    for (const pt of sweep.points) {
      for (const lim of pt.limits) {
        const prev = map.get(lim.id);
        if (!prev || lim.utilizationRatio > prev.utilizationRatio) {
          map.set(lim.id, lim);
        }
      }
    }
    return Array.from(map.values());
  }, [sweep]);

  const peakPowerPoint = useMemo(() => {
    return (
      sweep.points.find((p) => p.rpm === sweep.peakPower.rpm) ??
      sweep.points[Math.floor(sweep.points.length / 2)]!
    );
  }, [sweep]);

  const statusBadgeClass =
    sweep.overallStatus === 'critical'
      ? 'badge-critical'
      : sweep.overallStatus === 'warning'
        ? 'badge-warning'
        : 'badge-ok';

  const statusText =
    sweep.overallStatus === 'critical'
      ? dict.designer.statusCritical
      : sweep.overallStatus === 'warning'
        ? dict.designer.statusWarning
        : dict.designer.statusOk;

  const minRodMm = Math.ceil(Units.mToMm(config.strokeM * PARAM_LIMITS.minRodToStrokeRatio));
  const maxRodMm = Math.floor(Units.mToMm(config.strokeM * PARAM_LIMITS.maxRodToStrokeRatio));

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{dict.designer.title}</h1>
          <p className="page-subtitle">
            {config.layout} · {Units.m3ToLiters(sweep.geometry.totalDisplacementM3).toFixed(2)} L ·{' '}
            {dict.designer.fuels[config.fuelType]} · {dict.common.metrics.firingOrder}:{' '}
            <span className="mono">{sweep.geometry.firingOrder.join('-')}</span>
          </p>
        </div>

        <div className="btn-row">
          <button
            type="button"
            id="btn-designer-new"
            className="btn"
            onClick={onResetNew}
          >
            {dict.designer.resetPreset}
          </button>
          <button
            type="button"
            id="btn-designer-save"
            className="btn btn-primary"
            onClick={onSave}
          >
            {dict.designer.saveEngine}
            {hasUnsavedChanges ? ' *' : ''}
          </button>
          <button
            type="button"
            id="btn-designer-copy"
            className="btn"
            onClick={onSaveAsCopy}
          >
            {dict.designer.saveAsCopy}
          </button>
          <button
            type="button"
            id="btn-designer-ecu"
            className="btn"
            onClick={onOpenEcu}
          >
            {dict.designer.openEcu}
          </button>
          <button
            type="button"
            id="btn-designer-dyno"
            className="btn btn-secondary"
            onClick={onSendToDyno}
          >
            {dict.designer.sendToDyno}
          </button>
        </div>
      </div>

      <div className="designer-grid">
        {/* LEFT COLUMN: Engineering Parameters */}
        <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="field-group" style={{ marginBottom: 0 }}>
            <input
              id="input-engine-name"
              type="text"
              className="text-input"
              value={config.name}
              placeholder={dict.designer.engineNamePlaceholder}
              onChange={(e) => patch({ name: e.target.value })}
              aria-label="Engine Name"
            />
          </div>

          <div className="segmented" role="tablist" aria-label="Parameter Categories">
            {(
              [
                ['geometry', dict.designer.tabs.geometry],
                ['valvetrain', dict.designer.tabs.valvetrain],
                ['fuel', dict.designer.tabs.fuel],
                ['induction', dict.designer.tabs.induction],
              ] as const
            ).map(([tabId, label]) => (
              <button
                key={tabId}
                type="button"
                role="tab"
                id={`tab-param-${tabId}`}
                aria-selected={paramTab === tabId}
                className={`segmented-btn ${paramTab === tabId ? 'active' : ''}`}
                onClick={() => setParamTab(tabId)}
              >
                {label}
              </button>
            ))}
          </div>

          {paramTab === 'geometry' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="field-group" style={{ marginBottom: 0 }}>
                <span className="field-label">
                  <span>{dict.designer.fields.layout}</span>
                  <span className="mono" style={{ color: 'var(--accent-amber)' }}>
                    {config.cylinders} cyl · {config.bankAngleDeg}°
                  </span>
                </span>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
                  {ALL_LAYOUTS.map((lay) => {
                    const isPrimary = LAYOUT_SPECS[lay].heavyDutyPrimary;
                    return (
                      <button
                        key={lay}
                        type="button"
                        id={`btn-layout-${lay}`}
                        className={`btn btn-sm ${config.layout === lay ? 'btn-primary' : ''}`}
                        onClick={() => handleLayoutChange(lay)}
                      >
                        {lay}
                        {isPrimary ? ' ★' : ''}
                      </button>
                    );
                  })}
                </div>
                <p className="field-hint">{dict.designer.fields.layoutHint}</p>
              </div>

              <PrecisionSlider
                id="slider-bore"
                label={dict.designer.fields.bore}
                value={Units.mToMm(config.boreM)}
                min={70}
                max={175}
                step={1}
                unit="mm"
                onChange={(v) => patch({ boreM: Units.mmToM(v) })}
              />

              <PrecisionSlider
                id="slider-stroke"
                label={dict.designer.fields.stroke}
                value={Units.mToMm(config.strokeM)}
                min={70}
                max={195}
                step={1}
                unit="mm"
                onChange={handleStrokeChangeMm}
              />

              <PrecisionSlider
                id="slider-conrod"
                label={dict.designer.fields.conRod}
                value={Units.mToMm(config.conRodLengthM)}
                min={minRodMm}
                max={maxRodMm}
                step={2}
                unit="mm"
                hint={`L/S = ${sweep.geometry.rodToStrokeRatio.toFixed(2)} · λ = ${sweep.geometry.rodRatioLambda.toFixed(3)}`}
                onChange={(v) => patch({ conRodLengthM: Units.mmToM(v) })}
              />

              <PrecisionSlider
                id="slider-cr"
                label={dict.designer.fields.compressionRatio}
                value={config.compressionRatio}
                min={fuelSpec.crBounds.min}
                max={fuelSpec.crBounds.max}
                step={0.1}
                decimals={1}
                unit=":1"
                onChange={(v) => patch({ compressionRatio: v })}
              />

              <PrecisionSlider
                id="slider-rated-rpm"
                label={dict.designer.fields.governedPowerRpm}
                value={config.governedPeakPowerRpm}
                min={1200}
                max={Math.max(1300, config.redlineRpm - 150)}
                step={25}
                unit="rpm"
                onChange={(v) => patch({ governedPeakPowerRpm: v })}
              />

              <PrecisionSlider
                id="slider-redline"
                label={dict.designer.fields.redlineRpm}
                value={config.redlineRpm}
                min={1600}
                max={isSI ? 7200 : 3400}
                step={50}
                unit="rpm"
                onChange={(v) =>
                  patch({
                    redlineRpm: v,
                    governedPeakPowerRpm: Math.min(config.governedPeakPowerRpm, v - 150),
                  })
                }
              />
            </div>
          )}

          {paramTab === 'valvetrain' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="field-group" style={{ marginBottom: 0 }}>
                <label htmlFor="select-block-mat" className="field-label">
                  {dict.designer.fields.blockMaterial}
                </label>
                <select
                  id="select-block-mat"
                  className="select-input"
                  value={config.blockMaterial}
                  onChange={(e) => patch({ blockMaterial: e.target.value as BlockMaterialId })}
                >
                  <option value="cast_iron">{dict.designer.materials.cast_iron}</option>
                  <option value="cgi">{dict.designer.materials.cgi}</option>
                  <option value="aluminum">{dict.designer.materials.aluminum}</option>
                </select>
              </div>

              <div className="field-group" style={{ marginBottom: 0 }}>
                <label htmlFor="select-head-mat" className="field-label">
                  {dict.designer.fields.headMaterial}
                </label>
                <select
                  id="select-head-mat"
                  className="select-input"
                  value={config.headMaterial}
                  onChange={(e) => patch({ headMaterial: e.target.value as HeadMaterialId })}
                >
                  <option value="cast_iron">{dict.designer.materials.cast_iron}</option>
                  <option value="cgi">{dict.designer.materials.cgi}</option>
                  <option value="aluminum">{dict.designer.materials.aluminum}</option>
                </select>
              </div>

              <div className="field-group" style={{ marginBottom: 0 }}>
                <label htmlFor="select-piston-mat" className="field-label">
                  {dict.designer.fields.pistonMaterial}
                </label>
                <select
                  id="select-piston-mat"
                  className="select-input"
                  value={config.pistonMaterial}
                  onChange={(e) => patch({ pistonMaterial: e.target.value as PistonMaterialId })}
                >
                  <option value="forged_steel">{dict.designer.materials.forged_steel}</option>
                  <option value="forged_aluminum">{dict.designer.materials.forged_aluminum}</option>
                </select>
              </div>

              <div className="field-group" style={{ marginBottom: 0 }}>
                <span className="field-label">{dict.designer.fields.valvesPerCyl}</span>
                <div className="segmented">
                  {([2, 4] as const).map((v) => (
                    <button
                      key={v}
                      type="button"
                      className={`segmented-btn ${config.valvesPerCylinder === v ? 'active' : ''}`}
                      onClick={() => patch({ valvesPerCylinder: v })}
                    >
                      {v} V / cyl
                    </button>
                  ))}
                </div>
              </div>

              <div className="field-group" style={{ marginBottom: 0 }}>
                <label htmlFor="select-cam" className="field-label">
                  {dict.designer.fields.camProfile}
                </label>
                <select
                  id="select-cam"
                  className="select-input"
                  value={config.camProfile}
                  onChange={(e) => patch({ camProfile: e.target.value as CamProfileId })}
                >
                  <option value="economy">{dict.designer.cams.economy}</option>
                  <option value="balanced">{dict.designer.cams.balanced}</option>
                  <option value="high_output">{dict.designer.cams.high_output}</option>
                </select>
              </div>
            </div>
          )}

          {paramTab === 'fuel' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="field-group" style={{ marginBottom: 0 }}>
                <label htmlFor="select-fuel" className="field-label">
                  {dict.designer.fields.fuelType}
                </label>
                <select
                  id="select-fuel"
                  className="select-input"
                  value={config.fuelType}
                  onChange={(e) => handleFuelChange(e.target.value as FuelType)}
                >
                  <option value="diesel">{dict.designer.fuels.diesel}</option>
                  <option value="lng_dual_fuel">{dict.designer.fuels.lng_dual_fuel}</option>
                  <option value="gasoline">{dict.designer.fuels.gasoline}</option>
                  <option value="ethanol_e85">{dict.designer.fuels.ethanol_e85}</option>
                  <option value="cng">{dict.designer.fuels.cng}</option>
                  <option value="hydrogen">{dict.designer.fuels.hydrogen}</option>
                </select>
                <p className="field-hint mono">
                  LHV {(fuelSpec.lhvJKg / 1e6).toFixed(1)} MJ/kg · AFR {fuelSpec.stoichAfr.toFixed(1)}:1
                  {fuelSpec.octaneRon ? ` · ${fuelSpec.octaneRon} RON` : ''}
                </p>
              </div>

              {config.fuelType === 'lng_dual_fuel' && (
                <PrecisionSlider
                  id="slider-pilot-share"
                  label={dict.designer.fields.pilotShare}
                  value={config.pilotFuelEnergyShare * 100}
                  min={4}
                  max={25}
                  step={1}
                  unit="%"
                  onChange={(v) => patch({ pilotFuelEnergyShare: v / 100 })}
                />
              )}

              {isH2 && (
                <div className="field-group" style={{ marginBottom: 0 }}>
                  <div className="segmented" role="group" aria-label="H2 Injection Mode">
                    <button
                      type="button"
                      id="btn-h2-pfi"
                      className={`segmented-btn ${config.injectionPressurePa < 20e5 ? 'active' : ''}`}
                      onClick={() => patch({ injectionPressurePa: 6e5 })}
                    >
                      {dict.wiebe.h2Injection.pfiPreset}
                    </button>
                    <button
                      type="button"
                      id="btn-h2-di"
                      className={`segmented-btn ${config.injectionPressurePa >= 20e5 ? 'active' : ''}`}
                      onClick={() => patch({ injectionPressurePa: 40e5 })}
                    >
                      {dict.wiebe.h2Injection.diPreset}
                    </button>
                  </div>
                  <p className="field-hint">
                    {config.injectionPressurePa >= 20e5
                      ? dict.wiebe.h2Injection.modeDi
                      : dict.wiebe.h2Injection.modePfi}
                  </p>
                </div>
              )}

              <PrecisionSlider
                id="slider-rail-press"
                label={dict.designer.fields.injectionPressure}
                value={Units.paToBar(config.injectionPressurePa)}
                min={isH2 ? 3 : isSI ? 5 : 800}
                max={isH2 ? 60 : isSI ? 400 : 3000}
                step={isH2 ? 1 : isSI ? 10 : 50}
                unit="bar"
                onChange={(v) => patch({ injectionPressurePa: Units.barToPa(v) })}
              />

              <PrecisionSlider
                id="slider-soi"
                label={
                  isSI
                    ? dict.designer.fields.sparkTiming
                    : dict.designer.fields.injectionTiming
                }
                value={config.injectionTimingDegBTDC}
                min={0}
                max={isSI ? 36 : 14}
                step={0.5}
                decimals={1}
                unit="° BTDC"
                onChange={(v) => patch({ injectionTimingDegBTDC: v })}
              />

              {!isSI && (
                <PrecisionSlider
                  id="slider-max-fuel"
                  label={dict.designer.fields.maxFuelPerCycle}
                  value={Units.kgToMg(config.maxFuelPerCycleKg)}
                  min={60}
                  max={480}
                  step={4}
                  unit="mg"
                  onChange={(v) => patch({ maxFuelPerCycleKg: Units.mgToKg(v) })}
                />
              )}

              <PrecisionSlider
                id="slider-min-lambda"
                label={
                  isSI
                    ? dict.designer.fields.targetLambda
                    : dict.designer.fields.minLambda
                }
                value={config.minLambda}
                min={isH2 ? 1.3 : isSI ? 0.78 : 1.12}
                max={isH2 ? 3.8 : isSI ? 1.25 : 1.75}
                step={isH2 ? 0.05 : 0.02}
                decimals={2}
                unit="λ"
                onChange={(v) => patch({ minLambda: v })}
              />
            </div>
          )}

          {paramTab === 'induction' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="field-group" style={{ marginBottom: 0 }}>
                <label htmlFor="select-aspiration" className="field-label">
                  {dict.designer.fields.aspiration}
                </label>
                <select
                  id="select-aspiration"
                  className="select-input"
                  value={config.aspiration}
                  onChange={(e) => {
                    const asp = e.target.value as AspirationType;
                    patch({
                      aspiration: asp,
                      targetBoostPa:
                        asp === 'naturally_aspirated'
                          ? 0
                          : Math.max(isSI ? 0.8e5 : 1.5e5, config.targetBoostPa),
                      intercoolerEfficiency:
                        asp === 'naturally_aspirated'
                          ? 0
                          : Math.max(0.75, config.intercoolerEfficiency),
                    });
                  }}
                >
                  <option value="naturally_aspirated">{dict.designer.aspirations.naturally_aspirated}</option>
                  <option value="single_turbo">{dict.designer.aspirations.single_turbo}</option>
                  <option value="twin_turbo">{dict.designer.aspirations.twin_turbo}</option>
                  <option value="sequential_turbo">{dict.designer.aspirations.sequential_turbo}</option>
                  <option value="vgt_turbo">{dict.designer.aspirations.vgt_turbo}</option>
                  <option value="compound_turbo">{dict.designer.aspirations.compound_turbo}</option>
                </select>
              </div>

              {config.aspiration !== 'naturally_aspirated' && (
                <>
                  <PrecisionSlider
                    id="slider-turbo-size"
                    label={dict.designer.fields.turboSize}
                    value={config.turboSizeFactor ?? 1.0}
                    min={0.65}
                    max={1.55}
                    step={0.05}
                    decimals={2}
                    unit="×"
                    onChange={(v) => patch({ turboSizeFactor: v })}
                  />

                  <PrecisionSlider
                    id="slider-boost"
                    label={dict.designer.fields.targetBoost}
                    value={Units.paToBar(config.targetBoostPa)}
                    min={0.2}
                    max={3.2}
                    step={0.05}
                    decimals={2}
                    unit="bar"
                    onChange={(v) => patch({ targetBoostPa: Units.barToPa(v) })}
                  />

                  <PrecisionSlider
                    id="slider-intercooler"
                    label={dict.designer.fields.intercoolerEff}
                    value={config.intercoolerEfficiency * 100}
                    min={0}
                    max={90}
                    step={2}
                    unit="%"
                    onChange={(v) => patch({ intercoolerEfficiency: v / 100 })}
                  />
                </>
              )}

              <PrecisionSlider
                id="slider-exhaust-rest"
                label={dict.designer.fields.exhaustRestriction}
                value={config.exhaustRestrictionFactor}
                min={0.75}
                max={1.4}
                step={0.05}
                decimals={2}
                unit="×"
                onChange={(v) => patch({ exhaustRestrictionFactor: v })}
              />

              <div className="field-group" style={{ marginBottom: 0 }}>
                <label htmlFor="select-cooling" className="field-label">
                  {dict.designer.fields.coolingSystem}
                </label>
                <select
                  id="select-cooling"
                  className="select-input"
                  value={config.coolingSystem}
                  onChange={(e) => patch({ coolingSystem: e.target.value as CoolingSystemId })}
                >
                  <option value="standard">{dict.designer.cooling.standard}</option>
                  <option value="heavy_duty">{dict.designer.cooling.heavy_duty}</option>
                  <option value="arctic_hd">{dict.designer.cooling.arctic_hd}</option>
                </select>
              </div>

              <div className="field-group" style={{ marginBottom: 0 }}>
                <label htmlFor="select-lube" className="field-label">
                  {dict.designer.fields.lubricationSystem}
                </label>
                <select
                  id="select-lube"
                  className="select-input"
                  value={config.lubricationSystem}
                  onChange={(e) => patch({ lubricationSystem: e.target.value as LubricationSystemId })}
                >
                  <option value="standard">{dict.designer.lube.standard}</option>
                  <option value="high_pressure_hd">{dict.designer.lube.high_pressure_hd}</option>
                  <option value="variable_displacement">{dict.designer.lube.variable_displacement}</option>
                </select>
              </div>
            </div>
          )}
        </div>

        {/* RIGHT COLUMN: Live CAD, KPIs, Charts & Limit Envelope */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Key Output KPI Strip */}
          <div className="kpi-strip">
            <div className="kpi-card">
              <span className="kpi-label">{dict.common.metrics.displacement}</span>
              <span className="kpi-value" data-testid="kpi-displacement">
                {Units.m3ToLiters(sweep.geometry.totalDisplacementM3).toFixed(2)} L
              </span>
              <span className="kpi-sub">
                {Math.round(sweep.geometry.estimatedDryMassKg)} kg · €
                {sweep.geometry.estimatedCostEur.toLocaleString('en-US')}
              </span>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">{dict.common.metrics.power}</span>
              <span className="kpi-value" style={{ color: 'var(--accent-cyan)' }} data-testid="kpi-peak-power">
                {formatPowerPrimary(sweep.peakPower.powerW, units.power)}
              </span>
              <span className="kpi-sub">
                {formatPowerDual(sweep.peakPower.powerW, units.power)} @ {sweep.peakPower.rpm} rpm
              </span>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">{dict.common.metrics.torque}</span>
              <span className="kpi-value" style={{ color: 'var(--accent-amber)' }} data-testid="kpi-peak-torque">
                {sweep.peakTorque.torqueNm.toFixed(0)} Nm
              </span>
              <span className="kpi-sub">
                @ {sweep.peakTorque.rpm} rpm · BMEP {formatPressure(sweep.peakTorque.bmepPa, units.pressure)}
              </span>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">{dict.common.metrics.bsfc}</span>
              <span className="kpi-value" style={{ color: 'var(--accent-emerald)' }} data-testid="kpi-best-bsfc">
                {formatBsfc(sweep.bestBsfc.bsfcKgPerJ)}
              </span>
              <span className="kpi-sub">
                BTE {(sweep.bestBsfc.brakeThermalEfficiency * 100).toFixed(1)} % @ {sweep.bestBsfc.rpm} rpm
              </span>
            </div>
          </div>

          {/* 2D CAD / Live 3D Kinematics Visualizer */}
          <div className="panel">
            <div className="panel-header">
              <h2 className="panel-title">{dict.designer.cadCaption}</h2>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <div className="segmented" style={{ padding: 2 }}>
                  <button
                    type="button"
                    id="btn-designer-view-2d"
                    className={`segmented-btn ${visualMode === '2d' ? 'active' : ''}`}
                    onClick={() => setVisualMode('2d')}
                  >
                    {dict.studio3d.view2dCad}
                  </button>
                  <button
                    type="button"
                    id="btn-designer-view-3d"
                    className={`segmented-btn ${visualMode === '3d' ? 'active' : ''}`}
                    onClick={() => setVisualMode('3d')}
                  >
                    {dict.studio3d.view3dLive}
                  </button>
                </div>
                <span className="mono" style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                  {dict.designer.cadRpmLabel}: {previewRpm} rpm
                </span>
                <input
                  type="range"
                  min={config.idleRpm}
                  max={config.redlineRpm}
                  step={50}
                  value={Math.min(config.redlineRpm, Math.max(config.idleRpm, previewRpm))}
                  onChange={(e) => setPreviewRpm(Number(e.target.value))}
                  style={{ width: 110 }}
                  aria-label="CAD preview RPM"
                />
              </div>
            </div>
            {visualMode === '2d' ? (
              <EngineCrossSectionCanvas config={config} previewRpm={previewRpm} />
            ) : (
              <Suspense
                fallback={
                  <div
                    style={{
                      height: 290,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      background: '#07090c',
                      borderRadius: 'var(--radius-sm)',
                    }}
                    className="mono"
                  >
                    {dict.studio3d.loading3d}
                  </div>
                }
              >
                <LazyEngineScene3D
                  config={config}
                  rpm={previewRpm}
                  throttle={0.75}
                  viewMode="cutaway"
                  heightPx={290}
                />
              </Suspense>
            )}
          </div>

          {/* Interactive Telemetry Charts (Phase 1 + Phase 2 Compressor Map & 2D BSFC Contour) */}
          <div className="panel">
            <div className="segmented" style={{ marginBottom: 12 }} role="tablist" aria-label="Telemetry Charts">
              {(
                [
                  ['power', dict.designer.charts.powerTorque],
                  ['bsfc', dict.designer.charts.bsfcEfficiency],
                  ['bsfcContour', dict.designer.charts.bsfcContour],
                  ['compressor', dict.designer.charts.compressorMap],
                  ['mep', dict.designer.charts.mepBreakdown],
                  ['energy', dict.designer.charts.energyBalance],
                  ['pv', dict.designer.charts.pvKinematics],
                ] as const
              ).map(([tabId, label]) => (
                <button
                  key={tabId}
                  type="button"
                  role="tab"
                  id={`tab-chart-${tabId}`}
                  aria-selected={chartTab === tabId}
                  className={`segmented-btn ${chartTab === tabId ? 'active' : ''}`}
                  onClick={() => setChartTab(tabId)}
                >
                  {label}
                </button>
              ))}
            </div>

            {chartTab === 'power' && <PowerTorqueChart sweep={sweep} units={units} />}
            {chartTab === 'bsfc' && <BsfcEfficiencyChart sweep={sweep} />}
            {chartTab === 'bsfcContour' && (
              <BsfcContourChart
                map={bsfcMap}
                loading={bsfcLoading}
                loadingLabel={dict.designer.bsfcLoading}
              />
            )}
            {chartTab === 'compressor' && (
              <CompressorMapChart
                config={config}
                geometry={sweep.geometry}
                operatingPoints={sweep.points}
                syntheticBadgeLabel={dict.designer.syntheticMapBadge}
              />
            )}
            {chartTab === 'mep' && <MepBreakdownChart sweep={sweep} units={units} />}
            {chartTab === 'energy' && <EnergyBalanceCard point={peakPowerPoint} />}
            {chartTab === 'pv' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
                  <div className="segmented" role="group" aria-label="Cycle Model Level">
                    <button
                      type="button"
                      id="btn-wiebe-toggle-l1"
                      className={`segmented-btn ${pvMode === 'l1' ? 'active' : ''}`}
                      onClick={() => setPvMode('l1')}
                    >
                      {dict.wiebe.modeLevel1}
                    </button>
                    <button
                      type="button"
                      id="btn-wiebe-toggle-l3"
                      className={`segmented-btn ${pvMode === 'l3' ? 'active' : ''}`}
                      onClick={() => setPvMode('l3')}
                    >
                      {dict.wiebe.modeLevel3}
                    </button>
                  </div>

                  {pvMode === 'l3' && (
                    <div className="segmented" role="group" aria-label="Wiebe Operating Point">
                      <button
                        type="button"
                        id="btn-wiebe-pt-torque"
                        className={`segmented-btn ${wiebePointMode === 'torque' ? 'active' : ''}`}
                        onClick={() => setWiebePointMode('torque')}
                      >
                        {dict.wiebe.points.peakTorqueRpm} ({sweep.peakTorque.rpm})
                      </button>
                      <button
                        type="button"
                        id="btn-wiebe-pt-power"
                        className={`segmented-btn ${wiebePointMode === 'power' ? 'active' : ''}`}
                        onClick={() => setWiebePointMode('power')}
                      >
                        {dict.wiebe.points.peakPowerRpm} ({sweep.peakPower.rpm})
                      </button>
                    </div>
                  )}
                </div>

                {pvMode === 'l1' ? (
                  <DualCyclePVChart point={peakPowerPoint} units={units} />
                ) : wiebeLoading || !wiebeResult ? (
                  <div
                    className="mono"
                    style={{
                      padding: '48px 16px',
                      textAlign: 'center',
                      color: 'var(--ink-secondary)',
                      background: 'var(--surface-inset)',
                      borderRadius: 'var(--radius-sm)',
                    }}
                  >
                    {dict.wiebe.loading}
                  </div>
                ) : (
                  <WiebeCycleChart result={wiebeResult} units={units} lang={lang} />
                )}
              </div>
            )}
          </div>

          {/* Mechanical, Thermal, Turbo & Knock Stress Limits */}
          <div className="panel">
            <div className="panel-header">
              <h2 className="panel-title">{dict.designer.limitsTitle}</h2>
              <span className={`badge ${statusBadgeClass}`}>{statusText}</span>
            </div>
            <div className="two-col-grid">
              {worstLimits.map((lim) => {
                const pct = Math.min(100, Math.round(lim.utilizationRatio * 100));
                let actualStr = '';
                let limitStr = '';
                if (lim.id === 'peak_cylinder_pressure') {
                  actualStr = formatPressure(lim.value, units.pressure, 0);
                  limitStr = formatPressure(lim.limit, units.pressure, 0);
                } else if (lim.id === 'mean_piston_speed') {
                  actualStr = `${lim.value.toFixed(2)} m/s`;
                  limitStr = `${lim.limit.toFixed(1)} m/s`;
                } else if (lim.id === 'exhaust_temperature') {
                  actualStr = formatTempC(lim.value);
                  limitStr = formatTempC(lim.limit);
                } else if (lim.id === 'thermal_rejection') {
                  actualStr = `${(lim.value / 1000).toFixed(0)} kW`;
                  limitStr = `${(lim.limit / 1000).toFixed(0)} kW`;
                } else if (lim.id === 'conrod_inertia') {
                  actualStr = `${(lim.value / 1000).toFixed(1)} kN`;
                  limitStr = `${(lim.limit / 1000).toFixed(0)} kN`;
                } else if (lim.id === 'turbo_limits') {
                  actualStr = `${(lim.value / 1000).toFixed(1)}k rpm`;
                  limitStr = `${(lim.limit / 1000).toFixed(0)}k rpm`;
                } else if (lim.id === 'knock_margin') {
                  actualStr = `Knock ${lim.value.toFixed(2)}`;
                  limitStr = `< ${lim.limit.toFixed(2)}`;
                } else {
                  actualStr = `λ ${lim.value.toFixed(2)}`;
                  limitStr = `${isSI ? '≈' : '≥'} ${lim.limit.toFixed(2)}`;
                }

                return (
                  <div key={lim.id} className="limit-row">
                    <div className="limit-row-head">
                      <span style={{ color: 'var(--ink-secondary)', fontWeight: 600 }}>
                        {dict.designer.limitLabels[lim.id]}
                      </span>
                      <span className="mono" style={{ fontSize: 12 }}>
                        <strong>{actualStr}</strong> / {limitStr}
                      </span>
                    </div>
                    <div className="limit-bar-track">
                      <div
                        className={`limit-bar-fill ${lim.severity}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
