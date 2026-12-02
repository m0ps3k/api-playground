import { useState } from 'react'
import { sensitive } from './request.ts'
import { Modal } from './Import.tsx'
import { AuthEditor, ResponsePanel } from './RequestEditor.tsx'
import { errorText } from './api.ts'
import { children, descendants, variableLayers } from './workspace.ts'
import type { Entry, Selection } from './Catalog.tsx'
import type { Collection, Folder, History, Placement, Report, SavedRequest, Variable, Workspace } from './types.ts'

export function Variables({ variables, change, setSecret }: { variables: Variable[]; change: (data: Variable[]) => void; setSecret: (name: string, value: string) => void }) {
  const [name, setName] = useState('')
  const [value, setValue] = useState('')
  const [secret, toggleSecret] = useState(false)
  const [error, setError] = useState('')
  function add() {
    const key = name.trim()
    if (!/^[\w.-]+$/.test(key) || key === '__proto__') { setError('Используйте буквы латиницы, цифры, точку, дефис или подчёркивание.'); return }
    const masked = secret || sensitive(key)
    if (masked) setSecret(key, value)
    change([...variables.filter(item => item.name !== key), { name: key, value: masked ? '' : value, secret: masked }])
    setName(''); setValue(''); setError('')
  }
  return <section className="variables">
    {variables.map(item => <div className="variable-line" key={item.name}>
      <button className="quiet" title="Редактировать" onClick={() => { setName(item.name); setValue(item.value); toggleSecret(item.secret) }}><code>{'{{' + item.name + '}}'}</code></button>
      <span>{item.secret ? 'Секрет во вкладке' : item.value || 'Пустая строка'}</span>
      <button className="quiet icon-button" aria-label={'Удалить ' + item.name} onClick={() => {
        if (item.secret) setSecret(item.name, '')
        change(variables.filter(old => old.name !== item.name))
      }}><span className="icon icon-close" aria-hidden="true" /></button></div>)}
    <div className="form-grid">
      <label>Имя<input value={name} onChange={event => setName(event.target.value)} /></label>
      <label>Значение<input type={secret ? 'password' : 'text'} value={value} onChange={event => setValue(event.target.value)} /></label>
      <label className="inline"><input type="checkbox" checked={secret} onChange={event => toggleSecret(event.target.checked)} /> Секрет</label>
      <button onClick={add} disabled={!name.trim()}>Сохранить переменную</button>
    </div>{error && <p className="error">{error}</p>}
  </section>
}

