# 天关13（Tianguan13 / SS13）药物代谢与伤势模拟器 — 架构与仿真规约（ARCHITECTURE）

> 面向开发者与 AI 对话的轻量项目架构参考，仅描述**当前现行模块结构、仿真公式、工具入口与关键不变量**。

---

## 1. 技术栈与项目结构

- **技术栈**：Bun + React 19 + TypeScript + Vite + Vitest + `@dnd-kit/core` + `lucide-react` + 原生 SVG 图表与 CSS 变量样式表
- **常用命令**：`bun run dev`（开发服务器）、`bun run preview`（预览 `dist/`）、`bun run reagents`（按特征/关键词查试剂及实时行号）、`bun run i18n`（按优先级查上游 `../Tianguan13` 官汉词库）、`bun run docs:gen`（更新试剂速查索引）、`bun run baseline:diff` / `baseline:update`（全量烟雾与交互基线比对/显式刷新）、`bun run upstream:audit` / `upstream:stamp`（上游 `.dm` 对账任务包与逐药/全局基线打标）

### 1.1 应用入口、脚本与部署配置

| 文件 | 职责 |
| :--- | :--- |
| [flake.nix](../flake.nix) / [flake.lock](../flake.lock) / [bun.nix](../bun.nix) | Nix Flake 定义（`packages.default`、`devShells.default`、`nixosModules.default` Nginx 模块）及 `bun2nix` 离线依赖锁定 |
| [scripts/cli-utils.ts](../scripts/cli-utils.ts) | 脚本共享基础设施：仓内/上游路径常量、JSON 读写、列表参数解析与上游 i18n 目录加载 |
| [scripts/reagent-index.ts](../scripts/reagent-index.ts) / [scripts/reagent-index-lib.ts](../scripts/reagent-index-lib.ts) | 双模式试剂索引脚本：CLI 按 `getReagentTraits` / 关键词过滤并输出 `reagents.ts` 实时行号，或 `--write` 生成 [REAGENT_INDEX.md](REAGENT_INDEX.md) |
| [scripts/lookup-i18n.ts](../scripts/lookup-i18n.ts) / [scripts/lookup-i18n-lib.ts](../scripts/lookup-i18n-lib.ts) | 上游官汉词库查询脚本：按优先级检索 `glossary`（含 `note`）、`tgui`、`en+zh-Hans/datum` 两跳哈希与 `health_scan_labels`（`--all` 扩展至 `obj`/`mob`/`type_vars`） |
| [scripts/baseline-lib.ts](../scripts/baseline-lib.ts) / [scripts/baseline-diff.ts](../scripts/baseline-diff.ts) | 全量单药 5 工况烟雾基线与 6 交互黄金场景的指纹生成、聚类/离群 Diff、`E vs A` 集合交叉校验与显式范围刷新 CLI |
| [scripts/upstream-dm-parser.ts](../scripts/upstream-dm-parser.ts) / [scripts/upstream-audit-lib.ts](../scripts/upstream-audit-lib.ts) / [scripts/upstream-audit.ts](../scripts/upstream-audit.ts) / [scripts/upstream-stamp.ts](../scripts/upstream-stamp.ts) / [scripts/upstream-manifest.json](../scripts/upstream-manifest.json) | 轻量上游 `.dm` 解析器（继承链、基础宏、`modular_*` 覆写、折叠 `LANG()` 的 `proc` 指纹）、P0–P4 AI 任务包审计与逐药/全局基线打标 |
| [.agents/skills/upstream-sync/SKILL.md](../.agents/skills/upstream-sync/SKILL.md) | 面向 AI 的上游药品同步工作区 Skill：规定暂停确认时机、分批更新、模拟结果比对与收尾前确认清单 |
| [src/App.tsx](../src/App.tsx) / [src/hooks/](../src/hooks/) / [src/utils/browser.ts](../src/utils/browser.ts) | 工作台总装配与状态 Hooks（`useScenarioSync`、`usePlayback`、`useToast`、`useActiveDoseGroup`、`useMediaQuery`）及剪贴板/下载/IME/focus-visible 浏览器辅助 |
| [src/styles/index.css](../src/styles/index.css) / [src/styles/tokens.css](../src/styles/tokens.css) / [src/styles/shared.css](../src/styles/shared.css) / [src/styles/metabolism.css](../src/styles/metabolism.css) | 暗色医疗 HUD 样式两层聚合入口：`tokens.css`（主题变量与基础重置）、`shared.css`（`shared/` 下通用控件、图表与浮层弹窗）、`metabolism.css`（`metabolism/` 下三栏/双栏/单列布局、患者、给药、结果与图鉴样式） |

