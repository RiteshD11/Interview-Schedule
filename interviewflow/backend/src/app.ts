import path from 'node:path';
import cors from 'cors';
import express, { Application } from 'express';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import YAML from 'yamljs';
import { errorHandler, notFoundHandler } from './middleware/error.middleware';
import adminRoutes from './routes/admin.routes';
import authRoutes from './routes/auth.routes';
import candidateRoutes from './routes/candidate.routes';
import healthRoutes from './routes/health.routes';

const openApiSpec = YAML.load(path.resolve(__dirname, '../../docs/openapi.yaml'));

const app: Application = express();

// Security headers
app.use(helmet());

// Cross-Origin Resource Sharing
app.use(
  cors({
    origin: true,
    credentials: true,
  }),
);

// Parse incoming JSON request bodies
app.use(express.json());

// API Documentation (Swagger UI)
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));

// Routes
app.use('/health', healthRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/candidate', candidateRoutes);

// 404 and centralized error handling
app.use(notFoundHandler);
app.use(errorHandler);

export default app;
