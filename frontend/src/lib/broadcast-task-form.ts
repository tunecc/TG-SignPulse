/**
 * 独立群发任务创建页的纯函数。
 *
 * 只负责表单校验、任务命名、预估输入和创建 payload 组装，不直接发请求；
 * 页面组件负责选择账号/会话和提交。
 */
import type { ChatInfo, CreateSignTaskRequest, SignTaskChat } from './api'
import type { RawTaskAction, TaskActionItem } from './types'
import { buildActions, nextActionId } from './task-form-utils'
import {
  estimateBroadcast,
  isValidAccountInterval,
  parseAccountInterval,
  parseClockSeconds,
  sumSendDelayRange,
  type BroadcastEstimate,
  type NumericRange,
} from './task-broadcast-estimate'

export type BroadcastTaskDraft = {
  accountNames: string[]
  chats: ChatInfo[]
  /** 每天第一个账号启动时间，HH:MM */
  startTime: string
  /** 账号间隔：空、固定秒数或 min-max */
  accountInterval: string
  /** 动作序列，复用原生任务表单的动作编辑器 */
  actions: TaskActionItem[]
  /** 用于搜索/加载会话的账号 */
  chatSourceAccount: string
}

export type BroadcastTaskFieldErrors = Partial<
  Record<'accounts' | 'chats' | 'startTime' | 'accountInterval' | 'actions', string>
>

export type BroadcastTaskPreview = {
  chat: ChatInfo
  name: string
}

export type BroadcastTaskCreatePlan = BroadcastTaskPreview & {
  payload: CreateSignTaskRequest
}

const MAX_TASK_NAME_LENGTH = 80

export function chatLabel(chat: ChatInfo): string {
  return chat.title || chat.username || String(chat.id)
}

