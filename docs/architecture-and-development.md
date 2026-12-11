# Architecture and development

## Backend request path

`server.ts` loads the workspace `.env`, waits for PostgreSQL initialization, and starts Express. `app.ts` configures Helmet, CORS, JSON parsing, database readiness, routes, and shared error handling.

Backend layers:

- `config/`: validates environment variables and configures PostgreSQL and Multer.
- `routes/`: maps API paths to request handlers.
- `controllers/`: validates HTTP input, coordinates workflows, and formats responses.
- `middleware/`: waits for database/workspace state, applies rate limits, and formats errors.
- `services/`: PostgreSQL repositories, shared in-memory workspace state, extraction, and comparison.
- `ai/`: Gemini provider and structured-output validation.
- `migrations/`: ordered, versioned PostgreSQL schema migrations.

## Processing and persistence

1. Multer stores uploads under generated filenames in a private directory.
2. The upload controller checks extension/MIME pairing, size, UTF-8 text, PDF signature, and duplicate hash.
3. Each document is extracted independently. PDFs retain pages, CSVs retain row/column data, and TXT retains line locations.
4. The comparison service groups extracted facts by normalized field and emits discrepancies or missing-field findings.
5. If Gemini is enabled, extracted fact values and the instruction are sent to Gemini; generated evidence references are resolved against server-side fact IDs.
6. Projects, documents, extracted contents, facts, analyses, findings, and evidence are persisted in PostgreSQL.

The current implementation is synchronous within the HTTP request. Analysis status is stored, but a durable background queue is not configured.

## PostgreSQL and migrations

Set `DATABASE_URL` to a PostgreSQL connection URL whose database name is `multi_document`. The backend connects to the `postgres` maintenance database to create the requested database when missing, so the configured role needs `CREATEDB` permission. On startup it applies unapplied `NNN_*.sql` migrations and records them in `schema_migrations`.

To add a schema change, add a new, ordered SQL migration under `backend/migrations/`; do not edit an already-applied migration. Migrations run in a transaction under a PostgreSQL advisory lock.

### Import data from the previous SQLite version

The one-time importer reads (without deleting or modifying) `DATABASE_PATH`, defaulting to `backend/data/workbench.sqlite`, and imports all existing tables into PostgreSQL:

```bash
cd backend
npm run db:import-sqlite
```

It is safe to rerun: imported IDs are preserved and duplicate rows are skipped.

## Environment variables

| Variable | Default | Description |
|---|---:|---|
| `DATABASE_URL` | Required | PostgreSQL connection URL; use database `multi_document` |
| `PORT` | `5000` | Express listening port |
| `FRONTEND_URL` | `http://localhost:5173` | Allowed CORS origin |
| `UPLOAD_DIR` | `./storage/uploads` | Private upload directory, relative to the backend working directory |
| `MAX_DOCUMENTS` | `10` | Maximum files in one upload request |
| `MAX_ANALYSIS_DOCUMENTS` | `20` | Successfully processed documents allowed per workspace analysis |
| `MAX_FILE_SIZE` | `10485760` | Maximum bytes per file |
| `MAX_REQUEST_SIZE` | `52428800` | Maximum bytes in one upload request |
| `RATE_LIMIT_UPLOAD` | `60` | Upload requests per IP per 15 minutes |
| `RATE_LIMIT_ANALYSIS` | `30` | Analysis requests per IP per 15 minutes |
| `AI_PROVIDER` | `mock` | `mock` or `gemini` |
| `AI_API_KEY` | — | Required for Gemini; remains on the backend |
| `AI_MODEL` | `gemini-2.5-flash` | Gemini model ID |
| `MAX_AI_FACTS` | `500` | Maximum facts passed to Gemini |
| `MAX_AI_CONTEXT_CHARS` | `100000` | Maximum serialized characters passed to Gemini |

The frontend currently targets `http://localhost:5000/api`; if `PORT` changes, update the API base URL in `frontend/src/App.tsx` as well.

## Local development and checks

Start the backend and frontend in separate terminals:

```bash
cd backend
npm install
npm run dev
```

```bash
cd frontend
npm install
npm run dev
```

Checks:

```bash
cd backend
npm test
npm run build
cd ../frontend
npm run build
npm run lint
```

Backend integration tests need PostgreSQL and a role with `CREATEDB` and `DROP DATABASE` privileges. They create and remove a uniquely named test database.

## Security and limitations

- No login, authorization, tenant isolation, or retention scheduler is implemented.
- Upload storage should remain outside the frontend's public directory. Do not expose stored paths.
- Use synthetic/non-confidential files with Gemini; prompts and extracted facts leave the server when Gemini is selected.
- OCR, virus scanning, document preview, and source-text highlighting are not implemented.
- Extraction and field normalization are heuristic; confirm findings against source documents.
