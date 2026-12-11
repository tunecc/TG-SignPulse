<script setup lang="ts">
/**
 * 独立群发任务创建页：页面壳、返回入口与创建成功后的跳转。
 */
import { useRouter } from 'vue-router'
import { ArrowLeft } from '@lucide/vue'
import BroadcastTaskForm from '../components/tasks/BroadcastTaskForm.vue'
import { useI18n } from '../composables/useI18n'

const router = useRouter()
const { t } = useI18n()

const goBack = () => {
  void router.push({ name: 'tasks' })
}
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
        <h1 class="text-lg font-semibold text-[var(--sp-text)]">{{ t('broadcastTask.title') }}</h1>
        <p class="text-xs text-[var(--sp-text-muted)] mt-1 max-w-2xl leading-relaxed">
          {{ t('broadcastTask.subtitle') }}
        </p>
      </div>
    </div>

    <BroadcastTaskForm @created="goBack" @cancel="goBack" />
  </div>
</template>
