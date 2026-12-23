# InterviewFlow

InterviewFlow is a modular, production-minded interview scheduling and booking platform built for a backend engineering assessment.

## Technology Stack

- **Backend API:** Node.js, TypeScript, Express.js
- **Security & Middleware:** Helmet, CORS, dotenv
- **Database (Planned):** MySQL with Prisma ORM
- **Frontend (Planned):** React + Vite
- **Waitlist Service (Planned):** Python + FastAPI

## Folder Structure

```text
interviewflow/
├── backend/
│   └── src/
│       ├── config/        # Environment and app configuration
│       ├── middleware/    # Express middleware (error handling, etc.)
│       ├── routes/        # API route definitions
│       ├── controllers/   # Request handlers (upcoming phases)
│       ├── services/      # Business logic (upcoming phases)
│       ├── utils/         # Shared helpers (upcoming phases)
│       ├── app.ts         # Express app setup
│       └── server.ts      # Server entry point
├── waitlist-service/      # Python FastAPI service (upcoming phase)
├── frontend/              # React + Vite application (upcoming phase)
├── docs/                  # Project documentation
├── .gitignore
├── .env.example
└── README.md
```

## Installation

1. Navigate to the backend directory:

   ```bash
   cd backend
   ```

2. Install dependencies:

   ```bash
   npm install
   ```

3. Configure environment variables (optional for development; defaults to `PORT=5000` and `NODE_ENV=development`):

   Copy `.env.example` from the project root to `backend/.env` (or to the project root `.env`) and adjust values as needed.

## Running in Development

From the `backend/` directory:

```bash
npm run dev
```

### Build and Start (Production)

```bash
npm run build
npm start
```

## Health Endpoint

Check that the API is running:

```bash
GET http://localhost:5000/health
```

Example using `curl`:

```bash
curl http://localhost:5000/health
```

Expected response (`200 OK`):

```json
{
  "status": "success",
  "message": "InterviewFlow API is running"
}
```
