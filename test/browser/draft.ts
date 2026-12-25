import { createApp, h, ref } from 'vue'
import { DouChatInput, DouChatMessage, DouEditable, DouInput, DouTextarea } from 'dou-ui'
import 'dou-ui/style.css'

const draft =
  '请确认本次发布的版本号和计划时间，并在发送之前核对附件、更新说明和回滚方案。最后一项：通知值班同事。'
const chat = ref(draft)
const textarea = ref(draft)
const limited = { showCount: true, maxlength: 4 }

const metrics = () => [
  h('h2', 'Textarea · 行高 22 → 32px'),
  h(DouTextarea, {
    modelValue: '第一行：确认版本\n第二行：检查附件\n第三行：通知值班同事',
    autosize: { minRows: 1, maxRows: 4 },
  }),
  h('h2', '邮箱 · 首尾空格'),
  h(DouInput, { type: 'email', modelValue: ' a@b ', showCount: true, maxlength: 5 }),
  h('h2', '多个邮箱 · 逐项去除首尾空白'),
  h(DouInput, {
    type: 'email',
    multiple: true,
    modelValue: ' a@b , \tc@d\f ',
    showCount: true,
    maxlength: 10,
  }),
  h('h2', '网址 · 首尾空白和换行'),
  h(DouInput, { type: 'url', modelValue: ' \thttps://a.\nb\r ', showCount: true, maxlength: 20 }),
]

const editors = () => [
  h('h2', 'ChatInput · 对话草稿'),
  h(DouChatInput, {
    modelValue: chat.value,
    'onUpdate:modelValue': (v: unknown) => (chat.value = String(v)),
  }),
  h('h2', 'Editable · 多行编辑'),
  h(DouEditable, { modelValue: draft, multiline: true, selectOnEdit: false }),
  h('h2', 'ChatMessage · 消息编辑'),
  h(DouChatMessage, {
    sender: 'user',
    content: draft,
    editable: true,
    actionsVisible: 'always',
    copyable: false,
  }),
  h('h2', 'Textarea · 自动高度'),
  h(DouTextarea, {
    modelValue: textarea.value,
    'onUpdate:modelValue': (v: string) => (textarea.value = v),
    autosize: { minRows: 1, maxRows: 4 },
  }),
  h('h2', 'Input · maxlength = 4'),
  h(DouInput, limited),
  h('h2', 'Textarea · maxlength = 4'),
  h(DouTextarea, { ...limited, rows: 1 }),
]

createApp({ render: location.search === '?metrics' ? metrics : editors }).mount('main')
