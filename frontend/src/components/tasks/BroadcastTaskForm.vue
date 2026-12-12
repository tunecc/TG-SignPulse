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
import DurationIntervalInput from '../DurationIntervalInput.vue'
import TaskFormActionsSection from './TaskFormActionsSection.vue'
import { useI18n } from '../../composables/useI18n'
import { useToast } from '../../composables/useToast'
import {
  createSignTask,
  getAccountChats,
  listAccounts,
  searchAccountChats,
  updateSignTask,
  type AccountInfo,
  type ChatInfo,
  type SignTask,
} from '../../lib/api'
import { getAuthToken } from '../../lib/api/core'
import { getLocalizedErrorMessage, type TaskActionItem } from '../../lib/types'
import { nextActionId } from '../../lib/task-form-utils'
import { resolveTaskAccountName } from '../../lib/task-list-map'
import {
  broadcastChatFromTask,
  buildBroadcastBatchSavePlan,
  buildBroadcastBatchUpdate,
  buildBroadcastCreatePlans,
  buildBroadcastDetachUpdate,
  buildBroadcastDraftFromTasks,
  buildBroadcastEstimate,
  buildBroadcastTaskPreviews,
  chatLabel,
  createBroadcastBatchId,
  createDefaultBroadcastActions,
  createDefaultBroadcastDraft,
  hasBroadcastTaskErrors,
  validateBroadcastTaskDraft,
  type BroadcastTaskDraft,
  type BroadcastTaskFieldErrors,
} from '../../lib/broadcast-task-form'
import {
  formatClockSeconds,
  parseClockSeconds,
  type EstimatedTimeRange,
} from '../../lib/task-broadcast-estimate'

const props = withDefaults(defineProps<{
  /** create=按草稿创建批次；edit=加载已有批次并保存差异 */
  mode?: 'create' | 'edit'
  /** 批次内已有任务（edit 模式） */
  initialTasks?: SignTask[]
  /** 全部任务名，用于新增会话时避免重名（edit 模式） */
  allTaskNames?: string[]
}>(), {
  mode: 'create',
  initialTasks: () => [],
  allTaskNames: () => [],
})

const emit = defineEmits<{
  (e: 'created'): void
  (e: 'saved'): void
  (e: 'cancel'): void
}>()

const { t } = useI18n()
const toast = useToast()

const isEdit = computed(() => props.mode === 'edit' && props.initialTasks.length > 0)
/** 批次标识：旧批次首次保存时生成，之后所有任务共用 */
const batchId = ref('')
/** 新建页在本次表单生命周期内复用同一批次标识，部分失败重试时不会拆成多个批次 */
const createBatchId = createBroadcastBatchId()
/** 批次内已知任务；保存过程中新建成功的任务也加入，避免部分失败后重试重复创建 */
const knownTasks = ref<SignTask[]>([])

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
const accountIntervalInputInvalid = ref(false)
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
const actionsErrorText = computed(() =>
  showErrors.value && validationErrors.value.actions ? t(validationErrors.value.actions) : '',
)

const estimate = computed(() => buildBroadcastEstimate(draft))
const savePlan = computed(() => (
  isEdit.value
    ? buildBroadcastBatchSavePlan({
        tasks: knownTasks.value,
        draft,
        existingTaskNames: [
          ...props.allTaskNames,
          ...knownTasks.value.map((task) => task.name),
        ],
        batchId: batchId.value || undefined,
      })
    : null
))
const previews = computed(() => {
  if (!isEdit.value) return buildBroadcastTaskPreviews(draft)
  const existingNames = new Map(
    knownTasks.value
      .map((task) => [broadcastChatFromTask(task)?.id, task.name] as const)
      .filter(([chatId]) => chatId !== undefined),
  )
  const addedNames = new Map((savePlan.value?.added || []).map((plan) => [plan.chat.id, plan.name]))
  return draft.chats.map((chat) => ({
    chat,
    name: existingNames.get(chat.id) || addedNames.get(chat.id) || chatLabel(chat),
  }))
})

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
    if (isEdit.value) {
      hydrateFromTasks()
    } else {
      draft.accountNames = accounts.value.map((account) => account.name)
      draft.chatSourceAccount = draft.accountNames[0] || ''
    }
  } catch (error: unknown) {
    accountsError.value = getLocalizedErrorMessage(error, t, t('broadcastTask.loadAccountsFailed'))
  } finally {
    accountsLoading.value = false
  }
}

/** 编辑模式：按批次内任务恢复共享字段与目标会话。 */
const hydrateFromTasks = () => {
  const hydrated = buildBroadcastDraftFromTasks(props.initialTasks)
  knownTasks.value = [...props.initialTasks]
  const availableAccounts = new Set(accounts.value.map((account) => account.name))
  draft.accountNames = hydrated.accountNames.filter((name) => availableAccounts.has(name))
  draft.chats = hydrated.chats
  draft.startTime = hydrated.startTime
  draft.accountInterval = hydrated.accountInterval
  draft.actions = hydrated.actions.length > 0 ? hydrated.actions : createDefaultBroadcastActions()
  draft.chatSourceAccount = draft.accountNames.includes(hydrated.chatSourceAccount)
    ? hydrated.chatSourceAccount
    : (draft.accountNames[0] || '')
  batchId.value = String(props.initialTasks[0]?.broadcast_batch_id || '').trim() ||
    createBroadcastBatchId()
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

const addAction = () => {
  const action: TaskActionItem = {
    id: nextActionId(),
    type: 'send_text',
    value: '',
    aiPrompt: '',
  }
  draft.actions = [...draft.actions, action]
}

const removeAction = (index: number) => {
  const next = [...draft.actions]
  next.splice(index, 1)
  draft.actions = next
}

const moveAction = (index: number, delta: number) => {
  if (index + delta < 0 || index + delta >= draft.actions.length) return
  const next = [...draft.actions]
  const item = next[index]
  next[index] = next[index + delta]
  next[index + delta] = item
  draft.actions = next
}

const reorderAction = (from: number, to: number) => {
  if (from < 0 || from >= draft.actions.length || to < 0 || to >= draft.actions.length) return
  const next = [...draft.actions]
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item)
  draft.actions = next
}

