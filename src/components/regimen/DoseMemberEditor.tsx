import { SSMOBS_DT } from '../../engine/constants';
import {
  REAGENTS,
  computeEffectiveOD,
  computePurityEffectInfo,
  estimateSlowReleasePeak,
  getDisplayColor,
} from '../../engine/reagents';
import type { DoseEvent, ReagentDef } from '../../engine/types';
import { NumericInput } from '../NumericInput';

interface DoseNameButtonProps {
  dose: DoseEvent;
  def: ReagentDef;
  hitsExtremeAllergy: boolean;
  hitsChemicalAllergy: boolean;
  showEnName?: boolean;
  isPopoverOpen: boolean;
  registerBtnRef: (doseId: string, el: HTMLButtonElement | null) => void;
  onTogglePopover: (doseId: string) => void;
  onShowHover: (def: ReagentDef, anchor: HTMLElement) => void;
  onClearHover: () => void;
}

export function DoseNameButton({
  dose,
  def,
  hitsExtremeAllergy,
  hitsChemicalAllergy,
  showEnName = true,
  isPopoverOpen,
  registerBtnRef,
  onTogglePopover,
  onShowHover,
  onClearHover,
}: DoseNameButtonProps) {
  const popoverId = `dose-popover-${dose.id}`;
  return (
    <button
      ref={(el) => registerBtnRef(dose.id, el)}
      type="button"
      className="dose-name-btn"
      aria-expanded={isPopoverOpen}
      aria-haspopup="dialog"
      aria-controls={popoverId}
      data-tooltip={isPopoverOpen ? '关闭药品详情悬浮窗' : undefined}
      onClick={() => onTogglePopover(dose.id)}
      onPointerEnter={(e) => {
        if (
          e.pointerType === 'mouse' &&
          !isPopoverOpen &&
          !(e.target instanceof Element && e.target.closest('.deprecated-badge'))
        ) {
          onShowHover(def, e.currentTarget);
        }
      }}
      onPointerLeave={onClearHover}
    >
      <span className="color-dot" style={{ background: getDisplayColor(def.color) }} aria-hidden="true" />
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{def.zhName}</span>
      {showEnName && (
        <span className="dose-sub" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {def.enName}
        </span>
      )}
      {def.deprecated ? (
        <span
          className="deprecated-badge"
          style={{ flexShrink: 0 }}
          data-tooltip={
            def.deprecated.replacedBy && REAGENTS[def.deprecated.replacedBy]
              ? `${def.deprecated.noteZh}（建议替换：${REAGENTS[def.deprecated.replacedBy].zhName}）`
              : def.deprecated.noteZh
          }
          onPointerEnter={onClearHover}
          onPointerLeave={(e) => {
            if (e.pointerType === 'mouse' && !isPopoverOpen) {
              const btn = e.currentTarget.closest<HTMLElement>('.dose-name-btn');
              if (btn && e.relatedTarget instanceof Node && btn.contains(e.relatedTarget)) {
                onShowHover(def, btn);
              }
            }
          }}
        >
          已移除
        </span>
      ) : null}
      {hitsExtremeAllergy ? (
        <span className="allergy-badge" style={{ flexShrink: 0 }}>
          过敏原
        </span>
      ) : hitsChemicalAllergy ? (
        <span className="allergy-badge" style={{ flexShrink: 0 }}>
          化学过敏
        </span>
      ) : null}
    </button>
  );
}

interface DoseMemberControlsProps {
  dose: DoseEvent;
  def: ReagentDef;
  shareRateLabel?: string | null;
  deliveryRatePerTick?: number | null;
  onUpdateDose: (id: string, patch: Partial<DoseEvent>) => void;
}