### 1.2 核心仿真引擎（`src/engine/`）

| 文件 | 核心入口与职责 |
| :--- | :--- |
| [src/engine/constants.ts](../src/engine/constants.ts) | 仿真时间/时长常量、容器容量与剂量边界（`DOSE_BOUNDS`、`GROUP_ID_*`）、生理/血量/体温阈值、`MOB_STAT_ZH`、`LIVER_PRESETS` 与数值/温控工具函数 |
| [src/engine/types.ts](../src/engine/types.ts) | 全部引擎数据结构与状态类型（`PatientConfig`、`DoseEvent`、`ReagentDef`、`SimContext`、`SimResult`、`SimScenario` 等） |
| [src/engine/rng.ts](../src/engine/rng.ts) | `createRng`（Mulberry32 确定性伪随机）、`sptProbRate`（BYOND `SPT_PROB_RATE`：`1 - (1 - p)^dt`）与双模式器官随机分布 `damageRandomOrgan` |
| [src/engine/reactions.ts](../src/engine/reactions.ts) | `runInBodyReactions`：彭斯莱特禁忌爆炸清血、代谢/抑制因子与营养物转肽、可卡因与游离碱可卡因合并等体内即时反应 |
| [src/engine/reagents.ts](../src/engine/reagents.ts) / [src/engine/reagentMeta.ts](../src/engine/reagentMeta.ts) | 全部内置试剂定义、同族工厂与药理辅助（`REAGENT_LIST`、`REAGENTS`）；`reagentMeta.ts` 集中维护归类标签、纯度/过敏集合、特征派生（`getReagentTraits`）、有效 OD、纯度状态倍率与缓释峰值估算（`computeEffectiveOD`、`computePurityEffectInfo`、`estimateSlowReleasePeak`）并由 `reagents.ts` 重导出 |
| [src/engine/simulator.ts](../src/engine/simulator.ts) / [src/engine/sim/](../src/engine/sim/) | `runSimulation`（12 步 Tick 主循环与容器/代谢核心）与 `sim/` 内部步骤模块（`state`、`acidClothing`、`delivery`、`allergy`、`vitals`、`autoStop`） |
| [src/engine/patientDefaults.ts](../src/engine/patientDefaults.ts) / [src/engine/reagentShareOrder.ts](../src/engine/reagentShareOrder.ts) | 患者/空白场景构造与深拷贝工具，以及仅追加冻结的 URL 共享试剂索引表 `REAGENT_SHARE_ORDER`（均由 `scenarioShare.ts` 重导出） |
| [src/engine/scenarioShare.ts](../src/engine/scenarioShare.ts) | URL Hash（`#s=`）v3 紧凑二进制 Base64URL 编解码（向下兼容 v1/v2，字段表驱动患者掩码编解码） |
| [src/engine/scenarioStorage.ts](../src/engine/scenarioStorage.ts) | 当前场景 `localStorage` 自动持久化（`SCENARIO_STORAGE_KEY`，复用 `scenarioShare` 编解码与全量容错） |
| [src/engine/regimenStorage.ts](../src/engine/regimenStorage.ts) / [src/engine/regimenRecipe.ts](../src/engine/regimenRecipe.ts) / [src/engine/regimenWarnings.ts](../src/engine/regimenWarnings.ts) | 给药方案存档（`SAVED_REGIMENS_STORAGE_KEY`）、JSON 导入导出、全分组/组号归一化与容器元数据；`regimenRecipe.ts` 负责 1:1 纯文本菜谱导出与禁忌判定；`regimenWarnings.ts` 负责容器汇总与起跑前配伍/过敏/容量预警 |
| [src/engine/doseDnd.ts](../src/engine/doseDnd.ts) | 全分组拖拽排序、跨组移动、拆出新组、叠放合并与批量合并/拆分的纯状态变换 |
| [src/engine/__tests__/simulator.test.ts](../src/engine/__tests__/simulator.test.ts) | 核心药理、体内反应、复活解焦尸、过敏、生理步长、自动时长与投递途径回归测试 |
| [src/engine/__tests__/scenarioStorage.test.ts](../src/engine/__tests__/scenarioStorage.test.ts) | 场景持久化、URL Hash 同步与 v1/v2/v3 二进制编解码测试 |
| [src/engine/__tests__/regimenStorage.test.ts](../src/engine/__tests__/regimenStorage.test.ts) | 给药方案存档、JSON 多形态导入导出、剂量归一化与纯文本菜谱导出测试 |
| [src/engine/__tests__/doseDnd.test.ts](../src/engine/__tests__/doseDnd.test.ts) | 全分组拖拽与批量合并/拆分纯逻辑测试 |
| [src/engine/__tests__/docsSync.test.ts](../src/engine/__tests__/docsSync.test.ts) | 文档路径与卫生校验（禁绝对路径/源码行号锚点）、`REAGENT_INDEX.md` 同步、`REAGENT_SHARE_ORDER` 精确冻结锁、三处上游基线 commit 一致性与清单 1:1 校验 |
| [src/engine/__tests__/reagentContracts.test.ts](../src/engine/__tests__/reagentContracts.test.ts) | 全量试剂元数据/靶点/过敏分类与集合闭环、5 工况与 `exposeMob` 途径数值安全烟雾矩阵及双模式 RNG 契约（禁裸 `Math.random()`、固定种子复现、定点期望收敛） |
| [src/engine/__tests__/baselineDiff.test.ts](../src/engine/__tests__/baselineDiff.test.ts) | 全量单药 5 工况烟雾基线与 6 交互黄金场景防回归守卫（`fixtures/reagent-smoke.snapshot.json`、`fixtures/golden-interactions.snapshot.json`） |
| [src/engine/__tests__/upstreamTools.test.ts](../src/engine/__tests__/upstreamTools.test.ts) | 离线验证 `.dm` 解析、折叠 `LANG()` 的 `proc` 哈希、过敏黑名单解析、i18n 检索优先级、上游声明字段审计与报告格式化、基线聚类/离群 Diff 与 `E vs A` 交叉校验 |

