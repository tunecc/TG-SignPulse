import { describe, expect, it } from 'vitest'
import {
  buildDurationIntervalValue,
  convertDurationNumber,
  createDurationInterval,
  durationToSeconds,
  formatDurationNumber,
  MAX_DURATION_SECONDS,
  parseDurationInterval,
  validateDurationInterval,
} from '../lib/duration-interval'

describe('duration-interval', () => {
  it('解析后端秒字符串', () => {
    expect(parseDurationInterval('')).toMatchObject({ mode: 'fixed', unit: 'seconds', value: '' })
    expect(parseDurationInterval('', { allowOff: true })).toMatchObject({ mode: 'off' })
    expect(parseDurationInterval('300')).toMatchObject({ mode: 'fixed', value: '300' })
    expect(parseDurationInterval('300-600')).toMatchObject({
      mode: 'range',
      min: '300',
      max: '600',
    })
    expect(parseDurationInterval('300 – 600')).toMatchObject({
      mode: 'range',
      min: '300',
      max: '600',
    })
  })

  it('按单位换算并生成秒字符串', () => {
    const fixed = { ...createDurationInterval('fixed'), value: '10', unit: 'minutes' as const }
    expect(buildDurationIntervalValue(fixed)).toBe('600')

    const range = {
      ...createDurationInterval('range'),
      min: '5',
      max: '10',
      unit: 'minutes' as const,
    }
    expect(buildDurationIntervalValue(range)).toBe('300-600')

    expect(buildDurationIntervalValue(createDurationInterval('off'))).toBe('')
  })

  it('账号间隔的 0 表示未启用', () => {
    const zero = { ...createDurationInterval('fixed'), value: '0' }
    expect(buildDurationIntervalValue(zero, { zeroMeansOff: true })).toBe('')
    expect(buildDurationIntervalValue(zero)).toBe('0')
  })

  it('切换单位时保持实际时长不变', () => {
    expect(convertDurationNumber('600', 'seconds', 'minutes')).toBe('10')
    expect(convertDurationNumber('10', 'minutes', 'seconds')).toBe('600')
    expect(convertDurationNumber('1.5', 'hours', 'minutes')).toBe('90')
    expect(convertDurationNumber('', 'seconds', 'minutes')).toBe('')
  })

  it('整数秒切换大单位后仍能还原为整数秒', () => {
    const minutes = convertDurationNumber('10', 'seconds', 'minutes', 7)
    expect(minutes).toBe('0.1666667')
    expect(convertDurationNumber(minutes, 'minutes', 'seconds')).toBe('10')

    const hours = convertDurationNumber('10', 'seconds', 'hours', 7)
    expect(hours).toBe('0.0027778')
    expect(convertDurationNumber(hours, 'hours', 'seconds')).toBe('10')
  })

  it('换算为秒并处理浮点噪声', () => {
    expect(durationToSeconds('1.5', 'minutes')).toBe(90)
    expect(durationToSeconds('-1', 'seconds')).toBeNull()
    expect(durationToSeconds('abc', 'seconds')).toBeNull()
    expect(formatDurationNumber(19.799999)).toBe('19.8')
  })

  it('校验必填、区间顺序、上限与整数秒', () => {
    expect(validateDurationInterval(createDurationInterval('fixed'), { required: true })).toBe('required')
    expect(validateDurationInterval(createDurationInterval('fixed'))).toBeNull()

    const range = {
      ...createDurationInterval('range'),
      min: '90',
      max: '30',
    }
    expect(validateDurationInterval(range)).toBe('rangeOrder')

    const tooLarge = {
      ...createDurationInterval('fixed'),
      value: String(MAX_DURATION_SECONDS + 1),
    }
    expect(validateDurationInterval(tooLarge)).toBe('maxExceeded')

    const fractional = {
      ...createDurationInterval('fixed'),
      value: '0.01',
      unit: 'minutes' as const,
    }
    expect(validateDurationInterval(fractional, { integerOnly: true })).toBe('integerRequired')
    expect(validateDurationInterval(fractional)).toBeNull()

    const validMinutes = {
      ...createDurationInterval('range'),
      min: '5',
      max: '10',
      unit: 'minutes' as const,
    }
    expect(validateDurationInterval(validMinutes, { required: true, integerOnly: true })).toBeNull()
  })
})
