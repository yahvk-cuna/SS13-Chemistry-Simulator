import { REAGENTS, computeEffectiveOD, getDisplayColor } from '../../engine/reagents';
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
  onUpdateDose: (id: string, patch: Partial<DoseEvent>) => void;
}

export function DoseMemberControls({
  dose,
  def,
  shareRateLabel,
  onUpdateDose,
}: DoseMemberControlsProps) {
  const effOD = computeEffectiveOD(def, dose.purity);
  const purityPresets = def.defaultPurity === 0.5 ? [0.5, 0.75, 1] : [0.75, 1];
  const odText = effOD > 0 ? `有效OD ${effOD.toFixed(1)}u` : '无OD';
  const metabText = `${(def.metabolizationRate * 2).toFixed(2)}u/t`;

  return (
    <>
      <div className="slider-row">
        <span className="slider-label">剂量(u)</span>
        <input
          type="range"
          min={0.5}
          max={100}
          step={0.5}
          value={dose.volume}
          onChange={(e) => onUpdateDose(dose.id, { volume: Number(e.target.value) })}
        />
        <NumericInput
          className="num-input-sm"
          min={0}
          max={500}
          step={0.5}
          fallback={0}
          value={dose.volume}
          onCommit={(v) => onUpdateDose(dose.id, { volume: v })}
        />
      </div>

      <div>
        <div className="dose-purity-head">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span>
              纯度 <strong className="mono">{Math.round(dose.purity * 100)}%</strong>
            </span>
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
          </span>
          {def.inverseChemVal > 0 && (
            <span className="mono" style={{ whiteSpace: 'nowrap' }}>
              逆 &lt;{Math.round(def.inverseChemVal * 100)}%
            </span>
          )}
        </div>

        <div className="purity-slider-row">
          <input
            type="range"
            min={0.05}
            max={1}
            step={0.05}
            value={dose.purity}
            onChange={(e) => onUpdateDose(dose.id, { purity: Number(e.target.value) })}
          />
          <div className="purity-input-wrap">
            <NumericInput
              className="num-input-sm purity-number-input"
              min={5}
              max={100}
              step={1}
              integer
              fallback={Math.round(dose.purity * 100)}
              ariaLabel={`${def.zhName} 纯度百分比`}
              value={Math.round(dose.purity * 100)}
              onCommit={(pct) => onUpdateDose(dose.id, { purity: Number((pct / 100).toFixed(2)) })}
            />
            <span className="purity-input-unit mono">%</span>
          </div>
        </div>

        <div className="dose-meta-row">
          {shareRateLabel ? (
            <>
              <span className="dose-group-rate-pill mono">分摊 {shareRateLabel}</span>
              <span className="mono" style={{ whiteSpace: 'nowrap' }}>
                {odText} · 代谢 {metabText}
              </span>
            </>
          ) : (
            <>
              <span className="mono" style={{ whiteSpace: 'nowrap' }}>
                {odText}
              </span>
              <span className="mono" style={{ whiteSpace: 'nowrap' }}>
                代谢 {metabText}
              </span>
            </>
          )}
        </div>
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
