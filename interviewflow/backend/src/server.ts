import app from './app';
import { env } from './config/env';

const server = app.listen(env.port, () => {
  console.log(`InterviewFlow API running on port ${env.port} in ${env.nodeEnv} mode`);
});

const shutdown = (signal: string): void => {
  console.log(`Received ${signal}. Shutting down gracefully...`);
  server.close(() => {
    process.exit(0);
  });
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
