/**
 * 结构化时长区间：固定值或 min-max 区间，支持秒/分钟/小时。
 *
 * UI 负责单位换算，最终统一输出后端使用的秒字符串：
 * - 固定值：`300`
 * - 随机区间：`300-600`
 * - 未启用：空字符串
 */

export type DurationUnit = 'seconds' | 'minutes' | 'hours'
export type DurationMode = 'off' | 'fixed' | 'range'

export type DurationIntervalModel = {
  mode: DurationMode
  unit: DurationUnit
  /** 固定值输入框的原始文本 */
  value: string
  /** 随机区间最小值输入框的原始文本 */
  min: string
  /** 随机区间最大值输入框的原始文本 */
  max: string
}

export type DurationIntervalError =
  | 'required'
  | 'invalidNumber'
  | 'rangeOrder'
  | 'maxExceeded'
  | 'integerRequired'
  | null

export type DurationIntervalValidationOptions = {
  required?: boolean
  integerOnly?: boolean
  maxSeconds?: number
}

export const DURATION_UNITS: DurationUnit[] = ['seconds', 'minutes', 'hours']

export const DURATION_UNIT_SECONDS: Record<DurationUnit, number> = {
  seconds: 1,
  minutes: 60,
  hours: 3600,
}

/** 后端账号间隔与延迟动作的通用上限：24 小时。 */
export const MAX_DURATION_SECONDS = 86400

const DURATION_PATTERN = /^(\d+(?:\.\d+)?)(?:\s*[-–]\s*(\d+(?:\.\d+)?))?$/

function roundSeconds(value: number): number {
  return Math.round(value * 1000) / 1000
}

export function createDurationInterval(mode: DurationMode = 'fixed'): DurationIntervalModel {
  return { mode, unit: 'seconds', value: '', min: '', max: '' }
}

/** 解析后端秒字符串；空值按 allowOff 返回未启用或固定值。 */
export function parseDurationInterval(
  raw: string | null | undefined,
  options: { allowOff?: boolean } = {},
): DurationIntervalModel {
  const text = String(raw ?? '').trim()
  if (!text) {
    return createDurationInterval(options.allowOff ? 'off' : 'fixed')
  }
  const match = text.match(DURATION_PATTERN)
  if (!match) {
    return createDurationInterval(options.allowOff ? 'off' : 'fixed')
  }
  if (match[2] !== undefined) {
    return {
      mode: 'range',
      unit: 'seconds',
      value: '',
      min: match[1],
      max: match[2],
    }
  }
  return {
    mode: 'fixed',
    unit: 'seconds',
    value: match[1],
    min: '',
    max: '',
  }
}

/** 把输入文本按单位换算为秒；非法值返回 null。 */
export function durationToSeconds(
  text: string | number | null | undefined,
  unit: DurationUnit,
): number | null {
  const raw = String(text ?? '').trim()
  if (!raw) return null
  const value = Number(raw)
  if (!Number.isFinite(value) || value < 0) return null
  return roundSeconds(value * DURATION_UNIT_SECONDS[unit])
}

/** 去掉多余小数位，避免单位换算出现浮点噪声。 */
export function formatDurationNumber(value: number, precision = 3): string {
  if (!Number.isFinite(value)) return ''
  return String(Number(value.toFixed(precision)))
}

/**
 * 切换单位时保持实际时长不变。
 *
 * 整数秒字段（账号间隔）切到分钟/小时时需要更多小数位，否则 10 秒会变成
 * 0.167 分钟、再换算回 10.02 秒；7 位小数可让重新换算后的秒数仍落在整数上。
 */
export function convertDurationNumber(
  text: string,
  from: DurationUnit,
  to: DurationUnit,
  precision = 3,
): string {
  const raw = String(text ?? '').trim()
  if (!raw) return ''
  const seconds = durationToSeconds(raw, from)
  if (seconds === null) return raw
  return formatDurationNumber(seconds / DURATION_UNIT_SECONDS[to], precision)
}

/** 生成后端使用的秒字符串；字段未填完时返回空字符串。 */
export function buildDurationIntervalValue(
  model: DurationIntervalModel,
  options: { zeroMeansOff?: boolean } = {},
): string {
  if (model.mode === 'off') return ''
  if (model.mode === 'fixed') {
    const seconds = durationToSeconds(model.value, model.unit)
    if (seconds === null) return ''
    if (options.zeroMeansOff && seconds === 0) return ''
    return formatDurationNumber(seconds)
  }
  const min = durationToSeconds(model.min, model.unit)
  const max = durationToSeconds(model.max, model.unit)
  if (min === null || max === null) return ''
  if (options.zeroMeansOff && min === 0 && max === 0) return ''
  return `${formatDurationNumber(min)}-${formatDurationNumber(max)}`
}

export function validateDurationInterval(
  model: DurationIntervalModel,
  options: DurationIntervalValidationOptions = {},
): DurationIntervalError {
  const required = options.required ?? false
  const integerOnly = options.integerOnly ?? false
  const maxSeconds = options.maxSeconds ?? MAX_DURATION_SECONDS

  if (model.mode === 'off') return null

  if (model.mode === 'fixed') {
    if (!model.value.trim()) return required ? 'required' : null
    const seconds = durationToSeconds(model.value, model.unit)
    if (seconds === null) return 'invalidNumber'
    if (seconds > maxSeconds) return 'maxExceeded'
    if (integerOnly && !Number.isInteger(seconds)) return 'integerRequired'
    return null
  }

  if (!model.min.trim() || !model.max.trim()) return required ? 'required' : null
  const min = durationToSeconds(model.min, model.unit)
  const max = durationToSeconds(model.max, model.unit)
  if (min === null || max === null) return 'invalidNumber'
  if (min > max) return 'rangeOrder'
  if (max > maxSeconds) return 'maxExceeded'
  if (integerOnly && (!Number.isInteger(min) || !Number.isInteger(max))) {
    return 'integerRequired'
  }
  return null
}
