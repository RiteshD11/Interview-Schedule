import { useCallback, useEffect, useState } from 'react';
import { candidateApi } from '../api/candidate';
import { ApiError } from '../api/client';
import { Alert } from '../components/Alert';
import { AppHeader } from '../components/AppHeader';
import { StatusBadge } from '../components/StatusBadge';
import type { CandidateBooking, CandidateSlot, User } from '../types/api';
import { formatDateTimeLocal, formatTimeLocal } from '../utils/date';

export default function CandidateDashboardPage() {
  const [profile, setProfile] = useState<User | null>(null);
  const [slots, setSlots] = useState<CandidateSlot[]>([]);
  const [bookings, setBookings] = useState<CandidateBooking[]>([]);
  const [dateFilter, setDateFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Reschedule UI state
  const [reschedulingId, setReschedulingId] = useState<string | null>(null);
  const [selectedNewSlotId, setSelectedNewSlotId] = useState('');

  const loadData = useCallback(async (selectedDate?: string, preserveError = false) => {
    if (!preserveError) {
      setError(null);
    }
    const activeDate = selectedDate !== undefined ? selectedDate : dateFilter;
    try {
      const [profileRes, slotsRes, bookingsRes] = await Promise.all([
        candidateApi.getProfile(),
        candidateApi.getAvailableSlots(activeDate ? { date: activeDate } : {}),
        candidateApi.getBookings(),
      ]);
      if (profileRes.data?.profile) setProfile(profileRes.data.profile);
      setSlots(slotsRes.data?.slots ?? []);
      setBookings(bookingsRes.data?.bookings ?? []);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to load candidate data.');
      }
    } finally {
      setLoading(false);
    }
  }, [dateFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleBook = async (slotId: string) => {
    setError(null);
    setSuccess(null);
    setBusyId(slotId);
    try {
      await candidateApi.createBooking(slotId);
      setSuccess('Interview slot booked successfully.');
      await loadData();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
        if (err.status === 409) {
          await loadData(undefined, true);
        }
      } else {
        setError('Unable to book the selected slot.');
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleCancel = async (bookingId: string) => {
    if (!window.confirm('Are you sure you want to cancel this confirmed interview booking?')) {
      return;
    }
    setError(null);
    setSuccess(null);
    setBusyId(bookingId);
    try {
      await candidateApi.cancelBooking(bookingId);
      setSuccess('Booking cancelled.');
      setReschedulingId(null);
      await loadData();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
        if (err.status === 409) await loadData(undefined, true);
      } else {
        setError('Unable to cancel booking.');
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleReschedule = async (bookingId: string) => {
    if (!selectedNewSlotId) {
      setError('Please select a new available slot to reschedule to.');
      return;
    }
    setError(null);
    setSuccess(null);
    setBusyId(bookingId);
    try {
      await candidateApi.rescheduleBooking(bookingId, selectedNewSlotId);
      setSuccess('Booking rescheduled successfully.');
      setReschedulingId(null);
      setSelectedNewSlotId('');
      await loadData();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
        if (err.status === 409) await loadData(undefined, true);
      } else {
        setError('Unable to reschedule booking.');
      }
    } finally {
      setBusyId(null);
    }
  };

  const activeBooking = bookings.find((b) => b.status === 'CONFIRMED');

  return (
    <div className="min-h-screen bg-slate-50">
      <AppHeader subtitle="Candidate Portal" />

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
        {error && <Alert variant="error">{error}</Alert>}
        {success && <Alert variant="success">{success}</Alert>}

        {/* Profile summary */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h1 className="text-lg font-semibold text-slate-900">Your Profile</h1>
          {loading && !profile ? (
            <p className="mt-2 text-sm text-slate-500">Loading profile...</p>
          ) : profile ? (
            <div className="mt-3 grid gap-4 text-sm sm:grid-cols-3">
              <div>
                <p className="text-slate-500">Name</p>
                <p className="font-medium text-slate-900">{profile.name}</p>
              </div>
              <div>
                <p className="text-slate-500">Email</p>
                <p className="font-medium text-slate-900">{profile.email}</p>
              </div>
              <div>
                <p className="text-slate-500">Active Booking</p>
                <p className="font-medium text-slate-900">
                  {activeBooking
                    ? `${formatDateTimeLocal(activeBooking.slot.startTime)} (${activeBooking.slot.interviewer.name})`
                    : 'None'}
                </p>
              </div>
            </div>
          ) : null}
        </section>

        {/* Available slots */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Available Interview Slots</h2>
              <p className="text-xs text-slate-500">Times are displayed in your local timezone.</p>
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor="candidate-date-filter" className="text-sm text-slate-600">
                UTC Date
              </label>
              <input
                id="candidate-date-filter"
                type="date"
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900"
              />
              {dateFilter && (
                <button
                  type="button"
                  onClick={() => setDateFilter('')}
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          {loading ? (
            <p className="mt-4 text-sm text-slate-500">Loading available slots...</p>
          ) : slots.length === 0 ? (
            <p className="mt-4 rounded-lg border border-dashed border-slate-200 p-6 text-center text-sm text-slate-500">
              No available interview slots found for the selected criteria.
            </p>
          ) : (
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {slots.map((slot) => (
                <article
                  key={slot.id}
                  className="flex flex-col justify-between rounded-lg border border-slate-200 p-4"
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-slate-900">{slot.interviewer.name}</p>
                      <StatusBadge status={slot.status} />
                    </div>
                    <p className="text-sm text-slate-700">{formatDateTimeLocal(slot.startTime)}</p>
                    <p className="text-xs text-slate-500">
                      Ends at {formatTimeLocal(slot.endTime)}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busyId === slot.id || Boolean(activeBooking)}
                    onClick={() => void handleBook(slot.id)}
                    className="mt-4 w-full rounded-lg bg-indigo-600 px-3 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {busyId === slot.id ? 'Booking...' : activeBooking ? 'Active booking exists' : 'Book slot'}
                  </button>
                </article>
              ))}
            </div>
          )}
        </section>

        {/* Bookings & history */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-semibold text-slate-900">Your Bookings</h2>
          {loading ? (
            <p className="mt-4 text-sm text-slate-500">Loading bookings...</p>
          ) : bookings.length === 0 ? (
            <p className="mt-4 rounded-lg border border-dashed border-slate-200 p-6 text-center text-sm text-slate-500">
              You have no interview bookings yet.
            </p>
          ) : (
            <div className="mt-4 space-y-3">
              {bookings.map((booking) => (
                <div
                  key={booking.id}
                  className="rounded-lg border border-slate-200 p-4"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-semibold text-slate-900">
                          {booking.slot.interviewer.name}
                        </p>
                        <StatusBadge status={booking.status} />
                      </div>
                      <p className="text-sm text-slate-700">
                        {formatDateTimeLocal(booking.slot.startTime)} –{' '}
                        {formatTimeLocal(booking.slot.endTime)}
                      </p>
                    </div>

                    {booking.status === 'CONFIRMED' && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={busyId === booking.id}
                          onClick={() => {
                            setReschedulingId(reschedulingId === booking.id ? null : booking.id);
                            setSelectedNewSlotId('');
                          }}
                          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        >
                          {reschedulingId === booking.id ? 'Close' : 'Reschedule'}
                        </button>
                        <button
                          type="button"
                          disabled={busyId === booking.id}
                          onClick={() => void handleCancel(booking.id)}
                          className="rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-100 disabled:opacity-50"
                        >
                          {busyId === booking.id ? 'Cancelling...' : 'Cancel'}
                        </button>
                      </div>
                    )}
                  </div>

                  {reschedulingId === booking.id && (
                    <div className="mt-4 flex flex-col gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:items-center">
                      <label htmlFor={`reschedule-select-${booking.id}`} className="sr-only">
                        Select new interview slot
                      </label>
                      <select
                        id={`reschedule-select-${booking.id}`}
                        value={selectedNewSlotId}
                        onChange={(e) => setSelectedNewSlotId(e.target.value)}
                        className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                      >
                        <option value="">Choose a new available slot...</option>
                        {slots
                          .filter((s) => s.id !== booking.slotId)
                          .map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.interviewer.name} — {formatDateTimeLocal(s.startTime)}
                            </option>
                          ))}
                      </select>
                      <button
                        type="button"
                        disabled={busyId === booking.id || !selectedNewSlotId}
                        onClick={() => void handleReschedule(booking.id)}
                        className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                      >
                        {busyId === booking.id ? 'Saving...' : 'Confirm reschedule'}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