### 1.3 前端界面组件（`src/components/`）

| 文件 | 职责 |
| :--- | :--- |
| [src/components/NumericInput.tsx](../src/components/NumericInput.tsx) / [src/components/ui/](../src/components/ui/) / [src/components/uiMeta.ts](../src/components/uiMeta.ts) | 通用受控数字输入、共享 UI 基元（`ModalDialog`、`CollapsibleSection`、`SliderNumericRow`）与前端展示元数据（器官/五维伤势/特性译名/状态着色） |
| [src/components/HeaderBar.tsx](../src/components/HeaderBar.tsx) | 顶部栏（自动/固定时长、期望/随机模式与种子、基准对比、分享/导入、重置、图鉴与关于入口） |
| [src/components/PatientPanel.tsx](../src/components/PatientPanel.tsx) / [src/components/patient/](../src/components/patient/) | 可折叠患者初始状态面板：五维伤害与快捷填充、器官损伤与肝脏型号、血量/出血/伤口、体温/环境，以及拆分的穿衣酸蚀（`ClothingProtectionSection`）与过敏配置（`AllergySection`） |
| [src/components/RegimenPanel.tsx](../src/components/RegimenPanel.tsx) / [src/components/regimen/](../src/components/regimen/) | 全分组给药工作区主编排（含拖拽浮层与药品详情卡）与子模块（`SavedRegimensDrawer`、`RecipeExportDrawer`、`DoseGroupCard`、`DoseMemberEditor`、`useRegimenDnd`、`useReagentPopovers`） |
| [src/components/RegimenDndPrimitives.tsx](../src/components/RegimenDndPrimitives.tsx) | `@dnd-kit/core` 仅手柄触发的分组/成员拖拽与拆出放置封装 |
| [src/components/ReagentFloat.tsx](../src/components/ReagentFloat.tsx) | 药品详情浮层（悬停提示与点击固定多浮窗共用）：跟随锚点定位、视口/滚动列边界夹取与离开视口自动收起 |
| [src/components/ScenarioShareModal.tsx](../src/components/ScenarioShareModal.tsx) | 场景 `#s=` 分享链接预览复制与链接/编码粘贴导入弹窗 |
| [src/components/SummaryStrip.tsx](../src/components/SummaryStrip.tsx) | KPI 汇总卡：终末 HP/状态（含基准差值）、状态累计耗时、四维净治疗量、峰值器官损伤、药理风险警报 |
| [src/components/TimelineCharts.tsx](../src/components/TimelineCharts.tsx) / [src/components/charts/](../src/components/charts/) | 原生 SVG 多图联动看板（含时间轴回放条、宽屏独立四图、中窄屏按需挂载单 Tab），共享 `ChartSvgFrame` 与四张独立图表组件（`HealthDamageChart`、`ReagentConcentrationChart`、`OrganDamageChart`、`VitalsChart`） |
| [src/components/TickInspector.tsx](../src/components/TickInspector.tsx) | 选中 Tick 生理切片检视：HP、血量/体温/伤口、器官进度条、生理特性、过敏状态与血/胃/缓释余量 |
| [src/components/EventLog.tsx](../src/components/EventLog.tsx) | 分类筛选事件日志：当前时刻统一外框分组、未发生事件降暗、切 Tick 自动滚动与点击跳转（支持右栏与嵌入 Tab） |
| [src/components/ResultJumpButton.tsx](../src/components/ResultJumpButton.tsx) | 窄屏结果区离开视口时在右下角显示的「查看结果 · HP · 状态」悬浮跳转按钮 |
| [src/components/HandbookModal.tsx](../src/components/HandbookModal.tsx) | 统一药品图鉴与选药库弹窗：检索、互斥大类分栏（医疗药物/毒品/毒素/逆产物/辅助底物）、机制安全+作用特征多选交集筛选、定向添加目标徽章、过敏标记、逆产物直跳与排序 |
| [src/components/AboutModal.tsx](../src/components/AboutModal.tsx) | 顶栏「关于」弹窗：功能说明、上游来源、当前同步上游基线版本（`UPSTREAM_BASELINE`）、仓库链接与 AGPL-3.0 说明 |
| [src/components/TooltipHost.tsx](../src/components/TooltipHost.tsx) | 全站单实例事件委托 Tooltip 宿主：基于 `popover="manual"` 与 CSS Anchor Positioning（含旧版浏览器同步坐标降级），统一接管 `[data-tooltip]` / `[data-tooltip-title]` 悬停与键盘聚焦提示 |
| [src/components/useModalA11y.ts](../src/components/useModalA11y.ts) | 弹窗无障碍公共 Hook：焦点陷阱、初始聚焦与归还、`Esc` 关闭、滚动锁、防误触遮罩关闭 |

