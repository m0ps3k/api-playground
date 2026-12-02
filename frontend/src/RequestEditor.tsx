import { useState } from 'react'
import { browserHeader, displayUrl, editUrl, isJson, methods, row, serverUrl, sensitive } from './request.ts'
import { example, sample } from './schemas.ts'
import { code, download, languages, symbolic, type Language } from './output.ts'
import type { Auth, Check, RequestModel, ResponseData, Row, Schema, Variable } from './types.ts'

export type Tab = 'Ответ' | 'Примеры' | 'Код'
type EditorProps = {
  request: RequestModel; change: (request: RequestModel) => void; name: string;
  variables: Variable[]; variableHints: string; inherited?: Auth; secretValues: string[];
  effectiveUrl?: string; references: { name: string; title?: string }[]; openVariables: () => void;
  response?: ResponseData; active: boolean; send: () => void; cancel: () => void; save: () => void;
  tab: Tab; setTab: (tab: Tab) => void; report: Check[]; notice: string; onCode: () => void;
}

function Rows({ title, rows, type, change, hints }: {
  title: string; rows: Row[]; type: 'path' | 'query' | 'headers'; change: (rows: Row[]) => void; hints: string;
}) {
  const update = (index: number, entry: Partial<Row>) => change(rows.map((item, position) => position === index ? { ...item, ...entry } : item))
  return <section className="row-section">
    <h3>{title}</h3>
    {rows.length > 0 && <div className="row-grid headings" aria-hidden="true"><span>Вкл.</span><span>Имя</span><span>Значение</span><span>Секрет</span><span /></div>}
    {rows.map((entry, index) => {
      const locked = type === 'headers' && browserHeader(entry.name)
      const secret = entry.secret || sensitive(entry.name)
      return <div key={index} className="row-grid">
        <input aria-label={'Включить ' + entry.name} type="checkbox" checked={entry.enabled} disabled={type === 'path'}
          onChange={event => update(index, { enabled: event.target.checked })} />
        <input aria-label="Имя параметра" value={entry.name} readOnly={type === 'path'} onChange={event => update(index, { name: event.target.value })} />
        <span className="row-value" title={hints}>
          {entry.values?.length && !secret ? <select aria-label={'Значение ' + entry.name} value={entry.value} onChange={event => update(index, { value: event.target.value })}>
            <option value="">Не выбрано</option>{entry.values.map(value => <option key={String(value)}>{String(value)}</option>)}</select> :
            <input aria-label={'Значение ' + entry.name} value={entry.value}
              type={secret && !entry.value.startsWith('{{') ? 'password' : 'text'} placeholder="{{variable}}"
              onChange={event => update(index, { value: event.target.value })} />}
          {locked && <small className="warning">Управляет браузер</small>}
        </span>
        <input aria-label={'Считать секретом ' + entry.name} type="checkbox" checked={secret} disabled={sensitive(entry.name)}
          onChange={event => update(index, { secret: event.target.checked })} />
        {type !== 'path' && <button className="quiet icon-button" aria-label="Удалить строку" onClick={() => change(rows.filter((_, position) => position !== index))}><span className="icon icon-close" aria-hidden="true" /></button>}
      </div>
    })}
    {type !== 'path' && <button className="quiet icon-action" onClick={() => change([...rows, row()])}><span className="icon icon-plus" aria-hidden="true" />Добавить строку</button>}
  </section>
}

