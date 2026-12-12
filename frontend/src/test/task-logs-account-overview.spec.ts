/**
 * TaskLogsAccountOverview：账号执行总览的汇总、状态口径与选择交互。
 */
import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import TaskLogsAccountOverview from '../components/tasks/TaskLogsAccountOverview.vue'
import type { SignTaskAccountStatusItem } from '../lib/api'

vi.mock('../composables/useI18n', () => ({
  useI18n: () => ({
    t: (key: string, named?: Record<string, unknown>) => {
      if (!named) return key
      const params = Object.entries(named)
        .map(([name, value]) => `${name}=${value}`)
        .join(' ')
      return `${key} ${params}`
    },
  }),
}))

const lastRun = (time: string, success: boolean) => ({ time, success, message: '' })

const account = (
  name: string,
  lastRunValue: SignTaskAccountStatusItem['last_run'] = null,
  activeRun: SignTaskAccountStatusItem['active_run'] = null,
): SignTaskAccountStatusItem => ({
  account_name: name,
  last_run: lastRunValue,
  active_run: activeRun,
})

const now = new Date()
const today = now.toISOString()
const yesterday = new Date(now.getTime() - 25 * 60 * 60 * 1000).toISOString()

const buildAccounts = (): SignTaskAccountStatusItem[] => [
  ...Array.from({ length: 6 }, (_, i) => account(`ok-${i + 1}`, lastRun(today, true))),
  account('failed-1', lastRun(today, false)),
  account('running-1', null, {
    run_id: 'run-1',
    state: 'running',
    phase: 'running',
    phase_detail: '发送消息',
    account_name: 'running-1',
    task_name: 'test-task',
  }),
  account('never-1'),
  account('never-2'),
]

describe('TaskLogsAccountOverview', () => {
  it('renders all accounts with summary counts', () => {
    const wrapper = mount(TaskLogsAccountOverview, {
      props: { accounts: buildAccounts() },
    })

    const buttons = wrapper.findAll('button')
    // 1 个「全部账号」 + 10 个账号项
    expect(buttons).toHaveLength(11)
    const text = wrapper.text()
    expect(text).toContain('taskLogs.accountStatus.total n=10')
    expect(text).toContain('taskLogs.accountStatus.todayCount n=7')
    expect(text).toContain('taskLogs.accountStatus.success n=6')
    expect(text).toContain('taskLogs.accountStatus.failed n=1')
    expect(text).toContain('taskLogs.accountStatus.running n=1')
    expect(text).toContain('taskLogs.accountStatus.statusNever')
    expect(text).toContain('taskLogs.accountStatus.statusRunning')
    expect(text).toContain('发送消息')
  })

  it('marks today and cross-day runs separately', () => {
    const wrapper = mount(TaskLogsAccountOverview, {
      props: {
        accounts: [
          account('yesterday', lastRun(yesterday, true)),
          account('today', lastRun(today, true)),
        ],
      },
    })

    const cards = wrapper.findAll('button').slice(1)
    expect(cards[0].text()).toContain('taskLogs.accountStatus.todayPending')
    expect(cards[1].text()).toContain('taskLogs.accountStatus.todayDone')
  })

  it('emits select with the account and can return to all accounts', async () => {
    const wrapper = mount(TaskLogsAccountOverview, {
      props: { accounts: buildAccounts() },
    })

    const buttons = wrapper.findAll('button')
    await buttons[1].trigger('click')
    expect(wrapper.emitted('select')?.[0]).toEqual(['ok-1'])

    await wrapper.setProps({ selectedAccount: 'ok-1' })
    expect(buttons[1].attributes('aria-pressed')).toBe('true')
    expect(buttons[0].attributes('aria-pressed')).toBe('false')

    await buttons[0].trigger('click')
    expect(wrapper.emitted('select')?.[1]).toEqual([null])
  })

  it('shows a light hint when account status is unavailable', () => {
    const wrapper = mount(TaskLogsAccountOverview, {
      props: { accounts: [], unavailable: true },
    })

    expect(wrapper.text()).toContain('taskLogs.accountStatus.unavailable')
  })
})
