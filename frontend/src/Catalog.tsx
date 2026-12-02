import { useState } from 'react'
import { children } from './workspace.ts'
import type { Collection, Folder, SavedRequest, Workspace } from './types.ts'

export type Entry = Collection | Folder | SavedRequest
export type Selection = { collectionId: string; parentId?: string }
export function Catalog({ data, selected, filterState, setExpanded,
  openRequest, importSpec, newRequest, newCollection, menu, open, current }: {
  data: Workspace; selected?: Selection;
  filterState: Record<string, boolean>; setExpanded: (name: string, value: boolean) => void;
  openRequest: (item: SavedRequest) => void;
  importSpec: () => void; newRequest: () => void; newCollection: () => void;
  menu: (entry: Entry) => void; open: (selection: Selection) => void; current?: string;
}) {
  const [filter, setFilter] = useState('')
  const [expandedOnMobile, setExpandedOnMobile] = useState(false)
  const search = filter.trim().toLocaleLowerCase()
  const matching = (value: string) => value.toLocaleLowerCase().includes(search)
  const expanded = (id: string) => Boolean(search) || filterState[id] !== false
  const toggle = (id: string) => setExpanded(id, !expanded(id))
  function tree(collectionId: string, parentId?: string): React.ReactNode {
    return children(data, collectionId, parentId).map(entry => {
      if ('model' in entry) {
        if (!matching(entry.name + ' ' + entry.model.method + ' ' + entry.model.url)) return null
        return <li key={entry.id} className={entry.id === current ? 'selected' : ''}>
          <div className="tree-line">
            <button className="entry" aria-current={entry.id === current ? 'page' : undefined}
              title={entry.model.binding ? entry.model.binding.snapshot.path : undefined}
              onClick={() => {
              openRequest(entry)
              setExpandedOnMobile(false)
            }}>
              <b className={'method ' + entry.model.method.toLowerCase()}>{entry.model.method}</b><span>{entry.name}</span>
            </button>
            <button className="quiet icon-button" aria-label={'Действия с запросом ' + entry.name} onClick={() => menu(entry)}><span className="icon icon-more" aria-hidden="true" /></button>
          </div></li>
      }
      return <li key={entry.id}>
        <div className={'tree-line' + (selected?.parentId === entry.id ? ' selected' : '')}>
          <button className="quiet icon-button disclosure" aria-label={expanded(entry.id) ? 'Свернуть' : 'Раскрыть'} aria-expanded={expanded(entry.id)} onClick={() => toggle(entry.id)}><span className="icon icon-chevron" aria-hidden="true" /></button>
          <button className="entry" onClick={() => open({ collectionId, parentId: entry.id })}><span className="icon icon-folder" aria-hidden="true" /><span>{entry.name}</span></button>
          <button className="quiet icon-button" aria-label={'Действия с папкой ' + entry.name} onClick={() => menu(entry)}><span className="icon icon-more" aria-hidden="true" /></button>
        </div>
        {expanded(entry.id) && <ul>{tree(collectionId, entry.id)}</ul>}
      </li>
    })
  }
  return <aside className="catalog" aria-label="Каталог">
    <div className="catalog-head"><button onClick={newRequest}><span className="icon icon-plus" aria-hidden="true" />Создать запрос</button>
      <input type="search" aria-label="Поиск по каталогу" placeholder="Поиск" value={filter} onChange={event => {
        setFilter(event.target.value)
        if (event.target.value.trim()) setExpandedOnMobile(true)
      }} />
    </div>
    <button className="quiet catalog-toggle" aria-expanded={expandedOnMobile} aria-controls="catalog-tree"
      onClick={() => setExpandedOnMobile(!expandedOnMobile)}><span className="icon icon-chevron" aria-hidden="true" />Каталог</button>
    <div className={expandedOnMobile ? 'catalog-scroll expanded' : 'catalog-scroll'} id="catalog-tree">
      <section><div className="section-head"><h2>Коллекции</h2>
        <button className="quiet" onClick={importSpec} title="Импортировать OpenAPI" aria-label="Импортировать OpenAPI">Импорт</button>
        <button className="quiet icon-button" onClick={newCollection} aria-label="Новая коллекция"><span className="icon icon-plus" aria-hidden="true" /></button>
        </div>
        {data.collections.length ? <ul className="tree">{data.collections.map(collection => <li key={collection.id}>
          <div className={'tree-line' + (selected?.collectionId === collection.id && !selected.parentId ? ' selected' : '')}>
            <button className="quiet icon-button disclosure" aria-label={expanded(collection.id) ? 'Свернуть' : 'Раскрыть'} aria-expanded={expanded(collection.id)} onClick={() => toggle(collection.id)}><span className="icon icon-chevron" aria-hidden="true" /></button>
            <button className="entry" onClick={() => open({ collectionId: collection.id })}><span>{collection.name}</span></button>
            <button className="quiet icon-button" aria-label={'Действия с коллекцией ' + collection.name} onClick={() => menu(collection)}><span className="icon icon-more" aria-hidden="true" /></button>
          </div>
          {expanded(collection.id) && <ul>{tree(collection.id)}</ul>}
        </li>)}</ul> : <p className="muted catalog-empty">Коллекций пока нет</p>}
      </section>
    </div>
  </aside>
}
