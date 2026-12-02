import type { Auth, EffectiveRequest, Operation, RequestModel, ResponseData, Row, Schema, Variable } from './types.ts'
import { example, sample } from './schemas.ts'

export const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']
export const sensitive = (name: string) => /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|api[_-]?key|password|(?:access|refresh|api|demo|bearer)[_-]?token|token|(?:client[_-]?)?secret)$/i.test(name)
const reference = /\{\{([\w.-]+)\}\}/g
const isReference = (text: string) => /^\{\{[\w.-]+\}\}$/.test(text)
const validHeaderName = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/
export const browserHeader = (name: string) => /^(accept-charset|accept-encoding|access-control-request-.*|connection|content-length|cookie2?|date|dnt|expect|host|keep-alive|origin|referer|te|trailer|transfer-encoding|upgrade|via|user-agent|proxy-.*|sec-.*)$/i.test(name)
export const row = (name = '', value = '', enabled = true): Row => ({ name, value, enabled, secret: false })
export const noAuth = (): Auth => ({ mode: 'none', kind: 'bearer', name: '', value: '', username: '' })
export const blank = (): RequestModel => ({
  method: 'GET', url: '', query: [], path: [], headers: [], body: '', contentType: '',
  timeout: 15_000, auth: { ...noAuth(), mode: 'inherit' }, bodySecret: false, checks: { schema: false, manual: '' },
})
export const serverUrl = (server: NonNullable<Operation['servers'][number]>) =>
  server.url.replace(/\{([^{}]+)\}/g, (original, key: string) => server.variables?.[key]?.default ?? original)

export function requestServer(address: string, operationPath?: string): string | undefined {
  const url = URL.parse(address)
  if (!url || !['http:', 'https:'].includes(url.protocol)) return undefined

  const path = operationPath && URL.parse(operationPath, url.origin)?.pathname
  const base = path && url.pathname.endsWith(path) ? url.pathname.slice(0, -path.length) : ''
  return url.origin + base
}

export function operationRequest(operation: Operation): RequestModel {
  const request = blank()
  request.method = operation.method
  const base = operation.servers[0] ? serverUrl(operation.servers[0]) : ''
  request.url = base.replace(/\/$/, '') + operation.path
  for (const parameter of operation.parameters) {
    if (parameter.in === 'cookie' || (parameter.style && !['simple', 'form'].includes(parameter.style))) continue
    const initial = parameter.example ?? parameter.schema?.default ?? (parameter.required ? sample(parameter.schema ?? {}, false, false) : '')
    const array = Array.isArray(initial)
    const value = array ? initial.map(String).join(',') : initial == null ? '' : String(initial)
    const entry = { ...row(parameter.name, value, Boolean(parameter.required || value)), required: parameter.required,
      secret: sensitive(parameter.name), values: parameter.schema?.enum,
      explode: parameter.schema?.type === 'array' && parameter.in === 'query' && parameter.explode !== false }
    if (parameter.in === 'path') request.path.push(entry)
    if (parameter.in === 'query') request.query.push(entry)
    if (parameter.in === 'header') request.headers.push(entry)
  }
  const media = Object.entries(operation.requestBody?.content ?? {})[0]
  if (media) {
    request.contentType = media[0]
    const initial = example(media[1], false, false)[0]?.value
    request.body = isJson(media[0]) && initial !== undefined ? JSON.stringify(initial, null, 2) :
      media[0] === 'application/x-www-form-urlencoded' && initial && typeof initial === 'object'
        ? new URLSearchParams(Object.entries(initial).map(([name, value]) => [name, String(value)])).toString()
        : typeof initial === 'string' ? initial : ''
  }
  const firstSecurity = Object.keys(operation.security?.[0] ?? {})[0]
  const scheme = operation.securitySchemes?.[firstSecurity]
  if (scheme?.type === 'http' && (scheme.scheme === 'bearer' || scheme.scheme === 'basic'))
    request.auth = { ...noAuth(), mode: 'own', kind: scheme.scheme }
  if (scheme?.type === 'apiKey' && (scheme.in === 'header' || scheme.in === 'query'))
    request.auth = { ...noAuth(), mode: 'own', kind: scheme.in, name: scheme.name ?? 'X-API-Key' }
  return request
}

