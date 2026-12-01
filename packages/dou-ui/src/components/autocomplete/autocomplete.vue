<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId, useTemplateRef, watch } from 'vue'
import { usePopup } from '../../composables/use-popup'
import { splitHighlight } from '../../utils/highlight'
import { isComposing } from '../../utils/keyboard'
import { useNamespace } from '../../utils/namespace'
import { shouldVirtualize, visibleWindow } from '../../utils/virtual'
import { OnlyChild } from '../../utils/only-child'
import { useLocale } from '../config-provider/use-config'
import { useFormDisabled, useFormReadonly } from '../form/use-form-item'
import { DouInput } from '../input'
import type { InputExpose } from '../input'
import { DouTextarea } from '../textarea'
import { DouSpinner } from '../spinner'
import type {
  AutocompleteExpose,
  AutocompleteOption,
  AutocompleteProps,
  AutocompleteSlots,
  AutocompleteSource,
} from './autocomplete'
import { useTeleport } from '../../utils/teleport'

// Attributes go to the input, which hands class and style to its frame.
defineOptions({ name: 'DouAutocomplete', inheritAttrs: false })

const props = withDefaults(defineProps<AutocompleteProps>(), {
  options: () => [],
  filter: true,
  debounce: 200,
  minLength: 0,
  highlight: true,
  disabled: false,
  invalid: false,
  clearable: false,
  placement: 'bottom-start',
  teleport: undefined,
  virtual: undefined,
  hideOnSelect: true,
})
const teleportTarget = useTeleport(() => props.teleport)
const model = defineModel<string>({ default: '' })
const emit = defineEmits<{ select: [option: AutocompleteOption] }>()
const slots = defineSlots<AutocompleteSlots>()

const ns = useNamespace('autocomplete')
const { t } = useLocale()
const disabled = useFormDisabled(() => props.disabled)
const readonly = useFormReadonly(() => props.readonly)
const locked = computed(() => disabled.value || readonly.value)

const id = `dou-autocomplete-${useId()}`
const listboxId = `${id}-listbox`
const optionId = (index: number) => `${id}-option-${index}`

const normalize = (source: AutocompleteSource): AutocompleteOption[] =>
  source.map((option) => (typeof option === 'string' ? { value: option } : option))
const labelOf = (option: AutocompleteOption) => option.label ?? option.value

/* suggestions */

const fetched = ref<AutocompleteOption[]>([])
// the text `fetched` answers; another text needs them fetched again
let fetchedFor: string | undefined
// the text currently being fetched, so focusing mid-request does not start a duplicate
let fetchingFor: string | undefined
// whether the current `fetch` source has produced a result, so `#empty` does not show before fetching or after invalidation
const settled = ref(false)
const loading = ref(false)
let request = 0
let timer: ReturnType<typeof setTimeout> | undefined
onBeforeUnmount(() => {
  clearTimeout(timer)
  request++
})

const enough = computed(() => model.value.length >= props.minLength)

const suggestions = computed<AutocompleteOption[]>(() => {
  if (!enough.value) return []
  if (props.fetch) return fetched.value
  const options = normalize(props.options)
  const query = model.value.trim().toLowerCase()
  if (props.filter === false || !query) return options
  if (typeof props.filter === 'function') {
    const filter = props.filter
    return options.filter((option) => filter(option, model.value))
  }
  return options.filter((option) => labelOf(option).toLowerCase().includes(query))
})

function resetFetchState() {
  clearTimeout(timer)
  timer = undefined
  request++
  fetchedFor = undefined
  fetchingFor = undefined
  fetched.value = []
  settled.value = false
  loading.value = false
}

function runFetch(): Promise<void> {
  if (!props.fetch || locked.value) return Promise.resolve()
  clearTimeout(timer)
  timer = undefined
  if (!enough.value) {
    request++
    fetched.value = []
    fetchedFor = model.value
    fetchingFor = undefined
    settled.value = false
    loading.value = false
    return Promise.resolve()
  }
  const query = model.value
  const fn = props.fetch
  const current = ++request
  fetchingFor = query
  loading.value = true
  return (async () => {
    try {
      const result = await fn(query)
      if (current === request) {
        fetched.value = normalize(result)
        fetchedFor = query
        settled.value = true
      }
    } catch {
      // not marked as fetched: focusing the field again tries once more
      if (current === request) {
        fetched.value = []
        fetchedFor = undefined
        settled.value = false
      }
    } finally {
      if (current === request) {
        fetchingFor = undefined
        loading.value = false
      }
    }
  })()
}

function load(immediate = false): Promise<void> {
  if (!props.fetch || locked.value) return Promise.resolve()
  clearTimeout(timer)
  timer = undefined
  if (immediate || props.debounce <= 0 || !enough.value) return runFetch()
  timer = setTimeout(() => {
    timer = undefined
    void runFetch()
  }, props.debounce)
  return Promise.resolve()
}

/* the popup */

