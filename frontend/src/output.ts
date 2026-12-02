import { stringify } from 'yaml'
import { cleanBody, isJson, resolveRequest, sensitive } from './request.ts'
import { children, descendants, scope } from './workspace.ts'
import type { Auth, Collection, EffectiveRequest, RequestModel, Row, Variable, Workspace } from './types.ts'

export const languages = { curl: 'cURL · Bash', python: 'Python requests', node: 'Node.js fetch',
  go: 'Go net/http', csharp: 'C# HttpClient' }
export type Language = keyof typeof languages
type Symbolic = EffectiveRequest & { basic?: { username: string; password: string }; bodyFormat?: string; variables: string[] }
const marker = /__AP_SECRET_([A-Z0-9_]+?)__/g
const isRef = (value: string) => /^\{\{[\w.-]+\}\}$/.test(value)
const envName = (value: string) => value.toUpperCase().replace(/[^A-Z0-9_]/g, '_').replace(/^([0-9])/, 'API_$1')

export function symbolic(original: RequestModel, variables: Variable[], inherited?: Auth, known: string[] = []): Symbolic {
  const request = structuredClone(original)
  const values: Record<string, string> = Object.create(null)
  const used = new Set<string>()
  const reserve = (name: string) => {
    const key = envName(name) || 'API_TOKEN'
    if (!/^[\w.-]+$/.test(name)) name = key
    used.add(key)
    values[name] = '__AP_SECRET_' + key + '__'
    return '{{' + name + '}}'
  }
  for (const variable of variables) if (variable.secret) reserve(variable.name)
  const protectValue = (value: string, fallback: string) => reserve(isRef(value) ? value.slice(2, -2) : fallback)
  const protect = (rows: Row[]) => rows.map(row => ({ ...row,
    value: row.enabled && (row.secret || sensitive(row.name)) ? protectValue(row.value, row.name || 'API_TOKEN') : row.value }))
  request.query = protect(request.query)
  request.path = protect(request.path)
  request.headers = protect(request.headers)
  const activeAuth = structuredClone(original.auth.mode === 'inherit' ? inherited : original.auth)
  let basic: Symbolic['basic']
  if (activeAuth?.mode === 'own') {
    activeAuth.value = protectValue(activeAuth.value, 'API_TOKEN')
    if (activeAuth.kind === 'basic') {
      const component = (input: string, fallback: string) => {
        const ref = protectValue(input, fallback)
        return values[ref.slice(2, -2)]
      }
      basic = { username: component(activeAuth.username, 'API_USERNAME'), password: component(activeAuth.value, 'API_TOKEN') }
      activeAuth.mode = 'none'
    }
    request.auth = activeAuth
  }
  const wholeBody = request.bodySecret && request.body
  request.body = wholeBody ? '' : cleanBody(request.body, known)
  const declaredType = request.headers.find(header => header.enabled && header.name.toLowerCase() === 'content-type')?.value || request.contentType
  if (isJson(declaredType) && request.body) {
    try {
      let changed = false
      const body = JSON.parse(request.body, (key, value: unknown) => {
        if (!sensitive(key)) return value
        if (typeof value === 'string' && isRef(value)) return protectValue(value, key)
        changed = true
        return reserve(key)
      })
      if (changed) request.body = JSON.stringify(body)
    } catch { throw new Error('В теле запроса некорректный JSON.') }
  }
  const effective = resolveRequest(request, variables.map(variable =>
    Object.hasOwn(values, variable.name) ? { ...variable, secret: true } : variable), values, activeAuth)
  if (basic) effective.headers = effective.headers.filter(([name]) => name.toLowerCase() !== 'authorization')
  if (wholeBody && !['GET', 'HEAD'].includes(request.method)) {
    const name = reserve('REQUEST_BODY').slice(2, -2)
    effective.body = values[name]
    if (request.contentType && !effective.headers.some(([key]) => key.toLowerCase() === 'content-type'))
      effective.headers.push(['Content-Type', request.contentType])
  }
  const present = JSON.stringify({ effective, basic })
  const effectiveType = effective.headers.find(([name]) => name.toLowerCase() === 'content-type')?.[1]
  return { ...effective, basic, bodyFormat: wholeBody ? 'raw' : effectiveType,
    variables: [...used].filter(name => present.includes('__AP_SECRET_' + name + '__')) }
}

