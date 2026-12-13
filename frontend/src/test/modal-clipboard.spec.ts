/**
 * 弹窗内剪贴板降级复制：Modal 的焦点逃逸保护不得把焦点从复制辅助节点抢走。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import Modal from '../components/Modal.vue'
import { CLIPBOARD_HELPER_ATTR, copyToClipboard } from '../lib/clipboard'

vi.mock('../composables/useI18n', () => ({
  useI18n: () => ({ t: (k: string) => k }),
}))

describe('弹窗内剪贴板降级复制', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  afterEach(() => {
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('焦点陷阱放行复制辅助节点，复制后焦点回到触发按钮', async () => {
    Object.assign(navigator, {
      clipboard: {
        writeText: vi.fn().mockRejectedValue(new Error('permission denied')),
      },
    })

    let helperFocusedAtCopy = false
    document.execCommand = vi.fn().mockImplementation(() => {
      const active = document.activeElement as HTMLElement | null
      helperFocusedAtCopy = active?.hasAttribute(CLIPBOARD_HELPER_ATTR) ?? false
      return helperFocusedAtCopy
    })

    const wrapper = mount(Modal, {
      props: { title: 'T', isOpen: true },
      slots: {
        default: '<button id="copy-btn" type="button">复制</button>',
      },
      attachTo: document.body,
    })
    await wrapper.vm.$nextTick()

    const trigger = document.getElementById('copy-btn') as HTMLButtonElement
    trigger.focus()
    expect(document.activeElement).toBe(trigger)

    const ok = await copyToClipboard('日志内容')

    expect(ok).toBe(true)
    // 若焦点被弹窗拉回，这里会落在 header 关闭按钮上，复制将失败
    expect(helperFocusedAtCopy).toBe(true)
    expect(document.activeElement).toBe(trigger)
    expect(document.querySelectorAll(`[${CLIPBOARD_HELPER_ATTR}]`)).toHaveLength(0)

    wrapper.unmount()
  })
})
