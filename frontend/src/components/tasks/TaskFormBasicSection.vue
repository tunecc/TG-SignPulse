<script setup lang="ts">
/**
 * 任务表单：01 基础信息区块（任务名 / 关联账号 / 调度模式 / 时间范围 / 分类标签）。
 * 底部通过默认插槽承接高级选项折叠区块，保持与主表单一致的卡片边界。
 */
import { computed, ref, useTemplateRef } from 'vue'
import CustomSelect from '../CustomSelect.vue'
import TaskScheduleFields from './TaskScheduleFields.vue'
import { buildScheduleCron, scheduleFields } from '../../lib/task-schedule'
import type { TaskSchedule } from '../../lib/task-schedule'
import {
  estimateBroadcast,
  formatClockSeconds,
  isValidAccountInterval,
  type EstimatedTimeRange,
  type NumericRange,
} from '../../lib/task-broadcast-estimate'
import MultiSelect from '../MultiSelect.vue'
import { useI18n } from '../../composables/useI18n'

const MAX_TASK_TAGS = 20
const MAX_TASK_TAGS_TOTAL_LENGTH = 500

const props = defineProps<{
  accountOptions: { label: string; value: string }[]
  /** 锁定任务名（仅真实「编辑已有任务」时禁用编辑且跳过校验） */
  lockTaskName?: boolean
  /** 当前关联账号数（通配模式下由父组件传入实际账号数） */
  accountCount?: number
  /** 当前目标会话数；大于 1 时只预估最后一个账号的开始时间 */
  chatCount?: number
  /** 同一会话内第一条到最后一条发送之间的延迟范围 */
  messageDelay?: NumericRange | null
}>()

const taskName = defineModel<string>('taskName', { required: true })
const selectedAccounts = defineModel<string[]>('selectedAccounts', { required: true })
const allAccountsMode = defineModel<boolean>('allAccountsMode', { required: true })
const scheduleMode = defineModel<'scheduled' | 'listen'>('scheduleMode', { required: true })
const schedule = defineModel<TaskSchedule>('schedule', { required: true })
const accountInterval = defineModel<string>('accountInterval', { required: true })
const scheduleFieldsRef = useTemplateRef<InstanceType<typeof TaskScheduleFields>>('scheduleFields')
const taskTags = defineModel<string[]>('taskTags', { required: true })
const tagsInput = defineModel<string>('tagsInput', { required: true })

const { t } = useI18n()

const taskNameError = ref('')
const tagsError = ref('')

const scheduleTrigger = computed(() => {
  const cron = buildScheduleCron(schedule.value)
  return cron === null ? null : scheduleFields('scheduled', cron)
})

/** 账号错峰只对固定的按时任务生效；时间段/监听模式仅保留配置。 */
const accountStaggerEligible = computed(
  () => scheduleMode.value === 'scheduled' && scheduleTrigger.value?.execution_mode === 'fixed',
)

const accountIntervalError = computed(() => {
  const text = String(accountInterval.value ?? '').trim()
  if (!text) return ''
  return isValidAccountInterval(text) ? '' : t('taskForm.accountIntervalInvalid')
})

const accountCount = computed(() => props.accountCount ?? selectedAccounts.value.length)

const estimateStartTime = computed(() => {
  if (!accountStaggerEligible.value) return ''
  const signAt = scheduleTrigger.value?.sign_at || ''
  if (/^\d{1,2}:\d{2}(?::\d{2})?$/.test(signAt)) return signAt
  return schedule.value.frequency === 'custom' ? '' : schedule.value.time
})

const broadcastEstimate = computed(() => {
  if (!accountStaggerEligible.value || accountIntervalError.value) return null
  try {
    return estimateBroadcast({
      startTime: estimateStartTime.value,
      accountCount: accountCount.value,
      accountInterval: accountInterval.value,
      messageDelay: props.messageDelay ?? null,
    })
  } catch {
    return null
  }
})

const formatEstimateRange = (range: EstimatedTimeRange): string => {
  const min = formatClockSeconds(range.min)
  const max = formatClockSeconds(range.max)
  const label = (entry: { text: string; dayOffset: number }) => (
    entry.dayOffset > 0
      ? `${t('taskForm.accountIntervalNextDay')} ${entry.text}`
      : entry.text
  )
  return range.fixed ? label(min) : `${label(min)}–${label(max)}`
}

