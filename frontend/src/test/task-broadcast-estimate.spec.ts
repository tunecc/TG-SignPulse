import { describe, expect, it } from 'vitest'
import {
  estimateBroadcast,
  formatClockSeconds,
  parseAccountInterval,
  sumSendDelayRange,
} from '../lib/task-broadcast-estimate'
import type { TaskActionItem } from '../lib/types'

const action = (id: number, type: TaskActionItem['type'], value = ''): TaskActionItem => ({
  id,
  type,
  value,
  aiPrompt: '',
})

describe('parseAccountInterval', () => {
  it('supports disabled, fixed and min-max values', () => {
    expect(parseAccountInterval('')).toBeNull()
    expect(parseAccountInterval('0')).toBeNull()
    expect(parseAccountInterval('300')).toEqual({ min: 300, max: 300 })
    expect(parseAccountInterval('300-600')).toEqual({ min: 300, max: 600 })
    expect(parseAccountInterval(' 0300 - 0600 ')).toEqual({ min: 300, max: 600 })
  })

  it('rejects invalid values', () => {
    expect(() => parseAccountInterval('-1')).toThrow()
    expect(() => parseAccountInterval('abc')).toThrow()
    expect(() => parseAccountInterval('600-300')).toThrow()
    expect(() => parseAccountInterval('90000')).toThrow()
  })
})

describe('sumSendDelayRange', () => {
  it('counts only delays between the first and last send', () => {
    const actions = [
      action(1, 'delay', '5'),
      action(2, 'send_text', 'first'),
      action(3, 'delay', '60-120'),
      action(4, 'send_text', 'second'),
      action(5, 'delay', '30'),
    ]
    expect(sumSendDelayRange(actions)).toEqual({ min: 60, max: 120 })
  })

  it('returns null without send actions and zero for a single send', () => {
    expect(sumSendDelayRange([action(1, 'delay', '10')])).toBeNull()
    expect(sumSendDelayRange([action(1, 'send_text', 'only')])).toEqual({ min: 0, max: 0 })
  })
})

describe('estimateBroadcast', () => {
  it('estimates last account start and last message for range intervals', () => {
    const estimate = estimateBroadcast({
      startTime: '08:00',
      accountCount: 10,
      accountInterval: '300-600',
      messageDelay: { min: 60, max: 120 },
    })
    expect(estimate).not.toBeNull()
    expect(estimate!.lastAccountStart).toEqual({ min: 31500, max: 34200, fixed: false })
    expect(estimate!.lastMessage).toEqual({ min: 31560, max: 34320, fixed: false })
    expect(formatClockSeconds(estimate!.lastAccountStart.min).text).toBe('08:45')
    expect(formatClockSeconds(estimate!.lastAccountStart.max).text).toBe('09:30')
    expect(formatClockSeconds(estimate!.lastMessage!.max).text).toBe('09:32')
  })

  it('uses a single point for fixed intervals', () => {
    const estimate = estimateBroadcast({
      startTime: '08:00',
      accountCount: 10,
      accountInterval: '300',
      messageDelay: { min: 60, max: 60 },
    })
    expect(estimate!.lastAccountStart).toEqual({ min: 31500, max: 31500, fixed: true })
    expect(estimate!.lastMessage).toEqual({ min: 31560, max: 31560, fixed: true })
  })

  it('returns null without at least two accounts or valid start time', () => {
    expect(
      estimateBroadcast({ startTime: '08:00', accountCount: 1, accountInterval: '300' }),
    ).toBeNull()
    expect(
      estimateBroadcast({ startTime: 'not-a-time', accountCount: 3, accountInterval: '300' }),
    ).toBeNull()
  })
})

describe('formatClockSeconds', () => {
  it('formats times and tracks day rollover', () => {
    expect(formatClockSeconds(8 * 3600 + 45 * 60)).toEqual({ text: '08:45', dayOffset: 0 })
    expect(formatClockSeconds(25 * 3600 + 5 * 60)).toEqual({ text: '01:05', dayOffset: 1 })
  })
})
