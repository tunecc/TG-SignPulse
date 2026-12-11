<script setup lang="ts">
/**
 * 群发任务表单组件。
 *
 * 与普通任务表单分开：一次选择多个账号和多个目标会话，按会话创建独立任务；
 * 每天设置第一个账号的启动时间，其余账号按账号间隔错峰。
 */
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import {
  AlertTriangle,
  Check,
  Loader2,
  RefreshCw,
  Search,
  X,
} from '@lucide/vue'
import CustomSelect from '../CustomSelect.vue'
import { useI18n } from '../../composables/useI18n'
import { useToast } from '../../composables/useToast'
import {
  createSignTask,
  getAccountChats,
  listAccounts,
  searchAccountChats,
  type AccountInfo,
  type ChatInfo,
} from '../../lib/api'
import { getAuthToken } from '../../lib/api/core'
import { getLocalizedErrorMessage } from '../../lib/types'
import {
  buildBroadcastCreatePlans,
  buildBroadcastEstimate,
  buildBroadcastTaskPreviews,
  chatLabel,
  createDefaultBroadcastDraft,
  hasBroadcastTaskErrors,
  normalizeBroadcastAccountInterval,
  parseBroadcastMessageDelay,
  validateBroadcastTaskDraft,
  type BroadcastTaskDraft,
  type BroadcastTaskFieldErrors,
} from '../../lib/broadcast-task-form'
import {
  formatClockSeconds,
  isValidAccountInterval,
  parseAccountInterval,
  parseClockSeconds,
  type EstimatedTimeRange,
} from '../../lib/task-broadcast-estimate'

const emit = defineEmits<{
  (e: 'created'): void
  (e: 'cancel'): void
}>()

const { t } = useI18n()
const toast = useToast()

const draft = reactive<BroadcastTaskDraft>(createDefaultBroadcastDraft())
const accounts = ref<AccountInfo[]>([])
const accountsLoading = ref(true)
const accountsError = ref('')
const accountSearch = ref('')
const chatSearch = ref('')
const chatSearchResults = ref<ChatInfo[]>([])
const chatSearchLoading = ref(false)
const availableChats = ref<ChatInfo[]>([])
const chatsLoading = ref(false)
const chatListError = ref('')
const submitting = ref(false)
const showErrors = ref(false)
const submitSummary = ref<{ ok: number; failed: { chat: ChatInfo; message: string }[] } | null>(null)

let searchTimer: ReturnType<typeof setTimeout> | null = null
let searchSeq = 0
let chatsAbort: AbortController | null = null

const token = getAuthToken()

const filteredAccounts = computed(() => {
  const query = accountSearch.value.trim().toLowerCase()
  if (!query) return accounts.value
  return accounts.value.filter((account) => account.name.toLowerCase().includes(query))
})

const sourceAccountOptions = computed(() =>
  draft.accountNames.map((name) => ({ label: name, value: name })),
)

const selectedChatIds = computed(() => new Set(draft.chats.map((chat) => chat.id)))

const validationErrors = computed<BroadcastTaskFieldErrors>(() => validateBroadcastTaskDraft(draft))

