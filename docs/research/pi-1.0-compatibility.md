# Pi 1.0 兼容性调研

## 结论

对代码快照 `61a53cc6c6591b90d48cefb1138ec64ec9ad55fd` 的检查与隔离验证表明：
**目前没有发现迁移到 Pi 1.0 必须修改的源码接口；优先补齐版本验证和兼容性说明，而不是重写选择器。**

这不是对所有 Pi 1.x 版本、终端和认证方式的完整兼容保证。已验证的版本是
`0.84.2`、精确的 `1.0.0` 和本机宿主 `1.3.0`；验证范围和未覆盖项见下文。

本次只新增这份调研文档，没有修改 `src/index.ts`、已有测试、包清单或项目依赖。
补充验证脚本及 Pi 1.0 安装均放在临时目录，没有修改全局 Pi 或真实用户配置。

## 1. 项目现状

- 包版本为 `0.1.0`，通过 `pi.extensions: ["./src/index.ts"]` 暴露扩展。
  三个 Pi 包已经使用 `@earendil-works/*` 命名空间，放在 `"*"` 范围的
  `peerDependencies` 中；不需要再次迁移包名或将它们加入运行时 `dependencies`。
  当前声明符合 Pi 1.0 的宿主依赖规范。[项目清单][project-package]、[官方包规范][packages]
- 本地 `node_modules` 实际解析到 `0.84.2`；这只是当前开发环境的安装结果，
  **不是清单将 Pi 锁定在 0.84.2**。因此，直接运行本地测试不能单独证明 Pi 1.0 兼容。
- `package.json` 只有 `test` 脚本，没有声明开发用 Pi 版本、类型检查脚本或 Node
  版本要求；README 的要求是笼统的 “pi latest version”。[项目清单][project-package]、[项目说明][project-readme]
- 现有 26 个测试覆盖组件导航、跨 provider 搜索、Kitty 输入、粘贴、Unicode
  退格和渲染等，但不调用扩展默认入口，也不使用真实模型注册表或真实
  `pi.setModel()`。[现有测试][project-tests]

## 2. API 接触面

以下接口在 Pi 1.0 的文档或发行包类型声明中仍然存在；源码也已通过该版本的
严格类型检查。

| 项目使用点 | Pi 1.0 状态 | 建议 |
|---|---|---|
| `registerCommand()`、`registerShortcut()`、`session_start` | 保留扩展注册接口。[扩展文档][extensions] | 保留四个命令别名及 `Ctrl+Shift+M` |
| `ctx.mode === "tui"` | 自定义终端组件应限定在 TUI 模式。[扩展文档][extensions] | 保留现有模式判断，不能只依据 `hasUI` |
| `await ctx.modelRegistry.refresh()` | 异步刷新后再做同步读取仍是官方契约。[注册表源码][registry] | 当前实现已经正确等待 |
| `getAvailable()`、`getProviderDisplayName()` | `ModelRegistry` 继续作为扩展使用的同步兼容接口。[注册表源码][registry] | 不需要改用内部 `ModelRuntime` |
| `Model<Api>` 与 `cost`、`contextWindow`、`reasoning` 等字段 | 当前使用方式通过 1.0 类型检查。[模型类型][model-types] | 无需重写价格或上下文展示 |
| `ctx.ui.custom((tui, theme, keybindings, done) => ...)` | 组件工厂与 `done()` 生命周期保留。[TUI 文档][tui] | 当前通过 `done()` 关闭的方式可保留 |
| `Key`、`matchesKey()`、`decodeKittyPrintable()` 及宽度工具 | 本项目使用的公开导出通过类型检查，原有键盘和渲染测试通过。[TUI 导出][tui-exports] | 无需自行替换键盘解析器 |
| `Theme`、`ThemeColor`、`theme.fg/bg/bold/inverse()` | 当前调用方式通过类型检查；官方也明确保留 `fg()`、`bg()`。[TUI 文档][tui] | 不必为 1.0 全量改为 `theme.style()` |
| `await pi.setModel(model)` | 仍返回 `Promise<boolean>`。[扩展类型][extension-types] | 保留成功、`false`、异常三种处理 |

