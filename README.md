# Multi-Document Intelligence Workbench

A React and Node.js/TypeScript application for uploading PDF, CSV, and TXT documents, extracting facts independently, comparing them, and returning findings with document and page/row/line evidence.

## Architecture

- `frontend/`: React + TypeScript upload, prompt, status, findings, and copy-report UI.
- `backend/`: Express + TypeScript API, modular document extraction, Gemini/mock analysis, and PostgreSQL persistence.
- `backend/migrations/`: versioned SQL migrations for projects, documents, extracted content, facts, analyses, findings, and evidence.
- `storage/uploads/`: private files saved under generated names; original names are metadata only.

Backend code follows a feature/layer structure: `app.ts` wires middleware and API routes, `config/` validates environment and initializes PostgreSQL/upload settings, `routes/` maps URLs to handlers, `controllers/` handles HTTP requests, and `services/` owns persistence and shared workbench state. Shared error handling and rate limits live in `middleware/`.

The analysis path keeps documents separate: each accepted document is parsed individually, facts retain source locations, and deterministic comparison runs over selected documents. Gemini enriches deterministic findings with a structured summary and evidence-linked insights. The mock provider does not send facts or prompts to an external service.

Detailed guides for using the UI, API endpoints, backend architecture, configuration, and database migrations are in [`docs/`](./docs/README.md).

## Run locally

Requires Node.js 20+ and PostgreSQL. Set `DATABASE_URL` to a PostgreSQL connection URL whose database is `multi_document`; the configured role needs permission to create the database if it does not exist.

```bash
cp -n .env.example .env
cd backend
npm install
npm run dev
```

In another terminal:

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`. On startup, the backend creates the configured PostgreSQL database when missing and applies pending migrations from `backend/migrations/`. Configuration is read from the workspace-root `.env` when starting the backend from its directory. Set `DATABASE_URL` and `UPLOAD_DIR` to change the database and upload locations. `MAX_DOCUMENTS` limits files in a single upload request; `MAX_ANALYSIS_DOCUMENTS` limits processed documents in a workspace and in one analysis. The optional SQLite importer is safe to rerun and keeps the original SQLite file unchanged.

To preserve data from an existing SQLite installation, run `cd backend && npm run db:import-sqlite` once before starting the server. It imports the configured `DATABASE_PATH` (or `backend/data/workbench.sqlite` by default) into PostgreSQL.

## Completed functionality

- Create and reload a persistent workspace.
- Multi-file upload with a configurable per-request file count, per-file and total-request size limits, generated private filenames, SHA-256 duplicate detection, extension/MIME checks, and PDF signature validation. The default allows 10 files per upload and up to 20 processed documents per analysis/workspace.
- PDF text extraction with page references, CSV row/column extraction, and TXT line extraction.
- Independent facts and source evidence persisted in PostgreSQL.
- User instructions select relevant fields where recognizable; deterministic discrepancy/missing-field comparison is supplemented by structured Gemini summaries and contextual insights.
- Results clearly separate extracted values from deterministic interpretation and can be copied as JSON.
- Invalid, unsupported, duplicate, empty, unreadable, or malformed documents return a failure status/message without stopping other files in the batch.
- Synthetic documents are in `sample-documents/`.

## Assumptions

- The demo is single-user and does not implement login or per-user authorization.
- With Gemini selected, the analysis instruction and extracted fact values (not original files) are sent to Google's Gemini API. Use only synthetic or otherwise non-confidential data, and confirm the applicable provider terms before use.
- Supported formats are text-based PDF, CSV, and UTF-8 TXT. Image OCR is not included.
- Facts in PDF/TXT are extracted from simple `Label: value` lines; CSV columns are treated as fact names.
- `AI_PROVIDER=gemini` uses the Google GenAI SDK with `AI_API_KEY` and `AI_MODEL`; set `AI_PROVIDER=mock` for deterministic, offline analysis.
- Exact numeric/text comparison and currency-like “lakh” normalization remain deterministic; Gemini adds contextual summaries/insights and does not replace exact comparison results.
- If an instruction names recognizable categories (such as revenue or address), output is narrowed to those fields. Unrecognized instructions compare all extracted fields.

## Known limitations

- Scanned/image-only PDFs, encrypted PDFs, tables with complex layouts, and OCR are unsupported.
- Gemini calls require a valid API key, supported model, network access, and available quota. Errors are returned explicitly; the application does not silently fall back to mock mode.
- PDF and text files are read into memory, bounded by configurable file-size limits; large-document chunking/queueing is not implemented.
- Gemini fact input is bounded by `MAX_AI_FACTS` and `MAX_AI_CONTEXT_CHARS`; exceeding either limit returns an error rather than silently truncating evidence.
- Field extraction and normalization are heuristic and may miss facts or compare unlike periods/units incorrectly. Findings require human verification.
- The in-process analysis queue is not durable across restarts; PostgreSQL persistence itself supports concurrent clients.
- The UI displays evidence references but does not render a document preview or jump to its source.
- No authentication, access control, retention scheduler, malware scanner, or encryption-at-rest is configured.

## Security considerations

- Uploads are stored outside the frontend's public directory with randomized names and are not exposed as static files.
- The API validates request shape, file count/size, total request bytes, extension/MIME pairing, PDF magic bytes, and text encoding; uploaded contents are treated as untrusted data.
- Original file paths and hashes are not included in public document metadata responses. Gemini credentials remain in the backend environment and are never returned to the frontend.
- Use a private storage volume, strict filesystem permissions, authentication/authorization, rate limits, malware scanning, encryption, and explicit retention/deletion policies before production use.
- Configure CORS and upload limits for the deployment environment. Never put secrets in source control.

## Tests and checks

```bash
cd backend
npm test
npm run build
cd ../frontend
npm run build
```

Automated tests cover comparison, extraction provenance, structured Gemini output validation, and rejection of model-generated evidence references that do not map to extracted facts.
The backend integration tests require PostgreSQL and a role with `CREATEDB`/`DROP DATABASE` privileges; they create and remove a uniquely named test database.

## Productionisation

Add authentication and ownership checks, a managed relational database, schema migrations, object storage, background workers with bounded page/chunk processing, an OCR option, audit logs, monitoring, rate limits, retention controls, and source preview/export.

## AI tool and implementation decisions

- AI development tool used for this implementation: GitHub Copilot SDK in VS Code.
- Decisions made in this implementation: PostgreSQL stores relational project, document, fact, analysis, finding, and evidence data; extraction is split by format; exact comparisons remain deterministic; Gemini adds contextual insights while validating generated evidence against extracted facts.
- Candidate/maintainer should review the changes and accurately describe their own contributions and any decisions they personally made before submitting.