const estimateStartText = computed(() => (
  broadcastEstimate.value ? formatEstimateRange(broadcastEstimate.value.lastAccountStart) : ''
))
const estimateMessageText = computed(() => (
  broadcastEstimate.value?.lastMessage ? formatEstimateRange(broadcastEstimate.value.lastMessage) : ''
))
const isMultiChat = computed(() => (props.chatCount ?? 1) > 1)

const validateTaskName = () => {
  if (props.lockTaskName) {
    taskNameError.value = ''
    return
  }
  const name = taskName.value.trim()
  if (!name) {
    taskNameError.value = ''
    return
  }
  if (name.length > 80 || /[/\\]/.test(name)) {
    taskNameError.value = t('taskForm.taskNameInvalid')
    return
  }
  taskNameError.value = ''
}

const syncTagsFromInput = () => {
  tagsError.value = ''
  const parts = tagsInput.value
    .split(/[,，\s]+/)
    .map((s) => s.trim().slice(0, 50))
    .filter(Boolean)
  if (parts.length === 0) return
  const merged = Array.from(new Set([...taskTags.value, ...parts]))
  if (merged.length > MAX_TASK_TAGS) {
    tagsError.value = t('taskForm.tagsTooMany', { n: MAX_TASK_TAGS })
    return
  }
  if (merged.reduce((sum, s) => sum + s.length, 0) > MAX_TASK_TAGS_TOTAL_LENGTH) {
    tagsError.value = t('taskForm.tagsTooLong', { n: MAX_TASK_TAGS_TOTAL_LENGTH })
    return
  }
  taskTags.value = merged
  tagsInput.value = ''
}

const removeTag = (idx: number) => {
  const next = [...taskTags.value]
  next.splice(idx, 1)
  taskTags.value = next
  tagsError.value = ''
}

const handleTagsKeydown = (e: KeyboardEvent) => {
  if (e.key === 'Enter' || e.key === ',') {
    e.preventDefault()
    syncTagsFromInput()
  }
}

const validate = (): boolean => {
  syncTagsFromInput()
  validateTaskName()
  const validSchedule = scheduleFieldsRef.value?.validate() ?? true
  return !taskNameError.value && validSchedule && !tagsError.value && !accountIntervalError.value
}

defineExpose({ syncTagsFromInput, validate })
</script>

