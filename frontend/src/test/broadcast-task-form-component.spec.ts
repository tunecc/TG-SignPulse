/**
 * 群发任务表单：字段、动作编辑器、结构化间隔、预估、按会话创建与校验。
 */
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mockI18nPassthrough } from './composable-test-utils'
import { useAuthStore } from '../stores/auth'

const api = vi.hoisted(() => ({
  listAccounts: vi.fn(),
  getAccountChats: vi.fn(),
  searchAccountChats: vi.fn(),
  createSignTask: vi.fn(),
  getPlugins: vi.fn(),
}))

const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
  info: vi.fn(),
}))

vi.mock('../lib/api', () => api)
vi.mock('../composables/useI18n', () => ({
  useI18n: () => mockI18nPassthrough(),
}))
vi.mock('../composables/useToast', () => ({
  useToast: () => toast,
}))

import BroadcastTaskForm from '../components/tasks/BroadcastTaskForm.vue'
import DurationIntervalInput from '../components/DurationIntervalInput.vue'
import TaskFormActionsSection from '../components/tasks/TaskFormActionsSection.vue'

const accounts = Array.from({ length: 10 }, (_, index) => ({ name: `acc${index + 1}` }))
const chats = [
  { id: -1001, title: '群 A', type: 'supergroup' },
  { id: -1002, title: '群 B', type: 'supergroup' },
  { id: -1003, title: '群 C', type: 'supergroup' },
]

const mountForm = () =>
  mount(BroadcastTaskForm, {
    global: {
      stubs: { CustomSelect: true },
    },
  })

const selectChat = async (wrapper: ReturnType<typeof mountForm>, title: string) => {
  const label = wrapper.findAll('label').find((item) => item.text().includes(title))
  expect(label).toBeTruthy()
  await label!.find('input[type="checkbox"]').setValue(true)
}

const findDurationInput = (wrapper: ReturnType<typeof mountForm>, idPrefix: string) =>
  wrapper
    .findAllComponents(DurationIntervalInput)
    .find((item) => item.props('idPrefix') === idPrefix)

const findDelayInput = (wrapper: ReturnType<typeof mountForm>) =>
  wrapper
    .findAllComponents(DurationIntervalInput)
    .find((item) => String(item.props('idPrefix')).startsWith('action-delay-'))

