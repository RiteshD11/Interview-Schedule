import path from 'path';
import dotenv from 'dotenv';

// Load backend/.env first, then fall back to the repository root .env if present.
dotenv.config();
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

const parsePort = (value: string | undefined, fallback: number): number => {
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  if (Number.isNaN(parsed) || parsed <= 0 || parsed > 65535) {
    return fallback;
  }

  return parsed;
};

export const env = {
  port: parsePort(process.env.PORT, 5000),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  isProduction: process.env.NODE_ENV === 'production',
};