---

## 2. 仿真引擎关键规则与公式速查

### 2.1 12 步 Tick 主循环（`dt = 2s`，见 [simulator.ts](../src/engine/simulator.ts) `runSimulation`）

> **自动时长模式**（`durationSeconds <= 0`）：在所有计划给药、贴片/静滴、胃吸收、血药代谢及奇异试剂复活倒计时均结束，且进入确定性生理稳态（`STABLE`、无肝/心/肺代偿衰竭、无缺氧/失血/着火/辐射/耐力残留且核心温安全）或死亡（`DEAD`）后，保留 `10s`（`AUTO_TAIL_TICKS = 5`）平线缓冲并满足最低 `30s` 自动停止（达 `1800s` 以 `'max_cap'` 截断）；刻意忽略器官 `0.1/t` 极慢自愈与末端自然造血。固定时长支持 `10–1800s`。

1. **计划给药投递**：`startTime <= time` 时按途径入体（同 `groupId` 的复合贴片合入单条目共享 `0.75u/t`；同 `groupId` 的合装静滴合入单条目按 `ivRate` 共享泵速；`INJECT / INGEST / TOUCH / VAPOR` 即时投递，`INGEST` 入胃，接触/蒸气按防护率折算）并执行体内反应。
   1b. **活跃缓释处理**：复合贴片与合装静滴按各组分当前余量比例分摊本 tick 总释放量后再触发体内反应；`PATCH` 在静滞下暂停、`IV_DRIP` 不受静滞暂停；余量 `< 0.01u` 移除。
   1c. **体表穿衣酸蚀推进（详细模式）**：当患者启用 4 区详细穿衣模拟（头/躯干/双臂/双腿）时，按 `SSacid` 1s 步长推进残酸对常规衣物（默认耐久 `200`）的腐蚀与衰减；耐久归零熔穿后该区后续酸液直接灼伤裸露肢体（简化模式直接按 `1 - touchProtection` 折算体表裸露比例；`acidproof` 护具完全免疫）。
