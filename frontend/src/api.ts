import type { User } from './types.ts'

type Session = { user: User; accessToken: string; sessionExpiresAt: string }
type Method = 'GET' | 'POST' | 'PUT' | 'DELETE'
let session: Session | null = null
let refreshInFlight: Promise<Session | null> | null = null
let generation = 0
const listeners = new Set<(user: User | null) => void>()
const tabs = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('playground-session')
tabs?.addEventListener('message', event => {
  if (event.data !== session?.user.id) setSession(null)
})

function setSession(next: Session | null) {
  if (session?.user.id !== next?.user.id) generation++
  session = next
  for (const listener of listeners) listener(next?.user ?? null)
}

export function observeSession(listener: (user: User | null) => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export class ApiError extends Error {
  status: number
  payload: unknown
  constructor(status: number, payload: unknown) {
    const message = (payload as { message?: string } | null)?.message
    super(message ?? ({ 401: 'Войдите в аккаунт.', 403: 'Запрос отклонён.', 404: 'Объект не найден.',
      409: 'Данные изменились в другом окне.', 413: 'Размер файла превышает лимит.',
      429: 'Слишком много попыток. Повторите позже.', 503: 'Сервис временно недоступен.' } as Record<number, string>)[status] ??
      'Ошибка платформы (' + status + ').')
    this.status = status
    this.payload = payload
  }
}

async function send(path: string, method: Method, data?: unknown, token?: string) {
  return fetch('/api/' + path, { method, credentials: 'same-origin', headers: {
    'X-Playground-Client': '1',
    ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(token ? { Authorization: 'Bearer ' + token } : {}),
  }, body: data === undefined ? undefined : JSON.stringify(data) })
}

async function read<T>(response: Response): Promise<T> {
  const payload = response.headers.get('content-type')?.includes('json') ? await response.json() : null
  if (!response.ok) throw new ApiError(response.status, payload)
  return payload as T
}

export function refresh(): Promise<Session | null> {
  const before = generation
  const owner = session?.user.id
  if (!refreshInFlight) {
    const rotate = async () => {
      if (before !== generation) return null
      let response = await send('accounts/refresh', 'POST')
      if (response.status === 409) {
        await new Promise(resolve => setTimeout(resolve, 220))
        response = await send('accounts/refresh', 'POST')
      }
      if (before !== generation) return null
      if (response.status === 401) { setSession(null); return null }
      const next = await read<Session>(response)
      if (before !== generation || (owner && owner !== next.user.id)) {
        if (before === generation) setSession(null)
        return null
      }
      setSession(next)
      return next
    }
    const job = async () => typeof navigator !== 'undefined' && navigator.locks
      ? await navigator.locks.request('playground-refresh', rotate) : await rotate()
    refreshInFlight = job().finally(() => { refreshInFlight = null })
  }
  return refreshInFlight
}

export async function authenticate(kind: 'login' | 'register', form: Record<string, string>) {
  const signIn = async () => {
    const next = await read<Session>(await send('accounts/' + kind, 'POST', form))
    setSession(next)
    tabs?.postMessage(next.user.id)
  }
  if (navigator.locks) await navigator.locks.request('playground-refresh', signIn)
  else await signIn()
}

export function updateProfile(user: User) { if (session?.user.id === user.id) setSession({ ...session, user }) }
export function forgetSession() { setSession(null); tabs?.postMessage(null) }

export async function logout() {
  const revoke = async () => {
    await read(await send('accounts/logout', 'POST'))
    forgetSession()
  }
  if (navigator.locks) await navigator.locks.request('playground-refresh', revoke)
  else await revoke()
}

export async function api<T>(path: string, method: Method = 'GET', data?: unknown): Promise<T> {
  const before = generation
  const active = session
  let response = await send(path, method, data, active?.accessToken)
  if (response.status === 401 && active && before === generation) {
    const repaired = await refresh()
    if (repaired && generation === before) response = await send(path, method, data, repaired.accessToken)
  }
  if (before !== generation && active) throw new ApiError(401, null)
  return read<T>(response)
}

export const errorText = (error: unknown) => error instanceof Error && !(error instanceof TypeError)
  ? error.message : 'Нет связи с платформой. Проверьте подключение и повторите.'

