import React, { useEffect, useRef, useState } from 'react';
import { Crown, Users } from 'lucide-react';

interface EventPeopleBadgeProps {
  organizer?: string | null;
  attendees?: string[];
  optionalAttendees?: string[];
}

export const EventPeopleBadge: React.FC<EventPeopleBadgeProps> = ({
  organizer,
  attendees = [],
  optionalAttendees = [],
}) => {
  const cleanOrg = organizer?.trim() || '';
  const cleanAttendees = attendees.map((a) => a.trim()).filter(Boolean);
  const cleanOptional = optionalAttendees.map((a) => a.trim()).filter(Boolean);
  const totalCount = cleanAttendees.length + cleanOptional.length;
  const [open, setOpen] = useState(false);
  const [alignRight, setAlignRight] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent | TouchEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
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
  }, [open]);

  if (!cleanOrg && totalCount === 0) return null;

  const toggle = (e: React.MouseEvent) => {
    e.stopPropagation();
    const next = !open;
    if (next && wrapRef.current) {
      const rect = wrapRef.current.getBoundingClientRect();
      setAlignRight(rect.left + 260 > window.innerWidth - 12);
    }
    setOpen(next);
  };

  const titleParts: string[] = [];
  if (cleanOrg) titleParts.push(`Organizzatore: ${cleanOrg}`);
  if (cleanAttendees.length > 0) titleParts.push(`${cleanAttendees.length} invitati`);
  if (cleanOptional.length > 0) titleParts.push(`${cleanOptional.length} opzionali`);

  return (
    <div ref={wrapRef} className="m3-dropdown-anchor event-people-anchor">
      <button
        type="button"
        className={`event-people-pill ${open ? 'open' : ''}`}
        onClick={toggle}
        onMouseDown={(e) => e.stopPropagation()}
        title={titleParts.join(' · ')}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <Users size={11} />
        {totalCount > 0 && <span>{totalCount}</span>}
      </button>

      {open && (
        <div
          className={`m3-dropdown-menu event-people-popover ${alignRight ? 'right-aligned' : ''}`}
          role="dialog"
          aria-label="Partecipanti riunione"
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
        >
          {cleanOrg && (
            <div className="event-people-section">
              <div className="m3-dropdown-header">Organizzatore</div>
              <div className="event-people-org-row">
                <Crown size={12} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                <span>{cleanOrg}</span>
              </div>
            </div>
          )}

          {cleanAttendees.length > 0 && (
            <div className="event-people-section">
              <div className="m3-dropdown-header">Invitati ({cleanAttendees.length})</div>
              <div className="event-people-list">
                {cleanAttendees.map((person, idx) => (
                  <div key={`req-${person}-${idx}`} className="event-people-item">
                    {person}
                  </div>
                ))}
              </div>
            </div>
          )}

          {cleanOptional.length > 0 && (
            <div className="event-people-section">
              <div className="m3-dropdown-header">Opzionali ({cleanOptional.length})</div>
              <div className="event-people-list">
                {cleanOptional.map((person, idx) => (
                  <div key={`opt-${person}-${idx}`} className="event-people-item is-optional">
                    {person}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