const accountsErrorText = computed(() =>
  showErrors.value && validationErrors.value.accounts ? t(validationErrors.value.accounts) : '',
)
const chatsErrorText = computed(() =>
  showErrors.value && validationErrors.value.chats ? t(validationErrors.value.chats) : '',
)
const startTimeErrorText = computed(() => {
  if (showErrors.value && validationErrors.value.startTime) return t(validationErrors.value.startTime)
  if (!draft.startTime.trim()) return ''
  return parseClockSeconds(draft.startTime) === null ? t('broadcastTask.startTimeInvalid') : ''
})
const message1ErrorText = computed(() =>
  showErrors.value && validationErrors.value.message1 ? t(validationErrors.value.message1) : '',
)
const message2ErrorText = computed(() =>
  showErrors.value && validationErrors.value.message2 ? t(validationErrors.value.message2) : '',
)
const accountIntervalErrorText = computed(() => {
  if (showErrors.value && validationErrors.value.accountInterval) {
    return t(validationErrors.value.accountInterval)
  }
  const normalized = normalizeBroadcastAccountInterval(draft.accountInterval)
  if (!normalized) return ''
  return isValidAccountInterval(normalized) ? '' : t('broadcastTask.accountIntervalInvalid')
})
const messageDelayErrorText = computed(() => {
  if (showErrors.value && validationErrors.value.messageDelay) {
    return t(validationErrors.value.messageDelay)
  }
  if (!draft.messageDelay.trim()) return ''
  return parseBroadcastMessageDelay(draft.messageDelay) === null ? t('broadcastTask.messageDelayInvalid') : ''
})

const accountIntervalRange = computed(() => {
  const normalized = normalizeBroadcastAccountInterval(draft.accountInterval)
  if (!normalized || !isValidAccountInterval(normalized)) return null
  try {
    return parseAccountInterval(normalized)
  } catch {
    return null
  }
})

const messageDelayRange = computed(() => parseBroadcastMessageDelay(draft.messageDelay))
const messageDelayText = computed(() => {
  const range = messageDelayRange.value
  if (!range) return ''
  if (range.min === range.max) {
    return t('broadcastTask.messageDelayFixed', { seconds: range.min })
  }
  return t('broadcastTask.messageDelayRange', { min: range.min, max: range.max })
})

const estimate = computed(() => buildBroadcastEstimate(draft))
const previews = computed(() => buildBroadcastTaskPreviews(draft))

const formatEstimateRange = (range: EstimatedTimeRange): string => {
  const start = formatClockSeconds(range.min)
  const end = formatClockSeconds(range.max)
  const startText = start.dayOffset > 0 ? `${start.text}${t('broadcastTask.estimateDayOffset')}` : start.text
  if (range.fixed) return startText
  const endText = end.dayOffset > 0 ? `${end.text}${t('broadcastTask.estimateDayOffset')}` : end.text
  return `${startText}–${endText}`
}
const lastAccountStartText = computed(() => (estimate.value ? formatEstimateRange(estimate.value.lastAccountStart) : ''))
const lastMessageText = computed(() =>
  estimate.value ? (estimate.value.lastMessage ? formatEstimateRange(estimate.value.lastMessage) : lastAccountStartText.value) : '',
)

const isChatSelected = (chatId: number) => selectedChatIds.value.has(chatId)

const loadAccounts = async () => {
  accountsLoading.value = true
  accountsError.value = ''
  try {
    if (!token) return
    const result = await listAccounts(token)
    accounts.value = result.accounts || []
    draft.accountNames = accounts.value.map((account) => account.name)
    draft.chatSourceAccount = draft.accountNames[0] || ''
  } catch (error: unknown) {
    accountsError.value = getLocalizedErrorMessage(error, t, t('broadcastTask.loadAccountsFailed'))
  } finally {
    accountsLoading.value = false
  }
}

const loadChats = async (accountName: string, forceRefresh = false) => {
  if (chatsAbort) chatsAbort.abort()
  const controller = new AbortController()
  chatsAbort = controller
  if (!accountName || !token) {
    availableChats.value = []
    return
  }
  chatsLoading.value = true
  chatListError.value = ''
  try {
    const result = await getAccountChats(token, accountName, forceRefresh, controller.signal)
    if (controller.signal.aborted) return
    availableChats.value = result || []
  } catch (error: unknown) {
    if (controller.signal.aborted) return
    availableChats.value = []
    chatListError.value = getLocalizedErrorMessage(error, t, t('broadcastTask.chatLoadFailed'))
  } finally {
    if (chatsAbort === controller) {
      chatsAbort = null
      chatsLoading.value = false
    }
  }
}

