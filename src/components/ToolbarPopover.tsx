import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

interface ToolbarPopoverProps {
  open: boolean;
  anchorRef: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  className?: string;
  style?: React.CSSProperties;
  role?: string;
  ariaLabel?: string;
  align?: 'start' | 'end' | 'auto';
  children: React.ReactNode | (() => React.ReactNode);
}

export const ToolbarPopover: React.FC<ToolbarPopoverProps> = ({
  open,
  anchorRef,
  onClose,
  className = 'm3-dropdown-menu',
  style,
  role,
  ariaLabel,
  align = 'auto',
  children,
}) => {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    maxHeight: number;
    ready: boolean;
  }>({ top: 0, left: 8, maxHeight: 320, ready: false });

  useLayoutEffect(() => {
    if (!open) {
      setCoords((prev) => (prev.ready ? { ...prev, ready: false } : prev));
      return;
    }

    let rafId = 0;

    const updatePosition = () => {
      const anchor = anchorRef.current;
      const menu = menuRef.current;
      if (!anchor) return;

      const rect = anchor.getBoundingClientRect();
      const vv = window.visualViewport;
      const vpWidth = vv ? vv.width : window.innerWidth;
      const vpHeight = vv ? vv.height : window.innerHeight;
      const vpOffsetTop = vv ? vv.offsetTop : 0;
      const vpOffsetLeft = vv ? vv.offsetLeft : 0;

      const menuRect = menu ? menu.getBoundingClientRect() : null;
      const menuWidth = menuRect && menuRect.width > 0 ? menuRect.width : 210;
      const menuHeight = menuRect && menuRect.height > 0 ? menuRect.height : 200;

      const margin = vpWidth > 600 ? 16 : 10;
      const minLeft = vpOffsetLeft + margin;
      const maxLeft = Math.max(minLeft, vpOffsetLeft + vpWidth - menuWidth - margin);

      let left: number;
      if (align === 'end') {
        left = rect.right - menuWidth;
      } else if (align === 'auto' && rect.left + menuWidth > vpOffsetLeft + vpWidth - margin) {
        const rightAligned = rect.right - menuWidth;
        left = rightAligned >= minLeft ? rightAligned : maxLeft;
      } else {
        left = rect.left;
      }
      left = Math.max(minLeft, Math.min(left, maxLeft));

      const spaceBelow = vpOffsetTop + vpHeight - rect.bottom - margin - 6;
      const spaceAbove = rect.top - vpOffsetTop - margin - 6;

      let top = rect.bottom + 6;
      let maxHeight = Math.max(140, Math.floor(spaceBelow));

      if (spaceBelow < Math.min(menuHeight, 180) && spaceAbove > spaceBelow) {
        maxHeight = Math.max(140, Math.floor(spaceAbove));
        top = Math.max(vpOffsetTop + margin, rect.top - Math.min(menuHeight, maxHeight) - 6);
      }

      const minTop = vpOffsetTop + margin;
      const maxTop = Math.max(minTop, vpOffsetTop + vpHeight - Math.min(menuHeight, 140) - margin);
      top = Math.max(minTop, Math.min(top, maxTop));

      const nextTop = Math.round(top);
      const nextLeft = Math.round(left);
      setCoords((prev) =>
        prev.ready &&
        prev.top === nextTop &&
        prev.left === nextLeft &&
        prev.maxHeight === maxHeight
          ? prev
          : {
              top: nextTop,
              left: nextLeft,
              maxHeight,
              ready: true,
            }
      );
    };

    const schedulePosition = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        updatePosition();
      });
    };

    updatePosition();
    schedulePosition();
    const followUpTimers = [
      window.setTimeout(schedulePosition, 60),
      window.setTimeout(schedulePosition, 220),
    ];
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && menuRef.current) {
      ro = new ResizeObserver(schedulePosition);
      ro.observe(menuRef.current);
    }
    window.addEventListener('resize', schedulePosition);
    window.addEventListener('scroll', schedulePosition, { capture: true, passive: true });
    window.visualViewport?.addEventListener('resize', schedulePosition);
    window.visualViewport?.addEventListener('scroll', schedulePosition);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      followUpTimers.forEach((id) => window.clearTimeout(id));
      ro?.disconnect();
      window.removeEventListener('resize', schedulePosition);
      window.removeEventListener('scroll', schedulePosition, true);
      window.visualViewport?.removeEventListener('resize', schedulePosition);
      window.visualViewport?.removeEventListener('scroll', schedulePosition);
    };
  }, [open, anchorRef, align]);

  useEffect(() => {
    if (!open) return;
    const openedAt = performance.now();
    const onOutside = (e: MouseEvent | TouchEvent) => {
      if (performance.now() - openedAt < 120) return;
      const target = e.target as Node | null;
      if (!target) return;
      if (anchorRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      onCloseRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('touchstart', onOutside);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('touchstart', onOutside);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open, anchorRef]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      ref={menuRef}
      data-toolbar-popover="true"
      className={`${className} toolbar-popover-portal`}
      role={role}
      aria-label={ariaLabel}
      onMouseDown={(event) => {
        if (event.target instanceof Element && event.target.closest('input, textarea, select')) {
          return;
        }
        event.preventDefault();
      }}
      style={{
        ...style,
        position: 'fixed',
        top: coords.top,
        left: coords.left,
        right: 'auto',
        bottom: 'auto',
        maxHeight: coords.maxHeight,
        overflowY: 'auto',
        zIndex: 4000,
        pointerEvents: 'auto',
        visibility: coords.ready ? 'visible' : 'hidden',
      }}
    >
      {typeof children === 'function' ? children() : children}
    </div>,
    document.body
  );
};