export function DoseMemberControls({
  dose,
  def,
  shareRateLabel,
  deliveryRatePerTick,
  onUpdateDose,
}: DoseMemberControlsProps) {
  const effOD = computeEffectiveOD(def, dose.purity);
  const invDef = def.inverseChemId ? REAGENTS[def.inverseChemId] : undefined;
  const purityInfo = computePurityEffectInfo(def, dose.purity, invDef?.zhName);
  const purityPct = Math.min(100, Math.max(0, Math.round(dose.purity * 100)));
  const purityPresets = def.defaultPurity === 0.5 ? [0.5, 0.75, 1] : [0.75, 1];
  const isSlowRelease = dose.method === 'PATCH' || dose.method === 'IV_DRIP';
  const effectivePeak = isSlowRelease
    ? deliveryRatePerTick != null && deliveryRatePerTick > 0
      ? estimateSlowReleasePeak(dose.volume, deliveryRatePerTick, def.metabolizationRate * SSMOBS_DT)
      : 0
    : dose.volume;
  const isOverOD = effOD > 0 && effectivePeak >= effOD - 1e-9;
  const odText = effOD > 0 ? (isOverOD ? `过量 · OD ${effOD.toFixed(1)}u` : `有效OD ${effOD.toFixed(1)}u`) : '无OD';
  const metabText = `${(def.metabolizationRate * SSMOBS_DT).toFixed(2)}u/t`;

  return (
    <>
      <div className="dose-param-row">
        <span className="dose-param-label">剂量</span>
        <div className="dose-input-group">
          <NumericInput
            className={`num-input-sm dose-param-input${isOverOD ? ' dose-input-over-od' : ''}`}
            min={0}
            max={500}
            step={0.5}
            fallback={0}
            ariaLabel={`${def.zhName} 剂量 (u)`}
            value={dose.volume}
            onCommit={(v) => onUpdateDose(dose.id, { volume: v })}
          />
          <span className="dose-input-unit mono">u</span>
        </div>
        <span className={`dose-od-label mono${isOverOD ? ' is-over-od' : ''}`}>{odText}</span>
      </div>

      <div className="dose-purity-block">
        <div className="dose-param-row">
          <span className="dose-param-label">纯度</span>
          <div className="dose-input-group">
            <NumericInput
              className={`num-input-sm dose-param-input purity-input-${purityInfo.state}`}
              min={5}
              max={100}
              step={1}
              integer
              fallback={purityPct}
              ariaLabel={`${def.zhName} 纯度百分比`}
              value={purityPct}
              onCommit={(pct) => onUpdateDose(dose.id, { purity: Number((pct / 100).toFixed(2)) })}
            />
            <span className="dose-input-unit mono">%</span>
          </div>
          <span className="purity-presets">
            {purityPresets.map((p) => (
              <button
                key={p}
                type="button"
                className={`purity-pill mono ${Math.abs(dose.purity - p) < 0.001 ? 'active' : ''}`}
                onClick={() => onUpdateDose(dose.id, { purity: p })}
              >
                {Math.round(p * 100)}%
              </button>
            ))}
          </span>
          <span className={`purity-state-badge mono purity-state-${purityInfo.state}`}>
            {purityInfo.badgeText}
          </span>
        </div>

        <div className="purity-meter" aria-hidden="true">
          <div
            className={`purity-meter-fill purity-meter-${purityInfo.state}`}
            style={{ width: `${purityPct}%` }}
          />
        </div>
      </div>

      <div className="dose-meta-row">
        <span className="mono" style={{ whiteSpace: 'nowrap' }}>
          代谢 {metabText}
          {def.inverseChemVal > 0 && (
            <>
              {' · '}
              <span className={purityInfo.state === 'inverse' ? 'dose-inverse-warn' : undefined}>
                逆 &lt;{Math.round(def.inverseChemVal * 100)}%
              </span>
            </>
          )}
        </span>
        {shareRateLabel && <span className="dose-group-rate-pill mono">分摊 {shareRateLabel}</span>}
      </div>

      {dose.reagentId === 'seiver' && (
        <div>
          <div className="control-label" style={{ marginBottom: 3 }}>
            药液温度 (K)
          </div>
          <NumericInput
            className="ui-input mono"
            style={{ width: '100%' }}
            min={5}
            max={1200}
            step={10}
            fallback={300}
            value={dose.temp}
            onCommit={(v) => onUpdateDose(dose.id, { temp: v })}
          />
        </div>
      )}
    </>
  );
}
