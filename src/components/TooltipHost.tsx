import { useEffect } from 'react';

const ANCHOR_NAME = '--app-tooltip-anchor';
const TOOLTIP_ID = 'app-global-tooltip';
const OPEN_DELAY_MS = 150;
const CLOSE_DELAY_MS = 120;
const TOOLTIP_GAP_PX = 8;
const TOOLTIP_VIEWPORT_PAD = 12;

const SUPPORTS_NATIVE_POPOVER =
  typeof HTMLElement !== 'undefined' && 'showPopover' in HTMLElement.prototype;
const SUPPORTS_POSITION_AREA =
  typeof CSS !== 'undefined' &&
  typeof CSS.supports === 'function' &&
  CSS.supports('position-area: block-start');

function isOverflowTooltipHidden(el: HTMLElement): boolean {
  if (!el.hasAttribute('data-tooltip-overflow')) return false;
  return el.scrollWidth <= el.clientWidth + 1;
}

function getTooltipTarget(node: EventTarget | null): HTMLElement | null {
  if (!(node instanceof Element)) return null;
  const el = node.closest<HTMLElement>('[data-tooltip]');
  if (!el) return null;
  const text = el.dataset.tooltip?.trim();
  if (!text || isOverflowTooltipHidden(el)) return null;
  return el;
}

function setAnchorName(el: HTMLElement, value: string): void {
  el.style.setProperty('anchor-name', value);
}

function showPopoverSafe(el: HTMLDivElement): void {
  if (typeof el.showPopover !== 'function') {
    el.classList.add('is-open');
    return;
  }
  try {
    if (!el.matches(':popover-open')) {
      el.showPopover();
    }
  } catch {
    // Ignore if detached or already open
  }
}

function hidePopoverSafe(el: HTMLDivElement): void {
  el.classList.remove('is-open');
  if (typeof el.hidePopover !== 'function') return;
  try {
    if (el.matches(':popover-open')) {
      el.hidePopover();
    }
  } catch {
    // Ignore if already hidden
  }
}

function showAndPositionJsFallback(tooltipEl: HTMLDivElement, triggerEl: HTMLElement): void {
  tooltipEl.classList.add('is-js-positioned');
  tooltipEl.style.visibility = 'hidden';
  tooltipEl.style.left = '0px';
  tooltipEl.style.top = '0px';
  tooltipEl.style.transform = '';
  showPopoverSafe(tooltipEl);

  const rect = triggerEl.getBoundingClientRect();
  const vw = window.innerWidth || 1280;
  const vh = window.innerHeight || 720;
  const tipW = tooltipEl.offsetWidth || 160;
  const tipH = tooltipEl.offsetHeight || 40;

  const rawLeft = rect.left + rect.width / 2 - tipW / 2;
  const left = Math.max(
    TOOLTIP_VIEWPORT_PAD,
    Math.min(vw - TOOLTIP_VIEWPORT_PAD - tipW, rawLeft),
  );
  const spaceAbove = rect.top - TOOLTIP_VIEWPORT_PAD;
  const spaceBelow = vh - rect.bottom - TOOLTIP_VIEWPORT_PAD;
  const above = spaceAbove >= tipH + TOOLTIP_GAP_PX || spaceAbove >= spaceBelow;
  const top = above
    ? Math.max(TOOLTIP_VIEWPORT_PAD, rect.top - tipH - TOOLTIP_GAP_PX)
    : Math.min(vh - TOOLTIP_VIEWPORT_PAD - tipH, rect.bottom + TOOLTIP_GAP_PX);

  tooltipEl.style.left = `${Math.round(left)}px`;
  tooltipEl.style.top = `${Math.round(top)}px`;
  tooltipEl.style.visibility = '';
}

/**
 * Global single-instance delegated tooltip host using Baseline Newly available
 * `popover="manual"` + CSS Anchor Positioning (`position-area: block-start span-all`,
 * `justify-self: anchor-center`, `position-try-fallbacks: flip-block`), with a
 * synchronous measured-coordinate fallback for older browsers.
 *
 * Attach `data-tooltip="..."` (optional `data-tooltip-title="..."` and
 * `data-tooltip-overflow` for truncated-only display) to any element.
 */
