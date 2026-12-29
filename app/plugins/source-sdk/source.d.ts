/** Vimber 0.2.1 · Work Station sources v1. Author-side declarations, no runtime imports. */
export interface SourceContext<T = unknown> {
  /** Interface preference. Defaults to English on older hosts. Localize
   * feedback only. Keep IDs, snapshot data and user content stable. */
  language?: 'en' | 'zh-CN'
  /** Only input:snapshot can receive a file. null means no input yet. */
  snapshot: T | null
}

export interface WorkComment {
  id: string
  parentId?: string
  author?: string
  /** RFC 3339 timestamp including UTC offset or Z. */
  createdAt: string
  body: string
  quotedText?: string
  resolved?: boolean
}

/** A reference, never a filesystem path, file upload or automatic download. */
export interface WorkAttachment {
  name: string
  url: string // HTTPS, no user information
}

export interface WorkItem {
  /** Unique within this package and account. Never reuse for a different task. */
  external: string
  code: string
  title: string
  body?: string
  url?: string
  priority?: 0 | 1 | 2 | 3 | 4
  stage?: string
  due?: string
  updated?: string
  /** Team / permission scope, independent of both local workspace and group. */
  project?: string
  /** Requires projects in capabilities. Use stable IDs. */
  group?: {id:string, name:string}
  /** All replies for the item. Requires comments in capabilities. */
  discussion?: WorkComment[]
  /** Optional desktop-only links. Requires attachments in capabilities. */
  attachments?: WorkAttachment[]
}

export interface SourceBatch {
  /** Required on the first batch. A change requires disconnect and reconnect. */
  account?: string
  items: WorkItem[]
}

/** All emitted pages form one complete snapshot. An exception aborts the import. */
export type Sync<T = unknown> = (ctx:SourceContext<T>) => Generator<SourceBatch,void,unknown>
