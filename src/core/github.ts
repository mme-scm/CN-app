import { AppError, type ErrorCode } from './errors'

/** Minimal GitHub REST client for one private repository. The app writes only below progress/. */
export interface Repo { owner: string; repo: string; token: string }

/** `status` 0 means that no answer came. */
export class GitHubError extends AppError {
  constructor(public status: number, public path: string, code: ErrorCode) { super(code, `GitHub ${status}`) }
}

const API = 'https://api.github.com'
const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/')

async function call(r: Repo, path: string, init: RequestInit & { accept?: string } = {}): Promise<Response> {
  const { accept, ...rest } = init
  let res: Response
  try {
    res = await fetch(`${API}/repos/${r.owner}/${r.repo}/${path}`, {
      ...rest,
      cache: 'no-store',
      headers: { Accept: accept ?? 'application/vnd.github+json', Authorization: `Bearer ${r.token}`, ...(rest.body ? { 'Content-Type': 'application/json' } : {}) },
    })
  } catch { throw new GitHubError(0, path, 'offline') }
  if (!res.ok) throw new GitHubError(res.status, path, codeOf(res))
  return res
}

function codeOf(res: Response): ErrorCode {
  if (res.status === 429 || (res.status === 403 && (res.headers.has('retry-after') || res.headers.get('x-ratelimit-remaining') === '0'))) return 'rate'
  return res.status === 401 || res.status === 403 ? 'auth' : res.status === 404 ? 'notFound' : 'other'
}

/** Raw bytes of a file of up to 100 MB on the default branch. */
export async function readFile(r: Repo, path: string): Promise<ArrayBuffer> {
  return (await call(r, `contents/${enc(path)}`, { accept: 'application/vnd.github.raw+json' })).arrayBuffer()
}

export async function readText(r: Repo, path: string): Promise<string> {
  return new TextDecoder().decode(await readFile(r, path))
}

export interface Entry { path: string; sha: string; size: number; type: string }

/** All files below a directory; an absent directory is empty. */
export async function listTree(r: Repo, dir: string): Promise<Entry[]> {
  const parts = dir.split('/').filter(Boolean)
  let sha = 'HEAD', prefix = ''
  for (const p of parts) {
    const t = await tree(r, sha, false)
    const e = t.find((x) => x.path === p && x.type === 'tree')
    if (!e) return []
    sha = e.sha; prefix += p + '/'
  }
  return (await tree(r, sha, true)).filter((e) => e.type === 'blob').map((e) => ({ ...e, path: prefix + e.path }))
}

async function tree(r: Repo, sha: string, recursive: boolean): Promise<Entry[]> {
  const j = (await (await call(r, `git/trees/${sha}${recursive ? '?recursive=1' : ''}`)).json()) as { tree: Entry[]; truncated: boolean }
  if (j.truncated) throw new AppError('other', 'tree truncated')
  return j.tree
}

export async function readBlob(r: Repo, sha: string): Promise<string> {
  return new TextDecoder().decode(await (await call(r, `git/blobs/${sha}`, { accept: 'application/vnd.github.raw+json' })).arrayBuffer())
}

/** Create or update a text file below progress/. Returns the new blob sha. */
export async function writeProgress(r: Repo, path: string, text: string, sha: string | null, message: string): Promise<string> {
  if (!/^progress\/[\w./-]+$/.test(path) || path.includes('..')) throw new Error('refusing to write outside progress/')
  const bytes = new TextEncoder().encode(text)
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  const res = await call(r, `contents/${enc(path)}`, { method: 'PUT', body: JSON.stringify({ message, content: btoa(bin), ...(sha ? { sha } : {}) }) })
  return ((await res.json()) as { content: { sha: string } }).content.sha
}

export async function fileSha(r: Repo, path: string): Promise<string | null> {
  try { return ((await (await call(r, `contents/${enc(path)}`)).json()) as { sha: string }).sha } catch (e) {
    if (e instanceof GitHubError && e.status === 404) return null
    throw e
  }
}
