import React, { useMemo, useState } from 'react';
import {
  BsfcEfficiencyChart,
  DualCyclePVChart,
  EnergyBalanceCard,
  MepBreakdownChart,
  PowerTorqueChart,
} from '../components/charts/PerformanceCharts';
import { EngineCrossSectionCanvas } from '../components/EngineCrossSectionCanvas';
import { PrecisionSlider } from '../components/PrecisionSlider';
import type { Dict } from '../i18n';
import { LAYOUT_SPECS, PARAM_LIMITS } from '../sim/constants';
import type {
  AspirationType,
  BlockMaterialId,
  CamProfileId,
  CoolingSystemId,
  DynoSweepResult,
  EngineConfig,
  EngineLayout,
  FuelType,
  HeadMaterialId,
  LubricationSystemId,
  PistonMaterialId,
} from '../sim/types';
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
type DesignerChartTab = 'power' | 'bsfc' | 'mep' | 'energy' | 'pv';

export interface EngineDesignerViewProps {
  dict: Dict;
  units: UnitPreferences;
  config: EngineConfig;
  sweep: DynoSweepResult;
  hasUnsavedChanges: boolean;
  onChange: (next: EngineConfig) => void;
  onSave: () => void;
  onSaveAsCopy: () => void;
  onSendToDyno: () => void;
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
  dict,
  units,
  config,
  sweep,
  hasUnsavedChanges,
  onChange,
  onSave,
  onSaveAsCopy,
  onSendToDyno,
  onResetNew,
}) => {
  const [paramTab, setParamTab] = useState<DesignerParamTab>('geometry');
  const [chartTab, setChartTab] = useState<DesignerChartTab>('power');
  const [previewRpm, setPreviewRpm] = useState<number>(1200);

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
                min={13.0}
                max={22.0}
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
                max={3400}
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
                  onChange={(e) => {
                    const fuelType = e.target.value as FuelType;
                    patch({
                      fuelType,
                      pilotFuelEnergyShare: fuelType === 'lng_dual_fuel' ? 0.08 : 0,
                    });
                  }}
                >
                  <option value="diesel">{dict.designer.fuels.diesel}</option>
                  <option value="lng_dual_fuel">{dict.designer.fuels.lng_dual_fuel}</option>
                </select>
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

              <PrecisionSlider
                id="slider-rail-press"
                label={dict.designer.fields.injectionPressure}
                value={Units.paToBar(config.injectionPressurePa)}
                min={800}
                max={3000}
                step={50}
                unit="bar"
                onChange={(v) => patch({ injectionPressurePa: Units.barToPa(v) })}
              />

              <PrecisionSlider
                id="slider-soi"
                label={dict.designer.fields.injectionTiming}
                value={config.injectionTimingDegBTDC}
                min={0}
                max={14}
                step={0.5}
                decimals={1}
                unit="° BTDC"
                onChange={(v) => patch({ injectionTimingDegBTDC: v })}
              />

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

              <PrecisionSlider
                id="slider-min-lambda"
                label={dict.designer.fields.minLambda}
                value={config.minLambda}
                min={1.12}
                max={1.75}
                step={0.02}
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
                      targetBoostPa: asp === 'naturally_aspirated' ? 0 : Math.max(1.5e5, config.targetBoostPa),
                      intercoolerEfficiency: asp === 'naturally_aspirated' ? 0 : Math.max(0.75, config.intercoolerEfficiency),
                    });
                  }}
                >
                  <option value="naturally_aspirated">{dict.designer.aspirations.naturally_aspirated}</option>
                  <option value="single_turbo">{dict.designer.aspirations.single_turbo}</option>
                  <option value="vgt_turbo">{dict.designer.aspirations.vgt_turbo}</option>
                  <option value="compound_turbo">{dict.designer.aspirations.compound_turbo}</option>
                </select>
              </div>

              {config.aspiration !== 'naturally_aspirated' && (
                <>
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
                max={1.40}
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

          {/* 2D CAD Kinematics Visualizer */}
          <div className="panel">
            <div className="panel-header">
              <h2 className="panel-title">{dict.designer.cadCaption}</h2>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span className="mono" style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                  {dict.designer.cadRpmLabel}: {previewRpm} rpm
                </span>
                <input
                  type="range"
                  min={config.idleRpm}
                  max={config.redlineRpm}
                  step={50}
                  value={previewRpm}
                  onChange={(e) => setPreviewRpm(Number(e.target.value))}
                  style={{ width: 110 }}
                  aria-label="CAD preview RPM"
                />
              </div>
            </div>
            <EngineCrossSectionCanvas config={config} previewRpm={previewRpm} />
          </div>

          {/* Interactive Telemetry Charts */}
          <div className="panel">
            <div className="segmented" style={{ marginBottom: 12 }} role="tablist" aria-label="Telemetry Charts">
              {(
                [
                  ['power', dict.designer.charts.powerTorque],
                  ['bsfc', dict.designer.charts.bsfcEfficiency],
                  ['mep', dict.designer.charts.mepBreakdown],
                  ['energy', dict.designer.charts.energyBalance],
                  ['pv', dict.designer.charts.pvKinematics],
                ] as const
              ).map(([tabId, label]) => (
                <button
                  key={tabId}
                  type="button"
                  role="tab"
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
            {chartTab === 'mep' && <MepBreakdownChart sweep={sweep} units={units} />}
            {chartTab === 'energy' && <EnergyBalanceCard point={peakPowerPoint} />}
            {chartTab === 'pv' && <DualCyclePVChart point={peakPowerPoint} units={units} />}
          </div>

          {/* Mechanical & Thermal Stress Limits */}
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
                } else {
                  actualStr = `λ ${lim.value.toFixed(2)}`;
                  limitStr = `≥ ${lim.limit.toFixed(2)}`;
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
