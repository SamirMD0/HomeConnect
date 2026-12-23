import React, { useState } from 'react';
import { Button, Modal, Textarea } from '../../components/ui';
import { codeMessage, type IssuedCode } from './accounts';

export const CodeDialog: React.FC<{ issued: IssuedCode; onClose: () => void }> = ({
  issued,
  onClose,
}) => {
  const message = codeMessage(issued);
  const [copy, setCopy] = useState<'idle' | 'done' | 'failed'>('idle');

  const copyMessage = async () => {
    try {
      await navigator.clipboard.writeText(message);
      setCopy('done');
    } catch {
      setCopy('failed');
    }
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="One-time code"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button onClick={copyMessage}>Copy message</Button>
        </>
      }
    >
      <p className="text-center font-mono text-3xl font-bold tracking-widest text-slate-900">
        {issued.code}
      </p>
      <Textarea aria-label="Message to send" readOnly rows={5} value={message} className="mt-4" />
      <p role="status" className="mt-2 text-sm text-slate-700">
        {copy === 'done' && 'Copied.'}
        {copy === 'failed' && 'Could not copy. Select the text above and copy it.'}
      </p>
      <p className="mt-2 text-sm font-medium text-amber-800">
        This code is shown only once. After you close this window it cannot be seen again; you can
        only make a new one.
      </p>
    </Modal>
  );
};
