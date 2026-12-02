import Ajv, { type ErrorObject } from 'ajv'
import Ajv2020 from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import type { Check, Media, RequestModel, ResponseData, Schema } from './types.ts'

const drafts = new Ajv({ allErrors: true, strict: false, validateFormats: true })
const current = new Ajv2020({ allErrors: true, strict: false, validateFormats: true })
addFormats(drafts)
addFormats(current)

export function sample(schema: Schema, optional: boolean, response: boolean, depth = 0): unknown {
  if (depth > 20 || schema['x-playground-manual']) return null
  if (schema.example !== undefined) return schema.example
  if (schema.default !== undefined) return schema.default
  if (schema.enum?.length) return schema.enum[0]
  const type = Array.isArray(schema.type) ? schema.type.find(item => item !== 'null') : schema.type
  if (type === 'object' || schema.properties) {
    return Object.fromEntries(Object.entries(schema.properties ?? {})
      .filter(([name, property]) => (optional || schema.required?.includes(name)) && !(response ? property.writeOnly : property.readOnly))
      .map(([name, property]) => [name, sample(property, optional, response, depth + 1)]))
  }
  if (type === 'array') return Array.from({ length: Math.min(20, schema.maxItems ?? 20, schema.minItems ?? 1) },
    () => sample(schema.items ?? {}, optional, response, depth + 1))
  if (type === 'null') return null
  if (type === 'boolean') return false
  if (type === 'integer' || type === 'number') {
    const unit = schema.multipleOf ?? (type === 'integer' ? 1 : 0.01)
    const minimum = typeof schema.exclusiveMinimum === 'number' ? schema.exclusiveMinimum + unit :
      (schema.minimum ?? 0) + (schema.exclusiveMinimum ? unit : 0)
    const maximum = typeof schema.exclusiveMaximum === 'number' ? schema.exclusiveMaximum - unit :
      (schema.maximum ?? Infinity) - (schema.exclusiveMaximum ? unit : 0)
    const value = Math.min(maximum, Math.max(minimum, 1))
    return schema.multipleOf ? Number((Math.ceil(value / unit) * unit).toPrecision(12)) : value
  }
  const formats: Record<string, string> = { date: '2025-01-01', 'date-time': '2025-01-01T00:00:00Z',
    time: '00:00:00Z', email: 'user@example.test', uuid: 'b6f34934-7a69-4bed-a182-9ab75a2d0bfa',
    uri: 'https://example.test', hostname: 'example.test', ipv4: '192.0.2.1', ipv6: '2001:db8::1', byte: 'ZXhhbXBsZQ==' }
  if (schema.format && formats[schema.format]) return formats[schema.format]
  return 'example'.padEnd(Math.min(1_000, schema.minLength ?? 0), 'x').slice(0, schema.maxLength ?? 1_000)
}

export function example(media: Media, optional: boolean, response: boolean) {
  const named = Object.entries(media.examples ?? {}).filter(([, entry]) => entry.value !== undefined)
  if (named.length) return named.map(([name, entry]) => ({ name, value: entry.value, source: 'Спецификация' }))
  if (media.example !== undefined) return [{ name: 'Пример', value: media.example, source: 'Спецификация' }]
  return media.schema ? [{ name: 'По схеме', value: sample(media.schema, optional, response), source: 'Сгенерировано по схеме' }] : []
}

export function validateValue(schema: object, value: unknown, response = true): string[] {
  try {
    const walk = (node: unknown): unknown => {
      if (Array.isArray(node)) return node.map(walk)
      if (node == null || typeof node !== 'object') return node
      const record = node as Record<string, unknown> & Schema
      const fields = record.properties ?? {}
      const required = record.required?.filter(key => !(response ? fields[key]?.writeOnly : fields[key]?.readOnly))
      const result = Object.fromEntries(Object.entries(record).map(([key, item]) =>
        [key, ['enum', 'const', 'example', 'examples', 'default'].includes(key) ? item : walk(item)]))
      if (required) result.required = required
      if (typeof record.exclusiveMinimum === 'boolean') {
        delete result.exclusiveMinimum
        if (record.exclusiveMinimum) { result.exclusiveMinimum = result.minimum; delete result.minimum }
      }
      if (typeof record.exclusiveMaximum === 'boolean') {
        delete result.exclusiveMaximum
        if (record.exclusiveMaximum) { result.exclusiveMaximum = result.maximum; delete result.maximum }
      }
      return result
    }
    const normalized = walk(schema) as object
    const dialect = '$schema' in normalized ? normalized.$schema : undefined
    const validator = (typeof dialect === 'string' && dialect.includes('2020-12') ? current : drafts).compile(normalized)
    if (validator(value)) return []
    return (validator.errors ?? []).map((error: ErrorObject) => {
      const path = (error.instancePath || '/') + (error.keyword === 'required' ? '/' + String(error.params.missingProperty) : '')
      return path.replace(/^\/\//, '/') + ' — ' + (error.message ?? 'некорректное значение')
    })
  } catch (error) {
    return ['Некорректная или неподдерживаемая схема. ' + (error instanceof Error ? error.message : '')]
  }
}

export function evaluate(request: RequestModel, response: ResponseData): Check[] {
  const checks: Check[] = []
  const check = (name: string, expected: string, actual: string, outcome: Check['outcome']) => checks.push({ name, expected, actual, outcome })
  const failed = response.outcome !== 'response'
  if (request.checks.status !== undefined)
    check('Статус', String(request.checks.status), String(response.status ?? 'неизвестен'), failed ? 'transport' :
      response.status === request.checks.status ? 'pass' : 'fail')
  if (request.checks.ms !== undefined)
    check('Время', '≤ ' + request.checks.ms + ' мс', response.ms + ' мс', failed ? 'transport' :
      response.ms <= request.checks.ms ? 'pass' : 'fail')
  if (!request.checks.schema) return checks
  const name = 'JSON-схема'
  const expected = 'Валидное JSON-тело'
  if (failed) check(name, expected, 'Транспортный сбой', 'transport')
  else if (response.truncated) check(name, expected, 'Тело усечено', 'fail')
  else {
    const responses = request.binding?.snapshot.responses ?? {}
    const matching = responses[String(response.status)] ?? responses[String(response.status).slice(0, 1) + 'XX'] ?? responses.default
    const media = matching?.content?.[response.contentType.split(';', 1)[0].trim()] ?? matching?.content?.['*/*']
    let schema = media?.schema
    let invalid = false
    if (!request.binding && request.checks.manual.trim()) {
      try { schema = JSON.parse(request.checks.manual) }
      catch { invalid = true }
    }
    if (invalid) check(name, expected, 'Ошибка разбора схемы', 'fail')
    else if (!schema) check(name, expected, 'Схема для ответа отсутствует', 'skip')
    else if (!response.body) check(name, expected, 'Тело ответа пустое', 'fail')
    else {
      try {
        const errors = validateValue(schema, JSON.parse(response.body))
        check(name, expected, errors.length ? errors.join('\n') : 'Соответствует', errors.length ? 'fail' : 'pass')
      } catch {
        check(name, expected, 'Ошибка разбора JSON', 'fail')
      }
    }
  }
  return checks
}
