---
name: upstream-sync
description: >-
  Safe AI-driven workflow for syncing reagent/medicine updates from the sibling
  Tianguan13 repository (../Tianguan13). Trigger whenever auditing, reviewing,
  or synchronizing upstream Tianguan13 pharmacology, reagent parameters,
  translations, additions, or removals.
---

# Tianguan13 上游药品安全同步流程

本技能规定同步上游 `Tianguan13` 药品更新的标准步骤：按单药拆分上下文、用自动化测试拦截转译错误、对比预期与实际模拟结果，并在更新快照或推进版本前由用户确认。

---

## 0. 必须遵守的规则

1. **先确认，再更新基线和锁文件**：当 `baselineDiff.test.ts` 失败时，不要自行运行 `bun run baseline:update`、修改 `src/engine/__tests__/fixtures/reagent-share-order.lock.json`，或往 `scripts/upstream-manifest.json` 的 `intentionalDiffs` 添加例外。必须先给出简洁的确认清单，经用户同意后再执行。
2. **不要修改或删除 `REAGENT_SHARE_ORDER` 已有槽位**：新增药品只追加到末尾；上游删除药品时保留定义与槽位，并在 `ReagentDef` 中添加 `deprecated: { noteZh, replacedBy?, sinceCommit? }`。
3. **不要在仿真引擎中直接调用 `Math.random()`**：所有随机逻辑必须通过 `SimContext`（`ctx.chance`、`ctx.discreteChance`、`ctx.randRange`）完成，保证期望模式与随机模式一致。
4. **最后再推进全局 `baseCommit`**：只有在用户确认变更且所有测试通过后，才运行 `bun run upstream:stamp -- --advance-base`。

---

## 1. 需要暂停并征询用户确认的时机

遇到以下 3 种情况时，暂停执行并向用户说明情况，经确认后再继续：

- **时机 1（底层规则或模拟范围变化）**：`upstream:audit` 发现 `watchedCoreFiles`（代谢循环、器官生理、体内反应、过敏规则或核心常量）有实质性公式变化，或上游新药涉及尚未支持的系统（烧杯合成、pH、病毒、气溶胶）。
- **时机 2（上游新增或删除药品）**：已有药品在上游被删除（确认弃用说明和替代药），或上游新增药品（确认收录还是加入 `ignoredUpstreamPaths`）。
- **时机 3（更新快照与版本号之前）**：代码修改完成、其余测试均已通过，准备刷新快照、更新锁文件、添加例外项或推进版本号前，先给出第 4 节格式的简明确认清单。

---

## 2. 执行步骤

### 步骤 1：创建分支并运行只读检查
1. 确认同级目录 `../Tianguan13` 可读且位于目标提交（不可读时直接提示）。
2. 新建同步分支（例如 `sync/upstream-YYYYMMDD-<shortsha>`）。
3. 运行只读检查，获取受影响的底层文件和单药变更包：
   ```bash
   bun run upstream:audit -- --json
   ```
   （阅读版：`bun run upstream:audit`；查看单个药品：`bun run upstream:audit -- --reagent <id1,id2>`）。
4. 检查 `p0CoreChanges`、`p3AddedUpstreamPaths` 与 `p3RemovedReagentIds`。如果命中时机 1 或 2，先暂停并与用户确认范围。

### 步骤 2：按单药逐批修改
按顺序处理：**底层公式 → 已有药品参数/逻辑/译名 → 新增或弃用药品**。

处理每个药品时：
- 按任务包中的 `localLineRange` 定位并修改 `src/engine/reagents.ts`，避免通读整个文件；
- 逐项核对 `fieldMismatches`、`needsAiRead`（复杂 DM 表达式）、`procChanges`（含 `modular_*` 覆写）和 `i18nSuggestion`；
- **译名更新**：将 `zhName` 改为最新官汉，同时把旧译名保留在 `aliases` 中；
- **新增药品**：
  1. 在 `src/engine/reagents.ts` 添加 `ReagentDef`，并检查逆产物、`PURITY_DEPENDENT_EFFECT_IDS`、`ALLERGY_BLACKLIST_IDS`、`STOMACH_FOOD_IDS`；
  2. 仅在 `src/engine/scenarioShare.ts` 的 `REAGENT_SHARE_ORDER` **末尾**追加 ID（锁文件待用户确认后再更新）；
  3. 在 `scripts/upstream-manifest.json` 登记 `typePath`、`file`、`overrideFiles`、`procHashes`。
