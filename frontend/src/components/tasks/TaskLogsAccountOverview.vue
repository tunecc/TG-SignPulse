<script setup lang="ts">
/**
 * 多账号任务日志：账号执行状态总览。
 *
 * 仅负责展示与选择：状态口径来自后端 account-status（每个账号的 last_run +
 * active_run），今日标记按面板展示时区判定。点击账号由父组件筛选历史。
 */
import { computed } from 'vue'
import { AlertTriangle, CheckCircle2, Clock3, Loader2, Users, XCircle } from '@lucide/vue'
import type { SignTaskAccountStatusItem } from '../../lib/api'
import { formatShortDateTime, isSamePanelDay } from '../../lib/datetime'
import { useI18n } from '../../composables/useI18n'

const props = withDefaults(
  defineProps<{
    accounts: SignTaskAccountStatusItem[]
    selectedAccount?: string | null
    loading?: boolean
    unavailable?: boolean
  }>(),
  { selectedAccount: null, loading: false, unavailable: false },
)

const emit = defineEmits<{
  (e: 'select', account: string | null): void
}>()

const { t } = useI18n()

type AccountTone = 'success' | 'failed' | 'running' | 'never'

/** 运行中优先于最近一次执行结果 */
const statusOf = (item: SignTaskAccountStatusItem): AccountTone => {
  if (item.active_run) return 'running'
  if (!item.last_run) return 'never'
  return item.last_run.success ? 'success' : 'failed'
}

const isToday = (item: SignTaskAccountStatusItem): boolean =>
  !!item.last_run && isSamePanelDay(item.last_run.time)

const summary = computed(() => {
  const counts = { total: props.accounts.length, today: 0, success: 0, failed: 0, running: 0 }
  for (const item of props.accounts) {
    if (isToday(item)) counts.today += 1
    const tone = statusOf(item)
    if (tone === 'success') counts.success += 1
    else if (tone === 'failed') counts.failed += 1
    else if (tone === 'running') counts.running += 1
  }
  return counts
})

const statusIcon = {
  success: CheckCircle2,
  failed: XCircle,
  running: Loader2,
  never: Clock3,
}

const statusBadgeClass: Record<AccountTone, string> = {
  success: 'ui-badge-success',
  failed: 'ui-badge-error',
  running: 'ui-badge-warn',
  never: 'ui-badge-neutral',
}

const statusLabelKey: Record<AccountTone, string> = {
  success: 'statusSuccess',
  failed: 'statusFailed',
  running: 'statusRunning',
  never: 'statusNever',
}

const statusLabel = (tone: AccountTone) => t(`taskLogs.accountStatus.${statusLabelKey[tone]}`)

const statusToneTextClass: Record<AccountTone, string> = {
  success: 'text-[var(--sp-success-text)]',
  failed: 'text-[var(--sp-danger-text)]',
  running: 'text-[var(--sp-warning)]',
  never: 'text-[var(--sp-text-muted)]',
}
</script>

