# User guide

## Workspaces

The app loads the most recently updated workspace when it opens. **New workspace** clears the current page state and starts a draft workspace; the backend creates its project record when the first upload or analysis is submitted. The UI does not currently provide a workspace switcher.

The left navigation contains three views:

- **Overview**: document and finding counts, upload list, analysis instruction, and the latest report.
- **Documents**: upload files, check each file's processing status or error, and remove files.
- **Analysis**: edit the instruction, run the analysis, and review the summary, comparisons, and evidence.

## Upload documents

Choose files or drop them into the upload area. Supported formats are PDF, CSV, and UTF-8 TXT. Files are processed independently, so a failed file does not prevent other files in the batch from being processed.

Default limits are 10 files per upload request, 10 MiB per file, 50 MiB total per request, and 20 successfully processed documents per workspace analysis. The current server limit values are shown in the upload area. Duplicate content is detected by SHA-256 within a workspace. Unsupported, duplicate, malformed, empty, or unreadable files appear with a failed status and a reason.

Use the remove button on a file to delete it. Analyses that refer to a removed document are also removed so their evidence cannot reference a missing source.

## Create an analysis

1. Upload at least one successfully processed document.
2. Open **Analysis** and enter an instruction (up to 5,000 characters).
3. Select **Run analysis**.
4. Review the result tabs and select an evidence item to see its document name, location, and extracted value.

The current UI sends all successfully processed documents in the workspace. It uses deterministic comparisons for matching field names; recognizable instruction categories narrow the selected facts, while unrecognized instructions compare all extracted facts.

When `AI_PROVIDER=gemini`, Gemini adds a summary and contextual insights based on extracted facts. The original files are not sent; the instruction and extracted fact values are. With `AI_PROVIDER=mock`, analysis remains offline and deterministic.

## Results and copying

- **Summary** shows the summary finding.
- **Comparison** shows discrepancy and missing-information findings.
- **Discrepancies** filters to differing values.
- **Missing info** filters to fields absent from one or more selected documents.
- **Key values** shows Gemini insights when available.

Each finding displays its type, severity, description, and evidence references. Page, line, and CSV row/column references are shown when available. The evidence panel displays the extracted value and its location; it does not open or preview the original document.

**Copy report** copies the current executive summary and findings as JSON. It uses the Clipboard API with a legacy browser fallback.

## What extraction can and cannot do

- PDF: extracts selectable text and page locations; scanned/image-only PDFs and complex layouts are unsupported.
- CSV: parses headers and rows and records row/column locations.
- TXT: extracts UTF-8 text and line locations.
- PDF/TXT facts are based on simple `Label: value` lines. CSV headers become fact names.
- OCR, document preview, authentication, and multi-user permissions are not implemented.

Verify findings against the original documents; extraction and normalization are heuristic.
