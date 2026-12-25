# Textarea 多行输入

用于输入多行文本。

## 基础用法

<DocDemo src="textarea/basic" column style="max-width: 420px" />

所有未声明为 prop 的属性（`placeholder`、`name`、`maxlength`、事件监听等）都会透传给原生 `<textarea>`；`class` 与 `style` 作用于外层的表面。

## 自适应高度

`autosize` 让输入框随内容增高。可以传入 `minRows` 与 `maxRows` 限定范围，超过最大行数后出现滚动条。开启后不再允许拖拽调整大小。

<DocDemo src="textarea/autosize" column style="max-width: 420px" />

容器变宽或变窄、字号改变、字体加载完成或折叠面板重新展开时，输入框会根据换行情况调整高度，无需重新输入。支持 `field-sizing: content` 的浏览器会直接排版，其他浏览器可用实例方法 `resizeToContent()` 手动重测。

## 字数统计

设置 `showCount` 和原生 `maxlength` 后，右下角显示 `已用容量 / 上限`，与浏览器一样按 UTF-16 码元计数。一个常用汉字或一次换行占 1，`😀` 占 2。`maxlength="4"` 时输入 `😀😀` 就显示 `4 / 4`。

没有上限时只显示字数。组合表情 `👩‍💻` 算一个字；不支持 `Intl.Segmenter` 的浏览器退回按 Unicode 码点计数。[表单](./form) 的字符串 `min`、`max` 校验仍按码点计算，`👩‍💻` 算 3 个码点。

<DocDemo src="textarea/word-count" column style="max-width: 420px" />

## 尺寸与状态

<DocDemo src="textarea/size-state" column style="max-width: 420px" />

放在 [表单项](./form) 中时，多行输入会接收表单项的 `id` 与说明文字，在失焦时触发校验；出错后每次输入都会重新校验。

## API

### Props

| 名称         | 说明                                               | 类型                                                | 默认值       |
| ------------ | -------------------------------------------------- | --------------------------------------------------- | ------------ |
| `modelValue` | 绑定值，配合 `v-model`                             | `string`                                            | `''`         |
| `size`       | 尺寸，默认取表单或全局配置                         | `'sm' \| 'md' \| 'lg'`                              | `'md'`       |
| `rows`       | 不自适应时的可见行数                               | `number`                                            | `3`          |
| `autosize`   | 随内容增高，可限定最少 / 最多行数                  | `boolean \| { minRows?: number; maxRows?: number }` | `false`      |
| `resize`     | 允许拖拽调整的方向，开启 `autosize` 时固定为不允许 | `'none' \| 'vertical' \| 'horizontal' \| 'both'`    | `'vertical'` |
| `showCount`  | 显示字数统计                                       | `boolean`                                           | `false`      |
| `disabled`   | 禁用                                               | `boolean`                                           | `false`      |
| `readonly`   | 只读                                               | `boolean`                                           | `false`      |
| `invalid`    | 标记为无效                                         | `boolean`                                           | `false`      |

### Events

| 名称                | 说明   | 参数              |
| ------------------- | ------ | ----------------- |
| `update:modelValue` | 值变化 | `(value: string)` |

原生事件（`focus`、`blur`、`keydown` 等）直接监听即可，它们会落在原生 `<textarea>` 上。

### Exposes

| 名称              | 说明               | 类型                          |
| ----------------- | ------------------ | ----------------------------- |
| `textarea`        | 原生多行输入元素   | `HTMLTextAreaElement \| null` |
| `focus`           | 聚焦               | `() => void`                  |
| `blur`            | 失焦               | `() => void`                  |
| `select`          | 选中全部文字       | `() => void`                  |
| `resizeToContent` | 按当前内容重新测量 | `() => void`                  |

### CSS 变量

| 变量                          | 说明         |
| ----------------------------- | ------------ |
| `--dou-textarea-line-height`  | 行高         |
| `--dou-textarea-padding-y`    | 垂直内边距   |
| `--dou-textarea-padding-x`    | 水平内边距   |
| `--dou-textarea-bg`           | 背景色       |
| `--dou-textarea-border`       | 描边颜色     |
| `--dou-textarea-border-focus` | 聚焦描边颜色 |
| `--dou-textarea-ring`         | 聚焦光晕颜色 |
