import { ChevronDown, ChevronRight, HeartPulse } from 'lucide-react';
import { useState } from 'react';
import {
  BLOOD_VOLUME_NORMAL,
  BODYTEMP_NORMAL,
  LIVER_PRESETS,
  MAX_HEALTH,
} from '../engine/constants';
import { computeStat } from '../engine/simulator';
import type {
  EnvironmentPreset,
  LiverTypeId,
  MobStat,
  OrganSlot,
  PatientConfig,
  WoundSeverity,
} from '../engine/types';
import { NumericInput } from './NumericInput';
import { AllergySection } from './patient/AllergySection';
import { ClothingProtectionSection } from './patient/ClothingProtectionSection';
import { CollapsibleSection } from './ui/CollapsibleSection';
import { SliderNumericRow } from './ui/SliderNumericRow';
import { DAMAGE_META, ORGAN_META } from './uiMeta';

interface PatientPanelProps {
  patient: PatientConfig;
  onChange: (next: PatientConfig) => void;
}

const STAT_ZH: Record<MobStat, string> = {
  STABLE: '稳定 (Stable)',
  SOFT_CRIT: '轻危 (Soft Crit)',
  HARD_CRIT: '重危 (Hard Crit)',
  DEAD: '死亡 (Dead)',
};

const EMPTY_TRAITS = new Set<string>();

const STATUS_TOGGLES: ReadonlyArray<{
  key: 'irradiated' | 'unconscious' | 'inStasis' | 'husked';
  label: string;
}> = [
  { key: 'irradiated', label: '受辐射' },
  { key: 'unconscious', label: '昏迷/睡眠' },
  { key: 'inStasis', label: '静滞床' },
  { key: 'husked', label: '焦尸化' },
];

