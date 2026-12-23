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

const nodeEnv = process.env.NODE_ENV ?? 'development';
const isProduction = nodeEnv === 'production';

const rawJwtSecret = process.env.JWT_SECRET?.trim() ?? '';

if (isProduction) {
  if (!rawJwtSecret || rawJwtSecret.length < 32) {
    throw new Error('JWT_SECRET must be set and at least 32 characters long in production.');
  }
} else if (!rawJwtSecret) {
  console.warn('[Config] JWT_SECRET is not set. Auth endpoints will fail until it is configured in .env.');
} else if (rawJwtSecret.length < 32) {
  console.warn('[Config] JWT_SECRET is shorter than 32 characters. Use a stronger secret in production.');
}

const getJwtSecret = (): string => {
  const secret = process.env.JWT_SECRET?.trim() ?? rawJwtSecret;
  if (!secret) {
    throw new Error('JWT_SECRET is not configured');
  }
  return secret;
};

export const env = {
  port: parsePort(process.env.PORT, 5000),
  nodeEnv,
  isProduction,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN?.trim() || '15m',
  refreshTokenExpiresIn: process.env.REFRESH_TOKEN_EXPIRES_IN?.trim() || '7d',
  getJwtSecret,
};
