import { useEffect, useId, useRef, useState } from 'react'
import { api, errorText } from './api.ts'
import type { Document } from './types.ts'

export function Modal({ title, children, close }: { title: string; children: React.ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const heading = useId()
  useEffect(() => { ref.current?.showModal() }, [])
  return <dialog ref={ref} aria-labelledby={heading} onCancel={event => { event.preventDefault(); close() }}>
    <header className="dialog-heading"><h2 id={heading}>{title}</h2><button className="quiet icon-button" aria-label="Закрыть" onClick={close}><span className="icon icon-close" aria-hidden="true" /></button></header>
    {children}
  </dialog>
}

export function OpenApiImport({ close, imported }: { close: () => void; imported: (document: Document, name: string) => Promise<void> }) {
  const [mode, setMode] = useState<'file' | 'text'>('file')
  const [source, setSource] = useState('')
  const [filename, setFilename] = useState('')
  const [name, setName] = useState('')
  const [preview, setPreview] = useState<Document>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const choose = async (file?: File) => {
    if (!file) return
    setFilename(file.name)
    try { setSource(await file.text()) }
    catch (failure) { setError(errorText(failure)) }
  }
  const action = async () => {
    setError(''); setBusy(true)
    try {
      if (!preview) {
        const next = await api<{ id: string; document: Document }>('specifications/preview', 'POST', { source })
        setPreview(next.document)
        setName(next.document.title.slice(0, 200))
      } else {
        await imported(preview, name.trim())
      }
    } catch (failure) { setError(errorText(failure)) }
    finally { setBusy(false) }
  }
  const cancel = () => {
    if (busy) return
    close()
  }
  return <Modal title="Импорт OpenAPI" close={cancel}>
    {!preview ? <>
      <div className="tabs"><button className={mode === 'file' ? 'active' : ''} onClick={() => setMode('file')}>Файл</button>
        <button className={mode === 'text' ? 'active' : ''} onClick={() => setMode('text')}>Текст</button></div>
      {mode === 'file' ? <label className="drop" onDragOver={event => event.preventDefault()} onDrop={event => {
        event.preventDefault(); void choose(event.dataTransfer.files[0])
      }}>{filename || 'Перетащите JSON или YAML'}<input type="file" accept=".json,.yaml,.yml" onChange={event => void choose(event.target.files?.[0])} /></label> :
        <label>Документ<textarea className="mono" rows={12} value={source} onChange={event => setSource(event.target.value)} placeholder="openapi: 3.0.3" /></label>}
    </> : <div className="import-summary">
      <h3>{preview.title} <small>{preview.version}</small></h3>
      <p>Операций: {preview.operations.length}</p>
      <p>{preview.servers.map(server => server.url).join(', ') || 'Базовый адрес нужно указать в редакторе.'}</p>
      <label>Название коллекции<input maxLength={200} value={name} onChange={event => setName(event.target.value)} /></label>
      {preview.warnings.length > 0 && <ul className="warning">{preview.warnings.map((warning, index) =>
        <li key={index}><code>{warning.location}</code> {warning.message}</li>)}</ul>}
    </div>}
    {error && <p className="error" role="alert">{error}</p>}
    <footer className="actions end"><button onClick={cancel} disabled={busy}>Отмена</button>
      <button className="primary" onClick={() => void action()} disabled={busy || (!preview ? !source.trim() : !preview.operations.length || !name.trim())}>
        {preview ? 'Импортировать' : 'Проверить документ'}</button></footer>
  </Modal>
}
