import { Dices, ShieldAlert, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  ACTIVE_REAGENT_LIST,
  EXTREME_ALLERGY_CANDIDATES,
  REAGENTS,
  getDisplayColor,
  isExtremeAllergyCandidate,
  rollRandomAllergies,
} from '../../engine/reagents';
import { CollapsibleSection } from '../ui/CollapsibleSection';
import { matchesReagentSearch } from '../uiMeta';

interface AllergySectionProps {
  open: boolean;
  onToggle: () => void;
  allergies: string[];
  chemicalAllergy: boolean;
  onAllergiesChange: (next: string[]) => void;
  onChemicalAllergyChange: (next: boolean) => void;
}

export function AllergySection({
  open,
  onToggle,
  allergies,
  chemicalAllergy,
  onAllergiesChange,
  onChemicalAllergyChange,
}: AllergySectionProps) {
  const [query, setQuery] = useState('');
  const [poolOnly, setPoolOnly] = useState(true);

  const allergyPoolList = useMemo(() => {
    const base = poolOnly ? EXTREME_ALLERGY_CANDIDATES : ACTIVE_REAGENT_LIST;
    if (!query.trim()) return base;
    return base.filter((r) => matchesReagentSearch(r, query));
  }, [poolOnly, query]);

  const toggleAllergyId = (reagentId: string) => {
    const exists = allergies.includes(reagentId);
    onAllergiesChange(exists ? allergies.filter((id) => id !== reagentId) : [...allergies, reagentId]);
  };

  const summaryParts: string[] = [];
  if (allergies.length > 0) summaryParts.push(`${allergies.length} 种过敏原`);
  if (chemicalAllergy) summaryParts.push('化学过敏');
  const summaryLabel = summaryParts.length > 0 ? summaryParts.join(' · ') : '无';

  return (
    <CollapsibleSection
      open={open}
      onToggle={onToggle}
      panelId="patient-allergy-panel"
      srLegend="药物过敏与免疫异常"
      label={
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <ShieldAlert
            size={13}
            style={{ color: summaryParts.length > 0 ? 'var(--danger)' : 'var(--text-muted)' }}
            aria-hidden="true"
          />
          <span>药物过敏与免疫异常 ({summaryLabel})</span>
        </span>
      }
    >
      <label
        className={`checkbox-pill ${chemicalAllergy ? 'checked' : ''}`}
        style={{ justifyContent: 'space-between', width: '100%' }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <input
            type="checkbox"
            checked={chemicalAllergy}
            onChange={(e) => onChemicalAllergyChange(e.target.checked)}
          />
          <span>启用「化学过敏」基因突变 (Chemical Allergy)</span>
        </span>
      </label>
      <div className="dose-sub" style={{ lineHeight: 1.4 }}>
        代谢存量 ≥1u 的非豁免药物时按概率引起毒素、失血（下限 70%）与呼吸受阻；豁免所有「无过敏」药物及甘露醇、突变酮，
        <strong>不受肾上腺素阻断</strong>。
      </div>

      <div
        role="group"
        aria-labelledby="patient-extreme-allergy-label"
        style={{ borderTop: '1px solid var(--border)', paddingTop: 7, display: 'flex', flexDirection: 'column', gap: 6 }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 5, flexWrap: 'wrap' }}>
          <span className="control-label" id="patient-extreme-allergy-label">
            极端药物过敏 ({allergies.length})
          </span>
          <div style={{ display: 'flex', gap: 5 }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              data-tooltip="按上游 GLOB.allergy_reagent_blacklist 规则从合规药物池随机抽取 6 种过敏原"
              onClick={() => onAllergiesChange(rollRandomAllergies(6))}
            >
              <Dices size={11} aria-hidden="true" />
              按上游随机抽 6 种
            </button>
            {allergies.length > 0 && (
              <button type="button" className="btn btn-sm" onClick={() => onAllergiesChange([])}>
                清空
              </button>
            )}
          </div>
        </div>

        {allergies.length > 0 && (
          <div className="quick-chips" role="group" aria-label="已选过敏原">
            {allergies.map((id) => {
              const r = REAGENTS[id];
              if (!r) return null;
              const inPool = isExtremeAllergyCandidate(r);
              return (
                <button
                  key={id}
                  type="button"
                  className="tag-chip danger"
                  style={{ cursor: 'pointer' }}
                  data-tooltip="点击移除此过敏原"
                  aria-label={`移除过敏原 ${r.zhName}`}
                  onClick={() => toggleAllergyId(id)}
                >
                  <span className="color-dot" style={{ background: getDisplayColor(r.color) }} aria-hidden="true" />
                  <span>
                    {r.zhName}
                    {!inPool ? ' (沙盒)' : ''}
                  </span>
                  <X size={10} aria-hidden="true" />
                </button>
              );
            })}
          </div>
        )}

        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input
            type="text"
            className="ui-input"
            style={{ flex: 1, minWidth: 0, fontSize: 11.5 }}
            aria-label="搜索过敏原（中/英文/别名）"
            placeholder="搜索过敏原（中/英文/别名）..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <label className={`checkbox-pill ${poolOnly ? 'checked' : ''}`} style={{ whiteSpace: 'nowrap' }}>
            <input type="checkbox" checked={poolOnly} onChange={(e) => setPoolOnly(e.target.checked)} />
            <span>仅合规池 ({EXTREME_ALLERGY_CANDIDATES.length})</span>
          </label>
        </div>

        <div className="allergy-picker-list" role="group" aria-label="过敏原可选列表">
          {allergyPoolList.map((r) => {
            const selected = allergies.includes(r.id);
            const inPool = isExtremeAllergyCandidate(r);
            return (
              <button
                key={r.id}
                type="button"
                className={`allergy-picker-row ${selected ? 'selected' : ''}`}
                aria-pressed={selected}
                onClick={() => toggleAllergyId(r.id)}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
                  <span className="color-dot" style={{ background: getDisplayColor(r.color) }} aria-hidden="true" />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.zhName}</span>
                  <span className="dose-sub" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {r.enName}
                  </span>
                </span>
                <span className="dose-sub mono" style={{ flexShrink: 0, color: selected ? '#fca5a5' : undefined }}>
                  {selected ? '已选' : inPool ? '上游合规' : '沙盒'}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </CollapsibleSection>
  );
}