const submit = async () => {
  showErrors.value = true
  submitSummary.value = null
  if (hasBroadcastTaskErrors(validationErrors.value) || accountIntervalInputInvalid.value) {
    toast.error(t('broadcastTask.fixFields'))
    return
  }
  if (!token) {
    toast.error(t('broadcastTask.loginRequired'))
    return
  }
  if (isEdit.value) {
    await submitBatch()
    return
  }
  submitting.value = true
  const plans = buildBroadcastCreatePlans(draft, createBatchId)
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

/** 编辑模式：更新保留任务、解除已移除会话的批次关联、按需创建新增会话。 */
const submitBatch = async () => {
  const plan = savePlan.value
  if (!plan) return
  submitting.value = true
  submitSummary.value = null
  const failed: { chat: ChatInfo; message: string }[] = []
  let ok = 0
  const fallbackChat = (task: SignTask): ChatInfo =>
    broadcastChatFromTask(task) || { id: 0, title: task.name, type: 'task' }

  try {
    for (const { task, chat } of plan.retained) {
      try {
        await updateSignTask(
          token,
          task.name,
          buildBroadcastBatchUpdate(task, draft, plan.batchId),
          resolveTaskAccountName(task) || undefined,
        )
        ok += 1
      } catch (error: unknown) {
        failed.push({
          chat,
          message: getLocalizedErrorMessage(error, t, t('broadcastTask.saveFailed')),
        })
      }
    }

    for (const task of plan.removed) {
      try {
        await updateSignTask(
          token,
          task.name,
          buildBroadcastDetachUpdate(task),
          resolveTaskAccountName(task) || undefined,
        )
        ok += 1
      } catch (error: unknown) {
        failed.push({
          chat: fallbackChat(task),
          message: getLocalizedErrorMessage(error, t, t('broadcastTask.saveFailed')),
        })
      }
    }

    for (const item of plan.added) {
      try {
        const created = await createSignTask(token, item.payload)
        knownTasks.value.push(created)
        ok += 1
      } catch (error: unknown) {
        failed.push({
          chat: item.chat,
          message: getLocalizedErrorMessage(error, t, t('broadcastTask.createFailed')),
        })
      }
    }

    if (failed.length === 0) {
      toast.success(t('broadcastTask.saveSuccess', { count: ok }))
      emit('saved')
      return
    }
    submitSummary.value = { ok, failed }
    toast.warning(t('broadcastTask.savePartial', { ok, failed: failed.length }))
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
    // 新建时切换来源会清空已选会话；编辑时已有任务必须保留，只加载新来源的会话列表。
    if (!isEdit.value) draft.chats = []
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
        <p v-if="isEdit" class="text-[11px] text-[var(--sp-accent-text)] mb-3 leading-relaxed">
          {{ t('broadcastTask.editAccountsHint') }}
        </p>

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
              <p v-if="isEdit" class="text-[10px] text-[var(--sp-warning-text)]">{{ t('broadcastTask.editChatsHint') }}</p>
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
            <label class="ui-label">{{ t('broadcastTask.accountInterval') }}</label>
            <DurationIntervalInput
              v-model="draft.accountInterval"
              id-prefix="broadcast-account-interval"
              allow-off
              required
              integer-only
              :aria-label="t('broadcastTask.accountInterval')"
              @invalid="accountIntervalInputInvalid = $event"
            />
            <p class="text-[10px] text-[var(--sp-text-muted)] leading-relaxed">{{ t('broadcastTask.accountIntervalHint') }}</p>
          </div>
        </div>
      </section>

      <!-- 04 动作序列：复用原生任务表单的完整动作编辑器 -->
      <TaskFormActionsSection
        :actions="draft.actions"
        step-num="04"
        :allow-custom-plugin="true"
        :show-adaptive-schedule="false"
        :delay-required="true"
        @add="addAction"
        @remove="removeAction"
        @move="moveAction"
        @reorder="reorderAction"
      />
      <p v-if="actionsErrorText" class="-mt-2 text-xs text-[var(--sp-danger-text)]">{{ actionsErrorText }}</p>

      <!-- 05 创建预览 -->
      <section class="ui-form-section">
        <div class="mb-4">
          <div class="ui-form-step">
            <span class="ui-form-step-num">05</span>
            <h2 class="ui-form-step-title">{{ isEdit ? t('broadcastTask.sectionBatch') : t('broadcastTask.sectionEstimate') }}</h2>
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
              {{ isEdit ? t('broadcastTask.batchTasks', { count: previews.length }) : t('broadcastTask.tasksToCreate', { count: previews.length }) }}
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
            {{ submitting
              ? (isEdit ? t('broadcastTask.saving') : t('broadcastTask.submitting'))
              : (isEdit ? t('broadcastTask.saveBatch', { count: previews.length }) : t('broadcastTask.submit', { count: previews.length })) }}
          </button>
        </div>
      </section>
    </div>
</template>
