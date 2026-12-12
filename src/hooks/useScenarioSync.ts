import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { cloneDoses as rawCloneDoses, clonePatient, cloneScenario } from '../engine/patientDefaults';
import { ensureDoseGroups } from '../engine/regimenStorage';
import {
  buildScenarioShareUrl,
  createBlankScenario,
  encodeScenarioPayload,
  getScenarioHistoryUrl,
  tryReadScenarioFromHash,
} from '../engine/scenarioShare';
import { loadScenarioFromStorage, saveScenarioToStorage } from '../engine/scenarioStorage';
import type { DoseEvent, PatientConfig, RngMode, SimScenario } from '../engine/types';
import { type BannerNotice, UNDO_TOAST_DURATION_MS } from './useToast';

function cloneGroupedDoses(doses: DoseEvent[]): DoseEvent[] {
  return ensureDoseGroups(rawCloneDoses(doses));
}

function replaceHistoryUrlSafely(url: string): void {
  if (typeof window === 'undefined' || typeof window.history?.replaceState !== 'function') {
    return;
  }
  const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (currentUrl === url) return;
  try {
    window.history.replaceState(null, '', url);
  } catch {
    // Ignore Safari replaceState rate-limit or restricted history errors
  }
}

export function readInitialScenarioState(): {
  scenario: SimScenario;
  hashError: string | null;
} {
  if (typeof window !== 'undefined') {
    const { scenario: hashScenario, error: hashError } = tryReadScenarioFromHash(window.location.hash);
    if (hashScenario) {
      return { scenario: hashScenario, hashError: null };
    }
    const storedScenario = loadScenarioFromStorage();
    if (storedScenario) {
      return { scenario: storedScenario, hashError };
    }
    if (hashError) {
      return { scenario: createBlankScenario(), hashError };
    }
  }
  return { scenario: createBlankScenario(), hashError: null };
}

interface UseScenarioSyncOptions {
  initialBoot: { scenario: SimScenario; hashError: string | null };
  onNotify: (notice: BannerNotice | null) => void;
  onScenarioApplied?: () => void;
}

