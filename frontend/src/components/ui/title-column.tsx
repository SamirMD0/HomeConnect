import type { ReactNode } from 'react';
import type { Column } from './Table';

/** Above this many characters a title no longer fits a column in two lines. */
export const LONG_TITLE = 32;
export const isLongTitle = (text: string | null | undefined) => (text ?? '').trim().length > LONG_TITLE;

/**
 * The column that names the row. A long name is not squeezed into the column:
 * `Table` gives it the full width of the row, with the note and the other
 * columns on the line under it. Short names stay on the same line.
 */
export function titleColumn<T>({ header, className, wrap, text, name, note }: {
  header: string;
  className?: string;
  /** Classes around the name and note when they share the column. */
  wrap?: string;
  text: (item: T) => string | null | undefined;
  name: (item: T) => ReactNode;
  /** Model, phone and the like; stays in the column under a long name. */
  note?: (item: T) => ReactNode;
}): Column<T> {
  return {
    header,
    className,
    accessor: (item) => <div className={wrap}>{name(item)}{note?.(item)}</div>,
    longTitle: { applies: (item) => isLongTitle(text(item)), name, note },
  };
}