export function PatientPanel({ patient, onChange }: PatientPanelProps) {
  const [openPanel, setOpenPanel] = useState(true);
  const [openOrgans, setOpenOrgans] = useState(false);
  const [openBlood, setOpenBlood] = useState(false);
  const [openEnv, setOpenEnv] = useState(false);
  const [openAllergy, setOpenAllergy] = useState(false);

  const initialHP = MAX_HEALTH - patient.brute - patient.burn - patient.tox - patient.oxy;
  const initialStat = computeStat(initialHP, patient.organs.brain, EMPTY_TRAITS, 'STABLE', patient.bloodVolume);

  const setField = <K extends keyof PatientConfig>(key: K, value: PatientConfig[K]) => {
    onChange({ ...patient, [key]: value });
  };

  const setOrgan = (slot: OrganSlot, value: number) => {
    onChange({
      ...patient,
      organs: { ...patient.organs, [slot]: Math.max(0, value) },
    });
  };

  const applyEnvironment = (env: EnvironmentPreset) => {
    if (env === 'normal') {
      onChange({ ...patient, environment: 'normal', ambientTemp: 293.15, bodyTemp: BODYTEMP_NORMAL });
    } else if (env === 'cryo') {
      onChange({ ...patient, environment: 'cryo', ambientTemp: 170, bodyTemp: 220, unconscious: true });
    } else if (env === 'hot') {
      onChange({ ...patient, environment: 'hot', ambientTemp: 420, bodyTemp: 390 });
    } else {
      onChange({ ...patient, environment: 'vacuum', ambientTemp: 2.7 });
    }
  };

  return (
    <section className="panel" aria-labelledby="patient-panel-heading">
      <div className={`panel-header ${openPanel ? '' : 'collapsed'}`}>
        <h2 className="panel-heading">
          <button
            type="button"
            className="panel-collapse-toggle"
            aria-expanded={openPanel}
            aria-controls="patient-panel-body"
            onClick={() => setOpenPanel((v) => !v)}
          >
            {openPanel ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
            <span className="panel-title" id="patient-panel-heading">
              <HeartPulse size={15} style={{ color: 'var(--c-brute)' }} aria-hidden="true" />
              患者初始伤势与生理状态
            </span>
          </button>
        </h2>
        <span
          className={`stat-badge stat-${initialStat}`}
          aria-label={`初始生命状态：HP ${initialHP.toFixed(0)}，${STAT_ZH[initialStat]}`}
        >
          HP {initialHP.toFixed(0)} · {STAT_ZH[initialStat]}
        </span>
      </div>

      {openPanel && (
        <div className="panel-body" id="patient-panel-body">
          <div className="quick-chips" role="group" aria-label="伤势快捷预设">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onChange({ ...patient, brute: 0, burn: 0, tox: 0, oxy: 0, stamina: 0 })}
            >
              清空伤势
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onChange({ ...patient, brute: 55, burn: 45, tox: 20, oxy: 15, stamina: 0 })}
            >
              中度外伤
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onChange({ ...patient, brute: 85, burn: 30, tox: 15, oxy: 45, stamina: 0 })}
            >
              重危濒死 (-75HP)
            </button>
          </div>

          <fieldset className="fieldset-group">
            <legend className="sr-only">初始伤害数值</legend>
            {DAMAGE_META.map((f) => (
              <SliderNumericRow
                key={f.key}
                id={`patient-dmg-${f.key}`}
                label={
                  <>
                    <span className="color-dot" style={{ background: f.cssVar }} aria-hidden="true" />
                    <span>{f.shortLabel}</span>
                  </>
                }
                value={patient[f.key]}
                min={0}
                max={f.sliderMax}
                numericMax={400}
                fallback={0}
                numericAriaLabel={`${f.shortLabel}数值`}
                onChange={(v) => setField(f.key, v)}
              />
            ))}
          </fieldset>

          {/* Organs & Liver */}
          <CollapsibleSection
            open={openOrgans}
            onToggle={() => setOpenOrgans((v) => !v)}
            panelId="patient-organs-panel"
            srLegend="器官损伤与肝脏型号"
            label={<span>器官损伤与肝脏型号 ({LIVER_PRESETS[patient.liverType].label.split(' ')[0]})</span>}
          >
            <div>
              <label className="control-label" htmlFor="patient-liver-type" style={{ marginBottom: 4, display: 'block' }}>
                肝脏类型
              </label>
              <select
                id="patient-liver-type"
                className="ui-select"
                style={{ width: '100%' }}
                value={patient.liverType}
                onChange={(e) => setField('liverType', e.target.value as LiverTypeId)}
              >
                {Object.values(LIVER_PRESETS).map((lp) => (
                  <option key={lp.id} value={lp.id}>
                    {lp.label}
                  </option>
                ))}
              </select>
            </div>
            {ORGAN_META.map((o) => {
              const orgMax =
                o.slot === 'liver'
                  ? LIVER_PRESETS[patient.liverType].maxHealth || 100
                  : o.defaultMaxHealth;
              const disabled = o.slot === 'liver' && patient.liverType === 'none';
              return (
                <SliderNumericRow
                  key={o.slot}
                  id={`patient-organ-${o.slot}`}
                  label={o.label}
                  value={patient.organs[o.slot]}
                  min={0}
                  max={orgMax}
                  fallback={0}
                  disabled={disabled}
                  numericAriaLabel={`${o.label}损伤数值`}
                  onChange={(v) => setOrgan(o.slot, v)}
                />
              );
            })}
          </CollapsibleSection>

          {/* Blood & Wounds */}
          <CollapsibleSection
            open={openBlood}
            onToggle={() => setOpenBlood((v) => !v)}
            panelId="patient-blood-panel"
            srLegend="血液与伤口"
            label={
              <span>
                血液与伤口 ({((patient.bloodVolume / BLOOD_VOLUME_NORMAL) * 100).toFixed(0)}% 血量 · 伤口 {patient.woundCount})
              </span>
            }
          >
            <SliderNumericRow
              id="patient-blood-volume"
              label="血量(u)"
              value={patient.bloodVolume}
              min={0}
              max={BLOOD_VOLUME_NORMAL}
              step={10}
              fallback={0}
              numericAriaLabel="血量数值(u)"
              onChange={(v) => setField('bloodVolume', v)}
            />
            <SliderNumericRow
              id="patient-bleed-flow"
              label="出血流速"
              value={patient.bleedFlow}
              min={0}
              max={10}
              numericMax={30}
              step={0.5}
              numericStep={0.5}
              fallback={0}
              numericAriaLabel="出血流速数值"
              onChange={(v) => setField('bleedFlow', v)}
            />
            <div className="grid-2">
              <div>
                <label className="control-label" htmlFor="patient-wound-severity" style={{ marginBottom: 4, display: 'block' }}>
                  伤口严重度
                </label>
                <select
                  id="patient-wound-severity"
                  className="ui-select"
                  style={{ width: '100%' }}
                  value={patient.woundSeverity}
                  onChange={(e) => {
                    const sev = e.target.value as WoundSeverity;
                    onChange({
                      ...patient,
                      woundSeverity: sev,
                      woundCount: sev === 'none' ? 0 : Math.max(1, patient.woundCount),
                    });
                  }}
                >
                  <option value="none">无严重伤口</option>
                  <option value="moderate">中度 (33点)</option>
                  <option value="severe">重度 (66点)</option>
                  <option value="critical">危重 (99点)</option>
                </select>
              </div>
              <div>
                <div className="control-label" style={{ marginBottom: 4 }}>
                  伤口数量
                </div>
                <NumericInput
                  className="ui-input mono"
                  style={{ width: '100%' }}
                  min={0}
                  max={6}
                  integer
                  fallback={0}
                  ariaLabel="伤口数量"
                  disabled={patient.woundSeverity === 'none'}
                  value={patient.woundCount}
                  onCommit={(v) => setField('woundCount', v)}
                />
              </div>
            </div>
          </CollapsibleSection>

          {/* Temperature, Environment & Status */}
          <CollapsibleSection
            open={openEnv}
            onToggle={() => setOpenEnv((v) => !v)}
            panelId="patient-env-panel"
            srLegend="体温、代谢效率与状态"
            label={
              <span>
                体温、代谢效率与状态 ({patient.bodyTemp.toFixed(0)}K / {(patient.bodyTemp - 273.15).toFixed(0)}°C)
              </span>
            }
          >
            <div>
              <div className="control-label" id="patient-env-presets-label" style={{ marginBottom: 4 }}>
                环境预设
              </div>
              <div className="grid-2" role="group" aria-labelledby="patient-env-presets-label">
                {(
                  [
                    ['normal', '常温气室 (293K)'],
                    ['cryo', '低温冷冻仓 (170K)'],
                    ['hot', '高温火场 (420K)'],
                    ['vacuum', '真空失压 (2.7K)'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    className={`btn btn-sm ${patient.environment === id ? 'btn-primary' : ''}`}
                    aria-pressed={patient.environment === id}
                    onClick={() => applyEnvironment(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <SliderNumericRow
              id="patient-body-temp"
              label="初始体温"
              value={patient.bodyTemp}
              numericValue={Math.round(patient.bodyTemp)}
              min={100}
              max={500}
              numericMin={50}
              numericMax={1000}
              step={5}
              integer
              fallback={310}
              numericAriaLabel="初始体温数值(K)"
              onChange={(v) => setField('bodyTemp', v)}
            />

            <div className="grid-2">
              <div>
                <label className="control-label" htmlFor="patient-metab-eff" style={{ marginBottom: 4, display: 'block' }}>
                  饱食代谢效率
                </label>
                <select
                  id="patient-metab-eff"
                  className="ui-select mono"
                  style={{ width: '100%' }}
                  value={patient.metabolismEfficiency}
                  onChange={(e) => setField('metabolismEfficiency', Number(e.target.value))}
                >
                  <option value={0.8}>0.8x (饥饿)</option>
                  <option value={1.0}>1.0x (正常)</option>
                  <option value={1.25}>1.25x (饱足)</option>
                </select>
              </div>
              <div>
                <div className="control-label" style={{ marginBottom: 4 }}>
                  衣物生物防护 (%)
                </div>
                <NumericInput
                  className="ui-input mono"
                  style={{ width: '100%' }}
                  min={0}
                  max={100}
                  step={5}
                  integer
                  fallback={0}
                  ariaLabel="衣物生物防护百分比"
                  value={Math.round(patient.touchProtection * 100)}
                  onCommit={(v) => setField('touchProtection', v / 100)}
                />
              </div>
            </div>

            <ClothingProtectionSection
              patient={patient}
              onChange={onChange}
              onUpdateClothing={(next) => setField('clothingProtection', next)}
            />

            <div className="quick-chips" role="group" aria-label="生理与环境状态开关">
              <label className={`checkbox-pill ${patient.onFire ? 'checked' : ''}`}>
                <input
                  type="checkbox"
                  checked={patient.onFire}
                  onChange={(e) =>
                    onChange({ ...patient, onFire: e.target.checked, fireStacks: e.target.checked ? 10 : 0 })
                  }
                />
                着火中
              </label>
              {STATUS_TOGGLES.map(({ key, label }) => (
                <label key={key} className={`checkbox-pill ${patient[key] ? 'checked' : ''}`}>
                  <input
                    type="checkbox"
                    checked={patient[key]}
                    onChange={(e) => setField(key, e.target.checked)}
                  />
                  {label}
                </label>
              ))}
            </div>
          </CollapsibleSection>

          {/* Medicine & Chemical Allergies */}
          <AllergySection
            open={openAllergy}
            onToggle={() => setOpenAllergy((v) => !v)}
            allergies={patient.allergies}
            chemicalAllergy={patient.chemicalAllergy}
            onAllergiesChange={(next) => setField('allergies', next)}
            onChemicalAllergyChange={(next) => setField('chemicalAllergy', next)}
          />
        </div>
      )}
    </section>
  );
}
