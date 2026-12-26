import React, { useEffect, useRef, useState } from 'react';

interface ScrollJumpButtonProps {
  scrollRef: React.RefObject<HTMLDivElement | null>;
  /** Changes when the note changes, to reset state. */
  resetKey?: string;
}

type Direction = 'down' | 'up' | null;

function isDocMode(): boolean {
  return (
    typeof document !== 'undefined' &&
    document.documentElement.classList.contains('mobile-doc-scroll')
  );
}

/**
 * Floating button shown on long notes: while scrolling down it offers a jump
 * to the bottom, while scrolling up it offers a jump to the top.
 */
export const ScrollJumpButton: React.FC<ScrollJumpButtonProps> = React.memo(({ scrollRef, resetKey }) => {
  const [direction, setDirection] = useState<Direction>(null);
  const [pos, setPos] = useState<{ right: number; bottom: number; docMode: boolean }>({
    right: 24,
    bottom: 24,
    docMode: false,
  });
  const lastTop = useRef(0);
  const directionRef = useRef<Direction>(null);
  const hideTimer = useRef<number | undefined>(undefined);
  const programmaticScrollRef = useRef(false);
  const programmaticTimer = useRef<number | undefined>(undefined);

  const getContentBottomMaxScroll = (el: HTMLElement): number => {
    if (!isDocMode()) {
      return Math.max(0, el.scrollHeight - el.clientHeight);
    }
    const docMax = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    const prose = el.querySelector('.ProseMirror') as HTMLElement | null;
    if (prose) {
      const proseRect = prose.getBoundingClientRect();
      if (proseRect.height > 0) {
        const proseBottomDoc = window.scrollY + proseRect.bottom;
        const contentMax = Math.max(0, Math.round(proseBottomDoc - window.innerHeight + 56));
        return Math.min(docMax, contentMax);
      }
    }
    return docMax;
  };

  useEffect(() => {
    directionRef.current = null;
    setDirection(null);
    programmaticScrollRef.current = false;
    window.clearTimeout(programmaticTimer.current);
    const el = scrollRef.current;
    if (!el) return;

    const getTop = () => (isDocMode() ? window.scrollY : el.scrollTop);
    const getClientH = () => (isDocMode() ? window.innerHeight : el.clientHeight);

    lastTop.current = getTop();

    let resizeRaf = 0;

    const clearProgrammatic = () => {
      programmaticScrollRef.current = false;
      window.clearTimeout(programmaticTimer.current);
      lastTop.current = getTop();
    };

    const updatePos = () => {
      if (isDocMode()) {
        setPos((prev) =>
          prev.docMode && prev.right === 16 && prev.bottom === 20
            ? prev
            : { right: 16, bottom: 20, docMode: true }
        );
        return;
      }
      const r = el.getBoundingClientRect();
      const nextRight = Math.round(Math.max(8, window.innerWidth - r.right + 20));
      const nextBottom = Math.round(Math.max(8, window.innerHeight - r.bottom + 20));
      setPos((prev) =>
        !prev.docMode && prev.right === nextRight && prev.bottom === nextBottom
          ? prev
          : { right: nextRight, bottom: nextBottom, docMode: false }
      );
    };

    const setNextDirection = (next: Direction) => {
      if (directionRef.current !== next) {
        directionRef.current = next;
        setDirection(next);
      }
    };

    const processScroll = () => {
      if (document.documentElement.classList.contains('mobile-kbd-open')) {
        window.clearTimeout(hideTimer.current);
        setNextDirection(null);
        lastTop.current = getTop();
        return;
      }
      const top = getTop();
      const delta = top - lastTop.current;
      lastTop.current = top;
      const clientH = getClientH();
      const maxScroll = getContentBottomMaxScroll(el);
      if (programmaticScrollRef.current) {
        if (top <= 4 || top >= maxScroll - 4) {
          clearProgrammatic();
        }
        return;
      }
      // Only for long notes (more than ~1.5 screens of content)
      if (maxScroll < clientH * 0.5 || Math.abs(delta) < 2) return;
      const nextDir: Direction =
        delta > 0 ? (top >= maxScroll - 4 ? null : 'down') : top <= 4 ? null : 'up';
      if (nextDir && directionRef.current === null) {
        updatePos();
      }
      setNextDirection(nextDir);
      window.clearTimeout(hideTimer.current);
      if (nextDir) {
        hideTimer.current = window.setTimeout(() => setNextDirection(null), 2500);
      }
    };

    const onElScroll = () => {
      if (!isDocMode()) processScroll();
    };

    const onWinScroll = () => {
      if (isDocMode()) processScroll();
    };

    const onResize = () => {
      if (resizeRaf) return;
      resizeRaf = window.requestAnimationFrame(() => {
        resizeRaf = 0;
        if (directionRef.current !== null) updatePos();
      });
    };

    el.addEventListener('scroll', onElScroll, { passive: true });
    el.addEventListener('scrollend', clearProgrammatic, { passive: true });
    el.addEventListener('wheel', clearProgrammatic, { passive: true });
    el.addEventListener('touchstart', clearProgrammatic, { passive: true });
    window.addEventListener('scroll', onWinScroll, { passive: true });
    window.addEventListener('scrollend', clearProgrammatic, { passive: true });
    window.addEventListener('touchstart', clearProgrammatic, { passive: true });
    window.addEventListener('resize', onResize, { passive: true });
    return () => {
      if (resizeRaf) window.cancelAnimationFrame(resizeRaf);
      el.removeEventListener('scroll', onElScroll);
      el.removeEventListener('scrollend', clearProgrammatic);
      el.removeEventListener('wheel', clearProgrammatic);
      el.removeEventListener('touchstart', clearProgrammatic);
      window.removeEventListener('scroll', onWinScroll);
      window.removeEventListener('scrollend', clearProgrammatic);
      window.removeEventListener('touchstart', clearProgrammatic);
      window.removeEventListener('resize', onResize);
      window.clearTimeout(hideTimer.current);
      window.clearTimeout(programmaticTimer.current);
    };
  }, [scrollRef, resetKey]);

  if (!direction) return null;

  const jump = () => {
    const el = scrollRef.current;
    if (!el) return;
    programmaticScrollRef.current = true;
    window.clearTimeout(programmaticTimer.current);
    const doc = isDocMode();
    programmaticTimer.current = window.setTimeout(() => {
      programmaticScrollRef.current = false;
      if (scrollRef.current) {
        lastTop.current = isDocMode() ? window.scrollY : scrollRef.current.scrollTop;
      }
    }, 900);
    if (doc) {
      document.documentElement.dataset.ignoreTopbarScrollUntil = String(performance.now() + 900);
      const targetTop = direction === 'down' ? getContentBottomMaxScroll(el) : 0;
      window.scrollTo({ top: targetTop, behavior: 'smooth' });
    } else {
      el.scrollTo({ top: direction === 'down' ? el.scrollHeight : 0, behavior: 'smooth' });
    }
    window.clearTimeout(hideTimer.current);
    directionRef.current = null;
    setDirection(null);
  };

  return (
    <button
      type="button"
      className="scroll-jump-btn"
      onClick={jump}
      onMouseDown={(e) => e.preventDefault()}
      aria-label={direction === 'down' ? 'Vai in fondo' : 'Torna in alto'}
      title={direction === 'down' ? 'Vai in fondo' : 'Torna in alto'}
      style={{
        position: 'fixed',
        right: pos.right,
        bottom: pos.docMode ? 'max(20px, calc(env(safe-area-inset-bottom) + 14px))' : pos.bottom,
        zIndex: 50,
        width: 40,
        height: 40,
        borderRadius: 14,
        border: 'none',
        cursor: 'pointer',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'var(--accent-container)',
        color: 'var(--accent-on-container)',
        boxShadow: '0 3px 10px rgba(0,0,0,0.18)',
      }}
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"
        style={{ transform: direction === 'up' ? 'rotate(180deg)' : undefined }}>
        <path d="M12 5v14" />
        <path d="m19 12-7 7-7-7" />
      </svg>
    </button>
  );
});
