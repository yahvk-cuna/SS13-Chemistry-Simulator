import { Check, Copy, Link2, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { parseScenarioFromUrlOrText } from '../engine/scenarioShare';
import type { SimScenario } from '../engine/types';
import { copyTextToClipboard } from '../utils/browser';
import { ModalDialog } from './ui/ModalDialog';

interface ScenarioShareModalProps {
  open: boolean;
  onClose: () => void;
  shareUrl: string;
  onImportScenario: (scenario: SimScenario) => void;
}

export function ScenarioShareModal({
  open,
  onClose,
  shareUrl,
  onImportScenario,
}: ScenarioShareModalProps) {
  const [importInput, setImportInput] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const shareTextareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!open) return;
    setImportError(null);
    setCopied(false);
  }, [open]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const handleCopyUrl = async () => {
    const ok = await copyTextToClipboard(shareUrl);
    setCopied(ok);
  };

  const handleSubmitImport = () => {
    try {
      const scenario = parseScenarioFromUrlOrText(importInput);
      setImportError(null);
      setImportInput('');
      onImportScenario(scenario);
      onClose();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : '导入失败，请检查链接是否完整。');
    }
  };

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      titleId="share-modal-title"
      width="640px"
      initialFocusRef={shareTextareaRef}
      title={
        <>
          <Link2 size={15} style={{ color: 'var(--accent)' }} aria-hidden="true" />
          场景 URL 分享与导入
        </>
      }
    >
      <div className="modal-body">
        <div className="sub-box">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <label htmlFor="share-url-output" className="control-label" style={{ fontWeight: 600, color: 'var(--text)' }}>
              分享当前场景 URL（患者状态 + 给药方案 + 时长与种子）
            </label>
            <span className="dose-sub mono">{shareUrl.length} 字符</span>
          </div>
          <textarea
            id="share-url-output"
            ref={shareTextareaRef}
            readOnly
            className="ui-input mono"
            rows={3}
            style={{ width: '100%', resize: 'vertical', fontSize: 11.5 }}
            value={shareUrl}
            onFocus={(e) => e.currentTarget.select()}
          />
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span className="dose-sub">包含完整患者伤势、过敏设置、给药组合及模拟参数；他人打开链接即可自动复现。</span>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void handleCopyUrl()}>
              {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
              {copied ? '已复制链接' : '复制链接'}
            </button>
          </div>
        </div>

        <div className="sub-box">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <label htmlFor="share-url-import" className="control-label" style={{ fontWeight: 600, color: 'var(--text)' }}>
              通过 URL 或编码串导入场景
            </label>
          </div>
          <textarea
            id="share-url-import"
            className="ui-input mono"
            rows={3}
            style={{ width: '100%', resize: 'vertical', fontSize: 11.5 }}
            placeholder="粘贴完整分享 URL、#s=... 片段或分享编码串..."
            value={importInput}
            onChange={(e) => {
              setImportInput(e.target.value);
              if (importError) setImportError(null);
            }}
          />
          {importError && (
            <div className="warning-banner danger" role="alert">
              <span>{importError}</span>
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn btn-sm" onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!importInput.trim()}
              onClick={handleSubmitImport}
            >
              <Upload size={12} aria-hidden="true" />
              导入并替换当前场景
            </button>
          </div>
        </div>
      </div>
    </ModalDialog>
  );
}
