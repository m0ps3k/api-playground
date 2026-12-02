import { useState } from 'react'
import { api, authenticate, errorText, forgetSession, updateProfile } from './api.ts'
import type { User } from './types.ts'

export function SignIn({ startupError }: { startupError: string }) {
  const [kind, setKind] = useState<'login' | 'register' | 'forgot'>('login')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const switchTo = (screen: typeof kind) => { setKind(screen); setError('') }
  return <main className="auth-page">
    <div className="auth-shell">
      <div className="brand"><span className="brand-icon" aria-hidden="true">&gt;_</span> API Playground</div>
      <section className="panel auth-card" aria-labelledby="auth-title">
        <h1 id="auth-title">{kind === 'login' ? 'Вход' : kind === 'register' ? 'Регистрация' : 'Восстановление пароля'}</h1>
        {(error || startupError) && <p className="error" role="alert">{error || startupError}</p>}
        {kind === 'forgot' ? <><p>Восстановление пароля пока недоступно.</p>
          <button onClick={() => switchTo('login')}>Вернуться ко входу</button></> :
          <form onSubmit={async event => {
            event.preventDefault()
            setBusy(true); setError('')
            const fields = Object.fromEntries([...new FormData(event.currentTarget)].map(([key, value]) => [key, String(value)]))
            try { await authenticate(kind, fields) }
            catch (failure) { setError(errorText(failure)) }
            finally { setBusy(false) }
          }}>
            <label>Логин<input name="login" autoComplete="username" required maxLength={40} /></label>
            {kind === 'register' && <label>Email<input name="email" type="email" autoComplete="email" required maxLength={254} /></label>}
            <label>Пароль<input name="password" type="password" required minLength={8} maxLength={128}
              placeholder={kind === 'register' ? 'От 8 символов' : undefined}
              autoComplete={kind === 'login' ? 'current-password' : 'new-password'} /></label>
            {kind === 'register' && <label>Подтверждение пароля<input name="confirmation" type="password" required maxLength={128} autoComplete="new-password" /></label>}
            <button type="submit" className="primary" disabled={busy}>{kind === 'login' ? 'Войти' : 'Создать аккаунт'}</button>
            <div className="auth-links">
              <button type="button" onClick={() => switchTo(kind === 'login' ? 'register' : 'login')}>
                {kind === 'login' ? 'Регистрация' : 'Войти'}</button>
              {kind === 'login' && <button type="button" onClick={() => switchTo('forgot')}>Забыли пароль?</button>}
            </div>
          </form>}
      </section>
    </div>
  </main>
}

export function Settings({ user, prepareExit, restart }: { user: User; prepareExit: () => boolean; restart: () => void }) {
  const [notice, setNotice] = useState('')
  const submit = (action: 'email' | 'password' | 'delete') => async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (action === 'delete' && !confirm('Удалить аккаунт ' + user.login + ' и все личные данные?')) return
    if (action !== 'email' && !prepareExit()) return
    const values = Object.fromEntries(new FormData(event.currentTarget))
    try {
      const updated = await api<User>('accounts/' + action, 'POST', values)
      if (action === 'email') { updateProfile(updated); setNotice('Email изменён.'); return }
      if (action === 'delete') for (const key of Object.keys(localStorage))
        if (key.startsWith('playground:' + user.id + ':')) localStorage.removeItem(key)
      forgetSession()
    } catch (error) { setNotice(errorText(error)) }
  }
  return <section className="settings">
    <p className="notice" role="status">{notice}</p>
    <form onSubmit={submit('email')}><h3>Email</h3><label>Новый email<input name="email" type="email" required defaultValue={user.email} /></label>
      <button>Изменить email</button></form>
    <form onSubmit={submit('password')}><h3>Пароль</h3>
      <label>Текущий пароль<input name="password" type="password" autoComplete="current-password" required /></label>
      <label>Новый пароль<input name="newPassword" type="password" autoComplete="new-password" minLength={8} required /></label>
      <label>Подтверждение<input name="confirmation" type="password" autoComplete="new-password" required /></label>
      <button>Сменить пароль</button>
    </form>
    <button onClick={restart}>Начать урок заново</button>
    <form onSubmit={submit('delete')}><h3>Удаление аккаунта</h3>
      <label>Подтвердите пароль<input name="password" type="password" autoComplete="current-password" required /></label>
      <button className="danger">Удалить аккаунт</button></form>
  </section>
}
