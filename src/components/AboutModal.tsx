import type { CSSProperties } from 'react';
import { ExternalLink, FlaskConical, Info, X } from 'lucide-react';
import { UPSTREAM_BASELINE } from '../engine/constants';
import { useModalA11y } from './useModalA11y';

interface AboutModalProps {
  open: boolean;
  onClose: () => void;
}

const PROJECT_REPO_URL = 'https://github.com/yahvk-cuna/SS13-Chemistry-Simulator';
const UPSTREAM_REPO_URL = `https://github.com/${UPSTREAM_BASELINE.repo}`;
const UPSTREAM_COMMIT_URL = `${UPSTREAM_REPO_URL}/commit/${UPSTREAM_BASELINE.commit}`;
const WIKI_URL = 'https://tgwiki.spacestation14cn.com/index.php?title=Guide_to_chemistry#%E8%8D%AF%E7%89%A9_2';

export function AboutModal({ open, onClose }: AboutModalProps) {
  const { dialogRef, dialogProps } = useModalA11y({ open, onClose });

  return (
    <dialog
      ref={dialogRef}
      className="modal-dialog"
      aria-labelledby="about-modal-title"
      style={{ '--modal-width': '580px' } as CSSProperties}
      {...dialogProps}
    >
      {open && (
        <>
          <div className="modal-header">
            <h1 id="about-modal-title" className="panel-title">
              <Info size={15} style={{ color: 'var(--accent)' }} aria-hidden="true" />
              关于 · 天关13 药物代谢与伤势模拟器
            </h1>
            <button
              type="button"
              className="btn btn-icon"
              style={{ minWidth: 32, minHeight: 32 }}
              onClick={onClose}
              aria-label="关闭弹窗"
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>

          <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14, fontSize: 13, lineHeight: 1.65 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div className="brand-badge">
                <FlaskConical size={18} aria-hidden="true" />
              </div>
              <div>
                <div style={{ fontWeight: 600, color: 'var(--text)' }}>
                  天关13（Tianguan13 / SS13）药物代谢与伤势模拟器
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  面向医疗与化学玩家的交互式试药台 · GNU AGPL-3.0-or-later
                </div>
              </div>
            </div>

            <section style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <h2 style={{ margin: 0, fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>功能说明</h2>
              <p style={{ margin: 0, color: 'var(--text-muted)' }}>
                无需进服即可在浏览器中推演多药配伍的疗效、血药与胃药浓度曲线、过量（OD）阈值、低纯度逆产物、体内禁忌反应、器官损伤与肝脏耐受，以及极端药物过敏与化学过敏体质的发作与肾上腺素阻断。
              </p>
              <p style={{ margin: 0, color: 'var(--text-muted)' }}>
                支持固定基准方案对比、药品图鉴多维筛选、本地给药方案存档以及 URL 链接分享场景。
              </p>
            </section>

            <section style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <h2 style={{ margin: 0, fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>机制与译名来源</h2>
              <p style={{ margin: 0, color: 'var(--text-muted)' }}>
                仿真公式（2s / tick 主循环、代谢与纯度反相、器官生理、过敏与体内反应等）与官方中文术语均参考上游游戏仓库{' '}
                <strong>Tianguan13</strong> 源码，并结合 TG13 中文 Wiki 常用别名以方便检索。
              </p>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 8,
                  padding: '6px 10px',
                  borderRadius: 6,
                  background: 'var(--bg-elevated)',
                  border: '1px solid var(--border)',
                  fontSize: 12,
                  color: 'var(--text-muted)',
                }}
              >
                <span>当前同步上游基线：</span>
                <a
                  href={UPSTREAM_COMMIT_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="mono"
                  style={{ color: 'var(--accent)', textDecoration: 'none', fontWeight: 600 }}
                  data-tooltip={`查看上游提交 ${UPSTREAM_BASELINE.commit}`}
                >
                  Tianguan13@{UPSTREAM_BASELINE.shortCommit}
                </a>
                <span className="mono" style={{ opacity: 0.85 }}>
                  ({UPSTREAM_BASELINE.commitDate})
                </span>
              </div>
            </section>

            <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <h2 style={{ margin: 0, fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>源码与参考链接</h2>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <a
                  href={PROJECT_REPO_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-primary"
                  style={{ textDecoration: 'none' }}
                >
                  <ExternalLink size={14} aria-hidden="true" />
                  本项目源码（GitHub）
                </a>
                <a
                  href={UPSTREAM_REPO_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="btn"
                  style={{ textDecoration: 'none' }}
                >
                  <ExternalLink size={14} aria-hidden="true" />
                  上游仓库 Tianguan13
                </a>
                <a
                  href={WIKI_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="btn"
                  style={{ textDecoration: 'none' }}
                >
                  <ExternalLink size={14} aria-hidden="true" />
                  TG13 中文 Wiki
                </a>
              </div>
            </section>
          </div>
        </>
      )}
    </dialog>
  );
}
