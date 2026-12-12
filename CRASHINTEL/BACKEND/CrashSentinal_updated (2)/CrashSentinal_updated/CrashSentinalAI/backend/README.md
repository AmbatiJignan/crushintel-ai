# CRASHINTEL AI - Backend

Human-in-the-loop accident evidence API (synthetic / public-sample data only).

## Setup (from `backend/`)

```bash
pip install -r requirements.txt
```

Create `.env` in the project root (the folder that contains `backend/`), copying `.env.example`:

```
GEMINI_API_KEY=your-real-key-here
GEMINI_MODEL=gemini-3.5-flash-lite
```

Never commit `.env` or put a real key in `.env.example`. Never zip the project with `.env` inside.

## Run server

```bash
uvicorn app.main:app --reload
```

## Run tests (no network needed)

```bash
pytest
```

## Try FIR extraction live (needs a valid key)

```bash
python -m app.services.document_service data/fir_samples/fir_en_before_braking.txt
python run_fixtures.py
```

Results are cached in `data/cache/` (key = text + prompt version + model). Set `CACHE_ONLY=true` to replay cached results without calling the API.
