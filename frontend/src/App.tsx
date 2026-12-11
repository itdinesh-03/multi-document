import { useEffect, useState } from "react";
import type { ChangeEvent, DragEvent } from "react";
import "./App.css";

type DocumentInfo = {
  id: string;
  originalName: string;
  fileSize: number;
  processingStatus: string;
  errorMessage?: string;
};
type SourceLocation = {
  page?: number;
  row?: number;
  line?: number;
  column?: string;
};
type Finding = {
  id: string;
  type: "discrepancy" | "missing" | "summary" | "insight";
  field?: string;
  severity: "low" | "medium" | "high";
  description: string;
  interpretation?: string;
  evidence: Array<{
    documentId: string;
    documentName: string;
    value: unknown;
    source: SourceLocation;
  }>;
};
type UploadLimits = {
  maxFilesPerUpload: number;
  maxAnalysisDocuments: number;
  maxFileSizeBytes: number;
};
type Page = "overview" | "documents" | "analysis";

const api = "http://localhost:5000/api";
const defaultUploadLimits: UploadLimits = {
  maxFilesPerUpload: 10,
  maxAnalysisDocuments: 20,
  maxFileSizeBytes: 10 * 1024 * 1024,
};

function getErrorMessage(data: { error?: string | { message?: string } }) {
  if (typeof data.error === "string") return data.error;
  return data.error?.message ?? "The request failed.";
}