export function useScenarioSync({ initialBoot, onNotify, onScenarioApplied }: UseScenarioSyncOptions) {
  const [patient, setPatient] = useState<PatientConfig>(() => clonePatient(initialBoot.scenario.patient));
  const [doses, setDoses] = useState<DoseEvent[]>(() => cloneGroupedDoses(initialBoot.scenario.doses));
  const [durationSeconds, setDurationSeconds] = useState<number>(initialBoot.scenario.durationSeconds);
  const [rngMode, setRngMode] = useState<RngMode>(initialBoot.scenario.rngMode);
  const [seed, setSeed] = useState<number>(initialBoot.scenario.seed);
  const [scenarioVersion, setScenarioVersion] = useState<number>(0);

  const latestDosesRef = useRef<DoseEvent[]>(doses);
  latestDosesRef.current = doses;

  const currentScenario = useMemo<SimScenario>(
    () => ({ patient, doses, durationSeconds, rngMode, seed }),
    [patient, doses, durationSeconds, rngMode, seed],
  );
  const latestScenarioRef = useRef<SimScenario>(currentScenario);
  latestScenarioRef.current = currentScenario;
  const initialBootPayloadRef = useRef<string | null>(null);
  if (initialBootPayloadRef.current === null) {
    initialBootPayloadRef.current = encodeScenarioPayload(initialBoot.scenario);
  }
  const preserveBrokenHashRef = useRef<boolean>(Boolean(initialBoot.hashError));

  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;
  const onScenarioAppliedRef = useRef(onScenarioApplied);
  onScenarioAppliedRef.current = onScenarioApplied;

  const syncUrlForScenario = useCallback((scenario: SimScenario, force = false) => {
    if (typeof window === 'undefined') return;
    if (!force && preserveBrokenHashRef.current) {
      if (encodeScenarioPayload(scenario) === initialBootPayloadRef.current) {
        return;
      }
      preserveBrokenHashRef.current = false;
    }
    replaceHistoryUrlSafely(getScenarioHistoryUrl(scenario, window.location));
  }, []);

  const applyScenario = useCallback((scenario: SimScenario) => {
    const groupedDoses = cloneGroupedDoses(scenario.doses);
    latestDosesRef.current = groupedDoses;
    setPatient(clonePatient(scenario.patient));
    setDoses(groupedDoses);
    setDurationSeconds(scenario.durationSeconds);
    setRngMode(scenario.rngMode);
    setSeed(scenario.seed);
    setScenarioVersion((v) => v + 1);
    onScenarioAppliedRef.current?.();
  }, []);

  // Debounced auto-save to localStorage and URL hash sync
  useEffect(() => {
    const timer = window.setTimeout(() => {
      saveScenarioToStorage(currentScenario);
      syncUrlForScenario(currentScenario);
    }, 400);
    return () => window.clearTimeout(timer);
  }, [currentScenario, syncUrlForScenario]);

  // Flush latest scenario immediately on pagehide / visibilitychange
  useEffect(() => {
    const flushScenario = () => {
      saveScenarioToStorage(latestScenarioRef.current);
      syncUrlForScenario(latestScenarioRef.current);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushScenario();
    };
    window.addEventListener('pagehide', flushScenario);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', flushScenario);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [syncUrlForScenario]);

  // Sync state when browser URL hash changes externally
  useEffect(() => {
    const onHashChange = () => {
      const { scenario, error } = tryReadScenarioFromHash(window.location.hash);
      if (scenario) {
        preserveBrokenHashRef.current = false;
        applyScenario(scenario);
        onNotifyRef.current({ type: 'good', text: '已从 URL 链接自动还原场景。' });
      } else if (error) {
        preserveBrokenHashRef.current = true;
        initialBootPayloadRef.current = encodeScenarioPayload(latestScenarioRef.current);
        onNotifyRef.current({ type: 'warn', text: error });
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [applyScenario]);

  const replaceScenarioWithUndo = useCallback(
    (
      nextScenario: SimScenario,
      options: { nextUrl: string; noticeText: string; noticeType?: BannerNotice['type'] },
    ) => {
      const snapshot = cloneScenario(latestScenarioRef.current);
      const previousUrl =
        typeof window !== 'undefined'
          ? `${window.location.pathname}${window.location.search}${window.location.hash}`
          : '';

      preserveBrokenHashRef.current = false;
      applyScenario(nextScenario);
      replaceHistoryUrlSafely(options.nextUrl);

      onNotifyRef.current({
        type: options.noticeType ?? 'neutral',
        text: options.noticeText,
        durationMs: UNDO_TOAST_DURATION_MS,
        action: {
          label: '撤销',
          onAction: () => {
            preserveBrokenHashRef.current = false;
            applyScenario(snapshot);
            replaceHistoryUrlSafely(previousUrl);
          },
        },
      });
    },
    [applyScenario],
  );

  const forceSyncCurrentUrl = useCallback(() => {
    preserveBrokenHashRef.current = false;
    syncUrlForScenario(latestScenarioRef.current, true);
  }, [syncUrlForScenario]);

  const handleImportScenario = useCallback(
    (scenario: SimScenario) => {
      const nextUrl = typeof window !== 'undefined' ? getScenarioHistoryUrl(scenario, window.location) : '';
      replaceScenarioWithUndo(scenario, {
        nextUrl,
        noticeType: 'neutral',
        noticeText: `已从链接导入场景（${scenario.doses.length} 项给药，${scenario.durationSeconds <= 0 ? '自动' : `${scenario.durationSeconds}s`}）`,
      });
    },
    [replaceScenarioWithUndo],
  );

  const handleResetScenario = useCallback(() => {
    const blank = createBlankScenario();
    const nextUrl = typeof window !== 'undefined' ? getScenarioHistoryUrl(blank, window.location) : '';
    replaceScenarioWithUndo(blank, {
      nextUrl,
      noticeType: 'danger',
      noticeText: '已重置为空白场景。',
    });
  }, [replaceScenarioWithUndo]);

  const currentShareUrl = useMemo(() => buildScenarioShareUrl(currentScenario), [currentScenario]);

  return {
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
  };
}
