import { useCallback, useEffect, useState } from 'react';

export function usePlayback(maxTime: number) {
  const [selectedTime, setSelectedTime] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playSpeed, setPlaySpeed] = useState<number>(4);

  // Clamp selectedTime when simulation duration shrinks
  useEffect(() => {
    if (selectedTime > maxTime) {
      setSelectedTime(maxTime);
    }
  }, [maxTime, selectedTime]);

  // Playback timer
  useEffect(() => {
    if (!isPlaying) return;
    const intervalMs = Math.max(40, Math.round(500 / playSpeed));
    const timer = window.setInterval(() => {
      setSelectedTime((prev) => {
        if (prev + 2 > maxTime) {
          setIsPlaying(false);
          return maxTime;
        }
        return prev + 2;
      });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [isPlaying, playSpeed, maxTime]);

  const selectTime = useCallback((t: number) => {
    setIsPlaying(false);
    setSelectedTime(t);
  }, []);

  const togglePlay = useCallback(() => {
    if (!isPlaying && selectedTime >= maxTime) {
      setSelectedTime(0);
    }
    setIsPlaying((playing) => !playing);
  }, [isPlaying, maxTime, selectedTime]);

  const resetPlay = useCallback(() => {
    setIsPlaying(false);
    setSelectedTime(0);
  }, []);

  // Global keyboard shortcuts (Space / ArrowLeft / ArrowRight) isolated from modals & form controls
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable ||
          Boolean(
            target.closest(
              'input, textarea, select, [contenteditable="true"], [contenteditable=""]',
            ),
          ))
      ) {
        return;
      }
      if (document.querySelector('dialog:modal, [role="dialog"][aria-modal="true"]')) return;

      if (e.code === 'Space') {
        if (
          target?.closest(
            'button, a[href], summary, [role="button"], [role="link"], [role="tab"], [role="checkbox"], [role="switch"]',
          )
        ) {
          return;
        }
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        selectTime(Math.max(0, selectedTime - 2));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        selectTime(Math.min(maxTime, selectedTime + 2));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [maxTime, selectTime, togglePlay, selectedTime]);

  return {
    selectedTime,
    isPlaying,
    playSpeed,
    setPlaySpeed,
    selectTime,
    togglePlay,
    resetPlay,
  };
}
