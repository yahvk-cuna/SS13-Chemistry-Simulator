import { MOB_STAT_ZH } from '../engine/constants';
import type { SimSummary } from '../engine/types';
import { formatSigned, getMobStatColor } from './uiMeta';

interface SummaryStripProps {
  summary: SimSummary;
  baselineSummary: SimSummary | null;
}

const HEALED_METRICS: ReadonlyArray<{
  key: 'healedBrute' | 'healedBurn' | 'healedTox' | 'healedOxy';
  short: string;
  full: string;
  color: string;
}> = [
  { key: 'healedBrute', short: '钝', full: '钝伤', color: 'var(--c-brute)' },
  { key: 'healedBurn', short: '烧', full: '烧伤', color: 'var(--c-burn)' },
  { key: 'healedTox', short: '毒', full: '毒素', color: 'var(--c-tox)' },
  { key: 'healedOxy', short: '窒', full: '窒息', color: 'var(--c-oxy)' },
];

export function SummaryStrip({ summary, baselineSummary }: SummaryStripProps) {
  const hpDelta = summary.finalHealth - summary.initialHealth;
  const baselineDelta = baselineSummary ? summary.finalHealth - baselineSummary.finalHealth : null;
  const alertTotal =
    summary.triggeredODs.length +
    summary.triggeredInverses.length +
    summary.triggeredDangerReactions.length +
    summary.triggeredAllergies.length +
    (summary.worstOrgan.failing ? 1 : 0) +
    (summary.triggeredHeartAttack ? 1 : 0) +
    (summary.triggeredStamcrit ? 1 : 0);

  return (
    <section className="summary-strip" aria-label="仿真结果摘要">
      <div className="kpi-card" role="group" aria-labelledby="kpi-final-hp-label">
        <span className="kpi-label" id="kpi-final-hp-label">最终结局与生命值</span>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
          <span className="kpi-val" style={{ color: getMobStatColor(summary.finalStat) }}>
            {summary.finalHealth.toFixed(1)}
          </span>
          <span
            className={`stat-badge stat-${summary.finalStat}`}
            aria-label={`终末状态：${MOB_STAT_ZH[summary.finalStat]}`}
          >
            {MOB_STAT_ZH[summary.finalStat]}
          </span>
        </div>
        <span className="kpi-sub mono">
          变化 {formatSigned(hpDelta)} · 最低 {summary.minHealth.toFixed(1)}
          {baselineDelta !== null && (
            <span style={{ color: baselineDelta >= 0 ? 'var(--good)' : 'var(--danger)' }}>
              {' '}
              (较基准 {formatSigned(baselineDelta)})
            </span>
          )}
        </span>
      </div>

      <div className="kpi-card" role="group" aria-labelledby="kpi-recovery-label">
        <span className="kpi-label" id="kpi-recovery-label">完全康复 / 危急耗时</span>
        <span className="kpi-val" style={{ color: summary.deathTime !== null ? 'var(--danger)' : 'var(--accent)' }}>
          {summary.deathTime !== null
            ? `${summary.deathTime}s 死亡`
            : summary.fullHealTime !== null
              ? `${summary.fullHealTime}s 痊愈`
              : '未全愈'}
        </span>
        <span className="kpi-sub mono">危急累计 {summary.critDuration}s</span>
      </div>

      <div className="kpi-card" role="group" aria-labelledby="kpi-healed-label">
        <span className="kpi-label" id="kpi-healed-label">各伤害净治疗量 (+为治愈)</span>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 3, fontSize: 11.5 }} className="mono">
          {HEALED_METRICS.map((m) => {
            const signed = formatSigned(summary[m.key]);
            return (
              <span key={m.key} style={{ color: m.color }} aria-label={`${m.full}净治疗量 ${signed}`}>
                {m.short} {signed}
              </span>
            );
          })}
        </div>
      </div>

      <div className="kpi-card" role="group" aria-labelledby="kpi-organ-label">
        <span className="kpi-label" id="kpi-organ-label">峰值器官损伤</span>
        <span
          className="kpi-val"
          style={{
            color: summary.worstOrgan.failing
              ? 'var(--danger)'
              : summary.worstOrgan.damage > summary.worstOrgan.maxHealth * 0.45
                ? 'var(--warn)'
                : 'var(--text)',
          }}
        >
          {summary.worstOrgan.label} {summary.worstOrgan.damage.toFixed(1)}
        </span>
        <span className="kpi-sub mono">
          上限 {summary.worstOrgan.maxHealth} {summary.worstOrgan.failing ? '· 已衰竭！' : ''}
        </span>
      </div>

      <div className="kpi-card" role="group" aria-labelledby="kpi-alerts-label">
        <span className="kpi-label" id="kpi-alerts-label">药理风险警报</span>
        <span className="kpi-val" style={{ color: alertTotal > 0 ? 'var(--danger)' : 'var(--good)' }}>
          {alertTotal > 0 ? `${alertTotal} 项异常` : '安全无警报'}
        </span>
        <span className="kpi-sub">
          {summary.triggeredAllergies.length > 0 && `过敏:${summary.triggeredAllergies.join('/')} `}
          {summary.triggeredDangerReactions.length > 0 && `${summary.triggeredDangerReactions.join(' / ')} `}
          {summary.triggeredODs.length > 0 && `OD:${summary.triggeredODs.join('/')} `}
          {summary.triggeredInverses.length > 0 && `逆:${summary.triggeredInverses.length} `}
          {summary.worstOrgan.failing && `${summary.worstOrgan.label}衰竭 `}
          {summary.triggeredHeartAttack && '心停 '}
          {summary.triggeredStamcrit && '耐力倒地 '}
          {summary.triggeredSleep && '昏睡'}
          {alertTotal === 0 && !summary.triggeredSleep && '无过量 / 无逆转 / 无禁忌爆炸 / 无过敏'}
        </span>
      </div>
    </section>
  );
}
