import { describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import type { SignTask } from '../lib/api'
import EditTaskModal from '../components/tasks/EditTaskModal.vue'

const api = vi.hoisted(() => ({
  updateSignTask: vi.fn(async (..._args: unknown[]) => ({})),
  renameSignTask: vi.fn(async (..._args: unknown[]) => ({})),
}))
vi.mock('../lib/api', () => api)
vi.mock('../lib/api/core', () => ({ getAuthToken: () => 'token' }))
vi.mock('../composables/useI18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('../composables/useToast', () => ({ useToast: () => ({ error: vi.fn(), show: vi.fn(), success: vi.fn() }) }))

const original = {
  name: 'daily',
  account_name: 'a',
  account_names: ['a'],
  revision: 'rev1',
  sign_at: '09:00',
  random_seconds: 0,
  sign_interval: 1,
  enabled: true,
  notify_on_failure: true,
  notify_on_success: true,
  chats: [{ chat_id: 1, name: 'one', action_interval: 1, actions: [{ action: 1, text: 'hi' }] }],
} as unknown as SignTask

function mountModal(
  buildPayload: () => { name: string },
  buildUpdatePatch: () => Record<string, unknown>,
) {
  const form = defineComponent({
    setup(_, { expose }) {
      expose({
        validateForSubmit: () => true,
        buildPayload,
        buildUpdatePatch,
        markClean: vi.fn(),
      })
      return {}
    },
    template: '<div />',
  })
  const modal = defineComponent({
    template: '<div><slot name="header-extra" /><slot /><slot name="footer" /></div>',
  })
  return mount(EditTaskModal, {
    props: { isOpen: true, task: original },
    global: { stubs: { TaskForm: form, Modal: modal } },
  })
}

describe('task rename flow', () => {
  it('先改名再按新名提交其他字段', async () => {
    api.renameSignTask.mockClear()
    api.updateSignTask.mockClear()
    api.renameSignTask.mockResolvedValueOnce({ ...original, name: 'renamed' })
    const wrapper = mountModal(
      () => ({ name: 'renamed' }),
      () => ({ revision: 'rev1', field_mask: ['tags'], tags: ['new'] }),
    )
    await wrapper.get('button.ui-btn-primary').trigger('click')
    await flushPromises()

    expect(api.renameSignTask).toHaveBeenCalledWith('token', 'daily', 'renamed', 'a')
    expect(api.updateSignTask).toHaveBeenCalledWith(
      'token',
      'renamed',
      expect.objectContaining({ revision: 'rev1', field_mask: ['tags'], tags: ['new'] }),
      'a',
    )
    expect(wrapper.emitted('success')).toHaveLength(1)
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
  })

  it('只改名时不再发送空更新请求', async () => {
    api.renameSignTask.mockClear()
    api.updateSignTask.mockClear()
    api.renameSignTask.mockResolvedValueOnce({ ...original, name: 'renamed' })
    const wrapper = mountModal(
      () => ({ name: 'renamed' }),
      () => ({ revision: 'rev1', field_mask: [] }),
    )
    await wrapper.get('button.ui-btn-primary').trigger('click')
    await flushPromises()

    expect(api.renameSignTask).toHaveBeenCalledOnce()
    expect(api.updateSignTask).not.toHaveBeenCalled()
    expect(wrapper.emitted('success')).toHaveLength(1)
    wrapper.unmount()
  })

  it('改名成功但更新失败时提示并刷新列表', async () => {
    api.renameSignTask.mockClear()
    api.updateSignTask.mockReset()
    api.renameSignTask.mockResolvedValueOnce({ ...original, name: 'renamed' })
    api.updateSignTask.mockRejectedValueOnce(new Error('boom'))
    const wrapper = mountModal(
      () => ({ name: 'renamed' }),
      () => ({ revision: 'rev1', field_mask: ['tags'], tags: ['new'] }),
    )
    await wrapper.get('button.ui-btn-primary').trigger('click')
    await flushPromises()

    expect(wrapper.emitted('success')).toHaveLength(1)
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(wrapper.text()).toContain('taskModal.renamedNotSaved')
    wrapper.unmount()
  })
})
