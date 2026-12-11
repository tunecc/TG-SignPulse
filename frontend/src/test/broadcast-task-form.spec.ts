import { describe, expect, it } from 'vitest'
import {
  buildBroadcastCreatePlans,
  buildBroadcastEstimate,
  buildBroadcastTaskName,
  buildBroadcastTaskPreviews,
  chatLabel,
  createDefaultBroadcastDraft,
  hasBroadcastTaskErrors,
  normalizeBroadcastAccountInterval,
  parseBroadcastDelayValue,
  sanitizeTaskNamePart,
  validateBroadcastTaskDraft,
  type BroadcastTaskDraft,
} from '../lib/broadcast-task-form'
import type { ChatInfo } from '../lib/api'
import type { TaskActionItem } from '../lib/types'

const chat = (id: number, title: string): ChatInfo => ({ id, title, type: 'channel' })

const sendText = (id: number, value: string): TaskActionItem => ({
  id,
  type: 'send_text',
  value,
  aiPrompt: '',
})

const delayAction = (id: number, value: string): TaskActionItem => ({
  id,
  type: 'delay',
  value,
  aiPrompt: '',
})

const defaultActions = (): TaskActionItem[] => [
  sendText(1, '第一条'),
  delayAction(2, '60'),
  sendText(3, '第二条'),
]

function draft(overrides: Partial<BroadcastTaskDraft> = {}): BroadcastTaskDraft {
  return {
    accountNames: ['A', 'B'],
    chats: [chat(-1001, '群 A')],
    startTime: '08:00',
    accountInterval: '600',
    actions: defaultActions(),
    chatSourceAccount: 'A',
    ...overrides,
  }
}

