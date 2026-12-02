import { useEffect, useRef, useState } from 'react'
import { api, ApiError, errorText, logout } from './api.ts'
import { Settings } from './Account.tsx'
import { Catalog, type Entry, type Selection } from './Catalog.tsx'
import { EntryDialog, HistoryView, PlacementFields, RunReport, Variables, nextOrder, updatePlacement } from './CollectionViews.tsx'
import { Modal, OpenApiImport } from './Import.tsx'
import { emptyProgress, Lesson } from './Lesson.tsx'
import { download, exportCollection } from './output.ts'
import { blank, bodySecrets, cleanAuth, cleanRequest, cleanResult, cleanSent, displayUrl, execute, isJson, mask, noAuth, requestServer, resolveRequest, sensitive } from './request.ts'
import { RequestEditor, type Tab } from './RequestEditor.tsx'
import { evaluate, validateValue } from './schemas.ts'
import { children, collectionFromDocument, descendants, duplicate, emptyWorkspace, loadState, remove, scope, variableLayers } from './workspace.ts'
import type { Check, Collection, Document, EffectiveRequest, Folder, History, Report, RequestModel,
  ResponseData, SavedRequest, State, User, Variable, Workspace } from './types.ts'

type Page = 'overview' | 'editor' | 'collection' | 'history' | 'reports' | 'settings' | 'variables'
type Preferences = { tab: Tab; expanded: Record<string, boolean>; last?: string; lastServer?: string; lessonCollection?: string }
type Draft = { model: RequestModel; pending: boolean }
type RunPlan = { name: string; environment: string; rows: { item: SavedRequest; sent?: EffectiveRequest; message?: string; secrets: string[] }[] }
const defaultPrefs: Preferences = { tab: 'Ответ', expanded: {} }
const initialState: State = { revision: 0, data: emptyWorkspace() }
const manualKey = 'manual'

function local<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') as T ?? fallback }
  catch { return fallback }
}

function collectSecrets(model: RequestModel, memory: Record<string, string>, collection?: Collection, variables: Variable[] = []) {
  const auth = model.auth.mode === 'inherit' ? collection?.auth : model.auth
  const values = [...Object.values(memory)]
  if (auth?.mode === 'own') {
    const plain = (value: string) => {
      const reference = /^\{\{([\w.-]+)\}\}$/.exec(value)?.[1]
      if (!reference) return value
      const variable = variables.find(item => item.name === reference)
      return variable && !variable.secret ? variable.value : Object.hasOwn(memory, reference) ? memory[reference] : ''
    }
    const token = plain(auth.value)
    const username = plain(auth.username)
    if (token) values.push(token)
    if (auth.kind === 'basic') values.push(username, btoa(Array.from(new TextEncoder().encode(username + ':' + token),
      char => String.fromCharCode(char)).join('')))
  }
  for (const field of [...model.headers, ...model.query, ...model.path])
    if (field.value && (field.secret || sensitive(field.name)) && !field.value.startsWith('{{')) values.push(field.value)
  if (model.bodySecret && model.body) values.push(model.body)
  values.push(...bodySecrets(model.body, model.bodySecret))
  return [...new Set(values.filter(Boolean))]
}

