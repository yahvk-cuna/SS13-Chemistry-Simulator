import { AlertCircle, AlertTriangle, CheckCircle2, Info, Undo2, X } from 'lucide-react';
import { type CSSProperties, useCallback, useMemo, useRef, useState } from 'react';
import { AboutModal } from './components/AboutModal';
import { EventLog } from './components/EventLog';
import { HandbookModal } from './components/HandbookModal';
import { HeaderBar } from './components/HeaderBar';
import { PatientPanel } from './components/PatientPanel';
import { RegimenPanel } from './components/RegimenPanel';
import { ResultJumpButton } from './components/ResultJumpButton';
import { ScenarioShareModal } from './components/ScenarioShareModal';
import { SummaryStrip } from './components/SummaryStrip';
import { TickInspector } from './components/TickInspector';
import { TimelineCharts } from './components/TimelineCharts';
import { TooltipHost } from './components/TooltipHost';
import { getSnapshotAtTime } from './components/uiMeta';
import { MOB_STAT_ZH } from './engine/constants';
import { runSimulation } from './engine/simulator';
import type { SimResult } from './engine/types';
import { useActiveDoseGroup } from './hooks/useActiveDoseGroup';
import { useMediaQuery } from './hooks/useMediaQuery';
import { usePlayback } from './hooks/usePlayback';
import { readInitialScenarioState, useScenarioSync } from './hooks/useScenarioSync';
import { type BannerNotice, DEFAULT_TOAST_DURATION_MS, useToast } from './hooks/useToast';

export type { BannerNotice };