describe('broadcast-task-form', () => {
  it('生成可读且唯一的任务名', () => {
    const used = new Set<string>()
    const first = buildBroadcastTaskName(chat(-1001, '群 A/测试'), used)
    const second = buildBroadcastTaskName(chat(-1001, '群 A/测试'), used)
    expect(first).toContain('群_A_测试')
    expect(first).toContain('n1001')
    expect(first).not.toContain('/')
    expect(second).not.toBe(first)
    expect(second.endsWith('_2')).toBe(true)
  })

  it('清理任务名中的路径分隔符与空白', () => {
    expect(sanitizeTaskNamePart(' a/b\\c  d ')).toBe('a_b_c_d')
  })

  it('解析动作延迟：固定值、区间、非法值', () => {
    expect(parseBroadcastDelayValue('30')).toEqual({ min: 30, max: 30 })
    expect(parseBroadcastDelayValue('30 - 90')).toEqual({ min: 30, max: 90 })
    expect(parseBroadcastDelayValue('')).toBeNull()
    expect(parseBroadcastDelayValue('-1')).toBeNull()
    expect(parseBroadcastDelayValue('a-b')).toBeNull()
    expect(parseBroadcastDelayValue('90-30')).toBeNull()
  })

  it('规范化账号间隔', () => {
    expect(normalizeBroadcastAccountInterval(' 300 - 600 ')).toBe('300-600')
    expect(normalizeBroadcastAccountInterval('')).toBe('')
  })

  it('校验必填项和格式', () => {
    expect(hasBroadcastTaskErrors(validateBroadcastTaskDraft(draft()))).toBe(false)

    const missing = validateBroadcastTaskDraft(draft({
      accountNames: [],
      chats: [],
      actions: [],
      startTime: '25:00',
      accountInterval: '600-300',
    }))
    expect(missing.accounts).toBeTruthy()
    expect(missing.chats).toBeTruthy()
    expect(missing.actions).toBeTruthy()
    expect(missing.startTime).toBeTruthy()
    expect(missing.accountInterval).toBeTruthy()

    expect(validateBroadcastTaskDraft(draft({ accountNames: ['*'] })).accounts).toBeTruthy()
  })

  it('校验空发送文本与非法延迟', () => {
    expect(validateBroadcastTaskDraft(draft({
      actions: [sendText(1, '  ')],
    })).actions).toBeTruthy()

    expect(validateBroadcastTaskDraft(draft({
      actions: [sendText(1, '正常'), delayAction(2, 'abc')],
    })).actions).toBeTruthy()

    expect(validateBroadcastTaskDraft(draft({
      actions: [sendText(1, '正常'), delayAction(2, '90-30')],
    })).actions).toBeTruthy()
  })

  it('空账号间隔与无延迟动作视为未启用', () => {
    expect(hasBroadcastTaskErrors(validateBroadcastTaskDraft(draft({
      accountInterval: '',
      actions: [sendText(1, '第一条'), sendText(2, '第二条')],
    })))).toBe(false)
    expect(buildBroadcastEstimate(draft({ accountInterval: '' }))).toBeNull()
  })

  it('10 个账号、10 分钟间隔：最后一个账号 09:30，最后一条消息 09:31', () => {
    const estimate = buildBroadcastEstimate(draft({
      accountNames: Array.from({ length: 10 }, (_, i) => `acc${i + 1}`),
      accountInterval: '600',
      actions: defaultActions(),
    }))
    expect(estimate).not.toBeNull()
    expect(estimate!.lastAccountStart).toMatchObject({ min: 34200, max: 34200, fixed: true })
    expect(estimate!.lastMessage).toMatchObject({ min: 34260, max: 34260, fixed: true })
  })

  it('随机账号间隔显示上下界', () => {
    const estimate = buildBroadcastEstimate(draft({
      accountNames: Array.from({ length: 10 }, (_, i) => `acc${i + 1}`),
      accountInterval: '300-600',
      actions: [sendText(1, '第一条'), delayAction(2, '30-90'), sendText(3, '第二条')],
    }))
    expect(estimate).not.toBeNull()
    expect(estimate!.lastAccountStart).toMatchObject({ min: 31500, max: 34200, fixed: false })
    expect(estimate!.lastMessage).toMatchObject({ min: 31530, max: 34290, fixed: false })
  })

  it('没有延迟时最后一条消息时间等于最后账号开始时间', () => {
    const estimate = buildBroadcastEstimate(draft({
      accountNames: Array.from({ length: 10 }, (_, i) => `acc${i + 1}`),
      accountInterval: '600',
      actions: [sendText(1, '第一条'), sendText(2, '第二条')],
    }))
    expect(estimate).not.toBeNull()
    expect(estimate!.lastMessage).toMatchObject({ min: 34200, max: 34200, fixed: true })
  })

  it('按会话生成独立任务与 payload', () => {
    const plans = buildBroadcastCreatePlans(draft({
      chats: [chat(-1001, '群 A'), chat(-1002, '群 B'), chat(-1003, '群 C')],
    }))
    expect(plans).toHaveLength(3)
    expect(new Set(plans.map((p) => p.name)).size).toBe(3)

    const payload = plans[0].payload
    expect(payload.name).toBe(plans[0].name)
    expect(payload.account_name).toBe('A')
    expect(payload.account_names).toEqual(['A', 'B'])
    expect(payload.sign_at).toBe('08:00')
    expect(payload.execution_mode).toBe('fixed')
    expect(payload.account_interval).toBe('600')
    expect(payload.chats).toHaveLength(1)
    expect(payload.chats[0].chat_id).toBe(-1001)
    expect(payload.chats[0].source_account).toBe('A')
    expect(payload.chats[0].actions).toEqual([
      { action: 1, text: '第一条' },
      { action: 1, text: '第二条', delay: '60' },
    ])
  })

  it('按动作编辑器顺序生成任意动作序列', () => {
    const plans = buildBroadcastCreatePlans(draft({
      actions: [
        sendText(1, '开场'),
        delayAction(2, '5-10'),
        { id: 3, type: 'send_dice', value: '🎲', aiPrompt: '' },
        { id: 4, type: 'send_text', value: '收尾', aiPrompt: '' },
      ],
    }))
    expect(plans[0].payload.chats[0].actions).toEqual([
      { action: 1, text: '开场' },
      { action: 2, dice: '🎲', delay: '5-10' },
      { action: 1, text: '收尾' },
    ])
  })

  it('没有延迟动作时不生成 delay', () => {
    const plans = buildBroadcastCreatePlans(draft({
      actions: [sendText(1, '第一条'), sendText(2, '第二条')],
    }))
    expect(plans[0].payload.chats[0].actions).toEqual([
      { action: 1, text: '第一条' },
      { action: 1, text: '第二条' },
    ])
  })

  it('任务名预览与创建计划使用相同名称', () => {
    const input = draft({ chats: [chat(-1001, '群 A'), chat(-1002, '群 B')] })
    const previews = buildBroadcastTaskPreviews(input)
    const plans = buildBroadcastCreatePlans(input)
    expect(previews.map((p) => p.name)).toEqual(plans.map((p) => p.name))
  })

  it('默认草稿使用第一个账号作为会话来源，并提供两条消息加延迟', () => {
    const value = createDefaultBroadcastDraft(['acc1', 'acc2'])
    expect(value.accountNames).toEqual(['acc1', 'acc2'])
    expect(value.chatSourceAccount).toBe('acc1')
    expect(value.startTime).toBe('08:00')
    expect(value.actions.map((action) => action.type)).toEqual(['send_text', 'delay', 'send_text'])
    expect(value.actions[1].value).toBe('10-30')
  })

  it('会话标签优先使用标题', () => {
    expect(chatLabel(chat(-1, '标题'))).toBe('标题')
    expect(chatLabel({ id: -2, username: 'user', type: 'user' })).toBe('user')
    expect(chatLabel({ id: -3, type: 'user' })).toBe('-3')
  })
})
