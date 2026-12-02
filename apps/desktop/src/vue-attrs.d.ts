export {};

/**
 * 组件上的 `data-*` 标记属性。
 *
 * reka-ui 的原语（`Primitive`、各 `*Root`）只声明 `as` / `asChild`，`data-slot`
 * 这类标记属性由 attr 透传到渲染出的元素上。开 `strictTemplates` 后它们会被当成
 * 「未知 prop」报错，运行时可用，也无法补进 reka 的类型面。
 *
 * Vue 的 `ComponentCustomProps` 是所有组件 props 类型都会合并进去的扩展点，
 * 在这里放行 `data-*` 是准确的：这类属性本来就对任意组件合法。
 *
 * 必须逐个列出来：模板字面量索引签名（`[key: \`data-${string}\`]`）虽然语法合法，
 * 但对组件的多余属性检查不生效，实测照旧报错。
 *
 * 顶层有 `export {}`，`declare module` 才是合并而不是替换。缺了它就是全局环境
 * 声明，会把 `vue` 的类型面整个抹掉，tauri.d.ts 同理。
 */
declare module 'vue' {
  interface ComponentCustomProps {
    // 模板里写 kebab-case
    'data-slot'?: unknown;
    'data-variant'?: unknown;
    'data-size'?: unknown;
    'data-layout'?: unknown;
    'data-state'?: unknown;
    'data-inset'?: unknown;
    'data-icon'?: unknown;
    'data-position'?: unknown;
    'data-filename'?: unknown;
    'data-card-id'?: unknown;
    'data-tauri-drag-region'?: unknown;
    // 同一批属性的 camelCase 形态（动态绑定时 vue-tsc 按这个名字报）
    dataSlot?: unknown;
    dataVariant?: unknown;
    dataSize?: unknown;
    dataLayout?: unknown;
    dataState?: unknown;
    dataInset?: unknown;
    dataIcon?: unknown;
    dataPosition?: unknown;
  }
}