export function editUrl(request: RequestModel, input: string): RequestModel {
  const [pathWithQuery, ...fragment] = input.split('#')
  const index = pathWithQuery.indexOf('?')
  const base = index === -1 ? pathWithQuery : pathWithQuery.slice(0, index)
  const query = index === -1 ? [] : [...new URLSearchParams(pathWithQuery.slice(index + 1))]
    .map(([name, value]) => ({ ...row(name, value), secret: sensitive(name) || request.query.some(entry => entry.secret && entry.name === name) }))
  return { ...request, url: base + (fragment.length ? '#' + fragment.join('#') : ''), query: [...query, ...request.query.filter(entry => !entry.enabled)] }
}

export function displayUrl(request: RequestModel): string {
  const [base, fragment] = request.url.split('#', 2)
  const query = request.query.filter(entry => entry.enabled && entry.name)
    .map(entry => encodeURIComponent(entry.name) + '=' + encodeURIComponent(entry.value).replace(/%7B%7B([%\w.-]+)%7D%7D/g, '{{$1}}')).join('&')
  return base + (query ? '?' + query : '') + (fragment ? '#' + fragment : '')
}

export const isJson = (type: string) => /(?:[/+]json)(?:\s*;|$)/i.test(type)
const b64 = (value: string) => btoa(Array.from(new TextEncoder().encode(value), byte => String.fromCharCode(byte)).join(''))

export function resolveRequest(request: RequestModel, variables: Variable[], secrets: Record<string, string>, inherited?: Auth): EffectiveRequest {
  const expand = (value: string, encode: (item: string, index: number) => string = item => item) =>
    value.replace(reference, (_, name: string, index: number) => {
      const match = variables.find(item => item.name === name)
      const inMemory = Object.hasOwn(secrets, name) ? secrets[name] : undefined
      const found = match?.secret ? inMemory : match?.value ?? inMemory
      if (found === undefined) throw new Error('Создайте переменную {{' + name + '}} или введите её значение.')
      return encode(found, index)
    })
  const values = request.path.filter(entry => entry.enabled)
  let base = expand(request.url, (value, index) => {
    const boundary = request.url.indexOf('/', request.url.indexOf('://') + 3)
    const authority = request.url.includes('://') && (boundary === -1 || index < boundary)
    return (index === 0 && /^https?:\/\//i.test(value)) || authority ? value : encodeURIComponent(value)
  })
  base = base.replace(/\{([^{}]+)\}/g, (_, name: string) => {
    const item = values.find(entry => entry.name === name)
    const value = item && expand(item.value)
    if (!value) throw new Error('Заполните параметр пути ' + name)
    return encodeURIComponent(value)
  })
  let url: URL
  try { url = new URL(base) }
  catch { throw new Error('Введите абсолютный базовый URL с http:// или https://.') }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    throw new Error('Допустим HTTP(S)-адрес без логина и пароля.')
  url.hash = ''
  const timeout = Number.isFinite(request.timeout) && request.timeout > 0
    ? Math.min(300_000, request.timeout) : 15_000
  const effective: EffectiveRequest = { url: '', method: request.method, headers: [], timeout }
  for (const entry of request.query.filter(entry => entry.enabled && entry.name)) {
    const value = expand(entry.value)
    for (const part of entry.explode ? value.split(',') : [value]) url.searchParams.append(expand(entry.name), part)
  }
  const setHeader = (name: string, value: string) => {
    if (!validHeaderName.test(name) || /[\r\n]/.test(value)) throw new Error('Некорректный заголовок ' + name)
    if (browserHeader(name) || (name.toLowerCase() === 'x-http-method-override' && /^(connect|trace|track)$/i.test(value))) return
    const index = effective.headers.findIndex(entry => entry[0].toLowerCase() === name.toLowerCase())
    if (index >= 0) effective.headers[index][1] = value
    else effective.headers.push([name, value])
  }
  for (const entry of request.headers.filter(entry => entry.enabled && entry.name))
    setHeader(expand(entry.name), expand(entry.value))
  const auth = request.auth.mode === 'inherit' ? inherited : request.auth
  if (auth?.mode === 'own') {
    const value = expand(auth.value)
    if (!value) throw new Error('Введите значение целевой авторизации.')
    if (auth.kind === 'bearer') setHeader('Authorization', 'Bearer ' + value)
    if (auth.kind === 'basic') setHeader('Authorization', 'Basic ' + b64(expand(auth.username) + ':' + value))
    if (auth.kind === 'header') setHeader(expand(auth.name), value)
    if (auth.kind === 'query') url.searchParams.set(expand(auth.name), value)
  }
  effective.url = url.href
  if (!['GET', 'HEAD'].includes(request.method) && request.body) {
    const type = effective.headers.find(([name]) => name.toLowerCase() === 'content-type')?.[1] || request.contentType
    if (type && !effective.headers.some(([name]) => name.toLowerCase() === 'content-type')) setHeader('Content-Type', type)
    if (isJson(type)) {
      let body: unknown
      try { body = JSON.parse(request.body) }
      catch { throw new Error('В теле запроса некорректный JSON.') }
      function expandJson(value: unknown, schema?: Schema): unknown {
        if (typeof value === 'string') {
          const result = expand(value)
          if (!schema || !isReference(value)) return result
          const types = Array.isArray(schema.type) ? schema.type : [schema.type]
          if (result === 'null' && (schema.nullable || types.includes('null'))) return null
          if (types.includes('boolean') && (result === 'false' || result === 'true')) return result === 'true'
          if ((types.includes('number') || types.includes('integer')) &&
              /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(result) && Number.isFinite(Number(result))) return Number(result)
          return result
        }
        if (Array.isArray(value)) return value.map(item => expandJson(item, schema?.items))
        if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, child]) =>
          [expand(key), expandJson(child, schema?.properties?.[key])]))
        return value
      }
      const schema = request.binding?.snapshot.requestBody?.content?.[type]?.schema
      effective.body = /\{\{[\w.-]+\}\}/.test(request.body) ? JSON.stringify(expandJson(body, schema)) : request.body
    } else if (type === 'application/x-www-form-urlencoded') {
      effective.body = new URLSearchParams([...new URLSearchParams(request.body)].map(([key, value]) => [expand(key), expand(value)])).toString()
    } else effective.body = expand(request.body)
  }
  return effective
}