describe('BroadcastTaskForm', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAuthStore().setToken('tok')
    api.listAccounts.mockResolvedValue({ accounts, total: accounts.length })
    api.getAccountChats.mockResolvedValue(chats)
    api.searchAccountChats.mockResolvedValue({ items: [] })
    api.createSignTask.mockResolvedValue({})
    api.getPlugins.mockResolvedValue([])
  })

  it('包含群发所需字段与原生动作编辑器，默认全选账号', async () => {
    const wrapper = mountForm()
    await flushPromises()

    expect(wrapper.find('#broadcast-start-time').exists()).toBe(true)
    expect(findDurationInput(wrapper, 'broadcast-account-interval')).toBeTruthy()
    expect(wrapper.findComponent(TaskFormActionsSection).exists()).toBe(true)
    expect(wrapper.findAll('input[aria-label="taskForm.inputText"]').length).toBe(2)
    expect(findDelayInput(wrapper)?.props('modelValue')).toBe('10-30')
    expect(wrapper.text()).toContain('broadcastTask.selectedAccounts')
    expect(wrapper.text()).toContain('"count":10')
    expect(wrapper.find('#broadcast-message-1').exists()).toBe(false)
    wrapper.unmount()
  })

  it('10 个账号、10 分钟间隔显示最后一个账号与最后一条消息时间', async () => {
    const wrapper = mountForm()
    await flushPromises()

    const interval = findDurationInput(wrapper, 'broadcast-account-interval')
    expect(interval).toBeTruthy()
    interval!.vm.$emit('update:modelValue', '600')
    const delay = findDelayInput(wrapper)
    expect(delay).toBeTruthy()
    delay!.vm.$emit('update:modelValue', '60-120')
    await nextTick()

    expect(wrapper.text()).toContain('09:30')
    expect(wrapper.text()).toContain('09:31')
    expect(wrapper.text()).toContain('09:32')
    wrapper.unmount()
  })

  it('按会话创建独立任务并提交动作序列 payload', async () => {
    const wrapper = mountForm()
    await flushPromises()

    findDurationInput(wrapper, 'broadcast-account-interval')!.vm.$emit('update:modelValue', '600')
    findDelayInput(wrapper)!.vm.$emit('update:modelValue', '60')
    const messages = wrapper.findAll('input[aria-label="taskForm.inputText"]')
    await messages[0].setValue('第一条')
    await messages[1].setValue('第二条')
    await selectChat(wrapper, '群 A')
    await selectChat(wrapper, '群 B')
    await selectChat(wrapper, '群 C')
    await nextTick()

    expect(wrapper.findAll('[data-testid="broadcast-selected-chat"]').length).toBe(3)
    expect(wrapper.text()).toContain('broadcastTask.selectedChats')

    await wrapper.find('[data-testid="broadcast-submit"]').trigger('click')
    await flushPromises()

    expect(api.createSignTask).toHaveBeenCalledTimes(3)
    const names = api.createSignTask.mock.calls.map(([, payload]) => payload.name)
    expect(new Set(names).size).toBe(3)
    for (const [, payload] of api.createSignTask.mock.calls) {
      expect(payload.sign_at).toBe('08:00')
      expect(payload.execution_mode).toBe('fixed')
      expect(payload.account_interval).toBe('600')
      expect(payload.account_names).toEqual(accounts.map((account) => account.name))
      expect(payload.chats).toHaveLength(1)
      expect(payload.chats[0].actions).toEqual([
        { action: 1, text: '第一条' },
        { action: 1, text: '第二条', delay: '60' },
      ])
    }
    expect(wrapper.emitted('created')).toHaveLength(1)
    wrapper.unmount()
  })

  it('可以添加额外动作', async () => {
    const wrapper = mountForm()
    await flushPromises()

    const addButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('taskForm.addAction'))
    expect(addButton).toBeTruthy()
    await addButton!.trigger('click')
    await nextTick()

    expect(wrapper.findAll('input[aria-label="taskForm.inputText"]').length).toBe(3)
    wrapper.unmount()
  })

  it('没有账号或消息时阻止提交', async () => {
    const wrapper = mountForm()
    await flushPromises()

    const clearAll = wrapper
      .findAll('button')
      .find((button) => button.text().includes('broadcastTask.clearAll'))
    expect(clearAll).toBeTruthy()
    await clearAll!.trigger('click')
    await flushPromises()

    await wrapper.find('[data-testid="broadcast-submit"]').trigger('click')
    await flushPromises()

    expect(toast.error).toHaveBeenCalled()
    expect(api.createSignTask).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('账号间隔非法时阻止提交', async () => {
    const wrapper = mountForm()
    await flushPromises()

    const messages = wrapper.findAll('input[aria-label="taskForm.inputText"]')
    await messages[0].setValue('第一条')
    await messages[1].setValue('第二条')
    await selectChat(wrapper, '群 A')

    const interval = findDurationInput(wrapper, 'broadcast-account-interval')
    const fixedButton = interval!
      .findAll('button')
      .find((button) => button.text().includes('durationInput.fixed'))
    expect(fixedButton).toBeTruthy()
    await fixedButton!.trigger('click')
    await nextTick()
    await wrapper.find('#broadcast-account-interval-value').setValue('90000')
    await nextTick()

    await wrapper.find('[data-testid="broadcast-submit"]').trigger('click')
    await flushPromises()

    expect(toast.error).toHaveBeenCalled()
    expect(api.createSignTask).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})