export function Playground({ user }: { user: User }) {
  const prefix = 'playground:' + user.id + ':'
  const [prefs, setPrefs] = useState(() => local(prefix + 'preferences', defaultPrefs))
  const [state, setState] = useState(initialState)
  const current = useRef(initialState)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const disposed = useRef(false)
  const draftTimers = useRef<Record<string, number>>({})
  const [loaded, setLoaded] = useState(false)
  const [page, setPage] = useState<Page>('overview')
  const [repository, setRepository] = useState<string>()
  const [selection, select] = useState<Selection>()
  const [activeId, setActiveId] = useState<string>()
  const [request, setRequest] = useState<RequestModel>(blank)
  const [name, setName] = useState('')
  const [notice, setNotice] = useState('')
  const [globalError, setGlobalError] = useState('')
  const [pending, setPending] = useState(false)
  const [secrets, setSecrets] = useState<Record<string, string>>({})
  const [response, setResponse] = useState<ResponseData>()
  const [checks, setChecks] = useState<Check[]>([])
  const controller = useRef<AbortController | null>(null)
  const opening = useRef(0)
  const [activity, setActivity] = useState<'single' | 'batch' | ''>('')
  const [lessonOpen, setLessonOpen] = useState(false)
  const [lessonNotice, setLessonNotice] = useState('')
  const [token, setToken] = useState('')
  const [importOpen, setImportOpen] = useState(false)
  const [entryId, setEntryId] = useState<string>()
  const [saveOpen, setSaveOpen] = useState(false)
  const [target, setTarget] = useState<Selection>({ collectionId: '' })
  const [saveName, setSaveName] = useState('')
  const [conflict, setConflict] = useState<State>()
  const [plan, setPlan] = useState<RunPlan>()
  const [report, setReport] = useState<Report>()
  const data = state.data
  const lesson = data.lesson ?? emptyProgress()
  const active = data.requests.find(item => item.id === activeId)
  const placement = active ?? (page === 'collection' ? selection : undefined)
  const { collection, variables } = scope(data, placement)
  const activeCollection = data.collections.find(item => item.id === selection?.collectionId)
  const activeFolder = data.folders.find(item => item.id === selection?.parentId)
  const entry = [...data.collections, ...data.folders, ...data.requests].find(item => item.id === entryId)
  const draftKey = activeId ?? manualKey

  const savePrefs = (patch: Partial<Preferences>) => setPrefs(old => {
    const next = { ...old, ...patch }
    localStorage.setItem(prefix + 'preferences', JSON.stringify(next))
    return next
  })

  function receive(next: State) {
    const value = loadState(next)
    current.current = value
    if (!disposed.current) setState(value)
    return value
  }

  function commit(change: (data: Workspace) => Workspace) {
    const job = queue.current.then(async () => {
      if (disposed.current) throw new DOMException('Session ended', 'AbortError')
      const next = current.current
      return receive(await api<State>('workspace/state', 'PUT', { revision: next.revision, data: change(next.data) }))
    })
    queue.current = job.catch(() => undefined)
    return job
  }

  const notifyError = (error: unknown) => { if (!disposed.current) setGlobalError(errorText(error)) }
  const fire = (change: (data: Workspace) => Workspace) => { void commit(change).catch(notifyError) }
  async function migrateLegacyImports() {
    const entries = await api<{ id: string; name: string; document: Document }[]>('specifications/legacy')
    if (!entries.length || disposed.current) return
    const imports = entries.map(({ id, name, document }) => collectionFromDocument(document, name, id))
    await commit(old => {
      if (old.legacyImportsMigrated) return old
      const missing = imports.filter(item => !old.collections.some(collection => collection.id === item.collection.id))
      return { ...old, legacyImportsMigrated: true, collections: [...old.collections, ...missing.map(item => item.collection)],
        folders: [...old.folders, ...missing.flatMap(item => item.folders)], requests: [...old.requests, ...missing.flatMap(item => item.requests)] }
    })
  }

  useEffect(() => {
    disposed.current = false
    const initial = local(prefix + 'preferences', defaultPrefs)
    void api<State>('workspace/state').then(received => {
      if (disposed.current) return
      const loaded = receive(received).data
      if (!loaded.legacyImportsMigrated) void migrateLegacyImports().catch(notifyError)
      const last = loaded.requests.find(item => item.id === initial.last)
      if (last || initial.last === manualKey || loaded.drafts[manualKey]) {
        const key = last?.id ?? manualKey
        const localDraft = local<Draft | null>(prefix + 'draft:' + key, null)
        setRequest(localDraft?.model ?? loaded.drafts[key] ?? last?.model ?? blank())
        setPending(Boolean(localDraft?.pending))
        setActiveId(last?.id); setName(last?.name ?? ''); select(last); setPage('editor')
      }
    }).catch(notifyError).finally(() => { if (!disposed.current) setLoaded(true) })
    void api<{ demoRepositoryUrl?: string }>('accounts/configuration').then(result => setRepository(result.demoRepositoryUrl)).catch(notifyError)
    return () => {
      disposed.current = true
      controller.current?.abort()
      Object.values(draftTimers.current).forEach(timer => window.clearTimeout(timer))
    }
  }, [user.id])

  const mark = (id: string) => {
    if (!lessonOpen || lesson.done.includes(id)) return
    fire(old => {
      const current = old.lesson ?? emptyProgress()
      return { ...old, lesson: { ...current, done: [...new Set([...current.done, id])] } }
    })
  }
  const moveLesson = (step: number, skipped = false) => fire(old => ({ ...old, lesson: { ...(old.lesson ?? emptyProgress()), step, skipped } }))
  const restartLesson = () => {
    fire(old => ({ ...old, lesson: emptyProgress() }))
    setLessonOpen(true); setLessonNotice(''); setToken(''); savePrefs({ lessonCollection: undefined }); setSecret('DEMO_TOKEN', '')
  }

  function showEditor(model: RequestModel, title = '', saved?: SavedRequest, message = '') {
    opening.current++
    setRequest(model); setName(title); setActiveId(saved?.id); setPage('editor')
    select(saved)
    setChecks([]); setResponse(undefined); setNotice(message); setPending(false)
    savePrefs({ last: saved?.id ?? manualKey })
  }

  function openDraft(item: SavedRequest) {
    const key = item.id
    const cached = local<Draft | null>(prefix + 'draft:' + key, null)
    showEditor(cached?.model ?? data.drafts[key] ?? item.model, item.name, item,
      cached?.pending ? 'Восстановлен локальный черновик. Повторите сохранение для синхронизации.' : '')
    setPending(Boolean(cached?.pending))
  }

  function newRequest() {
    const lastRequest = data.history[0]?.request
    const lastServer = lastRequest && requestServer(lastRequest.url, lastRequest.binding?.snapshot.path)
    const model = { ...blank(), url: prefs.lastServer ?? lastServer ?? '' }
    showEditor(model)
    persistDraft(manualKey, model)
  }

  async function importCollection(document: Document, title: string) {
    if (title.length > 200) throw new Error('Длина названия превышает 200 символов.')
    const imported = collectionFromDocument(document, title)
    const lessonImport = lessonOpen && ['listTasks', 'getTask', 'createTask'].every(id =>
      document.operations.some(operation => operation.id === id))
    if (lessonImport) {
      for (const item of imported.requests)
        item.model.auth = { ...noAuth(), mode: 'own', value: '{{DEMO_TOKEN}}' }
    }

    await commit(old => ({ ...old, collections: [...old.collections, imported.collection],
      folders: [...old.folders, ...imported.folders], requests: [...old.requests, ...imported.requests] }))
    setImportOpen(false)
    select({ collectionId: imported.collection.id })
    navigate('collection')
    if (lessonImport) {
      savePrefs({ lessonCollection: imported.collection.id })
      mark('import')
    }
  }

  function change(model: RequestModel) {
    setRequest(model)
    persistDraft(draftKey, model)
  }

  function persistDraft(key: string, model: RequestModel) {
    const safe = cleanRequest(model, collectSecrets(model, secrets, collection, variables))
    const localKey = prefix + 'draft:' + key
    try { localStorage.setItem(localKey, JSON.stringify({ model: safe, pending: true })) }
    catch { setNotice('Локальное хранилище недоступно.') }
    window.clearTimeout(draftTimers.current[key])
    const visible = opening.current
    draftTimers.current[key] = window.setTimeout(() => {
      void commit(old => ({ ...old, drafts: { ...old.drafts, [key]: safe } })).then(() => {
        if (disposed.current) return
        const cached = local<Draft | null>(localKey, null)
        if (cached?.pending && JSON.stringify(cached.model) === JSON.stringify(safe)) {
          localStorage.removeItem(localKey)
          if (opening.current === visible) setPending(false)
        }
      }).catch(() => { if (!disposed.current && opening.current === visible) setPending(true) })
    }, 850)
  }

  const setSecret = (key: string, value: string) => setSecrets(old => ({ ...old, [key]: value }))
  const storeSecret = (key: string, value: string) => {
    setSecret(key, value)
    fire(old => ({ ...old, variables: [...old.variables.filter(item => item.name !== key), { name: key, value: '', secret: true }] }))
  }

  function chooseSave(forceCopy = false) {
    if (active && !forceCopy) {
      void save({ collectionId: active.collectionId, parentId: active.parentId }, active.name, active)
      return
    }
    setTarget(active ?? { collectionId: '' })
    setSaveName(forceCopy ? (name || 'Запрос') + ' (копия)' : name || request.method + ' ' + (request.url || 'Запрос'))
    setSaveOpen(true)
  }

  async function save(location: Selection, title: string, existing?: SavedRequest) {
    window.clearTimeout(draftTimers.current[draftKey])
    setNotice('')
    const record = cleanRequest(request, collectSecrets(request, secrets, collection, variables))
    const id = existing?.id ?? crypto.randomUUID()
    try {
      const next = await commit(old => {
        const drafts = { ...old.drafts }
        delete drafts[draftKey]
        return { ...old, drafts, requests: [
          ...old.requests.filter(item => item.id !== id),
          { ...location, id, order: existing?.order ?? nextOrder(old, location), name: title,
            description: existing?.description ?? '', model: record },
        ] }
      })
      localStorage.removeItem(prefix + 'draft:' + draftKey)
      const saved = next.data.requests.find(item => item.id === id)!
      setRequest({ ...request, binding: saved.model.binding }); setActiveId(id); setName(saved.name); select(location); savePrefs({ last: id })
      setSaveOpen(false); setPending(false); setNotice('Запрос сохранён.'); mark('save')
    } catch (error) {
      setPending(true); setNotice(errorText(error))
      if (error instanceof ApiError && error.status === 409) setConflict(loadState(error.payload as State))
    }
  }

  async function makeCollection() {
    const title = prompt('Название коллекции')?.trim()
    if (!title) return
    try {
      const collection: Collection = { id: crypto.randomUUID(), name: title, description: '', variables: [], auth: noAuth() }
      await commit(old => ({ ...old, collections: [...old.collections, collection] }))
      if (saveOpen) setTarget({ collectionId: collection.id })
      else { select({ collectionId: collection.id }); setPage('collection') }
    } catch (error) { notifyError(error) }
  }

  function patchEntry(item: Entry, patch: Partial<Collection & Folder & SavedRequest>) {
    return commit(old => ({
      ...old, collections: old.collections.map(entry => entry.id === item.id ? { ...entry, ...patch } : entry),
      folders: old.folders.map(entry => entry.id === item.id ? { ...entry, ...patch } : entry),
      requests: old.requests.map(entry => entry.id === item.id ? { ...entry, ...patch } : entry),
    })).then(() => undefined)
  }

  function addFolder(location: Selection) {
    const title = prompt('Название папки')?.trim()
    if (!title) return
    fire(old => ({ ...old, folders: [...old.folders, { ...location, id: crypto.randomUUID(), order: nextOrder(old, location),
      name: title, description: '', variables: [] }] }))
    setEntryId(undefined)
  }

  function removeEntry(item: Entry) {
    return commit(old => {
      if (!('collectionId' in item)) return remove(old, item.id)
      if (!('model' in item)) return remove(old, item.collectionId, item.id)
      const drafts = { ...old.drafts }; delete drafts[item.id]
      return { ...old, requests: old.requests.filter(request => request.id !== item.id), drafts }
    }).then(next => {
      for (const item of data.requests) if (!next.data.requests.some(row => row.id === item.id)) {
        window.clearTimeout(draftTimers.current[item.id])
        localStorage.removeItem(prefix + 'draft:' + item.id)
      }
      if (activeId && !next.data.requests.some(item => item.id === activeId)) setActiveId(undefined)
      if (page === 'collection' && !next.data.collections.some(item => item.id === selection?.collectionId)) setPage('overview')
      setEntryId(undefined)
    })
  }

  function moveEntry(item: Folder | SavedRequest, location: Selection) {
    return commit(old => {
      const update = updatePlacement(old, item, { ...location, parentId: location.parentId, order: nextOrder(old, location) })
      if ('model' in item || location.collectionId === item.collectionId) return update
      const subtree = new Set([item.id])
      while (true) {
        const paths = old.folders.filter(folder => folder.parentId && subtree.has(folder.parentId) && !subtree.has(folder.id))
        if (!paths.length) break
        for (const folder of paths) subtree.add(folder.id)
      }
      return { ...update,
        folders: update.folders.map(folder => subtree.has(folder.id) ? { ...folder, collectionId: location.collectionId } : folder),
        requests: update.requests.map(request => request.parentId && subtree.has(request.parentId) ? { ...request, collectionId: location.collectionId } : request) }
    }).then(() => setEntryId(undefined))
  }

  function reorder(item: Folder | SavedRequest, step: number) {
    return commit(old => {
      const siblings = children(old, item.collectionId, item.parentId)
      const index = siblings.findIndex(entry => entry.id === item.id)
      if (index < 0 || index + step < 0 || index + step >= siblings.length) return old
      const order = siblings.map(entry => entry.id)
      ;[order[index], order[index + step]] = [order[index + step], order[index]]
      return { ...old, folders: old.folders.map(folder => order.includes(folder.id) ? { ...folder, order: order.indexOf(folder.id) } : folder),
        requests: old.requests.map(request => order.includes(request.id) ? { ...request, order: order.indexOf(request.id) } : request) }
    }).then(() => undefined)
  }

  function transport(row: RequestModel, sent: EffectiveRequest, title: string, known: string[], signal: AbortSignal) {
    const server = requestServer(row.url, row.binding?.snapshot.path) ?? requestServer(sent.url)
    if (server && mask(server, known) === server) savePrefs({ lastServer: server })
    const history: History = { id: crypto.randomUUID(), at: new Date().toISOString(), name: title,
      request: cleanRequest(row, known), sent: cleanSent(sent, known) }
    const result = execute(sent, signal)
    fire(old => ({ ...old, history: [history, ...old.history].slice(0, 100) }))
    return result.then(response => {
      const cleaned = cleanResult(response, known)
      if (!disposed.current) fire(old => ({ ...old, history: old.history.map(item => item.id === history.id ? { ...item, response: cleaned } : item) }))
      return response
    })
  }

  async function send() {
    if (controller.current) return
    let effective
    try { effective = resolveRequest(request, variables, secrets, collection?.auth) }
    catch (error) { setNotice(errorText(error)); return }
    const operation = request.binding?.snapshot
    const issues = operation?.parameters.filter(parameter => parameter.required && parameter.in !== 'cookie' &&
      !({ path: request.path, query: request.query, header: request.headers }[parameter.in]?.some(item => item.name === parameter.name && item.enabled && item.value)))
      .map(parameter => 'Заполните ' + parameter.name) ?? []
    if (operation?.requestBody?.required && !effective.body) issues.push('Требуется тело запроса.')
    if (effective.body && isJson(request.contentType)) {
      const schema = operation?.requestBody?.content?.[request.contentType]?.schema
      if (schema) {
        try { issues.push(...validateValue(schema, JSON.parse(effective.body), false)) }
        catch { issues.push('В теле запроса некорректный JSON.') }
      }
    }
    if (issues.length) {
      setNotice(issues.join('\n'))
      if (!confirm(issues.join('\n') + '\nВсё равно отправить?')) return
    } else setNotice('')
    const active = new AbortController()
    controller.current = active; setActivity('single')
    const visible = opening.current
    const known = collectSecrets(request, secrets, collection, variables)
    const result = await transport(request, effective, name || request.method, known, active.signal)
    if (disposed.current) return
    controller.current = null; setActivity('')
    if (visible !== opening.current) return
    setResponse(result); setChecks(evaluate(request, result)); savePrefs({ tab: lessonOpen ? 'Примеры' : 'Ответ' })
    if (result.outcome === 'response' && placement?.collectionId && placement.collectionId === prefs.lessonCollection) {
      const id = request.binding?.snapshot.id
      const status = id === 'createTask' ? 201 : 200
      if (id && result.status === status) mark(id)
    }
  }

  async function verifyDemo() {
    if (controller.current) return
    if (!token.trim()) { setLessonNotice('Введите токен из README Demo API.'); return }
    const active = new AbortController()
    controller.current = active; setActivity('single'); setLessonNotice('Проверяем соединение…')
    const model: RequestModel = { ...blank(), url: 'http://localhost:5088/tasks',
      auth: { ...noAuth(), mode: 'own', value: token.trim() } }
    const tested = await transport(model, resolveRequest(model, [], {}), 'Проверка Demo API', [token.trim()], active.signal)
    if (disposed.current) return
    controller.current = null; setActivity('')
    if (tested.status === 200) { mark('connection'); setLessonNotice('Demo API ответил (HTTP 200).') }
    else setLessonNotice(tested.status === 401 ? 'Demo API ответил 401. Проверьте учебный токен.' :
      'Нет доступного ответа. Запустите выбранную реализацию и проверьте настройки CORS.')
  }

  function previewRun(location: Selection) {
    const title = data.folders.find(folder => folder.id === location.parentId)?.name ??
      data.collections.find(collection => collection.id === location.collectionId)?.name ?? 'Прогон'
    const items = descendants(data, location.collectionId, location.parentId)
    if (!items.length) { setGlobalError('Нет запросов для прогона.'); return }
    setEntryId(undefined)
    const environment = data.environments.find(item => item.id === data.environmentId)?.name ?? 'Без окружения'
    const memory = { ...secrets }
    const rows = items.map(entry => {
      const item = structuredClone(entry)
      const scoped = scope(data, item)
      const secrets = collectSecrets(item.model, memory, scoped.collection, scoped.variables)
      try {
        const sent = resolveRequest(item.model, scoped.variables, memory, scoped.collection?.auth)
        return { item, sent, secrets }
      } catch (error) { return { item, secrets, message: errorText(error) } }
    })
    setPlan({ name: title, environment, rows })
  }

  async function run(plan: RunPlan) {
    if (controller.current) return
    const active = new AbortController()
    controller.current = active; setActivity('batch')
    const next: Report = { id: crypto.randomUUID(), at: new Date().toISOString(), name: plan.name,
      environment: plan.environment, rows: plan.rows.map(({ item, sent, secrets }) => ({ name: item.name, method: item.model.method,
        url: sent ? cleanSent(sent, secrets).url : displayUrl(cleanRequest(item.model, secrets)), checks: [], outcome: 'stopped' })) }
    const publish = () => setReport({ ...next, rows: [...next.rows] })
    setPlan(undefined); setPage('reports'); publish()
    for (const [index, { item, sent, message, secrets }] of plan.rows.entries()) {
      if (active.signal.aborted || disposed.current) break
      const row = next.rows[index]
      if (!sent) {
        next.rows[index] = { ...row, outcome: 'fail', checks: [{ name: 'Запрос', expected: 'Готов к отправке', actual: message ?? '', outcome: 'fail' }] }
        publish(); continue
      }
      next.rows[index] = { ...row, outcome: 'running' }; publish()
      const raw = await transport(item.model, sent, item.name, secrets, active.signal)
      if (disposed.current) return
      const checks = evaluate(item.model, raw).map(check => ({ ...check, actual: mask(check.actual, secrets) }))
      const outcome = raw.outcome !== 'response' || checks.some(check => check.outcome === 'fail') ? 'fail' :
        checks.some(check => check.outcome === 'pass') ? 'pass' : 'unchecked'
      next.rows[index] = { ...row, outcome, checks, response: cleanResult(raw, secrets) }; publish()
    }
    if (disposed.current) return
    controller.current = null; setActivity('')
    fire(old => ({ ...old, reports: [next, ...old.reports].slice(0, 20) }))
    mark('report')
  }

  const openHistory = (item: History) => {
    showEditor(item.request, item.name, undefined,
      'Открыт снимок из истории. При отправке будут использованы актуальные секреты. Проверьте параметры.')
    persistDraft(manualKey, item.request)
  }
  const prepareExit = () => {
    if (controller.current && !confirm('Отменить текущий вызов или прогон и выйти?')) return false
    controller.current?.abort()
    return true
  }
  const navigate = (page: Page) => { setGlobalError(''); setPage(page); if (page !== 'editor') savePrefs({ last: undefined }) }
  const knownHints = new Map<string, string>()
  for (const layer of variableLayers(data, collection, placement?.parentId))
    for (const item of layer.variables) if (!knownHints.has(item.name)) knownHints.set(item.name,
      '{{' + item.name + '}} · ' + layer.label + ' · ' + (item.secret ? 'секрет' : item.value))
  const hint = [...knownHints.values()].join('\n')
  const references = page === 'editor' ? [...new Set(
    [...JSON.stringify({ ...request, binding: undefined, checks: undefined, inherited: collection?.auth })
      .matchAll(/\{\{([\w.-]+)\}\}/g)].map(match => match[1]),
  )].map(name => ({ name, title: knownHints.get(name) ?? (Object.hasOwn(secrets, name) ? '{{' + name + '}} · секрет во вкладке' : undefined) })) : []
  let effectiveUrl: string | undefined
  if (page === 'editor' && request.url) {
    try { effectiveUrl = cleanSent(resolveRequest(request, variables, secrets, collection?.auth),
      collectSecrets(request, secrets, collection, variables)).url }
    catch { /* The editor retains incomplete input until the user finishes editing. */ }
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || page !== 'editor' || document.querySelector('dialog[open]')) return
      if (event.key === 'Enter') { event.preventDefault(); if (!activity) void send() }
      if (event.key.toLowerCase() === 's') { event.preventDefault(); chooseSave() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return <div className="app">
    <header className="topbar"><button className="brand quiet" onClick={() => navigate('overview')}><span className="brand-icon" aria-hidden="true">&gt;_</span> API Playground</button>
      <nav aria-label="Разделы"><button className={page === 'overview' ? 'active' : ''} aria-current={page === 'overview' ? 'page' : undefined} onClick={() => navigate('overview')}>Обзор</button>
        <button className={page === 'history' ? 'active' : ''} aria-current={page === 'history' ? 'page' : undefined} onClick={() => navigate('history')}>История</button>
        <button className={page === 'reports' ? 'active' : ''} aria-current={page === 'reports' ? 'page' : undefined} onClick={() => navigate('reports')}>Прогоны</button>
        <button className={page === 'variables' ? 'active' : ''} aria-current={page === 'variables' ? 'page' : undefined} onClick={() => navigate('variables')}>Переменные</button></nav>
      <div className="top-actions">
        <select aria-label="Активное окружение" value={data.environmentId ?? ''} onChange={event => {
          const id = event.target.value
          fire(old => ({ ...old, environmentId: id || undefined }))
        }}><option value="">Без окружения</option>{data.environments.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select>
        <button className="quiet" onClick={() => setLessonOpen(!lessonOpen)} aria-label="Справка и урок" aria-expanded={lessonOpen}>Урок</button>
        <button className="quiet account-button" title="Настройки аккаунта" onClick={() => navigate('settings')}>{user.login}</button>
        <button className="quiet" onClick={() => { if (prepareExit()) void logout().catch(notifyError) }}>Выйти</button>
      </div>
    </header>
    <div className={'work-area' + (lessonOpen ? ' with-lesson' : '')}>
      <Catalog data={data} selected={page === 'collection' ? selection : undefined}
        filterState={prefs.expanded} setExpanded={(id, value) => savePrefs({ expanded: { ...prefs.expanded, [id]: value } })}
        openRequest={openDraft} current={page === 'editor' ? activeId : undefined}
        importSpec={() => setImportOpen(true)} newRequest={newRequest} newCollection={() => void makeCollection()}
        menu={item => setEntryId(item.id)} open={item => { select(item); navigate('collection') }} />
      <main className="workspace">
        {globalError && <p className="error banner" role="alert">{globalError} <button className="quiet" onClick={() => {
          setGlobalError('')
          void api<State>('workspace/state').then(receive).catch(notifyError)
        }}>Обновить</button></p>}
        {!loaded && <p role="status">Открываем рабочее пространство…</p>}
        {loaded && page === 'overview' && <section className="overview">
          <div className="title-row overview-heading">
            <h1>Рабочее пространство</h1>
            <button className="primary" onClick={() => setImportOpen(true)}>Импортировать OpenAPI</button>
          </div>
          {(!data.lesson?.skipped && !lessonOpen && !lesson.done.includes('report')) && <section className="onboarding">
            <div><h2>Первый запрос</h2><p>Отправьте запрос к учебному API «Задачи»</p></div>
            <div className="actions"><button onClick={() => setLessonOpen(true)}>Пройти урок</button>
              <button className="quiet" onClick={() => moveLesson(lesson.step, true)}>Пропустить</button></div>
          </section>}
          <div className="overview-grid">
            <section className="panel list"><h2>Недавние запросы</h2>
              {data.history.length ? data.history.slice(0, 6).map(item => <div className="list-row" key={item.id}>
                <b className={'method ' + item.request.method.toLowerCase()}>{item.request.method}</b>
                <button className="quiet url-label" onClick={() => openHistory(item)}>{item.name}</button><span>{item.response?.status ?? ''}</span></div>) :
                <p className="muted">Запросов пока нет</p>}</section>
          </div>
        </section>}
        {page === 'editor' && <RequestEditor key={activeId ?? 'manual'}
          request={request} change={change} name={name}
          variables={variables} variableHints={hint} inherited={collection?.auth} secretValues={collectSecrets(request, secrets, collection, variables)}
          effectiveUrl={effectiveUrl} references={references} openVariables={() => navigate('variables')}
          response={response} report={checks} active={activity === 'single'} send={() => void send()} cancel={() => controller.current?.abort()}
          save={chooseSave} tab={prefs.tab} setTab={tab => savePrefs({ tab })}
          onCode={() => { if (active && active.collectionId === prefs.lessonCollection) mark('code') }}
          notice={pending ? (notice || 'Черновик сохранён локально. Повторите сохранение для синхронизации.') : notice} saveSecret={storeSecret} />}
        {page === 'collection' && activeCollection && <section className="section">
          <h1>{activeFolder?.name ?? activeCollection.name}</h1>
          <p className="muted">{activeFolder?.description || activeCollection.description}</p>
          <div className="actions">
            <button onClick={() => addFolder(selection!)}>Новая папка</button>
            <button onClick={() => setEntryId(activeFolder?.id ?? activeCollection.id)}>Настройки</button>
            <button className="primary" onClick={() => previewRun(selection!)} disabled={Boolean(activity)}>Прогнать запросы</button>
          </div>
          <div className="panel list">
            {children(data, activeCollection.id, activeFolder?.id).map(entry => <div key={entry.id} className="list-row">
              {'model' in entry ? <><b className={'method ' + entry.model.method.toLowerCase()}>{entry.model.method}</b><button className="quiet" onClick={() => openDraft(entry)}>{entry.name}</button></> :
                <button className="quiet" onClick={() => select({ collectionId: entry.collectionId, parentId: entry.id })}><span className="icon icon-folder" aria-hidden="true" />{entry.name}</button>}
            </div>)}
            {!children(data, activeCollection.id, activeFolder?.id).length && <p className="muted">Папок и запросов пока нет</p>}
          </div>
        </section>}
        {page === 'history' && <section className="section"><h1>История</h1><HistoryView history={data.history} open={openHistory}
          clear={() => fire(old => ({ ...old, history: [] }))} /></section>}
        {page === 'reports' && <section className="section"><div className="title-row"><h1>Прогоны</h1>{activity === 'batch' && <button className="danger" onClick={() => controller.current?.abort()}>Остановить</button>}</div>
          {report && <RunReport report={report} />}
          {data.reports.filter(entry => entry.id !== report?.id).map(entry => <RunReport key={entry.id} report={entry} />)}
          {!data.reports.length && !report && <p className="muted">Запустите коллекцию или папку, чтобы получить отчёт.</p>}
        </section>}
        {page === 'settings' && <section className="section"><h1>Настройки аккаунта</h1><Settings user={user} prepareExit={prepareExit} restart={restartLesson} /></section>}
        {page === 'variables' && <section className="section"><h1>Переменные</h1>
          <div className="panel list"><h2>Общие переменные</h2><Variables variables={data.variables} change={variables => fire(old => ({ ...old, variables }))} setSecret={setSecret} /></div>
          <div className="panel list"><div className="title-row"><h2>Окружения</h2><button onClick={() => {
            const name = prompt('Название окружения')?.trim()
            if (name) fire(old => ({ ...old, environments: [...old.environments, { id: crypto.randomUUID(), name, variables: [] }] }))
          }}>Новое окружение</button></div>
          {data.environments.map(environment => <details key={environment.id}><summary>{environment.name}</summary>
            <Variables variables={environment.variables} setSecret={setSecret} change={variables => fire(old => ({ ...old,
              environments: old.environments.map(item => item.id === environment.id ? { ...item, variables } : item) }))} />
            <button className="danger" onClick={() => confirm('Удалить окружение «' + environment.name + '»?') && fire(old => ({ ...old,
              environments: old.environments.filter(item => item.id !== environment.id), environmentId: old.environmentId === environment.id ? undefined : old.environmentId }))}>Удалить окружение</button>
          </details>)}</div>
        </section>}
      </main>
      {lessonOpen && <Lesson progress={lesson} repository={repository} token={token}
        setToken={value => { setToken(value); setSecret('DEMO_TOKEN', value.trim()) }} verify={() => void verifyDemo()} notice={lessonNotice}
        importSpec={() => setImportOpen(true)} open={step => moveLesson(step)} next={() => lesson.step >= 7 ? setLessonOpen(false) : moveLesson(lesson.step + 1)}
        close={() => setLessonOpen(false)} />}
    </div>
    {importOpen && <OpenApiImport close={() => setImportOpen(false)} imported={importCollection} />}
    {saveOpen && !conflict && <Modal title="Сохранить запрос" close={() => setSaveOpen(false)}>
      <label>Название<input value={saveName} onChange={event => setSaveName(event.target.value)} /></label>
      <PlacementFields data={data} value={target} onChange={setTarget} />
      {notice && <p className="notice">{notice}</p>}
      <div className="actions"><button onClick={() => void makeCollection()}>Новая коллекция</button>
        <button className="primary" disabled={!target.collectionId || !saveName.trim()} onClick={() => void save(target, saveName.trim())}>Сохранить запрос</button></div>
    </Modal>}
    {conflict && <Modal title="Данные изменились" close={() => setConflict(undefined)}>
      <p>Другая вкладка или устройство сохранили более новую версию. Ваш черновик остаётся в редакторе.</p>
      <div className="actions"><button onClick={() => {
        const latest = receive(conflict); const saved = latest.data.requests.find(item => item.id === activeId)
        if (saved) {
          localStorage.removeItem(prefix + 'draft:' + saved.id)
          showEditor(saved.model, saved.name, saved)
        }
        setConflict(undefined); setSaveOpen(false)
      }}>Загрузить актуальное</button><button className="primary" onClick={() => {
        receive(conflict); setConflict(undefined); chooseSave(true)
      }}>Сохранить своё как копию</button></div>
    </Modal>}
    {entry && <EntryDialog key={entry.id} entry={entry} data={data} close={() => setEntryId(undefined)}
      rename={(name, description) => patchEntry(entry, { name, description })} addFolder={() => addFolder('collectionId' in entry ? { collectionId: entry.collectionId, parentId: entry.id } : { collectionId: entry.id })}
      duplicate={() => 'collectionId' in entry ? commit(old => duplicate(old, entry)).then(() => setEntryId(undefined)) : Promise.resolve()}
      move={location => 'collectionId' in entry ? moveEntry(entry, location) : Promise.resolve()}
      remove={() => removeEntry(entry)} reorder={step => 'collectionId' in entry ? reorder(entry, step) : Promise.resolve()}
      changeVariables={variables => patchEntry(entry, { variables })} changeAuth={auth => patchEntry(entry, { auth: cleanAuth(auth) })}
      run={() => previewRun('collectionId' in entry ? { collectionId: entry.collectionId, parentId: entry.id } : { collectionId: entry.id })}
      exportAs={type => {
        if ('collectionId' in entry) return
        try {
          const file = exportCollection(data, entry, type)
          const warnings = 'Экспорт использует выбранное окружение. Эффективные области и авторизация раскрыты для каждого запроса, секреты представлены ссылками.' +
            (file.omitted.length ? '\nПроверки, которые не переносятся:\n' + file.omitted.join('\n') : '')
          if (confirm(warnings + '\nСкачать файл?')) download(file.filename, file.content)
        } catch (error) { setEntryId(undefined); notifyError(error) }
      }} setSecret={storeSecret} />}
    {plan && !activity && <Modal title={'Порядок прогона · ' + plan.name} close={() => setPlan(undefined)}>
      <p>Окружение: {plan.environment}</p>
      <ol className="plan-list">{plan.rows.map(({ item, sent, message, secrets }) => <li key={item.id}>
        <b className={'method ' + item.model.method.toLowerCase()}>{item.model.method}</b>
        <code>{sent ? cleanSent(sent, secrets).url : message}</code>
      </li>)}</ol>
      <div className="actions end"><button onClick={() => setPlan(undefined)}>Отмена</button>
        <button className="primary" onClick={() => void run(plan)}>Начать прогон</button></div>
    </Modal>}
  </div>
}
