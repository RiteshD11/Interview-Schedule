import type { BookingStatus, SlotStatus } from '../types/api';

type StatusValue = BookingStatus | SlotStatus;

const statusStyles: Record<StatusValue, string> = {
  AVAILABLE: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  CONFIRMED: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  BOOKED: 'bg-amber-50 text-amber-800 border-amber-200',
  CANCELLED: 'bg-slate-100 text-slate-600 border-slate-200',
  RESCHEDULED: 'bg-sky-50 text-sky-700 border-sky-200',
};

export function StatusBadge({ status }: { status: StatusValue }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${statusStyles[status]}`}
    >
      {status}
    </span>
  );
}
