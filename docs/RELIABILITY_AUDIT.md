# 可靠性审计（2026-11-30）

范围：Pi 1.x 交互式选择器的模型匹配、终端布局、输入与异步生命周期。
工作分支 `main`，基线提交 `1a17a093d26ba56cf10145af773032dd7199fd2d`。
完整阅读 README、manifest、现有 docs、源码、兼容性脚本和全部测试后，
沿用公开状态转换、View、Controller、官方扩展加载器与真实 TUI 的测试接口。
没有新增第三方依赖，没有改变公开导出、扩展入口或兼容性脚本契约。

## 基线

| 命令 / 环境 | 类型检查 | 测试通过 / 总数 |
|---|---|---|
| `npm run check`，Node 24.18.0、本地 Pi 1.0.0 | 通过 | 74 / 74 |
| `npm run test:compat`，Node 24.18.0、精确 Pi 1.0.0 | 通过 | 74 / 74 |
| 同上，精确 Pi 1.3.0 | 通过 | 74 / 74 |

首次兼容性调用在安装阶段因 `/root/.npm` 只读而报 `EROFS`，未执行测试。
改用 `npm_config_cache=/tmp/pi-selector-audit-npm-cache` 后得到上述基线；
没有为了环境限制修改脚本。Pi 1.0.0 / 1.3.0 分别核验 8 / 7 个伴随包，
无混装。计数含 node:test 的嵌套场景，失败、跳过、取消均为 0。

## 已确认缺陷：逐项红灯 → 最小修复 → 绿灯

下面的命令均实际在对应修复前运行失败，修复后通过。

| 缺陷 | 最小红灯与症状 | 修复 |
|---|---|---|
| 通知绕过终端文本清理 | `host` 的 `cannot inject`、`opening errors`：通知保留 `ESC[2J`、OSC 标题、BEL、CR/LF | 将已有清理函数提到 `src/text.ts`，复用于通知出口；传给 Pi 的原模型对象不变 |
| 粘贴结束标记跨块后命令失效 | `view` 的 `paste ending`：查询正确，随后 Enter 的激活结果却为 `[]` | 保留结束标记最多 5 字符的跨块尾部，与原生 Input 的完成状态一致 |
| 粘贴越过不可交互状态触发命令 | `view` 的 `paste controls`：缩屏后粘贴 ESC 关闭浮层；加载完成后粘贴 CR 激活模型 | 在加载/切换/布局 guard 前排空粘贴；跨越冻结状态的整次粘贴丢弃，控制字符始终不作为命令 |
| 宿主移除浮层后过早允许重入 | `host` 的 `host disposal`：setModel 未完成，第二个浮层已打开（1 而非 0） | dispose 后等待已开始的实际 activation 结算，保持入口锁；不等待可安全取消的 registry 加载，不发送迟到通知 |
| 窄屏丢失取消提示 | `view` 的 `narrow help`：44 列输出止于 `…Super-escap` | 主要操作提示放不下时，取消提示改用始终有效的 `Esc Back` |
| 通知异常改变切换结果并泄漏 rejection | `controller` 的 `notification failures`：成功切换后收到 `notification sink unavailable` rejection | 单独隔离 advisory 通知异常；成功照常关闭，真实切换失败保留原错误和重试能力 |
| 高度扩展后的首帧前可盲选 | `view` 的 `height expansion`：7 → 24 行、尚未重绘，Enter 已选择第一个模型 | 输入同时受当前尺寸和最近一次实际渲染高度约束，fallback 消失前不能确认 |

复现入口（`host` / `view` / `controller` 对应同名测试文件）：

```bash
node --test --test-name-pattern='cannot inject|opening errors|host disposal' test/host.test.mjs
node --test --test-name-pattern='paste ending|paste controls|narrow help|height expansion' test/view.test.mjs
node --test --test-name-pattern='notification failures' test/controller.test.mjs
```

## 补强的边界覆盖

- 核心：空目录、单 provider、4,096 个 provider、跨 provider 同 ID、缺失当前项、
  刷新后 provider/selection/query 一致性、稳定排序且不修改输入；大小写、CJK、
  emoji、Unicode 空白及正则元字符均按既定子串语义搜索。未发现需修改 core 的缺陷。
