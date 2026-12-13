/**
 * 独立群发任务创建页的纯函数。
 *
 * 只负责表单校验、任务命名、预估输入和创建 payload 组装，不直接发请求；
 * 页面组件负责选择账号/会话和提交。
 */
import type {
  ChatInfo,
  CreateSignTaskRequest,
  SignTask,
  SignTaskChat,
  UpdateSignTaskRequest,
} from './api'
import type { RawTaskAction, TaskActionItem } from './types'
import { buildActions, nextActionId, parseActions, parseStepsToActions } from './task-form-utils'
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

/** 群发任务统一使用的前缀；旧任务没有批次标识时按该前缀判断来源。 */
export const BROADCAST_TASK_NAME_PREFIX = '群发_'

/** 是否为群发任务：有批次标识，或沿用旧版群发命名；已解除批次的普通任务不再归入。 */
export function isBroadcastTask(
  task: Pick<SignTask, 'name' | 'broadcast_batch_id' | 'broadcast_batch_detached'>,
): boolean {
  if (task.broadcast_batch_detached) return false
  return Boolean(String(task.broadcast_batch_id || '').trim()) ||
    String(task.name || '').startsWith(BROADCAST_TASK_NAME_PREFIX)
}

/** 取任务唯一的群发目标会话；群发任务创建时每个会话对应一个独立任务。 */
export function broadcastChatFromTask(task: SignTask): ChatInfo | null {
  const chat = task.chats?.[0]
  if (!chat) return null
  const id = Number(chat.chat_id)
  if (!Number.isFinite(id) || id === 0) return null
  return {
    id,
    title: chat.name || String(id),
    type: 'broadcast',
  }
}

/** 旧批次归组签名：账号集合、开始时间、账号间隔与动作完全一致。 */
export function broadcastBatchSignature(task: SignTask): string {
  const accounts = (task.account_names?.length ? task.account_names : [task.account_name])
    .filter(Boolean)
    .slice()
    .sort()
  const chat = task.chats?.[0]
  const actions = chat?.actions || chat?.steps || []
  return JSON.stringify({
    accounts,
    sign_at: String(task.sign_at || '').trim(),
    account_interval: String(task.account_interval || '').trim(),
    actions,
  })
}

/**
 * 解析任务列表中的同一群发批次。
 *
 * 优先按 `broadcast_batch_id` 精确归组；旧任务没有标识时，只把「群发_」前缀且共享
 * 账号集合/开始时间/账号间隔/动作完全一致的任务视为同一批次。
 */
export function resolveBroadcastBatchTasks(tasks: SignTask[], seed: SignTask): SignTask[] {
  if (seed.broadcast_batch_detached) return [seed]
  const batchId = String(seed.broadcast_batch_id || '').trim()
  if (batchId) {
    return tasks.filter((task) => String(task.broadcast_batch_id || '').trim() === batchId)
  }
  if (!String(seed.name || '').startsWith(BROADCAST_TASK_NAME_PREFIX)) return [seed]
  const signature = broadcastBatchSignature(seed)
  const matched = tasks.filter(
    (task) =>
      !task.broadcast_batch_detached &&
      !String(task.broadcast_batch_id || '').trim() &&
      String(task.name || '').startsWith(BROADCAST_TASK_NAME_PREFIX) &&
      broadcastBatchSignature(task) === signature,
  )
  return matched.length > 0 ? matched : [seed]
}