export function AuthEditor({ auth, change, allowInherit = true, saveSecret }: {
  auth: Auth; change: (value: Auth) => void; allowInherit?: boolean; saveSecret?: (name: string, value: string) => void;
}) {
  return <div className="form-grid">
    <label>Режим<select value={auth.mode} onChange={event => change({ ...auth, mode: event.target.value as Auth['mode'] })}>
      {allowInherit && <option value="inherit">Из коллекции</option>}<option value="none">Без авторизации</option><option value="own">Своя</option>
    </select></label>
    {auth.mode === 'own' && <>
      <label>Тип<select value={auth.kind} onChange={event => change({ ...auth, kind: event.target.value as Auth['kind'] })}>
        <option value="bearer">Bearer</option><option value="basic">Basic</option><option value="header">API Key · заголовок</option>
        <option value="query">API Key · query</option>
      </select></label>
      {auth.kind === 'basic' && <label>Пользователь API<input value={auth.username} onChange={event => change({ ...auth, username: event.target.value })} /></label>}
      {(auth.kind === 'header' || auth.kind === 'query') && <label>Имя ключа<input value={auth.name} onChange={event => change({ ...auth, name: event.target.value })} /></label>}
      <label>Значение<input type={auth.value.startsWith('{{') ? 'text' : 'password'} placeholder="Значение или {{API_TOKEN}}"
        value={auth.value} onChange={event => change({ ...auth, value: event.target.value })} /></label>
      {saveSecret && auth.value && !auth.value.startsWith('{{') && <button onClick={() => {
        const name = prompt('Имя переменной для ссылки', 'API_TOKEN')?.trim()
        if (name && /^[\w.-]+$/.test(name)) {
          saveSecret(name, auth.value)
          change({ ...auth, value: '{{' + name + '}}' })
        }
      }}>Сохранить ссылку</button>}
    </>}
  </div>
}

function Field({ name, schema, value, change, depth = 0 }: {
  name: string; schema: Schema; value: unknown; change: (value: unknown) => void; depth?: number;
}) {
  const type = Array.isArray(schema.type) ? schema.type.find(item => item !== 'null') : schema.type
  const nullable = schema.nullable || (Array.isArray(schema.type) && schema.type.includes('null'))
  const complex = schema['x-playground-manual'] || depth > 12
  if (complex) return <p className="warning"><code>{name}</code> — используйте режим JSON.</p>
  const setNull = nullable && <label className="inline"><input type="checkbox" checked={value === null}
    onChange={event => change(event.target.checked ? null : sample(schema, false, false))} /> null</label>
  if (nullable && value === null) return <div className="inline"><span>{name}</span>{setNull}</div>
  if (schema.enum?.length) return <div className="inline"><label>{name}<select value={JSON.stringify(value) ?? ''} onChange={event => change(JSON.parse(event.target.value))}>
    <option value="" disabled>Выберите значение</option>{schema.enum.map(item => <option value={JSON.stringify(item)} key={JSON.stringify(item)}>{JSON.stringify(item)}</option>)}
  </select></label>{setNull}</div>
  if (type === 'object' || schema.properties) {
    const object = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
    return <fieldset><legend>{name}</legend>{setNull}
      {Object.entries(schema.properties ?? {}).filter(([, property]) => !property.readOnly).map(([key, property]) => {
        const required = schema.required?.includes(key)
        const included = Object.hasOwn(object, key)
        return <div className="json-field" key={key}>
          {!required && <label className="inline"><input type="checkbox" checked={included} onChange={event => {
            const next = { ...object }
            if (event.target.checked) next[key] = sample(property, false, false)
            else delete next[key]
            change(next)
          }} />{key}</label>}
          {(required || included) && <Field name={key} schema={property} value={object[key]} depth={depth + 1}
            change={next => change({ ...object, [key]: next })} />}
        </div>
      })}
    </fieldset>
  }
  if (type === 'array') {
    const items: unknown[] = Array.isArray(value) ? value : []
    const item = schema.items ?? {}
    return <fieldset><legend>{name}</legend>{setNull}
      {items.map((entry, index) => <div className="inline" key={index}>
        <Field name={String(index + 1)} schema={item} value={entry} depth={depth + 1}
          change={next => change(items.map((old, i) => i === index ? next : old))} />
        <button className="quiet" onClick={() => change(items.filter((_, i) => i !== index))}>Удалить</button>
      </div>)}
      <button className="icon-action" onClick={() => change([...items, sample(item, false, false)])}><span className="icon icon-plus" aria-hidden="true" />Добавить элемент</button>
    </fieldset>
  }
  const parse = (input: string) => (type === 'integer' || type === 'number') && input && Number.isFinite(Number(input))
    ? Number(input) : type === 'boolean' && ['true', 'false'].includes(input) ? input === 'true' : input
  return <div className="inline"><label>{name}<input value={String(value ?? '')} onChange={event => change(parse(event.target.value))}
    placeholder={type === 'boolean' ? 'true, false или {{variable}}' : '{{variable}}'} /></label>{setNull}</div>
}