- 输入：199 次连续导航、单可见行分页/首尾循环、Home/End 的原生编辑语义、
  Delete/Backspace、未知控制序列、全部 5 个粘贴结束标记切分点、
  加载/缩屏/切换失败间的粘贴转换、ESC/Ctrl+C 和自定义键位。
- 布局：新增 20–40 列、6–10 行、240/1000 列预算检查；枚举 0–50 个模型、
  0–18 行的可视窗口不变量。44–100 列逐列验证长 ZWJ emoji 标签不拆字素、
  后缀保留，以及长 CJK/组合字符输入与光标标记。
- 真实屏幕：Pi 常规/全屏 renderer 新增 20×6、30×8、40×10、240×10；
  保留原 32 格矩阵及缩放场景。额外 5 种尺寸 × 正常/警告/错误状态，
  用 xterm 检查每行右边框单元格、无自动换行、无 U+FFFD、选中行仍可见。
  文本包含超长 CJK、组合字符、旗帜 emoji、SGR 主题以及 CSI/OSC/DCS/C0/C1
  恶意目录数据，确认没有触发响铃或标题更改。
- 异步：官方加载器测试宿主强制 dispose 后，成功/false/rejection 三种结算都
  不允许重叠打开，不产生迟到通知，之后仍可重新打开；保留加载重叠、迟到结果、
  重试、重复确认和非 TUI 模式回归。

## 验收

本地 `npm run check`：严格类型检查通过，**104 / 104**，新增计数 30，
0 失败、0 跳过、0 取消。最终四格均运行完整类型检查与测试：

| Node | 精确 Pi 及伴随包版本 | 类型检查 | 测试通过 / 总数 |
|---|---|---|---|
| 24.18.0 | 1.0.0 | 通过 | 104 / 104 |
| 24.18.0 | 1.3.0 | 通过 | 104 / 104 |
| 22.19.0 | 1.0.0 | 通过 | 104 / 104 |
| 22.19.0 | 1.3.0 | 通过 | 104 / 104 |

`git diff --check` 通过。成功的兼容性临时目录由原脚本删除；本轮失败时保留的
三个诊断目录及临时 npm 缓存也已清理。仓库无调试日志、skip/only 用例或临时产物。
package.json、lockfile、scripts/check-compatibility.mjs 均未修改；未提交或推送。

首次扩展矩阵中，Pi 1.3.0 在两个 Node 下均暴露了新增测试夹具的问题：
将 Input 组件输出直接送入 xterm，未经过 Pi 1.3 的 fake-cursor 元数据转换，
导致输入行右边框断言失败（103/104）。改成通过真实 `TuiAltScreen` 输出 ANSI，
保留原来的边框/换行断言并检查硬件光标；未修改生产代码迎合测试。

```bash
npm run check
npm_config_cache=/tmp/pi-selector-audit-npm-cache npm run test:compat
npm_config_cache=/tmp/pi-selector-audit-npm-cache npm exec --yes --package=node@22.19.0 -- node scripts/check-compatibility.mjs
git diff --check
```

## 覆盖边界

`@xterm/headless` 6.0.0 自带 Unicode **6** 宽度表，不能把现代 emoji 的显示列宽
当作 Pi 字素宽度实现的独立正确性判据：例如 family ZWJ 在该表下被拆为多个字符，
长串会换行，单个 😀 也被当作 1 列，而 Pi 按现代终端字素规则计宽。
本次实际验证了这一差异，没有改写输入/显示内容来迎合旧模拟器，也没有把失败
改成 skip。屏幕级精确对齐断言使用两者宽度一致的 CJK、组合字符和旗帜 emoji；
复杂 ZWJ 的裁切、删除与字素完整性另有直接测试。
因此不宣称旧 Unicode 6 终端上的所有现代 emoji 都能对齐。

未进行真实用户登录、付费推理或桌面 IME/SSH/tmux 的人工视觉验收。
宿主边界替身和终端模拟测试不等于上述端到端验证。