<template>
  <section class="rounded-[var(--sp-radius)] border border-[var(--sp-border)] bg-[var(--sp-surface-muted)]/40 p-3">
    <div class="flex flex-wrap items-center justify-between gap-2 mb-2">
      <div class="flex items-center gap-2 min-w-0">
        <Users class="w-4 h-4 shrink-0 text-[var(--sp-accent-text)]" aria-hidden="true" />
        <span class="ui-section-label !mb-0">{{ t('taskLogs.accountStatus.title') }}</span>
      </div>
      <button
        type="button"
        class="px-2 py-0.5 rounded-full text-[11px] font-medium border transition-colors cursor-pointer"
        :class="selectedAccount === null
          ? 'border-[color:var(--sp-accent)] bg-[var(--sp-accent)] text-[var(--sp-accent-fg)]'
          : 'border-[var(--sp-border)] text-[var(--sp-text-secondary)] hover:bg-[var(--sp-surface)]'"
        :aria-pressed="selectedAccount === null"
        @click="emit('select', null)"
      >
        {{ t('taskLogs.accountStatus.allAccounts') }}
      </button>
    </div>

    <!-- 汇总：总数 / 今日已执行 / 成功 / 失败 / 执行中 -->
    <div v-if="accounts.length > 0" class="flex flex-wrap items-center gap-x-3 gap-y-1 mb-2 text-[11px] text-[var(--sp-text-secondary)]">
      <span>{{ t('taskLogs.accountStatus.total', { n: summary.total }) }}</span>
      <span class="text-[var(--sp-success-text)]">{{ t('taskLogs.accountStatus.todayCount', { n: summary.today }) }}</span>
      <span class="text-[var(--sp-success-text)]">{{ t('taskLogs.accountStatus.success', { n: summary.success }) }}</span>
      <span class="text-[var(--sp-danger-text)]">{{ t('taskLogs.accountStatus.failed', { n: summary.failed }) }}</span>
      <span v-if="summary.running > 0" class="text-[var(--sp-warning)]">{{ t('taskLogs.accountStatus.running', { n: summary.running }) }}</span>
    </div>

    <p v-if="unavailable" class="flex items-center gap-1.5 text-[11px] text-[var(--sp-text-muted)]" role="status">
      <AlertTriangle class="w-3 h-3 shrink-0" aria-hidden="true" />
      {{ t('taskLogs.accountStatus.unavailable') }}
    </p>

    <div v-if="loading && accounts.length === 0" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2" role="status" :aria-label="t('common.loading')">
      <div v-for="i in 3" :key="i" class="h-[68px] rounded-[var(--sp-radius)] bg-[var(--sp-surface)] animate-pulse" />
    </div>

    <div v-else-if="accounts.length > 0" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
      <button
        v-for="item in accounts"
        :key="item.account_name"
        type="button"
        class="ui-card ui-card-hover min-w-0 p-2.5 text-left flex flex-col gap-1 border transition-colors cursor-pointer"
        :class="selectedAccount === item.account_name
          ? '!border-[color:var(--sp-accent)] ring-2 ring-[color:var(--sp-accent)] bg-[var(--sp-surface)]'
          : ''"
        :aria-pressed="selectedAccount === item.account_name"
        :title="item.account_name"
        @click="emit('select', item.account_name)"
      >
        <div class="flex items-center gap-2 min-w-0">
          <span class="truncate text-sm font-medium text-[var(--sp-text)]">{{ item.account_name }}</span>
          <span class="ui-badge shrink-0 !text-[10px]" :class="statusBadgeClass[statusOf(item)]">
            <component :is="statusIcon[statusOf(item)]" class="w-3 h-3" :class="{ 'animate-spin': statusOf(item) === 'running' }" aria-hidden="true" />
            {{ statusLabel(statusOf(item)) }}
          </span>
        </div>

        <div class="flex items-center gap-1 text-[11px] font-mono min-w-0" :class="statusToneTextClass[statusOf(item)]">
          <Clock3 class="w-3 h-3 shrink-0" aria-hidden="true" />
          <span class="truncate">
            {{ item.last_run ? formatShortDateTime(item.last_run.time, true) : t('taskLogs.accountStatus.noTime') }}
          </span>
        </div>

        <div class="flex items-center gap-1.5 flex-wrap">
          <span
            class="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-medium"
            :class="isToday(item) ? 'ui-chip-emerald' : 'ui-chip-gray'"
          >
            {{ isToday(item) ? t('taskLogs.accountStatus.todayDone') : t('taskLogs.accountStatus.todayPending') }}
          </span>
          <span
            v-if="item.active_run?.phase_detail"
            class="truncate text-[10px] text-[var(--sp-warning)]"
            :title="item.active_run.phase_detail"
          >
            {{ item.active_run.phase_detail }}
          </span>
        </div>
      </button>
    </div>

    <p v-else-if="!unavailable && !loading" class="text-xs text-[var(--sp-text-muted)]">
      {{ t('taskLogs.accountStatus.empty') }}
    </p>
  </section>
</template>
