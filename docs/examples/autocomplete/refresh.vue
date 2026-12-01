<script setup>
import { computed, ref } from 'vue'

const region = ref('shanghai')
const service = ref('')
const version = ref(1)
const requests = ref(0)
const refreshing = ref(false)
const autocompleteRef = ref(null)

const catalog = {
  shanghai: ['sh-api', 'sh-worker', 'sh-cache'],
  beijing: ['bj-api', 'bj-worker', 'bj-search'],
}

// 区域变化时返回新的 fetch 引用，组件会自动失效旧缓存
const fetchServices = computed(() => {
  const currentRegion = region.value
  const label = currentRegion === 'shanghai' ? '上海' : '北京'
  return (query) => {
    const rev = version.value
    requests.value++
    return new Promise((resolve) =>
      setTimeout(() => {
        const text = query.trim().toLowerCase()
        resolve(
          catalog[currentRegion]
            .filter((name) => !text || name.includes(text))
            .map((name) => ({ value: `${name}-v${rev}`, description: `${label} · 第 ${rev} 版` })),
        )
      }, 250),
    )
  }
})

function onInvalidate() {
  version.value++
  autocompleteRef.value?.invalidate()
}

async function onRefresh() {
  version.value++
  refreshing.value = true
  try {
    await autocompleteRef.value?.refresh()
  } finally {
    refreshing.value = false
  }
}
</script>

<template>
  <div class="refresh-demo">
    <div class="refresh-demo__row">
      <DouSegmentedControl
        v-model="region"
        :options="[
          { value: 'shanghai', label: '上海节点' },
          { value: 'beijing', label: '北京节点' },
        ]"
      />
      <DouButton variant="outline" @click="onInvalidate">使缓存失效</DouButton>
      <DouButton variant="outline" :loading="refreshing" @click="onRefresh">立即刷新</DouButton>
    </div>
    <div class="refresh-demo__row">
      <DouAutocomplete
        ref="autocompleteRef"
        v-model="service"
        :fetch="fetchServices"
        placeholder="选择或输入服务"
        clearable
        style="width: 260px; max-width: 100%"
      />
      <DouText variant="tertiary" size="sm">
        数据源：第 {{ version }} 版 · 已请求 {{ requests }} 次
      </DouText>
    </div>
  </div>
</template>

<style scoped>
.refresh-demo {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.refresh-demo__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
</style>
