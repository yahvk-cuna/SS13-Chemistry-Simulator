# Tianguan13 / SS13 药物代谢与伤势模拟器 — Agent 工作区规则

本文件由工作区根目录自动加载，适用于本仓库下所有对话与子代理。

## 1. 先对齐方案再动手（人类主导决策）

- **方案未确认前禁止直接开写**：无论是新建功能/页面/模块还是较大范围修改，只要涉及以下任一未由用户明确指定的决策点，**必须先提出关键决策点、可选方案与权衡取舍，等待用户明确确认后再开始编写代码**：
  1. 技术栈、第三方依赖引入或构建方式变更；
  2. 模块架构拆分与核心数据模型调整；
  3. 药理模拟范围、精度粒度或简化取舍（如是否包含烧杯合成、病毒、气体吸入、某类试剂收录范围等）；
  4. 显著的 UI 布局、交互流程或视觉形态改动。
- **不要因用户使用祈使句就擅自全盘拍板**：当需求描述仍较宽泛时，先提问/汇报计划并等用户拍板，再进入编码实现。仅当细节已由用户明确指定、或属于既定方案内的小范围修补时，才直接修改代码。
- **发现不合理实现先查证再上报**：在正在工作的模块中发现不合理的地方时，先查找是否有解释其原因的注释或文档；若无说明，**立即向用户报告**，不要静默修复或忽略。

## 2. 分层读取架构文档、试剂索引与上游缓存

- **按任务先读 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**：涉及代码逻辑、架构设计、药理模拟或制定方案前，先读取 `docs/ARCHITECTURE.md`，掌握当前模块结构、12 步 Tick 主循环与系统不变量；纯文案或已明确目标文件的极小改动可按需跳过。
- **查阅内置试剂**：全局浏览全部内置试剂的靶点、OD 与机制特征时读取 [docs/REAGENT_INDEX.md](docs/REAGENT_INDEX.md)；按多特征交集筛选或获取 [src/engine/reagents.ts](src/engine/reagents.ts) 实时行号时运行 `bun run reagents -- [--trait <特征>] [--category <分类>] [关键词]`。
- **按需读取 [docs/UPSTREAM_CACHE.md](docs/UPSTREAM_CACHE.md)**：涉及药理核对、新增药物、容器/机器/器官/过敏机制、官汉译名或查询上游 `Tianguan13` 源码时，先读取 `docs/UPSTREAM_CACHE.md`，依据其中记录的精确 `.dm` / `.json` 路径定范围读取；命中缓存则不再对上游仓库做全库扫描。
  - 上游 `Tianguan13` 仓库固定位于同级目录 `../Tianguan13`；需要查阅上游源码但无法读取 `../Tianguan13`（不存在或无访问权限）时，必须明确提示用户。
- **[CHANGELOG.md](CHANGELOG.md)** 为面向用户的更新日志，启动对话无需读取。

## 3. 持续维护文档与缓存写回

在完成功能开发、Bug 修复、药理参数调整，以及**涉及本项目功能并触发了上游仓库新搜索的对话**收尾阶段，按以下分工同步更新对应文档：

1. **上游检索结果即查即缓存 → [docs/UPSTREAM_CACHE.md](docs/UPSTREAM_CACHE.md)**（与本项目相关的问答与编码均适用）：只要因本项目功能、药理或机制核对需要，且 `docs/UPSTREAM_CACHE.md` 未覆盖某主题而去上游 `Tianguan13` 仓库搜索（如 `grep` / `find` 查找 `.dm` 定义、机器、容器、配方、系统机制等），都必须在完成查阅后，**主动将新验证的仓内相对路径、关键类型/proc 符号与核心结论写入 `docs/UPSTREAM_CACHE.md`** 作为永久缓存（若用户询问的是与本项目功能无关的上游仓库问题，或当前上下文明确禁止写文件且用户未要求更新，则不更新缓存）。若依据更新后的上游提交同步参数，同步更新 `docs/UPSTREAM_CACHE.md` 中的基准 commit hash。
2. **现行结构、规则与不变量 → [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) & [docs/REAGENT_INDEX.md](docs/REAGENT_INDEX.md)**：
   - 新增、删除或重命名源码文件（或显著改动核心入口符号）时，更新 `docs/ARCHITECTURE.md` **第 1 节**（每行保持 1–2 句，只写职责与关键入口符号，不抄具体数值、全量导出列表或细粒度交互流水账）；
   - 调整体内反应、核心公式或 Tick 顺序时，更新 `docs/ARCHITECTURE.md` **第 2 节**；
   - 增删试剂或修改试剂元数据（名称、归类、靶点、代谢率、OD、纯度、逆产物或过敏/纯度集合）后，运行 `bun run docs:gen` 同步更新 `docs/REAGENT_INDEX.md`；
   - 沉淀新的架构不变量或隐含坑点时，写入 `docs/ARCHITECTURE.md` **第 4 节**；
   - 保持 `docs/ARCHITECTURE.md` 精简（软上限 **≤ 30 KB**），确保始终可单次完整读取。
