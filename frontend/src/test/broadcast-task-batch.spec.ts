import { describe, expect, it } from 'vitest'
import {
  buildBroadcastBatchSavePlan,
  buildBroadcastBatchUpdate,
  buildBroadcastCreatePlans,
  buildBroadcastDetachUpdate,
  buildBroadcastDraftFromTasks,
  buildConvertToBroadcastUpdate,
  broadcastBatchSignature,
  isBroadcastTask,
  resolveBroadcastBatchTasks,
  type BroadcastTaskDraft,
} from '../lib/broadcast-task-form'
import type { ChatInfo, SignTask } from '../lib/api'
import type { TaskActionItem } from '../lib/types'

const chat = (id: number, title: string): ChatInfo => ({ id, title, type: 'channel' })

const sendText = (id: number, value: string): TaskActionItem => ({
  id,
  type: 'send_text',
  value,
  aiPrompt: '',
})

const draft = (overrides: Partial<BroadcastTaskDraft> = {}): BroadcastTaskDraft => ({
  accountNames: ['A', 'B'],
  chats: [chat(-1001, '群 A')],
  startTime: '08:00',
  accountInterval: '600',
  actions: [sendText(1, '第一条'), sendText(2, '第二条')],
  chatSourceAccount: 'A',
  ...overrides,
})

function task(overrides: Partial<SignTask> = {}): SignTask {
  return {
    name: '群发_群A_n1001',
    account_name: 'A',
    account_names: ['A', 'B'],
    sign_at: '08:00:00',
    chats: [
      {
        chat_id: -1001,
        name: '群 A',
        action_interval: 1,
        source_account: 'A',
        actions: [{ action: 1, text: '第一条' }],
      },
    ],
    random_seconds: 0,
    sign_interval: 1,
    account_interval: '600',
    enabled: true,
    execution_mode: 'fixed',
    broadcast_batch_id: '',
    broadcast_batch_detached: false,
    ...overrides,
  }
}

