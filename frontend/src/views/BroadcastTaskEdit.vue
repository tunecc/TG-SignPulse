<script setup lang="ts">
/**
 * 群发批次编辑页：按任务名定位批次，加载批次内全部任务后复用群发表单保存差异。
 */
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { AlertTriangle, ArrowLeft, Loader2 } from '@lucide/vue'
import BroadcastTaskForm from '../components/tasks/BroadcastTaskForm.vue'
import { listSignTasks, type SignTask } from '../lib/api'
import { getAuthToken } from '../lib/api/core'
import { isBroadcastTask, resolveBroadcastBatchTasks } from '../lib/broadcast-task-form'
import { useI18n } from '../composables/useI18n'
import { getLocalizedErrorMessage } from '../lib/types'

const route = useRoute()
const router = useRouter()
const { t } = useI18n()

const loading = ref(true)
const error = ref('')
const allTasks = ref<SignTask[]>([])
const batchTasks = ref<SignTask[]>([])

const taskName = computed(() => String(route.query.task || '').trim())
const accountName = computed(() => String(route.query.account || '').trim())

const goBack = () => {
  void router.push({ name: 'tasks' })
}

const load = async () => {
  loading.value = true
  error.value = ''
  batchTasks.value = []
  try {
    const token = getAuthToken()
    if (!token) return
    const tasks = await listSignTasks(token)
    allTasks.value = tasks
    const seed =
      tasks.find(
        (task) =>
          task.name === taskName.value &&
          (!accountName.value || task.account_name === accountName.value),
      ) || tasks.find((task) => task.name === taskName.value)
    if (!seed || !isBroadcastTask(seed)) {
      error.value = t('broadcastTask.editNotFound')
      return
    }
    batchTasks.value = resolveBroadcastBatchTasks(tasks, seed)
  } catch (e: unknown) {
    error.value = getLocalizedErrorMessage(e, t, t('broadcastTask.editLoadFailed'))
  } finally {
    loading.value = false
  }
}

onMounted(load)
</script>

<template>
  <div class="max-w-5xl mx-auto pb-24 lg:pb-8">
    <div class="flex flex-wrap items-start justify-between gap-3 mb-4">
      <div class="min-w-0">
        <button
          type="button"
          class="inline-flex items-center gap-1 text-[11px] text-[var(--sp-accent-text)] hover:underline mb-1.5 cursor-pointer"
          @click="goBack"
        >
          <ArrowLeft class="w-3.5 h-3.5" />
          {{ t('broadcastTask.back') }}
        </button>
        <h1 class="text-lg font-semibold text-[var(--sp-text)]">{{ t('broadcastTask.editTitle') }}</h1>
        <p class="text-xs text-[var(--sp-text-muted)] mt-1 max-w-2xl leading-relaxed">
          {{ t('broadcastTask.editSubtitle') }}
        </p>
      </div>
    </div>

    <div v-if="loading" class="ui-card p-6 flex items-center gap-2 text-sm text-[var(--sp-text-muted)]">
      <Loader2 class="w-4 h-4 animate-spin" />
      {{ t('broadcastTask.editLoading') }}
    </div>

    <div v-else-if="error" class="ui-card p-6 space-y-3">
      <div class="ui-alert-error flex flex-wrap items-center justify-between gap-2">
        <span class="flex items-center gap-1.5"><AlertTriangle class="w-4 h-4" />{{ error }}</span>
        <button type="button" class="ui-btn-secondary !px-3 !py-1.5 !text-xs" @click="load">
          {{ t('broadcastTask.retry') }}
        </button>
      </div>
      <button type="button" class="ui-btn-secondary !px-4 !py-2" @click="goBack">
        {{ t('broadcastTask.back') }}
      </button>
    </div>

    <BroadcastTaskForm
      v-else-if="batchTasks.length"
      mode="edit"
      :initial-tasks="batchTasks"
      :all-task-names="allTasks.map((task) => task.name)"
      @saved="goBack"
      @cancel="goBack"
    />
  </div>
</template>
