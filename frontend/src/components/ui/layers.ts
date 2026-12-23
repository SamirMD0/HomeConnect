import { useCallback, useEffect, useId } from 'react';

/** Open dialogs, popovers and menus, oldest first: only the newest answers Escape and Tab. */
const layers: string[] = [];

/** Takes a place on top while `open`. The returned check says whether it is still there. */
export function useLayer(open: boolean): () => boolean {
  const id = useId();
  useEffect(() => {
    if (!open) return undefined;
    layers.push(id);
    return () => {
      layers.splice(layers.indexOf(id), 1);
    };
  }, [open, id]);
  return useCallback(() => layers.at(-1) === id, [id]);
}
