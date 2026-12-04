# 发布流程

只有 `@viz-annotate/canvas-engine` 与 `@viz-annotate/canvas-vue` 对外发布，其余包是
`private: true`。`.changeset/config.json` 的 `ignore` 另外列了三个纯内部的 app 包。

## 一条 changeset 只能写可发布的包

changesets 把 `private` 包算作 ignored 包，一个文件里同时出现 ignored 包与可发布包时
`changeset version` 直接报错：

```text
Error: Found mixed changeset xxx
Found ignored packages: @viz-annotate/ui
Found not ignored packages: @viz-annotate/canvas-engine
```

所以 `@viz-annotate/ui`、`types`、`utils`、`composables`、`i18n` 这些内部包**不要写进
changeset 的头部**。它们的变更记到 `apps/engine-docs/changelog.md` 里，那边有对应的
分节；只写内部包变更的 changeset 就算不报错也不产出任何发布说明。

## 必须用 pnpm 发布

`package.json` 的 `publishConfig` 里覆盖 `main` / `module` / `types` / `exports`，把开发期
指向 `src`、发布产物指向 `dist`。这组覆盖只有 pnpm 认：`npm pack` 出来的包 `main` 仍是
`./src/index.ts`，而 `files` 不含 `src`，装完直接 `ERR_MODULE_NOT_FOUND`。根脚本
`ci:publish` 用的是 `pnpm -r publish`，手动发布也照它来。

## 版本号

首次发布定为 1.0.0，发布前挂着的 changeset 全部并进 `CHANGELOG.md` 的 1.0.0 一节，
不留 1.1.0 之类的前置版本。1.0.0 之后的改动才按 patch / minor / major 递增。
