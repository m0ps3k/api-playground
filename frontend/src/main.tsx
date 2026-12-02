import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { errorText, observeSession, refresh } from './api.ts'
import { SignIn } from './Account.tsx'
import { Playground } from './Playground.tsx'
import type { User } from './types.ts'
import './styles.css'

function App() {
  const [user, setUser] = useState<User | null>(null)
  const [ready, setReady] = useState(false)
  const [failure, setFailure] = useState('')
  useEffect(() => {
    const off = observeSession(setUser)
    void refresh().catch(error => setFailure(errorText(error))).finally(() => setReady(true))
    return off
  }, [])
  if (!ready) return <main className="loading" role="status">Открываем API Playground…</main>
  return user ? <Playground key={user.id} user={user} /> : <SignIn startupError={failure} />
}
createRoot(document.getElementById('root')!).render(<App />)