export function App() {
  const [initialBoot] = useState(readInitialScenarioState);
  const [baselineResult, setBaselineResult] = useState<SimResult | null>(null);
  const [handbookOpen, setHandbookOpen] = useState<boolean>(false);
  const [handbookQuery, setHandbookQuery] = useState<string>('');
  const [shareModalOpen, setShareModalOpen] = useState<boolean>(false);
  const [aboutOpen, setAboutOpen] = useState<boolean>(false);

  const isCompact = useMediaQuery('(max-width: 1180px)');
  const toast = useToast(initialBoot.hashError ? { type: 'warn', text: initialBoot.hashError } : null);

  const resetAfterScenarioApplyRef = useRef<() => void>(() => {});
  const scenarioSync = useScenarioSync({
    initialBoot,
    onNotify: toast.notify,
    onScenarioApplied: () => resetAfterScenarioApplyRef.current(),
  });

  const {
    patient,
    setPatient,
    doses,
    setDoses,
    latestDosesRef,
    durationSeconds,
    setDurationSeconds,
    rngMode,
    setRngMode,
    seed,
    setSeed,
    scenarioVersion,
    currentShareUrl,
    forceSyncCurrentUrl,
    handleImportScenario,
    handleResetScenario,
  } = scenarioSync;

  const result = useMemo(
    () => runSimulation(patient, doses, { durationSeconds, rngMode, seed }),
    [patient, doses, durationSeconds, rngMode, seed],
  );
  const actualDurationSeconds = result.summary.actualDurationSeconds;

  const playback = usePlayback(actualDurationSeconds);
  const doseGroup = useActiveDoseGroup({
    doses,
    setDoses,
    latestDosesRef,
    isAnyModalOpen: handbookOpen || shareModalOpen || aboutOpen,
  });

  resetAfterScenarioApplyRef.current = () => {
    doseGroup.handleActiveGroupChange(null);
    playback.resetPlay();
    setBaselineResult(null);
  };

  const doseCountsByReagent = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const d of doses) {
      counts[d.reagentId] = (counts[d.reagentId] ?? 0) + 1;
    }
    return counts;
  }, [doses]);

  const handleOpenShare = useCallback(() => {
    forceSyncCurrentUrl();
    setShareModalOpen(true);
  }, [forceSyncCurrentUrl]);

  const currentSnap = getSnapshotAtTime(result.snapshots, playback.selectedTime);

  const baselineLabel = useMemo(() => {
    if (!baselineResult) return null;
    const baseDuration =
      baselineResult.snapshots[baselineResult.snapshots.length - 1]?.time ?? actualDurationSeconds;
    const statLabel = MOB_STAT_ZH[baselineResult.summary.finalStat];
    return `基准：HP ${baselineResult.summary.finalHealth.toFixed(1)} · ${statLabel} · ${baseDuration}s`;
  }, [baselineResult, actualDurationSeconds]);

  return (
    <div className="app-shell">
      <HeaderBar
        durationSeconds={durationSeconds}
        actualDurationSeconds={actualDurationSeconds}
        stopReason={result.summary.stopReason}
        onDurationChange={setDurationSeconds}
        rngMode={rngMode}
        onRngModeChange={setRngMode}
        seed={seed}
        onSeedChange={setSeed}
        hasBaseline={baselineResult !== null}
        baselineLabel={baselineLabel}
        onToggleBaseline={() => setBaselineResult((prev) => (prev ? null : result))}
        onOpenShare={handleOpenShare}
        onResetScenario={handleResetScenario}
        onOpenHandbook={() => {
          setHandbookQuery('');
          setHandbookOpen(true);
        }}
        onOpenAbout={() => setAboutOpen(true)}
      />

      <main className="workspace-grid">
        <div className="col-stack col-left">
          <PatientPanel patient={patient} onChange={setPatient} />
          <RegimenPanel
            doses={doses}
            onChange={doseGroup.handleDosesChange}
            activeGroupId={doseGroup.resolvedActiveGroupId}
            onActiveGroupChange={doseGroup.handleActiveGroupChange}
            onAddReagent={doseGroup.handleAddReagent}
            expandGroupSignal={doseGroup.expandGroupSignal}
            patientAllergies={patient.allergies}
            hasChemicalAllergy={patient.chemicalAllergy}
            scenarioVersion={scenarioVersion}
            onNotify={toast.notify}
            onOpenReagentLibrary={(targetGroupId) => {
              if (targetGroupId !== undefined) {
                doseGroup.handleActiveGroupChange(targetGroupId);
              }
              setHandbookQuery('');
              setHandbookOpen(true);
            }}
            onInspectReagent={(def) => {
              setHandbookQuery(def.zhName);
              setHandbookOpen(true);
            }}
          />
        </div>

        <div className="col-results-group">
          <div id="result-section" className="col-stack col-center">
            <SummaryStrip
              summary={result.summary}
              baselineSummary={baselineResult ? baselineResult.summary : null}
            />
            <TimelineCharts
              result={result}
              baselineResult={baselineResult}
              selectedTime={playback.selectedTime}
              onSelectTime={playback.selectTime}
              isPlaying={playback.isPlaying}
              onTogglePlay={playback.togglePlay}
              playSpeed={playback.playSpeed}
              onPlaySpeedChange={playback.setPlaySpeed}
              onResetPlay={playback.resetPlay}
              isCompact={isCompact}
            />
          </div>

          <div className="col-stack col-right">
            <TickInspector snapshot={currentSnap} />
            {!isCompact && (
              <EventLog
                events={result.events}
                selectedTime={playback.selectedTime}
                onJumpToTime={playback.selectTime}
              />
            )}
          </div>
        </div>
      </main>

      <ResultJumpButton summary={result.summary} targetId="result-section" />

      <div
        className="toast-container"
        role={toast.toastState?.notice.type === 'warn' ? 'alert' : 'status'}
        aria-live={toast.toastState?.notice.type === 'warn' ? 'assertive' : 'polite'}
        aria-atomic="true"
      >
        {toast.toastState && (
          <div
            key={toast.toastState.id}
            className={`toast-banner ${toast.toastState.notice.type}${toast.paused ? ' paused' : ''}`}
            style={
              {
                '--toast-duration': `${toast.toastState.notice.durationMs ?? DEFAULT_TOAST_DURATION_MS}ms`,
              } as CSSProperties
            }
            onMouseEnter={() => toast.setPaused(true)}
            onMouseLeave={() => toast.setPaused(false)}
            onFocus={() => toast.setPaused(true)}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                toast.setPaused(false);
              }
            }}
          >
            <div className="toast-content">
              <span className="toast-icon" aria-hidden="true">
                {toast.toastState.notice.type === 'warn' ? (
                  <AlertTriangle size={17} />
                ) : toast.toastState.notice.type === 'danger' ? (
                  <AlertCircle size={17} />
                ) : toast.toastState.notice.type === 'good' ? (
                  <CheckCircle2 size={17} />
                ) : (
                  <Info size={17} />
                )}
              </span>
              <span className="toast-text">{toast.toastState.notice.text}</span>
              <div className="toast-actions">
                {toast.toastState.notice.action && (
                  <button
                    type="button"
                    className="toast-action-btn"
                    onClick={() => {
                      const action = toast.toastState?.notice.action;
                      toast.dismiss();
                      action?.onAction();
                    }}
                  >
                    <Undo2 size={13} aria-hidden="true" />
                    {toast.toastState.notice.action.label}
                  </button>
                )}
                <button
                  type="button"
                  className="toast-close-btn"
                  onClick={toast.dismiss}
                  aria-label="关闭通知"
                  data-tooltip="关闭通知"
                >
                  <X size={15} aria-hidden="true" />
                </button>
              </div>
            </div>
            {toast.toastState.notice.type !== 'warn' && <div className="toast-progress" aria-hidden="true" />}
          </div>
        )}
      </div>

      <TooltipHost />

      <HandbookModal
        open={handbookOpen}
        onClose={() => setHandbookOpen(false)}
        initialQuery={handbookQuery}
        onAddReagent={doseGroup.handleAddReagent}
        addedCounts={doseCountsByReagent}
        targetGroupLabel={doseGroup.activeGroupLabel}
        onClearTargetGroup={() => doseGroup.handleActiveGroupChange(null)}
        patientAllergies={patient.allergies}
        hasChemicalAllergy={patient.chemicalAllergy}
      />

      <ScenarioShareModal
        open={shareModalOpen}
        onClose={() => setShareModalOpen(false)}
        shareUrl={currentShareUrl}
        onImportScenario={handleImportScenario}
      />

      <AboutModal open={aboutOpen} onClose={() => setAboutOpen(false)} />
    </div>
  );
}

export default App;
