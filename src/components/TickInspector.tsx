import { Activity } from 'lucide-react';
import {
  BLOOD_VOLUME_NORMAL,
  CLOTHING_ZONE_META,
  MOB_STAT_ZH,
  SALINE_GLUCOSE_MAX_STACKS,
  clamp,
} from '../engine/constants';
import { getDisplayColor } from '../engine/reagents';
import type { TickSnapshot } from '../engine/types';
import { DAMAGE_META, ORGAN_META, TRAIT_LABELS, getMobStatColor, getOrganDamagePct } from './uiMeta';

interface TickInspectorProps {
  snapshot: TickSnapshot;
}

interface StatusBadge {
  key: string;
  className: string;
  text: string;
}

function buildStatusBadges(snapshot: TickSnapshot): StatusBadge[] {
  const badges: StatusBadge[] = [];
  if (snapshot.activeAllergens.length > 0) {
    badges.push({ key: 'alg-active', className: 'tag-chip danger', text: `过敏发作: ${snapshot.activeAllergens.join(' / ')}` });
  }
  if (snapshot.blockedAllergens.length > 0) {
    badges.push({ key: 'alg-blocked', className: 'tag-chip warn', text: `肾上腺素阻断: ${snapshot.blockedAllergens.join(' / ')}` });
  }
  if (snapshot.onFire) {
    badges.push({ key: 'fire', className: 'tag-chip danger mono', text: `着火 ${snapshot.fireStacks.toFixed(1)}层` });
  } else if (snapshot.fireStacks > 0) {
    badges.push({ key: 'fire-stacks', className: 'tag-chip warn mono', text: `易燃物 ${snapshot.fireStacks.toFixed(1)}层` });
  }
  if (snapshot.heartAttack) badges.push({ key: 'heart', className: 'tag-chip danger', text: '心脏骤停!' });
  if (snapshot.stamcrit) badges.push({ key: 'stamcrit', className: 'tag-chip warn', text: '耐力倒地!' });
  if (snapshot.sleeping > 0) badges.push({ key: 'sleep', className: 'tag-chip warn mono', text: `睡眠 ${snapshot.sleeping.toFixed(0)}s` });
  if (snapshot.drowsiness > 0) badges.push({ key: 'drowsy', className: 'tag-chip mono', text: `困倦 ${snapshot.drowsiness.toFixed(0)}s` });
  if (snapshot.dizzy > 0) badges.push({ key: 'dizzy', className: 'tag-chip mono', text: `眩晕 ${snapshot.dizzy.toFixed(0)}s` });
  if (snapshot.jitter > 0) badges.push({ key: 'jitter', className: 'tag-chip mono', text: `颤抖 ${snapshot.jitter.toFixed(0)}s` });
  if (snapshot.disgust > 5) badges.push({ key: 'disgust', className: 'tag-chip mono', text: `厌恶 ${snapshot.disgust.toFixed(0)}` });
  for (const t of snapshot.traits) {
    badges.push({ key: `trait-${t}`, className: 'tag-chip good', text: TRAIT_LABELS[t] ?? t });
  }
  return badges;
}

