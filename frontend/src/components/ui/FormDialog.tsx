import React, { useId, useRef, useState } from 'react';
import { Button } from './Button';
import { Modal, type ModalSize } from './Modal';

interface FormDialogProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  /** Saves. A rejection keeps the dialog open with everything typed and shows the reason. */
  onSubmit: () => Promise<unknown> | unknown;
  submitLabel?: string;
  cancelLabel?: string;
  submitDisabled?: boolean;
  size?: ModalSize;
  placement?: 'center' | 'start' | 'end';
  children: React.ReactNode;
}

function reason(error: unknown): string {
  const failure = error as { response?: { data?: { error?: { message?: string } } }; message?: string } | undefined;
  return failure?.response?.data?.error?.message ?? failure?.message ?? 'Could not save';
}

/**
 * A short form in a dialog or drawer: Cancel and Save pinned at the bottom, one
 * save however often it is pressed, and errors that can be corrected in place.
 * The fields keep their own state, so an edit opens populated.
 */
export const FormDialog: React.FC<FormDialogProps> = ({
  isOpen, onClose, title, description, onSubmit, submitLabel = 'Save', cancelLabel = 'Cancel', submitDisabled, size, placement, children,
}) => {
  const formId = `form-${useId()}`;
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [wasOpen, setWasOpen] = useState(isOpen);
  if (wasOpen !== isOpen) {
    setWasOpen(isOpen);
    if (isOpen) setError('');
  }

  const close = () => {
    if (saving.current) return;
    setError('');
    onClose();
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    // React bubbles this through the portal to any form around the dialog.
    event.stopPropagation();
    if (saving.current || submitDisabled) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      await onSubmit();
      saving.current = false;
      close();
    } catch (failure) {
      saving.current = false;
      setError(reason(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={close}
      title={title}
      description={description}
      size={size}
      placement={placement}
      footer={(
        <>
          <Button variant="secondary" onClick={close} disabled={busy}>{cancelLabel}</Button>
          <Button type="submit" form={formId} isLoading={busy} disabled={submitDisabled}>{submitLabel}</Button>
        </>
      )}
    >
      <form id={formId} onSubmit={submit} className="space-y-4">
        {error && <p role="alert" dir="auto" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {children}
      </form>
    </Modal>
  );
};

/** A titled group of fields in two columns; a `wide` FormField spans both. */
export const FormSection: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <fieldset className="min-w-0">
    <legend className="mb-3 text-sm font-semibold text-slate-900">{title}</legend>
    <div className="grid gap-4 sm:grid-cols-2">{children}</div>
  </fieldset>
);