const refreshChats = () => {
  if (draft.chatSourceAccount) void loadChats(draft.chatSourceAccount, true)
}

const toggleAccount = (name: string) => {
  const selected = new Set(draft.accountNames)
  if (selected.has(name)) selected.delete(name)
  else selected.add(name)
  draft.accountNames = accounts.value.map((account) => account.name).filter((item) => selected.has(item))
}

const selectAllAccounts = () => {
  draft.accountNames = accounts.value.map((account) => account.name)
}

const clearAllAccounts = () => {
  draft.accountNames = []
}

const toggleChat = (chat: ChatInfo) => {
  const index = draft.chats.findIndex((item) => item.id === chat.id)
  if (index >= 0) draft.chats.splice(index, 1)
  else draft.chats.push(chat)
}

const removeChat = (chatId: number) => {
  const index = draft.chats.findIndex((item) => item.id === chatId)
  if (index >= 0) draft.chats.splice(index, 1)
}

const clearChatSearch = () => {
  searchSeq += 1
  chatSearch.value = ''
  chatSearchResults.value = []
  chatSearchLoading.value = false
}

const goBack = () => {
  emit('cancel')
}

const submit = async () => {
  showErrors.value = true
  submitSummary.value = null
  if (hasBroadcastTaskErrors(validationErrors.value)) {
    toast.error(t('broadcastTask.fixFields'))
    return
  }
  if (!token) {
    toast.error(t('broadcastTask.loginRequired'))
    return
  }
  submitting.value = true
  const plans = buildBroadcastCreatePlans(draft)
  const failed: { chat: ChatInfo; message: string }[] = []
  let ok = 0
  try {
    for (const plan of plans) {
      try {
        await createSignTask(token, plan.payload)
        ok += 1
      } catch (error: unknown) {
        failed.push({
          chat: plan.chat,
          message: getLocalizedErrorMessage(error, t, t('broadcastTask.createFailed')),
        })
      }
    }
    if (failed.length === 0) {
      toast.success(t('broadcastTask.createSuccess', { count: ok }))
      emit('created')
      return
    }
    draft.chats = failed.map((item) => item.chat)
    submitSummary.value = { ok, failed }
    toast.warning(t('broadcastTask.createPartial', { ok, failed: failed.length }))
  } finally {
    submitting.value = false
  }
}

watch(
  () => draft.accountNames.slice(),
  (names) => {
    if (!names.includes(draft.chatSourceAccount)) {
      draft.chatSourceAccount = names[0] || ''
    }
  },
)

watch(
  () => draft.chatSourceAccount,
  (accountName) => {
    // 会话来自不同账号时无法保证可用，切换来源后清空已选会话。
    draft.chats = []
    clearChatSearch()
    void loadChats(accountName)
  },
)

watch(
  () => chatSearch.value,
  (value) => {
    if (searchTimer) clearTimeout(searchTimer)
    const query = value.trim()
    if (!query || !draft.chatSourceAccount || !token) {
      chatSearchResults.value = []
      chatSearchLoading.value = false
      return
    }
    const seq = ++searchSeq
    searchTimer = setTimeout(async () => {
      chatSearchLoading.value = true
      try {
        const result = await searchAccountChats(token, draft.chatSourceAccount, query)
        if (seq !== searchSeq) return
        chatSearchResults.value = result.items || []
      } catch {
        if (seq === searchSeq) chatSearchResults.value = []
      } finally {
        if (seq === searchSeq) chatSearchLoading.value = false
      }
    }, 300)
  },
)

onMounted(() => {
  void loadAccounts()
})

onUnmounted(() => {
  if (searchTimer) clearTimeout(searchTimer)
  chatsAbort?.abort()
  searchSeq += 1
})
</script>