2. **胃部排空至血液**（非静滞、存活、胃未衰竭）：
   `amount = min((roundStep(0.05 * stomachVol, 0.05) + max(metabRate, 0.25)) * dt, stomachVol)`
   以 `creationPurity` 且 `isLivingHolder = false` 转入血液（并继承胃内实例 `data` 标记，供僵尸粉口服假死等机制使用）并触发体内反应。
3. **奇异试剂延迟复活判定**：尸体满足外伤上限且未焦尸时倒计时 4 ticks 复活。
4. **血温平衡与试剂代谢**：
   - `chemTemp += (bodyTemp - chemTemp) * 0.25`
   - 静滞仅跑 `ignoreStasis`；死亡仅跑 `deadProcess`；
   - 活体毒素总存量 `<= toxTolerance * liverHealthPct * liverToleranceMultiplier` 时由肝脏安全清除；
   - 毒素伤肝增量：`min(totalToxinLiverDmg * dt, 2 * dt)`（非机械肝）；
   - 代谢速度：`REAGENTS_METABOLISM = 0.2 u/s`（基础 `0.4 u/t`），`ratio = REM * metabolizedVol`（`REM = 2.5`）；多数药物 `reverseMetabolism = true`（代谢效率越低实际代谢量按 `/ efficiency` 越高）；
   - **极端药物过敏钩子**（位于 `liverless` 前）：命中 `patient.allergies` 时，血液含肾上腺素则暂停过敏伤害与自身消耗；否则追加毒素、组胺并概率触发呕吐排胃与内脏池随机损伤（概率与器官池细节见 [UPSTREAM_CACHE.md](UPSTREAM_CACHE.md) 第 6 节）；
   - **粘滞过量**：达到缩放后有效 OD 阈值即置 `overdosed = true`，浓度回落后仍持续执行 `overdoseProcess` 直至清除；
   - **Step 4b 化学过敏突变**：启用 `chemicalAllergy` 且存在正在代谢、`>= 1u` 的触发药物时（不受肾上腺素阻断），按上游门控与多分支概率施加毒素、失血与失呼吸（参数见 [UPSTREAM_CACHE.md](UPSTREAM_CACHE.md) 第 6 节）。
5. **冷冻/火场伤口推进**：中/重/危重伤口阈值 `33 / 66 / 99`，达标减少伤口数并按比例降出血。
6. **器官被动恢复与肝/心衰竭惩罚**：正常器官按 `0.0005 * maxHealth * dt` 自愈；无肝/肝衰竭（60/120/180/240s 阶梯）产毒伤器官（可用 `海加德` `TRAIT_STABLELIVER` 抵消）；心衰且无 `TRAIT_STABLEHEART` 引发骤停。
7. **呼吸周期与危急窒息**：基础每 4 ticks 呼吸 1 次（肺/心重伤缩短周期），`HARD_CRIT`/肺衰/真空致缺氧，`STABLE` 每次呼吸回 `5` 窒息。
8. **造血与失血**：正常 `560u`，生存下限 `112u`（20%）；盐水葡萄糖入血挂载稀释衰减状态（`saline_glucose_dilution`，初值 `1` 层，持续存在每秒 `+1` 至上限 `200`，停药每秒 `-1` 恢复），按 `1u → max(5 - stacks * 0.02, 0) u`（由 `~5x` 线性降至 `1x`）代偿有效血量至上限 `560u`；低血量持续造成窒息；含 `TRAIT_BLOOD_FOUNTAIN`（如未联用凝血剂的一氧化二氮）时阻止自然凝血并在出血期间每 tick 加速出血 `+0.25`。
9. **体表/核心温传导**：`cryo` 环境平滑逼近且不冻伤；常规环境按对数温差方程传导，火焰叠加升温与烧伤。
10. **辐射毒素**：开启辐射且无碘化钾/喷替酸防护时每 tick `+1.0 tox`。
11. **耐力 10 秒重置与 Stamcrit**：本 tick 未受耐力伤则累加 `timeSinceStaminaDamage`，满 `10s` 清零；未保护下耐力达 `100` 触发 `stamcrit` 并缓冲 `+30`（上限 `120`）。
12. **终末 HP 与状态评级**：`HP = 100 - brute - burn - tox - oxy`；`<= 0` `SOFT_CRIT`，`<= -30` `HARD_CRIT`，`<= -100` / 脑伤 `>= 200` / 有效血量 `<= 112` 为 `DEAD`。