function RequestBody({ request, change }: Pick<EditorProps, 'request' | 'change'>) {
  const [form, setForm] = useState(false)
  const [error, setError] = useState('')
  const media = request.binding?.snapshot.requestBody?.content?.[request.contentType]
  const schema = media?.schema
  let value: unknown
  try { value = request.body ? JSON.parse(request.body) : undefined }
  catch { value = undefined }
  const choices = media ? example(media, false, false) : []
  const [exampleIndex, setExampleIndex] = useState(0)
  const changeBody = (body: string) => change({ ...request, body })
  const loadExample = (optional: boolean) => {
    if (request.body && !confirm('Заменить текущее тело запроса примером?')) return
    const next = optional && schema ? sample(schema, true, false) : choices[exampleIndex]?.value
    if (next !== undefined) changeBody(isJson(request.contentType) ? JSON.stringify(next, null, 2) : String(next))
  }
  const override = request.headers.find(header => header.enabled && header.name.toLowerCase() === 'content-type')
  return <section className="row-section">
    <div className="form-grid"><label>Тип содержимого<input list="content-types" placeholder="Без Content-Type" value={request.contentType}
      onChange={event => { setForm(false); change({ ...request, contentType: event.target.value }) }} /></label>
      <datalist id="content-types">{[...new Set(['application/json', 'text/plain', 'application/x-www-form-urlencoded',
        ...Object.keys(request.binding?.snapshot.requestBody?.content ?? {})])].map(type => <option key={type}>{type}</option>)}</datalist>
      <label className="inline"><input type="checkbox" checked={request.bodySecret}
        onChange={event => change({ ...request, bodySecret: event.target.checked })} /> Секретное тело</label></div>
    <p className="muted">Content-Type: <code>{override?.value || request.contentType || 'по правилам Fetch'}</code>
      {override ? ' · строка заголовка' : request.contentType ? ' · настройки тела' : ''}</p>
    {schema && isJson(request.contentType) && <div className="actions">
      <button onClick={() => {
        if (!form && request.body && value === undefined) { setError('Исправьте JSON перед переходом к форме.'); return }
        setError(''); setForm(!form)
      }}>{form ? 'Исходный JSON' : 'Поля по схеме'}</button>
      {choices.length > 1 && <select aria-label="Пример тела" value={exampleIndex} onChange={event => setExampleIndex(Number(event.target.value))}>
        {choices.map((choice, index) => <option key={choice.name} value={index}>{choice.name}</option>)}</select>}
      {choices.length > 0 && <button onClick={() => loadExample(false)}>Подставить пример</button>}
      <button onClick={() => loadExample(true)}>Пример с необязательными полями</button>
    </div>}
    {error && <p className="error">{error}</p>}
    {form && schema ? <Field name="Тело запроса" schema={schema} value={value}
      change={node => changeBody(JSON.stringify(node, null, 2))} /> :
      <label>{isJson(request.contentType) ? 'JSON' : 'Тело запроса'}
        <textarea className="mono" aria-label={isJson(request.contentType) ? 'JSON' : 'Тело запроса'} rows={8} spellCheck={false} value={request.body}
          onChange={event => changeBody(event.target.value)} />
      </label>}
  </section>
}

