import React, { useCallback, useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { cn } from '../../lib/cn';
import { useLayer } from './layers';
import { portalToBody } from './portal';

export type ModalSize = 'sm' | 'md' | 'lg' | 'xl';

const SIZES: Record<ModalSize, string> = {
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl',
};

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** The page scrolls again only once the last dialog has gone. */
let openDialogs = 0;

/** Centred for short forms; `start`/`end` are side drawers, `bottom` a sheet. */
export type ModalPlacement = 'center' | 'start' | 'end' | 'bottom';

const PLACEMENTS: Record<ModalPlacement, { wrap: string; panel: string; from: { x?: number; y?: number; scale?: number } }> = {
  center: { wrap: 'items-center justify-center p-4 sm:p-0', panel: 'max-h-[90vh] rounded-2xl', from: { scale: 0.95, y: 10 } },
  start: { wrap: 'items-stretch justify-start', panel: 'h-full rounded-e-2xl', from: { x: -40 } },
  end: { wrap: 'items-stretch justify-end', panel: 'h-full rounded-s-2xl', from: { x: 40 } },
  bottom: { wrap: 'items-end justify-center', panel: 'max-h-[85vh] rounded-t-2xl', from: { y: 40 } },
};

interface ModalProps {
  placement?: ModalPlacement;
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  /**
   * Escape hatch kept for existing callers. Prefer `size`; when both are given
   * `maxWidth` wins, so no current usage changes behaviour.
   */
  maxWidth?: string;
  size?: ModalSize;
  /** Optional supporting line under the title, announced with the dialog. */
  description?: string;
  /** Right-aligned action row pinned below the scrollable body. */
  footer?: React.ReactNode;
}

export const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  title,
  children,
  maxWidth,
  size = 'md',
  description,
  footer,
  placement = 'center',
}) => {
  const layout = PLACEMENTS[placement];
  // A drawer on the start side slides in from the right in Arabic.
  const rtl = typeof document !== 'undefined' && !!document.querySelector('[dir="rtl"]:not(span)[class*="app-backdrop"]');
  const from = rtl && layout.from.x ? { x: -layout.from.x } : layout.from;
  const rest = { opacity: 1, scale: 1, x: 0, y: 0 };
  const overlayRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const previouslyFocused = useRef<HTMLElement | null>(null);
  const reactId = useId();
  const isTopLayer = useLayer(isOpen);
  const titleId = `modal-title-${reactId}`;
  const descriptionId = `modal-description-${reactId}`;

  const getFocusable = useCallback(
    () =>
      Array.from(panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []).filter(
        (element) => element.offsetParent !== null || element === document.activeElement
      ),
    []
  );

  // Remember what had focus so it can be restored when the dialog closes.
  useEffect(() => {
    if (!isOpen) return;
    previouslyFocused.current = document.activeElement as HTMLElement | null;
    return () => {
      previouslyFocused.current?.focus?.();
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    openDialogs += 1;
    document.body.style.overflow = 'hidden';
    return () => {
      openDialogs -= 1;
      if (!openDialogs) document.body.style.overflow = 'unset';
    };
  }, [isOpen]);

  // Move focus into the dialog once it has mounted.
  useEffect(() => {
    if (!isOpen) return;
    const frame = requestAnimationFrame(() => {
      const [first] = getFocusable();
      (first ?? panelRef.current)?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [isOpen, getFocusable]);

  // Escape closes; Tab stays inside the dialog.
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      // A popover or row menu opened above the dialog handles its own keys.
      if (!isTopLayer()) return;
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;

      const focusable = getFocusable();
      if (focusable.length === 0) {
        event.preventDefault();
        panelRef.current?.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;

      if (active instanceof Node && !panelRef.current?.contains(active)) {
        // Focus escaped the dialog (browser chrome, stray programmatic focus).
        event.preventDefault();
        first.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && (active === first || active === panelRef.current)) {
        event.preventDefault();
        last.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);
    return () => document.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, onClose, getFocusable, isTopLayer]);

  const handleOverlayClick = (event: React.MouseEvent) => {
    if (event.target === overlayRef.current) onClose();
  };

  return portalToBody(
    <AnimatePresence>
      {isOpen && (
        <div dir={rtl ? 'rtl' : undefined} className={cn('fixed inset-0 z-50 flex', layout.wrap)}>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            ref={overlayRef}
            onClick={handleOverlayClick}
            className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm"
          />
          <motion.div
            initial={{ opacity: 0, ...from }}
            animate={rest}
            exit={{ opacity: 0, ...from }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={description ? descriptionId : undefined}
            tabIndex={-1}
            className={cn(
              'relative flex w-full flex-col overflow-hidden border border-slate-200 bg-white shadow-xl focus:outline-none',
              layout.panel,
              maxWidth ?? SIZES[size]
            )}
          >
            <div className="flex shrink-0 items-start justify-between gap-4 border-b border-slate-100 px-6 py-4">
              <div className="min-w-0">
                <h2 id={titleId} className="text-xl font-bold text-slate-800">
                  {title}
                </h2>
                {description && (
                  <p id={descriptionId} className="mt-1 text-sm text-slate-500">
                    {description}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close dialog"
                className="shrink-0 rounded-full p-2 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 focus:outline-none focus:ring-2 focus:ring-brand-500/50"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-6">{children}</div>
            {footer && (
              <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-slate-100 bg-slate-50/60 px-6 py-4">
                {footer}
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
