import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { mockI18nPassthrough } from './composable-test-utils'

vi.mock('../composables/useI18n', () => ({
  useI18n: () => mockI18nPassthrough(),
}))

import DurationIntervalInput from '../components/DurationIntervalInput.vue'
import CustomSelect from '../components/CustomSelect.vue'

const lastEmitted = (wrapper: ReturnType<typeof mount>) => {
  const events = wrapper.emitted('update:modelValue') || []
  return events.length ? events[events.length - 1][0] : undefined
}

describe('DurationIntervalInput', () => {
  it('默认不启用时不显示数字输入', () => {
    const wrapper = mount(DurationIntervalInput, {
      props: { modelValue: '', allowOff: true },
    })
    expect(wrapper.find('input[type="number"]').exists()).toBe(false)
    expect(wrapper.emitted('invalid')?.at(-1)?.[0]).toBe(false)
    wrapper.unmount()
  })

  it('固定值与单位换算生成秒字符串', async () => {
    const wrapper = mount(DurationIntervalInput, {
      props: { modelValue: '', allowOff: true },
    })

    await wrapper.findAll('button').find((button) => button.text().includes('durationInput.fixed'))!.trigger('click')
    wrapper.findComponent(CustomSelect).vm.$emit('update:modelValue', 'minutes')
    await nextTick()
    await wrapper.find('#duration-interval-value').setValue('10')

    expect(lastEmitted(wrapper)).toBe('600')
    expect(wrapper.text()).toContain('durationInput.summaryFixed')
    wrapper.unmount()
  })

  it('随机区间使用左右数字和固定横杠', async () => {
    const wrapper = mount(DurationIntervalInput, {
      props: { modelValue: '', allowOff: true },
    })

    await wrapper.findAll('button').find((button) => button.text().includes('durationInput.range'))!.trigger('click')
    wrapper.findComponent(CustomSelect).vm.$emit('update:modelValue', 'minutes')
    await nextTick()
    await wrapper.find('#duration-interval-min').setValue('5')
    await wrapper.find('#duration-interval-max').setValue('10')

    expect(wrapper.find('#duration-interval-min').exists()).toBe(true)
    expect(wrapper.find('#duration-interval-max').exists()).toBe(true)
    expect(wrapper.text()).toContain('–')
    expect(lastEmitted(wrapper)).toBe('300-600')
    wrapper.unmount()
  })

  it('最大值小于最小值时提示并报告非法', async () => {
    const wrapper = mount(DurationIntervalInput, {
      props: { modelValue: '', allowOff: true },
    })

    await wrapper.findAll('button').find((button) => button.text().includes('durationInput.range'))!.trigger('click')
    await wrapper.find('#duration-interval-min').setValue('90')
    await wrapper.find('#duration-interval-max').setValue('30')

    expect(wrapper.text()).toContain('durationInput.errorRangeOrder')
    expect(wrapper.emitted('invalid')?.at(-1)?.[0]).toBe(true)
    wrapper.unmount()
  })

  it('切换单位保持实际时长不变', async () => {
    const wrapper = mount(DurationIntervalInput, {
      props: { modelValue: '600' },
    })

    expect((wrapper.find('#duration-interval-value').element as HTMLInputElement).value).toBe('600')
    wrapper.findComponent(CustomSelect).vm.$emit('update:modelValue', 'minutes')
    await nextTick()

    expect((wrapper.find('#duration-interval-value').element as HTMLInputElement).value).toBe('10')
    expect(lastEmitted(wrapper)).toBeUndefined()
    wrapper.unmount()
  })

  it('整数秒账号间隔切到分钟再切回仍保持整数秒', async () => {
    const wrapper = mount(DurationIntervalInput, {
      props: { modelValue: '10', allowOff: true, integerOnly: true },
    })

    wrapper.findComponent(CustomSelect).vm.$emit('update:modelValue', 'minutes')
    await nextTick()
    expect(wrapper.emitted('invalid')?.at(-1)?.[0]).toBe(false)

    wrapper.findComponent(CustomSelect).vm.$emit('update:modelValue', 'seconds')
    await nextTick()

    expect((wrapper.find('#duration-interval-value').element as HTMLInputElement).value).toBe('10')
    expect(wrapper.emitted('invalid')?.at(-1)?.[0]).toBe(false)
    expect(lastEmitted(wrapper)).toBeUndefined()
    wrapper.unmount()
  })
})
