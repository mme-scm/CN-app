import { openDB, type IDBPDatabase } from 'idb'
import type { LogEvent } from './types'

/** No unique indexes: Safari before 27.3 deleted the existing record when put() hit one. */
let handle: Promise<IDBPDatabase> | null = null

export function db(): Promise<IDBPDatabase> {
  handle ??= openDB('cn-app', 1, {
    upgrade(d) {
      d.createObjectStore('log', { keyPath: 'id' })
      d.createObjectStore('files') // content files by path: { sha256, data }
      d.createObjectStore('meta')
    },
    terminated() { handle = null },
  }).catch((e) => { handle = null; throw e })
  return handle
}

/** Run once, and once more on a fresh connection: iPadOS can kill IndexedDB connections in the background. */
export async function withDb<T>(f: (d: IDBPDatabase) => Promise<T>): Promise<T> {
  try { return await f(await db()) } catch (e) {
    if (e instanceof DOMException && ['InvalidStateError', 'UnknownError', 'AbortError', 'TransactionInactiveError'].includes(e.name)) {
      handle = null
      return f(await db())
    }
    throw e
  }
}

export const getMeta = <T>(key: string) => withDb((d) => d.get('meta', key) as Promise<T | undefined>)
export const setMeta = (key: string, value: unknown) => withDb((d) => d.put('meta', value, key))
export const delMeta = (key: string) => withDb((d) => d.delete('meta', key))

export const allEvents = () => withDb((d) => d.getAll('log') as Promise<LogEvent[]>)
export const putEvents = (ev: LogEvent[]) => withDb(async (d) => {
  const tx = d.transaction('log', 'readwrite', { durability: 'strict' })
  for (const e of ev) void tx.store.put(e)
  // Without this the browser commits only after telling the page that every put worked, and drops the events if the page is gone by then.
  tx.commit()
  await tx.done
})

export interface StoredFile { sha256: string; data: ArrayBuffer }
export const getFile = (path: string) => withDb((d) => d.get('files', path) as Promise<StoredFile | undefined>)
export const putFile = (path: string, f: StoredFile) => withDb((d) => d.put('files', f, path))
export const fileKeys = () => withDb((d) => d.getAllKeys('files') as Promise<string[]>)
export const delFile = (path: string) => withDb((d) => d.delete('files', path))