export function ResponsePanel({ response, report = [] }: { response?: ResponseData; report?: Check[] }) {
  if (!response) return <div className="empty"><p>Отправьте запрос, чтобы увидеть ответ</p></div>
  const messages = { response: '', network: 'Браузер не предоставил ответ. Проверьте адрес, сеть, CORS, протокол и разрешение локальной сети.',
    timeout: 'Превышено время ожидания.', cancelled: 'Вызов отменён.' }
  return <section className="response">
    <div className="response-meta" aria-live="polite">
      <b className={response.status ? (response.status < 400 ? 'good' : 'fail') : 'muted'}>{response.status ?? 'Статус неизвестен'}</b>
      <span>{response.ms} мс</span><span>{response.bytes} байт</span>{response.contentType && <span>{response.contentType}</span>}
    </div>
    {messages[response.outcome] && <p className="warning">{messages[response.outcome]}</p>}
    {response.truncated && <p className="warning">Показано усечённое превью ответа.</p>}
    {response.body ? <pre>{response.body}</pre> : response.outcome === 'response' && <p className="muted">Тело ответа пустое</p>}
    {Object.keys(response.headers).length > 0 && <details><summary>Заголовки ответа</summary><dl>{Object.entries(response.headers).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl></details>}
    {report.length > 0 && <ul className="checks">{report.map(check => <li key={check.name} className={check.outcome}>
      <strong>{check.name} · {check.outcome === 'pass' ? 'Пройдено' : check.outcome === 'skip' ? 'Неприменимо' : check.outcome === 'transport' ? 'Транспортный сбой' : 'Не пройдено'}</strong>
      <span>Ожидалось: {check.expected}</span><span>Фактически: {check.actual}</span></li>)}</ul>}
  </section>
}

function Examples({ request }: { request: RequestModel }) {
  const responses = request.binding?.snapshot.responses ?? {}
  const [status, setStatus] = useState(Object.keys(responses)[0] ?? '')
  const content = responses[status]?.content ?? {}
  const [selected, setSelected] = useState('')
  const type = Object.hasOwn(content, selected) ? selected : Object.keys(content)[0]
  const [optional, setOptional] = useState(false)
  const [index, setIndex] = useState(0)
  const choices = type ? example(content[type], optional, true) : []
  const chosen = choices[index] ?? choices[0]
  return <section>
    {!Object.keys(responses).length ? <p className="muted">Для этого запроса нет спецификации ответа.</p> : <>
      <div className="form-grid"><label>Статус<select value={status} onChange={event => { setStatus(event.target.value); setIndex(0) }}>
        {Object.keys(responses).map(key => <option key={key}>{key}</option>)}</select></label>
        {type && <label>Тип содержимого<select value={type} onChange={event => { setSelected(event.target.value); setIndex(0) }}>
          {Object.keys(content).map(key => <option key={key}>{key}</option>)}</select></label>}
        {choices.length > 1 && <label>Пример<select value={index} onChange={event => setIndex(Number(event.target.value))}>
          {choices.map((choice, i) => <option key={choice.name} value={i}>{choice.name}</option>)}</select></label>}
      </div>
      {chosen ? <>
        <p className="muted">{chosen.source}</p>
        {chosen.source !== 'Спецификация' && <button onClick={() => setOptional(!optional)}>{optional ? 'Только обязательные поля' : 'Добавить необязательные поля'}</button>}
        <pre>{typeof chosen.value === 'string' ? chosen.value : JSON.stringify(chosen.value, null, 2)}</pre>
      </> : <p className="muted">{responses[status]?.description ?? 'Пример отсутствует.'}</p>}
    </>}
  </section>
}

function CodePanel({ request, variables, inherited, name, secretValues, onCode }: Pick<EditorProps, 'request' | 'variables' | 'inherited' | 'name' | 'secretValues' | 'onCode'>) {
  const [language, setLanguage] = useState<Language>('curl')
  const [copied, setCopied] = useState('')
  let generated
  let failure
  try { generated = code(symbolic(request, variables, inherited, secretValues), language, name) }
  catch (error) { failure = error instanceof Error ? error.message : 'Исправьте параметры запроса.' }
  return <section>
    <label>Клиент<select aria-label="Клиент" value={language} onChange={event => { setLanguage(event.target.value as Language); setCopied('') }}>
      {Object.entries(languages).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>
    {generated ? <>
      {generated.variables.length > 0 && <p className="muted">Задайте значения в переменных среды: {generated.variables.join(', ')}.</p>}
      <pre className="commands">{generated.commands}</pre>
      <div className="actions"><button onClick={async () => {
        try { await navigator.clipboard.writeText(generated.source); setCopied('Скопировано'); onCode() }
        catch { setCopied('Буфер обмена недоступен. Скачайте файл.') }
      }}>Копировать</button><button onClick={() => { download(generated.filename, generated.source); onCode() }}>Скачать {generated.filename}</button><span role="status">{copied}</span></div>
      <pre>{generated.source}</pre>
    </> : <p className="warning">{failure}</p>}
  </section>
}

export function RequestEditor(props: EditorProps & { saveSecret: (name: string, value: string) => void }) {
  const { request, change } = props
  const operation = request.binding?.snapshot
  const [input, setInput] = useState('Параметры')
  const [displayEdit, setDisplayEdit] = useState<string>()
  const [baseUrl, setBaseUrl] = useState('')
  const [baseError, setBaseError] = useState('')
  const updateRows = (key: 'path' | 'query' | 'headers') => (rows: Row[]) => change({ ...request, [key]: rows })
  const tabs = ['Параметры', 'Заголовки', 'Тело', 'Авторизация', 'Проверки']
  const resultTabs: Tab[] = ['Ответ', 'Примеры', 'Код']
  const url = displayUrl(request)
  return <div className="editor">
    <section className="editor-top">
      <div className="title-row">
        <div className="editor-title">
          <h1>{props.name || 'Новый запрос'}</h1>
          {operation?.description && <p>{operation.description}</p>}
        </div>
        <button onClick={() => props.save()} aria-keyshortcuts="Control+S Meta+S">Сохранить<span className="shortcut" aria-hidden="true"><kbd>Ctrl</kbd><kbd>S</kbd></span></button>
      </div>
      {operation && operation.servers.length > 0 && <label className="inline">Сервер
        <select aria-label="Сервер" value={operation.servers.find(server => request.url === serverUrl(server).replace(/\/$/, '') + operation.path)?.url ?? ''}
          onChange={event => {
            const server = operation.servers.find(item => item.url === event.target.value)
            if (server) { setDisplayEdit(undefined); change({ ...request, url: serverUrl(server).replace(/\/$/, '') + operation.path }) }
          }}><option value="">Свой базовый URL</option>{operation.servers.map(server => <option key={server.url} value={server.url}>{server.url}</option>)}</select>
      </label>}
      {operation && !/^(?:https?:\/\/|\{\{)/i.test(request.url) && <div className="actions">
        <label>Базовый URL<input placeholder="https://api.example.test" value={baseUrl}
          onChange={event => { setBaseUrl(event.target.value); setBaseError('') }} /></label>
        <button onClick={() => {
          try {
            const base = new URL(baseUrl)
            if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash)
              throw new Error('Invalid base URL')
            setDisplayEdit(undefined)
            change({ ...request, url: base.href.replace(/\/$/, '') + '/' + request.url.replace(/^\//, '') })
          } catch { setBaseError('Укажите базовый HTTP(S)-адрес без query, фрагмента и учётных данных.') }
        }}>Применить адрес</button>
        {baseError && <p className="error">{baseError}</p>}
      </div>}
      <div className="request-line">
        <select aria-label="HTTP-метод" className={'method ' + request.method.toLowerCase()} value={request.method}
          onChange={event => change({ ...request, method: event.target.value })}>{methods.map(method => <option key={method}>{method}</option>)}</select>
        <input className="mono" aria-label="URL запроса" spellCheck={false} placeholder="https://api.example.test/path" title={props.variableHints}
          value={displayEdit ?? url} onChange={event => {
            setDisplayEdit(event.target.value)
            change(editUrl(request, event.target.value))
          }} onBlur={() => setDisplayEdit(undefined)} />
        <button className="primary" onClick={props.active ? props.cancel : props.send} aria-keyshortcuts={props.active ? undefined : 'Control+Enter Meta+Enter'}>
          {props.active ? 'Отменить' : <>Отправить<span className="shortcut" aria-hidden="true"><kbd>Ctrl</kbd><kbd>Enter</kbd></span></>}
        </button>
      </div>
      {props.effectiveUrl && props.effectiveUrl !== url && <p className="muted resolved-url">Итоговый адрес <code>{props.effectiveUrl}</code></p>}
      {props.references.length > 0 && <div className="actions variable-references">
        {props.references.map(reference => reference.title
          ? <code key={reference.name} tabIndex={0} title={reference.title}>{'{{' + reference.name + '}}'}</code>
          : <button key={reference.name} className="quiet warning" onClick={props.openVariables} title="Добавить переменную">
            <code>{'{{' + reference.name + '}}'}</code> · не задана</button>)}
      </div>}
      {props.notice && <p className="notice" role="status">{props.notice}</p>}
    </section>
    <div className="editor-columns">
      <section className="panel editor-pane">
        <nav className="tabs" aria-label="Настройки запроса">{tabs.map(name => <button key={name} className={input === name ? 'active' : ''} aria-pressed={input === name} onClick={() => setInput(name)}>{name}</button>)}</nav>
        <div className="pane-body">
          {input === 'Параметры' && <>
            {request.path.length > 0 && <Rows title="Путь" rows={request.path} type="path" change={updateRows('path')} hints={props.variableHints} />}
            <Rows title="Query" rows={request.query} type="query" change={updateRows('query')} hints={props.variableHints} />
            <details className="editor-help"><summary>Сериализация параметров</summary>
              <ul>
                <li>Значение подставляется прямо в путь. Если в <code>{'/tasks/{id}'}</code> указать <code>id = 1</code>, получится <code>/tasks/1</code>.</li>
                <li>Параметры добавляются после <code>?</code> в виде <code>имя=значение</code>. Например, <code>status = open</code> даёт <code>/tasks?status=open</code>.</li>
                <li>Массив <code>ids = [1, 2]</code> можно передать как <code>?ids=1&amp;ids=2</code> или как <code>?ids=1,2</code>. Какой вариант использовать, задаёт <code>explode</code> в OpenAPI.</li>
                <li>Если снять галочку у строки <code>status</code>, параметр исчезнет из отправляемого URL.</li>
              </ul>
            </details>
          </>}
          {input === 'Заголовки' && <Rows title="Заголовки HTTP" rows={request.headers} type="headers" change={updateRows('headers')} hints={props.variableHints} />}
          {input === 'Тело' && <RequestBody request={request} change={change} />}
          {input === 'Авторизация' && <>
            <AuthEditor auth={request.auth} change={auth => change({ ...request, auth })} saveSecret={props.saveSecret} />
            {request.auth.mode === 'own' && <p className="muted editor-help">Секреты хранятся в этой вкладке. При экспорте используются ссылки.</p>}
          </>}
          {input === 'Проверки' && <div className="form-grid">
            <label>Ожидаемый статус<input type="number" min="100" max="599" placeholder="Выключена" value={request.checks.status ?? ''}
              onChange={event => change({ ...request, checks: { ...request.checks, status: event.target.value === '' ? undefined : Number(event.target.value) } })} /></label>
            <label>Максимальное время, мс<input type="number" min="0" placeholder="Выключена" value={request.checks.ms ?? ''}
              onChange={event => change({ ...request, checks: { ...request.checks, ms: event.target.value === '' ? undefined : Number(event.target.value) } })} /></label>
            <label className="inline"><input type="checkbox" checked={request.checks.schema}
              onChange={event => change({ ...request, checks: { ...request.checks, schema: event.target.checked } })} /> JSON-схема</label>
            <label>Тайм-аут, мс<input type="number" min="1" max="300000" value={request.timeout}
              onChange={event => change({ ...request, timeout: Number(event.target.value) })} /></label>
            {request.checks.schema && !operation && <label className="wide">Схема ответа<textarea className="mono" rows={6} value={request.checks.manual}
              onChange={event => change({ ...request, checks: { ...request.checks, manual: event.target.value } })} /></label>}
          </div>}
        </div>
      </section>
      <section className="panel editor-pane">
        <nav className="tabs" aria-label="Результат запроса">{resultTabs.map(name => <button key={name} className={props.tab === name ? 'active' : ''} aria-pressed={props.tab === name} onClick={() => props.setTab(name)}>{name}</button>)}</nav>
        <div className="pane-body">
          {props.tab === 'Ответ' && <ResponsePanel response={props.response} report={props.report} />}
          {props.tab === 'Примеры' && <div className="compare"><Examples request={request} /><section><h3>Фактический ответ</h3><ResponsePanel response={props.response} /></section></div>}
          {props.tab === 'Код' && <CodePanel {...props} />}
        </div>
      </section>
    </div>
  </div>
}
