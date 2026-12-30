import type { Component, InjectionKey, Ref } from 'vue'

export type MenuKey = string | number
export type MenuMode = 'vertical' | 'horizontal'

export interface MenuItemOption {
  key: MenuKey
  label: string
  /**
   * A line under the label that says more about the item. It shows in an
   * expanded vertical menu and in popups; the top row of a horizontal or
   * collapsed menu keeps one line and only reads it to screen readers.
   */
  description?: string
  /** An icon component, shown before the label and alone when the menu is collapsed. */
  icon?: Component
  disabled?: boolean
  /** Render the item as a link. Without it the item is a button. */
  href?: string
  /** Turns the item into a submenu. */
  children?: MenuOption[]
}

/** A labelled section of items. */
export interface MenuGroupOption {
  type: 'group'
  label: string
  children: MenuOption[]
}

export interface MenuDividerOption {
  type: 'divider'
}

export type MenuOption = MenuItemOption | MenuGroupOption | MenuDividerOption

export interface MenuProps {
  items?: MenuOption[]
  /** The key of the current item, bound with `v-model`. */
  modelValue?: MenuKey
  /**
   * The keys of the open submenus, bound with `v-model:expanded`. Left
   * unbound, the submenus around the current item start open.
   */
  expanded?: MenuKey[]
  mode?: MenuMode
  /** Vertical only: shrink to a column of icons; submenus open to the side. */
  collapsed?: boolean
  /** Keep at most one submenu open on each level. */
  accordion?: boolean
  /**
   * When the `actions` of each item show: `hover` while the row is hovered
   * or holds the focus, and on the current item; `always` all the time.
   * Without hover (touch screens) they always show.
   */
  actionsVisible?: MenuActionsVisible
  /**
   * Reserve space across the whole item, or let a custom line in the label
   * use `--dou-menu-actions-space`. In `line` mode actions align to the bottom.
   */
  actionsReserve?: MenuActionsReserve
}

export type MenuActionsVisible = 'always' | 'hover'
export type MenuActionsReserve = 'item' | 'line'

export interface MenuEmits {
  'update:modelValue': [key: MenuKey]
  'update:expanded': [keys: MenuKey[]]
  /** An item without children was chosen. */
  select: [key: MenuKey, item: MenuItemOption]
  /**
   * An item was right-clicked, long-pressed, or got the menu key, including
   * submenus, disabled items and the items of popups. Wrap the menu in
   * `DouContextMenu` and note the item here to act on it in `select`.
   */
  itemContextmenu: [item: MenuItemOption, event: MouseEvent]
}

export interface MenuSlots {
  /** Replaces the label of each item, e.g. to add a badge. */
  label?: (props: { item: MenuItemOption; selected: boolean }) => unknown
  /** Replaces the description of each item that has one, e.g. to set part of it in bold. */
  description?: (props: { item: MenuItemOption; selected: boolean }) => unknown
  /**
   * Buttons of an item's own, e.g. to approve it, drawn over the end of
   * its row as its siblings: they take the focus with Tab, and pressing
   * them never chooses the item. Return nothing for items without any.
   * Shown in the vertical menu only, not in a collapsed one or a popup.
   */
  actions?: (props: { item: MenuItemOption; selected: boolean }) => unknown
}

export interface MenuContext {
  selected: Readonly<Ref<MenuKey | undefined>>
  isExpanded: (key: MenuKey) => boolean
  /** Whether the submenu holds the current item somewhere below it. */
  holdsSelected: (item: MenuItemOption) => boolean
  toggle: (item: MenuItemOption) => void
  /** Make the item current. Items in a popup follow their `href` from script. */
  choose: (item: MenuItemOption, fromPopup?: boolean) => void
  contextmenu: (item: MenuItemOption, event: MouseEvent) => void
  labelSlot: () => MenuSlots['label']
  descriptionSlot: () => MenuSlots['description']
  actionsSlot: () => MenuSlots['actions']
  subId: (key: MenuKey) => string
}

export const menuKey: InjectionKey<MenuContext> = Symbol('DouMenu')

export const isGroup = (option: MenuOption): option is MenuGroupOption =>
  'type' in option && option.type === 'group'
export const isDivider = (option: MenuOption): option is MenuDividerOption =>
  'type' in option && option.type === 'divider'
export const isItem = (option: MenuOption): option is MenuItemOption => !('type' in option)

/** The chain of submenu keys from the top down to `key`, or `undefined` when it is not there. */
export function pathTo(options: MenuOption[], key: MenuKey): MenuKey[] | undefined {
  for (const option of options) {
    if (isDivider(option)) continue
    if (isGroup(option)) {
      const found = pathTo(option.children, key)
      if (found) return found
      continue
    }
    if (option.key === key) return []
    if (option.children) {
      const found = pathTo(option.children, key)
      if (found) return [option.key, ...found]
    }
  }
  return undefined
}

export type FlatRow = { kind: 'item'; item: MenuItemOption } | { kind: 'divider' }
export type FlatEntry =
  | FlatRow
  | {
      kind: 'group'
      label: string
      /** The submenu the group came from; a plain group has none. */
      item?: MenuItemOption
      rows: FlatRow[]
    }

/**
 * Lay a submenu out as one list for a popup: groups and deeper submenus
 * become titled groups, one level deep. On every level the loose items
 * come first, in order, and the groups after them, so every item sits
 * under the heading it belongs to, or under none.
 */
export function flatten(options: MenuOption[]): FlatEntry[] {
  const entries: FlatEntry[] = []
  for (const option of options) {
    if (isDivider(option)) entries.push({ kind: 'divider' })
    else if (isGroup(option) || option.children?.length) {
      const inner = flatten(option.children!)
      const rows = inner.filter((entry): entry is FlatRow => entry.kind !== 'group')
      // a group that only holds deeper ones gets no heading of its own
      if (rows.length)
        entries.push({
          kind: 'group',
          label: option.label,
          ...(!isGroup(option) && { item: option }),
          rows,
        })
      entries.push(...inner.filter((entry) => entry.kind === 'group'))
    } else entries.push({ kind: 'item', item: option })
  }
  // loose items first at every level, the root of the popup too: one after a group would look like it is in it
  const rows = trimDividers(entries.filter((entry): entry is FlatRow => entry.kind !== 'group'))
  return [...rows, ...entries.filter((entry) => entry.kind === 'group')]
}

/** Without separators at the ends or two in a row, which moving groups out can leave. */
function trimDividers(rows: FlatRow[]): FlatRow[] {
  return rows.filter(
    (row, index) =>
      row.kind !== 'divider' ||
      (index > 0 && index < rows.length - 1 && rows[index + 1]!.kind !== 'divider'),
  )
}
