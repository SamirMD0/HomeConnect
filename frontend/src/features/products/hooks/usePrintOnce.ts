import { useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { printProblem, printProductLabels, type LabelPageSize } from '../utils/print-labels';

/** One print at a time: a second press while the printer is being asked joins the first. */
export function usePrintOnce(size: LabelPageSize | null) {
  const running = useRef<ReturnType<typeof printProductLabels> | null>(null);
  const [printing, setPrinting] = useState(false);
  const print = () => {
    if (running.current) return running.current;
    setPrinting(true);
    const attempt = printProductLabels(size).then((result) => {
      running.current = null;
      setPrinting(false);
      if (result.error) toast.error(printProblem(result.error));
      return result;
    });
    running.current = attempt;
    return attempt;
  };
  return { print, printing };
}