<template>
  <div class="space-y-4">
      <!-- 01 账号 -->
      <section class="ui-form-section ui-form-section-accent">
        <div class="mb-4 flex items-center justify-between gap-2">
          <div class="ui-form-step">
            <span class="ui-form-step-num">01</span>
            <h2 class="ui-form-step-title text-[var(--sp-accent-text)]">{{ t('broadcastTask.sectionAccounts') }}</h2>
          </div>
          <div class="flex items-center gap-1.5">
            <button type="button" class="text-[11px] text-[var(--sp-accent-text)] hover:underline cursor-pointer" @click="selectAllAccounts">
              {{ t('broadcastTask.selectAll') }}
            </button>
            <span class="text-[10px] text-[var(--sp-text-muted)]">/</span>
            <button type="button" class="text-[11px] text-[var(--sp-text-muted)] hover:underline cursor-pointer" @click="clearAllAccounts">
              {{ t('broadcastTask.clearAll') }}
            </button>
          </div>
        </div>
        <p class="text-[11px] text-[var(--sp-text-muted)] mb-3 leading-relaxed">{{ t('broadcastTask.accountsHint') }}</p>

        <div v-if="accountsLoading" class="flex items-center gap-2 text-xs text-[var(--sp-text-muted)]">
          <Loader2 class="w-3.5 h-3.5 animate-spin" />
          {{ t('broadcastTask.loadingAccounts') }}
        </div>
        <div v-else-if="accountsError" class="ui-alert-error flex flex-wrap items-center justify-between gap-2">
          <span class="flex items-center gap-1.5"><AlertTriangle class="w-3.5 h-3.5" />{{ accountsError }}</span>
          <button type="button" class="ui-btn-secondary !px-2.5 !py-1 !text-[11px]" @click="loadAccounts">
            {{ t('broadcastTask.retry') }}
          </button>
        </div>
        <template v-else>
          <div class="flex flex-wrap items-center gap-2 mb-2">
            <div class="relative flex-1 min-w-[12rem]">
              <Search class="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--sp-text-muted)]" />
              <input
                v-model="accountSearch"
                type="search"
                class="ui-input !pl-8"
                :placeholder="t('broadcastTask.accountSearchPlaceholder')"
              />
            </div>
            <span class="text-[11px] text-[var(--sp-text-muted)]">
              {{ t('broadcastTask.selectedAccounts', { count: draft.accountNames.length }) }}
            </span>
          </div>
          <div v-if="filteredAccounts.length" class="max-h-56 overflow-y-auto border border-[var(--sp-border)] rounded divide-y divide-[var(--sp-border-subtle)]">
            <label
              v-for="account in filteredAccounts"
              :key="account.name"
              class="flex items-center gap-2 px-3 py-2 text-xs cursor-pointer hover:bg-[var(--sp-surface-subtle)]"
              :class="draft.accountNames.includes(account.name) ? 'bg-[var(--sp-accent-soft)]' : ''"
            >
              <input
                type="checkbox"
                class="ui-checkbox"
                :checked="draft.accountNames.includes(account.name)"
                @change="toggleAccount(account.name)"
              />
              <span class="truncate flex-1">{{ account.name }}</span>
              <Check v-if="draft.accountNames.includes(account.name)" class="w-3.5 h-3.5 text-[var(--sp-accent)]" />
            </label>
          </div>
          <p v-else class="text-xs text-[var(--sp-text-muted)]">{{ t('broadcastTask.noAccounts') }}</p>
          <p v-if="accountsErrorText" class="text-xs text-[var(--sp-danger-text)] mt-2">{{ accountsErrorText }}</p>
        </template>
      </section>

      <!-- 02 目标会话 -->
      <section class="ui-form-section">
        <div class="mb-4">
          <div class="ui-form-step">
            <span class="ui-form-step-num">02</span>
            <h2 class="ui-form-step-title">{{ t('broadcastTask.sectionChats') }}</h2>
          </div>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div class="space-y-1.5">
            <label class="ui-label">{{ t('broadcastTask.chatSource') }}</label>
            <CustomSelect
              :model-value="draft.chatSourceAccount"
              :aria-label="t('broadcastTask.chatSource')"
              :options="sourceAccountOptions"
              @update:model-value="draft.chatSourceAccount = String($event)"
            />
          </div>
          <div class="space-y-1.5 relative">
            <label class="ui-label" for="broadcast-chat-search">{{ t('broadcastTask.chatSearch') }}</label>
            <div class="relative">
              <Search class="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--sp-text-muted)]" />
              <input
                id="broadcast-chat-search"
                v-model="chatSearch"
                type="search"
                class="ui-input !pl-8 !pr-8"
                :placeholder="t('broadcastTask.chatSearchPlaceholder')"
                role="combobox"
                aria-autocomplete="list"
                :aria-expanded="chatSearch.trim() !== ''"
                aria-controls="broadcast-chat-search-list"
              />
              <button
                v-if="chatSearch"
                type="button"
                class="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--sp-text-muted)] hover:text-[var(--sp-text)] cursor-pointer"
                :aria-label="t('broadcastTask.clearSearch')"
                @click="clearChatSearch"
              >
                <X class="w-3.5 h-3.5" />
              </button>
            </div>
            <div
              v-if="chatSearch.trim()"
              id="broadcast-chat-search-list"
              role="listbox"
              class="absolute top-full left-0 right-0 z-20 mt-1 max-h-64 overflow-y-auto ui-dropdown shadow-[var(--sp-shadow-md)]"
            >
              <div v-if="chatSearchLoading" class="p-3 text-xs text-[var(--sp-text-muted)] flex items-center gap-2">
                <Loader2 class="w-3.5 h-3.5 animate-spin" />
                {{ t('broadcastTask.chatSearching') }}
              </div>
              <template v-else>
                <button
                  v-for="chat in chatSearchResults"
                  :key="chat.id"
                  type="button"
                  role="option"
                  :aria-selected="isChatSelected(chat.id)"
                  class="w-full text-left p-2 border-b border-[var(--sp-border-subtle)] hover:bg-[var(--sp-surface-subtle)] cursor-pointer text-sm flex items-center gap-2"
                  :class="isChatSelected(chat.id) ? 'bg-[var(--sp-accent-soft)]' : ''"
                  @click="toggleChat(chat)"
                >
                  <span class="flex-1 min-w-0">
                    <span class="block font-medium truncate">{{ chatLabel(chat) }}</span>
                    <span class="block text-[10px] text-[var(--sp-text-muted)] font-mono">{{ chat.id }}</span>
                  </span>
                  <span v-if="isChatSelected(chat.id)" class="flex items-center gap-1 text-[10px] text-[var(--sp-accent-text)] shrink-0">
                    <Check class="w-3.5 h-3.5" />
                    {{ t('broadcastTask.selected') }}
                  </span>
                </button>
                <div v-if="!chatSearchResults.length" class="p-3 text-xs text-[var(--sp-text-muted)]">
                  {{ t('broadcastTask.chatNoResults') }}
                </div>
              </template>
            </div>
          </div>
        </div>

        <div class="mt-4 space-y-2">
          <div class="flex items-center justify-between gap-2">
            <div>
              <div class="text-[11px] font-medium text-[var(--sp-text-secondary)]">{{ t('broadcastTask.chatListTitle') }}</div>
              <p class="text-[10px] text-[var(--sp-text-muted)]">{{ t('broadcastTask.chatListHint') }}</p>
            </div>
            <button
              type="button"
              class="flex items-center gap-1 text-[10px] text-[var(--sp-accent-text)] hover:opacity-80 font-medium disabled:opacity-50 disabled:cursor-not-allowed"
              :disabled="chatsLoading || !draft.chatSourceAccount"
              @click="refreshChats"
            >
              <RefreshCw class="w-3 h-3" :class="chatsLoading ? 'animate-spin' : ''" />
              {{ t('broadcastTask.refreshChats') }}
            </button>
          </div>
          <div v-if="chatsLoading" class="text-xs text-[var(--sp-text-muted)] flex items-center gap-2">
            <Loader2 class="w-3.5 h-3.5 animate-spin" />
            {{ t('broadcastTask.chatListLoading') }}
          </div>
          <div v-else-if="chatListError" class="ui-alert-error flex flex-wrap items-center justify-between gap-2">
            <span class="flex items-center gap-1.5"><AlertTriangle class="w-3.5 h-3.5" />{{ chatListError }}</span>
            <button type="button" class="ui-btn-secondary !px-2.5 !py-1 !text-[11px]" @click="refreshChats">
              {{ t('broadcastTask.retry') }}
            </button>
          </div>
          <div v-else-if="availableChats.length" class="max-h-56 overflow-y-auto border border-[var(--sp-border)] rounded divide-y divide-[var(--sp-border-subtle)]">
            <label
              v-for="chat in availableChats.slice(0, 100)"
              :key="chat.id"
              class="flex items-center gap-2 px-3 py-2 text-xs cursor-pointer hover:bg-[var(--sp-surface-subtle)]"
              :class="isChatSelected(chat.id) ? 'bg-[var(--sp-accent-soft)]' : ''"
            >
              <input
                type="checkbox"
                class="ui-checkbox"
                :checked="isChatSelected(chat.id)"
                @change="toggleChat(chat)"
              />
              <span class="truncate flex-1">{{ chatLabel(chat) }}</span>
              <span class="font-mono text-[10px] text-[var(--sp-text-muted)] shrink-0">{{ chat.id }}</span>
              <Check v-if="isChatSelected(chat.id)" class="w-3.5 h-3.5 text-[var(--sp-accent)]" />
            </label>
          </div>
          <p v-else class="text-xs text-[var(--sp-text-muted)]">{{ t('broadcastTask.chatListEmpty') }}</p>
        </div>

        <div v-if="draft.chats.length" class="mt-4">
          <div class="text-[11px] font-medium text-[var(--sp-text-secondary)] mb-2">
            {{ t('broadcastTask.selectedChats', { count: draft.chats.length }) }}
          </div>
          <div class="flex flex-wrap gap-2">
            <div
              v-for="chat in draft.chats"
              :key="chat.id"
              data-testid="broadcast-selected-chat"
              class="inline-flex items-center gap-1.5 max-w-full border border-[var(--sp-accent)]/40 bg-[var(--sp-accent-soft)] text-[var(--sp-accent-text)] rounded px-2 py-1 text-[11px]"
            >
              <Check class="w-3.5 h-3.5 shrink-0" />
              <span class="truncate">{{ chatLabel(chat) }}</span>
              <span class="font-mono text-[10px] opacity-70 shrink-0">{{ chat.id }}</span>
              <button
                type="button"
                class="shrink-0 ml-0.5 hover:opacity-70 cursor-pointer"
                :aria-label="t('broadcastTask.removeChat', { name: chatLabel(chat) })"
                @click="removeChat(chat.id)"
              >
                <X class="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
        <p v-if="chatsErrorText" class="text-xs text-[var(--sp-danger-text)] mt-2">{{ chatsErrorText }}</p>
      </section>

      <!-- 03 时间与账号间隔 -->
      <section class="ui-form-section">
        <div class="mb-4">
          <div class="ui-form-step">
            <span class="ui-form-step-num">03</span>
            <h2 class="ui-form-step-title">{{ t('broadcastTask.sectionSchedule') }}</h2>
          </div>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div class="space-y-1.5">
            <label class="ui-label" for="broadcast-start-time">{{ t('broadcastTask.startTime') }}</label>
            <input
              id="broadcast-start-time"
              v-model="draft.startTime"
              type="time"
              class="ui-input"
              :aria-invalid="Boolean(startTimeErrorText)"
            />
            <p class="text-[10px] text-[var(--sp-text-muted)] leading-relaxed">{{ t('broadcastTask.startTimeHint') }}</p>
            <p v-if="startTimeErrorText" class="text-xs text-[var(--sp-danger-text)]">{{ startTimeErrorText }}</p>
          </div>
          <div class="space-y-1.5">
            <label class="ui-label" for="broadcast-account-interval">{{ t('broadcastTask.accountInterval') }}</label>
            <input
              id="broadcast-account-interval"
              v-model="draft.accountInterval"
              class="ui-input"
              :placeholder="t('broadcastTask.accountIntervalPlaceholder')"
              :aria-invalid="Boolean(accountIntervalErrorText)"
            />
            <p class="text-[10px] text-[var(--sp-text-muted)] leading-relaxed">{{ t('broadcastTask.accountIntervalHint') }}</p>
            <p v-if="accountIntervalErrorText" class="text-xs text-[var(--sp-danger-text)]">{{ accountIntervalErrorText }}</p>
            <p v-else-if="accountIntervalRange && accountIntervalRange.min !== accountIntervalRange.max" class="text-[10px] text-[var(--sp-accent-text)]">
              {{ t('broadcastTask.accountIntervalRandom', { min: accountIntervalRange.min, max: accountIntervalRange.max }) }}
            </p>
          </div>
        </div>
      </section>

      <!-- 04 消息序列 -->
      <section class="ui-form-section">
        <div class="mb-4">
          <div class="ui-form-step">
            <span class="ui-form-step-num">04</span>
            <h2 class="ui-form-step-title">{{ t('broadcastTask.sectionMessages') }}</h2>
          </div>
        </div>

        <div class="space-y-3">
          <div class="space-y-1.5">
            <label class="ui-label" for="broadcast-message-1">{{ t('broadcastTask.message1') }}</label>
            <textarea
              id="broadcast-message-1"
              v-model="draft.message1"
              class="ui-input min-h-[72px] resize-y"
              :placeholder="t('broadcastTask.message1Placeholder')"
              :aria-invalid="Boolean(message1ErrorText)"
            />
            <p v-if="message1ErrorText" class="text-xs text-[var(--sp-danger-text)]">{{ message1ErrorText }}</p>
          </div>

          <div class="space-y-1.5">
            <label class="ui-label" for="broadcast-message-delay">{{ t('broadcastTask.messageDelay') }}</label>
            <input
              id="broadcast-message-delay"
              v-model="draft.messageDelay"
              class="ui-input"
              :placeholder="t('broadcastTask.messageDelayPlaceholder')"
              :aria-invalid="Boolean(messageDelayErrorText)"
            />
            <p class="text-[10px] text-[var(--sp-text-muted)] leading-relaxed">{{ t('broadcastTask.messageDelayHint') }}</p>
            <p v-if="messageDelayErrorText" class="text-xs text-[var(--sp-danger-text)]">{{ messageDelayErrorText }}</p>
            <p v-else-if="messageDelayText" class="text-[10px] text-[var(--sp-accent-text)]">{{ messageDelayText }}</p>
          </div>

          <div class="space-y-1.5">
            <label class="ui-label" for="broadcast-message-2">{{ t('broadcastTask.message2') }}</label>
            <textarea
              id="broadcast-message-2"
              v-model="draft.message2"
              class="ui-input min-h-[72px] resize-y"
              :placeholder="t('broadcastTask.message2Placeholder')"
              :aria-invalid="Boolean(message2ErrorText)"
            />
            <p v-if="message2ErrorText" class="text-xs text-[var(--sp-danger-text)]">{{ message2ErrorText }}</p>
          </div>
        </div>
      </section>

      <!-- 05 创建预览 -->
      <section class="ui-form-section">
        <div class="mb-4">
          <div class="ui-form-step">
            <span class="ui-form-step-num">05</span>
            <h2 class="ui-form-step-title">{{ t('broadcastTask.sectionEstimate') }}</h2>
          </div>
        </div>

        <div v-if="estimate" class="space-y-3">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div class="rounded border border-[var(--sp-border)] bg-[var(--sp-surface-subtle)] px-3 py-2">
              <div class="text-[10px] text-[var(--sp-text-muted)]">{{ t('broadcastTask.estimateLastAccount') }}</div>
              <div class="text-sm font-medium text-[var(--sp-text)] mt-0.5">{{ lastAccountStartText }}</div>
            </div>
            <div v-if="lastMessageText" class="rounded border border-[var(--sp-border)] bg-[var(--sp-surface-subtle)] px-3 py-2">
              <div class="text-[10px] text-[var(--sp-text-muted)]">{{ t('broadcastTask.estimateLastMessage') }}</div>
              <div class="text-sm font-medium text-[var(--sp-text)] mt-0.5">{{ lastMessageText }}</div>
            </div>
          </div>
          <p class="text-[10px] text-[var(--sp-text-muted)] leading-relaxed">{{ t('broadcastTask.estimateHint') }}</p>
        </div>
        <p v-else class="text-xs text-[var(--sp-text-muted)] leading-relaxed">{{ t('broadcastTask.estimateUnavailable') }}</p>

        <div class="mt-4 border-t border-dashed border-[var(--sp-border)] pt-4">
          <div class="flex items-center justify-between gap-2 mb-2">
            <div class="text-[11px] font-medium text-[var(--sp-text-secondary)]">
              {{ t('broadcastTask.tasksToCreate', { count: previews.length }) }}
            </div>
          </div>
          <div v-if="previews.length" class="max-h-48 overflow-y-auto space-y-1">
            <div
              v-for="preview in previews"
              :key="preview.chat.id"
              class="flex items-center gap-2 px-2 py-1.5 rounded bg-[var(--sp-surface)]/[0.04] text-[11px]"
            >
              <span class="text-[var(--sp-text-secondary)] truncate flex-1">{{ chatLabel(preview.chat) }}</span>
              <span class="font-mono text-[10px] text-[var(--sp-text-muted)] truncate max-w-[55%]">{{ preview.name }}</span>
            </div>
          </div>
          <p v-else class="text-[11px] text-[var(--sp-text-muted)]">{{ t('broadcastTask.noChatsPreview') }}</p>
        </div>

        <div v-if="submitSummary" class="mt-4 space-y-2">
          <div class="ui-alert-info text-[11px] leading-relaxed">
            {{ t('broadcastTask.partialHint') }}
          </div>
          <div class="max-h-40 overflow-y-auto space-y-1">
            <div
              v-for="item in submitSummary.failed"
              :key="item.chat.id"
              class="text-[11px] text-[var(--sp-danger-text)] flex gap-2"
            >
              <span class="truncate shrink-0 max-w-[40%]">{{ chatLabel(item.chat) }}</span>
              <span class="truncate">{{ item.message }}</span>
            </div>
          </div>
        </div>

        <div class="mt-5 flex flex-wrap items-center justify-end gap-2">
          <button type="button" class="ui-btn-secondary !px-4 !py-2" :disabled="submitting" @click="goBack">
            {{ t('broadcastTask.cancel') }}
          </button>
          <button type="button" data-testid="broadcast-submit" class="ui-btn-primary !px-4 !py-2 inline-flex items-center gap-1.5" :disabled="submitting" @click="submit">
            <Loader2 v-if="submitting" class="w-4 h-4 animate-spin" />
            {{ submitting ? t('broadcastTask.submitting') : t('broadcastTask.submit', { count: previews.length }) }}
          </button>
        </div>
      </section>
    </div>
</template>