### 2.2 入体纯度反相与有效过量阈值（见 [simulator.ts](../src/engine/simulator.ts) `addToHolder`、[reagentMeta.ts](../src/engine/reagentMeta.ts) `computeEffectiveOD`）

- 当 `isLivingHolder && purity < 1 && inverseChemVal > 0 && purity < inverseChemVal` 时，入体按 `invPurity = min(1 - inverseChemVal + purity + 0.01, 1)` 转为 `inverseChemId`。
- 有效 OD 阈值：`max(0, overdoseThreshold + (purity - defaultPurity) * overdoseThreshold)`（75% 基准药物拉到 100% 纯度时有效 OD 上浮 25%）；入血时记录至 `SimResult.reagentEffectiveODs` 供图 2 展示。

### 2.3 期望模式与随机模式契约（`rngMode: 'expected' | 'random'`）

- 试剂与生理随机分支统一通过 `SimContext` 三个辅助函数实现：`ctx.chance(p)`（`expected` 返回 `sptProbRate(p, dt)` 用于连续期望折算，`random` 返回 `0 | 1`）、`ctx.discreteChance(p)`（`expected` 返回 `rate >= 0.5`，`random` 按概率抽样）、`ctx.randRange(min, max)`（`expected` 返回 `(min + max) / 2`，`random` 均匀采样）。
- 多结果复合事件（如极端过敏多内脏随机损伤、化学过敏多分支）在 `expected` 模式下按概率权重确定性均摊增量，新增带随机性机制时须同时覆盖两种模式。

---

## 3. 内置试剂检索入口

- **静态全量速查表**：见自动生成的 [REAGENT_INDEX.md](REAGENT_INDEX.md)（列出全部内置试剂的 ID、中文名、归类、作用靶点、代谢/OD/基准纯度与关键机制/逆产物）。
- **按特征/关键词实时检索并定位源码行号**：运行 `bun run reagents -- [--trait <特征>] [--category <分类>] [关键词]`（`--traits` 列出全部可用特征名）。
- 修改 [src/engine/reagents.ts](../src/engine/reagents.ts) 中的试剂元数据后，运行 `bun run docs:gen` 同步更新 `docs/REAGENT_INDEX.md`。

---

## 4. 扩展指引、系统不变量与已知坑点

### 扩展指引与模拟边界
- **新增/同步与软弃用试剂**：优先遵循 [upstream-sync Skill](../.agents/skills/upstream-sync/SKILL.md) 执行 `bun run upstream:audit` → 在 [reagents.ts](../src/engine/reagents.ts) 更新或追加 `ReagentDef`（同步在 [reagentMeta.ts](../src/engine/reagentMeta.ts) 检查逆产物、`PURITY_DEPENDENT_EFFECT_IDS`、`ALLERGY_BLACKLIST_IDS`、`STOMACH_FOOD_IDS`；改译名保留旧名至 `aliases`；上游删药采用 `deprecated` 软弃用保留定义并在新选药池默认隐藏）→ 新增 ID **仅在 [reagentShareOrder.ts](../src/engine/reagentShareOrder.ts) 的 `REAGENT_SHARE_ORDER` 与前缀冻结锁末尾追加**，并在 [upstream-manifest.json](../scripts/upstream-manifest.json) 登记溯源映射 → 经终审后刷新基线、运行 `bun run docs:gen` 并同步推进 `UPSTREAM_BASELINE`、`UPSTREAM_CACHE.md` 与清单 `baseCommit`。
- **新增体内反应**：编辑 [reactions.ts](../src/engine/reactions.ts) 的 `runInBodyReactions(ctx)`；危险反应调用 `ctx.addEvent('danger', 'reaction', ...)` 即可自动计入 KPI 警报卡。
- **当前模拟边界（未纳入范围）**：烧杯加药合成 / pH 与反应热计算、传染病/病毒进度曲线、呼吸系统吸入气溶胶混合模拟。

