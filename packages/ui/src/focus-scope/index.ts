/**
 * reka-ui 的 FocusScope 直接透出，供「把 overlay 放进模态 DropdownMenu」这类场景使用。
 *
 * 关键机制：`FocusScope/stack.js` 的栈是 `createGlobalState` 单例，任何 FocusScope 挂载时
 * `add()` 都会 `pause()` 当前栈顶 —— 也就是说，**只要在面板里挂一个 FocusScope，模态菜单的
 * FocusScope 就会被暂停**，它的 document 级 focusin/focusout 处理器直接 return，
 * 不再把焦点从面板的输入框抢回菜单项（FocusScope.js 的 `focus(lastFocusedElementRef)`）。
 *
 * 面板自身不要传 `trapped` / `loop`：它只用来占栈位并 pause 上一层，不接管焦点管理。
 * 需要阻止挂载时抢焦点就用 `@mount-auto-focus.prevent`。
 */
export { FocusScope } from 'reka-ui';
