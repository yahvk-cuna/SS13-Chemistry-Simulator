import { Copy, Download, FileText } from 'lucide-react';
import { useMemo } from 'react';
import { type PlainTextRecipeFormat, formatRegimenPlainText } from '../../engine/regimenRecipe';
import type { DoseEvent } from '../../engine/types';
import type { BannerNotice } from '../../hooks/useToast';
import { downloadTextFile } from '../../utils/browser';
import { CollapsibleSection } from '../ui/CollapsibleSection';

interface RecipeExportDrawerProps {
  open: boolean;
  onToggle: () => void;
  doses: DoseEvent[];
  schemeName: string;
  format: PlainTextRecipeFormat;
  onFormatChange: (fmt: PlainTextRecipeFormat) => void;
  includeDisabled: boolean;
  onIncludeDisabledChange: (val: boolean) => void;
  onCopyPlainText: (targetDoses: DoseEvent[], label?: string, includeDisabled?: boolean) => Promise<void>;
  onNotify?: (notice: BannerNotice) => void;
}

export function RecipeExportDrawer({
  open,
  onToggle,
  doses,
  schemeName,
  format,
  onFormatChange,
  includeDisabled,
  onIncludeDisabledChange,
  onCopyPlainText,
  onNotify,
}: RecipeExportDrawerProps) {
  const preview = useMemo(
    () =>
      formatRegimenPlainText(doses, {
        format,
        title: schemeName.trim() || undefined,
        includeDisabled,
      }),
    [doses, format, schemeName, includeDisabled],
  );

  const hasDisabledDoses = useMemo(() => doses.some((d) => !d.enabled), [doses]);

  const handleDownload = () => {
    if (!preview) return;
    downloadTextFile(preview, 'ss13-recipe.txt', 'text/plain;charset=utf-8');
    onNotify?.({ type: 'good', text: '已下载纯文本配方 ss13-recipe.txt' });
  };

  return (
    <CollapsibleSection
      open={open}
      onToggle={onToggle}
      panelId="regimen-plaintext-panel"
      asFieldset={false}
      label={
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <FileText size={13} style={{ color: 'var(--accent)' }} aria-hidden="true" />
          <span>导出纯文本配方</span>
        </span>
      }
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
        <div className="seg-toggle">
          <button
            type="button"
            className={`seg-btn ${format === 'multiline' ? 'active' : ''}`}
            onClick={() => onFormatChange('multiline')}
          >
            多行清单
          </button>
          <button
            type="button"
            className={`seg-btn ${format === 'compact' ? 'active' : ''}`}
            onClick={() => onFormatChange('compact')}
          >
            单行紧凑
          </button>
        </div>
        {hasDisabledDoses && (
          <label className={`checkbox-pill ${includeDisabled ? 'checked' : ''}`}>
            <input
              type="checkbox"
              checked={includeDisabled}
              onChange={(e) => onIncludeDisabledChange(e.target.checked)}
            />
            <span>含禁用项</span>
          </label>
        )}
      </div>

      <textarea
        readOnly
        className="ui-input mono"
        rows={format === 'multiline' ? 6 : 3}
        style={{ width: '100%', resize: 'vertical', fontSize: 11 }}
        value={preview}
        placeholder="当前暂无启用的给药条目..."
        onFocus={(e) => e.currentTarget.select()}
        aria-label="纯文本给药配方预览"
      />

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
        <button type="button" className="btn btn-sm" disabled={!preview} onClick={handleDownload}>
          <Download size={11} />
          下载 .txt
        </button>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={!preview}
          onClick={() => void onCopyPlainText(doses, schemeName)}
        >
          <Copy size={11} />
          复制纯文本
        </button>
      </div>
    </CollapsibleSection>
  );
}
