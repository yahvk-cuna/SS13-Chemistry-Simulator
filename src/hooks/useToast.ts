import { useCallback, useEffect, useRef, useState } from 'react';

export interface BannerNotice {
  type: 'neutral' | 'good' | 'warn' | 'danger';
  text: string;
  action?: {
    label: string;
    onAction: () => void;
  };
  durationMs?: number;
}

export const DEFAULT_TOAST_DURATION_MS = 5000;
export const UNDO_TOAST_DURATION_MS = 12000;

export interface ToastEntry {
  id: number;
  notice: BannerNotice;
}

export function useToast(initialNotice: BannerNotice | null = null) {
  const seqRef = useRef<number>(0);
  const activeToastIdRef = useRef<number | null>(null);
  const remainingRef = useRef<number>(DEFAULT_TOAST_DURATION_MS);
  const [paused, setPaused] = useState<boolean>(false);
  const [toastState, setToastState] = useState<ToastEntry | null>(() => {
    if (!initialNotice) return null;
    const id = ++seqRef.current;
    activeToastIdRef.current = id;
    remainingRef.current = initialNotice.durationMs ?? DEFAULT_TOAST_DURATION_MS;
    return { id, notice: initialNotice };
  });

  const notify = useCallback((notice: BannerNotice | null) => {
    setPaused(false);
    if (!notice) {
      activeToastIdRef.current = null;
      remainingRef.current = 0;
      setToastState(null);
      return;
    }
    const id = ++seqRef.current;
    activeToastIdRef.current = id;
    remainingRef.current = notice.durationMs ?? DEFAULT_TOAST_DURATION_MS;
    setToastState({ id, notice });
  }, []);

  const dismiss = useCallback(() => {
    activeToastIdRef.current = null;
    setToastState(null);
  }, []);

  // Auto-dismiss transient notices (warn stays until dismissed)
  useEffect(() => {
    if (!toastState || toastState.notice.type === 'warn' || paused) return;
    const currentId = toastState.id;
    const remaining = Math.max(0, remainingRef.current);
    const startedAt = Date.now();
    const timer = window.setTimeout(() => {
      if (activeToastIdRef.current === currentId) {
        activeToastIdRef.current = null;
        setToastState(null);
      }
    }, remaining);
    return () => {
      window.clearTimeout(timer);
      if (activeToastIdRef.current === currentId) {
        remainingRef.current = Math.max(0, remaining - (Date.now() - startedAt));
      }
    };
  }, [toastState, paused]);

  return {
    toastState,
    paused,
    setPaused,
    notify,
    dismiss,
  };
}