### 系统不变量与坑点
- **全分组模型不变量**：每条 `DoseEvent` 始终属于一个有效 `groupId`（通过 `ensureDoseGroups` 归一化，无空组；移空即销毁）；单药组展示为 `<药名><载体>` 轻量行内卡片，多药组展示为 `<混合载体> #N`；MRU 活动组接收速添/图鉴加药，删掉活动组或点击外部背景回到未选分组状态；`@dnd-kit/core` 仅绑定手柄触发拖拽以隔离滑块/输入框交互；`formatRegimenPlainText` 与界面分组 1:1 对齐。
- **场景加载、URL 同步与撤销边界**：启动优先级为「有效 URL Hash > `localStorage` > 空白场景」（损坏 Hash 保留警告与原 Hash 至首次编辑）；非空白编辑通过 400ms 防抖与 `pagehide`/`visibilitychange` 用 `history.replaceState` 同步 `#s=`（空白清 Hash）；`#s=` v3 必须向下兼容 v1/v2；重置与 URL 还原/导入会递增 `scenarioVersion` 清空残留 `schemeName`；未入 `REAGENT_SHARE_ORDER` 的试剂不会被分享或本地持久化保存。
- **`deadProcess` 与初始 `DEAD` 状态**：未设 `deadProcess: true` 的药物（如 `cryoxadone`）在 `stat === 'DEAD'`（HP <= -100）时不代谢；测试冷冻急救时初始总伤需 `< 200` 保持活体危重。
- **有益反应 vs 危险反应警报**：`SimSummary.triggeredDangerReactions` 仅统计 `severity === 'danger' && category === 'reaction'`，避免把益生泰尔产肽等正常转换误判为风险警报。
- **独立列滚动与响应式断点**：`>1180px` 三栏（保证带滚动条的 `1280×800` 视口不把右栏挤到底部）与 `901–1180px` 双栏（`.col-results-group` 合并中右栏）使用 `100dvh` 独立列滚动，`≤900px` 为自然单列并启用 `ResultJumpButton`；`ReagentFloat` 须同时校验视口与所属滚动列边界；`.stat-badge` 保持不折行（`white-space: nowrap; flex-shrink: 0;`）。
- **快捷键与弹窗隔离**：全局 `Space`/`←`/`→` 仅在模态弹窗（`[role="dialog"][aria-modal="true"]`）打开时暂停，固定药品详情悬浮窗允许正常操控回放；`Space` 排除交互控件聚焦态。
- **子路径构建与 Nix 离线依赖同步**：[vite.config.ts](../vite.config.ts) 保持 `base: './'` 以兼容 Nginx 子路径托管；增删或升级 npm 依赖导致 [bun.lock](../bun.lock) 变化后，必须运行 `nix develop -c bun2nix -o bun.nix` 同步更新 [bun.nix](../bun.nix)，否则 `nix build` 会失败。
- **纯同步数据流与双持久化隔离**：[App.tsx](../src/App.tsx) 通过 `useMemo(() => runSimulation(...))` 同步即时重算，引擎无异步副作用；`localStorage` 中当前场景自动恢复（`SCENARIO_STORAGE_KEY`）与方案库存档（`SAVED_REGIMENS_STORAGE_KEY`）使用独立 key 与生命周期，互不覆盖。
- **测试边界与大文件检索**：Vitest 运行在纯 Node 环境（无 DOM 测试库），单测聚焦 `src/engine/` 纯逻辑与文档一致性，UI 交互与响应式断点（`1440×900`、`1280×800`、`≤900px`）需通过开发服务器实机核验；查阅或修改 [reagents.ts](../src/engine/reagents.ts) 优先使用 `bun run reagents` 定位起止行号，查阅 [RegimenPanel.tsx](../src/components/RegimenPanel.tsx)、[simulator.ts](../src/engine/simulator.ts) 与 [TimelineCharts.tsx](../src/components/TimelineCharts.tsx) 优先按符号搜索定位，避免整文件通读。
