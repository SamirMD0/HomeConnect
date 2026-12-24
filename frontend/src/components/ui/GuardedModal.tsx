import React, { useEffect, useRef, useState } from 'react';
import { useIsMutating } from '@tanstack/react-query';
import { ConfirmPopup } from './ConfirmPopup';
import { Modal } from './Modal';

type GuardedModalProps = Omit<React.ComponentProps<typeof Modal>, 'footer'> & {
  discardTitle?: string;
  /** A save the query client does not know about is running. */
  busy?: boolean;
  /** The dialog is only hidden for a moment; what was typed is still there. */
  keepsDraft?: boolean;
};

/**
 * A Modal for forms. Escape, the X and a click outside close it at once while
 * nothing was typed or chosen, ask first once something was, and do nothing
 * while a save is running.
 *
 * Typing and picking in fields counts by itself. A button that records a choice
 * carries `data-choice`; one that throws the choices away carries `data-reset-choice`.
 * A button that leaves the form, like Back, carries `data-discards` and asks the same question.
 */
export function GuardedModal({ isOpen, onClose, children, discardTitle = 'Discard what you entered?', busy, keepsDraft, ...modal }: GuardedModalProps) {
  const mutating = useIsMutating() > 0;
  const saving = busy || mutating;
  const dirty = useRef(false);
  const [asking, setAsking] = useState(false);
  // The Back button waiting for the answer; null when it was the dialog itself being closed.
  const leaving = useRef<HTMLElement | null>(null);
  if (!isOpen && asking) setAsking(false);
  useEffect(() => {
    if (!isOpen && !keepsDraft) dirty.current = false;
  }, [isOpen, keepsDraft]);

  const close = () => {
    if (saving) return;
    if (!dirty.current) return onClose();
    leaving.current = null;
    setAsking(true);
  };

  // Stops here, so typing in a dialog opened on top of another marks only the top one.
  const typed = (event: React.SyntheticEvent) => {
    event.stopPropagation();
    dirty.current = true;
  };

  return (
    <>
      <Modal {...modal} isOpen={isOpen} onClose={close}>
        <div
          onInput={typed}
          onChange={typed}
          onClickCapture={(event) => {
            const target = event.target as Element;
            const back = target.closest<HTMLElement>('[data-discards]');
            if (back && (saving || dirty.current)) {
              event.stopPropagation();
              if (saving) return;
              leaving.current = back;
              setAsking(true);
            } else if (target.closest('[data-reset-choice]')) dirty.current = false;
            else if (target.closest('[data-choice]')) dirty.current = true;
          }}
        >
          {children}
        </div>
      </Modal>
      {isOpen && asking && (
        <ConfirmPopup
          title={discardTitle}
          message="What you typed will be lost. Confirm discards it; Cancel keeps editing."
          onCancel={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false);
            dirty.current = false;
            if (leaving.current) leaving.current.click();
            else onClose();
          }}
        />
      )}
    </>
  );
}
