/**
 * Task 11: TaskLogsModal Component Test Gate
 *
 * Verifies:
 * 1. Component mounting with header extra slots (connection badge, live status badge).
 * 2. VirtualLogViewer integration and rendering of realtime logs.
 * 3. Tab switching between history and hits for listen mode tasks.
 * 4. Refresh button triggers appropriate load action.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'

const streamSpy = vi.hoisted(() => ({
  disconnect: vi.fn(),
  connect: vi.fn(),
  resetLiveFailure: vi.fn(),
  clearLiveStatus: vi.fn(),
  clearRealtimeLogs: vi.fn(),
}))

const hitsSpy = vi.hoisted(() => ({
  loadHits: vi.fn(),
  exportHits: vi.fn(),
  clearHits: vi.fn(),
  loadMoreHits: vi.fn(),
  ensureHitsAutoRefresh: vi.fn(),
  clearHitsAutoRefresh: vi.fn(),
  resetHitsState: vi.fn(),
}))

const sharedRealtimeLogs = ref<string[]>([])
const sharedIsRunning = ref(false)
const sharedLivePhase = ref('')
const sharedLivePhaseDetail = ref('')
const sharedLiveFailureCategory = ref('')
const sharedLiveState = ref('')
const sharedLiveStatusLabel = ref('')
const sharedLiveStatusToneClass = ref('')
const sharedConnectionState = ref<'connected' | 'reconnecting' | 'polling' | 'closed'>('closed')
const sharedConnectionStateText = ref('')
const sharedRetryAttempt = ref(0)
const sharedBackoffDelayMs = ref(0)

vi.mock('../composables/useI18n', () => ({
  useI18n: () => ({ t: (k: string) => k }),
}))

vi.mock('../composables/useToast', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), show: vi.fn() }),
}))

vi.mock('../composables/useTaskRunStream', () => ({
  useTaskRunStream: () => ({
    realtimeLogs: sharedRealtimeLogs,
    isRunning: sharedIsRunning,
    livePhase: sharedLivePhase,
    livePhaseDetail: sharedLivePhaseDetail,
    liveFailureCategory: sharedLiveFailureCategory,
    liveState: sharedLiveState,
    liveStatusLabel: sharedLiveStatusLabel,
    liveStatusToneClass: sharedLiveStatusToneClass,
    connectionState: sharedConnectionState,
    connectionStateText: sharedConnectionStateText,
    retryAttempt: sharedRetryAttempt,
    backoffDelayMs: sharedBackoffDelayMs,
    connect: streamSpy.connect,
    disconnect: streamSpy.disconnect,
    resetLiveFailure: streamSpy.resetLiveFailure,
    clearLiveStatus: streamSpy.clearLiveStatus,
    clearRealtimeLogs: streamSpy.clearRealtimeLogs,
  }),
}))

vi.mock('../composables/useTaskHits', () => ({
  useTaskHits: () => ({
    hitRecords: ref([]),
    hitGroups: ref([]),
    hitTotal: ref(5),
    hitsView: ref('list'),
    hitGroupBy: ref('chat'),
    hitsLoading: ref(false),
    hitsLoadingMore: ref(false),
    hitsExporting: ref(false),
    hitsClearing: ref(false),
    canLoadMoreHits: ref(false),
    loadHits: hitsSpy.loadHits,
    loadMoreHits: hitsSpy.loadMoreHits,
    exportHits: hitsSpy.exportHits,
    clearHits: hitsSpy.clearHits,
    ensureHitsAutoRefresh: hitsSpy.ensureHitsAutoRefresh,
    clearHitsAutoRefresh: hitsSpy.clearHitsAutoRefresh,
    resetHitsState: hitsSpy.resetHitsState,
  }),
}))

const statusSpy = vi.hoisted(() => ({
  getSignTaskHistory: vi.fn(async () => [] as any[]),
  getSignTaskAccountStatus: vi.fn(async () => ({
    task_name: 'test-task',
    total: 0,
    accounts: [] as any[],
  })),
}))

vi.mock('../lib/api/sign-tasks', () => ({
  getSignTaskHistory: statusSpy.getSignTaskHistory,
  getSignTaskAccountStatus: statusSpy.getSignTaskAccountStatus,
}))

import TaskLogsModal from '../components/tasks/TaskLogsModal.vue'
import TaskLogsAccountOverview from '../components/tasks/TaskLogsAccountOverview.vue'
import TaskLogsHistoryPanel from '../components/tasks/TaskLogsHistoryPanel.vue'
import TaskSignCalendar from '../components/tasks/TaskSignCalendar.vue'

const dummyTask = {
  id: 't-test',
  name: 'test-task',
  account_name: 'acc-1',
  account_names: ['acc-1'],
  isListenMode: true,
  hitCount: 5,
  raw: {
    name: 'test-task',
    account_name: 'acc-1',
    execution_mode: 'listen',
  },
} as any

describe('TaskLogsModal Component Tests', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    statusSpy.getSignTaskHistory.mockResolvedValue([])
    statusSpy.getSignTaskAccountStatus.mockResolvedValue({
      task_name: 'test-task',
      total: 0,
      accounts: [],
    })
    sharedRealtimeLogs.value = []
    sharedIsRunning.value = false
    sharedConnectionState.value = 'closed'
    sharedConnectionStateText.value = ''
  })

  it('renders modal and displays connection badge when connectionState is active', async () => {
    sharedConnectionState.value = 'reconnecting'
    sharedConnectionStateText.value = 'Reconnecting (2/5)... 2s'

    const wrapper = mount(TaskLogsModal, {
      props: { isOpen: true, task: dummyTask },
      global: {
        stubs: {
          Modal: {
            template: `
              <div class="modal-stub">
                <slot name="header-extra" />
                <slot />
              </div>
            `,
          },
          TaskLogsHitsPanel: true,
          TaskLogsHistoryPanel: true,
        },
      },
    })

    expect(wrapper.text()).toContain('Reconnecting (2/5)... 2s')
  })

  it('renders VirtualLogViewer when realtimeLogs are available', async () => {
    sharedRealtimeLogs.value = ['[12:00:00] task started', '[12:00:01] processing step']
    sharedIsRunning.value = true

    const wrapper = mount(TaskLogsModal, {
      props: { isOpen: true, task: dummyTask },
      global: {
        stubs: {
          Modal: {
            template: `
              <div class="modal-stub">
                <slot name="header-extra" />
                <slot />
              </div>
            `,
          },
          TaskLogsHitsPanel: true,
          TaskLogsHistoryPanel: true,
        },
      },
    })

    // Virtual viewer element should be rendered
    const viewer = wrapper.findComponent({ name: 'VirtualLogViewer' })
    expect(viewer.exists()).toBe(true)
    expect(viewer.props('lines')).toHaveLength(2)
  })

  it('switches between history and hits tabs', async () => {
    const wrapper = mount(TaskLogsModal, {
      props: { isOpen: true, task: dummyTask },
      global: {
        stubs: {
          Modal: {
            template: `
              <div class="modal-stub">
                <slot name="header-extra" />
                <slot />
              </div>
            `,
          },
          TaskLogsHitsPanel: true,
          TaskLogsHistoryPanel: true,
        },
      },
    })

    const tabs = wrapper.findAll('button[role="tab"]')
    expect(tabs.length).toBe(2)

    // Click hits tab — panelTab watch triggers loadHits once (no duplicate direct call)
    await tabs[1].trigger('click')
    expect(hitsSpy.loadHits).toHaveBeenCalledTimes(1)
  })

  it('opens the sign-in calendar from a scheduled task log and switches back to history', async () => {
    const wrapper = mount(TaskLogsModal, {
      props: {
        isOpen: true,
        task: {
          ...dummyTask,
          isListenMode: false,
          raw: { ...dummyTask.raw, execution_mode: 'fixed', account_names: ['acc-1', 'acc-2'] },
        },
        runAccount: 'acc-2',
      },
      global: {
        stubs: {
          Modal: { template: '<div><slot name="header-extra" /><slot /></div>' },
          TaskLogsHistoryPanel: true,
          TaskRuleSuggestionsPanel: true,
          TaskSignCalendar: true,
        },
      },
    })

    const historyTab = wrapper.findAll('[role="tab"]').find(tab => tab.text() === 'taskLogs.history')
    const calendarTab = wrapper.findAll('[role="tab"]').find(tab => tab.text() === 'signCalendar.title')
    expect(historyTab?.attributes('aria-selected')).toBe('true')
    expect(calendarTab?.isVisible()).toBe(true)
    expect(wrapper.findComponent(TaskSignCalendar).exists()).toBe(false)

    await calendarTab?.trigger('click')
    expect(calendarTab?.attributes('aria-selected')).toBe('true')
    expect(wrapper.getComponent(TaskSignCalendar).props()).toMatchObject({
      taskName: 'test-task',
      accounts: ['acc-1', 'acc-2'],
      preferredAccount: 'acc-2',
    })

    await historyTab?.trigger('click')
    expect(historyTab?.attributes('aria-selected')).toBe('true')
    expect(wrapper.findComponent(TaskSignCalendar).exists()).toBe(false)
    wrapper.unmount()
  })

  const multiAccountTask = {
    ...dummyTask,
    isListenMode: false,
    hitCount: 0,
    raw: {
      name: 'test-task',
      account_name: 'acc-1',
      account_names: ['acc-1', 'acc-2'],
      execution_mode: 'fixed',
    },
  }

  const mountOpened = async (task: any = dummyTask) => {
    const wrapper = mount(TaskLogsModal, {
      props: { isOpen: false, task },
      global: {
        stubs: {
          Modal: { template: '<div><slot name="header-extra" /><slot /></div>' },
          TaskLogsHitsPanel: true,
          TaskRuleSuggestionsPanel: true,
          TaskSignCalendar: true,
          RouterLink: { template: '<a><slot /></a>' },
        },
      },
    })
    await wrapper.setProps({ isOpen: true })
    await flushPromises()
    return wrapper
  }

  it('shows account overview for multi-account tasks and filters history by account', async () => {
    statusSpy.getSignTaskAccountStatus.mockResolvedValue({
      task_name: 'test-task',
      total: 2,
      accounts: [
        {
          account_name: 'acc-1',
          last_run: { time: new Date().toISOString(), success: true, message: '' },
          active_run: null,
        },
        { account_name: 'acc-2', last_run: null, active_run: null },
      ],
    })

    const wrapper = await mountOpened(multiAccountTask)

    const overview = wrapper.findComponent(TaskLogsAccountOverview)
    expect(overview.exists()).toBe(true)
    expect(statusSpy.getSignTaskAccountStatus).toHaveBeenCalledWith(expect.any(String), 'test-task')
    expect(overview.text()).toContain('acc-1')
    expect(overview.text()).toContain('acc-2')
    expect(overview.text()).toContain('taskLogs.accountStatus.statusSuccess')
    expect(overview.text()).toContain('taskLogs.accountStatus.statusNever')
    // 默认聚合：历史不传 account_name
    expect(statusSpy.getSignTaskHistory).toHaveBeenCalledWith(expect.any(String), 'test-task', undefined)

    // 点击账号 acc-2 → 只查该账号
    const accountButtons = overview.findAll('button')
    await accountButtons[2].trigger('click')
    await flushPromises()

    expect(statusSpy.getSignTaskHistory).toHaveBeenLastCalledWith(expect.any(String), 'test-task', 'acc-2')
    expect(wrapper.findComponent(TaskLogsHistoryPanel).props('selectedAccount')).toBe('acc-2')
    expect(wrapper.text()).toContain('taskLogs.accountStatus.onlyAccount')

    // 回到全部账号：清除选中并恢复聚合
    const allButton = wrapper
      .findAll('button')
      .find((btn) => btn.text() === 'taskLogs.accountStatus.allAccounts')
    await allButton?.trigger('click')
    await flushPromises()
    expect(wrapper.findComponent(TaskLogsHistoryPanel).props('selectedAccount')).toBeNull()
    expect(statusSpy.getSignTaskHistory).toHaveBeenLastCalledWith(expect.any(String), 'test-task', undefined)
    wrapper.unmount()
  })

  it('hides account overview for single-account tasks', async () => {
    const wrapper = await mountOpened(dummyTask)

    expect(wrapper.findComponent(TaskLogsAccountOverview).exists()).toBe(false)
    expect(statusSpy.getSignTaskAccountStatus).not.toHaveBeenCalled()
    expect(statusSpy.getSignTaskHistory).toHaveBeenCalledWith(expect.any(String), 'test-task', 'acc-1')
    wrapper.unmount()
  })

  it('keeps history loading when account status API fails', async () => {
    statusSpy.getSignTaskAccountStatus.mockRejectedValue(new Error('500'))
    statusSpy.getSignTaskHistory.mockResolvedValue([
      { account_name: 'acc-1', time: '2026-12-12T00:00:00Z', success: true },
    ])

    const wrapper = await mountOpened(multiAccountTask)

    expect(wrapper.text()).toContain('taskLogs.accountStatus.unavailable')
    expect(wrapper.findComponent(TaskLogsHistoryPanel).props('logs')).toHaveLength(1)
    expect(wrapper.text()).toContain('acc-1')
    wrapper.unmount()
  })
})