3. **面向用户的变更 → [CHANGELOG.md](CHANGELOG.md)**：仅在产生**用户可见的新功能、交互/药理变化、重要修复或构建/部署变动**时，在 `CHANGELOG.md` 顶部按日期倒序追加简洁条目（按「新增 / 优化与变更 / 修复」归类，每条 1 句话描述用户侧变化，不写内部文件名、CSS 类名或验证流水账）；若核心对外功能发生重大演进，同步检查 [README.md](README.md) 功能概述以防滞后。纯内部重构或文档微调无需写入。
4. **文档卫生约束（由单测强制校验）**：
   - 不要向任何提交进仓库的文档写入文件行数、源码行号锚点（`#L...`）、测试/构建耗时、打包模块数或依赖补丁版本号等高频变动信息；
   - 文档中统一使用相对路径（上游源码使用相对 `Tianguan13` 根目录的路径），禁止写入本机用户目录绝对路径或本地文件协议链接。

## 4. 项目规范与验证要求

- **中文术语优先级**（严格遵循，路径均相对上游 `Tianguan13` 仓库根目录；优先运行 `bun run i18n -- [--fuzzy] [--all] <关键词...>` 按优先级一键查询并自动完成 `datum.json` 哈希两跳）：
  1. `tools/i18n/mt/glossary.zh-Hans.json`
  2. `strings/i18n/zh-Hans/tgui.json`、`strings/i18n/en/datum.json` + `strings/i18n/zh-Hans/datum.json`、`strings/i18n/health_scan_labels.json`
  3. TG13 中文 Wiki 常用译名（将其余别名放入 `ReagentDef.aliases` 以保持检索可达）。
- **统一包管理器与运行器**：本项目的依赖安装、脚本运行与一次性 CLI 执行统一使用 `bun` / `bunx`。
- **Web 平台 API 与 Baseline 选用原则**：
  - **允许使用 Baseline `Newly available` 及 `Widely available` 的标准化 Web 平台 API**（已在 Chrome/Edge、Firefox、Safari 三大主流引擎默认支持）；对 `Newly available` 特性，若向下兼容较老浏览器的回退逻辑简单，应顺手保留，而非假定运行环境不低于 `Newly available`；
  - **严禁在代码中出现 Google Chrome 专有 API、尚未成为 HTML/CSS/Web 标准的实验提案，或任何处于 `Limited availability` 的特性**（不采用、不为其引入 polyfill）；
  - 选用非基础 HTML/CSS/DOM/JS 新特性前，须先通过 **MDN MCP**（`get-compat` / `search`）核验具体子特性已达 Baseline `Newly available` 或 `Widely available`（若当前环境未挂载 MDN MCP，则查阅 MDN 官方文档确认）。
- **调用 `modern-web-guidance`**：直接使用 `PATH` 中的 `modern-web-guidance` 命令（如 `modern-web-guidance search "..."`、`modern-web-guidance retrieve "..."`），不要使用 `npx`；查阅时仅借鉴其交互与无障碍设计原则，最终 API 选型严格以上述 Baseline 选用原则及 MDN 兼容性核验为准。
- **删除内容不留痕**：已从项目中删除的功能、选项、工具或命令必须清理干净，不要在代码注释、规则或文档中用“禁止使用 X / 已移除 X / 原先为 X”等方式留下历史痕迹，始终只正面描述现行方案。
- **TypeScript 严格检查**：[tsconfig.json](tsconfig.json) 开启了 `strict`、`noUnusedLocals`、`noUnusedParameters`，未使用的回调参数需加 `_` 前缀。
- **修改后必跑验证**：完成代码修改后运行以下三项并确认全部通过：
  - `bun run test`（运行 `vitest run`，含文档路径、试剂索引同步与注册表一致性校验；注意使用 `bun run test` 而非 `bun test`）
  - `bun run typecheck`（`tsc --noEmit`）
  - `bun run build`（`tsc -b && vite build`）