/** 生成批次标识；后端只接受字母数字与 `_-`，长度上限 64。 */
export function createBroadcastBatchId(): string {
  const uuid = globalThis.crypto?.randomUUID?.()
  if (uuid) return uuid.replace(/-/g, '')
  return `batch_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
}

/** 规范化开始时间：`HH:MM:SS` 收敛为 `HH:MM`，其余保持原样。 */
export function normalizeBroadcastStartTime(value: string | null | undefined): string {
  const text = String(value ?? '').trim()
  const match = text.match(/^(\d{1,2}:\d{2})(?::\d{2})?$/)
  return match ? match[1] : text
}

/** 从任务配置解析动作序列；优先原生 actions，其次 PulseFlow steps。 */
export function broadcastActionsFromTask(task: SignTask): TaskActionItem[] {
  const chat = task.chats?.[0]
  const actions = parseActions((chat?.actions || []) as RawTaskAction[])
  if (actions.length > 0) return actions
  return parseStepsToActions(chat?.steps || []) || []
}

/** 按批次内任务恢复共享字段与目标会话草稿。 */
export function buildBroadcastDraftFromTasks(tasks: SignTask[]): BroadcastTaskDraft {
  const seed = tasks[0]
  const rawAccounts = seed?.account_names?.length
    ? seed.account_names
    : [seed?.account_name || '']
  const accountNames = rawAccounts.filter((name) => Boolean(name) && name !== '*')
  const chats = tasks
    .map((task) => broadcastChatFromTask(task))
    .filter((chat): chat is ChatInfo => chat !== null)
  const seedChat = seed?.chats?.[0]
  return {
    accountNames,
    chats,
    startTime: normalizeBroadcastStartTime(seed?.sign_at) || '08:00',
    accountInterval: String(seed?.account_interval || ''),
    actions: seed ? broadcastActionsFromTask(seed) : createDefaultBroadcastActions(),
    chatSourceAccount: seedChat?.source_account || accountNames[0] || '',
  }
}

export type BroadcastBatchSavePlan = {
  /** 保存后批次内任务统一使用的标识（旧批次首次保存时生成）。 */
  batchId: string
  /** 保留并更新共享配置的任务。 */
  retained: { task: SignTask; chat: ChatInfo }[]
  /** 从批次中移除、降级为普通任务的任务。 */
  removed: SignTask[]
  /** 新增目标会话对应需要创建的任务。 */
  added: BroadcastTaskCreatePlan[]
}

/** 根据草稿差异生成批次保存计划：更新、解除关联、创建三类动作。 */
export function buildBroadcastBatchSavePlan(input: {
  tasks: SignTask[]
  draft: BroadcastTaskDraft
  existingTaskNames?: Iterable<string>
  batchId?: string
}): BroadcastBatchSavePlan {
  const { tasks, draft } = input
  const taskByChatId = new Map<number, SignTask>()
  for (const task of tasks) {
    const chat = broadcastChatFromTask(task)
    if (chat) taskByChatId.set(chat.id, task)
  }

  const draftChatIds = new Set(draft.chats.map((chat) => chat.id))
  const batchId = String(input.batchId || tasks[0]?.broadcast_batch_id || '').trim() ||
    createBroadcastBatchId()

  const retained: { task: SignTask; chat: ChatInfo }[] = []
  for (const chat of draft.chats) {
    const task = taskByChatId.get(chat.id)
    if (task) retained.push({ task, chat })
  }

  const removed = tasks.filter((task) => {
    const chat = broadcastChatFromTask(task)
    return chat === null || !draftChatIds.has(chat.id)
  })

  const used = new Set<string>(input.existingTaskNames || tasks.map((task) => task.name))
  const added = draft.chats
    .filter((chat) => !taskByChatId.has(chat.id))
    .map((chat) => {
      const name = buildBroadcastTaskName(chat, used)
      return {
        chat,
        name,
        payload: buildBroadcastTaskPayload(chat, draft, name, batchId),
      }
    })

  return { batchId, retained, removed, added }
}

/** 批次编辑时更新单个任务的共享字段，同时保留会话原有元数据。 */
export function buildBroadcastBatchUpdate(
  task: SignTask,
  draft: BroadcastTaskDraft,
  batchId: string,
): UpdateSignTaskRequest {
  const chats: SignTaskChat[] = task.chats?.length
    ? JSON.parse(JSON.stringify(task.chats)) as SignTaskChat[]
    : [{ chat_id: 0, name: '', action_interval: 1 }]
  const chat = chats[0]
  delete chat.steps
  delete chat.flow_graph
  delete chat.initial_step_id
  chat.name = chat.name || broadcastChatFromTask(task)?.title || ''
  chat.source_account = chat.source_account || draft.chatSourceAccount || draft.accountNames[0] || undefined
  chat.actions = buildActions(draft.actions) as RawTaskAction[]
  return {
    revision: task.revision,
    field_mask: [
      'account_names',
      'sign_at',
      'account_interval',
      'chats',
      'broadcast_batch_id',
      'broadcast_batch_detached',
    ],
    account_names: draft.accountNames.filter(Boolean),
    sign_at: draft.startTime.trim(),
    account_interval: normalizeBroadcastAccountInterval(draft.accountInterval),
    chats,
    broadcast_batch_id: batchId,
    broadcast_batch_detached: false,
  }
}

/** 普通任务转为单任务群发批次：只写批次标识，任务配置与历史保持不变。 */
export function buildConvertToBroadcastUpdate(
  task: SignTask,
  batchId: string,
): UpdateSignTaskRequest {
  return {
    revision: task.revision,
    field_mask: ['broadcast_batch_id', 'broadcast_batch_detached'],
    broadcast_batch_id: String(batchId || '').trim(),
    broadcast_batch_detached: false,
  }
}

/** 从批次中移除会话：只清空批次标识，保留任务与历史。 */
export function buildBroadcastDetachUpdate(task: SignTask): UpdateSignTaskRequest {
  return {
    revision: task.revision,
    field_mask: ['broadcast_batch_id', 'broadcast_batch_detached'],
    broadcast_batch_id: '',
    broadcast_batch_detached: true,
  }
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
  batchId = '',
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
    broadcast_batch_id: batchId,
  }
}

/** 生成“会话 → 任务名 → 创建 payload”的完整计划。 */
export function buildBroadcastCreatePlans(
  draft: BroadcastTaskDraft,
  batchId = createBroadcastBatchId(),
): BroadcastTaskCreatePlan[] {
  const used = new Set<string>()
  return draft.chats.map((chat) => {
    const name = buildBroadcastTaskName(chat, used)
    return {
      chat,
      name,
      payload: buildBroadcastTaskPayload(chat, draft, name, batchId),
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
