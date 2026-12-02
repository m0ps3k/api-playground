import { useState } from 'react'

const stacks: Record<string, string> = {
  'C#': 'dotnet run --project csharp',
  Python: 'python -m pip install -r python/requirements.txt\npython -m uvicorn main:app --app-dir python --port 5088',
  'Node.js': 'npm --prefix node ci\nnpm --prefix node start',
  Go: 'cd go\ngo run .',
}
const steps = [
  ['Подключить Demo API', 'Скачайте Demo API и запустите его локально'],
  ['Импортировать OpenAPI', 'Выберите openapi.yaml из репозитория Demo API, чтобы создать коллекцию «Учебное API задач».'],
  ['Получить список', 'Откройте GET /tasks, измените status и отправьте запрос. Сравните пример с ответом.'],
  ['Получить задачу', 'Откройте GET /tasks/{id}, укажите существующий id, например 1, и отправьте запрос.'],
  ['Создать задачу', 'Откройте POST /tasks, введите JSON с полем title и отправьте запрос. Ожидается 201.'],
  ['Получить код', 'Выберите клиент на вкладке «Код» и скачайте пример'],
  ['Сохранить запрос', 'Настройте проверки и сохраните изменения запроса в коллекции.'],
  ['Запустить коллекцию', 'Запустите запросы из меню коллекции и откройте отчёт'],
]
export type Progress = { step: number; skipped: boolean; done: string[] }
export const emptyProgress = (): Progress => ({ step: 0, skipped: false, done: [] })
const markers = ['connection', 'import', 'listTasks', 'getTask', 'createTask', 'code', 'save', 'report']

export function Lesson({ progress, repository, token, setToken, verify, notice, importSpec, open, next, close }:
  { progress: Progress; repository?: string; token: string; setToken: (token: string) => void; verify: () => void;
    notice: string; importSpec: () => void; open: (step: number) => void; next: () => void; close: () => void }) {
  const [stack, setStack] = useState('C#')
  const index = Math.min(steps.length - 1, progress.step)
  return <aside className="lesson" aria-label="Первый урок">
    <header className="title-row"><h2>Урок «Задачи»</h2><button className="quiet icon-button" aria-label="Закрыть урок" onClick={close}><span className="icon icon-close" aria-hidden="true" /></button></header>
    <ol className="steps">{steps.map(([title], i) => {
      const done = progress.done.includes(markers[i])
      return <li key={title}><button onClick={() => open(i)} className={i === index ? 'current' : ''}
        aria-current={i === index ? 'step' : undefined} aria-label={`Шаг ${i + 1}. ${title}${done ? ', выполнено' : ''}`}>
        <span className="step-number" aria-hidden="true">{done ? <span className="icon icon-check" /> : i + 1}</span><span>{title}</span>
      </button></li>
    })}</ol>
    <section className="step-card" aria-label={steps[index][0]}><p>{steps[index][1]}</p>
      {index === 0 && <>
        <label>Реализация<select value={stack} onChange={event => setStack(event.target.value)}>{Object.keys(stacks).map(item => <option key={item}>{item}</option>)}</select></label>
        {repository ? <a href={repository} target="_blank" rel="noreferrer">Скачать исходники на GitHub</a> :
          <p className="warning">Ссылка на GitHub не настроена. Исходники в <code>demo-api</code></p>}
        <pre>{stacks[stack]}</pre>
        <p><code>http://localhost:5088</code></p>
        <p>Возьмите токен из README Demo API</p>
        <label>Учебный токен<input type="password" value={token} onChange={event => setToken(event.target.value)} /></label>
        <button onClick={verify}>Проверить соединение</button>
        {notice && <p className="notice" role="status">{notice}</p>}
      </>}
      {index === 1 && <button onClick={importSpec}>Импортировать OpenAPI</button>}
      <button className="primary next" onClick={next} disabled={index === 0 && !progress.done.includes('connection')}>
        {index === steps.length - 1 ? 'Закрыть урок' : 'Далее'}</button>
    </section>
  </aside>
}
