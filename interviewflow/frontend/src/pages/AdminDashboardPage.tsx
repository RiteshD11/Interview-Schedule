import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { adminApi } from '../api/admin';
import { ApiError } from '../api/client';
import { Alert } from '../components/Alert';
import { AppHeader } from '../components/AppHeader';
import { StatusBadge } from '../components/StatusBadge';
import type { AdminInterviewer, AdminSlot, SlotStatus } from '../types/api';
import {
  formatDateTimeLocal,
  formatTimeLocal,
  localInputToUtcIso,
  utcIsoToLocalInput,
} from '../utils/date';

export default function AdminDashboardPage() {
  const [interviewers, setInterviewers] = useState<AdminInterviewer[]>([]);
  const [slots, setSlots] = useState<AdminSlot[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Interviewer form state
  const [editingInterviewerId, setEditingInterviewerId] = useState<string | null>(null);
  const [interviewerName, setInterviewerName] = useState('');
  const [interviewerEmail, setInterviewerEmail] = useState('');
  const [savingInterviewer, setSavingInterviewer] = useState(false);

  // Slot filters
  const [filterDate, setFilterDate] = useState('');
  const [filterInterviewerId, setFilterInterviewerId] = useState('');
  const [filterStatus, setFilterStatus] = useState<SlotStatus | ''>('');

  // Slot form state
  const [editingSlotId, setEditingSlotId] = useState<string | null>(null);
  const [slotInterviewerId, setSlotInterviewerId] = useState('');
  const [slotStart, setSlotStart] = useState('');
  const [slotEnd, setSlotEnd] = useState('');
  const [slotStatus, setSlotStatus] = useState<SlotStatus>('AVAILABLE');
  const [savingSlot, setSavingSlot] = useState(false);

  const loadData = useCallback(async () => {
    setError(null);
    try {
      const [, intRes, slotsRes] = await Promise.all([
        adminApi.getDashboard(),
        adminApi.listInterviewers(),
        adminApi.listSlots({
          date: filterDate || undefined,
          interviewerId: filterInterviewerId || undefined,
          status: filterStatus || undefined,
        }),
      ]);
      setInterviewers(intRes.data?.interviewers ?? []);
      setSlots(slotsRes.data?.slots ?? []);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load admin dashboard data.');
    } finally {
      setLoading(false);
    }
  }, [filterDate, filterInterviewerId, filterStatus]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const resetInterviewerForm = () => {
    setEditingInterviewerId(null);
    setInterviewerName('');
    setInterviewerEmail('');
  };

  const handleInterviewerSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (interviewerName.trim().length < 2) {
      setError('Interviewer name must be at least 2 characters.');
      return;
    }
    if (!interviewerEmail.trim()) {
      setError('Interviewer email is required.');
      return;
    }

    setSavingInterviewer(true);
    try {
      if (editingInterviewerId) {
        await adminApi.updateInterviewer(editingInterviewerId, {
          name: interviewerName.trim(),
          email: interviewerEmail.trim(),
        });
        setSuccess('Interviewer updated.');
      } else {
        await adminApi.createInterviewer({
          name: interviewerName.trim(),
          email: interviewerEmail.trim(),
        });
        setSuccess('Interviewer created.');
      }
      resetInterviewerForm();
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save interviewer.');
    } finally {
      setSavingInterviewer(false);
    }
  };

  const handleDeleteInterviewer = async (id: string) => {
    if (!window.confirm('Delete this interviewer? Interviewers with slot history cannot be deleted.')) {
      return;
    }
    setError(null);
    setSuccess(null);
    try {
      await adminApi.deleteInterviewer(id);
      setSuccess('Interviewer deleted.');
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to delete interviewer.');
    }
  };

  const resetSlotForm = () => {
    setEditingSlotId(null);
    setSlotInterviewerId('');
    setSlotStart('');
    setSlotEnd('');
    setSlotStatus('AVAILABLE');
  };

  const handleSlotSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (!slotInterviewerId) {
      setError('Please select an interviewer for the slot.');
      return;
    }

    const startTime = localInputToUtcIso(slotStart);
    const endTime = localInputToUtcIso(slotEnd);
    if (!startTime || !endTime) {
      setError('Please provide valid start and end times.');
      return;
    }
    if (new Date(endTime).getTime() <= new Date(startTime).getTime()) {
      setError('End time must be after start time.');
      return;
    }

    setSavingSlot(true);
    try {
      if (editingSlotId) {
        await adminApi.updateSlot(editingSlotId, {
          interviewerId: slotInterviewerId,
          startTime,
          endTime,
          status: slotStatus,
        });
        setSuccess('Interview slot updated.');
      } else {
        await adminApi.createSlot({
          interviewerId: slotInterviewerId,
          startTime,
          endTime,
        });
        setSuccess('Interview slot created.');
      }
      resetSlotForm();
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save interview slot.');
    } finally {
      setSavingSlot(false);
    }
  };

  const handleDeleteSlot = async (id: string) => {
    if (!window.confirm('Delete this slot? Slots with historical bookings will be cancelled instead.')) {
      return;
    }
    setError(null);
    setSuccess(null);
    try {
      const res = await adminApi.deleteSlot(id);
      setSuccess(res.message || 'Slot updated.');
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to delete slot.');
    }
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <AppHeader subtitle="Admin Portal" />

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
        {error && <Alert variant="error">{error}</Alert>}
        {success && <Alert variant="success">{success}</Alert>}

        {/* Interviewers Section */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h1 className="text-lg font-semibold text-slate-900">Interviewers</h1>

          <form
            onSubmit={handleInterviewerSubmit}
            className="mt-4 grid gap-3 sm:grid-cols-4"
            noValidate
          >
            <div>
              <label htmlFor="interviewer-name" className="block text-xs font-medium text-slate-600">
                Name
              </label>
              <input
                id="interviewer-name"
                type="text"
                value={interviewerName}
                onChange={(e) => setInterviewerName(e.target.value)}
                placeholder="Jane Doe"
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="interviewer-email" className="block text-xs font-medium text-slate-600">
                Email
              </label>
              <input
                id="interviewer-email"
                type="email"
                value={interviewerEmail}
                onChange={(e) => setInterviewerEmail(e.target.value)}
                placeholder="jane@example.com"
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex items-end gap-2 sm:col-span-2">
              <button
                type="submit"
                disabled={savingInterviewer}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                {savingInterviewer
                  ? 'Saving...'
                  : editingInterviewerId
                    ? 'Update interviewer'
                    : 'Add interviewer'}
              </button>
              {editingInterviewerId && (
                <button
                  type="button"
                  onClick={resetInterviewerForm}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel edit
                </button>
              )}
            </div>
          </form>

          {loading ? (
            <p className="mt-4 text-sm text-slate-500">Loading interviewers...</p>
          ) : interviewers.length === 0 ? (
            <p className="mt-4 text-sm text-slate-500">No interviewers yet.</p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-sm">
                <thead className="bg-slate-50 text-left text-xs font-medium uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">Name</th>
                    <th className="px-4 py-2.5">Email</th>
                    <th className="px-4 py-2.5">Slots</th>
                    <th className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {interviewers.map((person) => (
                    <tr key={person.id}>
                      <td className="px-4 py-3 font-medium text-slate-900">{person.name}</td>
                      <td className="px-4 py-3 text-slate-600">{person.email}</td>
                      <td className="px-4 py-3 text-slate-600">{person._count?.slots ?? 0}</td>
                      <td className="px-4 py-3 text-right space-x-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingInterviewerId(person.id);
                            setInterviewerName(person.name);
                            setInterviewerEmail(person.email);
                          }}
                          className="text-xs font-medium text-indigo-600 hover:text-indigo-500"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteInterviewer(person.id)}
                          className="text-xs font-medium text-red-600 hover:text-red-500"
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Slots Section */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Interview Slots</h2>
              <p className="text-xs text-slate-500">
                Create and manage interviewer availability. Inputs use your local timezone and are stored in UTC.
              </p>
            </div>
          </div>

          {/* Slot create/edit form */}
          <form onSubmit={handleSlotSubmit} className="mt-4 grid gap-3 sm:grid-cols-5" noValidate>
            <div>
              <label htmlFor="slot-interviewer" className="block text-xs font-medium text-slate-600">
                Interviewer
              </label>
              <select
                id="slot-interviewer"
                value={slotInterviewerId}
                onChange={(e) => setSlotInterviewerId(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="">Select...</option>
                {interviewers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="slot-start" className="block text-xs font-medium text-slate-600">
                Start time
              </label>
              <input
                id="slot-start"
                type="datetime-local"
                value={slotStart}
                onChange={(e) => setSlotStart(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="slot-end" className="block text-xs font-medium text-slate-600">
                End time
              </label>
              <input
                id="slot-end"
                type="datetime-local"
                value={slotEnd}
                onChange={(e) => setSlotEnd(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            {editingSlotId && (
              <div>
                <label htmlFor="slot-status" className="block text-xs font-medium text-slate-600">
                  Status
                </label>
                <select
                  id="slot-status"
                  value={slotStatus}
                  onChange={(e) => setSlotStatus(e.target.value as SlotStatus)}
                  className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="AVAILABLE">AVAILABLE</option>
                  <option value="BOOKED">BOOKED</option>
                  <option value="CANCELLED">CANCELLED</option>
                </select>
              </div>
            )}
            <div className="flex items-end gap-2">
              <button
                type="submit"
                disabled={savingSlot}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                {savingSlot ? 'Saving...' : editingSlotId ? 'Update slot' : 'Create slot'}
              </button>
              {editingSlotId && (
                <button
                  type="button"
                  onClick={resetSlotForm}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
              )}
            </div>
          </form>

          {/* Filters */}
          <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4">
            <div className="flex items-center gap-1.5">
              <label htmlFor="filter-date" className="text-xs font-medium text-slate-600">
                UTC Date
              </label>
              <input
                id="filter-date"
                type="date"
                value={filterDate}
                onChange={(e) => setFilterDate(e.target.value)}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div className="flex items-center gap-1.5">
              <label htmlFor="filter-interviewer" className="text-xs font-medium text-slate-600">
                Interviewer
              </label>
              <select
                id="filter-interviewer"
                value={filterInterviewerId}
                onChange={(e) => setFilterInterviewerId(e.target.value)}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              >
                <option value="">All</option>
                {interviewers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-1.5">
              <label htmlFor="filter-status" className="text-xs font-medium text-slate-600">
                Status
              </label>
              <select
                id="filter-status"
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value as SlotStatus | '')}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              >
                <option value="">All</option>
                <option value="AVAILABLE">AVAILABLE</option>
                <option value="BOOKED">BOOKED</option>
                <option value="CANCELLED">CANCELLED</option>
              </select>
            </div>
          </div>

          {loading ? (
            <p className="mt-4 text-sm text-slate-500">Loading slots...</p>
          ) : slots.length === 0 ? (
            <p className="mt-4 text-sm text-slate-500">No slots match the selected filters.</p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-sm">
                <thead className="bg-slate-50 text-left text-xs font-medium uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">Interviewer</th>
                    <th className="px-4 py-2.5">Start</th>
                    <th className="px-4 py-2.5">End</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {slots.map((slot) => (
                    <tr key={slot.id}>
                      <td className="px-4 py-3 font-medium text-slate-900">
                        {slot.interviewer.name}
                      </td>
                      <td className="px-4 py-3 text-slate-700">
                        {formatDateTimeLocal(slot.startTime)}
                      </td>
                      <td className="px-4 py-3 text-slate-700">
                        {formatTimeLocal(slot.endTime)}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={slot.status} />
                      </td>
                      <td className="px-4 py-3 text-right space-x-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingSlotId(slot.id);
                            setSlotInterviewerId(slot.interviewerId);
                            setSlotStart(utcIsoToLocalInput(slot.startTime));
                            setSlotEnd(utcIsoToLocalInput(slot.endTime));
                            setSlotStatus(slot.status);
                          }}
                          className="text-xs font-medium text-indigo-600 hover:text-indigo-500"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteSlot(slot.id)}
                          className="text-xs font-medium text-red-600 hover:text-red-500"
                        >
                          Delete / Cancel
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
