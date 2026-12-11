import { useEffect, useState } from 'react'
import type { ChangeEvent, DragEvent } from 'react'
import './App.css'

type DocumentInfo = { id: string; originalName: string; fileSize: number; processingStatus: string; errorMessage?: string }
type SourceLocation = { page?: number; row?: number; line?: number; column?: string }
type Finding = {
  id: string
  type: 'discrepancy' | 'missing' | 'summary' | 'insight'
  field?: string
  severity: 'low' | 'medium' | 'high'
  description: string
  interpretation?: string
  evidence: Array<{ documentId: string; documentName: string; value: unknown; source: SourceLocation }>
}

const api = 'http://localhost:5000/api'

function App() {
  const [projectId, setProjectId] = useState('')
  const [projectName, setProjectName] = useState('Synthetic Company Review')
  const [documents, setDocuments] = useState<DocumentInfo[]>([])
  const [instruction, setInstruction] = useState('Compare all documents. Identify differences in company names, registration numbers, addresses, financial values, and missing information.')
  const [findings, setFindings] = useState<Finding[]>([])
  const [summary, setSummary] = useState('')
  const [provider, setProvider] = useState('loading')
  const [model, setModel] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    fetch(`${api}/health`)
      .then(async (response) => {
        const data = await response.json()
        if (!response.ok) throw new Error(data.error)
        setProvider(data.provider)
        setModel(data.model ?? '')
      })
      .catch(() => setProvider('unavailable'))
    fetch(`${api}/projects`)
      .then(async (response) => {
        const data = await response.json()
        if (!response.ok) throw new Error(data.error)
        const project = data.projects?.[0]
        if (project) {
          setProjectId(project.id)
          setProjectName(project.name)
          setDocuments(project.documents ?? [])
        }
      })
      .catch((loadError: unknown) => setError(loadError instanceof Error ? loadError.message : 'Could not load saved workspaces.'))
  }, [])

  async function createProject() {
    const response = await fetch(`${api}/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: projectName }),
    })
    const data = await response.json()
    if (!response.ok) throw new Error(data.error)
    setProjectId(data.project.id)
    return data.project.id
  }

  async function uploadFiles(files: FileList | File[]) {
    setError('')
    setBusy(true)
    try {
      const activeProjectId = projectId || await createProject()
      const form = new FormData()
      form.append('projectId', activeProjectId)
      Array.from(files).forEach((file) => form.append('documents', file))
      const response = await fetch(`${api}/documents/upload`, { method: 'POST', body: form })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error)
      setDocuments((current) => [...current, ...data.documents])
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : 'Upload failed.')
    } finally {
      setBusy(false)
    }
  }

  function onFileChange(event: ChangeEvent<HTMLInputElement>) {
    if (event.target.files) void uploadFiles(event.target.files)
  }

  function onDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault()
    void uploadFiles(event.dataTransfer.files)
  }

  async function runAnalysis() {
    setError('')
    setBusy(true)
    try {
      const documentIds = documents.filter((document) => document.processingStatus === 'completed').map((document) => document.id)
      if (!documentIds.length) throw new Error('Upload at least one valid PDF, CSV or TXT document.')
      const activeProjectId = projectId || await createProject()
      const response = await fetch(`${api}/analysis`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: activeProjectId, documentIds, instruction, analysisType: 'comparison' }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error)
      const results = await fetch(`${api}/analysis/${data.analysisId}/results`).then((result) => result.json())
      setSummary(results.results.executiveSummary)
      setFindings(results.results.findings)
    } catch (analysisError) {
      setError(analysisError instanceof Error ? analysisError.message : 'Analysis failed.')
    } finally {
      setBusy(false)
    }
  }

  async function copyReport() {
    await navigator.clipboard.writeText(JSON.stringify({ executiveSummary: summary, findings }, null, 2))
  }

  return (
    <main className="shell">
      <aside>
        <div className="brand">MD<span>•</span>Workbench</div>
        <nav><button className="active">Overview</button><button>Documents</button><button>Analysis</button></nav>
      </aside>
      <section className="content">
        <header>
          <div><p className="eyebrow">WORKSPACE</p><input className="title-input" value={projectName} readOnly={Boolean(projectId)} onChange={(event) => setProjectName(event.target.value)} /><p className="provider-note">{provider.toUpperCase()}{model ? ` · ${model}` : ''} · SQLITE PERSISTENCE</p></div>
          <div className="header-actions">
            <button className="secondary" onClick={() => { setProjectId(''); setProjectName('New document review'); setDocuments([]); setFindings([]); setSummary(''); setError('') }}>New workspace</button>
            <button className="primary" onClick={() => void runAnalysis()} disabled={busy}>{busy ? 'Working…' : 'Run analysis'}</button>
          </div>
        </header>
        {error && <div className="error">{error}</div>}
        <div className="metrics">
          <article><span>{documents.length}</span><p>Documents</p></article>
          <article><span>{documents.filter((document) => document.processingStatus === 'completed').length}</span><p>Processed</p></article>
          <article><span>{findings.filter((finding) => finding.type === 'discrepancy').length}</span><p>Discrepancies</p></article>
          <article><span>{findings.filter((finding) => finding.type === 'missing').length}</span><p>Missing fields</p></article>
        </div>
        <div className="grid">
          <section className="panel">
            <div className="panel-title"><div><p className="eyebrow">SOURCE DATA</p><h2>Documents</h2></div></div>
            <label className="dropzone" onDragOver={(event) => event.preventDefault()} onDrop={onDrop}>
              <input type="file" multiple accept=".pdf,.csv,.txt" onChange={onFileChange} />
              <strong>Drop documents here</strong><span>PDF, CSV or TXT · max 10 MB</span>
            </label>
            <div className="document-list">
              {documents.map((document) => (
                <article key={document.id}>
                  <div className="file-icon">{document.originalName.split('.').pop()?.toUpperCase().slice(0, 3)}</div>
                  <div><strong>{document.originalName}</strong><span>{Math.round(document.fileSize / 1024)} KB · {document.processingStatus}</span></div>
                  {document.errorMessage && <small>{document.errorMessage}</small>}
                </article>
              ))}
              {!documents.length && <p className="empty">No documents uploaded.</p>}
            </div>
          </section>
          <section className="panel instruction-panel">
            <p className="eyebrow">ANALYSIS</p><h2>Instructions</h2>
            <textarea value={instruction} onChange={(event) => setInstruction(event.target.value)} />
            {provider === 'gemini' && <p className="provider-disclosure">Gemini receives extracted fact values and this instruction for analysis. Use only synthetic or non-confidential documents.</p>}
          </section>
        </div>
        {findings.length > 0 && (
          <section className="panel report">
            <div className="report-header"><div><p className="eyebrow">REPORT</p><h2>Structured findings</h2></div><button className="secondary" onClick={() => void copyReport()}>Copy report</button></div>
            {summary && <blockquote>{summary}</blockquote>}
            <div className="findings">
              {findings.map((finding) => (
                <article key={finding.id} className={`finding ${finding.type}`}>
                  <div className="finding-top"><span className="tag">{finding.type}</span>{finding.field && <strong>{finding.field.replace(/_/g, ' ')}</strong>}<span className={`severity ${finding.severity}`}>{finding.severity}</span></div>
                  <p>{finding.description}</p>
                  {finding.interpretation && <em>Interpretation: {finding.interpretation}</em>}
                  <div className="evidence">{finding.evidence.map((item, index) => <button key={`${item.documentId}-${index}`} title={JSON.stringify(item.source)}>{item.documentName}: {String(item.value)} <span>{formatSource(item.source)}</span></button>)}</div>
                </article>
              ))}
            </div>
          </section>
        )}
      </section>
    </main>
  )
}

function formatSource(location: SourceLocation): string {
  if (location.page) return `p. ${location.page}${location.line ? `, line ${location.line}` : ''}`
  if (location.row) return `row ${location.row}${location.column ? `, ${location.column}` : ''}`
  if (location.line) return `line ${location.line}`
  return 'source location unavailable'
}

export default App
