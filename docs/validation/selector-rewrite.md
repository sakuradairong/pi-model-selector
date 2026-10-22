# Selector 重构验证记录

## 范围与结果

对应 [重构方案](../plans/selector-rewrite.md)，基线提交为
`61a53cc6c6591b90d48cefb1138ec64ec9ad55fd`。旧实现已被替换，
没有保留第二套运行路径，也没有新增运行时依赖。

最终本地 `npm run check` 通过：strict 源码类型检查，以及 **74 项测试**
（包含 Node test runner 的嵌套视口场景），0 失败、0 跳过、0 取消。

没有发起真实模型推理，没有读取或修改真实 Pi 认证文件，没有提交、发布、
推送或移动 release tag。

## 精确兼容性矩阵

每格都运行完整 `npm run check`，不是仅检查导入或注册：

| Node | Pi 与伴随包 | 类型检查 | 测试 |
|---|---|---|---|
| 22.19.0 | 1.0.0 | 通过 | 74 / 74 |
| 22.19.0 | 1.3.0 | 通过 | 74 / 74 |
| 24.18.0 | 1.0.0 | 通过 | 74 / 74 |
| 24.18.0 | 1.3.0 | 通过 | 74 / 74 |

Pi 1.0.0 检查了 8 个伴随包，1.3.0 检查了 7 个；所有实际安装的
`@earendil-works/*` 都必须与目标版本一致，不允许宽版本范围偷偷混入新宿主。
各个版本独立安装，不改变当前项目或已安装扩展的共享依赖。

复现命令：

```bash
npm ci
npm run check
npm run test:compat

# 不替换系统 Node，额外运行最低版本：
npm exec --yes --package=node@22.19.0 -- node scripts/check-compatibility.mjs
```

`scripts/check-compatibility.mjs` 对版本参数做精确 1.x 校验，以当前 Node
直接执行 npm 的 JS 入口，不经 shell 拼接命令。成功的临时目录自动删除，
失败目录保留。`.github/workflows/ci.yml` 已配置相同的 Node/Pi 矩阵；
这里记录的是本地结果，不声称尚未推送的远端 Actions 已执行。

### 旧版补充检查

另用原本地 Pi 0.84.2 做了只读依赖链接的补充检查，发现：

- 类型检查不通过：旧 `Input` 构造器不接受 prompt 配置。
- 视口测试不通过：旧版忽略 prompt，缺少 `Search:` 标签。

因此本次明确要求 **Pi 1.0+**，没有为 0.84.x 加入第二套输入适配层，
也不宣称兼容所有旧版或未来大版本。`"*"` peer 声明按 Pi 扩展包惯例保留，
实际最低 API 要求已写入 README。

## 已验证行为

| 验收项 | 证据 |
|---|---|
| All 范围、当前模型定位、稳定 key、provider/query 交集、空白/无结果、首尾导航与刷新去重 | `test/core.test.mjs` |
| 高度预算、详情让位、可交互最小尺寸和可视范围 | `test/layout.test.mjs` |
| 加载/切换成功与异常、false、重试、重复提交、重叠加载和迟到结果 | `test/controller.test.mjs` |
| 四个别名、快捷键、session 状态、TUI-only、异步 registry、空模型、错误和重入保护 | `test/host.test.mjs`，使用官方扩展加载器 |
| 原生 Input、配置按键、Unicode 字素、Kitty、完整/分块粘贴、控制字符清理、分页及详情 | `test/view.test.mjs` |
| 真实 ANSI 屏幕中的输入、选中行、帮助和硬件光标位置 | `test/viewport.test.mjs` |

### 视口和输入

- 视图矩阵：1/2/30/43/44/60/80/120 列 × 1/7/8/12/24/40 行。
  包含正常、搜索、无结果、错误和详情状态；每行不超列宽，总行数不超预算。
- Pi `TuiMainScreen` 和 `TuiAltScreen` 各运行
  44/60/80/120 列 × 8/12/24/40 行，共 32 个正常 overlay 场景。
  `@xterm/headless` 解析真实 ANSI 写入，并检查最终可见屏幕，
  不是从 `render()` 字符串推断浮层没有被裁切。
- 常规/全屏分别验证 80×40 → 44×12 → 80×40 的缩小/展开，
  使用中文、家庭 emoji、组合字符和长名称，选择保持不变。
- 常规/全屏分别验证 30×5 fallback 可见，方向键/确认无效，但可以退出。
- 视口测试等待 ANSI parser 的帧条件，不以固定 sleep 作为完成证据。
- 输入实际复用 Pi `Input`；焦点传递和输入行的硬件光标坐标已验证。
  这不等于已在真实桌面输入法候选窗口上手工验收。
- 短窗口的 F2 详情共享状态行，仍保留价格单位、上下文和 reasoning；
  新增用例先观察失败，再完成最小修复。

### 异步与宿主

- 浮层先于 registry refresh 完成打开；refresh 完成后才读取 available snapshot。
- 加载失败在原对话框重试，空列表不调用 `setModel()`。
- 切换状态不能修改目标、重复提交或假取消；成功后才关闭，失败保留选择。
- 关闭或 dispose 后忽略迟到 UI 回调，但不伪称底层 `setModel()` 被撤销。
- 配置警告不隐藏可用模型。多个命令/快捷键重入不会堆叠浮层。
- 测试替换的是 registry、activation、通知和 UI 宿主边界，
  不通过 mock 内部状态函数制造通过结果。

## 架构与安装决策

五个模块分别承担注册、纯状态、布局、视图和宿主流程；核心无 TUI 依赖。
继续使用 Pi 的 `Input`、键位管理、可见宽度工具和官方 overlay。

没有强行使用 `SelectList`：Pi 1.0 的 items/maxVisible 没有公开动态更新接口，
行渲染也不适合这里的多列、整行选择样式和自适应预算。
反复重建组件并维持两套筛选/选择状态反而扩大了状态面，
因此结果行保留窄职责自绘，而非复写输入协议。

README 已更新 All/provider 搜索规则、F2、分页、加载和切换语义，以及最低版本。
旧“只复制一个 index.ts”的安装方式已移除；包或完整 checkout 安装保留全部模块。

开发依赖已转为本项目自己的真实 `node_modules` 目录，不再依赖临时目录链接，
也没有修改原共享依赖目标；原共享链接另行保留备份。
`package-lock.json`、精确开发版本和兼容性脚本提供可复现入口。

## 其他检查与限制

- `npm pack --dry-run --json --ignore-scripts`：仅包含 LICENSE、README、
  package.json 和五个 `src/*.ts`；没有 node_modules、测试、凭据或临时文件。
- 主动 LSP/辅助检查已运行。清理了嵌套条件、冗余 else 和脚本 shell 启动发现。
  最后一轮无 error/warning，仅有 controller 类大小、异常 `unknown` 参数的
  两个启发式 hint；异常入口使用 `unknown` 是有意的安全边界。
- 最后一次 LSP 对 4 个文件返回 silent-on-clean 的 inconclusive，
  不能将它们描述成 LSP 已确认 clean。四格矩阵的实际 `tsc --noEmit`
  为独立、完整的源码类型检查证据。
- 尚未进行人类终端视觉验收、真实 OAuth/API Key 登录、真实模型切换、
  付费调用，或 Windows/SSH/tmux 的端到端验证；不把模拟宿主/终端结果冒充这些验收。
- 无已知阻塞重构目标的未完成实现；发布版本和远端 CI 运行不在本次授权范围内。
