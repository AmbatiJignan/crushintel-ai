# CRUSHINTEL — Self-Hosted Docker & Nginx Deployment Guide

This setup packages all three CRUSHINTEL services behind a single Nginx reverse proxy on one origin:

| Route | Container | Service |
| --- | --- | --- |
| `/` | `frontend` (`:3000`) | Next.js 15 Primary Frontend (standalone) |
| `/world/` & `/assets/models/` | `world` (`:80`) | Vite + Three.js 3D CrashWorld & `.glb` assets |
| `/api/` | `backend` (`:8000`) | FastAPI + SQLite + OpenCV + Gemini Vision + FPDF2 |
| `/healthz` | `proxy` (`:80`) | Reverse proxy health endpoint |

## 1. Prerequisites

- Docker Engine + Docker Compose v2 (`docker compose version`)
- A valid `GEMINI_API_KEY` (already read automatically from `CRASHINTEL/BACKEND/CrashSentinal_updated (2)/CrashSentinal_updated/CrashSentinalAI/.env` if present, or set in root `.env`)

## 2. Configure Environment (optional if backend `.env` already has `GEMINI_API_KEY`)

```bash
cp .env.docker.example .env
# Edit .env and set GEMINI_API_KEY and CRUSHINTEL_PORT (default 8080, or 80 on a VPS)
```

## 3. Build and Start the Full Stack

```bash
docker compose up --build -d
```

Check container health:

```bash
docker compose ps
docker compose logs -f proxy backend
```

Open in browser:
- `http://localhost:8080` (or `http://<your-vps-ip>:8080` / `http://<your-vps-ip>` if `CRUSHINTEL_PORT=80`)
- Direct 3D World route: `http://localhost:8080/world/`
- API Docs / Health: `http://localhost:8080/api/cases`

## 4. Persistent Data Volumes

Case records, uploaded photographs, agent run states, cached Gemini responses, and exported PDF reports are stored in named Docker volumes:

- `crushintel_db` -> `/app/storage/crashintel.db`
- `crushintel_originals` -> `/app/originals`
- `crushintel_runs` -> `/app/data/runs`
- `crushintel_reports` -> `/app/data/reports`
- `crushintel_cache` -> `/app/data/cache`

They persist across `docker compose down` and rebuilds. Only `docker compose down -v` removes stored volumes.

## 5. Adding HTTPS on a Cloud VPS (Optional)

Run Caddy or Nginx + Certbot on the host pointing to `127.0.0.1:8080` (keep `CRUSHINTEL_PORT=8080`), or place Cloudflare Proxy in front of your VPS domain. Because all three services share one origin through `proxy`, no CORS or `postMessage` origin rebuild is needed when switching to HTTPS on a custom domain.
