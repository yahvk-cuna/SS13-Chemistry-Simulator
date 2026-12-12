import { Bookmark, Copy, Download, FileText, Save, Trash2, Upload } from 'lucide-react';
import { type ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import { REAGENTS } from '../../engine/reagents';
import {
  cloneRegimenDoses,
  cloneRegimenDosesForAppend,
  createOrUpdateSavedRegimen,
  ensureDoseGroups,
  loadSavedRegimensFromStorage,
  parseRegimensJson,
  saveRegimensToStorage,
  serializeRegimensJson,
} from '../../engine/regimenStorage';
import type { DoseEvent, SavedRegimen } from '../../engine/types';
import { type BannerNotice, UNDO_TOAST_DURATION_MS } from '../../hooks/useToast';
import { copyTextToClipboard, downloadTextFile, isImeComposing } from '../../utils/browser';
import { CollapsibleSection } from '../ui/CollapsibleSection';

function useTimedConfirm(timeoutMs = 3000) {
  const [confirmId, setConfirmId] = useState<string | null>(null);
  useEffect(() => {
    if (!confirmId) return;
    const timer = window.setTimeout(() => setConfirmId(null), timeoutMs);
    return () => window.clearTimeout(timer);
  }, [confirmId, timeoutMs]);
  return [confirmId, setConfirmId] as const;
}

interface SavedRegimensDrawerProps {
  doses: DoseEvent[];
  schemeName: string;
  onSchemeNameChange: (name: string) => void;
  scenarioVersion?: number;
  onReplaceDosesWithUndo: (
    nextDoses: DoseEvent[],
    nextActiveGroupId: number | null,
    nextSchemeName: string,
    toastText: string,
    noticeIfEmpty?: BannerNotice['type'],
  ) => void;
  onAppendDoses: (dosesToAppend: DoseEvent[], toastText: string) => void;
  onCopyPlainText: (targetDoses: DoseEvent[], label?: string, includeDisabled?: boolean) => Promise<void>;
  onNotify?: (notice: BannerNotice) => void;
}

export function SavedRegimensDrawer({
  doses,
  schemeName,
  onSchemeNameChange,
  scenarioVersion,
  onReplaceDosesWithUndo,
  onAppendDoses,
  onCopyPlainText,
  onNotify,
}: SavedRegimensDrawerProps) {
  const [savedOpen, setSavedOpen] = useState(false);
  const [savedRegimens, setSavedRegimens] = useState<SavedRegimen[]>(() => loadSavedRegimensFromStorage());
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useTimedConfirm();
  const [confirmOverwriteId, setConfirmOverwriteId] = useTimedConfirm();
  const prevScenarioVersionRef = useRef(scenarioVersion);

  useEffect(() => {
    if (prevScenarioVersionRef.current === scenarioVersion) return;
    prevScenarioVersionRef.current = scenarioVersion;
    onSchemeNameChange('');
    setConfirmDeleteId(null);
    setConfirmOverwriteId(null);
  }, [scenarioVersion, onSchemeNameChange, setConfirmDeleteId, setConfirmOverwriteId]);

  const updateSavedList = (next: SavedRegimen[]) => {
    setSavedRegimens(next);
    saveRegimensToStorage(next);
  };

  const matchedByName = useMemo(() => {
    const clean = schemeName.trim();
    return clean ? savedRegimens.some((item) => item.name.trim() === clean) : false;
  }, [savedRegimens, schemeName]);

  const handleSaveCurrent = () => {
    if (doses.length === 0) return;
    const prevSaved = savedRegimens;
    const isOverwrite = matchedByName;
    const { list, saved } = createOrUpdateSavedRegimen(savedRegimens, schemeName, doses);
    updateSavedList(list);
    onSchemeNameChange(saved.name);
    if (isOverwrite && onNotify) {
      onNotify({
        type: 'neutral',
        text: `已覆盖保存方案「${saved.name}」（共 ${saved.doses.length} 项）`,
        durationMs: UNDO_TOAST_DURATION_MS,
        action: { label: '撤销', onAction: () => updateSavedList(prevSaved) },
      });
    } else {
      onNotify?.({ type: 'good', text: `已保存方案「${saved.name}」（共 ${saved.doses.length} 项）` });
    }
  };

  const handleOverwriteRegimen = (item: SavedRegimen) => {
    if (doses.length === 0) return;
    if (confirmOverwriteId !== item.id) {
      setConfirmOverwriteId(item.id);
      return;
    }
    const { list, saved } = createOrUpdateSavedRegimen(savedRegimens, item.name, doses, item.id);
    updateSavedList(list);
    setConfirmOverwriteId(null);
    onNotify?.({ type: 'good', text: `已用当前给药覆盖「${saved.name}」` });
  };

  const handleLoadRegimen = (item: SavedRegimen) => {
    onReplaceDosesWithUndo(
      ensureDoseGroups(cloneRegimenDoses(item.doses)),
      null,
      item.name,
      `已加载方案「${item.name}」`,
      'good',
    );
  };

  const handleAppendRegimen = (item: SavedRegimen) => {
    onAppendDoses(
      cloneRegimenDosesForAppend(item.doses, doses),
      `已追加「${item.name}」的 ${item.doses.length} 项药品`,
    );
  };

  const handleDeleteRegimen = (item: SavedRegimen) => {
    if (confirmDeleteId !== item.id) {
      setConfirmDeleteId(item.id);
      return;
    }
    updateSavedList(savedRegimens.filter((r) => r.id !== item.id));
    setConfirmDeleteId(null);
    onNotify?.({ type: 'neutral', text: `已删除方案「${item.name}」` });
  };

  const copyJsonPayload = async (targets: SavedRegimen[], successLabel: string) => {
    const json = serializeRegimensJson(targets);
    if (await copyTextToClipboard(json)) {
      onNotify?.({ type: 'good', text: successLabel });
      return;
    }
    setSavedOpen(true);
    setImportOpen(true);
    setImportText(json);
    onNotify?.({ type: 'neutral', text: '已在「方案存档」文本框生成 JSON，可手动复制' });
  };

  const handleCopyCurrentJson = () => {
    if (doses.length === 0) return;
    const currentItem = createOrUpdateSavedRegimen([], schemeName, doses).saved;
    void copyJsonPayload([currentItem], `已复制当前方案「${currentItem.name}」JSON`);
  };

  const handleDownloadAllJson = () => {
    if (savedRegimens.length === 0) return;
    downloadTextFile(serializeRegimensJson(savedRegimens), 'ss13-regimens.json', 'application/json;charset=utf-8');
    onNotify?.({ type: 'good', text: `已导出全部 ${savedRegimens.length} 套方案至 ss13-regimens.json` });
  };

  const applyImportedText = (rawText: string) => {
    try {
      const imported = parseRegimensJson(rawText);
      let nextList = [...savedRegimens];
      for (let i = imported.length - 1; i >= 0; i--) {
        const reg = imported[i];
        nextList = createOrUpdateSavedRegimen(nextList, reg.name, reg.doses).list;
      }
      updateSavedList(nextList);
      setImportText('');
      setImportOpen(false);
      if (imported.length === 1) {
        onReplaceDosesWithUndo(
          ensureDoseGroups(cloneRegimenDoses(imported[0].doses)),
          null,
          imported[0].name,
          `已导入并加载方案「${imported[0].name}」`,
          'good',
        );
      } else {
        onNotify?.({ type: 'good', text: `成功导入 ${imported.length} 套给药方案` });
      }
    } catch (err) {
      onNotify?.({ type: 'danger', text: err instanceof Error ? err.message : '导入 JSON 失败' });
    }
  };

  const handleFileImport = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') applyImportedText(reader.result);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <CollapsibleSection
      open={savedOpen}
      onToggle={() => setSavedOpen((v) => !v)}
      panelId="regimen-saved-panel"
      asFieldset={false}
      label={
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Bookmark size={13} style={{ color: 'var(--accent)' }} aria-hidden="true" />
          <span>方案存档与导入导出 ({savedRegimens.length})</span>
        </span>
      }
    >
      <div style={{ display: 'flex', gap: 6 }}>
        <input
          type="text"
          className="ui-input"
          style={{ flex: 1, minWidth: 0, fontSize: 12 }}
          placeholder="输入方案名称（留空则按药品自动命名）..."
          value={schemeName}
          onChange={(e) => onSchemeNameChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (isImeComposing(e)) return;
              if (doses.length > 0) handleSaveCurrent();
            }
          }}
        />
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={doses.length === 0}
          onClick={handleSaveCurrent}
        >
          <Save size={12} />
          {matchedByName ? '覆盖同名' : '保存当前'}
        </button>
      </div>

      <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
        <button
          type="button"
          className="btn btn-sm"
          disabled={doses.length === 0}
          data-tooltip="仅复制当前正在编排的给药方案 JSON"
          onClick={handleCopyCurrentJson}
        >
          <Copy size={11} aria-hidden="true" />
          复制当前 JSON
        </button>
        <button
          type="button"
          className="btn btn-sm"
          disabled={savedRegimens.length === 0}
          data-tooltip="导出全部已保存方案为 JSON 文件"
          onClick={handleDownloadAllJson}
        >
          <Download size={11} aria-hidden="true" />
          导出全部
        </button>
        <button
          type="button"
          className={`btn btn-sm ${importOpen ? 'btn-primary' : ''}`}
          onClick={() => setImportOpen((v) => !v)}
        >
          <Upload size={11} />
          导入 JSON
        </button>
      </div>

      {importOpen && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            padding: 8,
            borderRadius: 6,
            background: 'var(--bg-panel)',
            border: '1px solid var(--border)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <span className="control-label">读取 .json 文件或粘贴文本</span>
            <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
              <Upload size={11} />
              选择文件
              <input
                type="file"
                accept=".json,application/json"
                style={{ display: 'none' }}
                onChange={handleFileImport}
              />
            </label>
          </div>
          <textarea
            className="ui-input mono"
            rows={3}
            style={{ width: '100%', resize: 'vertical', fontSize: 11 }}
            placeholder='粘贴方案 JSON（支持 {"regimens":[...]} 或单方案对象）...'
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
            <button type="button" className="btn btn-sm" onClick={() => setImportOpen(false)}>
              取消
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!importText.trim()}
              onClick={() => applyImportedText(importText)}
            >
              确认导入
            </button>
          </div>
        </div>
      )}

      {savedRegimens.length === 0 ? (
        <div className="dose-sub" style={{ textAlign: 'center', padding: '6px 0' }}>
          暂无本地存档，输入名称并点击「保存当前」即可存入浏览器本地。
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 220, overflowY: 'auto' }}>
          {savedRegimens.map((item) => {
            const summaryParts = item.doses
              .map((d) => {
                const r = REAGENTS[d.reagentId];
                return r ? `${r.zhName} ${d.volume}u` : d.reagentId;
              })
              .join(' / ');
            const isConfirmDelete = confirmDeleteId === item.id;
            const isConfirmOverwrite = confirmOverwriteId === item.id;
            return (
              <div key={item.id} className="saved-regimen-item">
                <div style={{ minWidth: 0 }}>
                  <div
                    style={{
                      fontSize: 12,
                      fontWeight: 600,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                    data-tooltip={item.name}
                    data-tooltip-overflow=""
                  >
                    {item.name}
                  </div>
                  <div
                    className="dose-sub"
                    style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                    data-tooltip={summaryParts}
                    data-tooltip-overflow=""
                  >
                    {item.doses.length} 项 · {summaryParts}
                  </div>
                </div>
                <div className="saved-regimen-actions">
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      data-tooltip="替换当前给药方案（保留患者当前伤势）"
                      onClick={() => handleLoadRegimen(item)}
                    >
                      加载
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      data-tooltip="追加合并到当前给药方案末尾"
                      onClick={() => handleAppendRegimen(item)}
                    >
                      追加
                    </button>
                    <button
                      type="button"
                      className={`btn btn-sm ${isConfirmOverwrite ? 'btn-primary' : ''}`}
                      disabled={doses.length === 0}
                      data-tooltip="用当前给药方案覆盖此存档内容（保留原存档名）"
                      onClick={() => handleOverwriteRegimen(item)}
                    >
                      {isConfirmOverwrite ? '确认覆盖?' : '覆盖'}
                    </button>
                  </div>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button
                      type="button"
                      className="btn btn-icon"
                      data-tooltip="复制此单套方案纯文本配方"
                      aria-label="复制此单套方案纯文本配方"
                      onClick={() => void onCopyPlainText(item.doses, item.name, true)}
                    >
                      <FileText size={12} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="btn btn-icon"
                      data-tooltip="复制此单套方案 JSON"
                      aria-label="复制此单套方案 JSON"
                      onClick={() => void copyJsonPayload([item], `已复制方案「${item.name}」JSON`)}
                    >
                      <Copy size={12} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className={`btn btn-danger ${isConfirmDelete ? 'btn-sm' : 'btn-icon'}`}
                      data-tooltip="删除此存档（需二次点击确认）"
                      aria-label={isConfirmDelete ? undefined : '删除此存档（需二次点击确认）'}
                      onClick={() => handleDeleteRegimen(item)}
                    >
                      {isConfirmDelete ? '确认删?' : <Trash2 size={12} aria-hidden="true" />}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </CollapsibleSection>
  );
}