<template>
  <div class="ui-form-section">
    <div class="ui-form-step mb-4">
      <span class="ui-form-step-num">01</span>
      <h4 class="ui-form-step-title">{{ t('taskForm.taskName') }} / {{ t('taskForm.linkedAccounts') }}</h4>
    </div>
    <div class="grid grid-cols-1 md:grid-cols-2 gap-5">
      <div class="space-y-1.5">
        <label class="ui-label-strong" for="task-form-name">{{ t('taskForm.taskName') }}</label>
        <input
          id="task-form-name"
          v-model="taskName"
          :placeholder="t('taskForm.taskNamePlaceholder')"
          :disabled="!!props.lockTaskName"
          class="ui-input disabled:opacity-50"
          :class="taskNameError ? '!border-[var(--sp-danger)]' : ''"
          :aria-invalid="!!taskNameError"
          @blur="validateTaskName"
        />
        <p v-if="taskNameError" class="text-[11px] text-[var(--sp-danger-text)]">{{ taskNameError }}</p>
      </div>

      <div class="space-y-1.5">
        <label class="ui-label-strong">{{ t('taskForm.linkedAccounts') }}</label>
        <MultiSelect
          v-model="selectedAccounts"
          :options="accountOptions"
          :placeholder="t('taskForm.linkedAccountsPlaceholder')"
          :aria-label="t('taskForm.linkedAccounts')"
          :allMode="allAccountsMode"
          @update:allMode="allAccountsMode = $event"
        />
      </div>

      <div class="space-y-1.5">
        <label class="ui-label-strong">{{ t('taskForm.scheduleMode') }}</label>
        <CustomSelect
          v-model="scheduleMode"
          :aria-label="t('taskForm.scheduleMode')"
          :options="[
            { label: t('taskForm.scheduled'), value: 'scheduled' },
            { label: t('taskForm.listen'), value: 'listen' },
          ]"
        />
      </div>

      <div class="space-y-1.5">
        <label class="ui-label-strong" for="task-form-account-interval">{{ t('taskForm.accountInterval') }}</label>
        <input
          id="task-form-account-interval"
          v-model="accountInterval"
          :placeholder="t('taskForm.accountIntervalPlaceholder')"
          class="ui-input"
          :class="accountIntervalError ? '!border-[var(--sp-danger)]' : ''"
          :aria-invalid="!!accountIntervalError"
          aria-describedby="task-form-account-interval-hint"
        />
        <p id="task-form-account-interval-hint" class="text-[11px] text-[var(--sp-text-secondary)]">
          {{ t('taskForm.accountIntervalHint') }}
        </p>
        <p v-if="accountIntervalError" class="text-[11px] text-[var(--sp-danger-text)]" role="alert">
          {{ accountIntervalError }}
        </p>
      </div>

      <TaskScheduleFields
        v-if="scheduleMode === 'scheduled'"
        ref="scheduleFields"
        v-model="schedule"
      />
      <div v-else class="space-y-1.5">
        <label class="ui-label-strong" for="task-form-time-range">{{ t('taskForm.timeRange') }}</label>
        <input
          id="task-form-time-range"
          disabled
          :placeholder="t('taskForm.timeRangeListenPlaceholder')"
          class="ui-input disabled:opacity-50 disabled:bg-[var(--sp-surface-subtle)]"
        />
      </div>

      <div
        v-if="broadcastEstimate"
        class="md:col-span-2 rounded-[var(--sp-radius-md)] border border-[var(--sp-border)] bg-[var(--sp-surface-subtle)] px-3 py-2 text-xs text-[var(--sp-text-secondary)]"
      >
        <div class="flex flex-wrap gap-x-4 gap-y-1">
          <span>
            {{ t('taskForm.accountIntervalEstimateLastStart', { time: estimateStartText }) }}
          </span>
          <span v-if="!isMultiChat && estimateMessageText">
            {{ t('taskForm.accountIntervalEstimateLastMessage', { time: estimateMessageText }) }}
          </span>
        </div>
        <p class="mt-1">{{ t('taskForm.accountIntervalEstimateNote') }}</p>
        <p v-if="isMultiChat" class="mt-1">{{ t('taskForm.accountIntervalMultiChatNote') }}</p>
      </div>

      <div class="space-y-1.5 md:col-span-2">
        <label class="ui-label-strong" for="task-form-tags">{{ t('taskForm.tags') || '分类标签' }}</label>
        <div class="flex items-center gap-2">
          <input
            id="task-form-tags"
            v-model="tagsInput"
            :placeholder="t('taskForm.tagsPlaceholder') || '输入标签后按回车或逗号添加（如：签到, 抽奖, daily）'"
            class="ui-input !h-9 !text-xs"
            @keydown="handleTagsKeydown"
            @blur="syncTagsFromInput"
          />
          <button
            type="button"
            class="ui-btn-secondary !h-9 !px-3 !text-xs shrink-0 cursor-pointer"
            @click="syncTagsFromInput"
          >
            {{ t('common.add') || '添加' }}
          </button>
        </div>
        <p v-if="tagsError" class="text-[10px] text-[var(--sp-danger-text)]" role="alert">{{ tagsError }}</p>
        <div v-if="taskTags.length > 0" class="flex flex-wrap gap-1.5 pt-1">
          <span
            v-for="(tag, idx) in taskTags"
            :key="tag"
            class="inline-flex items-center gap-1 px-2 py-0.5 rounded-[var(--sp-radius-sm)] text-xs font-mono bg-[var(--sp-surface-muted)] text-[var(--sp-text-secondary)] border border-[var(--sp-border)]"
          >
            #{{ tag }}
            <button
              type="button"
              class="hover:text-[var(--sp-danger-text)] font-bold ml-0.5 cursor-pointer"
              @click="removeTag(idx)"
            >&times;</button>
          </span>
        </div>
      </div>
    </div>
    <slot />
  </div>
</template>