export function TooltipHost() {
  useEffect(() => {
    const tooltipEl = document.createElement('div');
    tooltipEl.id = TOOLTIP_ID;
    tooltipEl.setAttribute('role', 'tooltip');
    tooltipEl.setAttribute('popover', 'manual');
    tooltipEl.className = 'app-tooltip';

    const surfaceEl = document.createElement('div');
    surfaceEl.className = 'app-tooltip-surface';

    const titleEl = document.createElement('span');
    titleEl.className = 'app-tooltip-title';

    const bodyEl = document.createElement('span');
    bodyEl.className = 'app-tooltip-body';

    surfaceEl.append(titleEl, bodyEl);
    tooltipEl.appendChild(surfaceEl);
    document.body.appendChild(tooltipEl);

    let activeTrigger: HTMLElement | null = null;
    let ownsDescribedBy = false;
    let openTimer: number | null = null;
    let closeTimer: number | null = null;
    let lastInputWasKeyboard = false;

    const clearTimers = () => {
      if (openTimer !== null) {
        window.clearTimeout(openTimer);
        openTimer = null;
      }
      if (closeTimer !== null) {
        window.clearTimeout(closeTimer);
        closeTimer = null;
      }
    };

    const syncContent = (trigger: HTMLElement): boolean => {
      const bodyText = trigger.dataset.tooltip?.trim();
      if (!bodyText || isOverflowTooltipHidden(trigger)) {
        return false;
      }
      const titleText = trigger.dataset.tooltipTitle?.trim() ?? '';
      if (titleText) {
        titleEl.textContent = titleText;
        titleEl.hidden = false;
      } else {
        titleEl.textContent = '';
        titleEl.hidden = true;
      }
      bodyEl.textContent = bodyText;
      return true;
    };

    const attrObserver = new MutationObserver(() => {
      if (!activeTrigger || !activeTrigger.isConnected) {
        hide();
        return;
      }
      if (!syncContent(activeTrigger)) {
        hide();
        return;
      }
      if (!SUPPORTS_NATIVE_POPOVER || !SUPPORTS_POSITION_AREA) {
        showAndPositionJsFallback(tooltipEl, activeTrigger);
      }
    });

    const detachObserver = new MutationObserver(() => {
      if (!activeTrigger || !activeTrigger.isConnected) {
        hide();
      }
    });

    const detachActiveTrigger = () => {
      attrObserver.disconnect();
      detachObserver.disconnect();
      if (!activeTrigger) return;
      setAnchorName(activeTrigger, '');
      if (ownsDescribedBy && activeTrigger.getAttribute('aria-describedby') === TOOLTIP_ID) {
        activeTrigger.removeAttribute('aria-describedby');
      }
      activeTrigger = null;
      ownsDescribedBy = false;
    };

    const hide = () => {
      clearTimers();
      hidePopoverSafe(tooltipEl);
      tooltipEl.style.visibility = '';
      detachActiveTrigger();
      if (tooltipEl.parentElement !== document.body && document.body) {
        document.body.appendChild(tooltipEl);
      }
    };

    const cancelHide = () => {
      if (closeTimer !== null) {
        window.clearTimeout(closeTimer);
        closeTimer = null;
      }
    };

    const scheduleHide = () => {
      if (openTimer !== null) {
        window.clearTimeout(openTimer);
        openTimer = null;
      }
      cancelHide();
      closeTimer = window.setTimeout(() => {
        closeTimer = null;
        hide();
      }, CLOSE_DELAY_MS);
    };

    const showFor = (trigger: HTMLElement) => {
      if (!trigger.isConnected) {
        hide();
        return;
      }
      if (!syncContent(trigger)) {
        hide();
        return;
      }

      if (activeTrigger && activeTrigger !== trigger) {
        detachActiveTrigger();
      }

      // Mount inside an open modal <dialog> so the tooltip stays interactive (not modal-inert)
      const hostContainer = trigger.closest<HTMLElement>('dialog[open]') ?? document.body;
      if (tooltipEl.parentElement !== hostContainer) {
        hidePopoverSafe(tooltipEl);
        hostContainer.appendChild(tooltipEl);
      }

      activeTrigger = trigger;
      setAnchorName(trigger, ANCHOR_NAME);
      if (!trigger.hasAttribute('aria-describedby')) {
        trigger.setAttribute('aria-describedby', TOOLTIP_ID);
        ownsDescribedBy = true;
      } else {
        ownsDescribedBy = false;
      }

      attrObserver.observe(trigger, {
        attributes: true,
        attributeFilter: ['data-tooltip', 'data-tooltip-title', 'data-tooltip-overflow'],
      });
      detachObserver.observe(hostContainer, { childList: true, subtree: true });

      if (!SUPPORTS_NATIVE_POPOVER || !SUPPORTS_POSITION_AREA) {
        showAndPositionJsFallback(tooltipEl, trigger);
      } else {
        tooltipEl.classList.remove('is-js-positioned');
        tooltipEl.style.left = '';
        tooltipEl.style.top = '';
        tooltipEl.style.transform = '';
        tooltipEl.style.visibility = '';
        showPopoverSafe(tooltipEl);
      }
    };

    const openFor = (trigger: HTMLElement, immediate = false) => {
      cancelHide();
      if (openTimer !== null) {
        window.clearTimeout(openTimer);
        openTimer = null;
      }
      // Instant switch when another tooltip is already open or triggered by keyboard focus
      if (immediate || activeTrigger !== null) {
        showFor(trigger);
      } else {
        openTimer = window.setTimeout(() => {
          openTimer = null;
          showFor(trigger);
        }, OPEN_DELAY_MS);
      }
    };

    const handlePointerOver = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      if (tooltipEl.contains(e.target as Node | null)) {
        cancelHide();
        return;
      }
      const trigger = getTooltipTarget(e.target);
      if (!trigger) return;
      if (trigger === activeTrigger) {
        cancelHide();
        return;
      }
      openFor(trigger, false);
    };

    const handlePointerOut = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const related = e.relatedTarget as Node | null;
      if (related && tooltipEl.contains(related)) return;
      const fromTrigger = getTooltipTarget(e.target);
      const toTrigger = getTooltipTarget(related);
      if (fromTrigger && fromTrigger === toTrigger) return;
      if (fromTrigger || tooltipEl.contains(e.target as Node | null)) {
        scheduleHide();
      }
    };

    const handleFocusIn = (e: FocusEvent) => {
      const trigger = getTooltipTarget(e.target);
      if (!trigger) return;
      // Do not pop a tooltip when clicking into a text/number input (avoids stealing Esc from edit cancel)
      if (
        (trigger instanceof HTMLInputElement || trigger instanceof HTMLTextAreaElement) &&
        !lastInputWasKeyboard
      ) {
        return;
      }
      // Avoid pinning a tooltip open after mouse-clicking a button
      try {
        if (!trigger.matches(':focus-visible')) return;
      } catch {
        // Proceed if :focus-visible check fails
      }
      openFor(trigger, true);
    };

    const handleFocusOut = (e: FocusEvent) => {
      if (activeTrigger && e.target instanceof Node && activeTrigger.contains(e.target)) {
        hide();
      }
    };

    const handlePointerDown = (e: PointerEvent) => {
      lastInputWasKeyboard = false;
      if (tooltipEl.contains(e.target as Node | null)) return;
      if (activeTrigger || openTimer !== null) {
        hide();
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!e.metaKey && !e.ctrlKey && !e.altKey) {
        lastInputWasKeyboard = true;
      }
      if (e.key === 'Escape' && activeTrigger !== null) {
        e.preventDefault();
        e.stopPropagation();
        hide();
      }
    };

    const handleDialogCancel = (e: Event) => {
      if (activeTrigger !== null) {
        e.preventDefault();
        hide();
      }
    };

    const handleDialogClose = (e: Event) => {
      if (e.target instanceof HTMLDialogElement && (activeTrigger !== null || openTimer !== null)) {
        hide();
      }
    };

    const handleScroll = () => {
      if (activeTrigger || openTimer !== null) {
        hide();
      }
    };

    const handleTooltipEnter = () => cancelHide();
    const handleTooltipLeave = (e: PointerEvent) => {
      const related = e.relatedTarget as Node | null;
      if (related && activeTrigger && activeTrigger.contains(related)) return;
      scheduleHide();
    };

    document.addEventListener('pointerover', handlePointerOver, true);
    document.addEventListener('pointerout', handlePointerOut, true);
    document.addEventListener('focusin', handleFocusIn, true);
    document.addEventListener('focusout', handleFocusOut, true);
    document.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('cancel', handleDialogCancel, true);
    document.addEventListener('close', handleDialogClose, true);
    document.addEventListener('scroll', handleScroll, true);
    window.addEventListener('resize', handleScroll);
    tooltipEl.addEventListener('pointerenter', handleTooltipEnter);
    tooltipEl.addEventListener('pointerleave', handleTooltipLeave);

    return () => {
      hide();
      document.removeEventListener('pointerover', handlePointerOver, true);
      document.removeEventListener('pointerout', handlePointerOut, true);
      document.removeEventListener('focusin', handleFocusIn, true);
      document.removeEventListener('focusout', handleFocusOut, true);
      document.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('cancel', handleDialogCancel, true);
      document.removeEventListener('close', handleDialogClose, true);
      document.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('resize', handleScroll);
      tooltipEl.removeEventListener('pointerenter', handleTooltipEnter);
      tooltipEl.removeEventListener('pointerleave', handleTooltipLeave);
      tooltipEl.remove();
    };
  }, []);

  return null;
}