function App() {
  const [projectId, setProjectId] = useState("");
  const [projectName, setProjectName] = useState("Synthetic Company Review");
  const [documents, setDocuments] = useState<DocumentInfo[]>([]);
  const [instruction, setInstruction] = useState(
    "Compare all documents. Identify differences in company names, registration numbers, addresses, financial values, and missing information.",
  );
  const [findings, setFindings] = useState<Finding[]>([]);
  const [summary, setSummary] = useState("");
  const [provider, setProvider] = useState("loading");
  const [model, setModel] = useState("");
  const [uploadLimits, setUploadLimits] = useState(defaultUploadLimits);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [activePage, setActivePage] = useState<Page>("overview");
  const [activeTab, setActiveTab] = useState<
    "summary" | "comparison" | "discrepancies" | "missing" | "values"
  >("summary");
  const [selectedEvidence, setSelectedEvidence] = useState<{
    documentName: string;
    value: unknown;
    source: SourceLocation;
  } | null>(null);

  useEffect(() => {
    fetch(`${api}/health`)
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(getErrorMessage(data));
        setProvider(data.provider);
        setModel(data.model ?? "");
        if (data.limits) {
          setUploadLimits({
            maxFilesPerUpload: data.limits.maxFilesPerUpload,
            maxAnalysisDocuments: data.limits.maxAnalysisDocuments,
            maxFileSizeBytes: data.limits.maxFileSizeBytes,
          });
        }
      })
      .catch(() => setProvider("unavailable"));
    fetch(`${api}/projects`)
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(getErrorMessage(data));
        const project = data.projects?.[0];
        if (project) {
          setProjectId(project.id);
          setProjectName(project.name);
          setDocuments(project.documents ?? []);
        }
      })
      .catch((loadError: unknown) =>
        setError(
          loadError instanceof Error
            ? loadError.message
            : "Could not load saved workspaces.",
        ),
      );
  }, []);

  async function createProject() {
    const response = await fetch(`${api}/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: projectName }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(getErrorMessage(data));
    setProjectId(data.project.id);
    return data.project.id;
  }

  async function uploadFiles(files: FileList | File[]) {
    setError("");
    setBusy(true);
    try {
      const selectedFiles = Array.from(files);
      if (selectedFiles.length > uploadLimits.maxFilesPerUpload) {
        throw new Error(
          `Upload up to ${uploadLimits.maxFilesPerUpload} files at a time.`,
        );
      }
      const validFiles = selectedFiles.filter((file) => {
        const extension = file.name.toLowerCase().split(".").pop();
        return (
          ["pdf", "csv", "txt"].includes(extension ?? "") &&
          file.size <= uploadLimits.maxFileSizeBytes
        );
      });
      if (!validFiles.length)
        throw new Error(
          `Select PDF, CSV or TXT files no larger than ${Math.round(uploadLimits.maxFileSizeBytes / 1024 / 1024)} MB.`,
        );
      if (validFiles.length !== selectedFiles.length)
        throw new Error(
          `Every file must be PDF, CSV or TXT and no larger than ${Math.round(uploadLimits.maxFileSizeBytes / 1024 / 1024)} MB.`,
        );
      const existingCompletedCount = documents.filter(
        (document) => document.processingStatus === "completed",
      ).length;
      if (
        existingCompletedCount + validFiles.length >
        uploadLimits.maxAnalysisDocuments
      ) {
        throw new Error(
          `This workspace can analyze up to ${uploadLimits.maxAnalysisDocuments} documents. Remove documents or create a new workspace before uploading more.`,
        );
      }
      const activeProjectId = projectId || (await createProject());
      const form = new FormData();
      form.append("projectId", activeProjectId);
      validFiles.forEach((file) => form.append("documents", file));
      const response = await fetch(`${api}/documents/upload`, {
        method: "POST",
        body: form,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(getErrorMessage(data));
      setDocuments((current) => [...current, ...data.documents]);
    } catch (uploadError) {
      setError(
        uploadError instanceof Error ? uploadError.message : "Upload failed.",
      );
    } finally {
      setBusy(false);
    }
  }

  function onFileChange(event: ChangeEvent<HTMLInputElement>) {
    if (event.target.files) void uploadFiles(event.target.files);
  }

  function onDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    void uploadFiles(event.dataTransfer.files);
  }

  async function runAnalysis() {
    setError("");
    setBusy(true);
    try {
      const documentIds = documents
        .filter((document) => document.processingStatus === "completed")
        .map((document) => document.id);
      if (!documentIds.length)
        throw new Error("Upload at least one valid PDF, CSV or TXT document.");
      if (documentIds.length > uploadLimits.maxAnalysisDocuments) {
        throw new Error(
          `This workspace has more than ${uploadLimits.maxAnalysisDocuments} processed documents. Remove documents before analyzing.`,
        );
      }
      const activeProjectId = projectId || (await createProject());
      const response = await fetch(`${api}/analysis`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: activeProjectId,
          documentIds,
          instruction,
          analysisType: "comparison",
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(getErrorMessage(data));
      const results = await fetch(
        `${api}/analysis/${data.analysisId}/results`,
      ).then((result) => result.json());
      setSummary(results.results.executiveSummary);
      setFindings(results.results.findings);
    } catch (analysisError) {
      setError(
        analysisError instanceof Error
          ? analysisError.message
          : "Analysis failed.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function removeDocument(documentId: string) {
    try {
      const response = await fetch(`${api}/documents/${documentId}`, {
        method: "DELETE",
      });
      const data = await response.json();
      if (!response.ok)
        throw new Error(getErrorMessage(data));
      setDocuments((current) =>
        current.filter((document) => document.id !== documentId),
      );
    } catch (removeError) {
      setError(
        removeError instanceof Error
          ? removeError.message
          : "Could not remove the document.",
      );
    }
  }

  async function copyReport() {
    const text = JSON.stringify(
      { executiveSummary: summary, findings },
      null,
      2,
    );
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const textarea = window.document.createElement("textarea");
      textarea.value = text;
      window.document.body.appendChild(textarea);
      textarea.select();
      window.document.execCommand("copy");
      textarea.remove();
    }
  }

  return (
    <main className="shell">
      <aside>
        <div className="brand">
          MD<span>•</span>Workbench
        </div>
        <nav>
          <button
            type="button"
            className={activePage === "overview" ? "active" : ""}
            aria-current={activePage === "overview" ? "page" : undefined}
            onClick={() => setActivePage("overview")}
          >
            Overview
          </button>
          <button
            type="button"
            className={activePage === "documents" ? "active" : ""}
            aria-current={activePage === "documents" ? "page" : undefined}
            onClick={() => setActivePage("documents")}
          >
            Documents
          </button>
          <button
            type="button"
            className={activePage === "analysis" ? "active" : ""}
            aria-current={activePage === "analysis" ? "page" : undefined}
            onClick={() => setActivePage("analysis")}
          >
            Analysis
          </button>
        </nav>
      </aside>
      <section className="content">
        <header>
          <div>
            <p className="eyebrow">{activePage.toUpperCase()}</p>
            <input
              className="title-input"
              value={projectName}
              readOnly={Boolean(projectId)}
              onChange={(event) => setProjectName(event.target.value)}
            />
            <p className="provider-note">
              {provider.toUpperCase()}
              {model ? ` · ${model}` : ""} · POSTGRESQL PERSISTENCE
            </p>
          </div>
          <div className="header-actions">
            <button
              className="secondary"
              onClick={() => {
                setProjectId("");
                setProjectName("New document review");
                setDocuments([]);
                setFindings([]);
                setSummary("");
                setError("");
                setActivePage("overview");
              }}
            >
              New workspace
            </button>
            <button
              className="primary"
              onClick={() => void runAnalysis()}
              disabled={
                busy ||
                instruction.trim().length < 1 ||
                !documents.some(
                  (document) => document.processingStatus === "completed",
                )
              }
            >
              {busy ? "Working…" : "Run analysis"}
            </button>
          </div>
        </header>
        {error && <div className="error">{error}</div>}
        {activePage === "overview" && (
          <div className="metrics">
            <article>
              <span>{documents.length}</span>
              <p>Documents</p>
            </article>
            <article>
              <span>
                {
                  documents.filter(
                    (document) => document.processingStatus === "completed",
                  ).length
                }
              </span>
              <p>Processed</p>
            </article>
            <article>
              <span>
                {
                  findings.filter((finding) => finding.type === "discrepancy")
                    .length
                }
              </span>
              <p>Discrepancies</p>
            </article>
            <article>
              <span>
                {findings.filter((finding) => finding.type === "missing").length}
              </span>
              <p>Missing fields</p>
            </article>
          </div>
        )}
        <div className={`grid ${activePage === "overview" ? "" : "single-column"}`}>
          {activePage !== "analysis" && (
            <section className="panel">
            <div className="panel-title">
              <div>
                <p className="eyebrow">
                  {activePage === "documents" ? "DOCUMENT LIBRARY" : "SOURCE DATA"}
                </p>
                <h2>
                  {activePage === "documents" ? "Manage documents" : "Documents"}
                </h2>
              </div>
            </div>
            {activePage === "documents" && (
              <p className="page-description">
                Upload sources, check extraction status, and remove files that
                should not be included in an analysis.
              </p>
            )}
            <label
              className="dropzone"
              onDragOver={(event) => event.preventDefault()}
              onDrop={onDrop}
            >
              <input
                type="file"
                multiple
                accept=".pdf,.csv,.txt"
                onChange={onFileChange}
              />
              <strong>Drop documents here</strong>
              <span>
                PDF, CSV or TXT · {uploadLimits.maxFilesPerUpload} per upload ·{" "}
                {Math.round(uploadLimits.maxFileSizeBytes / 1024 / 1024)} MB each ·{" "}
                {uploadLimits.maxAnalysisDocuments} per analysis
              </span>
            </label>
            <div className="document-list">
              {documents.map((document) => (
                <article key={document.id}>
                  <div className="file-icon">
                    {document.originalName
                      .split(".")
                      .pop()
                      ?.toUpperCase()
                      .slice(0, 3)}
                  </div>
                  <div>
                    <strong>{document.originalName}</strong>
                    <span>
                      {Math.round(document.fileSize / 1024)} KB ·{" "}
                      {document.processingStatus}
                    </span>
                  </div>
                  {document.errorMessage && (
                    <small>{document.errorMessage}</small>
                  )}
                  <button
                    className="remove-document"
                    type="button"
                    aria-label={`Remove ${document.originalName}`}
                    onClick={() => void removeDocument(document.id)}
                  >
                    ×
                  </button>
                </article>
              ))}
              {!documents.length && (
                <p className="empty">No documents uploaded.</p>
              )}
            </div>
            </section>
          )}
          {activePage !== "documents" && (
            <section className="panel instruction-panel">
            <p className="eyebrow">
              {activePage === "analysis" ? "ANALYSIS WORKSPACE" : "ANALYSIS"}
            </p>
            <h2>
              {activePage === "analysis" ? "Review your documents" : "Instructions"}
            </h2>
            {activePage === "analysis" && (
              <p className="page-description">
                {documents.filter((document) => document.processingStatus === "completed").length} processed documents are ready. Set the comparison goal, then run an analysis to view evidence-backed findings.
              </p>
            )}
            <textarea
              value={instruction}
              onChange={(event) => setInstruction(event.target.value)}
              aria-label="Analysis instruction"
            />
            <div className="character-count">{instruction.length} / 5000</div>
            {provider === "gemini" && (
              <p className="provider-disclosure">
                Gemini receives extracted fact values and this instruction for
                analysis. Use only synthetic or non-confidential documents.
              </p>
            )}
            </section>
          )}
        </div>
        {activePage === "analysis" && findings.length === 0 && (
          <section className="panel empty-analysis">
            <p className="eyebrow">NO RESULTS YET</p>
            <h2>Run an analysis to see findings</h2>
            <p>
              Your findings and their source references will appear here after
              the analysis completes.
            </p>
            <button
              className="primary"
              type="button"
              onClick={() => void runAnalysis()}
              disabled={
                busy ||
                instruction.trim().length < 1 ||
                !documents.some(
                  (document) => document.processingStatus === "completed",
                )
              }
            >
              {busy ? "Working…" : "Run analysis"}
            </button>
          </section>
        )}
        {activePage !== "documents" && findings.length > 0 && (
          <section className="panel report">
            <div className="report-header">
              <div>
                <p className="eyebrow">REPORT</p>
                <h2>Structured findings</h2>
              </div>
              <button className="secondary" onClick={() => void copyReport()}>
                Copy report
              </button>
            </div>
            <div
              className="result-tabs"
              role="tablist"
              aria-label="Result views"
            >
              {(
                [
                  "summary",
                  "comparison",
                  "discrepancies",
                  "missing",
                  "values",
                ] as const
              ).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === tab}
                  className={activeTab === tab ? "active" : ""}
                  onClick={() => setActiveTab(tab)}
                >
                  {tab === "missing"
                    ? "Missing info"
                    : tab === "values"
                      ? "Key values"
                      : tab[0].toUpperCase() + tab.slice(1)}
                </button>
              ))}
            </div>
            {summary && <blockquote>{summary}</blockquote>}
            <div className="findings">
              {findings
                .filter((finding) =>
                  activeTab === "summary"
                    ? finding.type === "summary"
                    : activeTab === "discrepancies"
                      ? finding.type === "discrepancy"
                      : activeTab === "missing"
                        ? finding.type === "missing"
                        : activeTab === "values"
                          ? finding.type === "insight"
                          : finding.type === "discrepancy" ||
                            finding.type === "missing",
                )
                .map((finding) => (
                  <article
                    key={finding.id}
                    className={`finding ${finding.type}`}
                  >
                    <div className="finding-top">
                      <span className="tag">{finding.type}</span>
                      {finding.field && (
                        <strong>{finding.field.replace(/_/g, " ")}</strong>
                      )}
                      <span className={`severity ${finding.severity}`}>
                        {finding.severity}
                      </span>
                    </div>
                    <p>{finding.description}</p>
                    {finding.interpretation && (
                      <em>Interpretation: {finding.interpretation}</em>
                    )}
                    <div className="evidence">
                      {finding.evidence.map((item, index) => (
                        <button
                          key={`${item.documentId}-${index}`}
                          title={JSON.stringify(item.source)}
                          onClick={() =>
                            setSelectedEvidence({
                              documentName: item.documentName,
                              value: item.value,
                              source: item.source,
                            })
                          }
                        >
                          {item.documentName}: {String(item.value)}{" "}
                          <span>{formatSource(item.source)}</span>
                        </button>
                      ))}
                    </div>
                  </article>
                ))}
            </div>
            {selectedEvidence && (
              <aside className="source-panel" aria-label="Source evidence">
                <button
                  type="button"
                  aria-label="Close source panel"
                  onClick={() => setSelectedEvidence(null)}
                >
                  ×
                </button>
                <p className="eyebrow">SOURCE</p>
                <strong>{selectedEvidence.documentName}</strong>
                <span>{formatSource(selectedEvidence.source)}</span>
                <blockquote>{String(selectedEvidence.value)}</blockquote>
              </aside>
            )}
          </section>
        )}
      </section>
    </main>
  );
}

function formatSource(location: SourceLocation): string {
  if (location.page)
    return `p. ${location.page}${location.line ? `, line ${location.line}` : ""}`;
  if (location.row)
    return `row ${location.row}${location.column ? `, ${location.column}` : ""}`;
  if (location.line) return `line ${location.line}`;
  return "source location unavailable";
}

export default App;
