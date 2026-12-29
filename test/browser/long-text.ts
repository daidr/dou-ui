import { createApp, h, ref } from 'vue'
import {
  DouAlert,
  DouBanner,
  DouButton,
  DouCard,
  DouChatConfirm,
  DouChatMessage,
  DouChatPlan,
  DouChatQuestion,
  DouDialog,
  DouDrawer,
  DouEmpty,
  DouForm,
  DouFormItem,
  DouInfiniteScroll,
  DouInput,
  DouResult,
  dialog,
} from 'dou-ui'
import 'dou-ui/style.css'

const params = new URLSearchParams(location.search)
const scene = params.get('scene')
const name = 'ProductionCustomerRecordsArchive20261226_0021'
const file = `${name}_prod.zip`
const error = `ERR_${name}_NOT_FOUND`
const request = { title: '确认删除文件？', description: file, tone: 'danger' as const }
const options = [1, 2].map((value) => ({ value, label: `${name}_v${value}`, description: file }))
const question = { title: '选择要恢复的版本', options }
const plan = { title: name, items: [{ label: file, description: error }] }
const action = () => h(DouButton, { size: 'sm' }, () => '重试')
const input = () => h(DouInput, { modelValue: 'archive' })

const answered = ref<string | number>()

createApp({
  setup() {
    const open = ref(true)
    if (scene === 'wide' || scene === 'infinite') {
      const title = '文件列表'
      const cell = (label: string) => (params.has('plain') ? label : [h(DouButton, () => label)])
      const table = () =>
        h('table', { style: { minWidth: '640px', height: '120px' } }, [
          h('tbody', [
            h('tr', [
              h('td', cell('首列')),
              h('td', file),
              h('td', { style: { textAlign: 'right' } }, cell('末列')),
            ]),
          ]),
        ])
      const count = ref(20)
      const load = () => {
        count.value += 20
      }
      const list = () =>
        h(DouInfiniteScroll, { load }, () =>
          Array.from({ length: count.value }, (_, i) =>
            h('div', { style: { lineHeight: '40px' } }, `文件 ${i + 1}`),
          ),
        )
      const content = scene === 'wide' ? table : list
      const dialogProps = { title, width: 720, bodyPadding: 'none' as const }
      if (params.has('prompt') || params.has('alert')) {
        void dialog[params.has('prompt') ? 'prompt' : 'alert']({ ...dialogProps, content })
        return () => null
      }
      return () =>
        h(DouDialog, { ...dialogProps, open: true, fullscreen: params.has('fullscreen') }, content)
    }
    if (scene === 'message')
      return () =>
        h(DouChatMessage, {
          parts: [
            { type: 'confirm', ...request, detail: `cat ${file}\n`.repeat(20) },
            { type: 'question', ...question },
            { type: 'plan', ...plan },
          ],
        })
    if (scene === 'feedback')
      return () => [
        h(
          DouAlert,
          { title: '上传失败', closable: true, tone: 'danger' },
          { default: () => error, action },
        ),
        h(DouBanner, { title: '下载失败', closable: true }, { default: () => error, action }),
        h(DouCard, { title: file, description: error }, { extra: action, default: () => file }),
        h(DouForm, { layout: 'horizontal' }, () => [
          h(DouFormItem, { label: name, error }, input),
          h(DouFormItem, { label: '文件名', help: file }, input),
          h(DouFormItem, { label: name, labelWidth: 90, help: error }, input),
        ]),
        h(DouEmpty, { title: file, description: error }, action),
        h(DouResult, { title: file, description: error }, { default: action, extra: () => file }),
        h(DouFormItem, { label: name, error }, input),
        h(DouFormItem, { label: '文件名', help: file }, input),
        h(DouForm, { layout: 'horizontal', labelWidth: 110, style: { whiteSpace: 'nowrap' } }, () =>
          h(DouFormItem, { label: name, required: true }, input),
        ),
        h(DouForm, { layout: 'inline' }, () => h(DouFormItem, { label: '文件名' }, input)),
      ]
    const title = params.has('long') ? file.repeat(12) : file
    const bodyPadding = params.has('flush') ? 'none' : 'default'
    if (scene === 'confirm' || scene === 'alert' || scene === 'prompt') {
      void dialog[scene]({ title, content: error, tone: 'danger', bodyPadding })
      return () => null
    }
    const props = () => ({
      open: open.value,
      'onUpdate:open': (value: boolean) => (open.value = value),
    })
    const slots = {
      default: () => h('div', params.has('long') ? error.repeat(8) : error),
      footer: params.has('long')
        ? () =>
            ['保存到本地', '重新下载文件', '查看详情', '取消', '重试'].map((text) =>
              h(DouButton, { size: 'sm' }, () => text),
            )
        : action,
    }
    if (scene === 'dialog')
      return () => h(DouDialog, { ...props(), title, fullscreenable: true, bodyPadding }, slots)
    if (scene === 'drawer')
      return () => h(DouDrawer, props(), { ...slots, title: () => h('strong', title) })
    return () => [
      h(DouChatConfirm, request, () => h('pre', `rm ${file}`)),
      h(DouChatQuestion, {
        ...question,
        answer: answered.value,
        status: answered.value ? 'answered' : 'waiting',
        onSelect: (value) => (answered.value = value),
      }),
      h(DouChatPlan, plan),
    ]
  },
}).mount('#app')
