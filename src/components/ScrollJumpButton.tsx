import React, { useEffect, useRef, useState } from 'react';

interface ScrollJumpButtonProps {
  scrollRef: React.RefObject<HTMLDivElement | null>;
  /** Changes when the note changes, to reset state. */
  resetKey?: string;
}

type Direction = 'down' | 'up' | null;

/**
 * Floating button shown on long notes: while scrolling down it offers a jump
 * to the bottom, while scrolling up it offers a jump to the top.
 */
export const ScrollJumpButton: React.FC<ScrollJumpButtonProps> = ({ scrollRef, resetKey }) => {
  const [direction, setDirection] = useState<Direction>(null);
  const [pos, setPos] = useState<{ right: number; bottom: number }>({ right: 24, bottom: 24 });
  const lastTop = useRef(0);
  const hideTimer = useRef<number | undefined>(undefined);
  const programmaticScrollRef = useRef(false);
  const programmaticTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    setDirection(null);
    programmaticScrollRef.current = false;
    window.clearTimeout(programmaticTimer.current);
    const el = scrollRef.current;
    if (!el) return;
    lastTop.current = el.scrollTop;

    const clearProgrammatic = () => {
      programmaticScrollRef.current = false;
      window.clearTimeout(programmaticTimer.current);
      lastTop.current = el.scrollTop;
    };

    const updatePos = () => {
      const r = el.getBoundingClientRect();
      setPos({
        right: Math.max(8, window.innerWidth - r.right + 20),
        bottom: Math.max(8, window.innerHeight - r.bottom + 20),
      });
    };

    const onScroll = () => {
      const top = el.scrollTop;
      const delta = top - lastTop.current;
      lastTop.current = top;
      const maxScroll = el.scrollHeight - el.clientHeight;
      if (programmaticScrollRef.current) {
        if (top <= 4 || top >= maxScroll - 4) {
          clearProgrammatic();
        }
        return;
      }
      // Only for long notes (more than ~1.5 screens of content)
      if (maxScroll < el.clientHeight * 0.5 || Math.abs(delta) < 2) return;
      updatePos();
      if (delta > 0) setDirection(top >= maxScroll - 4 ? null : 'down');
      else setDirection(top <= 4 ? null : 'up');
      window.clearTimeout(hideTimer.current);
      hideTimer.current = window.setTimeout(() => setDirection(null), 2500);
    };

    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('scrollend', clearProgrammatic, { passive: true });
    el.addEventListener('wheel', clearProgrammatic, { passive: true });
    el.addEventListener('touchstart', clearProgrammatic, { passive: true });
    window.addEventListener('resize', updatePos);
    return () => {
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('scrollend', clearProgrammatic);
      el.removeEventListener('wheel', clearProgrammatic);
      el.removeEventListener('touchstart', clearProgrammatic);
      window.removeEventListener('resize', updatePos);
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
    programmaticTimer.current = window.setTimeout(() => {
      programmaticScrollRef.current = false;
      if (scrollRef.current) lastTop.current = scrollRef.current.scrollTop;
    }, 900);
    el.scrollTo({ top: direction === 'down' ? el.scrollHeight : 0, behavior: 'smooth' });
    window.clearTimeout(hideTimer.current);
    setDirection(null);
  };

  return (
    <button
      type="button"
      onClick={jump}
      onMouseDown={(e) => e.preventDefault()}
      aria-label={direction === 'down' ? 'Vai in fondo' : 'Torna in alto'}
      title={direction === 'down' ? 'Vai in fondo' : 'Torna in alto'}
      style={{
        position: 'fixed',
        right: pos.right,
        bottom: pos.bottom,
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
};
