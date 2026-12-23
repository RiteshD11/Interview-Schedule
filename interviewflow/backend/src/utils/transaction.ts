import { Prisma } from '@prisma/client';

const DEADLOCK_ERROR_CODES = new Set(['P2034']);

const isTransientDeadlock = (error: unknown): boolean => {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (DEADLOCK_ERROR_CODES.has(error.code)) {
      return true;
    }
  }

  if (error instanceof Error) {
    // MySQL InnoDB deadlock (1213) or serialization conflict message
    return /deadlock found when trying to get lock|1213|40001/i.test(error.message);
  }

  return false;
};

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Executes a transaction callback with bounded retries ONLY for transient
 * database deadlock / write-conflict errors (e.g. Prisma P2034 / MySQL 1213).
 * Never retries business conflicts (HttpError), validation errors, or 404s.
 */
export const runWithDeadlockRetry = async <T>(
  operation: () => Promise<T>,
  maxRetries = 3,
): Promise<T> => {
  let attempt = 0;

  while (true) {
    try {
      return await operation();
    } catch (error) {
      attempt += 1;
      if (attempt > maxRetries || !isTransientDeadlock(error)) {
        throw error;
      }

      // Short jittered backoff before retrying the transaction.
      const delayMs = Math.floor(20 * attempt + Math.random() * 30);
      await sleep(delayMs);
    }
  }
};