对应代码主要位于 `src/index.ts:77–214`、`413–550`、`894–917` 和 `1203–1255`。
[项目源码][project-source]

Pi 1.0 的官方发布说明包含 image model 等能力，但没有要求这个聊天模型选择器接入
图像生成或分类流程。`ModelRegistry.getAvailable()` 仍提供聊天模型列表，不需要因为
Pi 支持更多模型类型而扩大本扩展的职责。[发布说明][release]、[注册表源码][registry]

## 3. 验证结果

运行环境：Node.js `24.18.0`，TypeScript `5.9.3`。

| Pi 版本 | 原有测试 | 源码严格类型检查 | 官方加载器 + 补充契约检查 |
|---|---|---|---|
| `0.84.2`，原本地依赖 | 26/26 通过 | 通过 | 未运行 |
| `1.0.0`，临时隔离安装 | 26/26 通过 | 通过 | 9/9 通过 |
| `1.3.0`，当前已安装宿主 | 26/26 通过 | 通过 | 9/9 通过 |

### 隔离方式

- 原项目依赖和源码保持不变；两份临时源码与项目源码逐字节比较一致。
- Pi 1.0 环境显式固定三个直接使用的 Pi 包，并通过 npm overrides 固定相关
  `@earendil-works/*` 包。用 `npm ls --all --json` 确认实际解析到的
  `pi-ai`、`pi-agent-core`、`pi-coding-agent`、`pi-tui`、`pi-codemode`、
  `pi-mcp`、`pi-telemetry` 和 `chord` 均为 `1.0.0`，避免 `^1.0.0`
  混入较新的宿主组件。
- Pi 1.3 环境只读映射当前宿主的三个 Pi 包，逐一确认版本为 `1.3.0`。
- 临时目录为 `/tmp/pi-model-selector-compat-FvIS6K/`。
  此路径是本次验证工件，不是仓库的一部分，也不保证长期保留。

### 已运行的检查命令

在各自能解析到对应 Pi 版本的环境中运行：

```bash
node --test test/selector.test.mjs

node /path/to/typescript/bin/tsc \
  --noEmit --strict --skipLibCheck \
  --target ES2022 --module NodeNext --moduleResolution NodeNext \
  --allowImportingTsExtensions src/index.ts
```

类型检查面向项目源码；`--skipLibCheck` 跳过依赖声明文件自身的内部检查，
不能解读为整个第三方依赖树都经过严格检查。

### 补充契约检查

临时脚本使用真实宿主的 `discoverAndLoadExtensions()` 加载原扩展，并使用隔离的
agent 目录。**UI、模型注册表和模型切换服务是模拟实现，不是真实交互会话或推理请求。**

在 1.0.0 和 1.3.0 中分别检查了：

1. 官方加载器成功加载，四个别名及快捷键注册正确，未注册 `/model`。
2. `session_start` 只在 TUI 模式写状态栏。
3. RPC/SDK 模式不会刷新模型或打开终端组件。
4. 四个命令均等待刷新完成后枚举模型，正确渲染并可以取消。
5. 无可用模型时提示警告，不打开对话框。
6. 快捷键能够打开同一个选择器。
7. Enter 调用宿主 `setModel()`，成功后只完成一次对话框。
8. `setModel()` 返回 `false` 时保留对话框、显示失败状态，并允许取消。
9. `setModel()` 抛出异常时显示错误，并允许取消。

脚本位于两个临时版本目录下的 `host-smoke.mjs`，运行命令为
`node --test host-smoke.mjs`。本次没有把它纳入仓库的正式测试套件。

## 4. 后续工作优先级

### P1：可复现地声明和验证兼容性

1. 增加明确的开发依赖和类型检查脚本，并设置精确的 Pi 版本测试矩阵。
   至少覆盖 `1.0.0` 与本次已验证的 `1.3.0`；若保留旧版本承诺，再加入
   `0.84.2`。开发测试版本与宿主 peer 声明应分开管理。
2. 将上述加载、注册、模式保护、刷新顺序和切换失败场景纳入正式测试。
   目前 `npm test` 仍然只执行原来的 26 个组件测试。
