import { t } from '../strings'

export type ErrorCode = 'auth' | 'denied' | 'notFound' | 'offline' | 'rate' | 'damaged' | 'full' | 'appTooOld' | 'other'

/** An expected failure, told apart by its code. The wording is in strings.ts under `error.<code>`. */
export class AppError extends Error {
  constructor(public code: ErrorCode, detail: string = code) { super(detail) }
}

export function errorText(e: unknown): string {
  if (e instanceof SyntaxError) return t('error.damaged') // a file that is not the JSON it should be
  if (e instanceof DOMException && e.name === 'QuotaExceededError') return t('error.full')
  return t(`error.${e instanceof AppError ? e.code : 'other'}`, { detail: e instanceof Error ? e.message : String(e) })
}
