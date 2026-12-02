import { cleanRequest, noAuth, operationRequest } from './request.ts'
import type { Collection, Document, Folder, Placement, SavedRequest, State, Variable, Workspace } from './types.ts'

export const emptyWorkspace = (): Workspace => ({
  collections: [], folders: [], requests: [], variables: [], environments: [],
  history: [], reports: [], drafts: {},
})

export function loadState(state: State): State { return { ...state, data: { ...emptyWorkspace(), ...state.data } } }

export function collectionFromDocument(document: Document, name: string, id: string = crypto.randomUUID()) {
  const collection: Collection = { id, name, description: '', auth: noAuth(), variables: [] }
  const folders = new Map<string, Folder>()
  const requests = document.operations.map((operation, order): SavedRequest => {
    const tag = operation.tags[0]
    if (tag && !folders.has(tag)) {
      folders.set(tag, { id: crypto.randomUUID(), collectionId: id, order, name: tag, description: '', variables: [] })
    }

    return {
      id: crypto.randomUUID(), collectionId: id, parentId: tag ? folders.get(tag)?.id : undefined,
      order, name: operation.name, description: operation.description,
      model: cleanRequest({ ...operationRequest(operation), binding: { snapshot: operation } }, []),
    }
  })

  return { collection, folders: [...folders.values()], requests }
}

export function children(data: Workspace, collectionId: string, parentId?: string): (Folder | SavedRequest)[] {
  return [...data.folders, ...data.requests]
    .filter(entry => entry.collectionId === collectionId && entry.parentId === parentId)
    .sort((a, b) => a.order - b.order)
}

export function descendants(data: Workspace, collectionId: string, parentId?: string): SavedRequest[] {
  return children(data, collectionId, parentId).flatMap(entry => 'model' in entry ? [entry] : descendants(data, collectionId, entry.id))
}

export function variableLayers(data: Workspace, collection?: Collection, parentId?: string) {
  const active = data.environments.find(item => item.id === data.environmentId)
  const layers: { label: string; variables: Variable[] }[] = []
  if (active) layers.push({ label: 'Окружение · ' + active.name, variables: active.variables })
  let folder = data.folders.find(item => item.id === parentId)
  while (folder) {
    layers.push({ label: 'Папка · ' + folder.name, variables: folder.variables })
    folder = data.folders.find(item => item.id === folder?.parentId)
  }
  if (collection) layers.push({ label: 'Коллекция · ' + collection.name, variables: collection.variables })
  layers.push({ label: 'Общие переменные', variables: data.variables })
  return layers
}

export function scope(data: Workspace, placement?: Partial<Placement>) {
  const collection = data.collections.find(item => item.id === placement?.collectionId)
  return { collection, variables: variableLayers(data, collection, placement?.parentId).flatMap(layer => layer.variables) }
}

export function duplicate(data: Workspace, entry: Folder | SavedRequest, parentId = entry.parentId, collectionId = entry.collectionId): Workspace {
  const sameParent = parentId === entry.parentId && collectionId === entry.collectionId
  const placement = { ...structuredClone(entry), id: crypto.randomUUID(), collectionId, parentId,
    name: sameParent ? entry.name + ' (копия)' : entry.name, order: children(data, collectionId, parentId).length }
  if ('model' in placement) return { ...data, requests: [...data.requests, placement] }
  return children(data, entry.collectionId, entry.id).reduce((state, child) =>
    duplicate(state, child, placement.id, collectionId), { ...data, folders: [...data.folders, placement] })
}

export function remove(data: Workspace, collectionId: string, folderId?: string): Workspace {
  const folders = new Set<string>()
  if (folderId) {
    const visit = (id: string) => {
      folders.add(id)
      for (const child of children(data, collectionId, id)) if (!('model' in child)) visit(child.id)
    }
    visit(folderId)
  }
  const removed = data.requests.filter(item => item.collectionId === collectionId && (!folderId || folders.has(item.parentId ?? '')))
  const ids = new Set(removed.map(item => item.id))
  return { ...data,
    collections: folderId ? data.collections : data.collections.filter(item => item.id !== collectionId),
    folders: data.folders.filter(item => folderId ? !folders.has(item.id) : item.collectionId !== collectionId),
    requests: data.requests.filter(item => !ids.has(item.id)),
    drafts: Object.fromEntries(Object.entries(data.drafts).filter(([id]) => !ids.has(id))),
  }
}
