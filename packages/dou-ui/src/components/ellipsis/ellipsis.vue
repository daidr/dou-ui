<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import { useNamespace } from '../../utils/namespace'
import { useScopeAttrs } from '../../utils/scope-id'
import { useLocale } from '../config-provider/use-config'
import { DouTooltip } from '../tooltip'
import { observeText } from './measure'
import type { FunctionalComponent } from 'vue'
import type { EllipsisExpose, EllipsisProps, EllipsisSlots } from './ellipsis'

defineOptions({ name: 'DouEllipsis', inheritAttrs: false })

const props = withDefaults(defineProps<EllipsisProps>(), {
  lines: 1,
  expandable: false,
  expanded: undefined,
  tooltip: false,
  tooltipPlacement: 'top',
  as: 'div',
})
const emit = defineEmits<{ 'update:expanded': [expanded: boolean] }>()
const slots = defineSlots<EllipsisSlots>()

// Without `tooltip`, skip the tooltip's popup machinery altogether.
const Passthrough: FunctionalComponent = (_, context) => context.slots.default?.()[0]
Passthrough.inheritAttrs = false

const ns = useNamespace('ellipsis')
const scopeAttrs = useScopeAttrs({ claim: true })
const { t } = useLocale()
const textRef = useTemplateRef<HTMLElement>('text')
const contentRef = useTemplateRef<HTMLElement>('content')
const sampleRef = useTemplateRef<HTMLElement>('sample')
const metricsRef = useTemplateRef<HTMLElement>('metrics')

const innerExpanded = ref(false)
const expanded = computed(() => props.expandable && (props.expanded ?? innerExpanded.value))
function toggle() {
  const next = !expanded.value
  innerExpanded.value = next
  emit('update:expanded', next)
}

const truncated = ref(false)
let observation: ReturnType<typeof observeText>
watch(
  [textRef, sampleRef, metricsRef],
  ([el, sample, metrics], _, cleanup) => {
    if (!el || !sample || !metrics) return
    syncSample()
    observation = observeText({
      el,
      sample,
      metrics,
      toggle: () => (!showToggle.value ? undefined : expanded.value ? 'expanded' : 'collapsed'),
      update: (value) => {
        truncated.value = value
      },
    })
    cleanup(() => {
      observation?.stop()
      observation = undefined
    })
  },
  { flush: 'post' },
)

// Mirror only the slot's plain text, never the toggle or another instance of
// the slot. CSS generated content keeps it out of selection and textContent.
function syncSample() {
  const sample = sampleRef.value
  const text = contentRef.value?.textContent ?? ''
  if (sample && sample.dataset.text !== text) sample.dataset.text = text
}

function scheduleMeasure() {
  syncSample()
  observation?.schedule()
}

const showToggle = computed(() => props.expandable && (truncated.value || expanded.value))
const showTooltip = computed(() => props.tooltip && !props.expandable && truncated.value)

defineExpose<EllipsisExpose>({
  get truncated() {
    return truncated.value
  },
})
</script>

<template>
  <component
    :is="tooltip ? DouTooltip : Passthrough"
    :disabled="!showTooltip"
    :placement="tooltipPlacement"
  >
    <component
      :is="as"
      :tabindex="showTooltip ? 0 : undefined"
      v-bind="{ ...scopeAttrs(), ...$attrs }"
      :class="[
        ns.b(),
        ns.is('expanded', expanded),
        ns.is('truncated', truncated),
        ns.is('expandable', expandable),
      ]"
      :style="{ '--dou-ellipsis-lines': lines }"
    >
      <span ref="text" :class="ns.e('text')" @vue:updated="scheduleMeasure">
        <button
          v-if="showToggle"
          type="button"
          :class="ns.e('toggle')"
          :aria-expanded="expanded"
          @click="toggle"
        >
          <slot name="toggle" :expanded="expanded">
            {{ expanded ? t('ellipsis.collapse') : t('ellipsis.expand') }}
          </slot>
        </button>
        <span ref="content"><slot /></span>
        <span aria-hidden="true" :class="ns.e('probe')">
          <span ref="sample" />
          <span ref="metrics" :class="ns.e('metrics')" />
        </span>
      </span>
    </component>
    <template #content>
      <slot name="tooltip"><slot /></slot>
    </template>
  </component>
</template>