describe('broadcast batch helpers', () => {
  it('识别群发任务：批次标识或旧版群发前缀', () => {
    expect(isBroadcastTask({ name: '普通任务', broadcast_batch_id: '', broadcast_batch_detached: false })).toBe(false)
    expect(isBroadcastTask({ name: '普通任务', broadcast_batch_id: 'batch_1', broadcast_batch_detached: false })).toBe(true)
    expect(isBroadcastTask({ name: '群发_群A_n1001', broadcast_batch_id: '', broadcast_batch_detached: false })).toBe(true)
    // 从批次移除后即使保留群发前缀也按普通任务处理
    expect(isBroadcastTask({ name: '群发_群A_n1001', broadcast_batch_id: '', broadcast_batch_detached: true })).toBe(false)
  })

  it('按批次标识精确归组，忽略不同批次', () => {
    const seed = task({ name: '群发_群A_n1001', broadcast_batch_id: 'batch_1' })
    const same = task({ name: '群发_群B_n1002', broadcast_batch_id: 'batch_1' })
    const other = task({ name: '群发_群C_n1003', broadcast_batch_id: 'batch_2' })
    expect(resolveBroadcastBatchTasks([seed, same, other], seed)).toEqual([seed, same])
  })

  it('旧任务按账号集合、开始时间、账号间隔与动作完全一致归组', () => {
    const seed = task({ name: '群发_群A_n1001' })
    const same = task({
      name: '群发_群B_n1002',
      chats: [
        {
          chat_id: -1002,
          name: '群 B',
          action_interval: 1,
          source_account: 'A',
          actions: [{ action: 1, text: '第一条' }],
        },
      ],
    })
    const changed = task({
      name: '群发_群C_n1003',
      account_interval: '300',
      chats: [
        {
          chat_id: -1003,
          name: '群 C',
          action_interval: 1,
          source_account: 'A',
          actions: [{ action: 1, text: '第一条' }],
        },
      ],
    })
    expect(broadcastBatchSignature(seed)).toBe(broadcastBatchSignature(same))
    expect(resolveBroadcastBatchTasks([seed, same, changed], seed)).toEqual([seed, same])
  })

  it('从批次任务恢复共享字段、动作与目标会话', () => {
    const first = task()
    const second = task({
      name: '群发_群B_n1002',
      chats: [
        {
          chat_id: -1002,
          name: '群 B',
          action_interval: 1,
          source_account: 'B',
          actions: [{ action: 1, text: '第一条' }],
        },
      ],
    })
    const value = buildBroadcastDraftFromTasks([first, second])
    expect(value.accountNames).toEqual(['A', 'B'])
    expect(value.startTime).toBe('08:00')
    expect(value.accountInterval).toBe('600')
    expect(value.chats.map((item) => item.id)).toEqual([-1001, -1002])
    expect(value.actions.map((item) => item.value)).toEqual(['第一条'])
    expect(value.chatSourceAccount).toBe('A')
  })

  it('保存计划：保留、解除关联与新增会话', () => {
    const retainedTask = task()
    const removedTask = task({
      name: '群发_群B_n1002',
      chats: [
        {
          chat_id: -1002,
          name: '群 B',
          action_interval: 1,
          source_account: 'A',
          actions: [{ action: 1, text: '第一条' }],
        },
      ],
    })
    const addedChat = chat(-1003, '群 C')
    const plan = buildBroadcastBatchSavePlan({
      tasks: [retainedTask, removedTask],
      draft: draft({ chats: [chat(-1001, '群 A'), addedChat] }),
      existingTaskNames: [retainedTask.name, removedTask.name],
      batchId: 'batch_9',
    })
    expect(plan.batchId).toBe('batch_9')
    expect(plan.retained.map((item) => item.task.name)).toEqual([retainedTask.name])
    expect(plan.removed.map((item) => item.name)).toEqual([removedTask.name])
    expect(plan.added).toHaveLength(1)
    expect(plan.added[0].payload.broadcast_batch_id).toBe('batch_9')
    expect(plan.added[0].payload.chats[0].chat_id).toBe(-1003)
  })

  it('旧批次首次保存时生成批次标识', () => {
    const legacy = task()
    const plan = buildBroadcastBatchSavePlan({
      tasks: [legacy],
      draft: draft({ chats: [chat(-1001, '群 A')] }),
    })
    expect(plan.batchId).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(plan.batchId.length).toBeLessThanOrEqual(64)
    expect(plan.batchId).not.toBe(legacy.broadcast_batch_id)
  })

  it('批次更新保留会话元数据，仅替换共享字段与动作', () => {
    const original = task({
      chats: [
        {
          chat_id: -1001,
          name: '群 A',
          action_interval: 2,
          message_thread_id: 42,
          sender_filter: 'bot',
          source_account: 'A',
          actions: [{ action: 1, text: '旧动作' }],
        },
      ],
    })
    const update = buildBroadcastBatchUpdate(
      original,
      draft({ actions: [sendText(1, '新动作')] }),
      'batch_9',
    )
    expect(update.account_names).toEqual(['A', 'B'])
    expect(update.sign_at).toBe('08:00')
    expect(update.broadcast_batch_id).toBe('batch_9')
    expect(update.field_mask).toContain('chats')
    expect(update.chats?.[0].message_thread_id).toBe(42)
    expect(update.chats?.[0].sender_filter).toBe('bot')
    expect(update.chats?.[0].actions).toEqual([{ action: 1, text: '新动作' }])
  })

  it('解除批次关联只清空批次标识并标记已移除', () => {
    const update = buildBroadcastDetachUpdate(task({ broadcast_batch_id: 'batch_9' }))
    expect(update.field_mask).toEqual(['broadcast_batch_id', 'broadcast_batch_detached'])
    expect(update.broadcast_batch_id).toBe('')
    expect(update.broadcast_batch_detached).toBe(true)
  })

  it('已移除批次的任务不会重新归入旧批次', () => {
    const detached = task({
      name: '群发_群A_n1001',
      broadcast_batch_id: '',
      broadcast_batch_detached: true,
    })
    const legacy = task({ name: '群发_群B_n1002' })
    expect(resolveBroadcastBatchTasks([detached, legacy], detached)).toEqual([detached])
    expect(resolveBroadcastBatchTasks([detached, legacy], legacy)).toEqual([legacy])
  })

  it('普通任务转为群发只写入批次标识并保留其他配置', () => {
    const update = buildConvertToBroadcastUpdate(task({ name: '金鼎', revision: 'rev-1' }), 'batch_9')
    expect(update.revision).toBe('rev-1')
    expect(update.field_mask).toEqual(['broadcast_batch_id', 'broadcast_batch_detached'])
    expect(update.broadcast_batch_id).toBe('batch_9')
    expect(update.broadcast_batch_detached).toBe(false)
    expect(isBroadcastTask({ name: '金鼎', broadcast_batch_id: 'batch_9', broadcast_batch_detached: false })).toBe(true)
  })

  it('新建群发任务共用同一个批次标识', () => {
    const plans = buildBroadcastCreatePlans(
      draft({ chats: [chat(-1001, '群 A'), chat(-1002, '群 B')] }),
      'batch_9',
    )
    expect(plans.map((plan) => plan.payload.broadcast_batch_id)).toEqual(['batch_9', 'batch_9'])
  })
})
