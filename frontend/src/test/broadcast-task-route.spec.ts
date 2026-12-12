/**
 * 群发创建页路由：独立路由，不与现有任务弹窗共用。
 */
import { describe, expect, it } from 'vitest'
import router from '../router'

describe('群发任务路由', () => {
  it('提供 /tasks/broadcast/new 独立页面', () => {
    expect(router.hasRoute('broadcast-task-create')).toBe(true)
    const resolved = router.resolve('/tasks/broadcast/new')
    expect(resolved.name).toBe('broadcast-task-create')
    expect(resolved.path).toBe('/tasks/broadcast/new')
  })

  it('提供 /tasks/broadcast/edit 批次编辑页', () => {
    expect(router.hasRoute('broadcast-task-edit')).toBe(true)
    const resolved = router.resolve('/tasks/broadcast/edit?task=群发_群A_n1001')
    expect(resolved.name).toBe('broadcast-task-edit')
    expect(resolved.path).toBe('/tasks/broadcast/edit')
  })
})
