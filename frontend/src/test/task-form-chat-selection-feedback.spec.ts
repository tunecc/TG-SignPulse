/**
 * 现有任务表单会话搜索：选中后保留可见反馈。
 */
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { mockI18nPassthrough } from './composable-test-utils'

vi.mock('../lib/api', () => ({
  listAccountFolders: vi.fn().mockResolvedValue([]),
  listForumTopics: vi.fn().mockResolvedValue([]),
}))
vi.mock('../composables/useI18n', () => ({
  useI18n: () => mockI18nPassthrough(),
}))

import TaskFormTargetSection from '../components/tasks/TaskFormTargetSection.vue'

const chat = { id: -1001, title: '群 A', type: 'supergroup' }

const mountSection = (overrides: Record<string, unknown> = {}) =>
  mount(TaskFormTargetSection, {
    props: {
      isEditing: false,
      createMode: 'shared',
      targetChats: [],
      activeChatIndex: 0,
      selectedAccount: '',
      selectedAccounts: [],
      selectedChatId: -1001,
      messageThreadId: '',
      senderFilter: '',
      showAdvanced: false,
      availableChats: [chat],
      chatSearch: '',
      chatSearchResults: [],
      chatSearchLoading: false,
      chatListRefreshing: false,
      chatListError: '',
      bulkSelectedChatIds: [],
      ...overrides,
    },
    global: {
      stubs: { CustomSelect: true },
    },
  })

describe('TaskFormTargetSection 会话选中反馈', () => {
  it('已选会话显示名称、ID 和勾选 chip', () => {
    const wrapper = mountSection()
    const chip = wrapper.find('[data-testid="selected-chat-chip"]')

    expect(chip.exists()).toBe(true)
    expect(chip.text()).toContain('taskForm.selectedChat')
    expect(chip.text()).toContain('群 A')
    expect(chip.text()).toContain('-1001')
  })

  it('清除按钮会清空已选会话', async () => {
    const wrapper = mountSection()
    const chip = wrapper.find('[data-testid="selected-chat-chip"]')
    await chip.find('button').trigger('click')

    expect(wrapper.emitted('update:selectedChatId')).toEqual([[0]])
    expect(wrapper.emitted('update:selectedChatName')).toEqual([['']])
  })

  it('搜索结果里的已选项高亮并显示“已选择”', () => {
    const wrapper = mountSection({ chatSearch: 'A', chatSearchResults: [chat] })
    const option = wrapper.find('[role="option"]')

    expect(option.exists()).toBe(true)
    expect(option.attributes('aria-selected')).toBe('true')
    expect(option.classes().join(' ')).toContain('bg-[var(--sp-accent-soft)]')
    expect(option.text()).toContain('taskForm.selected')
  })

  it('点击搜索结果会交给父级替换选择', async () => {
    const wrapper = mountSection({ chatSearch: 'A', chatSearchResults: [chat] })
    await wrapper.find('[role="option"]').trigger('click')

    expect(wrapper.emitted('select-chat')?.[0]).toEqual([chat])
  })
})