const focused = ref(false)
const wanted = ref(false)
const open = computed({
  get: () =>
    wanted.value &&
    focused.value &&
    !locked.value &&
    (loading.value ||
      suggestions.value.length > 0 ||
      (!!slots.empty && enough.value && (!props.fetch || settled.value))),
  set: (value) => (wanted.value = value),
})

// Replacing `fetch` invalidates cached suggestions and reloads while the list is open.
watch(
  () => props.fetch,
  (nextFetch) => {
    const shouldReload = !!nextFetch && focused.value && wanted.value && !locked.value
    resetFetchState()
    if (shouldReload) void runFetch()
  },
)
const popup = usePopup({
  open,
  trigger: 'manual',
  closeOnOutside: true,
  disabled: locked,
  placement: () => props.placement,
  offset: 4,
  sameWidth: true,
})
const { triggerRef, panelRef, rendered, theme, placement, panelStyle } = popup

const active = ref(-1)
// A parent that re-renders passes a new but equal list: only a different
// list of suggestions clears the highlight.
const suggestionsKey = computed(() =>
  suggestions.value.map((option) => option.value).join('\u0000'),
)
watch(suggestionsKey, () => (active.value = -1))
// Long lists render only the suggestions in view, with spacers for the rest.
const ROW = 32
const INSET = 4
const menuScroll = ref(0)
const isVirtual = computed(() => shouldVirtualize(props.virtual, suggestions.value.length))
const view = computed(() => {
  const list = suggestions.value
  if (!isVirtual.value) return { from: 0, rows: list, before: 0, after: 0 }
  const { from, to } = visibleWindow(list.length, Math.max(0, menuScroll.value - INSET), 280, ROW)
  return { from, rows: list.slice(from, to), before: from * ROW, after: (list.length - to) * ROW }
})
function onMenuScroll(event: Event) {
  if (isVirtual.value) menuScroll.value = (event.target as HTMLElement).scrollTop
}

watch(active, async (index) => {
  await nextTick()
  const menu = panelRef.value
  if (!menu) return
  if (isVirtual.value) {
    if (index < 0) return
    // The option may not be rendered: scroll by its row instead.
    const top = index * ROW + INSET
    let target = menu.scrollTop
    if (top < target) target = top - INSET
    else if (top + ROW > target + menu.clientHeight) target = top + ROW - menu.clientHeight + INSET
    menu.scrollTop = Math.max(0, target)
    menuScroll.value = menu.scrollTop
    return
  }
  menu.querySelector(`#${CSS.escape(optionId(index))}`)?.scrollIntoView?.({ block: 'nearest' })
})
watch(suggestionsKey, () => {
  if (panelRef.value) panelRef.value.scrollTop = 0
  menuScroll.value = 0
})

function move(step: 1 | -1) {
  const list = suggestions.value
  for (let offset = 1; offset <= list.length; offset++) {
    const index = (((active.value + step * offset) % list.length) + list.length) % list.length
    if (!list[index]!.disabled) {
      active.value = index
      return
    }
  }
}

const inputRef = useTemplateRef<Pick<InputExpose, 'focus' | 'blur'>>('input')

const autosize = computed(() =>
  props.multiline
    ? { minRows: 1, maxRows: (props.multiline === true ? undefined : props.multiline.maxRows) ?? 8 }
    : undefined,
)

async function choose(option: AutocompleteOption | undefined) {
  if (!option || option.disabled) return
  model.value = option.value
  emit('select', option)
  if (props.hideOnSelect) wanted.value = false
  active.value = -1
  if (!props.fetch) return
  // the suggestions were for the text before: whatever was on its way is dropped
  clearTimeout(timer)
  timer = undefined
  const token = ++request
  fetchedFor = undefined
  fetchingFor = undefined
  settled.value = false
  loading.value = false
  // closing: the list stays as it was while it fades, and is fetched again when it opens
  if (props.hideOnSelect) return
  // staying open: none are shown until those for the new text come
  fetched.value = []
  loading.value = true
  // a bound value comes back from the parent on the next render
  await nextTick()
  if (token !== request) return
  if (!props.fetch || locked.value) {
    loading.value = false
    return
  }
  void load(true)
}

/** Fetch again when the suggestions are not for the text in the field, showing none until they come. */
function ensureFetched() {
  if (!props.fetch || locked.value) return
  if (fetchedFor === model.value || (loading.value && fetchingFor === model.value)) return
  fetched.value = []
  settled.value = false
  void load(true)
}

/** Clear cached `fetch` results and drop any pending request so the next open fetches again. */
function invalidate() {
  resetFetchState()
}

/** Clear cached `fetch` results and immediately fetch again for the current text. */
function refresh(): Promise<void> {
  resetFetchState()
  if (!props.fetch || locked.value) return Promise.resolve()
  return runFetch()
}

// A bound value comes back from the parent on the next render.
async function onInput() {
  if (locked.value) return
  wanted.value = true
  const current = request
  await nextTick()
  if (current !== request) return
  void load()
}

function onFocus() {
  focused.value = true
  if (locked.value) return
  wanted.value = true
  ensureFetched()
}