export function mask(value: string, secrets: string[]): string {
  const variants = new Set(secrets.filter(Boolean).flatMap(secret => [
    secret, encodeURIComponent(secret), new URLSearchParams([['v', secret]]).toString().slice(2), JSON.stringify(secret).slice(1, -1),
  ]))
  for (const secret of [...variants].filter(Boolean).sort((a, b) => b.length - a.length))
    value = value.replaceAll(secret, '[скрыто]')
  return value
}

export function cleanBody(body: string, secrets: string[]): string {
  const text = mask(body, secrets)
  try {
    let masked = false
    const json: unknown = JSON.parse(text, (key, value: unknown) => {
      if (!sensitive(key) || (typeof value === 'string' && isReference(value))) return value
      masked = true
      return '[скрыто]'
    })
    return masked ? JSON.stringify(json, null, 2) : text
  } catch {
    for (const match of text.matchAll(/("(?:[^"\\]|\\.)*")\s*:/g)) {
      try { if (sensitive(JSON.parse(match[1]))) return '[Секрет скрыт в незавершённом JSON]' }
      catch { /* The raw key may also be incomplete. */ }
    }
    return text.replace(/(^|&)([^=&]+)=([^&]*)/g, (full, sep: string, key: string, value: string) => {
      const field = new URLSearchParams(key + '=' + value).entries().next().value
      return field && sensitive(field[0]) && !isReference(field[1]) ? sep + key + '=[скрыто]' : full
    })
  }
}

