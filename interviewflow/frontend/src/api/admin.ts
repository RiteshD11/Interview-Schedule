import type {
  AdminDashboardData,
  AdminInterviewer,
  AdminSlot,
  SlotStatus,
} from '../types/api';
import { apiRequest } from './client';

export const adminApi = {
  getDashboard: () => apiRequest<AdminDashboardData>('/api/admin/dashboard'),

  listInterviewers: () =>
    apiRequest<{ interviewers: AdminInterviewer[] }>('/api/admin/interviewers'),

  createInterviewer: (payload: { name: string; email: string }) =>
    apiRequest<{ interviewer: AdminInterviewer }>('/api/admin/interviewers', {
      method: 'POST',
      body: payload,
    }),

  updateInterviewer: (id: string, payload: { name?: string; email?: string }) =>
    apiRequest<{ interviewer: AdminInterviewer }>(`/api/admin/interviewers/${id}`, {
      method: 'PATCH',
      body: payload,
    }),

  deleteInterviewer: (id: string) =>
    apiRequest(`/api/admin/interviewers/${id}`, {
      method: 'DELETE',
    }),

  listSlots: (params: { date?: string; interviewerId?: string; status?: SlotStatus | '' } = {}) => {
    const qs = new URLSearchParams();
    if (params.date) qs.set('date', params.date);
    if (params.interviewerId) qs.set('interviewerId', params.interviewerId);
    if (params.status) qs.set('status', params.status);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<{ slots: AdminSlot[] }>(`/api/admin/slots${suffix}`);
  },

  createSlot: (payload: { interviewerId: string; startTime: string; endTime: string }) =>
    apiRequest<{ slot: AdminSlot }>('/api/admin/slots', {
      method: 'POST',
      body: payload,
    }),

  updateSlot: (
    id: string,
    payload: { interviewerId?: string; startTime?: string; endTime?: string; status?: SlotStatus },
  ) =>
    apiRequest<{ slot: AdminSlot }>(`/api/admin/slots/${id}`, {
      method: 'PATCH',
      body: payload,
    }),

  deleteSlot: (id: string) =>
    apiRequest<{ slot?: AdminSlot }>(`/api/admin/slots/${id}`, {
      method: 'DELETE',
    }),
};
