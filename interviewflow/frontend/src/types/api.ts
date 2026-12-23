export type UserRole = 'ADMIN' | 'CANDIDATE';
export type SlotStatus = 'AVAILABLE' | 'BOOKED' | 'CANCELLED';
export type BookingStatus = 'CONFIRMED' | 'CANCELLED' | 'RESCHEDULED';

export interface User {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  createdAt?: string;
  updatedAt?: string;
}

export interface ValidationIssue {
  field: string;
  message: string;
}

export interface ApiSuccessResponse<T = undefined> {
  status: 'success';
  message?: string;
  data?: T;
}

export interface ApiErrorResponse {
  status: 'error';
  message: string;
  errors?: ValidationIssue[];
}

export interface PublicInterviewer {
  id: string;
  name: string;
}

export interface AdminInterviewer {
  id: string;
  name: string;
  email: string;
  createdAt: string;
  updatedAt: string;
  _count?: {
    slots: number;
  };
}

export interface CandidateSlot {
  id: string;
  interviewerId: string;
  startTime: string;
  endTime: string;
  status: SlotStatus;
  interviewer: PublicInterviewer;
}

export interface AdminSlot {
  id: string;
  interviewerId: string;
  startTime: string;
  endTime: string;
  status: SlotStatus;
  createdAt: string;
  updatedAt: string;
  interviewer: {
    id: string;
    name: string;
    email: string;
  };
}

export interface CandidateBooking {
  id: string;
  candidateId: string;
  slotId: string;
  status: BookingStatus;
  createdAt: string;
  updatedAt: string;
  slot: CandidateSlot;
}

export interface AdminDashboardData {
  message: string;
  user: {
    id: string;
    role: UserRole;
  };
}