function onBlur(event: FocusEvent) {
  const next = event.relatedTarget
  if (next instanceof Node && panelRef.value?.contains(next)) return
  focused.value = false
  wanted.value = false
}

function onKeydown(event: KeyboardEvent) {
  if (locked.value || isComposing(event)) return
  switch (event.key) {
    case 'ArrowDown':
    case 'ArrowUp':
      // Over several lines the arrows move the caret until the list is open.
      if (props.multiline && !open.value) return
      event.preventDefault()
      if (!open.value) {
        wanted.value = true
        ensureFetched()
        return
      }
      move(event.key === 'ArrowDown' ? 1 : -1)
      return
    case 'Enter':
      // Without a highlighted suggestion Enter is left to the form.
      if (open.value && active.value >= 0) {
        event.preventDefault()
        choose(suggestions.value[active.value])
      }
      return
    case 'Escape':
      if (open.value) {
        event.preventDefault()
        wanted.value = false
      }
      return
    case 'Tab':
      wanted.value = false
  }
}

/** The label split around the matches of the text. */
const parts = (option: AutocompleteOption) =>
  splitHighlight(labelOf(option), props.highlight ? model.value : '')

const inputAttrs = computed(() => ({
  role: 'combobox',
  autocomplete: 'off',
  'aria-autocomplete': 'list' as const,
  'aria-haspopup': 'listbox' as const,
  'aria-expanded': open.value,
  'aria-controls': rendered.value ? listboxId : undefined,
  'aria-activedescendant': open.value && active.value >= 0 ? optionId(active.value) : undefined,
}))

defineExpose<AutocompleteExpose>({
  focus: () => inputRef.value?.focus(),
  blur: () => inputRef.value?.blur(),
  invalidate,
  refresh,
})
</script>

<template>
  <OnlyChild ref="triggerRef" inherit-scope>
    <DouTextarea
      v-if="autosize"
      ref="input"
      v-model="model"
      v-bind="{ ...$attrs, ...inputAttrs }"
      :class="[ns.b(), ns.is('multiline')]"
      :size="size"
      :disabled="disabled"
      :readonly="readonly"
      :invalid="invalid"
      :placeholder="placeholder"
      :autosize="autosize"
      @input="onInput"
      @focus="onFocus"
      @blur="onBlur"
      @keydown="onKeydown"
    />
    <DouInput
      v-else
      ref="input"
      v-model="model"
      v-bind="{ ...$attrs, ...inputAttrs }"
      :class="ns.b()"
      :size="size"
      :disabled="disabled"
      :readonly="readonly"
      :invalid="invalid"
      :clearable="clearable"
      :placeholder="placeholder"
      @input="onInput"
      @focus="onFocus"
      @blur="onBlur"
      @keydown="onKeydown"
      @clear="onInput"
    >
      <template v-if="slots.prefix" #prefix><slot name="prefix" /></template>
    </DouInput>
  </OnlyChild>
  <Teleport v-if="rendered" :to="teleportTarget.to" :disabled="teleportTarget.disabled">
    <Transition appear name="dou-floating">
      <div
        v-show="open"
        ref="panelRef"
        :class="[ns.e('menu'), 'dou-floating']"
        :style="panelStyle"
        :data-placement="placement"
        :data-dou-theme="theme"
        @mousedown.prevent
        @scroll="onMenuScroll"
      >
        <ul :id="listboxId" role="listbox" :class="ns.e('list')" :aria-busy="loading || undefined">
          <li v-if="view.before" role="presentation" :style="{ height: `${view.before}px` }" />
          <li
            v-for="(option, offset) in view.rows"
            :id="optionId(view.from + offset)"
            :key="option.value"
            role="option"
            :aria-selected="view.from + offset === active"
            :aria-setsize="isVirtual ? suggestions.length : undefined"
            :aria-posinset="isVirtual ? view.from + offset + 1 : undefined"
            :aria-disabled="option.disabled || undefined"
            :class="[
              ns.e('option'),
              ns.is('active', view.from + offset === active),
              ns.is('disabled', !!option.disabled),
            ]"
            @click="choose(option)"
            @mousemove="!option.disabled && (active = view.from + offset)"
          >
            <slot name="option" :option="option" :query="model">
              <span :class="ns.e('label')">
                <template v-for="(part, i) in parts(option)" :key="i">
                  <mark v-if="part.match" :class="ns.e('match')">{{ part.text }}</mark>
                  <template v-else>{{ part.text }}</template>
                </template>
              </span>
              <span v-if="option.description" :class="ns.e('description')">
                {{ option.description }}
              </span>
            </slot>
          </li>
          <li v-if="view.after" role="presentation" :style="{ height: `${view.after}px` }" />
        </ul>
        <div v-if="loading && !suggestions.length" :class="ns.e('status')">
          <DouSpinner size="sm" />
          {{ t('autocomplete.loading') }}
        </div>
        <div
          v-else-if="!loading && !suggestions.length && slots.empty && (!fetch || settled)"
          :class="ns.e('status')"
        >
          <slot name="empty" />
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