export function code(request: Symbolic, language: Language, operation: string) {
  const name = operation.toLowerCase().replace(/[^\p{L}\p{N}-]+/gu, '-').replace(/^-|-$/g, '') || 'request'
  const quote = (text: string) => JSON.stringify(text)
  const bash = (text: string) => "'" + text.replaceAll("'", "'\"'\"'") + "'"
  const timeout = Math.max(1, request.timeout)
  type Context = 'raw' | 'url' | 'json'
  const bodyContext: Context = isJson(request.bodyFormat ?? '') ? 'json' :
    request.bodyFormat === 'application/x-www-form-urlencoded' ? 'url' : 'raw'
  const value = (text: string, context: Context = 'raw') => {
    const parts: string[] = []
    const literal = language === 'curl' ? bash : quote
    let index = 0
    for (const match of text.matchAll(marker)) {
      if (match.index > index) parts.push(literal(text.slice(index, match.index)))
      const key = match[1]
      const raw = {
        curl: '"${' + key + ':?Set ' + key + '}"',
        python: 'os.environ[' + quote(key) + ']',
        node: 'env(' + quote(key) + ')',
        go: 'env(' + quote(key) + ')',
        csharp: 'Env(' + quote(key) + ')',
      }[language]
      const esc = context === 'raw' ? raw : ({
        curl: context === 'url' ? '"$(urlencode ' + raw + ')"' : '"$(jsonescape ' + raw + ')"',
        python: context === 'url' ? 'quote(' + raw + ', safe="")' : 'json.dumps(' + raw + ', ensure_ascii=False)[1:-1]',
        node: context === 'url' ? 'encodeURIComponent(' + raw + ')' : 'JSON.stringify(' + raw + ').slice(1, -1)',
        go: context === 'url' ? 'strings.ReplaceAll(url.QueryEscape(' + raw + '), "+", "%20")' : 'jsonEscape(' + raw + ')',
        csharp: context === 'url' ? 'Uri.EscapeDataString(' + raw + ')' : 'JsonSerializer.Serialize(' + raw + ')[1..^1]',
      })[language]
      parts.push(esc)
      index = match.index + match[0].length
    }
    if (index < text.length || !parts.length) parts.push(literal(text.slice(index)))
    return parts.join(language === 'curl' ? '' : ' + ')
  }
  const urlExpression = value(request.url, 'url')
  const body = request.body === undefined ? undefined : value(request.body, bodyContext)
  const headers = request.headers
  const basic = request.basic
  const format = (extension: string, source: string, command: string) =>
    ({ filename: language === 'csharp' ? 'Program.cs' : name + extension,
      source: source.trim() + '\n', commands: command, variables: request.variables })
  if (language === 'curl') {
    const flags = headers.map(([key, text]) => '-H ' + value(key + ': ' + text))
    if (basic) flags.push('-u ' + value(basic.username + ':' + basic.password))
    if (body !== undefined) flags.push('--data-binary @-')
    if (request.method === 'HEAD') flags.push('--head')
    const needsUrlEncoding = urlExpression.includes('$(urlencode') || body?.includes('$(urlencode')
    const needsJsonEscaping = body?.includes('$(jsonescape')
    const functions = []
    if (needsUrlEncoding) functions.push([
      'urlencode() {',
      '  local LC_ALL=C i c',
      '  for ((i=0; i<${#1}; i++)); do',
      '    c=${1:i:1}',
      "    case \"$c\" in [a-zA-Z0-9.~_-]) printf '%s' \"$c\";; *) printf '%%%02X' \"'$c\";; esac",
      '  done',
      '}',
    ].join('\n'))
    if (needsJsonEscaping) functions.push("jsonescape() { python3 -c 'import json,sys; print(json.dumps(sys.argv[1], ensure_ascii=False)[1:-1])' \"$1\"; }")
    const prelude = functions.length ? functions.join('\n') + '\n\n' : ''
    const input = body === undefined ? '' : "printf '%s' " + body + ' | '
    return format('.sh', '#!/usr/bin/env bash\nset -euo pipefail\n' + prelude +
      [input + 'curl --disable --silent --show-error --include --max-time ' + timeout / 1000 + ' --request ' + bash(request.method),
        ...flags, urlExpression].join(' \\\n  '),
      (needsJsonEscaping ? 'Установите Bash, curl и Python 3.\n' : 'Установите Bash и curl.\n') +
      'bash ' + bash(name + '.sh'))
  }
  if (language === 'python') {
    const entries = headers.map(([key, text]) => '    ' + quote(key) + ': ' + value(text) + ',').join('\n')
    return format('.py', `import os
import json
${basic ? 'import base64\n' : ''}from urllib.parse import quote
import requests

headers = {
${entries}
}
${basic ? 'headers["Authorization"] = "Basic " + base64.b64encode((' + value(basic.username + ':' + basic.password) + ').encode("utf-8")).decode("ascii")\n' : ''}response = requests.request(${quote(request.method)}, ${urlExpression}, headers=headers, allow_redirects=False,
    timeout=${timeout / 1000}${body === undefined ? '' : ', data=(' + body + ').encode("utf-8")'})
print(response.status_code)
print(response.text)`, 'python -m pip install requests\npython ' + bash(name + '.py'))
  }
  if (language === 'node') {
    const entries = headers.map(([key, text]) => '  [' + quote(key) + ', ' + value(text) + '],')
    if (basic) entries.push('  ["Authorization", "Basic " + Buffer.from(' + value(basic.username + ':' + basic.password) + ').toString("base64")],')
    return format('.mjs', `function env(name) {
  const value = process.env[name]
  if (value === undefined) throw new Error("Set " + name)
  return value
}
const headers = [
${entries.join('\n')}
]
const response = await fetch(${urlExpression}, { method: ${quote(request.method)}, headers,
  signal: AbortSignal.timeout(${timeout}), redirect: "manual"${body === undefined ? '' : ', body: ' + body} })
console.log(response.status)
console.log(await response.text())`, 'Установите Node.js 20 или новее.\nnode ' + bash(name + '.mjs'))
  }
  if (language === 'go') {
    const entries = headers.map(([key, text]) => '  req.Header.Set(' + quote(key) + ', ' + value(text) + ')')
    if (basic) entries.push('  req.SetBasicAuth(' + value(basic.username) + ', ' + value(basic.password) + ')')
    const imports = ['"fmt"', '"io"', '"log"', '"net/http"', '"time"']
    if (body !== undefined || urlExpression.includes('strings.')) imports.push('"strings"')
    if (urlExpression.includes('url.') || body?.includes('url.')) imports.push('"net/url"')
    if (body?.includes('url.') && !imports.includes('"strings"')) imports.push('"strings"')
    if (body?.includes('jsonEscape')) imports.push('"encoding/json"')
    if (request.variables.length) imports.push('"os"')
    return format('.go', `package main
import (
  ${imports.join('\n  ')}
)
${request.variables.length ? `func env(key string) string {
  value, found := os.LookupEnv(key)
  if !found { log.Fatal("Set ", key) }
  return value
}` : ''}
${body?.includes('jsonEscape') ? 'func jsonEscape(value string) string { encoded, _ := json.Marshal(value); return string(encoded[1:len(encoded)-1]) }' : ''}
func main() {
  req, err := http.NewRequest(${quote(request.method)}, ${urlExpression}, ${body === undefined ? 'nil' : 'strings.NewReader(' + body + ')'})
  if err != nil { log.Fatal(err) }
${entries.join('\n')}
  client := &http.Client{Timeout: ${timeout} * time.Millisecond, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
  response, err := client.Do(req)
  if err != nil { log.Fatal(err) }
  defer response.Body.Close()
  payload, err := io.ReadAll(response.Body)
  if err != nil { log.Fatal(err) }
  fmt.Println(response.StatusCode)
  fmt.Println(string(payload))
}`, 'Установите Go.\ngo run ' + bash(name + '.go'))
  }
  const entries = headers.map(([key, text]) => `if (!request.Headers.TryAddWithoutValidation(${quote(key)}, ${value(text)}))
    request.Content?.Headers.TryAddWithoutValidation(${quote(key)}, ${value(text)});`)
  if (basic) entries.push('request.Headers.TryAddWithoutValidation("Authorization", "Basic " + Convert.ToBase64String(Encoding.UTF8.GetBytes(' + value(basic.username + ':' + basic.password) + ')));')
  return format('.cs', `using System.Text;
using System.Text.Json;

using var client = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false })
    { Timeout = TimeSpan.FromMilliseconds(${timeout}) };
using var request = new HttpRequestMessage(new HttpMethod(${quote(request.method)}), ${urlExpression});
${body === undefined ? '' : 'request.Content = new ByteArrayContent(Encoding.UTF8.GetBytes(' + body + '));'}
${entries.join('\n')}
using var response = await client.SendAsync(request);
Console.WriteLine((int)response.StatusCode);
Console.WriteLine(await response.Content.ReadAsStringAsync());
${request.variables.length ? 'static string Env(string key) => Environment.GetEnvironmentVariable(key) ?? throw new InvalidOperationException("Set " + key);' : ''}`,
    'dotnet new console -o ApiExample\n# Поместите скачанный Program.cs в ApiExample, заменив созданный файл.\ndotnet run --project ApiExample')
}