3. 在 README 写明经过验证的 Pi 版本、交互模式限制以及 Node 要求。
   Pi 1.0 官方要求 Node `>=22.19.0`，但本次只实测了 Node `24.18.0`；
   对最低版本的测试应另外补上。[Pi 1.0 包元数据][npm-release]
4. 保持官方推荐的宿主包 `"*"` peer 声明，不把 Pi 包移入运行时 dependencies，
   也不要因为验证了 1.0 就将运行环境锁死在 `1.0.0`。[官方包规范][packages]

### P2：交互一致性优化，不是已经确认的迁移阻断项

- **可配置按键**：`ctx.ui.custom()` 注入的 keybindings 目前以 `_kb: unknown`
  丢弃，选择、确认和取消全部使用硬编码物理按键。可以对适合复用的操作接入
  `tui.select.up/down/confirm/cancel`，保留 provider Tab 导航和过滤编辑语义。
  新旧 Esc 行为及自定义绑定需要单独回归。[项目源码][project-source]、
  [官方按键定义][keybindings]
- **IME 光标定位**：过滤行绘制了反色光标，但没有实现 `Focusable` 或放置
  `CURSOR_MARKER`。官方建议显示输入光标的组件实现这些接口；中文、日文等输入法
  候选框的位置值得真机验证。这不是本次复现的 1.0 回归。[项目源码][project-source]、
  [TUI 文档][tui]
- **短终端及全屏模式**：目前主要按宽度降级，模型窗口固定为 8 行。
  需要验证低高度、缩放和 fullscreen 场景是否被裁切，再决定是否引入高度预算。
  本次不将这些未完成的视觉验证记为已知故障。[项目源码][project-source]、
  [TUI 文档][tui]

## 5. 未覆盖范围

- 没有执行真实终端中的 `/ms` 端到端交互，也没有验证各终端的
  `Ctrl+Shift+M` 发送行为、全屏布局、主题切换或 IME 定位。
- 没有读取真实用户凭据来做模型切换、OAuth 刷新或收费推理请求。
- 没有验证 npm/git 安装、项目 trust 提示和 `/reload` 的完整用户流程。
- 没有覆盖所有 Pi 1.x 或 Node 版本。

**建议的实施边界：先做“测试矩阵 + 类型检查 + 兼容性文档”的小改动，
通过真实 TUI 验收后再发布；可配置按键、IME 和高度适配作为独立优化处理。**

## 一手资料

[release]: https://github.com/earendil-works/pi/releases/tag/v1.0.0
[npm-release]: https://registry.npmjs.org/@earendil-works/pi-coding-agent/1.0.0
[extensions]: https://github.com/earendil-works/pi/blob/v1.0.0/packages/coding-agent/docs/extensions.md
[tui]: https://github.com/earendil-works/pi/blob/v1.0.0/packages/coding-agent/docs/tui.md
[packages]: https://github.com/earendil-works/pi/blob/v1.0.0/packages/coding-agent/docs/packages.md
[keybindings]: https://github.com/earendil-works/pi/blob/v1.0.0/packages/coding-agent/docs/keybindings.md
[registry]: https://github.com/earendil-works/pi/blob/v1.0.0/packages/coding-agent/src/core/model-registry.ts
[extension-types]: https://github.com/earendil-works/pi/blob/v1.0.0/packages/coding-agent/src/core/extensions/types.ts
[model-types]: https://github.com/earendil-works/pi/blob/v1.0.0/packages/ai/src/types.ts
[tui-exports]: https://github.com/earendil-works/pi/blob/v1.0.0/packages/tui/src/index.ts
[project-source]: https://github.com/sakuradairong/pi-model-selector/blob/61a53cc6c6591b90d48cefb1138ec64ec9ad55fd/src/index.ts
[project-package]: https://github.com/sakuradairong/pi-model-selector/blob/61a53cc6c6591b90d48cefb1138ec64ec9ad55fd/package.json
[project-tests]: https://github.com/sakuradairong/pi-model-selector/blob/61a53cc6c6591b90d48cefb1138ec64ec9ad55fd/test/selector.test.mjs
[project-readme]: https://github.com/sakuradairong/pi-model-selector/blob/61a53cc6c6591b90d48cefb1138ec64ec9ad55fd/README.md
