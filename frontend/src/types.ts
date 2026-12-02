export type Variable = { name: string; value: string; secret: boolean }
export type Row = Variable & { enabled: boolean; required?: boolean; values?: unknown[]; explode?: boolean }
export type Auth = { mode: 'own' | 'none' | 'inherit'; kind: 'bearer' | 'basic' | 'header' | 'query'; name: string; value: string; username: string }
export type Schema = {
  type?: string | string[]; properties?: Record<string, Schema>; required?: string[];
  items?: Schema; enum?: unknown[]; format?: string; nullable?: boolean; default?: unknown;
  example?: unknown; readOnly?: boolean; writeOnly?: boolean; minimum?: number; maximum?: number;
  exclusiveMinimum?: number | boolean; exclusiveMaximum?: number | boolean; multipleOf?: number;
  minLength?: number; maxLength?: number; minItems?: number; maxItems?: number; pattern?: string;
  'x-playground-manual'?: boolean;
}
export type Media = { schema?: Schema; example?: unknown; examples?: Record<string, { value?: unknown }> }
export type Server = { url: string; description?: string; variables?: Record<string, { default: string }> }
export type Parameter = { name: string; in: 'path' | 'query' | 'header' | 'cookie'; required?: boolean;
  schema?: Schema; example?: unknown; style?: string; explode?: boolean; description?: string }
export type SecurityScheme = { type: string; scheme?: string; name?: string; in?: string }
export type Operation = { id: string; name: string; method: string; path: string; description: string;
  tags: string[]; servers: Server[]; parameters: Parameter[]; requestBody?: { required?: boolean; content?: Record<string, Media> };
  responses: Record<string, { description?: string; content?: Record<string, Media> }>;
  security?: Record<string, string[]>[]; securitySchemes?: Record<string, SecurityScheme> }
export type Document = { title: string; version: string; servers: Server[]; operations: Operation[];
  warnings: { location: string; message: string }[] }
export type Binding = { snapshot: Operation; specificationId?: string; versionId?: string; operationId?: string }
export type RequestModel = { method: string; url: string; query: Row[]; path: Row[]; headers: Row[];
  body: string; contentType: string; timeout: number; auth: Auth; bodySecret: boolean;
  binding?: Binding; checks: { status?: number; ms?: number; schema: boolean; manual: string } }
export type ResponseData = { outcome: 'response' | 'network' | 'timeout' | 'cancelled'; status?: number;
  headers: Record<string, string>; body: string; contentType: string; ms: number; bytes: number; truncated: boolean }
export type EffectiveRequest = { method: string; url: string; headers: [string, string][]; body?: string; timeout: number }
export type Check = { name: string; expected: string; actual: string; outcome: 'pass' | 'fail' | 'skip' | 'transport' }
export type Collection = { id: string; name: string; description: string; variables: Variable[]; auth: Auth }
export type Placement = { id: string; collectionId: string; parentId?: string; order: number; name: string; description: string }
export type Folder = Placement & { variables: Variable[] }
export type SavedRequest = Placement & { model: RequestModel }
export type Environment = { id: string; name: string; variables: Variable[] }
export type History = { id: string; at: string; name: string; request: RequestModel; sent: EffectiveRequest; response?: ResponseData }
export type RunRow = { name: string; url: string; method: string; response?: ResponseData;
  outcome: 'pass' | 'fail' | 'unchecked' | 'stopped' | 'running'; checks: Check[] }
export type Report = { id: string; at: string; name: string; environment: string; rows: RunRow[] }
export type Workspace = { collections: Collection[]; folders: Folder[]; requests: SavedRequest[];
  variables: Variable[]; environments: Environment[]; environmentId?: string; history: History[]; reports: Report[];
  drafts: Record<string, RequestModel>; legacyImportsMigrated?: boolean; lesson?: { step: number; skipped: boolean; done: string[] } }
export type State = { revision: number; data: Workspace }
export type User = { id: string; login: string; email: string }
