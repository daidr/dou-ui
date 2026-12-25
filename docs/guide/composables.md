# 组合式函数

DouUI 的组件建立在一组组合式函数上。下面这些已经导出，自己写组件时可以直接用，行为和内置组件一致。

## 一览

| 函数                                              | 用途                                                   | 说明                                                               |
| ------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------ |
| `useFloating`                                     | 让一个元素贴着另一个元素定位，空间不够时翻到另一侧     | [下文](#usefloating)                                               |
| `useLayer`                                        | 加入浮层栈，`Esc` 只关最上层，识别嵌套浮层的“点击外部” | [下文](#uselayer)                                                  |
| `useFocusTrap`                                    | 把焦点限制在一个容器里，释放后焦点回到原处             | [下文](#usefocustrap)                                              |
| `useScrollLock`                                   | 锁定页面滚动，多处同时锁定时按次数计算                 | [下文](#usescrolllock)                                             |
| `useHotkey`                                       | 绑定快捷键，支持组合键与按键序列                       | [下文](#usehotkey)                                                 |
| `useZIndex`                                       | 取一个比之前所有浮层都高的层级                         | [ConfigProvider](../components/config-provider#在自己的组件中读取) |
| `useGlobalConfig` / `useLocale`                   | 读取全局配置与语言包                                   | [ConfigProvider](../components/config-provider#在自己的组件中读取) |
| `useFormItem` / `useFormSize` / `useFormDisabled` | 让自己的控件接入表单：校验、尺寸与禁用                 | [Form](../components/form)                                         |
| `useColorMode`                                    | 读取与切换亮 / 暗 / 跟随系统                           | [ColorMode](../components/color-mode)                              |
| `useCountdown`                                    | 倒计时的剩余时间                                       | [Countdown](../components/countdown)                               |
| `useNow`                                          | 当前时间，定时更新                                     | [RelativeTime](../components/relative-time#usenow)                 |
| `useSortable`                                     | 给任意列表加上拖拽与键盘排序                           | [Sortable](../components/sortable)                                 |
| `useDialog`                                       | 在组件里调用 `confirm` / `alert` / `prompt`            | [Dialog](../components/dialog)                                     |
| `useReducedMotion` / `getMotionDuration`          | 让脚本驱动的动画遵循动效设置                           | [动效](./motion#在脚本中使用)                                      |
| `useRovingFocus`                                  | 一组控件只占一个 `Tab` 位置，用方向键在其中移动        | [Toolbar](../components/toolbar#键盘与读屏)                        |
| `useBreakpoints`                                  | 读取视口当前达到的断点                                 | [断点](./breakpoints#在脚本中使用)                                 |
| `useClipboard`                                    | 复制文本，并在复制成功后的一段时间内给出 `copied`      | [下文](#useclipboard)                                              |
| `useTextMeasure`                                  | 按当前字体测量单行文字的宽度                           | [下文](#usetextmeasure)                                            |
| `useElementSize` / `useResizeObserver`            | 读取元素尺寸，或在尺寸变化时执行回调                   | [下文](#useelementsize)                                            |
| `useIntersection`                                 | 元素是否出现在视口或滚动容器中                         | [下文](#useintersection)                                           |
| `useTeleport`                                     | 决定浮层渲染到哪里：自己的 `teleport`，否则全局配置    | [下文](#useteleport)                                               |
| `holdPointer`                                     | 触摸拖动开始后不再滚动页面，按下的元素被移除也不中断   | [下文](#holdpointer)                                               |
| `useTouchScroll`                                  | 在 iOS 触摸滚动（含惯性和回弹）期间可靠地修改滚动位置  | [下文](#usetouchscroll)                                            |
| `scrollPositionOf`                                | 读取不超出范围的滚动位置                               | [下文](#scrollpositionof)                                          |
| `createScrollLink`                                | 让几个滚动区域同步滚动，不互相拉回                     | [下文](#createscrolllink)                                          |
| `svgToPNG` / `fitPixelRatio`                      | 把 SVG 画成 PNG，超出画布上限时抛出 `RangeError`       | [下文](#svgtopng)                                                  |
| `downloadBlob`                                    | 把 `Blob` 存成下载的文件                               | [下文](#downloadblob)                                              |
| `installedAppContext`                             | 取得配置了 DouUI 的应用的上下文                        | [下文](#installedappcontext)                                       |

除 `holdPointer`、`scrollPositionOf`、`createScrollLink`、`svgToPNG`、`fitPixelRatio`、`downloadBlob`、`installedAppContext` 外，这些函数都要在 `setup` 中调用，组件卸载时自动清理监听。

## 自己写一个浮层

组合前四个函数，可以实现一个与内置浮层行为一致的面板。要像内置浮层一样跟随 `teleport` 属性与全局配置，再加上 [`useTeleport`](#useteleport)：

<DocDemo src="composables/floating" />

## useFloating

```ts
const { style, placement, update } = useFloating(reference, floating, options)
```

打开期间，`floating` 以 `position: fixed` 贴在 `reference` 旁边，页面滚动、窗口缩放以及两个元素尺寸变化时重新计算。`reference` 是返回元素的函数，也可以返回任何带 `getBoundingClientRect()` 的对象，比如指针按下的位置。

| 选项        | 说明                                 | 类型                          | 默认值  |
| ----------- | ------------------------------------ | ----------------------------- | ------- |
| `open`      | 是否在定位                           | `MaybeRefOrGetter<boolean>`   | —       |
| `placement` | 首选位置，如 `bottom-start`          | `MaybeRefOrGetter<Placement>` | —       |
| `offset`    | 与参照元素的间距                     | `MaybeRefOrGetter<number>`    | `8`     |
| `sameWidth` | 最小宽度与参照元素一致，适合下拉列表 | `MaybeRefOrGetter<boolean>`   | `false` |

返回的 `style` 绑定到浮层上；`placement` 是翻转后的实际位置，可以用来调整箭头或动画方向；`update()` 手动重新计算。

浮层的可用高度写在 `--dou-floating-available` 上，内容很长时可以用它限制 `max-height`。只需要计算、不需要监听时，用纯函数 `computePosition(reference, size, placement, options)`。

## useLayer

```ts
const layer = useLayer({ open, elements, onEscape, onOutside })
```

打开期间把浮层压入全局的浮层栈：

- `Esc` 只交给最上层的浮层，即使它选择不关闭，也不会继续传给下面的浮层。
- 在浮层里打开的浮层（比如对话框里的下拉菜单）是它的子浮层。点击子浮层不算点击父浮层的外部。

`elements` 返回属于这个浮层的元素，通常是面板和打开它的按钮。返回的 `layer.contains(node)` 判断一个节点是否在浮层或其子浮层中；`isTopLayer(layer)` 判断它是否在最上层。

## useFocusTrap

```ts
useFocusTrap(container, { active, contains, initialFocus })
```

`active` 为真时，焦点限制在 `container` 中：`Tab` 在首尾之间循环，焦点移出容器时会被移回。释放后焦点回到打开前所在的元素。

- `initialFocus`：打开后先聚焦的元素，默认取带 `autofocus` 的元素，再取第一个可聚焦元素。
- `contains`：判断节点是否算在里面。传 `layer.contains` 可以让子浮层里的元素也能获得焦点。

`getTabbable(container)` 返回容器中按 `Tab` 顺序排列的可聚焦元素。

## useScrollLock

```ts
useScrollLock(() => open.value)
```

为真时锁定页面滚动，并补上滚动条的宽度，页面不会左右跳动。多个组件同时锁定时按次数计算，全部释放后才恢复。

## useHotkey

```ts
useHotkey(hotkeys, handler, { target, enabled, allowInInput, preventDefault, sequenceTimeout })
```

按下 `hotkeys` 中的任意一个时调用 `handler(event, hotkey)`。快捷键的写法：

- 用 `+` 连接组合键，如 `mod+s`、`shift+/`，不区分大小写。`mod` 在 macOS 与 iOS 上是 <DouKbd size="sm">⌘</DouKbd>，在其他系统上是 <DouKbd size="sm">Ctrl</DouKbd>。
- 用空格分隔按键序列，如 `g i` 表示先按 G 再按 I，两步之间默认最多间隔 1 秒（`sequenceTimeout`）。
- 可以写 `esc`、`space`、`up` / `down` / `left` / `right` 等简称。

默认监听整个页面，焦点在输入框、文本域、下拉框或可编辑区域时不触发，`allowInInput` 可以取消这个限制。已经被其他处理函数调用过 `preventDefault` 的按键不会触发，例如编辑器里自己处理的快捷键。匹配后默认调用 `preventDefault`。组件卸载时自动解绑，返回的函数可以提前解绑。

<DocDemo src="composables/hotkey" />

`formatHotkey(hotkey)` 按当前平台给出每个按键的名称，例如 `mod+k` 在 macOS 上是 `[['⌘', 'K']]`；直接显示时用 [Kbd](../components/kbd#快捷键) 的 `keys` 属性即可。`matchesHotkey(event, hotkey)` 判断一次按键是否匹配某个组合键。`ariaHotkey(hotkey)` 给出 `aria-keyshortcuts` 的写法，例如 `mod+k` 在 macOS 上是 `Meta+K`，其他平台是 `Control+K`；按键序列没有对应写法，返回 `undefined`。

## useClipboard

```ts
const { copy, copied } = useClipboard({ duration: 2000 })
```

`copy(text)` 把文本写入剪贴板，优先使用异步剪贴板接口，接口不可用或被拒绝时改用隐藏的文本框复制，两种方式都失败时返回的 Promise 会被拒绝。复制成功后，`copied` 在 `duration` 毫秒内为 `true`，可以用来切换图标或文字。[CopyButton](../components/copy-button) 也是基于它实现的。

<DocDemo src="composables/clipboard" />

## useElementSize

```ts
const { width, height } = useElementSize(el, { box: 'content-box' })
```

`width`、`height` 是元素当前的尺寸（px），挂载后先测量一次，之后随尺寸变化更新。`box` 可选 `content-box`（默认，不含内边距和边框）和 `border-box`。`initial` 设置测量前以及服务端渲染时的值。

只需要在尺寸变化时做点什么，用 `useResizeObserver(target, callback)`。`target` 可以返回一个元素或一组元素，返回新的元素时会自动改为监听新元素。Sparkline、Ellipsis、Marquee 都用它们测量。

<DocDemo src="composables/element-size" />

## useTextMeasure

`useTextMeasure(target, style?)` 返回一个 `ref`，值是测量单行文字宽度的函数，单位为 CSS 像素。组件挂载前或无法使用 Canvas 时，值为 `undefined`。

```ts
const measure = useTextMeasure(el, { fontSize: 'var(--dou-font-size-sm)' })
const width = computed(() => measure.value?.(title.value))
```

`target` 是允许放入隐藏测量节点的容器元素、它的 `ref` 或返回它的函数。默认继承容器字体，可以指定 `fontSize`、`fontWeight` 和 `fontStyle`。通过容器或祖先元素的样式、类名或主题属性切换字体时，即使样本文字等宽，也会根据计算后的字体更新测量函数。字体样本尺寸变化或网页字体加载完成时也会更新。在 `computed` 中读取 `measure.value`，不要把函数单独缓存。多个同样式的标题可以共用一次调用。

## useIntersection

```ts
const { isIntersecting, ratio, entry } = useIntersection(el, {
  rootMargin: '200px 0px',
  once: true,
})
```

元素进入视口时 `isIntersecting` 为 `true`，`ratio` 是可见部分的比例。`root` 换成某个滚动容器，`rootMargin` 扩大或缩小判定范围（写法同 CSS 的 `margin`），`threshold` 设置在哪些可见比例时更新。`root`、`rootMargin`、`threshold` 都可以传 ref 或 getter，变化后会重新监听。`once` 在第一次可见后停止监听，适合只需要触发一次的场景，例如进入视口后再加载图片或数据。

<DocDemo src="composables/intersection" />

## useTeleport

```ts
const props = defineProps<{ teleport?: TeleportTarget }>()
const teleport = useTeleport(() => props.teleport)
```

```vue-html
<Teleport :to="teleport.to" :disabled="teleport.disabled">
  <div class="my-panel">...</div>
</Teleport>
```

传入组件自己的 `teleport` 属性，返回 `{ to, disabled }`。属性没有传时使用 [ConfigProvider](../components/config-provider) 的 `teleport`，两处都没有设置时渲染到 `body`。取到的值为 `false` 时 `disabled` 为 `true`，浮层留在原处渲染。组件自己传的值优先，所以单个组件可以用 `false` 留在原处，也可以在全局为 `false` 时另外指定一个目标。

## holdPointer

```ts
function onPointerdown(event: PointerEvent) {
  const hold = holdPointer(event, listEl.value)
  const move = (e: PointerEvent) => {
    if (!dragging && far(e)) {
      dragging = true
      hold.grab()
    }
  }
  const up = () => {
    hold.release()
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('pointercancel', up)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', up)
}
```

在手机上，手指按下后滑动默认会滚动页面，浏览器一旦开始滚动就会发出 `pointercancel`，拖动随之中断。`holdPointer` 要在 `pointerdown` 里调用，拖动真正开始时调用 `grab()`，此后这次触摸不再滚动页面；拖动结束或取消时调用 `release()`。在 `grab()` 之前，手指仍然可以正常滚动页面，适合先长按再拖动的列表。

有时浏览器不会发出这次触摸的 `pointerup`，例如按下的元素在拖动中被移除后，Safari 会把它发给已经不在页面上的元素。手指全部离开屏幕后，如果还没有调用 `release()`，`holdPointer` 会自己释放，并补发一个 `pointercancel`：元素还在页面上时从它发出，否则从第二个参数给出的元素发出，再调用第三个参数 `onLost`。上面的例子在 `window` 上监听 `pointercancel`，会收到补发的事件并结束拖动；不方便监听时，可以把收起拖动的代码放进 `onLost`。

触摸事件始终发往手指按下的那个元素。拖动时这个元素可能被移除，例如条目被拖进了另一个列表，或者虚拟列表滚动后不再渲染它，此后它的事件不会再冒泡到页面。`holdPointer` 会在这个元素上单独监听，并把指针捕获到第二个参数给出的元素上，所以第二个参数应当是拖动期间一直存在的元素，例如列表容器。用鼠标时它什么也不做。Sortable、Tree、Drawer 的拖动都基于它实现。

## useTouchScroll

```ts
import { useTouchScroll } from 'dou-ui'

const touch = useTouchScroll()

// 在列表前面插入了 shift 像素高的内容，让看到的内容保持不动
function onItemsPrepended(shift: number) {
  touch.shiftScroll(listEl.value!, shift)
}
```

在 iOS 上，手指按住滚动、松手后的惯性滚动与边缘回弹进行期间，直接写入 `scrollTop` 可能被 WebKit 合成器覆写或打断惯性。在列表顶部插入内容后补偿滚动位置、上方条目动态变高或向前延伸时间轴时，如果直接改写 `scrollTop`，内容就会跳走或卡停。

`useTouchScroll` 返回 `shiftScroll`、`pendingShift`、`absorbShift`、`clearShift`、`active` 和 `whenSettled`：

- `shiftScroll(el, delta, content?)` 把 `el` 的纵向滚动位置补偿 `delta` 像素。在支持原生 `scrollend` 的 iOS 设备上，已确认的触摸滑动或惯性滑行期间（非边缘回弹、物理 `scrollTop > 0.5`），正向增高会直接同步写入 `content`（默认 `el.firstElementChild`）的负 `margin-top`，保持视觉位置不动且不打断原生惯性；负向变矮、不支持原生 `scrollend` 的 WebKit 宿主与普通浏览器的补偿则直接同步生效（WebKit 下安全释放合成器滚动权后相对滚动，非 WebKit 直接 `scrollBy(..., { behavior: 'instant' })`）。
- `pendingShift(el)` 是响应式的，返回当前暂存在负 `margin-top` 中的正向偏移量（px），供虚拟列表与聊天列表计算包含未吸收偏移在内的逻辑滚动位置。
- `absorbShift(el)` 在同一个同步 JS 任务中原子还原 `margin-top` 并执行安全相对滚动补偿，释放暂存偏移；原生 `scrollend`、到达物理顶部（`scrollTop <= 0.5`）、触摸取消、无位移轻点抬起、页面切入后台以及惯性长时间静止兜底时会自动触发，显式跳转（如 `scrollTo`、`scrollToBottom`）前也可以手动调用。
- `clearShift(el)` 放弃暂存偏移并还原 `margin-top`，不调整滚动位置（适合清空列表或组件卸载时清理）。
- `active` 是只读的 ref，为 `true` 时表示有手指按在屏幕上，或者它带起的滚动还没有停；用鼠标、触控板滚动时始终是 `false`。触摸滚动停下的标准是手指离开后 150ms 内没有新的滚动事件。
- `whenSettled(callback)` 在没有触摸滚动时立即执行 `callback`，否则等滚动停下后再执行，适合不能在滚动中途做的事，例如向前延伸时间轴。同一个函数在等待期间多次传入只执行一次；要把几次调整合并成一次，就传同一个函数，并在函数里读取最新的值。每次传新的箭头函数，每个都会执行。

ChatList、VirtualList、Table、Command、甘特图和资源排期在顶部插入内容、动态测量高度或向前延伸时间轴时都基于它保持看到的内容不动。

## scrollPositionOf

```ts
import { scrollPositionOf } from 'dou-ui'

const { top, left } = scrollPositionOf(el)
```

内容在两端回弹时，iOS 和 macOS 报告的滚动位置会小于 0 或大于最大值。`scrollPositionOf(el)` 返回限制在滚动范围内的 `top`、`left`，根据滚动位置计算可见范围、触发加载时用它代替直接读取 `scrollTop`、`scrollLeft`。`left` 和浏览器的 `scrollLeft` 用同一套坐标，可以直接写回：从左到右的容器里从 0 往右增大，从右到左（`direction: rtl`）的容器里从 0 往左变成负数。`Math.abs(left)` 是离开头的距离。容器能横向滚动时，`scrollPositionOf` 会读取计算样式判断方向；已经知道方向时传第二个参数 `rtl`，可以省掉这次读取，适合在滚动事件里频繁调用的地方。

## createScrollLink

```ts
import { createScrollLink } from 'dou-ui'

const link = createScrollLink('y')
const onBodyScroll = () => link.follow(body.value!, aside.value!)
const onAsideScroll = () => link.follow(aside.value!, body.value!)
```

`createScrollLink(axis)` 让几个滚动区域保持同步，例如表格的固定列和旁边的网格。`axis` 可以是 `'x'`、`'y'` 或 `'xy'`（默认）。在 `from` 的滚动事件里调用 `follow(from, to)`，`to` 会滚动到相同的位置；这次写入引起的 `to` 的滚动事件不会再反过来同步 `from`，所以惯性滚动中的区域不会被拉回到上一帧的位置。甘特图的表格与时间轴、CodeDiff 的左右两栏都基于它同步。

## svgToPNG

```ts
import { svgToPNG } from 'dou-ui'

const blob = await svgToPNG(svg, { width: 800, height: 600, pixelRatio: 2 })
```

`svgToPNG` 把一段 SVG 文档画到画布上，返回 PNG 的 `Blob`。`width`、`height` 是图片的 CSS 尺寸，`pixelRatio` 是每个 CSS 像素对应的图片像素，默认 `2`；`background` 是先填充的底色，默认透明。SVG 里的外部图片不会加载，需要先换成 data URL。

浏览器对画布的尺寸有限制：每边 16384 像素（`CANVAS_MAX_SIDE`）；总像素数在 iPhone 和 iPad 上约 1677 万，其他设备上是 16384 × 16384，`canvasMaxArea()` 返回当前设备的值。超出时 `svgToPNG` 会自动降低 `pixelRatio`，降到 1 仍然放不下时抛出 `RangeError`，不会生成一张模糊的图。宽高或 `pixelRatio` 不是正数时也抛出 `RangeError`。SVG 无法解析时抛出的错误会说明是 SVG 没能画成图片，原始错误在 `cause` 里。

`fitPixelRatio(width, height, pixelRatio?, source?)` 只做这一步计算，返回实际使用的倍数，适合在准备耗时的绘制之前先检查一次。两个函数都可以传 `scope` 和 `hint`：`scope` 加在错误信息前面，例如 `[@dou-ui/chart]`，`hint` 接在超限的错误后面，说明可以怎么办。白板、甘特图、图表、仪表盘和电子表格的 `exportPNG()` 都基于它们实现，超出上限时的行为一致。

## downloadBlob

```ts
import { downloadBlob } from 'dou-ui'

downloadBlob(new Blob([csv], { type: 'text/csv' }), '门店.csv')
```

`downloadBlob(blob, fileName)` 让浏览器把 `blob` 下载成名为 `fileName` 的文件，30 秒后释放临时地址：部分浏览器在点击结束后才读取地址，立即释放会让下载失败或丢掉文件名。它只在调用时用到 `document`，所以可以放心地在服务端渲染的组件里引入。

## installedAppContext

```ts
import { installedAppContext } from 'dou-ui'
import { h, render } from 'vue'

const vnode = h(MyCard)
vnode.appContext = installedAppContext()
render(vnode, container)
```

`installedAppContext()` 返回配置了 DouUI 的应用的上下文，还没有时返回 `null`。用函数在组件树之外渲染组件时，把它设为 vnode 的 `appContext`，组件就能沿用应用的语言包和全局配置。`dialog()`、`toast()` 和流程图的 `renderFlowSVG` 默认都这样做。

下面几种做法都会记下应用：`app.use(DouUI)`、单独注册 `DouDialog` 或 `DouToastViewport`、`provideGlobalConfig(config, app)`（Nuxt 模块用的就是它）。在根组件 `setup` 里不传 `app` 调用 `provideGlobalConfig` 时不会记下。

一个页面里有多个应用时，记下的是最后一个。需要指定时调用 `setInstalledAppContext(app._context)`，或者在调用处单独传入应用上下文（例如 `useDialog()`、`renderFlowSVG` 的 `appContext`）。