/** 去掉路径分隔符和控制字符，把空白折叠成下划线。 */
export function sanitizeTaskNamePart(value: string): string {
  const withoutControl = Array.from(String(value ?? ''))
    .map((char) => {
      const code = char.codePointAt(0) ?? 0
      return code < 32 || code === 127 ? '_' : char
    })
    .join('')
  const text = withoutControl
    .replace(/[/\\]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
  return text || 'chat'
}

/** 生成单个会话的任务名；同一个 used 集合内保证唯一。 */
export function buildBroadcastTaskName(chat: ChatInfo, used: Set<string> = new Set()): string {
  const suffix = String(chat.id).replace(/^-/, 'n')
  const prefix = `群发_${sanitizeTaskNamePart(chatLabel(chat))}`
  const maxBase = Math.max(8, MAX_TASK_NAME_LENGTH - suffix.length - 1)
  const base = `${prefix.slice(0, maxBase)}_${suffix}`
  let name = base
  let index = 2
  while (used.has(name)) {
    const tail = `_${index}`
    name = `${base.slice(0, Math.max(1, MAX_TASK_NAME_LENGTH - tail.length))}${tail}`
    index += 1
  }
  used.add(name)
  return name
}

/** 规范化账号间隔输入：去空白；空值返回空字符串。 */
export function normalizeBroadcastAccountInterval(raw: string | null | undefined): string {
  const text = String(raw ?? '').trim()
  if (!text) return ''
  return text.replace(/\s+/g, '')
}

/** 解析动作延迟；只接受非负数字或 min-max，最大值小于最小值视为非法。 */
export function parseBroadcastDelayValue(raw: string | null | undefined): NumericRange | null {
  const text = String(raw ?? '').trim()
  if (!text) return null
  const match = text.match(/^(\d+(?:\.\d+)?)(?:\s*-\s*(\d+(?:\.\d+)?))?$/)
  if (!match) return null
  const first = Number(match[1])
  const second = match[2] === undefined ? first : Number(match[2])
  if (!Number.isFinite(first) || !Number.isFinite(second)) return null
  if (second < first) return null
  return { min: first, max: second }
}

export function validateBroadcastTaskDraft(draft: BroadcastTaskDraft): BroadcastTaskFieldErrors {
  const errors: BroadcastTaskFieldErrors = {}
  const accounts = draft.accountNames.filter(Boolean)
  if (accounts.length === 0) {
    errors.accounts = 'broadcastTask.errors.accountsRequired'
  } else if (accounts.includes('*')) {
    errors.accounts = 'broadcastTask.errors.accountsWildcard'
  }

  if (draft.chats.length === 0) {
    errors.chats = 'broadcastTask.errors.chatsRequired'
  }

  if (parseClockSeconds(draft.startTime) === null) {
    errors.startTime = 'broadcastTask.errors.startTimeInvalid'
  }

  const interval = normalizeBroadcastAccountInterval(draft.accountInterval)
  if (interval && !isValidAccountInterval(interval)) {
    errors.accountInterval = 'broadcastTask.errors.accountIntervalInvalid'
  }

  if (draft.actions.length === 0) {
    errors.actions = 'broadcastTask.errors.actionsRequired'
  } else if (
    draft.actions.some(
      (action) =>
        (action.type === 'send_text' || action.type === 'click_text_button') &&
        !action.value.trim(),
    )
  ) {
    errors.actions = 'broadcastTask.errors.sendTextRequired'
  } else if (
    draft.actions.some(
      (action) => action.type === 'delay' && parseBroadcastDelayValue(action.value) === null,
    )
  ) {
    errors.actions = 'broadcastTask.errors.delayInvalid'
  } else if (
    draft.actions.some(
      (action) =>
        action.type === 'custom_plugin' &&
        !(action.value || action.plugin_name || '').trim(),
    )
  ) {
    errors.actions = 'broadcastTask.errors.pluginRequired'
  }

  return errors
}

export function hasBroadcastTaskErrors(errors: BroadcastTaskFieldErrors): boolean {
  return Object.keys(errors).length > 0
}

/** 按当前草稿计算最后一个账号/最后一条消息的预估；不足 2 个账号或间隔无效时返回 null。 */
export function buildBroadcastEstimate(draft: BroadcastTaskDraft): BroadcastEstimate | null {
  const normalized = normalizeBroadcastAccountInterval(draft.accountInterval)
  if (!normalized || !isValidAccountInterval(normalized)) return null
  const interval = parseAccountInterval(normalized)
  if (!interval) return null
  return estimateBroadcast({
    startTime: draft.startTime,
    accountCount: draft.accountNames.filter(Boolean).length,
    accountInterval: normalized,
    messageDelay: sumSendDelayRange(draft.actions),
  })
}

export function buildBroadcastChat(
  chat: ChatInfo,
  draft: BroadcastTaskDraft,
): SignTaskChat {
  const actions = buildActions(draft.actions) as RawTaskAction[]
  return {
    chat_id: chat.id,
    name: chatLabel(chat),
    action_interval: 1,
    source_account: draft.chatSourceAccount || draft.accountNames[0] || undefined,
    actions,
  }
}

export function buildBroadcastTaskPayload(
  chat: ChatInfo,
  draft: BroadcastTaskDraft,
  name: string,
): CreateSignTaskRequest {
  const accounts = draft.accountNames.filter(Boolean)
  return {
    name,
    account_name: accounts[0] || '',
    account_names: accounts,
    sign_at: draft.startTime.trim(),
    execution_mode: 'fixed',
    account_interval: normalizeBroadcastAccountInterval(draft.accountInterval),
    chats: [buildBroadcastChat(chat, draft)],
    random_seconds: 0,
    jitter_seconds: 0,
    sign_interval: 1,
    retry_count: 3,
    notify_on_failure: true,
    notify_on_success: true,
    tags: [],
  }
}

/** 生成“会话 → 任务名 → 创建 payload”的完整计划。 */
export function buildBroadcastCreatePlans(draft: BroadcastTaskDraft): BroadcastTaskCreatePlan[] {
  const used = new Set<string>()
  return draft.chats.map((chat) => {
    const name = buildBroadcastTaskName(chat, used)
    return {
      chat,
      name,
      payload: buildBroadcastTaskPayload(chat, draft, name),
    }
  })
}

/** 生成任务名预览，不组装 payload。 */
export function buildBroadcastTaskPreviews(draft: BroadcastTaskDraft): BroadcastTaskPreview[] {
  const used = new Set<string>()
  return draft.chats.map((chat) => ({ chat, name: buildBroadcastTaskName(chat, used) }))
}

/** 默认动作序列：发送文本 → 等待 10–30 秒 → 发送文本。 */
export function createDefaultBroadcastActions(): TaskActionItem[] {
  return [
    { id: nextActionId(), type: 'send_text', value: '', aiPrompt: '' },
    { id: nextActionId(), type: 'delay', value: '10-30', aiPrompt: '' },
    { id: nextActionId(), type: 'send_text', value: '', aiPrompt: '' },
  ]
}

/** 默认草稿：账号默认全选，开始时间 08:00。 */
export function createDefaultBroadcastDraft(accountNames: string[] = []): BroadcastTaskDraft {
  const accounts = [...accountNames]
  return {
    accountNames: accounts,
    chats: [],
    startTime: '08:00',
    accountInterval: '',
    actions: createDefaultBroadcastActions(),
    chatSourceAccount: accounts[0] || '',
  }
}