export function exportCollection(data: Workspace, collection: Collection, target: 'postman' | 'insomnia') {
  const vars = new Set<string>()
  const replace = (value: string) => value.replace(marker, (_, name: string) => {
    vars.add(name)
    return target === 'postman' ? '{{' + name + '}}' : '{{ _.' + name + ' }}'
  })
  const postman = target === 'postman'
  const meta = (prefix: string, id: string, sortKey = 0, description?: string) =>
    ({ id: prefix + '_' + id.replaceAll('-', ''), sortKey, description })
  function visit(parent?: string): object[] {
    return children(data, collection.id, parent).map(entry => {
      const { name, description } = entry
      if (!('model' in entry)) return postman
        ? { name, description, item: visit(entry.id) }
        : { name, meta: meta('fld', entry.id, entry.order, description), children: visit(entry.id) }
      const { method, url, headers, body, basic } = symbolic(entry.model, scope(data, entry).variables, collection.auth)
      if (postman) return { name, request: {
        description, method, url: replace(url), header: headers.map(([key, value]) => ({ key, value: replace(value) })),
        ...(body !== undefined && { body: { mode: 'raw', raw: replace(body) } }),
        ...(basic && { auth: { type: 'basic', basic: Object.entries(basic).map(([key, value]) => ({ key, value: replace(value), type: 'string' })) } }),
      } }
      const target = new URL(url)
      const parameters = [...target.searchParams].map(([key, value]) => ({ name: replace(key), value: replace(value), disabled: false }))
      target.search = ''
      return { name, meta: meta('req', entry.id, entry.order, description), method, url: replace(target.href), parameters,
        settings: { renderRequestBody: true, encodeUrl: true, followRedirects: 'global',
          cookies: { send: false, store: false }, rebuildPath: true },
        headers: headers.map(([name, value]) => ({ name, value: replace(value) })),
        ...(body !== undefined && { body: { mimeType: headers.find(([key]) => key.toLowerCase() === 'content-type')?.[1] || 'text/plain', text: replace(body) } }),
        ...(basic && { authentication: { type: 'basic', username: replace(basic.username), password: replace(basic.password) } }),
      }
    })
  }
  const items = visit()
  const omitted = descendants(data, collection.id).flatMap(item => {
    const { status, ms, schema } = item.model.checks
    const names = [status !== undefined && 'статус ' + status, ms !== undefined && 'время ≤ ' + ms + ' мс', schema && 'JSON-схема'].filter(Boolean)
    return names.length ? [item.name + ' — ' + names.join(', ')] : []
  })
  const content = postman
    ? JSON.stringify({ info: { name: collection.name, description: collection.description,
      schema: 'https://schema.postman.com/json/collection/v2.1.0/collection.json' },
      item: items, variable: [...vars].map(key => ({ key, value: '', type: 'string' })) }, null, 2)
    : stringify({ type: 'collection.insomnia.rest/5.0', schema_version: '5.1', name: collection.name,
      meta: meta('wrk', collection.id, 0, collection.description),
      collection: items, environments: { name: 'Base Environment', meta: meta('env', collection.id),
        data: Object.fromEntries([...vars].map(key => [key, ''])) } })
  return { content, omitted, filename: 'collection.' + (postman ? 'postman.json' : 'insomnia.yaml') }
}

export function download(filename: string, text: string, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1_000)
}