export function PlacementFields({ data, value, onChange, exclude }: { data: Workspace; value: Selection; onChange: (selection: Selection) => void; exclude?: Folder }) {
  const blocked = new Set<string>()
  if (exclude) {
    const visit = (id: string) => { blocked.add(id); for (const folder of data.folders.filter(item => item.parentId === id)) visit(folder.id) }
    visit(exclude.id)
  }
  const folderName = (item: Folder): string => {
    const parent = data.folders.find(row => row.id === item.parentId)
    return parent ? folderName(parent) + ' / ' + item.name : item.name
  }
  return <div className="form-grid">
    <label>Коллекция<select aria-label="Коллекция" value={value.collectionId} onChange={event => onChange({ collectionId: event.target.value })}>
      <option value="">Выберите коллекцию</option>{data.collections.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
    {value.collectionId && <label>Папка<select aria-label="Папка" value={value.parentId ?? ''} onChange={event => onChange({ ...value, parentId: event.target.value || undefined })}>
      <option value="">Корень коллекции</option>
      {data.folders.filter(item => item.collectionId === value.collectionId && !blocked.has(item.id)).map(item =>
        <option value={item.id} key={item.id}>{folderName(item)}</option>)}</select></label>}
  </div>
}

export function EntryDialog({ entry, data, close, rename, addFolder, duplicate, move, remove, reorder, changeVariables, changeAuth,
  run, exportAs, setSecret }: {
  entry: Entry; data: Workspace; close: () => void;
  rename: (name: string, description: string) => Promise<void>; addFolder: () => void; duplicate: () => Promise<void>;
  move: (placement: Selection) => Promise<void>; remove: () => Promise<void>; reorder: (step: number) => Promise<void>;
  changeVariables: (data: Variable[]) => Promise<void>; changeAuth: (auth: Collection['auth']) => Promise<void>;
  run: () => void; exportAs: (type: 'postman' | 'insomnia') => void; setSecret: (name: string, value: string) => void;
}) {
  const [name, setName] = useState(entry.name)
  const [description, setDescription] = useState(entry.description)
  const [placement, setPlacement] = useState<Selection>('collectionId' in entry ? entry : { collectionId: entry.id })
  const [auth, setAuth] = useState(!('collectionId' in entry) ? entry.auth : undefined)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const action = async (fn: () => Promise<void>) => {
    setError(''); setBusy(true)
    try { await fn() }
    catch (failure) { setError(errorText(failure)) }
    finally { setBusy(false) }
  }
  const isPlaced = 'collectionId' in entry
  const isRequest = 'model' in entry
  function moveEntry() {
    if (!('collectionId' in entry)) return
    const collection = (id: string) => data.collections.find(item => item.id === id)
    const describe = (location: Selection) => {
      const byName = new Map<string, string>()
      for (const layer of variableLayers(data, collection(location.collectionId), location.parentId))
        for (const variable of layer.variables) if (!byName.has(variable.name)) byName.set(variable.name, variable.secret ? layer.label + ' · секрет' : layer.label + ' · ' + variable.value)
      return byName
    }
    const before = describe(entry), after = describe(placement)
    const changes = [...new Set([...before.keys(), ...after.keys()])].filter(key => before.get(key) !== after.get(key))
      .map(key => key + ': ' + (before.get(key) ?? 'отсутствует') + ' → ' + (after.get(key) ?? 'отсутствует'))
    if (confirm(changes.length ? 'Изменятся переменные:\n' + changes.join('\n') + '\nПеренести?' : 'Перенести без изменений переменных?'))
      void action(() => move(placement))
  }
  return <Modal title={entry.name} close={close}>
    <fieldset disabled={busy}>
      <div className="form-grid"><label>Название<input value={name} maxLength={200} onChange={event => setName(event.target.value)} /></label>
        <label>Описание<input value={description} onChange={event => setDescription(event.target.value)} /></label></div>
      <button onClick={() => void action(() => rename(name.trim(), description))} disabled={!name.trim()}>Сохранить название и описание</button>
      {!isRequest && <><h3>Переменные</h3><Variables variables={entry.variables} change={value => void action(() => changeVariables(value))} setSecret={setSecret} /></>}
      {!isPlaced && auth && <><h3>Авторизация коллекции</h3><AuthEditor auth={auth} change={setAuth}
        allowInherit={false} saveSecret={setSecret} />
        <button onClick={() => {
          if (auth.mode === 'own' && !auth.value.startsWith('{{')) { setError('Создайте ссылку на секрет, затем сохраните авторизацию.'); return }
          void action(() => changeAuth(auth))
        }}>Сохранить авторизацию</button></>}
      {!isRequest && <div className="actions"><button onClick={addFolder}>Новая папка</button><button onClick={run}>Прогнать запросы</button></div>}
      {!isPlaced && <section aria-label="Экспорт коллекции">
        <h3>Экспорт</h3>
        <div className="actions"><button onClick={() => exportAs('postman')}>Postman JSON</button>
          <button onClick={() => exportAs('insomnia')}>Insomnia YAML</button></div>
      </section>}
      {isPlaced && <>
        <h3>Перемещение</h3>
        <PlacementFields data={data} value={placement} onChange={setPlacement} exclude={'variables' in entry ? entry : undefined} />
        <div className="actions"><button onClick={moveEntry} disabled={!placement.collectionId ||
          placement.collectionId === entry.collectionId && placement.parentId === entry.parentId}>Перенести</button>
          <button onClick={() => void action(() => reorder(-1))}>Выше</button><button onClick={() => void action(() => reorder(1))}>Ниже</button>
          <button onClick={() => void action(duplicate)}>Дублировать</button></div>
      </>}
      <button className="danger" onClick={() => {
        const count = isRequest ? 1 : descendants(data, isPlaced ? entry.collectionId : entry.id, isPlaced ? entry.id : undefined).length
        if (confirm('Удалить «' + entry.name + '»? Запросов: ' + count + '. История сохранится.')) void action(remove)
      }}>Удалить</button>
    </fieldset>
    {error && <p className="error" role="alert">{error}</p>}
  </Modal>
}

export const outcomeText = { pass: 'Пройдено', fail: 'Не пройдено', unchecked: 'Выполнен без проверок',
  stopped: 'Не выполнялся', running: 'Выполняется' }

export function RunReport({ report }: { report: Report }) {
  const counts = Object.entries(outcomeText).filter(([outcome]) => outcome !== 'running').map(([outcome, label]) => ({
    label, count: report.rows.filter(row => row.outcome === outcome).length,
  }))
  return <article className="panel report">
    <h3>{report.name}</h3><p className="muted">{new Date(report.at).toLocaleString('ru-RU')} · {report.environment}</p>
    <div className="actions counts">{counts.map(item => <span key={item.label}>{item.label} <b>{item.count}</b></span>)}</div>
    {report.rows.map((row, index) => <details className="run-row" key={index}><summary>
      <b className={'method ' + row.method.toLowerCase()}>{row.method}</b>{row.name} <strong className={row.outcome}>{outcomeText[row.outcome]}</strong>
    </summary><p className="mono">{row.url}</p>
      {row.response && <ResponsePanel response={row.response} report={row.checks} />}
      {!row.response && row.checks[0] && <p className="warning">{row.checks[0].actual}</p>}
    </details>)}
  </article>
}

export function HistoryView({ history, open, clear }: { history: History[]; open: (entry: History) => void; clear: () => void }) {
  const [filter, setFilter] = useState('')
  const term = filter.trim().toLowerCase()
  return <section className="panel list">
    <div className="title-row"><input type="search" aria-label="Фильтр истории" placeholder="Метод, адрес или статус" value={filter} onChange={event => setFilter(event.target.value)} />
      <button onClick={() => confirm('Очистить историю вызовов?') && clear()} disabled={!history.length}>Очистить историю</button></div>
    {history.filter(item => (item.request.method + ' ' + item.sent.url + ' ' + (item.response?.status ?? '')).toLowerCase().includes(term)).map(item =>
      <div className="list-row" key={item.id}><b className={'method ' + item.request.method.toLowerCase()}>{item.request.method}</b>
        <button className="quiet url-label" onClick={() => open(item)}>{item.sent.url}</button>
        <span>{item.response?.status ?? item.response?.outcome ?? 'Начат'}</span>
        <time>{new Date(item.at).toLocaleString('ru-RU')}</time></div>)}
    {!history.length && <p className="muted">История пуста.</p>}
  </section>
}

export function nextOrder(data: Workspace, placement: Pick<Placement, 'collectionId' | 'parentId'>) {
  return Math.max(-1, ...children(data, placement.collectionId, placement.parentId).map(item => item.order)) + 1
}

export function updatePlacement(data: Workspace, entry: Folder | SavedRequest, patch: Partial<Placement>): Workspace {
  return 'model' in entry
    ? { ...data, requests: data.requests.map(item => item.id === entry.id ? { ...item, ...patch } : item) }
    : { ...data, folders: data.folders.map(item => item.id === entry.id ? { ...item, ...patch } : item) }
}