- 如果单次更新药品较多、需要分批续做，可在每批改完并通过测试后运行 `bun run upstream:stamp -- --reagent <id1,id2>` 记录该批进度（先记录好本轮预期改动 ID 列表，供步骤 3 对比）。

### 步骤 3：核对模拟结果变化
在更新快照之前，先运行对比与构建检查：
```bash
bun run upstream:audit -- --cross-check
bun run baseline:diff -- --expected <本轮预期改动的药品ID列表>
bun run docs:gen
bun run typecheck
bun run build
```
（若已在步骤 2 提前对部分药品运行了 `upstream:stamp -- --reagent`，以 `baseline:diff -- --expected ...` 的对比结果为准。）

重点检查三类结果：
- **预期内的结果变化**：核对数值变化方向和幅度是否与上游源码一致；
- **预期外的结果变化**：必须排查并修复（只有在确认属于公共公式调整时，才在确认清单中说明原因）；
- **预期有改动但基线未变**：检查是否漏改，或者该机制未在默认 5 种工况下触发；如果是后者，在 `src/engine/__tests__/simulator.test.ts` 中补充对应测试。

### 步骤 4：提交确认清单（时机 3）
使用简明、直白、无黑话的风格（参考 Microsoft 写作风格指南：短句、具体事实、直接说明影响与待确认项），按以下格式向用户汇报并等待确认：

```markdown
### 上游同步确认（Tianguan13 `<oldShort>` → `<newShort>`，`<commitDate>`）

#### 变更内容
- **引擎规则**：<无变化 / 一句话说明具体改了什么>
- **已有药品**：<更新了哪几味药、改了什么>
- **新增药品**：<无 / 药名与简要说明>
- **移除药品**：<无 / 标记为已移除的药名>

#### 模拟结果影响
- **有变化的药品**：<按预期变化的药品与主要数值差；未列出代表无变化>
- **意外影响**：<无 / 如有，说明原因>
- **未体现在默认基线中的改动**：<无 / 说明为什么基线未变，以及补充了哪些测试>
- **多药交互场景**：<全部无变化 / 列出具体变化>

#### 待确认的操作
- 更新基线快照：`<仅更新指定药品 / 包含交互场景>`
- 更新分享链接槽位锁：`<无需修改 / 仅在末尾新增 [ids]>`
- 添加白名单或忽略路径：`<无 / 具体条目及原因>`
- 推进上游版本记录：`2f7bad2d` → `<newShort>`
```

### 步骤 5：确认后收尾（按顺序执行）
收到用户确认后，依次完成：
1. 按确认范围更新基线快照：
   ```bash
   bun run baseline:update -- --ids <ids> [--interactions]
   ```
2. 如有新增药品，将新 ID 追加到 `src/engine/__tests__/fixtures/reagent-share-order.lock.json` 末尾。
3. 如果步骤 2 尚未对改动药品打标，运行 `bun run upstream:stamp -- --reagent <ids>`；然后同步推进三处上游版本记录：
   - 运行 `bun run upstream:stamp -- --advance-base` 更新 `scripts/upstream-manifest.json`；
   - 更新 `src/engine/constants.ts` 中的 `UPSTREAM_BASELINE`（`commit`、`shortCommit`、`commitDate`）；
   - 更新 `docs/UPSTREAM_CACHE.md` 顶部的当前基准提交（并保留新发现的路径缓存）。
4. 运行最终检查，确认全部通过：
   ```bash
   bun run docs:gen
   bun run test
   bun run typecheck
   bun run build
   bun run upstream:audit -- --cross-check
   ```
5. 在 `CHANGELOG.md` 顶部补充面向用户的更新说明。
