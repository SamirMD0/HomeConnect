import { useRef, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { both } from '../report-labels';
import { reportProblem } from './ReportStates';

/**
 * Per-report export. There is deliberately no "export everything" control
 * anywhere in Reports: each report exports itself and nothing else.
 *
 * PDF is produced through the browser's own print dialog ("Save as PDF"), not a
 * client-side PDF library. The reports are bilingual and carry Arabic customer
 * and product names; jsPDF's built-in fonts have no Arabic glyphs and no RTL
 * shaping, so a generated PDF would silently mangle exactly the names a shop
 * owner needs to read. The browser already renders those correctly, so printing
 * is both the safer and the higher-fidelity route — and it adds no dependency.
 *
 * Scoping is structural rather than conditional: a report detail page renders
 * one report, so printing the page prints that report alone.
 */
export function ReportExportActions({ onExportCsv, onPrint, printFailed = false, englishOnly = false }: {
  onExportCsv?: () => Promise<void>;
  /** For a paged report: load every row, then print. */
  onPrint?: () => Promise<void> | void;
  printFailed?: boolean;
  englishOnly?: boolean;
}) {
  const busy = useRef(false);
  const [exporting, setExporting] = useState(false);
  const [problem, setProblem] = useState('');
  const exportCsv = async () => {
    if (!onExportCsv || busy.current) return;
    busy.current = true;
    setExporting(true);
    setProblem('');
    try {
      await onExportCsv();
    } catch (error) {
      setProblem(reportProblem(error, englishOnly).text);
    } finally {
      busy.current = false;
      setExporting(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center justify-end gap-2 print:hidden">
      {onExportCsv && (
        <button
          type="button"
          onClick={() => void exportCsv()}
          disabled={exporting}
          className="inline-flex shrink-0 whitespace-nowrap items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
        >
          <Download className="h-4 w-4" />
          Export CSV
        </button>
      )}
      <button
        type="button"
        onClick={() => void (onPrint ? onPrint() : window.print())}
        title="Opens the print dialog — choose “Save as PDF” as the destination"
        className="inline-flex shrink-0 whitespace-nowrap items-center gap-2 rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700"
      >
        <Printer className="h-4 w-4" />
        Export PDF
      </button>
      {problem && (
        <p role="alert" className="basis-full text-end text-sm text-red-700">
          <span>{both('The CSV file was not created.', 'لم يُنشأ ملف CSV.', englishOnly)}</span> <span>{problem}</span>
        </p>
      )}
      {printFailed && (
        <p role="alert" className="basis-full text-end text-sm text-red-700">
          {both('Could not load every row to print. Try again.', 'تعذّر تحميل كل الأسطر للطباعة. حاول مجدداً.', englishOnly)}
        </p>
      )}
    </div>
  );
}