export function TickInspector({ snapshot }: TickInspectorProps) {
  const hpPct = clamp((snapshot.health + 100) / 200, 0, 1) * 100;
  const salineReagent = snapshot.bloodReagents.find(
    (r) => r.id === 'salglu_solution' && r.volume > 0,
  );
  const hasSalineInBlood = Boolean(salineReagent);
  const salineBonusBlood = Math.max(0, snapshot.effectiveBloodVolume - snapshot.bloodVolume);
  const salineRawBonus = salineReagent ? salineReagent.volume * snapshot.salineDilutionMultiplier : 0;
  const hpBarColor = getMobStatColor(snapshot.stat, '#64748b');
  const statusBadges = buildStatusBadges(snapshot);

  return (
    <section className="panel" aria-labelledby="tick-inspector-heading">
      <div className="panel-header">
        <h2 className="panel-title" id="tick-inspector-heading">
          <Activity size={15} style={{ color: 'var(--good)' }} aria-hidden="true" />
          生理切片检视 · <span className="mono">{snapshot.time}s</span>
        </h2>
        <span
          className={`stat-badge stat-${snapshot.stat}`}
          aria-label={`生理状态：${MOB_STAT_ZH[snapshot.stat]}`}
        >
          {MOB_STAT_ZH[snapshot.stat]}
        </span>
      </div>

      <div className="panel-body">
        {/* HP bar */}
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4, fontSize: 12 }}>
            <span id="tick-hp-label">生命值 (HP)</span>
            <strong className="mono" style={{ color: hpBarColor }}>
              {snapshot.health.toFixed(1)} / 100
            </strong>
          </div>
          <div
            className="health-bar-track"
            role="progressbar"
            aria-labelledby="tick-hp-label"
            aria-valuemin={-100}
            aria-valuemax={100}
            aria-valuenow={Number(clamp(snapshot.health, -100, 100).toFixed(1))}
            aria-valuetext={`${snapshot.health.toFixed(1)} / 100（${MOB_STAT_ZH[snapshot.stat]}）`}
          >
            <div className="health-bar-fill" style={{ width: `${hpPct}%`, background: hpBarColor }} />
          </div>
        </div>

        {/* 5 Damage metrics + Blood */}
        <div className="grid-3" style={{ textAlign: 'center' }} role="group" aria-label="当前伤害与有效血量">
          {DAMAGE_META.map((d) => (
            <div className="sub-box" key={d.key} style={{ padding: '5px 4px', gap: 2 }}>
              <span className="control-label">{d.key === 'stamina' ? '耐力损耗' : d.shortLabel}</span>
              <strong className="mono" style={{ color: d.cssVar }}>
                {snapshot[d.key].toFixed(1)}
              </strong>
            </div>
          ))}
          <div className="sub-box" style={{ padding: '5px 4px', gap: 2 }}>
            <span className="control-label">有效血量</span>
            <strong className="mono" style={{ color: 'var(--c-blood)' }}>
              {((snapshot.effectiveBloodVolume / BLOOD_VOLUME_NORMAL) * 100).toFixed(0)}%
            </strong>
          </div>
        </div>

        {/* Vitals row */}
        <div className="grid-2" style={{ fontSize: 11.5 }} role="group" aria-label="当前体温、血量与伤口">
          <div className="sub-box" style={{ gap: 3 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
              <span className="control-label" style={{ whiteSpace: 'nowrap' }}>体表/核心温</span>
              <span className="mono" style={{ whiteSpace: 'nowrap' }}>
                {snapshot.bodyTemp.toFixed(0)}K / {snapshot.coreTemp.toFixed(0)}K
              </span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
              <span className="control-label" style={{ whiteSpace: 'nowrap' }}>血量 / 出血</span>
              <span className="mono" style={{ whiteSpace: 'nowrap' }}>
                {snapshot.bloodVolume.toFixed(0)}u / {snapshot.bleedFlow.toFixed(2)}
              </span>
            </div>
            {hasSalineInBlood && (
              <>
                <div
                  style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}
                  data-tooltip={`盐水稀释衰减层数 ${snapshot.salineDilutionStacks.toFixed(0)} / ${SALINE_GLUCOSE_MAX_STACKS}（理论代偿 +${salineRawBonus.toFixed(1)}u，有效血量上限 ${BLOOD_VOLUME_NORMAL}u）`}
                >
                  <span className="control-label" style={{ whiteSpace: 'nowrap' }}>盐水代偿</span>
                  <span
                    className="mono"
                    style={{
                      whiteSpace: 'nowrap',
                      color: snapshot.salineDilutionMultiplier <= 2 ? 'var(--warn)' : 'var(--c-blood)',
                    }}
                  >
                    {snapshot.salineDilutionMultiplier.toFixed(2)}× (+{salineBonusBlood.toFixed(0)}u)
                  </span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                  <span className="control-label" style={{ whiteSpace: 'nowrap' }}>等效血量</span>
                  <span className="mono" style={{ whiteSpace: 'nowrap', color: 'var(--c-blood)' }}>
                    {snapshot.effectiveBloodVolume.toFixed(0)}u
                  </span>
                </div>
              </>
            )}
          </div>
          <div className="sub-box" style={{ gap: 3 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span className="control-label">失呼吸层数</span>
              <span className="mono">{snapshot.losebreath.toFixed(1)}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span className="control-label">伤口 / 愈合计数</span>
              <span className="mono">
                {snapshot.woundsRemaining} 处 / {snapshot.woundCounter.toFixed(0)}
              </span>
            </div>
          </div>
        </div>

        {/* Organs */}
        <div>
          <div className="control-label" id="tick-organs-label" style={{ marginBottom: 5 }}>
            器官状态
          </div>
          <div className="organ-grid" role="group" aria-labelledby="tick-organs-label">
            {ORGAN_META.map(({ slot, label }) => {
              const o = snapshot.organs[slot];
              const pct = clamp(getOrganDamagePct(o), 0, 100);
              const col =
                o.statusZh === '无功能'
                  ? 'var(--danger)'
                  : o.statusZh === '严重损伤'
                    ? 'var(--warn)'
                    : o.statusZh === '轻微损伤'
                      ? '#eab308'
                      : 'var(--good)';
              return (
                <div className="organ-row" key={slot}>
                  <span id={`tick-organ-${slot}-label`}>{label}</span>
                  <div
                    className="health-bar-track"
                    style={{ height: 6 }}
                    role="progressbar"
                    aria-labelledby={`tick-organ-${slot}-label`}
                    aria-valuemin={0}
                    aria-valuemax={o.maxHealth > 0 ? o.maxHealth : 100}
                    aria-valuenow={o.maxHealth > 0 ? Number(clamp(o.damage, 0, o.maxHealth).toFixed(1)) : 100}
                    aria-valuetext={o.maxHealth > 0 ? `损伤 ${o.damage.toFixed(1)} / ${o.maxHealth}，${o.statusZh}` : '缺失'}
                  >
                    <div className="health-bar-fill" style={{ width: `${pct}%`, background: col }} />
                  </div>
                  <span className="mono" style={{ textAlign: 'right', color: col, fontSize: 11 }}>
                    {o.maxHealth > 0 ? `${o.damage.toFixed(1)} ${o.statusZh}` : '缺失'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Detailed Clothing Status */}
        {snapshot.clothingMode === 'detailed' && (
          <div className="sub-box" style={{ gap: 4 }} role="region" aria-label="穿衣防护状态">
            <div className="control-label">穿衣防护与酸蚀耐久</div>
            <div className="grid-2" style={{ gap: 4, fontSize: 11 }}>
              {CLOTHING_ZONE_META.map(({ zone, label }) => {
                const z = snapshot.clothingZones[zone];
                const statusText =
                  z.coverage === 'acidproof'
                    ? '耐酸护具'
                    : z.coverage === 'none'
                      ? '裸露'
                      : z.melted
                        ? '已熔穿!'
                        : `${z.integrity.toFixed(0)}/${z.maxIntegrity}${z.acidVolume > 0 ? ` · 酸${z.acidVolume.toFixed(0)}u` : ''}`;
                const color =
                  z.coverage === 'acidproof'
                    ? 'var(--good)'
                    : z.coverage === 'none' || z.melted
                      ? 'var(--danger)'
                      : z.acidVolume > 0 || z.integrity < z.maxIntegrity
                        ? 'var(--warn)'
                        : 'var(--text-muted)';
                return (
                  <div key={zone} style={{ display: 'flex', justifyContent: 'space-between', gap: 4 }}>
                    <span className="control-label">{label}</span>
                    <span className="mono" style={{ color }}>{statusText}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Traits & Debuffs */}
        {statusBadges.length > 0 && (
          <div className="quick-chips" role="group" aria-label="生理状态效果与免疫特性">
            {statusBadges.map((b) => (
              <span key={b.key} className={b.className}>
                {b.text}
              </span>
            ))}
          </div>
        )}

        {/* Active Blood Reagents */}
        <div role="region" aria-labelledby="tick-blood-reagents-label">
          <div className="control-label" id="tick-blood-reagents-label" style={{ marginBottom: 4 }}>
            血液中试剂 ({snapshot.bloodReagents.length})
          </div>
          {snapshot.bloodReagents.length === 0 ? (
            <div className="dose-sub">血液中无残留试剂</div>
          ) : (
            <table className="reagent-table mono" aria-labelledby="tick-blood-reagents-label">
              <thead>
                <tr>
                  <th scope="col">试剂</th>
                  <th scope="col">残留</th>
                  <th scope="col">纯度</th>
                  <th scope="col">周期 / OD</th>
                </tr>
              </thead>
              <tbody>
                {snapshot.bloodReagents.map((r) => (
                  <tr key={r.id}>
                    <td style={{ fontFamily: 'var(--font-sans)' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                        <span className="color-dot" style={{ background: getDisplayColor(r.color) }} aria-hidden="true" />
                        <span>{r.zhName}</span>
                      </span>
                    </td>
                    <td>{r.volume.toFixed(2)}u</td>
                    <td>{(r.purity * 100).toFixed(0)}%</td>
                    <td>
                      #{r.currentCycle}{' '}
                      {r.overdosed ? (
                        <span className="od-badge">OD!</span>
                      ) : r.overdoseThreshold > 0 ? (
                        <span style={{ color: 'var(--text-muted)' }}>/{r.overdoseThreshold.toFixed(0)}u</span>
                      ) : null}
                      {r.allergyState === 'active' && (
                        <>
                          {' '}
                          <span className="allergy-badge">过敏!</span>
                        </>
                      )}
                      {r.allergyState === 'blocked' && (
                        <>
                          {' '}
                          <span className="block-badge">阻断</span>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Stomach & Active Transfers */}
        {(snapshot.stomachReagents.length > 0 || snapshot.activeTransfers.length > 0) && (
          <div className="sub-box" style={{ gap: 4 }} role="region" aria-label="胃内待吸收与持续输注">
            {snapshot.stomachReagents.length > 0 && (
              <>
                <div className="control-label">胃内待吸收 ({snapshot.stomachReagents.length})</div>
                {snapshot.stomachReagents.map((r) => (
                  <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5 }}>
                    <span>{r.zhName}</span>
                    <span className="mono">{r.volume.toFixed(2)}u</span>
                  </div>
                ))}
              </>
            )}
            {snapshot.activeTransfers.length > 0 && (
              <>
                <div className="control-label">持续输注 / 贴片余量</div>
                {snapshot.activeTransfers.map((tr, i) => (
                  <div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5 }}>
                    <span>{tr.label}</span>
                    <span className="mono">{tr.remaining.toFixed(2)}u</span>
                  </div>
                ))}
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
