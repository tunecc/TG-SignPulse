/**
 * 多账号群发时间预估纯函数。
 *
 * 只用于表单展示，不参与后端调度。账号顺序每天打乱不影响“最后一个账号”
 * 的累计偏移：它等于前 N-1 个账号间隔之和。
 */
import type { TaskActionItem } from './types'

export type NumericRange = { min: number; max: number }

export type EstimatedTimeRange = NumericRange & {
  /** 上下界相同（固定间隔） */
  fixed: boolean
}

export type BroadcastEstimate = {
  lastAccountStart: EstimatedTimeRange
  lastMessage: EstimatedTimeRange | null
}

export type BroadcastEstimateInput = {
  /** 任务开始时间，HH:MM 或 HH:MM:SS */
  startTime: string
  accountCount: number
  /** 后端 account_interval 字段的字符串值 */
  accountInterval: string
  /** 同一会话内从第一条发送到最后一条发送之间的延迟总和 */
  messageDelay?: NumericRange | null
}

export const MAX_ACCOUNT_INTERVAL_SECONDS = 86400

function parsePositiveSeconds(text: string): number {
  const value = Number(text)
  if (!Number.isFinite(value) || value < 0) throw new Error('ACCOUNT_INTERVAL_INVALID')
  return value
}

/** 解析账号间隔；空/0 返回 null，非法值抛错。 */
export function parseAccountInterval(raw: string | null | undefined): NumericRange | null {
  const text = String(raw ?? '').trim()
  if (!text) return null
  if (/^\d+$/.test(text)) {
    const value = parsePositiveSeconds(text)
    if (!Number.isInteger(value) || value > MAX_ACCOUNT_INTERVAL_SECONDS) {
      throw new Error('ACCOUNT_INTERVAL_INVALID')
    }
    return value === 0 ? null : { min: value, max: value }
  }
  const match = text.match(/^(\d+)\s*-\s*(\d+)$/)
  if (!match) throw new Error('ACCOUNT_INTERVAL_INVALID')
  const start = parsePositiveSeconds(match[1])
  const end = parsePositiveSeconds(match[2])
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start > end ||
    end > MAX_ACCOUNT_INTERVAL_SECONDS
  ) {
    throw new Error('ACCOUNT_INTERVAL_INVALID')
  }
  return end === 0 ? null : { min: start, max: end }
}

export function isValidAccountInterval(raw: string | null | undefined): boolean {
  try {
    parseAccountInterval(raw)
    return true
  } catch {
    return false
  }
}

export function parseClockSeconds(value: string): number | null {
  const match = String(value ?? '').trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/)
  if (!match) return null
  const hour = Number(match[1])
  const minute = Number(match[2])
  const second = Number(match[3] ?? 0)
  if (hour > 23 || minute > 59 || second > 59) return null
  return hour * 3600 + minute * 60 + second
}

/** 解析动作延迟，支持固定值、min-max 与小数；非法值返回 null。 */
export function parseActionDelay(raw: string | null | undefined): NumericRange | null {
  const text = String(raw ?? '').trim()
  if (!text) return null
  const match = text.match(/^(-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)$/)
  if (match) {
    const a = Number(match[1])
    const b = Number(match[2])
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null
    return { min: Math.max(0, Math.min(a, b)), max: Math.max(0, Math.max(a, b)) }
  }
  const value = Number(text)
  if (!Number.isFinite(value)) return null
  const normalized = Math.max(0, value)
  return { min: normalized, max: normalized }
}

/**
 * 统计同一会话中“第一条发送 → 最后一条发送”之间的延迟总和。
 * 第一条消息之前的延迟不计入最后一条消息时间。
 */
export function sumSendDelayRange(actions: TaskActionItem[]): NumericRange | null {
  const sendIndexes = actions
    .map((action, index) => (action.type === 'send_text' || action.type === 'send_dice' ? index : -1))
    .filter(index => index >= 0)
  if (sendIndexes.length === 0) return null

  const firstSend = sendIndexes[0]
  const lastSend = sendIndexes[sendIndexes.length - 1]
  let min = 0
  let max = 0
  for (let index = firstSend + 1; index <= lastSend; index += 1) {
    const action = actions[index]
    if (action?.type !== 'delay') continue
    const delay = parseActionDelay(action.value)
    if (!delay) continue
    min += delay.min
    max += delay.max
  }
  return { min, max }
}

export function estimateBroadcast(input: BroadcastEstimateInput): BroadcastEstimate | null {
  const interval = parseAccountInterval(input.accountInterval)
  const startSeconds = parseClockSeconds(input.startTime)
  if (!interval || startSeconds === null || input.accountCount < 2) return null

  const gapCount = input.accountCount - 1
  const lastAccountStart: EstimatedTimeRange = {
    min: startSeconds + gapCount * interval.min,
    max: startSeconds + gapCount * interval.max,
    fixed: interval.min === interval.max,
  }
  if (!input.messageDelay) {
    return { lastAccountStart, lastMessage: null }
  }
  return {
    lastAccountStart,
    lastMessage: {
      min: lastAccountStart.min + input.messageDelay.min,
      max: lastAccountStart.max + input.messageDelay.max,
      fixed: lastAccountStart.fixed && input.messageDelay.min === input.messageDelay.max,
    },
  }
}

/** 把秒数格式化为 HH:MM，并返回跨天数。 */
export function formatClockSeconds(totalSeconds: number): { text: string; dayOffset: number } {
  const whole = Math.max(0, Math.round(totalSeconds))
  const dayOffset = Math.floor(whole / 86400)
  const remainder = whole % 86400
  const hours = String(Math.floor(remainder / 3600)).padStart(2, '0')
  const minutes = String(Math.floor((remainder % 3600) / 60)).padStart(2, '0')
  return { text: `${hours}:${minutes}`, dayOffset }
}
