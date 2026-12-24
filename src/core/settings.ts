export interface Settings {
  newPerDay: number
  reviewsPerDay: number
  cardMinutes: number
  retention: number
  leechLapses: number
  showZhuyin: boolean
  showPinyin: boolean
  dayStartHour: number
  strokeTolerance: number
  hintAfter: number
  hardMaxMisses: number
  cloze: boolean
  unverified: boolean
  toneSessionSize: number
  toneMinutes: number
  fingerDraw: boolean
  leftHanded: boolean
  autoplay: boolean
  slowRate: number
}

export const DEFAULTS: Settings = {
  newPerDay: 15,
  reviewsPerDay: 120,
  cardMinutes: 35,
  retention: 0.9,
  leechLapses: 7,
  showZhuyin: true,
  showPinyin: true,
  dayStartHour: 4,
  strokeTolerance: 1,
  hintAfter: 2,
  hardMaxMisses: 2,
  cloze: true,
  unverified: false,
  toneSessionSize: 20,
  toneMinutes: 8,
  fingerDraw: true,
  leftHanded: false,
  autoplay: true,
  slowRate: 0.75,
}

type Num = { [K in keyof Settings]: Settings[K] extends number ? K : never }[keyof Settings]
type Bool = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings]

type Group = 'cards' | 'display' | 'write' | 'tones'
/** Labels are in strings.ts: `setting.<key>`, `settingGroup.<group>`, `unit.<unit>`. */
export type SettingSpec =
  | { key: Num; type: 'number'; min: number; max: number; step: number; unit?: 'min' | 'h' | 'x' | 'n'; group: Group }
  | { key: Bool; type: 'bool'; group: Group }

export const SETTING_SPECS: SettingSpec[] = [
  { group: 'cards', key: 'cardMinutes', type: 'number', min: 5, max: 120, step: 5, unit: 'min' },
  { group: 'cards', key: 'newPerDay', type: 'number', min: 0, max: 60, step: 1 },
  { group: 'cards', key: 'reviewsPerDay', type: 'number', min: 10, max: 500, step: 10 },
  { group: 'cards', key: 'retention', type: 'number', min: 0.75, max: 0.97, step: 0.01 },
  { group: 'cards', key: 'leechLapses', type: 'number', min: 3, max: 15, step: 1 },
  { group: 'cards', key: 'cloze', type: 'bool' },
  { group: 'cards', key: 'autoplay', type: 'bool' },
  { group: 'cards', key: 'slowRate', type: 'number', min: 0.5, max: 0.95, step: 0.05, unit: 'x' },
  { group: 'cards', key: 'dayStartHour', type: 'number', min: 0, max: 8, step: 1, unit: 'h' },
  { group: 'display', key: 'showZhuyin', type: 'bool' },
  { group: 'display', key: 'showPinyin', type: 'bool' },
  { group: 'display', key: 'unverified', type: 'bool' },
  { group: 'write', key: 'strokeTolerance', type: 'number', min: 0.5, max: 2, step: 0.1, unit: 'x' },
  { group: 'write', key: 'hintAfter', type: 'number', min: 1, max: 6, step: 1, unit: 'n' },
  { group: 'write', key: 'hardMaxMisses', type: 'number', min: 1, max: 6, step: 1 },
  { group: 'write', key: 'fingerDraw', type: 'bool' },
  { group: 'write', key: 'leftHanded', type: 'bool' },
  { group: 'tones', key: 'toneSessionSize', type: 'number', min: 5, max: 60, step: 5 },
  { group: 'tones', key: 'toneMinutes', type: 'number', min: 2, max: 20, step: 1, unit: 'min' },
]

/** Settings arrive from the log; ignore keys or types this version does not know, and clamp numbers. */
export function applySetting(s: Settings, key: string, value: unknown): Settings {
  if (!Object.hasOwn(DEFAULTS, key)) return s
  const k = key as keyof Settings
  if (typeof value !== typeof DEFAULTS[k]) return s
  const spec = SETTING_SPECS.find((x) => x.key === k)
  if (spec?.type === 'number') {
    const n = value as number
    if (!Number.isFinite(n)) return s
    return { ...s, [k]: Math.min(spec.max, Math.max(spec.min, n)) }
  }
  return { ...s, [k]: value }
}
