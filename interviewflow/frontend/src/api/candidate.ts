import type { CandidateBooking, CandidateSlot, User } from '../types/api';
import { apiRequest } from './client';

export const candidateApi = {
  getProfile: () => apiRequest<{ profile: User }>('/api/candidate/profile'),

  getAvailableSlots: (params: { date?: string; interviewerId?: string } = {}) => {
    const qs = new URLSearchParams();
    if (params.date) qs.set('date', params.date);
    if (params.interviewerId) qs.set('interviewerId', params.interviewerId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<{ slots: CandidateSlot[] }>(`/api/candidate/slots${suffix}`);
  },

  getBookings: () => apiRequest<{ bookings: CandidateBooking[] }>('/api/candidate/bookings'),

  createBooking: (slotId: string) =>
    apiRequest<{ booking: CandidateBooking }>('/api/candidate/bookings', {
      method: 'POST',
      body: { slotId },
    }),

  cancelBooking: (bookingId: string) =>
    apiRequest<{ booking: CandidateBooking }>(`/api/candidate/bookings/${bookingId}/cancel`, {
      method: 'POST',
    }),

  rescheduleBooking: (bookingId: string, newSlotId: string) =>
    apiRequest<{ booking: CandidateBooking }>(`/api/candidate/bookings/${bookingId}/reschedule`, {
      method: 'POST',
      body: { newSlotId },
    }),
};