export function bodySecrets(body: string, fullySecret: boolean): string[] {
  const values: string[] = []
  function visit(value: unknown, secret: boolean) {
    if (typeof value === 'string') {
      if (secret && value && !isReference(value)) values.push(value)
    } else if (Array.isArray(value)) {
      for (const entry of value) visit(entry, secret)
    } else if (value && typeof value === 'object') {
      for (const [name, entry] of Object.entries(value)) visit(entry, secret || sensitive(name))
    } else if (secret && value !== null && value !== undefined) values.push(String(value))
  }
  try { visit(JSON.parse(body), fullySecret) }
  catch {
    for (const [name, value] of new URLSearchParams(body))
      if (value && !isReference(value) && (fullySecret || sensitive(name))) values.push(value)
  }
  return values
}

export function cleanAuth(auth: Auth): Auth {
  return { ...auth, value: isReference(auth.value) ? auth.value : '', username: isReference(auth.username) ? auth.username : '' }
}

export function cleanRequest(request: RequestModel, secrets: string[]): RequestModel {
  const scrub = (rows: Row[]) => rows.map(entry => ({ ...entry,
    value: (entry.secret || sensitive(entry.name)) && !isReference(entry.value) ? '' : mask(entry.value, secrets) }))
  return { ...request, url: /https?:\/\/[^/]*@/i.test(request.url) ? '' : mask(request.url, secrets),
    query: scrub(request.query), path: scrub(request.path), headers: scrub(request.headers),
    body: request.bodySecret ? '' : cleanBody(request.body, secrets), auth: cleanAuth(request.auth) }
}

export function cleanResult(response: ResponseData, secrets: string[]): ResponseData {
  return { ...response, body: cleanBody(response.body, secrets),
    headers: Object.fromEntries(Object.entries(response.headers).map(([name, value]) =>
      [name, sensitive(name) ? '[скрыто]' : mask(value, secrets)])) }
}

export function cleanSent(sent: EffectiveRequest, secrets: string[]): EffectiveRequest {
  const url = new URL(sent.url)
  const query = [...url.searchParams]
  url.search = ''
  for (const [name, value] of query) url.searchParams.append(name, sensitive(name) ? '[скрыто]' : mask(value, secrets))
  return { ...sent, url: mask(url.href, secrets), body: sent.body === undefined ? undefined : cleanBody(sent.body, secrets),
    headers: sent.headers.map(([name, value]) => [name, sensitive(name) ? '[скрыто]' : mask(value, secrets)]) }
}

export async function execute(request: EffectiveRequest, cancellation: AbortSignal): Promise<ResponseData> {
  const time = performance.now()
  const timeout = AbortSignal.timeout(Math.max(1, Math.min(300_000, request.timeout || 15_000)))
  const clock = () => Math.round(performance.now() - time)
  const state: ResponseData = { outcome: 'response', body: '', headers: {}, bytes: 0, ms: 0, contentType: '', truncated: false }
  try {
    const response = await fetch(request.url, { method: request.method, headers: request.headers, body: request.body,
      credentials: 'omit', signal: AbortSignal.any([cancellation, timeout]) })
    state.status = response.status
    state.headers = Object.fromEntries(response.headers.entries())
    state.contentType = response.headers.get('content-type') ?? ''
    if (!response.body) return { ...state, ms: clock() }
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    const limit = 131_072
    const binary = Boolean(state.contentType) && !/^(text\/)|json|xml|form-urlencoded/i.test(state.contentType)
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        const part = value.subarray(0, Math.max(0, (binary ? 64 : limit) - state.bytes))
        state.bytes += value.length
        state.body += binary ? Array.from(part, byte => byte.toString(16).padStart(2, '0')).join(' ') + ' ' : decoder.decode(part, { stream: true })
        if (state.bytes > (binary ? 64 : limit)) {
          state.truncated = true
          await reader.cancel()
          break
        }
      }
    } finally { reader.releaseLock() }
    state.body += decoder.decode()
    if (isJson(state.contentType) && !state.truncated) {
      try { state.body = JSON.stringify(JSON.parse(state.body), null, 2) } catch { /* The raw body is needed for diagnosis. */ }
    }
  } catch {
    state.outcome = cancellation.aborted ? 'cancelled' : timeout.aborted ? 'timeout' : 'network'
  }
  return { ...state, ms: clock() }
}
