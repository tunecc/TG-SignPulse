<script setup lang="ts">
/**
 * 结构化时长输入：固定值或 min-max 随机区间，单位支持秒/分钟/小时。
 *
 * 对外仍以秒字符串双向绑定（如 `300`、`300-600`），后端字段不需要感知单位。
 * 区间使用左右两个数字输入框和固定的“–”分隔符，避免用户手填横杠或输错字符。
 */
import { computed, ref, watch } from 'vue'
import CustomSelect from './CustomSelect.vue'
import { useI18n } from '../composables/useI18n'
import {
  buildDurationIntervalValue,
  convertDurationNumber,
  DURATION_UNITS,
  formatDurationNumber,
  MAX_DURATION_SECONDS,
  parseDurationInterval,
  validateDurationInterval,
  type DurationIntervalError,
  type DurationIntervalModel,
  type DurationMode,
  type DurationUnit,
} from '../lib/duration-interval'

const props = withDefaults(
  defineProps<{
    modelValue: string
    /** 是否显示“不启用”模式（账号间隔使用）。 */
    allowOff?: boolean
    /** 固定/随机模式必须填写数值。 */
    required?: boolean
    /** 换算后必须是整数秒（账号间隔使用）。 */
    integerOnly?: boolean
    maxSeconds?: number
    /** 输入框 id 前缀，方便页面与测试定位。 */
    idPrefix?: string
    ariaLabel?: string
  }>(),
  {
    allowOff: false,
    required: false,
    integerOnly: false,
    maxSeconds: MAX_DURATION_SECONDS,
    idPrefix: 'duration-interval',
    ariaLabel: '',
  },
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void
  (e: 'invalid', value: boolean): void
}>()

const { t } = useI18n()

const ERROR_KEYS: Record<Exclude<DurationIntervalError, null>, string> = {
  required: 'errorRequired',
  invalidNumber: 'errorInvalidNumber',
  rangeOrder: 'errorRangeOrder',
  maxExceeded: 'errorMaxExceeded',
  integerRequired: 'errorIntegerRequired',
}

const initial = parseDurationInterval(props.modelValue, { allowOff: props.allowOff })
const mode = ref<DurationMode>(initial.mode)
const unit = ref<DurationUnit>(initial.unit)
// type="number" 的 v-model 会把输入写成数字，这里兼容两种类型。
const value = ref<string | number>(initial.value)
const min = ref<string | number>(initial.min)
const max = ref<string | number>(initial.max)

let lastEmitted = props.modelValue
let hydrating = false

const model = computed<DurationIntervalModel>(() => ({
  mode: mode.value,
  unit: unit.value,
  value: String(value.value ?? ''),
  min: String(min.value ?? ''),
  max: String(max.value ?? ''),
}))

const durationError = computed(() =>
  validateDurationInterval(model.value, {
    required: props.required,
    integerOnly: props.integerOnly,
    maxSeconds: props.maxSeconds,
  }),
)

const errorText = computed(() => {
  const key = durationError.value
  return key ? t(`durationInput.${ERROR_KEYS[key]}`) : ''
})

const unitOptions = computed(() =>
  DURATION_UNITS.map((item) => ({
    label: t(`durationInput.units.${item}`),
    value: item,
  })),
)

const unitLabel = computed(() => t(`durationInput.units.${unit.value}`))

const summary = computed(() => {
  if (durationError.value || mode.value === 'off') return ''
  const fixedText = String(value.value ?? '').trim()
  const minText = String(min.value ?? '').trim()
  const maxText = String(max.value ?? '').trim()
  if (mode.value === 'fixed') {
    if (!fixedText) return ''
    return t('durationInput.summaryFixed', {
      value: formatDurationNumber(Number(fixedText)),
      unit: unitLabel.value,
    })
  }
  if (!minText || !maxText) return ''
  return t('durationInput.summaryRange', {
    min: formatDurationNumber(Number(minText)),
    max: formatDurationNumber(Number(maxText)),
    unit: unitLabel.value,
  })
})

const syncValue = () => {
  if (hydrating) return
  const next = buildDurationIntervalValue(model.value, { zeroMeansOff: props.allowOff })
  if (next === lastEmitted) return
  lastEmitted = next
  emit('update:modelValue', next)
}

