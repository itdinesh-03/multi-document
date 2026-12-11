# API reference

Base URL in the local frontend: `http://localhost:5000/api`. The API returns JSON unless an export route is requested. Invalid IDs and request bodies return an error response with a message; upload validation failures are returned as document records with `processingStatus: "failed"`.

## Health and projects

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/health` | Provider, database, and configured upload/analysis limits |
| `POST` | `/projects` | Create a project: `{ "name": "...", "description": "..." }` |
| `GET` | `/projects` | List projects with their public document metadata |
| `GET` | `/projects/:id` | Get a project, its documents, and its analyses |

`POST /projects` returns `201` with `{ "success": true, "project": {...} }`.

## Documents

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/documents/upload` | Upload one or more files |
| `GET` | `/documents/:id` | Get public document metadata and extracted facts |
| `GET` | `/documents/:id/content` | Get extracted text, pages/rows/lines, and facts |
| `DELETE` | `/documents/:id` | Delete a document and analyses that reference it |

Upload uses `multipart/form-data`:

- `projectId`: an existing project UUID.
- `documents`: one or more `.pdf`, `.csv`, or `.txt` files; repeat this field for each file.

Successful requests return `201` with `{ "success": true, "documents": [...] }`. A document record contains its ID, original name, MIME type, size, processing status, facts, and optional error message. Private disk paths and hashes are not included.

## Analysis

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/analysis` | Create and synchronously run an analysis |
| `POST` | `/analyses` | Compatibility alias; maps `prompt` to `instruction` and redirects |
| `GET` | `/analyses` | List analyses |
| `GET` | `/analysis/:id` | Get an analysis and findings |
| `GET` | `/analysis/:id/results` | Get summary, discrepancies, missing information, and findings |
| `GET` | `/analysis/:id/findings` | Get findings |
| `GET` | `/analysis/:id/evidence` | Flatten evidence from all findings |
| `GET` | `/analysis/:id/export?format=json\|md` | Export results as JSON or Markdown |
| `DELETE` | `/analysis/:id` | Delete an analysis and unshared source documents |

Example request:

```json
{
  "projectId": "project-uuid",
  "documentIds": ["document-uuid-1", "document-uuid-2"],
  "instruction": "Compare the company names and addresses.",
  "analysisType": "comparison"
}
```

`analysisType` accepts `comparison`, `summary`, `discrepancy`, or `custom`. The document IDs must be unique, belong to the project, and identify successfully processed documents. The endpoint returns `201` with the generated `analysisId`.

Findings include an ID, type (`discrepancy`, `missing`, `summary`, or `insight`), optional field, severity, description, optional interpretation, and evidence. Evidence includes source document ID/name, extracted value, and optional page/row/line/column location.

## Limits and errors

The active limits are returned by `GET /health`. Defaults are 10 files per upload, 20 documents per analysis, 10 MiB per file, and 50 MiB per request. Uploads and analyses also have per-IP rate limits.

Errors use this shape where handled by the shared error middleware:

```json
{
  "error": {
    "code": "INVALID_ANALYSIS",
    "message": "A human-readable explanation.",
    "details": []
  }
}
```
