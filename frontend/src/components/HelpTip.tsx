import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

export interface HelpBullet {
  label: string;
  text: string;
}

export interface HelpTipProps {
  title: string;
  summary: string;
  bullets?: HelpBullet[];
  tip?: string;
  /** Accessible button label override (defaults to "Explain <title>") */
  ariaLabel?: string;
}

/**
 * Architectural "?" help button that opens a viewport-clamped popover
 * with plain-language guidance for delivery managers.
 */
export const HelpTip: React.FC<HelpTipProps> = ({
  title,
  summary,
  bullets,
  tip,
  ariaLabel,
}) => {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; ready: boolean }>({
    top: 0,
    left: 0,
    ready: false,
  });

  const btnRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);
  const popoverId = useId();

  const updatePosition = useCallback(() => {
    const btn = btnRef.current;
    const pop = popRef.current;
    if (!btn || !pop) return;

    const btnRect = btn.getBoundingClientRect();
    const popRect = pop.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pad = 12;
    const gap = 8;

    // Prefer opening below the button; flip above if bottom overflows
    let top = btnRect.bottom + gap;
    if (top + popRect.height > vh - pad && btnRect.top - gap - popRect.height >= pad) {
      top = btnRect.top - gap - popRect.height;
    } else {
      top = Math.max(pad, Math.min(top, vh - popRect.height - pad));
    }

    // Center horizontally on button, clamped cleanly inside viewport
    let left = btnRect.left + btnRect.width / 2 - popRect.width / 2;
    left = Math.max(pad, Math.min(left, vw - popRect.width - pad));

    setCoords({ top, left, ready: true });
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      setCoords((c) => (c.ready ? { ...c, ready: false } : c));
      return;
    }
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        btnRef.current?.focus();
      }
    };

    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (btnRef.current?.contains(target) || popRef.current?.contains(target)) return;
      setOpen(false);
    };

    const onViewportChange = () => updatePosition();

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown, { passive: true });
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
    };
  }, [open, updatePosition]);

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={`help-tip-btn ${open ? 'open' : ''}`}
        aria-label={ariaLabel ?? `Explain ${title}`}
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        title={`Explain ${title}`}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
      >
        ?
      </button>

      {open &&
        createPortal(
          <div
            ref={popRef}
            id={popoverId}
            role="dialog"
            aria-label={title}
            className="help-tip-popover"
            style={{
              top: coords.top,
              left: coords.left,
              opacity: coords.ready ? 1 : 0,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="help-tip-header">
              <strong className="help-tip-title">{title}</strong>
              <button
                type="button"
                className="help-tip-close"
                aria-label="Close help"
                onClick={() => setOpen(false)}
              >
                <X size={13} />
              </button>
            </div>

            <p className="help-tip-summary">{summary}</p>

            {bullets && bullets.length > 0 && (
              <ul className="help-tip-list">
                {bullets.map((b, idx) => (
                  <li key={idx}>
                    <strong>{b.label}:</strong> {b.text}
                  </li>
                ))}
              </ul>
            )}

            {tip && <div className="help-tip-takeaway">{tip}</div>}
          </div>,
          document.body,
        )}
    </>
  );
};