watch([mode, unit, value, min, max], syncValue)

watch(
  durationError,
  (key) => {
    emit('invalid', Boolean(key))
  },
  { immediate: true },
)

watch(
  () => props.modelValue,
  (next) => {
    if (next === lastEmitted) return
    hydrating = true
    const parsed = parseDurationInterval(next, { allowOff: props.allowOff })
    mode.value = parsed.mode
    unit.value = parsed.unit
    value.value = parsed.value
    min.value = parsed.min
    max.value = parsed.max
    lastEmitted = next
    hydrating = false
  },
)

const setMode = (next: DurationMode) => {
  mode.value = next
}

const changeUnit = (next: string | number) => {
  const target = next as DurationUnit
  if (target === unit.value) return
  const previous = unit.value
  // 整数秒账号间隔切到更大的单位时保留更多小数位，避免换回秒后产生小数秒。
  const precision = props.integerOnly && target !== 'seconds' ? 7 : 3
  value.value = convertDurationNumber(String(value.value ?? ''), previous, target, precision)
  min.value = convertDurationNumber(String(min.value ?? ''), previous, target, precision)
  max.value = convertDurationNumber(String(max.value ?? ''), previous, target, precision)
  unit.value = target
}
</script>

<template>
  <div class="space-y-2">
    <div
      class="ui-segment"
      :class="allowOff ? '!grid-cols-3' : ''"
      role="group"
      :aria-label="ariaLabel || t('durationInput.modeLabel')"
    >
      <button
        v-if="allowOff"
        type="button"
        class="ui-segment-btn"
        :class="mode === 'off' ? 'ui-segment-btn-active' : ''"
        :aria-pressed="mode === 'off'"
        @click="setMode('off')"
      >
        {{ t('durationInput.off') }}
      </button>
      <button
        type="button"
        class="ui-segment-btn"
        :class="mode === 'fixed' ? 'ui-segment-btn-active' : ''"
        :aria-pressed="mode === 'fixed'"
        @click="setMode('fixed')"
      >
        {{ t('durationInput.fixed') }}
      </button>
      <button
        type="button"
        class="ui-segment-btn"
        :class="mode === 'range' ? 'ui-segment-btn-active' : ''"
        :aria-pressed="mode === 'range'"
        @click="setMode('range')"
      >
        {{ t('durationInput.range') }}
      </button>
    </div>

    <div v-if="mode !== 'off'" class="flex flex-wrap items-center gap-2">
      <template v-if="mode === 'fixed'">
        <input
          :id="`${idPrefix}-value`"
          v-model="value"
          type="number"
          min="0"
          step="any"
          inputmode="decimal"
          class="ui-input !h-9 !w-24 !text-xs !px-2"
          :aria-label="ariaLabel || t('durationInput.valueLabel')"
          :aria-invalid="Boolean(errorText)"
        />
      </template>
      <template v-else>
        <input
          :id="`${idPrefix}-min`"
          v-model="min"
          type="number"
          min="0"
          step="any"
          inputmode="decimal"
          class="ui-input !h-9 !w-20 !text-xs !px-2"
          :aria-label="t('durationInput.minLabel')"
          :aria-invalid="Boolean(errorText)"
        />
        <span
          class="select-none text-sm text-[var(--sp-text-muted)]"
          aria-hidden="true"
        >–</span>
        <input
          :id="`${idPrefix}-max`"
          v-model="max"
          type="number"
          min="0"
          step="any"
          inputmode="decimal"
          class="ui-input !h-9 !w-20 !text-xs !px-2"
          :aria-label="t('durationInput.maxLabel')"
          :aria-invalid="Boolean(errorText)"
        />
      </template>
      <CustomSelect
        :model-value="unit"
        :options="unitOptions"
        :aria-label="t('durationInput.unit')"
        class-name="w-[92px] shrink-0"
        @update:model-value="changeUnit"
      />
    </div>

    <p v-if="summary" class="text-[10px] text-[var(--sp-accent-text)]">{{ summary }}</p>
    <p v-if="errorText" class="text-xs text-[var(--sp-danger-text)]" role="alert">{{ errorText }}</p>
  </div>
</template>
