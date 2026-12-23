import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma';
import { HttpError } from '../utils/httpError';
import {
  CreateInterviewerInput,
  UpdateInterviewerInput,
} from '../validation/interviewer.validation';

const interviewerSelect = {
  id: true,
  name: true,
  email: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.InterviewerSelect;

export const createInterviewer = async (input: CreateInterviewerInput) => {
  try {
    return await prisma.interviewer.create({
      data: {
        name: input.name,
        email: input.email,
      },
      select: interviewerSelect,
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new HttpError(409, 'An interviewer with this email already exists');
    }
    throw error;
  }
};

export const listInterviewers = async () => {
  return prisma.interviewer.findMany({
    select: {
      ...interviewerSelect,
      _count: {
        select: { slots: true },
      },
    },
    orderBy: { createdAt: 'desc' },
  });
};

export const getInterviewerById = async (id: string) => {
  const interviewer = await prisma.interviewer.findUnique({
    where: { id },
    select: {
      ...interviewerSelect,
      _count: {
        select: { slots: true },
      },
    },
  });

  if (!interviewer) {
    throw new HttpError(404, 'Interviewer not found');
  }

  return interviewer;
};

export const updateInterviewer = async (id: string, input: UpdateInterviewerInput) => {
  const existing = await prisma.interviewer.findUnique({
    where: { id },
    select: { id: true },
  });

  if (!existing) {
    throw new HttpError(404, 'Interviewer not found');
  }

  try {
    return await prisma.interviewer.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.email !== undefined ? { email: input.email } : {}),
      },
      select: interviewerSelect,
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new HttpError(409, 'An interviewer with this email already exists');
    }
    throw error;
  }
};

export const deleteInterviewer = async (id: string) => {
  const existing = await prisma.interviewer.findUnique({
    where: { id },
    select: {
      id: true,
      _count: { select: { slots: true } },
    },
  });

  if (!existing) {
    throw new HttpError(404, 'Interviewer not found');
  }

  if (existing._count.slots > 0) {
    throw new HttpError(
      409,
      'Cannot delete interviewer with existing interview slot history',
    );
  }

  try {
    await prisma.interviewer.delete({ where: { id } });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
      throw new HttpError(
        409,
        'Cannot delete interviewer with existing interview slot history',
      );
    }
    throw error;
  }
};
