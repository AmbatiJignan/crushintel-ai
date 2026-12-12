# CRASHINTEL AI — Frontend

Human-in-the-loop accident evidence workbench built with Next.js (App Router), TypeScript, and Tailwind CSS.

## Setup

From `frontend/`:

```bash
npm install
```

## Environment Variables

Create `frontend/.env.local`:

```bash
NEXT_PUBLIC_API_BASE=http://127.0.0.1:8000
```

- `NEXT_PUBLIC_API_BASE` (default: `http://127.0.0.1:8000`): Base URL for the CRASHINTEL AI FastAPI backend.
- Note: The backend defaults `CORS_ORIGINS` to `http://localhost:3000`. Open the frontend at `http://localhost:3000` (or include your frontend origin in the backend's `CORS_ORIGINS`).

## Run Commands

```bash
# Development server (http://localhost:3000)
npm run dev

# Production build
npm run build
npm run start

# Lint
npm run lint

# Unit & integration tests (Vitest + Testing Library, offline)
npm test
```

## Offline & Recorded Replay

- Fonts (`Space Grotesk`, `Geist`, `Geist Mono`) and icons (`lucide-react`) are bundled locally; no external CDN requests are made at runtime.
- Recorded demo runs are bundled in `public/demo/CASE_02.run.json` and `public/demo/CASE_03.run.json` for client-side Recorded Replay when using the toggle or when the backend is offline.
