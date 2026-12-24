import React, { useRef, useState } from 'react';
import { ConfirmPopup } from '../../../components/ui/ConfirmPopup';
import { Modal } from '../../../components/ui/Modal';
import { CustomerForm } from './CustomerForm';

type FormProps = React.ComponentProps<typeof CustomerForm>;

interface Props extends Pick<FormProps, 'initialData' | 'canManageCreditLimit' | 'isSubmitting'> {
  isOpen: boolean;
  title: string;
  discardTitle: string;
  onClose: () => void;
  /** Call `done` when the save has settled, so a failed one can be tried again. */
  onSave: (data: Parameters<FormProps['onSubmit']>[0], done: () => void) => void;
}

/**
 * The add and edit dialog: one save however fast it is pressed, and no silent
 * loss of what was typed on Cancel, Escape or a click outside.
 */
export function CustomerFormDialog({ isOpen, title, discardTitle, onClose, onSave, ...form }: Props) {
  const saving = useRef(false);
  const dirty = useRef(false);
  const [asking, setAsking] = useState(false);

  const close = () => {
    if (form.isSubmitting) return;
    if (dirty.current) setAsking(true);
    else onClose();
  };

  return (
    <>
      <Modal isOpen={isOpen} onClose={close} title={title} size="lg">
        <CustomerForm
          {...form}
          onDirtyChange={(value) => { dirty.current = value; }}
          onCancel={close}
          onSubmit={(data) => {
            if (saving.current) return;
            saving.current = true;
            onSave(data, () => { saving.current = false; });
          }}
        />
      </Modal>
      {isOpen && asking && (
        <ConfirmPopup
          title={discardTitle}
          message="What you typed will be lost. Confirm discards it; Cancel keeps editing."
          onCancel={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false);
            dirty.current = false;
            onClose();
          }}
        />
      )}
    </>
  );
}
