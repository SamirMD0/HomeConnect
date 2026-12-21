import { Languages, LockKeyhole, Mail, Sun } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '../components/shadcn/popover';

export function ShellActions({ rtl, toggle }: { rtl: boolean; toggle: () => void }) {
  return (
    <>
      <Sun className="hidden size-4 text-slate-500 lg:block" role="img" aria-label="Light theme" />
      <button type="button" aria-pressed={rtl} aria-label="Arabic layout / التخطيط العربي"
        title={rtl ? 'English · LTR' : 'العربية · RTL'} onClick={toggle}
        className="flex size-9 items-center justify-center rounded-lg text-slate-600 hover:bg-white">
        <Languages className="size-[18px]" aria-hidden="true" />
      </button>
    </>
  );
}

export function LockedMail() {
  return (
    <button type="button" disabled aria-label="Email, locked" title="Email, locked"
      className="relative grid size-9 place-items-center text-slate-500">
      <Mail className="size-[18px]" aria-hidden="true" />
      <LockKeyhole className="absolute bottom-1 end-1 size-3 rounded-sm bg-white" aria-hidden="true" />
    </button>
  );
}

export function UserAvatar({ name, rtl, onLogout }: { name?: string; rtl?: boolean; onLogout?: () => void }) {
  const trimmed = name?.trim() ?? '';
  const initial = trimmed.charAt(0).toUpperCase() || '?';
  const trigger = (
    <button
      type="button"
      aria-label={trimmed ? `Account: ${trimmed}` : 'Account'}
      title={trimmed || 'Account'}
      className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-600 text-sm font-bold text-white ring-2 ring-brand-100 transition-colors hover:bg-brand-700 focus-visible:outline-none focus-visible:ring-brand-300"
    >
      {initial}
    </button>
  );
  return (
    <Popover>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent align={rtl ? 'start' : 'end'} dir={rtl ? 'rtl' : 'ltr'} className="w-72 space-y-3 p-4 text-sm">
        <p className="truncate font-semibold" dir="auto">{trimmed}</p>
        <details>
          <summary className="cursor-pointer font-medium">{rtl ? 'دليل التنقل' : 'Navigation guide'}</summary>
          <p className="mt-2 text-slate-600">
            {rtl ? 'اضغط Ctrl K للبحث عن صفحة بالعربية أو الإنجليزية. استخدم التخطيطات لتغيير شكل القائمة.' :
              'Press Ctrl K to find a page in English or Arabic. Choose Layouts to change the sidebar or reading direction.'}
          </p>
        </details>
        <details>
          <summary className="cursor-pointer font-medium">{rtl ? 'سجل التغييرات' : 'What’s changed'}</summary>
          <p className="mt-2 text-slate-600">
            {rtl ? 'الزبائن ضمن المبيعات، والمورّدون ضمن المخزون، واستلام البضاعة ضمن المشتريات.' :
              'Find customers under Sales, suppliers under Inventory, and receiving under Purchase.'}
          </p>
        </details>
        {onLogout && (
          <button type="button" onClick={onLogout} className="w-full border-t pt-3 text-start font-medium text-red-600">
            {rtl ? 'تسجيل الخروج' : 'Sign out'}
          </button>
        )}
      </PopoverContent>
    </Popover>
  );
}
