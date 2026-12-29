import React from 'react';

/** Product names kept folded away, so a long list never pushes the page down. */
export const NameList: React.FC<{ names: string[]; title?: string }> = ({ names, title = 'Show names' }) => (
  <details>
    <summary className="cursor-pointer font-semibold underline">{title}</summary>
    <ul className="mt-1 max-h-48 list-disc space-y-0.5 overflow-y-auto ps-5">
      {names.map((name, index) => <li key={`${name}-${index}`} className="user-text" dir="auto">{name}</li>)}
    </ul>
  </details>
);
