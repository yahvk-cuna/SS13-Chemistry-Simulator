# 隐藏式天关13 制药工艺模拟器（`?mode=pharmacy`）设计文档

*   **Author:** yahvk
*   **Status:** Approved
*   **Date:** 2026-12-14

--------------------------------------------------------------------------------

## Overview

本设计在现有天关13（Tianguan13 / SS13）药物代谢与伤势模拟器静态站点中，新增一个无公开入口的隐藏页面（`?mode=pharmacy`），定位为面向化学玩家的**制药工艺研究台**。其用途不是提供操作小游戏，而是帮助玩家在局外研究高纯度药品（包括逆产物与多药混合复合成品）的配制工艺、寻找最少手操步骤的合成路径，并验证流程在游戏内真实操作节奏下可落地。

该工具遵循一条核心设计原则：**在收录的化学房反应、容器与设备动力学范围内，Bug-for-Bug 还原 `../Tianguan13` 上游实机行为**（不修正上游实机生效的怪癖，未移植或抽象化的外围机制见 Non-Goals 与 §3.2），因为本工具的目标是研究 SS13 游戏内真实玩法，而非替代游戏本身。

## The Problem

天关13 采用基于 `datum/equilibrium` 的 FermiChem 化学反应系统，产物纯度同时受容器逐试剂加权 pH、温度曲线、放/吸热温升、启动首步 `1.0s` 瞬时跳步、催化剂与反应助剂转移拦截等多重非线性因素耦合影响。无论是在需要控低纯度以获取高纯度逆产物（例如将沙丁胺醇 `Salbutamol` 控在略低于 `inverse_chem_val = 0.25` 的纯度区间，再经高效液相色谱仪（HPLC 光谱机）分离提取高纯度巴美坦 `Bamethan`），还是在制备多药混合复合贴片（例如在单只烧杯中先做 `120u` 甘露醇，直接补加 `30u` 丙酮与 `30u` 氧气将其中 `30u` 甘露醇原地转化为 `90u` 神经碱，使杯内直接得到 `90u` 神经碱 + `90u` 甘露醇，再经 ChemMaster 3000 均分为 `9` 张 `10u + 10u` 贴片）的场景下，玩家当前面临五类核心痛点：

1. **游戏内操作繁琐且无回溯能力**：局内配药每次改动前置比例或加料顺序，都只能倒掉全部药液从头做起；多阶段或多组分流程还必须频繁操作大量烧杯，靠人脑记住每只烧杯里装的是什么、含量多少、纯度与温/pH 状态如何，极易拿错杯或混淆批次。
2. **游戏内试错资源与风险成本高**：测试多种普通缓冲药物配比、分批调 pH 顺序或窄温窗防炸杯工艺，耗费大量时间与站内原料，且容易触发过热爆炸或低纯度清杯。
3. **缺少与天关13 实机 1:1 对齐的局外动力学仿真**：现有主模拟器仅覆盖人体代谢与少量体内即时反应，不具备烧杯合成、双子系统时钟（`0.25s` / `2.0s`）、反应室控温、HPLC 提纯、ChemMaster 部件扩容与天关13 `modular_zubbers` 四档化学分配器规则。
4. **缺少面向多方案与多阶段的对比研究工具**：单靠单一临时基准无法对同一研究目标（单药或复合成品）的多种缓冲策略做跨会话持久化对照，也难以把上游中间产物（如带残留缓冲液的低纯度水杨酸）无损带入下游合成链做连续分析。
5. **理论方案与实机可行性脱节**：纯静态配比计算容易得出游戏内无法按时点出的操作序列，或忽略了化学分配器单键配方逐行触发反应、烧杯容量截断、ChemMaster 缓冲区无 `NO_REACT`（允许化学反应）等真实限制。

**拟定解法**：在顶层 `src/Root.tsx` 通过 `?mode=pharmacy` 将制药工艺研究台隔离在 `React.lazy` 懒加载边界内（主站 `App` 保持静态导入，不增加 `/` 懒加载瀑布）。药房内置 1:1 还原上游化学房动力学的纯函数 FermiChem 引擎、离线预编译的 ~500 配方静态目录与统一上游基线审计工具、6 类满配可调设备与多烧杯托盘，以及按单线顺序编排的工艺轴、前瞻目标 pH 逆求、1s 分片预算下的单维参数扫描与加料顺序扫描；实验方案按研究目标（单药或复合配方）存入支持跨阶段烧杯快照引用（`BeakerSnapshot`）的不可变实验对照树，并通过独立桥接层双通道安全导出至主代谢模拟器。

## Goals

1. **隐藏访问与单向低耦合隔离**：仅通过 `?mode=pharmacy` 访问，主站与药房页互不暴露公开导航链接；主站 `/` 首屏零打入 `src/pharmacy/` 代码与数据资产且无新增懒加载瀑布，药房模式下不挂载主站状态同步（`useScenarioSync`）与全局快捷键，不修改主站 `src/engine/reagents.ts` 及既有测试与序列化冻结契约（`REAGENT_SHARE_ORDER`、`docsSync.test.ts`、`reagentContracts.test.ts`、`baselineDiff.test.ts`），同时保留未来无刷新双向切页的扩展接缝。
2. **收录范围内 Bug-for-Bug 还原天关13 化学动力学**：复刻 `SSreagents`（`0.25s`）与 `SSmachines`（`2.0s`）双轨时钟、首步 `1.0s` 无加热补偿跳步、逐试剂 `ph` 体积加权、反应助剂 `trans_to` 拦截、容器超容截断，以及上游实机生效的 DM 边界怪癖（`REACTION_INSTANT` 跳过 pH 校验、`0` 纯度入杯回退默认纯度）。
3. **覆盖全量化学房配方与 6 类满配可调设备**：离线提取 ~500 条化学房配方与 400+ 试剂（排除史莱姆核心、非化学前体的纯厨师/调酒配方与每局随机配方），手工移植核心医疗/毒品与高频基础前体自定义 proc，其余 6 类钩子以保守白名单分级并在运行时追踪失真标记；支持 T1–T4 可调（默认满配 T4）的化学分配器、叶子原料磨粉机、含 `200u` 塑料油桶的多烧杯工作台、反应室（初始满槽 `200u` `NO_REACT` 缓冲槽，酸/碱各上限 `100u`）、HPLC 与 ChemMaster 3000。
4. **免推倒重来的单线配方研究与多阶段对照**：提供单线顺序步骤流（意图绑定烧杯并自动合成最小物理搬运）、可内联编辑/拆步的配料卡、只读游标与协议末尾 `1x` 实时演练分离、显式分支留档与失效步挂起；支持跨阶段 `BeakerSnapshot` 绑定、前瞻目标 pH 逆求、1s 分片预算下的单维参数扫描（连续区间与离散候选缓冲试剂）与加料顺序扫描，以及按研究目标（单药或复合配方）持久化的不可变实验对照树。
5. **可核验的最简路径计量**：以总操作步数衡量工艺简洁度（配料卡、磨粉、放/取/换杯、倒液、满槽用完后的缓冲补槽各计 `1` 步，机台内部按钮与等待计 `0` 步），并对含沙盒自由取料的片段实验打标区分。
6. **安全的双通道跨模式导出与统一上游同步**：支持将台面烧杯或 ChemMaster 批量成品固定按单份（同容器多组分共享 1 个 `groupId`）经审计弹窗安全写入主站给药方案库或在新标签页以不含 `mode` 参数的 `#s=` 链接打开主模拟器（同步将主站 `DOSE_BOUNDS.volume.min` 下调至 `0.01` 对齐上游 `CHEMICAL_VOLUME_ROUNDING`）；与主站共享全局 `UPSTREAM_BASELINE` commit 并支持三层同步审计，保障 `flake.nix` 离线构建通过。

## Non-Goals

*   **本期不做主站与制药页之间的无刷新双向切页与实时联合比对**：当前制药页作为隐藏入口，主页不放进入链接、制药页不放返回链接，不做跨模式内存常驻保活（`keep-alive`），仅在架构层面留好演进接缝（详见后续 `Future Improvements`）。
*   **多机器后台并行挂机调度**：不模拟同时运行多台机器与多轨道甘特图，同时操作一律拆开为顺序步骤。
*   **过度外围资源细节模拟**：不模拟分配器电池电量与充电、不延伸至磨粉机上游矿石/植物/物品采集系统。
*   **手速延迟扰动压测开关**：不做自动给动作叠加 `+0.5s / +1.0s` 的延迟扰动重算模式（仅保留时间轴最小操作间隔提示与 1x 实时演练）。
*   **非化学房与空间实体仿真**：不纳入史莱姆核心配方（`slime_extracts.dm`）、纯厨师/调酒配方（仅保留化学配方依赖的前体如糖、焦糖、乙醇）及每局随机配方（`/datum/chemical_reaction/randomized/*`）；爆炸碎片、火场蔓延、气体扩散与刷怪仅抽象为结构化事件与烧杯状态变化。
*   **修改主站代谢试剂契约**：不向 `src/engine/reagents.ts`、`REAGENT_SHARE_ORDER` 或 `docs/REAGENT_INDEX.md` 添加非药理合成试剂。

## Open Questions

无（全部架构选型均已确认并写入下方 `Technical Plan`）。

## Critical User Journeys (CUJs)

### CUJ 1: 巴美坦（`Bamethan`）高纯度逆产物多阶段工艺研究

*   **Given**: 用户访问 `?mode=pharmacy`，所有设备默认满配 T4；工作区加载了全量化学房配方与试剂表，配方树标明 `Bamethan` 是 `Salbutamol`（`inverse_chem_val = 0.25`）的逆产物，`Salicylic Acid` 是 `Salbutamol` 的原料。
*   **When**:
    1. 用户将研究目标设为 `Salicylic Acid`，在左栏「配方」中将其最佳 pH 与温度带锁定到右栏常驻紧凑曲线，通过手操或配料卡依次配制多组方案（测试不同普通药物作调 pH 缓冲剂及不同比例），无需每次从头重配即可原地修改参数对比，将每组方案记入 `Salicylic Acid` 的持久化实验对照树，并勾选 2 条方案以虚线叠图对比。
    2. 用户切换研究目标为 `Bamethan`（经由 `Salbutamol` 合成），在初始烧杯中选择绑定 `Salicylic Acid` 实验对照树中某条指定低纯度成品的 `BeakerSnapshot`（或使用自由取料指定纯度水杨酸），继续添加沙丁胺醇其余原料与缓冲剂，并通过反应室推进至完成，将沙丁胺醇纯度压低至略低于 `0.25`（如 `0.24`）。
    3. 用户将产物烧杯放入 HPLC 框选质量区间提纯分离，将高纯度 `Bamethan` 输出至接收烧杯并记入 `Bamethan` 实验对照树。
*   **Then**: 右栏曲线实时展示每步温度、pH、纯度与组分演变及目标配方参考带；下游阶段完整继承了水杨酸成品中残留的缓冲药物、实际纯度与 pH；实验对照树持久保存多组方案的总操作步数、有效耗时、巴美坦最终纯度与产率，并清晰标出是否使用了沙盒自由取料起点。

### CUJ 2: 分批加料、前瞻目标 pH 逆求与单维参数/顺序扫描

*   **Given**: 用户正在研究某目标药物的缓冲配比，配料卡内已包含全部原料且排在同一批中。
*   **When**:
    1. 用户在工艺轴的配料卡中直接点击最后一种触发原料旁的「拆出为后一步」，将原料拆为「先加前序原料」与「后加触发原料」两步；
    2. 在两步之间插入一步经反应室缓冲槽滴加 `acidic_buffer` / `basic_buffer` 的动作，启用「前瞻目标 pH 逆求」填入目标 pH，由引擎按游戏内合法滴加步进算出最小滴加量；
    3. 用户对某一普通缓冲药物的用量（或一组候选缓冲试剂，或不同加料顺序）发起 1s 分片预算下的单维参数扫描 / 加料顺序扫描，从扫描结果表中选中纯度最高且步数最简的方案一键应用并记入实验对照树。
*   **Then**: 引擎按配料卡从上到下逐行入杯并立即检查反应触发，强酸/强碱缓冲液经反应室注入时自消耗偏移 pH 且不占体积；参数与顺序扫描在 1s 分片预算内可取消地完成并返回各档产量、纯度、过热/反相状态与总步数。

### CUJ 3: 工艺轴行内微调、显式分支留档、失效步挂起与 1x 实时演练

*   **Given**: 用户已有一条包含 6 个步骤的完整工艺轴，其中第 3 步为反应室控温加热，第 5 步为杯间倒液。
*   **When**:
    1. 用户在工艺轴点击第 2 步查看当时烧杯切片（只读检视游标），随后点击「从此步新建分支」继续手操；系统自动把原 6 步方案记入实验对照树，再在新分支上从第 2 步往后追加操作；
    2. 用户在另一分支中行内修改第 1 步配料量导致第 3 步过热炸杯或容量不足，触发第 5 步前置条件失效；
    3. 用户在窄温窗反应阶段切换为 `1x` 实时演练模式，观察真实 `0.25s` 反应步进下的温升与 pH 漂移，中途手动点反应室缓冲滴加或调温。
*   **Then**: 只读检视不会误改原工艺轴；显式分支不丢失原方案；前置改动引发失效时，仿真在首个失效步停止并给出结构化原因码，后续步骤标记为 `suspended` 保留编辑态供用户修复；若执行中实际触发了未移植的动力学自定义 proc，曲线、成品卡与实验对照树同步显示失真标记并支持查看原 `.dm` 片段。

### CUJ 4: 多药混合贴片的单杯原位部分转化与批量均分（如 `10u 神经碱 + 10u 甘露醇`）

*   **Given**: 用户新建自定义复合研究目标「脑伤复合贴片：`10u 神经碱 + 10u 甘露醇`」，工作台配置有单只 `180u`（或 `300u` 蓝空）烧杯与满配 `ChemMaster 3000`（内置 2 只 300u 蓝空烧杯零件，缓冲容量 `600u`）。
*   **When**:
    1. 用户在烧杯 1 中合成 `120u` 甘露醇（`mannitol`），烧杯托盘实时显示烧杯 1 的成分、用量、纯度与当前 pH；
    2. 用户不倒杯，直接向烧杯 1 补加 `30u` 丙酮（`acetone`）与 `30u` 氧气（`oxygen`）并推进反应——反应原地消耗 `30u` 甘露醇生成 `90u` 神经碱（`neurine`），同时保留未反应的 `90u` 甘露醇，杯内直接得到 `180u` 混合液（过量甘露醇的 pH 与纯度真实参与神经碱反应计算）；
    3. 用户将烧杯 1 放入 `ChemMaster 3000` 将 `180u` 抽入缓冲区，设置打印类别为缓释贴片、份数为 `9` 张（每张 `20u`，自动按比例均分为 `10u 神经碱 + 10u 甘露醇`），并将方案记入该复合目标的持久化实验对照树。
*   **Then**: 无需多余倒杯即可完成复合混合液的端到端仿真；若用户回头修改第 1 步甘露醇的缓冲或比例，同杯原地生成的神经碱纯度（受残留甘露醇纯度与 pH 影响）及 `9` 张贴片各组分实际纯度与用量立即联动重算；复合目标实验对照树展示神经碱与甘露醇各自的纯度/单份用量、成品份数与总操作步数，且支持一键将单张 `20u` 复合贴片导出至主代谢模拟器或给药方案库。

### CUJ 5: 多前体逐层寻路与单协议多杯装配高纯度药物（如 `喷替酸 pen_acid`）

*   **Given**: 用户想合成高纯度喷替酸（`pen_acid`），但还不清楚各前体的具体合成条件；工作台位于 `喷替酸` 研究目标下。
*   **When**:
    1. 用户在「配方」Tab 搜索 `喷替酸`，看到配方需 `焊接燃料 + 氨 + 甲醛 + 食盐/氯化钠 + 氰化物`，且依赖树将 `甲醛`、`食盐`、`氰化物` 标为未就绪合成前体（默认 T4 下 `氨` 与 `油` 标为分配器可直出，但支持一键展开查看合成配方；切换至 T1 档位时两者自动切为合成前体）；
    2. 用户直接在依赖树内依次点击下钻 `甲醛`（`乙醇 + 氧 + 银[磨粉机]`，`420–520K`、`pH 0–7`）、`氰化物`（含二级前体 `油 = 燃料 + 碳 + 氢`，`380–420K` 强吸热、`pH 9–11`）与 `食盐`（`钠 + 氯`），并通过顶栏面包屑（如 `喷替酸 > 氰化物 > 油`）随时回到上层；若遇到多配方物质（如 `convermol`、`lye`）可在配方卡或树节点直接切换备选路线，若搜逆产物（如 `巴美坦`）可直接跳转到其反相来源；
    3. 用户在各前体配方卡上设定目标产量（如各 `20u`，准备合成 `100u` 喷替酸）并点「装入工艺」（选择新建或指定烧杯）：系统自动按目标产量等比换算普通原料、保持催化剂为固定最小触发量、按分配器/磨粉机/合成前体三路分流并自动排序以避开提前副反应；在同一协议内用多只烧杯依次把 `甲醛`、`氰化物`、`食盐` 配至高纯度，再回到 `喷替酸` 配方卡装入时自动匹配台面已有前体烧杯生成倒杯步并补入 `焊接燃料` 与 `氨` 合成 `喷替酸`（若有尚未制备的前体则仅装入可用原料并列示缺失前体目标用量供一键下钻，不会误转为沙盒自由取料）。
*   **Then**: 全程无需反复重新搜索或手算配比即可逐层搭建多前体工艺；若最终 `喷替酸` 纯度未达预期，右栏置顶「产物纯度与不纯归因卡」直接指出是被哪一只前体（例如强升碱的 `氰化物`）拉低了反应底物平均纯度，用户可直接回到对应前体步骤加缓冲/调温并对比分支提升最终纯度；同时 `食盐` 等高频基础前体的上游简单检查钩子已原生移植，不会误亮失真标记。

### CUJ 6: 成品双通道安全导出至主代谢模拟器

*   **Given**: 用户在烧杯或 `ChemMaster 3000` 中产出了含目标医疗药物、残留辅助缓冲药物（主代谢模拟器未收录）以及微量副产物的成品（如单张复合贴片、单颗药丸或烧杯混合液）。
*   **When**: 用户选择导出对象（台面烧杯或批量成品的单份）并点击「保存至给药方案库」或「在主代谢模拟器中打开」。
*   **Then**: 导出前界面弹出结构化审计清单，明确列出成功映射的药物及真实合成纯度、被过滤的非代谢试剂、因主站剂量/纯度边界被夹取的项（含跨越反相阈值的预警），以及已在烧杯/HPLC 中转化的逆产物；写入给药方案库前先重读最新存储合并（另一标签页打开的主模拟器通过 `storage` 事件即时感知）；打开主模拟器的链接已剥离 `mode=pharmacy` 并在新标签页以 `#s=...` 加载对应单份给药组，当前制药工作区状态不受影响。

### CUJ 7: 上游 `../Tianguan13` 代码更新后的三层同步

*   **Given**: 上游 `../Tianguan13` 更新了部分药物配方参数，同时修改了某个已手工移植的医疗配方 `reaction_step` 或 `equilibrium.dm` 逻辑；用户浏览器本地 `localStorage` 存有基于旧基线的历史实验对照树。
*   **When**:
    1. 开发者拉取最新 `../Tianguan13`，运行离线提取脚本刷新 `src/pharmacy/data/` 静态数据，并运行药房上游指纹审计脚本；
    2. 审计报告标出发生指纹变更的核心引擎文件与自定义 proc，开发者定向完成同步并更新基线 commit，执行离线构建与单元测试；
    3. 用户打开更新后的 `?mode=pharmacy`，加载旧基线实验对照树中的历史实验记录。
*   **Then**: 离线构建（含 `flake.nix` 无上游目录环境）与全套单元测试通过；旧实验记录显式标记“基于旧版上游基线”，加载或批量重算时以时间分片异步按新版上游动力学刷新曲线与指标，单条失效配方隔离提示不影响整棵实验对照树。

--------------------------------------------------------------------------------

## Technical Plan (Architecture)

### 1. 系统拓扑、物理隔离与单向依赖边界

为确保主代谢模拟器 `/` 首屏不打入 `src/pharmacy/` 业务代码与数据资产、不引入额外懒加载瀑布、保护主站既有测试与序列化冻结契约（`REAGENT_SHARE_ORDER`、`docsSync.test.ts`、`reagentContracts.test.ts`、`baselineDiff.test.ts`）并预留未来无刷新双模式切换接缝，模式分发上移至 `src/App.tsx` 之上的薄路由入口 `src/Root.tsx`（由 `src/main.tsx` 挂载）：主站 `App` 保持静态导入，仅对 `PharmacyApp` 采用 `React.lazy` 动态分包。

```text
                       window.location.search (?mode=pharmacy)
                                         │
                                    src/Root.tsx (同步 data-app-mode)
                           ┌─────────────┴─────────────┐
                           ▼                           ▼
                 静态导入 src/App.tsx        React.lazy(src/pharmacy/PharmacyApp.tsx)
                 [主代谢模拟器域]                [制药工艺研究台域]
                 · src/engine/*                 · src/pharmacy/data/ (JSON + lazy snippets)
                 · src/hooks/useScenarioSync    · src/pharmacy/engine/ (纯同步 FermiChem)
                 · src/styles/metabolism.css    · src/pharmacy/storage.ts (独立 LS/JSON)
                           │                    · src/pharmacy/components/ & .ph-* CSS
                           │                            │
                           │    ┌── exportBridge.ts ────┘ (唯一跨模式出口：只读 REAGENTS，
                           │    │   复用 regimenStorage / scenarioShare)
                           ▼    ▼
            ┌───────────────────────────────────────────────────────────────┐
            │ 共享无业务层 (Shared Layer)                                    │
            │ · src/styles/tokens.css + src/styles/shared.css               │
            │ · src/components/ui/* (ModalDialog, ToastHost[新抽离],         │
            │   ScrollJumpButton[由 ResultJumpButton 泛化]), NumericInput,  │
            │   TooltipHost                                                 │
            │ · src/components/charts/ChartSvgFrame (泛型化 ChartId)         │
            │ · src/engine/rng.ts (补 state 快照), src/engine/constants.ts   │
            │ · src/hooks/useToast, useMediaQuery, src/utils/{browser,storage}│
            └───────────────────────────────────────────────────────────────┘
```

*   **单向依赖边界（原因与作用）**：允许 `pharmacy -> shared` 与 `pharmacy/exportBridge -> {regimenStorage, scenarioShare, reagents (只读)}`；避免 `src/App.tsx` 或 `src/engine/*` 反向导入 `src/pharmacy/`。设立这条边界有两个工程目的：一是确保主站首屏打包不误把 500 条配方和药房引擎卷入（否则 `React.lazy` 隔离失效），二是隔离主站的既有测试与序列化冻结契约及 `useScenarioSync`（负责把主站状态同步到 URL `#s=` 并覆盖整个 `#hash`）副作用；未来若增加双模式切换按钮，由顶层 `src/Root.tsx` 统一调度，无需让两个业务域互相导入。
*   **三层样式拆分与模式级根作用域隔离**：工作区已将样式拆分为 `src/styles/tokens.css`（`:root` 变量与全局基础重置）、`src/styles/shared.css`（聚合 `shared/controls.css`、`shared/charts.css`、`shared/overlays.css` 供双模式共享）与 `src/styles/metabolism.css`（聚合 `metabolism/` 下 5 个主站业务面板样式）。由于 `src/Root.tsx` 静态导入 `src/App.tsx`，Vite 入口样式表仍会包含主站业务样式（体积数 KB），为防止 `src/styles/metabolism/layout.css` 中 `@media (min-width: 901px)` 的 `html, body { height: 100%; overflow: hidden; }` 在 `901px–1024px` 视口锁死药房单列滚动，`src/Root.tsx` 挂载时同步维护 `document.documentElement.dataset.appMode = 'metabolism' | 'pharmacy'`，并将主站与药房的根节点锁滚规则分别限定在 `[data-app-mode="metabolism"]`（`min-width: 901px`）与 `[data-app-mode="pharmacy"]`（`min-width: 1025px`）下；`shared/overlays.css` 仅通过 CSS 变量 `--toast-bottom` 开放底距覆写（保持共享层零业务感知），由 `src/pharmacy/styles/pharmacy.css` 在 `≤ 1024px` 下自行调整以避让 `ScrollJumpButton`。药房全部业务规则冠以 `.ph-*` 前缀，卸载时清理全部计时器与键盘监听，避免未来无刷新双向切页时发生样式与状态污染。

### 2. 离线数据提取管线与统一上游三层同步架构

`flake.nix` 在离线沙箱构建时无法访问 `../Tianguan13`（上游 SS13 / Tianguan13 仓使用 BYOND DM 脚本语言 `.dm`，方法称为 `proc`，反应与试剂对象为 `/datum/...`），因此全部化学房数据必须由离线脚本预编译为静态资产提交入仓。

1.  **离线提取脚本（`scripts/pharmacy-extract.ts` → `bun run pharmacy:gen`）**：
    *   复用现有 `scripts/upstream-dm-parser.ts` 的 `parseDmReagentFiles` 与抽取共享的继承链合并 helper `mergeDatumVars`（保持代谢侧 `resolveDmReagent` 契约不动），独立实现制药字段解析 `resolvePharmacyReagent`，并直接按 `../Tianguan13/tgstation.dme` 编译期 `#include` 顺位扫描全量模组（天然覆盖主线与 `modular_skyrat`/`modular_zubbers`/`modular_zzplurt`/`modular_tianguan`/`modular_zh` 等全部编译模块），解析 `/datum/chemical_reaction` 多层继承、多行 `list(...)`、宏/位掩码及真实上游可研磨原料；中文名与别名复用 `scripts/cli-utils.ts` 与 `scripts/lookup-i18n-lib.ts`（按官汉优先级 `glossary.zh-Hans.json → tgui.json / datum.json / health_scan_labels.json → Wiki 常用译名` 补齐）。
    *   **提取器不反向依赖引擎，且严格隔离写权限**：生成器严禁导入 `src/pharmacy/engine/customHooks.ts`，且 `--write` 仅允许写入 `src/pharmacy/data/` 下的两份 JSON 数据资产，严禁修改 `scripts/pharmacy-upstream-manifest.json`（避免覆盖审计清单并掩盖上游变更）。
    *   **尊重 `..()` 继承语义的声明者链提取与清单化核验**：提取器按真实 BYOND 分发语义先沿继承链向上定位最近声明者，再仅在声明体含 `..()` 时继续追溯上层（若 `..()` 最终抵达基类 `/datum/chemical_reaction`，将 `'/datum/chemical_reaction'` 纳入链尾以表示执行基类默认惩罚/逻辑；未调 `..()` 的覆写如 `nitrous_oxide::overheated`、`hercuri::overheated` 等自然不包含基类节点，彻底避免 21 处双倍惩罚风险），客观输出有序声明者路径链 `upstreamHooks: Partial<Record<HookName, string[]>>`。运行时逐层按 `${ownerTypePath}::${hookName}` 分发：执行 `'/datum/chemical_reaction'` 基类默认逻辑或 `CUSTOM_HOOK_REGISTRY`，其次命中 `VERIFIED_COSMETIC_HOOKS` 放行（两者均纳入 `pharmacy-upstream-manifest.json` SHA-256 审计），任一非基类声明者未登记则触发失真标记。
    *   产出两份静态 JSON 资产放于 `src/pharmacy/data/`：
        *   **`catalog.generated.json`（主数值资产）**：全量化学房试剂（含确定性哈希 `mass`、实机随机标记与 `metabolismReagentId?`、分配器/磨粉机来源标记）、全量化学房配方（按上游语义过滤 `abstract_type`、非具体分类父试剂、`required_container != null`、`slime`/`randomized`/引用 `mutationtoxin` 配方；按类型路径 `/food/*`、`/drink/*` 与 `reaction_tags` 区分化学主池与食物/饮品前体池，所需食物前体由依赖闭包自动纳入并额外保留 `caramel_burned` 副反应陷阱），以及 `modular_zubbers` T1–T4 + Emag（游戏内解锁分配器隐藏原料的入侵模式）分配器清单与从上游真实 `material_reagent` / `grind_results()` / 全量已编译植物 `reagents_add` + `juice_typepath()` 静态提取的客观可研磨原料表（不离线扣减分配器或合成产物，运行时按当前 `(dispenserTier, dispenserEmag)` 动态路由来源优先级）。
        *   **`hook-snippets.generated.json`（按需分片）**：以 `ownerTypePath -> { hookName: rawDmSnippet }` 存储上游全量自定义钩子源码片段（不感知引擎移植状态），仅在用户点击「查看上游源码片段」时动态 `import()` 异步加载（以纯文本节点渲染，加载失败时给出降级提示）。
2.  **与主站统一的上游三层同步与指纹审计（`scripts/pharmacy-audit-lib.ts` / `scripts/pharmacy-audit.ts` & `scripts/pharmacy-upstream-manifest.json`）**：
    *   **统一基线演进**：药房与主代谢模拟器共享定义在 `src/engine/constants.ts` 中的全局 `UPSTREAM_BASELINE` commit；`scripts/pharmacy-upstream-manifest.json` 的写入权独占收口给 `bun run pharmacy:audit --stamp`（在人工核对与同步完成后显式签收）。`pharmacy:gen` 若检测到本地 `../Tianguan13 HEAD` 与 `UPSTREAM_BASELINE.commit` 不一致默认报错中止（需显式传 `--allow-head-mismatch` 才写入新基线）。单测强校验 `catalog.generated.json` 的 `baselineCommit`、`pharmacy-upstream-manifest.json` 的 `baseCommit` 与 `UPSTREAM_BASELINE.commit` 三者一致，以及 `metabolismReagentId` 存在性（不强锁自动提取译名与主站手工别名逐字相等）。
    *   **第 1 层（声明式参数）**：上游更新后重跑 `bun run pharmacy:gen` 全量刷新双 JSON 资产。
    *   **第 2 层（核心引擎与已核验/移植 Proc）**：`scripts/pharmacy-upstream-manifest.json` 记录 `baseCommit`、25 份核心上游引擎/设备/容器 `.dm` 文件及全部已登记声明者 proc（`CUSTOM_HOOK_REGISTRY`、`VERIFIED_COSMETIC_HOOKS` 及其私有辅助 proc）折叠 `LANG()`（上游多语言文案宏，折叠后可避免纯翻译文本改动触发逻辑指纹漂移）后的 SHA-256 指纹。运行 `bun run pharmacy:audit` 输出发生指纹漂移的文件/proc 清单供定向同步；上游新增未知 proc 自动由提取器收录并接入运行时失真标记。
    *   **第 3 层（本地旧存档漂移处理）**：持久化记录携带 `schemaVersion` 与 `upstreamBaselineCommit`；加载旧基线节点时按拓扑序以时间分片异步重放刷新，单条失效配方标红降级不破坏整棵实验对照树。

### 3. 核心数据模型与 Bug-for-Bug 确定性引擎（`src/pharmacy/engine/`）

引擎对外保持纯函数无状态单向数据流：`runPharmacySimulation(protocol, catalog, options) -> PharmacySimResult`；内部拆分为共享内核 `createWorkingState` + `stepOneTick` + `extractSimResult`（`runPharmacySimulation` 与 `LiveRehearsalSession` 复用同一内核，演练态以整数 `elapsedTicks` 计量耗时并在提交时按 `elapsedTicks * 0.25` 精确落盘，避免视图投影跳变与浮点漂移），单次调用仅在入口克隆一份可变工作态原地步进，支持 `traceMode: 'full' | 'summary_only'`（参数扫描与上游 DAG 解析走 `'summary_only'` 跳过逐帧轨迹与事件分配）。

#### 3.1 核心顶层数据结构（Schema 概览）

```ts
interface ReagentInstance {
  id: string;
  volume: number;
  purity: number;         // 当前有效纯度（受 overly_impure 扣减与 HPLC 提纯影响）
  creationPurity: number; // 生成/混液纯度基准（对齐 holder.dm：add_reagent 混液时以 creationPurity 加权并同时回写 purity 与 creationPurity；亦用于 speed_agent / catalyst_agent 缩放）
  ph: number;             // 每试剂独立维护 ph，容器 ph 恒为体积加权派生值
  convertedFromInverse?: boolean; // 运行时标记：仅在烧杯反相（REACTION_CLEAR_INVERSE / inversing_buffer）或 HPLC 转出时置 true，供导出审计区分直接合成的双身份试剂
}

type BeakerKind =
  | 'beaker_60'    // 普通烧杯 /cup/beaker (天关 modular_zubbers 覆写为 60u)
  | 'beaker_120'   // 大烧杯 /cup/beaker/large (天关 modular_zubbers 覆写为 120u)
  | 'beaker_150'   // 塑料大烧杯 /cup/beaker/plastic (天关 modular_zubbers 覆写为 150u)
  | 'beaker_180'   // 超材料烧杯 /cup/beaker/meta (180u)
  | 'jerrycan_200' // 塑料油桶 /obj/item/reagent_containers/cup/jerrycan (200u，可插机台，非 ChemMaster 内部零件)
  | 'beaker_300'   // 蓝空烧杯 /cup/beaker/bluespace (300u)
  | 'beaker_cryo'; // 低温静滞烧杯 /obj/item/reagent_containers/cup/beaker/noreact (天关 modular_zubbers 覆写为 60u，带 NO_REACT 阻止反应但正常传热)

type MachineSlot = 'dispenser' | 'grinder' | 'heater' | 'hplc_in' | 'hplc_out' | 'chemmaster';

type ChemMasterCategory =
  | 'pills'         // 药丸 (CAT_PILLS，上限 50u)
  | 'patches'       // 缓释贴片 (CAT_PATCHES，上限 40u)
  | 'medbottles'    // 药瓶 (CAT_MEDBOTTLES，标准瓶 50u / 大药瓶 100u)
  | 'tubes'         // 试管 (CAT_TUBES，上限 30u)
  | 'hypos'         // 注射小瓶 (CAT_HYPOS，小瓶 50u / 大瓶 100u)
  | 'pen_injectors' // 自动注射笔 (CAT_PEN_INJECTORS，上限 25u)
  | 'darts';        // 飞镖 (CAT_DARTS，上限 10u) — 不含普通 15u 手抽注射器

interface MachineConfigs {
  dispenserTier: 1 | 2 | 3 | 4;  // 默认 4；决定 modular_zubbers 可分液原料集合
  dispenserEmag: boolean;        // 默认 false；启用 Emag 解锁隐藏分液原料
  heaterTier: 1 | 2 | 3 | 4;     // 默认 4；heater_coefficient = 0.1 * tier
  hplcTier: 1 | 2 | 3 | 4;       // 默认 4；cms_coefficient = 1 / tier（提纯耗时系数）
  chemMasterBeakerKind: Exclude<BeakerKind, 'jerrycan_200'>; // 默认 beaker_300；内置 2 只 /cup/beaker 零件，缓冲容量 = 2 * maxVolume（装入 beaker_cryo 同样仅提供 60u 容量、不赋予缓冲槽 NO_REACT）
}

interface BeakerSnapshot {
  chemTemp: number;
  reagents: ReagentInstance[];
  taint: { hasSandbox: boolean; unportedHooksHit: string[] }; // 跨阶段污点继承
}

type StartingBeakerSource =
  | { kind: 'empty' }
  | { kind: 'upstream_node'; targetId: string; nodeId: string; beakerId?: string }
  | { kind: 'sandbox_fixture'; chemTemp: number; reagents: ReagentInstance[] };

interface InitialBeakerSpec {
  id: string;
  label: string;
  kind: BeakerKind;
  source: StartingBeakerSource;
}

interface DispenseLine {
  reagentId: string;
  amount: number;
  enabled: boolean;
  sandboxOverride?: { purity?: number; temp?: number }; // 自由取料行（允许全目录 400+ 试剂或自定义纯度/温度）
}

// 单一事实源：完整且自包含的可重放工艺协议
interface PharmacyProtocol {
  initialBeakers: InitialBeakerSpec[];
  machineConfigs: MachineConfigs;   // 默认全满配 T4 + ChemMaster 2×300u = 600u 缓冲
  actions: PharmacyAction[];
  outputBeakerId: string;           // 显式指定供下游跨阶段绑定的烧杯（ChemMaster 批量成品独立输出至 printedBatches）
  seed: number;                     // 确定性 RNG 种子（供含 prob() 的自定义 proc 复用 src/engine/rng.ts）
}

// 意图级动作判别联合：机台动作显式绑定目标烧杯，由确定性降级层自动合成最小物理搬运
type PharmacyAction =
  | { id: string; kind: 'dispense_batch'; beakerId: string; lines: DispenseLine[]; enabled: boolean }
  | { id: string; kind: 'grind_batch'; beakerId: string; lines: Array<{ reagentId: string; amount: number; enabled: boolean }>; enabled: boolean }
  | { id: string; kind: 'pour'; fromBeakerId: string; toBeakerId: string; amount: number; enabled: boolean }
  | { id: string; kind: 'empty_beaker'; beakerId: string; enabled: boolean }
  | { id: string; kind: 'heater_set_temp'; beakerId?: string; targetTemp: number; enabled: boolean } // beakerId 缺省时仅调机台设定温度，不插杯
  | { id: string; kind: 'heater_toggle'; beakerId?: string; on: boolean; enabled: boolean }          // beakerId 缺省时仅开关反应室电源，允许空机关电
  | { id: string; kind: 'heater_dose_buffer'; beakerId: string; bufferType: 'acidic_buffer' | 'basic_buffer'; amount: number; enabled: boolean }
  | { id: string; kind: 'heater_refill_buffer'; bufferType: 'acidic_buffer' | 'basic_buffer'; enabled: boolean } // 单槽补满(各上限100u)，计1步
  | { id: string; kind: 'hplc_run'; inBeakerId: string; outBeakerId: string; lowerMass: number; upperMass: number; enabled: boolean }
  | { id: string; kind: 'chemmaster_transfer'; beakerId?: string; direction: 'to_buffer' | 'to_beaker' | 'destroy'; reagentId: string | 'ALL'; amount: number; enabled: boolean } // destroy 时 beakerId 可选；'ALL' 按实机逐试剂顺序 trans_to(..., 1000) 执行（受每步点燃反应与 target.isReacting 阻断）
  | { id: string; kind: 'chemmaster_print'; category: ChemMasterCategory; largeVariant?: boolean; count: number; label: string; enabled: boolean } // count 钳制 [1, 50]；largeVariant 仅对 medbottles/hypos 切换 50u vs 100u；单份量严格按上游纯份数均分 min(round(total/count, 0.01), maxVolume)
  | { id: string; kind: 'eject_beaker'; machine: MachineSlot; enabled: boolean } // 显式取出机内烧杯（用于等待期避热移杯等手法）
  | { id: string; kind: 'wait_seconds'; seconds: number; enabled: boolean }
  | { id: string; kind: 'wait_until'; targetContainerId?: string | 'chemmaster_buffer'; condition: 'reaction_done' | 'temp_reached'; maxSeconds?: number; enabled: boolean };
```

#### 3.2 Bug-for-Bug 上游仿真引擎规约

1. **意图降级编译（`lowerProtocolToMachineOps`）与 14 类动作耗时/计步口径**：
    * **最小物理搬运合成**：仿真前运行纯函数降级层，追踪全机台槽位（含 `grinder` 与 HPLC 双槽 `hplc_in`/`hplc_out`，并校验 `inBeakerId !== outBeakerId`），自动合成最少搬运微操作（当目标杯已在台面手持且目标槽位被他杯占用时优先采用 `replace_beaker` 计 `1` 步；若目标杯位于他机如 `dispenser`，则先 `eject(dispenser, B)` `+1` 再 `replace_beaker(heater, B)` `+1`），并在工艺轴对应步骤旁显示只读徽章（如 `↳ 移入反应室 (+1步)`）。
    * **无状态防并行加热不变量与 `focusedBeakerId` 转移**：
        * `0s` 瞬时动作操作他杯 B 时，不提前弹出通电反应室中的杯 A（无跨步延迟状态）；若紧接着将杯 B 放入反应室，常规槽位规则自动生成单步 `replace_beaker(heater, B)`（`1` 步）。
        * 仅在推进全局时钟的 4 个入口（`wait_seconds` / `wait_until` / `hplc_run` / 进入 `LiveRehearsalSession`）前执行唯一局部检查：若 `heater.on && slot.heater !== null && slot.heater !== focusedBeakerId`（`wait_until` 显式指定了 `targetContainerId` 时以该目标为焦点），当场合成 `eject(heater)` 杜绝后台并行加热。`heater_dose_buffer(B)` 插入仍处于 `on: true` 的反应室时，向 `StepExecResult` 附加非阻断提示 `warning: 'heater_already_on'`。
        * `focusedBeakerId` 确定性转移：单杯动作 → `beakerId`；`pour` → `toBeakerId`；`hplc_run` → `outBeakerId`；`chemmaster_transfer` → `direction === 'to_buffer' ? 'chemmaster_buffer' : (beakerId ?? focusedBeakerId)`；缺省 `beakerId` 的 `heater_toggle(on: true)` 若 `slot.heater !== null` 则将焦点同步为 `slot.heater`（符合实机直接点击反应室电源开关的语义）；`empty_beaker`/`eject_beaker`/`heater_refill_buffer`/`chemmaster_print` 不改变焦点。
    * **倒杯、等待目标与非焦点反应语义**：执行 `pour` 时，任一参与倒液的烧杯（源杯或目标杯）位于任意机台槽位均先自动合成 `eject`（符合 SS13 手持烧杯点击机台触发插/换杯而非倒液的 `attackby` 语义）；`wait_until` 缺省作用于最近操作的容器，也可显式指定 `targetContainerId`（含 `'chemmaster_buffer'`）。`wait_until: 'temp_reached'` 以反应室当前 `targetTemp` 为目标（达标容差 `±0.5K`），若目标容器不在反应室或反应室未通电则返回 `blocked` 原因码。`stepOneTick` 维持台面全容器统一物理推进以保障 Bug-for-Bug 一致，若检测到切离仍处于 `is_reacting` 的非焦点杯并推进全局时钟，发出非阻断告警 `background_reaction_active`（明确自发非加热反应继续推进属物理还原，而非允许调度多机并行）。
    * **输出归属**：`PharmacyProtocol.outputBeakerId` 专用于跨阶段上游烧杯链（`BeakerSnapshot`）；`ChemMaster 3000` 打印产出的批量成品独立存于 `PharmacySimResult.printedBatches`，供「成品」Tab 与 `compound` 研究目标对照树优先汇总（多批次时默认取最后一次匹配目标 `containerCategory` 的批次，无匹配取末次，无打印批次时回退读取 `outputBeakerId`）。
    * **全部 14 种动作的耗时与最简路径计步口径**：
        * **计 `1` 步（`0s` 瞬时）**：`dispense_batch`（无沙盒取料且同配料卡内无重复试剂行时标「可单键复现」，对应上游 `dispense_recipe` 键值唯一限制）、`grind_batch`（操作抽象：忽略实机磨粉机 `6s / speed` 运转耗时）、`pour`、合成或显式 `insert`/`eject`/`replace`（含 `eject_beaker`）、以及反应室缓冲槽满槽用完后的单槽 `heater_refill_buffer`（操作抽象：默认满槽 `100u + 100u` 起步、允许单次 `1–100u` 合并滴加，实机地图 `/withbuffer` 为 `20u + 20u` 且 TGUI 滑块单次 `1–10u`）。
        * **计 `0` 步（`0s` 瞬时）**：`empty_beaker`、`heater_set_temp`、`heater_toggle`、`heater_dose_buffer`、`chemmaster_transfer`（`destroy` 时 `beakerId` 可选）、`chemmaster_print`（机台内部按钮均不计入路径步数；操作抽象：瞬时出料，忽略实机后续每件 `max(1 - tier * 0.25, 0.25)s` 逐件打印耗时）。
        * **计 `0` 步（消耗全局时钟）**：`wait_seconds`、`wait_until`、`hplc_run`。
        * **最短手操间隔**：仅统计反应活跃期（`is_reacting === true`）内相邻两条发生在不同时刻（`Δt > 0`）的人工步骤（所有非等待动作）之间的最小时间差；同一 `0s` 瞬时连续点击记为单批操作，不拉低间隔至 `0s`。
2. **双子系统时钟调度与静态空闲谓词**：
    * 主仿真步进网格固定为 `0.25s`（`SSreagents`），`SSmachines` 确定性约定从 `t = 2.0s`（第 `8` tick）起每 `8` tick（`2.0s`）触发一次（上游开局 `Initialize` 即触发、相对玩家相位任意）。
    * 每次 `handle_reactions()` 启动新的 `datum/equilibrium` 时同步立即执行一次 `react_timestep(1.0)`（不发 `COMSIG_REAGENTS_REACTION_STEP` 信号，此步加热器不触发传热补偿）；**即使首步即置 `to_delete = TRUE`，也不会立刻结束反应**，而是仍挂入 `SSreagents` 延后至 `+0.25s` 首拍才执行 `end_reaction()`（触发 `reaction_finish`、`REACTION_CLEAR_INVERSE`）、发出一次 `heat_reagents(0.25)`，最后 `finish_reacting()` 置 `isReacting = false` 并清理 `< 0.01u` 残留（若结束时仍有其他活跃反应，末尾再调一次 `handle_reactions()`）。
    * 后续反应活跃期（`is_reacting === true`）内，反应室在 `SSmachines` 的 `process(2.0)` 中直接跳过加热（对齐 `chem_heater.dm` 不产生双倍加热），改由每 `0.25s` tick 先执行 `react_timestep(0.25)`、再触发 `COMSIG_REAGENTS_REACTION_STEP` 执行 `heat_reagents(0.25)`；非反应期每 `2.0s` 边界先执行 `heat_reagents(2.0)`，仅当 `heat_reagents` 返回 `TRUE`（通电、有杯且非空）时再调用 `handle_reactions()`（受 `adjust_thermal_energy` 默认 `min_temp = 2.7K` 限制，实机最低控温为 `2.7K`）。`hplc_run` 在动作内部按真实 `0.25s/2.0s` 时钟推进至提纯结束（等效 `ceil(delay_time / 2) * 2` 秒）并照常写入轨迹与事件。
    * `wait_seconds` 非 `0.25s` 整数倍时向上对齐至 `0.25s` 网格。**静态空闲自动冻结谓词**：仅当全部容器无活跃反应、无未达目标温（`|chemTemp - clamp(targetTemp, 2.7, 1000)| > 0.5K`）的通电反应室且无运行中 HPLC 时判定为空闲；手操间隔空白自动跳过，显式 `wait_seconds` 在静态空闲时直接快进时钟不分配逐帧轨迹点。
3. **配料卡逐行执行、反相生命周期与上游 DM 边界机制**：
    * `dispense_batch` 按上游 `dispense_recipe` 语义在 `0s` 内自上而下逐行以 **`added_purity = 1`**（对齐 `chem_dispenser.dm` `base_reagent_purity = 1`，覆盖 `sugar`/`ethanol` 等 `0.5` 默认纯度）调用 `add_reagent()` 并立刻跑 `handle_reactions()`；`grind_batch` 按上游默认不传 `added_purity`（沿用试剂自身 `creationPurity`，并在磨粉机 UI 中直显每种原料的入杯默认纯度）。
    * **核心理化与上游 DM 怪癖**：
        * 按烧杯 `reagent_list` 反应前快照（`cached_reagents`）插入顺序，通过 `SPARSE_REACTANT_INDEX`（精确复刻 `code/_globalvars/lists/reagents.dm` 的无 `else` 贪心分桶算法，含全量配方频次统计）匹配可触发反应；
        * 复刻 `reactions.dm` `&&` 恒假怪癖使 `REACTION_INSTANT`（及 `!length(results)` 配方）跳过 pH 校验直接 `instant_react`（产出体积乘 `average_purity`）；非即时配方反应物与催化剂启动门槛为 `granularity = 0.0001`（反应期催化剂仅查 `> 0`）；
        * 复刻 `holder.dm` `add_reagent` 四大实机怪癖：① 混液纯度按 **`iter_reagent.creation_purity`** 加权并同时写回 `purity` 与 `creation_purity`（使反应中基类 `overly_impure` 对产物的 `-0.01` 在下 tick 被抹平）；② `if(!added_purity)` 回退 **`glob_reagent.creation_purity`**（非 `purity`），且 `if(!added_ph)` 在 `ph == 0` 倒杯时重置回默认 `ph`；③ 反应产物追加传 `override_base_ph = TRUE` 保留已偏移 `ph`；④ 合并已有试剂守 `!is_reacting`，新建试剂**不守 `!is_reacting`** 当步同步递归触发下游链式反应；
        * 复刻非反应态仅阻止 `< 0.01u` **新建**试剂（向已有试剂追加 `< 0.01u` 允许合并）、`update_total()` 用已舍入 `total_volume` 计算 `holder.ph`、以及容器超容截断。
    * **反相/逆产物统一生命周期**：逆产物纯度公式复刻 `reagents.dm` 的 `get_inverse_purity(p)`（含 `!inverse_chem || !inverse_chem_val` 返 `0` 与 `if(!p) p = src.purity` 守卫，主公式 `min(1 - inverse_chem_val + p + 0.01, 1)`，如 `Salbutamol` `inverse_chem_val = 0.25`，纯度 `0.24` 映射为 `100%` 巴美坦）。低于阈值的源试剂在烧杯内默认保持原试剂 ID，仅在三处时机发生转化：① 配方带 `REACTION_CLEAR_INVERSE` 标志时反应结束满足 `purity <= inverse_chem_val && purity != 1` 就地转化（取默认 `ph`、`no_react = FALSE`）；② 经 `inversing_buffer` 或 `HPLC` 分离时转化为 `inverseChemId`；③ 导出至主代谢模拟器后入体代谢反相。
    * **反应助剂与催化剂**：经 `trans_to`（`pour` / `heater_dose_buffer`）转移时**先按目标容器空余容量 `maxVolume - totalVolume` 截断 `amount`**（满杯时 `amount <= 0` 直接返回 `FALSE`，完全无法注入任何缓冲或助剂），再触发 `intercept_reagents_transfer`——`acidic_buffer` / `basic_buffer` 满足四前置条件（目标非空、非 `NO_REACT`、不含 `stabilizing_agent`、非仅含同类缓冲）时自消耗（即便已达 `0`/`14` 边界仍自消耗）并按 `±(amount / target.totalVolume) * 30` 调整目标全部试剂 `ph`（逐试剂钳制 `[0, 14]`）；`purity_tester` 按 `purity <= inverse_chem_val`（不查 `inverse_chem` 非空）通报后自消耗；`speed_agent` 无活跃反应时正常入杯，有活跃反应时先 `amount /= reaction_list.len` 再逐反应以 `power = clamp((amount / target_vol) * 20 * creation_purity, 0, 2)` 调 `react_timestep(power, creation_purity)`（`purity_modifier` 乘纯度、`> 1` 溢入 `time_deficit`，复刻多反应仅扣 `1/N` 源量 Bug）；`inversing_buffer` 按 `1:10` 转化 `purity <= inverse_chem_val` 组分（未用完余量按 `conversion_buffer / 10` 入目标杯、归零遇后续试剂触发裸 `return` 不扣源 Bug、缺 `!inverse_chem` 检查会销毁无逆产物试剂、逆产物以默认 `300K`/`ph` 且 `no_react = FALSE` 入杯）；`catalyst_agent` 在杯内 `>= 10u` 且产物匹配 `target_reagent_type` 时覆写 `speed_mod`/`h_ion_mod`/`thermic_mod`（`speed` 累加 `time_deficit += creation_purity * 0.05 * modifier`，`ph`/`temp` 走 `((creation_purity - 0.5) * 2) * modifier` 在 `< 0.5` 时变号反转，移走后覆写值永不复位）。
    * **ChemMaster 3000 与 HPLC**：`ChemMaster 3000` 缓冲区无 `NO_REACT`（容量 `2 * chemMasterBeakerKind.maxVolume`，仅拒绝向 `target.isReacting` 传输，允许从反应中烧杯抽液至空闲缓冲槽），支持 7 类上游打印容器（`medbottles`/`hypos` 各含 `50u`/`100u` 双档，`pen_injectors` `25u`，`darts` `10u`，不含普通注射器）；`HPLC` 提纯上限为试剂类型默认纯度 `initial(purity)`，普通组分提纯后**保留体积**为 `vol * (1 - (initial - purity))`，反相组分按严格 `purity < inverse_chem_val` 判定且按 **100% 体积无损耗**、继承源试剂 `ph` 写入 `hplc_out`；上游 `init_chemical_reagent_list()` 无条件随机化 `GLOB.chemical_reagents_list` 中全部 `mass`，故**全部逆产物在实机 HPLC 每局必随机**，普通未声明 `mass` 试剂则按烧杯实例随机（模拟器均以确定性哈希映射 `[10, 800]` 并在 HPLC 标注实机随机避峰风险）。
4. **全部 6 个自定义 Proc 入口调度、失真传播与纯度归因诊断**：
    * `src/pharmacy/engine/customHooks.ts` 手工移植全量 `cat2_medicines`（上游 C2 进阶医药配方文件）、核心 `medicine`、关键 `drugs`、`catalysts`/`reaction_agents`、`others.dm` 中高频基础前体（`sodiumchloride`、`nitrous_oxide`）以及与医药/毒品直接耦合的 `pyrotechnics.dm`（`cryostylane`、`reagent_explosion`）和 `food_mixtures.dm` 基类声明者，并内建完整通用辅助（`reagentExplode` [遵循 `power <= 0` 仅清杯不炸杯]、`clearProducts`、`clearReactants`、`clearReagents`、`explodeSmoke`、`explodeInvertSmoke` [复刻 `||` 怪癖]、`offCooldown` [按调用次数累加的 `data[id]` 计数器与 `initial_delay` 反向累加 Bug]）；含 `prob()` 分支统一走 `src/engine/rng.ts`（`createRng(protocol.seed)`），实际命中时在诊断卡与事件日志标明当前种子并支持切换复验。
    * 引擎外层调度**全部 6 个钩子入口**（`pre_reaction_other_checks`、`on_reaction`、`reaction_step`、`reaction_finish`、`overheated`、`overly_impure`）：按 `recipe.upstreamHooks[hookName]` 有序声明者链逐层分发——仅当链尾包含 `'/datum/chemical_reaction'`（即 `..()` 确实抵达基类）时才执行基类默认逻辑/惩罚，其余节点依次查 `CUSTOM_HOOK_REGISTRY` 与 `VERIFIED_COSMETIC_HOOKS`；任一非基类声明者未登记即写入 `unportedHooksHit` 并透传至步骤、诊断卡、成品卡、跨阶段 `BeakerSnapshot` 与实验对照树摘要。
    * **纯度归因诊断（`purityDiagnostics`）**：全程累积各产物的四维不纯归因——① 反应各步容器平均底物纯度（定位被哪一种低纯度底物/缓冲药物拉低）；② 反应期 pH 窗口偏离（平均 `delta_ph`、偏酸/偏碱方向及窗外产出占比）；③ `overheated`/`overly_impure`/`REACTION_CLEAR_INVERSE` 或 `purity == 0` 回退怪癖触发记录；④ 未移植钩子命中记录。（注：引擎中沿用上游 `REACTION_HEAT_ARBITARY` 原始宏拼写。）
5. **失效挂起与硬熔断器**：
    * 交互编辑仿真始终对外无状态全量重放（不引入跨编辑持久化快照缓存；常规 200s 以内工艺单次重算目标控制在 NFR 预算 `< 15ms` 内）；仅在单次 `solvers.ts` 扫描调用作用域内，于任意动作边界 `k` 前一次性缓存短暂内存前缀 `WorkingSimState`（含 `focusedBeakerId`）+ 可序列化 Mulberry32 `uint32` `rngState`（扫描结束即丢弃，保证 RNG 比特级一致）。
    * 每步返回结构化状态 `ok | clamped | noop | blocked | destroyed | suspended` 与原因码；遇 `blocked`/`destroyed` 立即停止并将后续步置为 `suspended` 保留编辑态；`wait_until` 默认 `maxSeconds = 300s`（配合 `MAX_SIM_TICKS = 4800` 硬熔断兜底；超时且仍有活跃反应返回 `blocked [wait_timeout]` 提示可能存在持续竞争/循环反应并建议改用 `wait_seconds` 或调高上限）。
6. **前瞻目标 pH 逆求与 1s 分片预算扫描器（`src/pharmacy/engine/solvers.ts`）**：
    * **前瞻目标 pH 逆求**：
        * 支持勾选前瞻下一 `dispense_batch` 全部启用行（或用户指定截止行）入杯后的室温混合态（同时覆盖需加热反应 `required_temp > 300K` 在室温下无触发行的场景），自动判定酸/碱方向。
        * 以 `holder.ts` 真实 `cloneContainer` → `transTo`（覆盖四前置条件与逐试剂 `[0, 14]` 饱和钳制）→ 逐行 `addReagent`（覆盖 `maxVolume` 截断）作为评估预言机 `evalAtDose(x)`，采用统一单路径求解：先结合当前剩余 `heaterBufferTank` 探测端点与 20 点均匀粗网格，区分三类不可达诊断（前置条件不满足 / 理论饱和不可达 / 缓冲槽余量不足），框定最优单调子区间（遇副反应破坏单调性附发非单调提示）后做 15 步局部二分并按合法步进量化（反应室缓冲槽严格对齐上游 `ChemHeater.tsx` 为 **`1u` 整数步进**，仅自由取料/分杯支持 `0.1u`），对 `floor`/`ceil` 两档均执行真实前向回验，优先选落入目标最佳 pH 窗且误差最小的一档以 `fixed_amount` 写回 `PharmacyAction`。
    * **1s 墙钟分片预算（短暂前缀检查点 + 统一二进广度遍历 + 双上限熔断）**：
        * 所有扫描运行在 `summary_only` 模式下，单次仿真保持 100% 纯同步执行（上限 `1200` tick，单点 `< 1.5ms`），仅在扫描点之间检查墙钟（每 `~16ms` 让出主线程并支持 `AbortSignal` 取消，单测可同步跑完），受墙钟 `MAX_SWEEP_DURATION_MS = 1000` 与次数 `MAX_SWEEP_RUNS = 600` 双上限约束。
        * **单维参数扫描（连续标量区间 / 离散候选缓冲试剂）**：连续标量通过通用 `dyadicFractions()` 序列按端点 → 二分 → 四分 → 八分渐进加密采样（展示前排序，满预算直达 `100–400` 点，提前截断仍保证全区间均匀覆盖，支持一键缩窄区间精扫——步进跟随目标动作的实机合法步进：常规配料/倒液/自由取料缩至 `0.1u`，反应室 `heater_dose_buffer` 保持 `1u` 整数步进）；离散候选缓冲试剂列表按「候选试剂 × 固定或粗扫用量」在同一分片预算内轮询评估并对比纯度与步数。
        * **加料顺序扫描**：针对单行插位 / 枚举最后触发原料 / `N ≤ 4` 排列（`N > 4` 如喷替酸 5 原料时自动关闭全排列，仅保留「枚举最后触发原料」与「单行插位」并提示），先结合容器当前温度、`SPARSE_REACTANT_INDEX` 与 `pre_reaction_other_checks` 做前缀副反应剪枝；若待扫动作为整张 `dispense_batch` 且使用反应室缓冲探针，显式按「拆出最后触发行 + 步间插缓冲 + 计入真实搬运步数」构造候选协议；跨所有可行顺序共用 `dyadicFractions()` 按轮交错推进（反应室缓冲探针走双向有符号轴 `[-maxAcid, +maxBasic]`，普通缓冲药走 `[0, maxDrugAmount]`），结合 `purityDiagnostics` 偏酸↔偏碱方向翻转检测呈现各顺序可达纯度区间。

### 4. 不可变分支树对照表与跨基线一致的 `BeakerSnapshot` 绑定（`src/pharmacy/storage.ts`）

```ts
type ResearchTarget =
  | { id: string; kind: 'single_reagent'; reagentId: string; name: string }
  | {
      id: string;
      kind: 'compound';
      name: string;
      components: Array<{ reagentId: string; targetUnitVolume: number }>;
      containerCategory?: ChemMasterCategory;
      targetUnitCount?: number;
    };

interface ExperimentSummary { // 纯内存派生视图（由 deriveTargetSummary(cachedDerivation, target) 即时计算，不落盘）
  totalSteps: number;
  effectiveSeconds: number;
  minHumanIntervalSeconds: number | null;
  targetPurity: number | null;          // 单药目标纯度，复合目标取各组分最低纯度
  componentMetrics?: Array<{ reagentId: string; unitVolume: number; purity: number }>;
  printedUnitCount?: number;
  hasSandbox: boolean;
  unportedHooksHit: string[];
  primaryImpurityReason: string | null;
}

interface ExperimentTreeNode {
  id: string;
  targetId: string;
  parentId: string | null;
  branchStepIndex: number | null;
  label: string;
  createdAt: number;
  upstreamBaselineCommit: string;
  protocol: PharmacyProtocol; // 唯一不可变事实源（不存 0.25s 逐帧轨迹）
  cachedDerivation?: {        // 可丢弃/按需重算的目标无关仿真缓存（单键 simKey 守卫）
    simKey: string;           // `${baselineCommit}:${ENGINE_DERIVATION_VERSION}`
    snapshotsByBeakerId: Record<string, BeakerSnapshot>;
    printedBatches: PrintedBatch[];
    simStats: {
      totalSteps: number;
      effectiveSeconds: number;
      minHumanIntervalSeconds: number | null;
      hasSandbox: boolean;
      unportedHooksHit: string[];
    };
    primaryImpurityByReagentId: Record<string, string | null>;
  };
}
```

*   **不可变分支树语义与显式依赖删除确认**：
    *   同目标内「保存新分支」或从第 `N` 步「从此步新建分支」（自动先将原稿存为父节点）均追加新节点，永不覆写历史节点；删除同目标中间节点时，子节点自动上挂至祖父节点并将其 `branchStepIndex` 置为 `null`。
    *   **仅作用于 `trees:v1` 的上游删除确认与下游缓存清理**：删除上游节点前扫描 `trees:v1` 的跨目标传递闭包（如 `A → B → C`）；若存在下游树节点引用，弹窗列出受影响下游节点，提供三项选择：「取消」/「仅删此节点（下游保留并在同事务内清空其 `cachedDerivation`，重放时标 `missing_upstream` 待用户重绑）」/「一并删除下游树节点」。删除动作**绝不越界篡改 `workbench:v1` 中其他未打开目标的草稿**（用户切回对应草稿时，既有 `missing_upstream` 与 `nodesById[activeParentNodeId] ?? null` 自然生效）。
    *   支持树形（最大视觉缩进 3 级）与扁平按纯度/步数排序切换，以及按「仅实机可复现 / 含沙盒实验」筛选（沙盒实验挂显式徽章，允许被跨阶段引用且通过 `BeakerSnapshot.taint` 向后继承标示）。
*   **跨目标 `BeakerSnapshot` 绑定与单键缓存解析**：
    *   下游起始烧杯绑定固定 `{ targetId, nodeId, beakerId? }`（默认取上游 `protocol.outputBeakerId`，带 DAG 环检测与最大深度 `≤ 8` 护栏）。
    *   **同步单链解析与异步批量刷新分离**：`resolveUpstreamSnapshot(ref, trees, catalog)` 保持**纯同步**（供 `useMemo` 与 `solvers.ts` 同步调用），按单键 `simKey = "${catalog.baselineCommit}:${ENGINE_DERIVATION_VERSION}"` 命中 `cachedDerivation` 前先执行一次 O(depth ≤ 8) 祖先节点存在性校验（防脏缓存掩盖已删祖先），未命中则在深度 `≤ 8` + `summary_only` 下同步记忆化重放单条祖先链，返回显式判别结果 `{ ok: true, snapshot } | { ok: false, reason: 'missing_upstream' | 'cycle' | 'upstream_failed' | 'beaker_missing' }`；展示层所有与 `ResearchTarget` 相关的对照指标一律经 `deriveTargetSummary(cachedDerivation, target)` 纯函数即时派生。
    *   仅在应用加载或基线/引擎升级后需**批量刷新全量旧基线节点（最多 200 节点）**时，由独立异步分片任务 `refreshOutdatedTreesChunked` 按拓扑序在后台回填 `cachedDerivation`（不篡改已存不可变 `protocol`）；下游对照树提供一键「基于上游新分支衍生对照分支」。
*   **独立存储、双 Key 语义化写回与宽容导入归档**：
    *   使用独立版本化 key（`ss13-chem-sim:pharmacy:workbench:v1`、`ss13-chem-sim:pharmacy:trees:v1`）与共享 `StorageLike` 依赖注入；两份 Key 统一采用语义化读-改-写范式：`updatePharmacyTreesInStorage(updater, storage?)` 配合 `storage` 事件防止已删节点被他页复活，`updatePharmacyWorkbenchInStorage(updater, storage?)` 按 `targetId` 局部合并更新（LRU 上限 `20` 个目标草稿），避免双标签页编辑不同目标时整对象互覆。
    *   设软配额护栏（按 UTF-16 字节 `str.length * 2 ≤ 1 MB`、`≤ 200` 节点），逼近上限时直接剥离 `cachedDerivation` 保住不可变 `protocol`，捕获 `QuotaExceededError` 弹窗提示导出 JSON 备份。
    *   JSON 导出子集时自动打包上游依赖闭包；导入采用白名单字段重建（拒绝 `__proto__` / `constructor` / `prototype` 键、单文件 `≤ 2 MB`、忽略外部携带的 `cachedDerivation` 按需重算），仅丢弃自身 Schema 损坏的节点；若某合法下游节点的上游缺失，保留该下游节点并在导入报告中标明 `missing_upstream` 供用户重绑（不误删完好下游协议）。

### 5. 前端 UI 布局、交互规约与跨模式导出桥接（`src/pharmacy/components/` & `exportBridge.ts`）

沿用主站暗色医疗 HUD 视觉变量（共享 `src/styles/tokens.css` 与 `src/styles/shared.css`，独立 `.ph-*` 作用域样式），在 `> 1024px` 视口下采用 `100dvh` 独立列滚动双栏布局（重点保障 `1280×800` 与 `1440×900` 不挤压、不溢出），`≤ 1024px` 降级为自然单列并显示右下角「查看诊断与对照」悬浮跳转按钮。

#### 5.1 整体线框与区域分工

| 左栏：动手与编辑（`~44%`） | 右栏：常驻诊断与对照区（`~56%`） |
| :--- | :--- |
| **顶栏（全宽）**：研究目标切换器（单药/复合）\| 撤销/重做 \| 步进 `[+0.25s][+1s][+5s][推至完成]` \| `[▶ 1x实时演练]` \| `[保存新分支]` \| `[JSON归档]` \| `[重置]` | |
| **1. 常驻烧杯托盘**：多杯卡片（60/120/150/180/油桶 200/蓝空 300/低温静滞 60u）、容量条、温/pH、主组分纯度、`[+新杯]`、`[绑定上游起点]` | **1. 置顶：产物纯度与不纯归因卡**：观测容器切换、总步数、反应内最短间隔、失真与随机 `prob()` 提示；各产物产量/最终纯度%/反相态及四维不纯归因 |
| **2. 主 Tab（4 选 1）**：<br>- `手操`：6 设备子 Tab（分配/磨粉/反应/HPLC/ChemMaster/互倒）<br>- `工艺轴`：内联配料卡 + 步进 + 前瞻目标 pH 逆求 + 1s 扫描 + 分支<br>- `配方`：~500 配方/依赖树下钻/多配方切换/按产量装入<br>- `成品`：ChemMaster 分装批次/烧杯/双通道导出 | **2. 紧凑过程曲线**：默认仅常驻 1 张「温度 & pH 曲线」（叠加目标最佳带/过热线与最多 4 条对照虚线）；组分/纯度曲线收为可选切图或折叠 |
| | **3. 下半区 Tab（3 选 1，默认实验对照树）**：`[实验对照树]` `[当前烧杯切片]` `[事件日志]` |

#### 5.2 各交互区域详细规约

1. **顶栏（Header）**：
    * **研究目标选择器**：切换当前研究目标（单药或自定义复合目标如「脑伤复合贴片：`10u 神经碱 + 10u 甘露醇` × 9 张」），自动切换对应目标的实验对照树与草稿上下文；提供轻量内存级协议撤销/重做（`Ctrl+Z` / `Ctrl+Y`，上限 50 步）。
    * **推进控制条（正交分离只读游标与 `1x` 实时演练）**：离散推进（`+0.25s`、`+1s`、`+5s`、「推进至完成」）追加至协议末尾；`▶ 1x 实时演练` 仅在协议末尾启动临时演练会话（若游标在历史步则提示先显式新建分支），启动前统一执行“通电反应室留有非焦点杯时先 `eject`”局部规则保证与离线重放同构，演练期间在内部工作态推进而不高频写盘或入撤销栈，监听 `visibilitychange` 切后台自动暂停，仅在暂停、中途手操或反应结束时一次性原子折叠为单条 `wait_seconds` + 操作写入协议。
    * **存档与分支操作**：「保存新分支」、JSON 归档导入/导出弹窗、重置工作区。
2. **左栏常驻烧杯托盘（Beaker Tray）**：
    * 卡片展示台面全部烧杯（60/120/150/180/油桶 200/蓝空 300/低温静滞 60u）、容量条、温/pH、主要组分纯度与所在机台徽章；区分「当前操作杯」「图表观测杯」与协议的「正式输出杯（`outputBeakerId`）」；支持新建烧杯与配置起始来源（空白 / 绑定上游 `BeakerSnapshot` [可选杯号] / 自由取料初始态）。
3. **左栏 4 主 Tab**：
    * **Tab 1「手操」**：顶部 6 子 Tab（分配器 [T1–T4 + Emag + 自由取料]、磨粉机 [列表内直显各原料入杯默认 `creationPurity`%]、反应室 [温控/空机关电 + 初始满槽 `200u`（酸/碱各上限 `100u`）缓冲槽 + 单槽补槽 + 前瞻目标 pH 逆求]、HPLC [谱峰预览 + 逆产物/随机 `mass` 避峰风险高亮]、ChemMaster 3000 [2 烧杯零件缓冲 + 7 类容器批量打印，含 `medbottles`/`hypos` 双档规格]、烧杯互倒），各机台动作直接绑定当前选中烧杯并支持显式 `eject_beaker`；
    * **Tab 2「工艺轴」**：配料卡支持行内编辑（启停、快搜换药、数值微调、自由取料纯度/温度、拖拽调序、一键「拆出为后一步」），各步骤旁以只读徽章呈现自动合成的最小搬运步数；支持步间快捷插步与显式 `eject_beaker`、前瞻目标 pH 逆求、1s 分片预算下的单维参数扫描（连续/离散候选试剂）与加料顺序扫描抽屉（进度条、取消按钮与一键缩窄区间精扫，步进跟随目标动作实机合法步进）、只读检视游标条、显式「从此步新建分支」以及失效步高亮与后续 `suspended` 折叠态；
    * **Tab 3「配方」**：
        * 全量 ~500 配方检索与逆产物来源反向检索（如搜 `巴美坦` 显示由 `沙丁胺醇 < 25%` 反相生成并可一键下钻）；
        * 递归前体依赖树支持树内点击任意前体逐层下钻 + 顶部面包屑回溯（如 `喷替酸 > 氰化物 > 油`）、多配方物质（如 `convermol`、`lye`）按主产物占比/无环优先排序并提供「N 条配方」切换下拉、分配器可直出原料保留「查看合成配方」折叠入口；
        * 提供最佳 pH/温度/过热窗口卡片、上游自定义 proc 源码片段按需异步查看入口（纯文本渲染）、「锁定参考带到右图」，以及按目标产量/倍率与选定烧杯（或新杯）一键装入工艺：普通原料线性缩放、催化剂固定最小触发量、按分配器/磨粉机/合成前体（匹配台面已有烧杯生成 `pour` 或列示缺失前体用量，仅勾选“沙盒直出前体”时生成自由取料行）三路分流，并校验子集顺序防提前副反应（无室温无副反应序时保留原序并警示，超目标烧杯余容时提示更换或新建更大烧杯）；
    * **Tab 4「成品」**：集中展示 ChemMaster 批量成品与台面成品烧杯，固定按单份触发双通道安全导出（台面烧杯/药瓶支持选择投递途径）。
4. **右栏常驻诊断与对照区（Persistent Observation & Diagnosis Pane）**：
    * **置顶区：产物纯度与不纯归因卡（最高视觉优先级）**：
        * 顶部一行：观测容器选择器、总步数、反应期内最短手操间隔、运行时失真标记徽章（仅当实际调用未移植且未核验的钩子时亮起）、随机 `prob()` 命中与种子切换徽章；
        * 核心表：列出当前观测容器（或目标产物）中**每种产物的产量、最终纯度%、是否低于 `inverse_chem_val`（附预期逆产物与逆纯度）**，并在每条产物下给出结构化**不纯原因拆解**：① pH 偏离因素（平均 `delta_ph`、偏酸/偏碱方向及窗外产率占比）；② 底物纯度拉低（定位具体低纯度原料或缓冲药物）；③ 热/惩罚/怪癖因素（`overheated`、`overly_impure`、`REACTION_CLEAR_INVERSE` 或 `purity == 0` 回退）。
    * **中段区：紧凑过程曲线（默认只常驻「温度 & pH 曲线」）**：复用泛型化后的 `ChartSvgFrame` 与亚秒/秒级 `computeTimeTicks`（超 `400` 点执行保极值降采样），默认只展示 **1 张紧凑「温度 + pH 曲线」（叠加目标配方最佳 pH 带、起反应/最佳/过热温度线，以及最多 `4` 条勾选实验对照树分支虚线）**；纯度随时间变化图与组分体积曲线收为图表顶栏的「切图 / 展开全图」可选项（支持一键折叠图表区，保障 `1280×800` 下诊断卡与对照树不被挤压或遮挡）。点击或拖动图表同步移动只读检视游标。
    * **下半区 3 Tab（默认打开「实验对照树」）**：
        * `实验对照树`：展示当前研究目标的不可变分支树（树形缩进最多 3 级，一键切「扁平按纯度/步数排序」，支持按实机/沙盒筛选）；单药目标展示目标产量、纯度与主要不纯原因标签，复合目标展示多组分各自单份用量/纯度与成品份数；每行支持勾选虚线叠图（≤4）、一键载回、删除剪枝（同目标子节点自动上挂并置空 `branchStepIndex`；存在跨目标树节点依赖时弹窗提供「取消 / 仅删此节点（下游标 `missing_upstream` 待重绑）/ 一并删除下游树节点」），以及跨目标「基于上游新分支衍生对照分支」；
        * `当前烧杯切片`：当前游标时刻的逐组分表（用量、实际纯度%、反相阈值与预期逆产物纯度、分子量 `mass` 及随机标注、单组分 `ph`）、活跃平衡反应状态（`delta_t`/`delta_ph`/放热/pH 偏移）与「复制诊断 JSON」按钮；
        * `事件日志`：按时刻分组记录反应启停、过热/爆炸、HPLC 提纯、随机 `prob()` 判定与未移植 proc 触发，点击跳转对应时刻，未移植 proc 条目提供「查看上游 `.dm` 片段」异步纯文本弹窗。

#### 5.3 跨模式导出桥接（`src/pharmacy/exportBridge.ts`）

* **单份容器转换（单 `groupId`）**：从台面烧杯或 `ChemMaster` 批量打印成品中固定导出 **1 份**容器（例如 `9` 张 `20u` 复合贴片中导出 `1` 张 `10u 神经碱 + 10u 甘露醇`；多份叠加可在主站直接复制该给药组），同容器多组分共享同一 `groupId`（`1`）。投递途径映射：ChemMaster 药丸→`INGEST`、缓释贴片→`PATCH`、注射小瓶/自动注射笔/飞镖→`INJECT`、药瓶/试管及台面烧杯允许用户在导出弹窗自选投递途径（口服 `INGEST`、贴片 `PATCH` 或手抽注射器 `INJECT`；手抽注射器仅作为台面烧杯/药瓶的投递途径选项，并非 ChemMaster 打印类别）。
* **导出审计弹窗**：导出前返回结构化审计对象 `{ mappedDoses, droppedNonMedical, clampedBounds, crossInverseThresholdWarnings, invertedReagentIds }` 弹窗确认：
    * 主站 `REAGENTS` 未收录的非代谢试剂显式列出并过滤（`REAGENTS` 已由 `docsSync.test.ts` 锁定与主站分享索引 1:1 对齐）；若 `mappedDoses` 为空则禁用导出按钮并提示无可用代谢药物；
    * 将主站 `DOSE_BOUNDS.volume.min` 下调至 `0.01`（对齐上游 `CHEMICAL_VOLUME_ROUNDING = 0.01`，与 `scenarioShare.ts` 的 `0.01` 编码精度及 `regimenStorage.ts` 的 `.toFixed(2)` 兼容），覆盖 `DOSE_BOUNDS`（剂量 `[0.01u, 500u]`、纯度 `[0.05, 1]`、温度 `[5K, 1200K]`）的夹取提示及特定载体容量提示；当纯度下界被上夹至 `0.05` 且跨越某药 `inverseChemVal` 时发出显式跨反相阈值预警；
    * **已转化 vs 未转化逆产物边界**：已在烧杯（`REACTION_CLEAR_INVERSE` / `inversing_buffer`）或 HPLC 运行时转化为 `inverseChemId` 的组分（由 `ReagentInstance.convertedFromInverse` 运行时标记记录，避免把直接合成的双身份试剂如 `blacktar_liquid` 误标为反相产物），直接按现试剂 ID 与当前纯度导出并记入 `invertedReagentIds`；杯内仍为低于 `inverse_chem_val` 但尚未转化的源试剂，原样导出源试剂 ID 与低纯度交由主站入体反相。
* **双通道写回安全**：
    * 保存至给药方案库：调用共享 `updateSavedRegimensInStorage` 即时重读合并写回；在常驻挂载于 `RegimenPanel` 内部的 `SavedRegimensDrawer.tsx` 中增补 `window` `storage` 事件监听，确保双标签页同开不互相覆盖。
    * 在主代谢模拟器中打开：基于 `window.location.href` 显式执行 `url.searchParams.delete('mode')`（兼容 `base: './'` 子路径），再调用 `scenarioShare.ts` 的 `buildScenarioShareUrl(scenario, cleanedHref)` 生成不含 `mode` 参数的 `#s=...` 链接并以 `window.open(shareUrl, '_blank', 'noopener')` 打开新标签页。

--------------------------------------------------------------------------------

## Alternatives Considered

### Alternative A: 使用 URL Hash 路由（`#/lab`）或 Vite 多入口（`pharmacy/index.html`）承载隐藏页

*   **Pros**: URL Hash 零服务端配置；Vite 多入口可实现构建产物物理路径彻底分离且 URL 不含查询参数。
*   **Cons**: 主站 `getScenarioHistoryUrl` 会直接覆盖整个 `#hash`，且未来制药页如需 Hash 分享会与路由冲突；Vite 多入口需改动 `vite.config.ts` 多页打包，且未来开放为站内无刷新双模式切换时改造成本高于单 SPA。
*   **Reason for Rejection**: URL Hash 与主站 `#s=` 状态同步冲突，Vite 多入口会提高单 SPA 双模式切换的改造成本；Query 参数 `?mode=pharmacy` 配合顶层 `React.lazy` 同时规避了 Hash 覆盖冲突与多页打包复杂度。

### Alternative B: 沿用三栏工作台布局

*   **Pros**: 与现有主代谢模拟器在 `> 1180px` 下的三栏骨架形式统一，无需设计新的双栏结构。
*   **Cons**: 制药场景同时包含多烧杯、6 类设备、工艺轴、配方树、产物纯度归因、温/pH 曲线与实验对照树，强塞三栏会导致单栏宽度不足、面板互相挤压。
*   **Reason for Rejection**: 信息密度超出三栏承载上限，采用左 4 Tab（常驻烧杯托盘）+ 右常驻诊断与对照的双栏布局可在 `1280×800` 与 `1440×900` 下保持各面板可读。

### Alternative C: 支持多机器并行时钟操作（后台挂机）

*   **Pros**: 可以模拟玩家同时在反应室加热杯 A、在 HPLC 提纯杯 B 且同时操作分配器配杯 C 的并行手法。
*   **Cons**: 与步进研究模式及静态空闲冻结语义直接冲突（配杯 C 时杯 A 是否走表难以自洽），且显著抬高时间轴 UI 与状态机复杂度。
*   **Reason for Rejection**: 多机并行时钟会引入多轨时间轴复杂度并破坏静态空闲冻结与最简路径步数的可验证性，因此限定为单线顺序步骤流。

### Alternative D: 修正上游 DM 边界怪癖并补充分配器电量及磨粉机物品采集体系

*   **Pros**: 逻辑更贴近理想化化学直觉（如 `REACTION_INSTANT` 遵循 pH 窗口、`0` 纯度不回退默认值），电量与物品表更贴近站内完整资源链路。
*   **Cons**: 修正上游实机 bug 会导致模拟器算出的纯度、触发条件与天关13 实机结果不一致，破坏“研究 SS13 游戏内玩法”的核心定位；模拟电量与提取全库物品/矿石表会成倍膨胀数据维护面。
*   **Reason for Rejection**: 理想化修正与上游实机结果失真冲突，外围电量与物品采集对配方纯度与最简路径研究收益极低但维护成本翻倍。

### Alternative E: 缩减首期范围（分期交付 / 砍掉非医疗配方、机台 UI 或将反算与扫描推迟至二期）

*   **Pros**: 可削减首期代码量与数据提取范围，先用极简引擎验证核心公式。
*   **Cons**: 巴美坦逆产物 HPLC 提纯、复合贴片 ChemMaster 分装、喷替酸多前体探索、前瞻目标 pH 逆求与参数扫描共用同一套 `PharmacyProtocol`、降级器与 `ExperimentTreeNode` 数据结构；分期加装会导致协议 Schema、对照树索引与双栏 UI 反复返工。
*   **Reason for Rejection**: 避免数据结构与 UI 二次重构成本，选择一次规划完整闭环并通过「离线提取 → 引擎黄金单测 → 桥接 → UI」分层逐块验收来控制交付复杂度。

### Alternative F: 沿用单一匿名基准（`baselineResult`）或引入 `+0.5s/+1.0s` 手速延迟压测

*   **Pros**: 单内存基准零存储成本；延迟扰动压测可自动评估反应窗手速容错。
*   **Cons**: 单一匿名基准无法持久化多组缓冲剂/配比的跨会话横向对照与多阶段上游绑定；延迟扰动压测会增加额外状态分支与解释成本，而反应期最短手操间隔指标与 `1x` 实时演练已可验证实机操作节奏可行性。
*   **Reason for Rejection**: 单匿名基准不满足多方案跨阶段持久化对照需求；延迟扰动压测的边际价值不足以覆盖其 UI 与模型复杂度增量。

### Alternative G: 其他离线数据形态（单 JSON 内联源码片段 / 静态 TS 大数组模块）

*   **Pros**: 单 JSON 无需异步分片；静态 TS 模块具备编译期全量字面量检查。
*   **Cons**: 单 JSON 内联数百段上游 `.dm` 原文会膨胀药房首包；静态 TS 大数组会拖慢 `tsc --noEmit` 与 IDE 语言服务响应。
*   **Reason for Rejection**: 拆分为运行时数值主 JSON（`catalog.generated.json`）与按需异步加载的钩子片段分片（`hook-snippets.generated.json`），兼顾药房首包体积与 TypeScript 编译速度。

### Alternative H: 可原地覆写实验对照树条目 / 上游分叉自动全量克隆下游 / 不分目标单棵项目大树

*   **Pros**: 原地覆写行数少；自动克隆下游省去一次手动衍生点击；单棵大树无跨表引用概念。
*   **Cons**: 原地覆写易误毁旧实验并导致下游静默漂移；上游高频试错时全量自动克隆下游会按组合数量级产生大量废弃副本；单棵大树混排不同阶段目标导致纯度列无法统一对齐排序，且通用前体难以跨药复用。
*   **Reason for Rejection**: 按研究目标分表的不可变分支树在防误覆写、控制副本膨胀与跨药复用通用前体之间取得了更优平衡。

### Alternative I: 右栏常驻 2 联或 4 联曲线（将“纯度-时间曲线”作为常驻主图）

*   **Pros**: 当反应中途纯度先高后骤降时，常驻纯度-时间曲线无需切图即可直接定位纯度拐点时刻。
*   **Cons**: 制药研究者最常直接排查的是「每种产物的最终纯度以及不纯归因（pH 窗外偏离、底物平均纯度拉低、过热/反相惩罚）」，纯度随时间的细粒度折线次之；常驻多张图在 `1280×800` 下还会严重挤压下方实验对照树。
*   **Reason for Rejection**: 置顶「产物纯度与不纯归因卡」+ 默认仅常驻 1 张紧凑「温度 & pH 曲线」（纯度-时间与组分曲线收为切图可选项）在有限视口高度内提供更高信息密度。

### Alternative J: 将参数扫描与旧基线重算放入 Web Worker 后台线程

*   **Pros**: 计算完全脱离 UI 主线程，即使极端慢反应也不会阻塞帧渲染。
*   **Cons**: 需增加 Vite Worker 打包配置、结构化克隆/同步 `catalog.generated.json` 到 Worker 上下文以及异步消息协议与取消状态机；而单次 `summary_only` 仿真仅 `< 1.5ms`，主线程保持单点纯同步执行、仅在扫描点之间按 `~16ms` 墙钟让出并配合 `AbortSignal` 即可保持 UI 响应且零数据序列化开销。
*   **Reason for Rejection**: 在 `1000ms` 预算上限下，主线程时间分片共享内存目录的实现复杂度显著低于 Web Worker 且同样满足无卡顿交互预算。

### Alternative K: 使用 `IndexedDB` 替代 `localStorage` 持久化对照树与草稿

*   **Pros**: 存储容量远超 5 MB 同源上限，且原生异步不阻塞主线程。
*   **Cons**: 异步事务 API 会大幅抬高存储层与单测桩（`StorageLike`）复杂度，且本设计明确不存逐帧轨迹、单节点 `< 3 KB`、总配额软上限 `1 MB / 200 节点` 完全落在 `localStorage` 安全余量内，并与主站 `scenarioStorage.ts`/`regimenStorage.ts` 保持同一同步存储范式。
*   **Reason for Rejection**: 现有数据量级远未触及 `IndexedDB` 收益拐点，沿用独立命名空间的 `localStorage` + 配额护栏 + JSON 归档导出更简洁可测。

### Alternative L: 引入外部完整 DM AST 工具（如 SpacemanDMM）替代扩展轻量 `scripts/upstream-dm-parser.ts`

*   **Pros**: 具备完整 BYOND 预处理与 AST 解析能力，可处理任意复杂宏展开与语法糖。
*   **Cons**: 引入额外 Rust/原生二进制工具链依赖，会增加开发环境配置与 CI/Nix 离线维护成本；而化学房配方 `.dm` 结构高度规整，配合保守白名单钩子分类与 `pharmacy:audit` 人工指纹审计足以控制解析偏差风险。
*   **Reason for Rejection**: 避免引入重型外部解析器工具链依赖；以扩展既有 `upstream-dm-parser.ts` + 保守白名单分类 + 离线单测守卫实现更低维护成本。

### Alternative M: 在 `PharmacyProtocol` 中全量显式维护 `insert`/`eject`/`replace` 槽位动作

*   **Pros**: 协议与底层机台搬运 1:1 映射，无需 `lowerProtocolToMachineOps` 编译层。
*   **Cons**: 用户在工艺轴行内拆步、插步、禁用或拖拽调序时，手工维护的插/取杯样板步极易失配报错，显著增加工艺探索摩擦。
*   **Reason for Rejection**: 机台动作显式绑定目标烧杯 + 确定性降级编译（仅保留显式 `eject_beaker` 用于刻意避热移杯）在保持搬运步数精确可审的同时消除了手工维护槽位样板步的编辑摩擦。

--------------------------------------------------------------------------------

## Non-Functional Requirements

*   **性能与渲染延迟预算**：
    *   主代谢模拟器 `/` 首屏零打入 `src/pharmacy/` 代码与数据资产（顶层分发壳与共享层变更增量 `< 2 KB` gzip）且无新增懒加载请求瀑布（仅 `src/pharmacy/` 位于 `React.lazy` 动态分包内）。
    *   制药引擎单次无状态全量重算在常规 200s 以内工艺下控制在 `< 15ms`；参数扫描、加料顺序扫描与旧基线批量重算均运行在 `summary_only` 模式（单次仿真纯同步执行，扫描点之间每 `~16ms` 让出主线程并支持取消），受墙钟 `MAX_SWEEP_DURATION_MS = 1000` 与次数 `MAX_SWEEP_RUNS = 600` 双硬上限约束；单次仿真硬熔断 `MAX_SIM_TICKS = 4800`（扫描模式默认 `1200` tick），`wait_until` 默认 `maxSeconds = 300s` 超时返回 `wait_timeout`；SVG 曲线超出 `400` 点执行保极值降采样，虚线叠加硬上限 `4` 条。
*   **浏览器存储配额与跨模式安全**：
    *   药房 `localStorage` 独立命名空间（`ss13-chem-sim:pharmacy:workbench:v1`、`ss13-chem-sim:pharmacy:trees:v1`），不存储 `0.25s` 逐帧轨迹，单节点 `< 3 KB`；设软配额上限（按 UTF-16 字节 `str.length * 2 ≤ 1 MB`、`≤ 200` 节点，`workbench:v1` LRU 保留最多 `20` 个目标草稿），逼近上限剥离 `cachedDerivation` 保住不可变 `protocol`；捕获 `QuotaExceededError` 后通过 Toast 提醒导出 JSON 备份，避免耗尽同源 5 MB 配额连带破坏主站保存。
    *   主站 `SAVED_REGIMENS_STORAGE_KEY` 与药房 `pharmacy:trees:v1` / `pharmacy:workbench:v1` 均采用语义化读-改-写（`updateSavedRegimensInStorage` / `updatePharmacyTreesInStorage` / `updatePharmacyWorkbenchInStorage`）+ `storage` 事件同步，防止双标签页静默覆盖与删除复活。
*   **构建、依赖与文档卫生**：
    *   按需引入 npm 依赖（如确实新增并导致 `bun.lock` 变化，须同步运行 `nix develop -c bun2nix -o bun.nix` 更新离线依赖锁，保障 `nix build` 通过）。
    *   `flake.nix` 在无 `../Tianguan13` 的离线沙箱内必须构建通过；新增文档遵守 `docsSync.test.ts` 卫生规则（仅相对路径、无绝对路径与 `#L` 源码行号锚点）。
*   **发布与回滚安全**：
    *   `?mode=pharmacy` 为无公开入口的隐藏路由，未知 `mode` 参数静默回退主代谢模拟器；回滚只需移除 `src/Root.tsx` 的 `?mode=pharmacy` 分支，不影响主站 `#s=` v1–v3 编解码与既有本地存档。

--------------------------------------------------------------------------------

## Risks & Mitigations

| 风险类别 | 风险描述 | 缓解措施 |
| :--- | :--- | :--- |
| **安全（JSON 导入与 `.dm` 渲染）** | 外部导入的 JSON 归档可能包含 `__proto__` / `constructor` / `prototype` 原型污染键、超大体积或深层嵌套引发解析 DoS；上游 `.dm` 原始片段若误用 `dangerouslySetInnerHTML` 存在 XSS 风险。 | JSON 导入采用严格白名单字段重建（显式丢弃原型键、限制单文件 `≤ 2 MB`、节点 `≤ 200` 与 DAG 深度 `≤ 8`）并做单节点容错（仅丢弃自身损坏节点，合法下游保留并标 `missing_upstream`）；`hook-snippets.generated.json` 源码片段全部以 React 纯文本节点渲染，禁止 HTML 注入。 |
| **多标签页并发与失效模式** | 双开 `?mode=pharmacy` 时并发写入 `pharmacy:trees:v1` 或 `workbench:v1` 会引发覆盖或删除复活；上游基线更新或存档损坏可能导致跨阶段上游节点重放失败或缺失。 | `pharmacy:trees:v1` 与 `workbench:v1` 分别通过语义化 `updatePharmacyTreesInStorage` / `updatePharmacyWorkbenchInStorage` 读-改-写 + `storage` 监听避免覆盖与复活；同步 `resolveUpstreamSnapshot` 返回 `{ ok: false, reason }` 判别结果做隔离标红阻断，不崩溃整棵实验对照树。 |
| **轻量 DM 解析器脆弱性与静默失真** | 上游 `../Tianguan13` 若修改基类/自定义钩子逻辑或新增未知 proc，轻量解析器难以静态保证语义等价。 | 提取器按真实 BYOND 分发语义先找最近声明者，再仅沿 `..()` 追溯上层（含是否抵达基类 `/datum/chemical_reaction`）客观采集声明者链；所有免告警声明者（`CUSTOM_HOOK_REGISTRY` 与 `VERIFIED_COSMETIC_HOOKS`）与 25 份核心 `.dm` 一并纳入 `pharmacy:audit` SHA-256 指纹审计，未登记声明者一律触发运行时失真告警。 |
| **统一基线耦合成本** | 药房与主代谢模拟器共享全局 `UPSTREAM_BASELINE.commit`，未来主站执行单药上游同步时，若同步提交恰好改动药房核心 `.dm` 文件，需要联动完成 `pharmacy:gen` 与 `pharmacy:audit` 核对签收。 | 该强一致约束属于有意接受的统一维护策略：通过 `pharmacy:gen` 自动刷新静态目录、仅在 `pharmacy:audit` 检出核心文件指纹实际变更时才需人工同步引擎并 `--stamp`，日常仅参数更新可一键完成。 |
| **单期全量交付复杂度与低端设备上限** | 一次落地 500 配方、6 类设备、求解器与跨目标对照树交付面较大；低端设备在 `1000ms` 预算内可能触发扫描提前截断。 | 实施按「离线提取 → FermiChem 引擎与上游黄金回归单测 → 存储/导出桥接 → UI」四层验收；扫描器采用短暂前缀检查点 + 二进分层/轮询广度遍历，即使提前截断仍保持全区间与全顺序均匀覆盖并展示截断提示。 |

--------------------------------------------------------------------------------

## Additional Resources

*   项目现行架构与不变量：[docs/ARCHITECTURE.md](../ARCHITECTURE.md)
*   上游源码路径检索缓存：[docs/UPSTREAM_CACHE.md](../UPSTREAM_CACHE.md)
*   内置代谢试剂索引：[docs/REAGENT_INDEX.md](../REAGENT_INDEX.md)
*   上游 `Tianguan13` 25 份化学机制、设备与容器核心源码（均为相对 `Tianguan13` 根目录路径）：
    *   `code/modules/reagents/chemistry/`: `equilibrium.dm`、`recipes.dm`、`reagents.dm`、`holder/holder.dm`、`holder/properties.dm`、`holder/reactions.dm`、`reagents/reaction_agents_reagents.dm`、`reagents/catalyst_reagents.dm`、`machinery/chem_dispenser.dm`、`machinery/chem_heater.dm`、`machinery/chem_mass_spec.dm`、`machinery/chem_master.dm`、`machinery/reagentgrinder.dm`
    *   `code/_globalvars/lists/reagents.dm`
    *   `code/modules/reagents/reagent_containers/`: `cups/_cup.dm`、`cups/bottle.dm`、`jerrycan.dm`、`pill.dm`、`patch.dm`
    *   `modular_zubbers/`: `code/modules/reagents/chemistry/machinery/chem_dispenser.dm`、`master_files/code/modules/reagents/reagent_containers/cups/_cup.dm`、`code/modules/reagents/reagent_containers/cups/bottle.dm`、`code/modules/pen_medipens/pen_medipens.dm`
    *   `modular_skyrat/`: `modules/hyposprays/code/hypovials.dm`、`modules/medical/code/smartdarts.dm`

## Future Improvements

*   **主代谢模拟器与制药工作台无刷新来回切换与联合比对**：当制药页结束隐藏状态正式对外开放时，可在 `src/Root.tsx` 顶层增加模式切换栏，允许用户在代谢模拟器与制药工艺台间来回切页（依托本期预留的独立 `localStorage` 草稿、独立 `.ph-*` 样式作用域与完整卸载清理），并支持将制药页产出的某分支成品一键热同步至主代谢模拟器做联合对比。
*   **UI 密度与窄屏交互细化**：按实机使用反馈评估 `1280×800` 下顶栏步进条下移至图表区、磨粉机并入加料台分组、烧杯互倒并入托盘快捷操作以及配料卡紧凑次行排布。
*   **工艺链接分享（`?mode=pharmacy#p=...`）**：待 `PharmacyProtocol` schema 稳定后，可仿照主站 `scenarioShare.ts` 增补紧凑二进制 Hash 分享编码，与 `?mode=pharmacy` 查询参数正交互不覆盖。

--------------------------------------------------------------------------------

## Detailed Implementation Plan

### Execution Phases & Checkpoints

实施划分为 **5 个增量阶段**，每个阶段完成后仓库均保持可编译、可构建、单测全绿（严禁中途引入悬空导入或导致 `docsSync.test.ts` 失败）：

| Phase | 目标范围 | 阶段结束必须通过的 Checkpoint |
| :--- | :--- | :--- |
| **Phase 1** | 共享层基础设施与主站并发安全（存储、RNG 快照、图表泛化、共享 UI 基元、`DOSE_BOUNDS.volume.min = 0.01`） | `bun run typecheck && bun run test && bun run build` |
| **Phase 2** | 离线提取管线、数据层类型、双 JSON 资产与只读目录（含提取/目录纯离线单测） | `bun run pharmacy:gen && bun run typecheck && bun run test` |
| **Phase 3** | FermiChem 确定性引擎、配方装入规划、求解器、黄金回归单测与上游指纹审计（`pharmacy:audit`） | `bun run typecheck && bun run test && bun run pharmacy:audit` |
| **Phase 4** | 制药存储（不可变树 / 显式依赖删除确认 / 双 Key 语义写回）、跨模式导出桥接与对应单测 | `bun run typecheck && bun run test` |
| **Phase 5** | 制药工作台 UI、顶层 `Root.tsx` 接入、模式根作用域样式隔离、删除 `src/styles/index.css` 并同步 `docs/ARCHITECTURE.md` / `docsSync.test.ts` | `bun run typecheck && bun run test && bun run build` + `dist/assets/` 分包检查 + 浏览器 E2E |

---

### Target Files & Actionable Steps by Phase

#### Phase 1: 共享层基础设施与主站并发安全

##### 1. `src/utils/storage.ts` (Create) & `src/engine/scenarioStorage.ts` (Modify)
*   **Actionable Steps**:
    *   将 `StorageLike` 类型与 `resolveStorage()` 从 `src/engine/scenarioStorage.ts` 抽离至无业务依赖的 `src/utils/storage.ts`，避免 `regimenStorage.ts` 与 `src/pharmacy/storage.ts` 间接引入 `scenarioShare.ts`。
    *   `src/engine/scenarioStorage.ts` 改为从 `../utils/storage` 导入并保留重导出，向后兼容既有调用方。

##### 2. `src/engine/constants.ts` (Modify)、`src/engine/regimenWarnings.ts` (Modify)、`src/components/regimen/DoseGroupCard.tsx` (Modify) & `src/components/RegimenPanel.tsx` (Modify)
*   **Actionable Steps**:
    *   将 `src/engine/constants.ts` 中 `DOSE_BOUNDS.volume.min` 由 `0.1` 下调至 `0.01`（对齐上游 `CHEMICAL_VOLUME_ROUNDING = 0.01`，与 `scenarioShare.ts` 的 `writeCompactNum` `×100` 精度及 `regimenStorage.ts` 的 `.toFixed(2)` 兼容），使非反应态成品中所有合法组分均满足主站剂量下限（`≥ 0.01u`）。
    *   同步将 `src/engine/regimenWarnings.ts`（`formatGroupCapBadge`）、`src/components/regimen/DoseGroupCard.tsx`（折叠总体积摘要）与 `src/components/RegimenPanel.tsx`（拖拽浮层总体积）中 3 处 `toFixed(1)` 统一为 `toFixed(2)`，避免 `0.01–0.04u` 微量单药容器显示为 `0/40u`。

##### 3. `src/engine/rng.ts` (Modify)
*   **Actionable Steps**:
    *   保持既有 `createRng(seed)` 行为与签名不变，返回类型扩展为可调用子类型 `StatefulRng = (() => number) & { getState: () => number }`（兼容既有 `SimContext['rng']`）。
    *   新增 `createRngFromState(state: number): StatefulRng`：内部直接使用 `let s = state >>> 0;`（不加 `|| 1`，确保 Mulberry32 回绕到状态 `0` 时仍实现比特级复现），供 `solvers.ts` 单次扫描内短暂前缀检查点复用。

##### 4. `src/engine/regimenStorage.ts` (Modify) & `src/components/regimen/SavedRegimensDrawer.tsx` (Modify)
*   **Actionable Steps**:
    *   在 `src/engine/regimenStorage.ts` 中为 `loadSavedRegimensFromStorage(storage?)` 与 `saveRegimensToStorage(list, storage?)` 增加可选 `storage?: StorageLike | null` 参数，`saveRegimensToStorage` 返回写盘是否成功的 `boolean`；新增读-合并-写辅助 `updateSavedRegimensInStorage(updater: (latest: SavedRegimen[]) => SavedRegimen[], storage?: StorageLike | null): { ok: boolean; list: SavedRegimen[] }`（写盘前重新读取最新存储再应用 `updater`，降低双标签页覆盖风险）。
    *   在 `src/components/regimen/SavedRegimensDrawer.tsx`（常驻挂载于 `RegimenPanel.tsx`）新增 `window.addEventListener('storage', ...)`，监听 `e.key === SAVED_REGIMENS_STORAGE_KEY || e.key === null` 即时刷新 `savedRegimens`；将全部 5 处写盘路径（`handleSaveCurrent`、`handleOverwriteRegimen`、`handleDeleteRegimen`、`applyImportedText` 以及覆盖后的撤销回调——撤销回调改为按被覆盖条目 ID 语义回滚单条记录而非回写旧整表快照 `prevSaved`）统一改走 `updateSavedRegimensInStorage`。

##### 5. `src/components/charts/chartUtils.ts` (Modify) & `src/components/charts/ChartSvgFrame.tsx` (Modify)
*   **Actionable Steps**:
    *   将 `HoverState`、`ChartPointerHandlers`、`computeTooltipStyle` 以及 `ChartSvgFrameProps`（补充导出）统一泛化为 `<TChartId extends string = ChartId>`（保留 `ChartId = 'health' | 'reagents' | 'organs' | 'vitals'` 为默认泛型参数）。
    *   扩展 `computeTimeTicks(maxTime: number)`：当 `maxTime <= 15` 时支持 `0.5s` / `1s` / `2s` / `3s` 细粒度刻度；导出 `formatTimeTick(t: number): string`（整数输出 `${t}s`，小数输出 `${Number(t.toFixed(2))}s`），并在 `ChartSvgFrame.tsx` 中替换硬编码的 `{t}s`（同时支持可选 `formatTimeLabel` prop）。
    *   新增保极值（拐点）降采样纯函数 `downsamplePoints<T>(points: readonly T[], maxPoints: number, getY: (p: T) => number): T[]`：采用分桶 min/max 极值保留法（恒保留首尾点，每桶按原始顺序保留最小与最大 `y` 点），避免窄温峰/pH 拐点被平滑丢失。

##### 6. `src/components/ui/ScrollJumpButton.tsx` (Create)、`src/components/ResultJumpButton.tsx` (Modify)、`src/components/ui/ToastHost.tsx` (Create) & `src/App.tsx` (Modify)
*   **Actionable Steps**:
    *   将 `src/components/ResultJumpButton.tsx` 的 `IntersectionObserver` 可见性监听与平滑滚动跳转抽离至 `src/components/ui/ScrollJumpButton.tsx`（Props: `{ targetId: string; label: ReactNode; ariaLabel: string; enabled?: boolean }`；`enabled` 默认 `true`，为 `false` 时跳过观察并返回 `null`，为 `true` 时仅在目标区域离开视口时展示按钮）；原 `ResultJumpButton.tsx` 保留为主站薄包装并传入含 `.color-dot` 的 `label`。
    *   将 `src/App.tsx` 内联 Toast JSX 抽离至 `src/components/ui/ToastHost.tsx`，与现行 `src/hooks/useToast.ts` 单条 `ToastEntry` 1:1 匹配（Props: `{ toastState: ToastEntry | null; paused: boolean; onSetPaused: (paused: boolean) => void; onDismiss: () => void }`，内部导入 `ToastEntry` 与 `DEFAULT_TOAST_DURATION_MS`，消费既有 `src/styles/shared/overlays.css` 的 `.toast-*` 类，并与既有的 `src/components/ui/ModalDialog.tsx` 及 `src/components/TooltipHost.tsx` 一同复用）。
    *   在 `src/App.tsx` 改用 `<ToastHost />` 并同步移除不再使用的 Toast 图标导入、`CSSProperties` 与 `DEFAULT_TOAST_DURATION_MS`（满足 `tsconfig.json` 的 `noUnusedLocals: true`）。

##### 7. `src/engine/__tests__/regimenStorage.test.ts` (Modify) & `src/pharmacy/__tests__/sharedUtils.test.ts` (Create)
*   **Actionable Steps**:
    *   扩展 `src/engine/__tests__/regimenStorage.test.ts`：覆盖 `updateSavedRegimensInStorage` 并发写前重读、自定义 `StorageLike` 注入、`QuotaExceededError` 返回 `{ ok: false }` 与 `DOSE_BOUNDS.volume.min = 0.01` 边界。
    *   新增 `src/pharmacy/__tests__/sharedUtils.test.ts`：覆盖 `createRngFromState`（含回绕态 `state === 0` 比特级一致）、`computeTimeTicks`/`formatTimeTick` 小秒数刻度与 `downsamplePoints` 极值保真。

---

#### Phase 2: 离线提取管线、数据层类型与只读目录

##### 8. `scripts/upstream-dm-parser.ts` (Modify)
*   **Actionable Steps**:
    *   **保持 `resolveDmReagent` 与 `ResolvedDmReagent` 完全不变**（不改动代谢侧审计字段与 `upstreamTools.test.ts` 契约）；将其内部沿继承链合并 `vars` 的逻辑抽为导出 helper `mergeDatumVars(typePath, index)` 供代谢与制药共享，并导出既有的 `parseQuotedString` 及文件输入接口 `export interface DmSourceFile { relPath: string; content: string }`。
    *   扩展全局 `parseDmMacros` 与 `evalSimpleNumericExpr`：全局 `parseDmMacros` 仅解析 `__DEFINES/*.dm`，默认宏表补齐 `SPECIFIC_HEAT_DEFAULT = 200`、`T0C = 273.15`、`NO_OVERHEAT = 99999`，支持 `(1<<N)` / `|` 位掩码常量与带括号数值宏；单文件局部 `#define NAME (VAL)` 与 `#undef NAME`（如 `drugs.dm` 的 `METH_REQUIRED`）下沉至 `parseChemicalReactions` 逐文件自上而下扫描维护 `localMacros` 覆盖层（在 `#undef` 行删除，避免跨文件全局表提前清除局部宏）。
    *   新增 `parseChemicalReactions(files: readonly DmSourceFile[], globalMacros: Record<string, number>)`：
        *   按输入文件顺序展开 `/datum/chemical_reaction` 多层继承并逐层覆写合并，对全部解析出的 DM `typePath` 统一剥离尾随 `/`（兼容 `/datum/reagent/carpet/`、`/datum/reagent/consumable/nutriment/` 等上游路径）；
        *   解析多行 `list(...)`（兼容无 `=` 值条目如 `list(/datum/reagent/gold)` 及尾随逗号）、宏与位掩码常量（容忍 `reaction_flags` 中的上游非 `REACTION_*` 笔误常量如 `REACTION_TAG_ACTIVE`），并提取 `required_container` 与 `reaction_tags`；
        *   缩进 proc 定义基于签名语法（`procName(...)`）识别，不使用 `!line.includes('=')`（避免把带默认参数的覆写如 `overheated(..., impure = FALSE)` 误判为变量赋值）；
        *   按真实 BYOND 分发语义收集钩子声明者链：先沿继承链向上定位最近声明者（确保如 `prefactor_b/speed_agent`、`potassium_explosion`、`foam/*`、`food/caramel` 等无叶覆写配方正确继承父层钩子），再仅在当前声明体含 `..()` 时继续追溯上层（若 `..()` 最终抵达基类 `/datum/chemical_reaction`，将 `'/datum/chemical_reaction'` 记入链尾以精确表达是否执行基类默认逻辑/惩罚），输出有序声明者链 `ownerTypePath[]`，并记录每个非基类声明者钩子与私有辅助 proc（如 `methamphetamine/proc/temp_meth_explosion`）原始源码体及折叠 `LANG()` 后的 SHA-256 指纹。

##### 9. `src/pharmacy/data/types.ts` (Create)、`scripts/pharmacy-extract-lib.ts` (Create)、`scripts/pharmacy-extract.ts` (Create) & `package.json` (Modify — 注册 `pharmacy:gen`)
*   **Actionable Steps**:
    *   新建零运行时导入的纯类型模块 `src/pharmacy/data/types.ts`（供 `scripts/pharmacy-extract-lib.ts`、`src/pharmacy/data/catalog.ts` 与 `src/pharmacy/engine/` 单向共享），导出：
        *   `HookName = 'pre_reaction_other_checks' | 'on_reaction' | 'reaction_step' | 'reaction_finish' | 'overheated' | 'overly_impure'`；
        *   `PharmacyReagentDef`: `{ id, typePath, enName, zhName, aliases: string[], color, ph, purity, creationPurity, specificHeat, mass, massIsRandomInGame: boolean, inverseChemId: string | null, inverseChemVal: number, chemicalFlags: string[], metabolismReagentId?: string }`；
        *   `PharmacyRecipeDef`: `{ id, typePath, requiredReagents: Record<string, number>, requiredCatalysts: Record<string, number>, results: Record<string, number>, requiredTemp: number, isColdRecipe: boolean, optimalTemp: number, overheatTemp: number, optimalPhMin: number, optimalPhMax: number, determinPhRange: number, tempExponentFactor: number, phExponentFactor: number, thermicConstant: number, hIonRelease: number, rateUpLim: number, purityMin: number, reactionFlags: string[], upstreamHooks: Partial<Record<HookName, string[]>> }`（`upstreamHooks[hookName]` 为按 `..()` 链自叶向根排列的声明者 `ownerTypePath[]`）；
        *   `PharmacyCatalogData`: `{ schemaVersion: 1, baselineCommit: string, reagents: PharmacyReagentDef[], recipes: PharmacyRecipeDef[], sparsePrimaryReactantByRecipeId: Record<string, string>, dispenserTiers: Record<'1' | '2' | '3' | '4' | 'emag', string[]>, grinderReagentIds: string[] }`。
    *   复用 `scripts/cli-utils.ts`（`ROOT_DIR`、`SCRIPTS_DIR`、`UPSTREAM_DIR`、`MANIFEST_PATH` [只读读取主站 `scripts/upstream-manifest.json` 映射]、`readJsonFile`、`writeJsonFile`、`loadUpstreamI18nCatalog`）、`scripts/upstream-dm-parser.ts`（`parseDmReagentFiles`、`mergeDatumVars`、`parseChemicalReactions`）与 `scripts/lookup-i18n-lib.ts`（批量查词时严格过滤 `!usedFuzzyFallback` 且排除占位串 `'(无中文译文)'`，避免 `oil`/`ash`/`salt` 等短词误匹配）。
    *   在 `pharmacy-extract-lib.ts` 实现独立的 `resolvePharmacyReagent(typePath, index, macros)`（不复用代谢侧 `resolveDmReagent`），仅提取制药字段：`name`、`color`、`ph`、`purity`、`creation_purity`、`specific_heat`、`mass`、`inverse_chem`、`inverse_chem_val`、`chemical_flags`，并过滤 `abstract_type == typePath` 的抽象试剂基类。
    *   **基于 `tgstation.dme` 全量编译顺位的语义过滤与 ID 派生规则**：
        *   **权威编译顺序源**：解析 `../Tianguan13/tgstation.dme` 全部 `#include "..."` 行（规范化 `\` → `/`），不硬编码模组目录名，天然按编译顺位覆盖主线与全部 `modular_*`（含 `modular_skyrat`、`modular_zubbers`、`modular_zzplurt`、`modular_tianguan`、`modular_zh`）并跳过未编译死文件；
        *   **试剂源**：选取 `tgstation.dme` 中非 `holder/`、非 `__DEFINES/` 且含词边界 `/^\/datum\/reagent\b/m` 的全部 `.dm` 文件按序喂给 `parseDmReagentFiles`（排除 `abstract_type == typePath`）；
        *   **分配器与真实上游磨粉机清单（优先于配方抽象底物校验提取）**：分配器源取 `code/modules/reagents/chemistry/machinery/chem_dispenser.dm` 与 `modular_zubbers/code/modules/reagents/chemistry/machinery/chem_dispenser.dm`（T1–T4 + Emag）；磨粉机清单按 `tgstation.dme` 全量已编译文件（覆盖主线与全部模组植物/物品）客观提取四类上游真实可研磨/榨汁来源——① `/datum/material` 的 `material_reagent`（如 `plasma`、`silver`、`gold`、`uranium`、`bluespace`）；② 物品 `grind_results()` 函数体内全部 `/datum/reagent/...` 引用（覆盖如 `xenobiology.dm` 三元表达式产出的 `slimejelly`、煤块、绷带等）；③ 全量植物 `reagents_add`（诚实收录全部站内植物学产出，如 `ambrosia/deus` 的 `omnizine`、`chili/ice` 的 `frostoil`）；④ 全量植物 `juice_typepath()`（覆盖 `orangejuice`、`limejuice`、`berryjuice`、`tomatojuice`、`potato_juice`、`aloejuice`）。取上述客观集合与 `(收录化学配方 required_reagents ∪ required_catalysts)` 的交集作为 `grinderReagentIds`——**离线期不扣减 `emag`、`T2–T4` 分配器或任意合成产物（防止误杀 `plasma`、`frostoil` 或破坏低级分配器模式）**，分配器 vs 磨粉机优先级交由运行时按当前 `(dispenserTier, dispenserEmag)` 动态路由；
        *   **配方源与上游语义分池**：选取 `tgstation.dme` 中全部含词边界 `/^\/datum\/chemical_reaction\b/m` 的 `.dm` 文件，先按上游 `code/_globalvars/lists/reagents.dm` 的无 `else` 贪心分桶算法（含全量配方频次统计）产出精确的 `sparsePrimaryReactantByRecipeId`（确保与实机反应归属桶及触发次序完全一致），再统一剔除 `abstract_type == typePath`、`required_reagents` 为空或 `null`、`/randomized/*`、`/slime/*`、`required_container != null`（阻止如 `cocaine_sanity` 等 `/mob/living` 活体反应在烧杯误触发）、引用 `/datum/reagent/mutationtoxin`（含子类型，覆盖 `mutationtoxin/*` 与 `transformative_virus/synthetic`）的物种变身配方，以及引用**非具体分类父试剂**（存在子类型且自身既非分配器/磨粉机来源也非任何配方产物的分类基类，如上游未声明 `abstract_type` 的 `/datum/reagent/drug`、`/datum/reagent/consumable`、`/datum/reagent/catalyst_agent`，准确过滤 `copium` 与 `shrinkchem`）的配方；按类型路径（`/food/*`、单数 `/drink/*`）及 `reaction_tags`（`REACTION_TAG_SLIME | REACTION_TAG_FOOD | REACTION_TAG_DRINK`）划分为**化学主池**与**食物/饮品前体候选池**——候选池仅由化学主池依赖闭包按需纳入（注意跳过在普通烧杯恒假的 `food/grounding_neutralise`），额外保留 `/datum/chemical_reaction/food/caramel_burned` 副反应陷阱；
        *   **确定性无碰撞 ID 派生**：读取主站 `scripts/upstream-manifest.json` 构建 `typePath -> metabolismReagentId` 映射；`PharmacyReagentDef.id` 统一采用 `metabolismReagentId ?? typePath.replace(/^\/datum\/reagent\//, '').replaceAll('/', '_')`（单层基础试剂如 `oxygen` 保持短 ID，嵌套路径如 `inverse_syriniver` 天然全局唯一且不会因未来上游新增同名子类型而静默改名破坏旧存档）；`PharmacyRecipeDef.id` 统一采用 `typePath.replace(/^\/datum\/chemical_reaction\//, '').replaceAll('/', '_')`；
        *   **`mass` 确定性哈希与实机随机标记**：未显式声明 `mass` 的试剂按 32-bit FNV-1a 映射为整数 `10 + (fnv1a32(typePath) % 791)`（闭区间 `[10, 800]`）并置 `massIsRandomInGame: true`；同时在 HPLC 层对**全部逆产物**（因上游 `init_chemical_reagent_list()` 无条件覆写 `GLOB.chemical_reagents_list` 的 `mass`）同样强制标记实机每局随机。
    *   **输出 Schema、基线守卫与写权限边界**：
        *   输出 `catalog.generated.json`（符合 `PharmacyCatalogData`）与 `hook-snippets.generated.json`（`Record<ownerTypePath, Partial<Record<HookName, string>>>`）；
        *   基线守卫：读取 `../Tianguan13` `git rev-parse HEAD` 并与 `UPSTREAM_BASELINE.commit` 比对，若不一致默认报错中止（避免随手重跑脚本破坏 `docsSync.test.ts` 基线校验），仅在显式传入 `--allow-head-mismatch` 时按当前 `HEAD` 写入；
        *   提取器严禁导入 `src/pharmacy/engine/`，且 `--write` 仅写上述两份 JSON，严禁修改 `scripts/pharmacy-upstream-manifest.json`。
    *   在 `package.json` 注册离线提取脚本 `pharmacy:gen`: `bun scripts/pharmacy-extract.ts --write`。

##### 10. `src/pharmacy/data/catalog.generated.json` (Create, Generated)、`src/pharmacy/data/hook-snippets.generated.json` (Create, Generated) & `src/pharmacy/data/catalog.ts` (Create)
*   **Actionable Steps**:
    *   运行 `bun run pharmacy:gen` 生成并提交两份静态 JSON（保障 `flake.nix` 无 `../Tianguan13` 时离线构建通过；`hook-snippets.generated.json` 仅经动态 `import()` 按需加载）。
    *   `src/pharmacy/data/catalog.ts` 构建只读索引：`REAGENT_BY_ID`、`REAGENT_BY_TYPE_PATH`、`RECIPE_BY_ID`、`RECIPES_BY_PRODUCT`（按主产物占比高、无环优先排序，处理上游超 21 种多配方物质）、`INVERSE_SOURCE_BY_REAGENT`、`SPARSE_REACTANT_INDEX`、`DISPENSER_BY_TIER`、`GRINDER_REAGENT_IDS`。
    *   导出 `buildRecipeDependencyTree(reagentId, dispenserTier, dispenserEmag?, selectedRecipeOverrides?)`：含环剪枝、按当前 `(dispenserTier, dispenserEmag)` 动态路由来源优先级（当前档位分配器 > 磨粉机 > 合成前体 > 沙盒）、支持多配方覆写与展开分配器直出项的合成配方。
    *   导出 `loadHookSnippet(ownerTypePath, hookName)`：按需动态 `import()` 加载 `hook-snippets.generated.json` 并返回源码片段字符串（失败返回结构化降级提示）。

##### 11. `src/pharmacy/__tests__/catalogAndExtract.test.ts` (Create — Phase 2 提取与目录用例)
*   **Actionable Steps**:
    *   全量 Vitest 用例使用内联合成 `.dm` fixture 字符串与已生成的静态 JSON（无 `../Tianguan13` 访问权时全部通过）：
        *   **静态产物校验**：`catalog.generated.json` 无悬空试剂/逆产物引用、无 `required_container` 活体反应/无 `mutationtoxin`（含 `transformative_virus/synthetic`）/无抽象父底物（`copium`/`shrinkchem` 已被过滤）、磨粉机包含 `plasma`/`frostoil`/`silver`/`slimejelly`/`orangejuice` 且不含真正不可研磨物（`wittel`/`liquid_dark_matter`/`formaldehyde`/`cyanide`/`sal_acid`）、`metabolismReagentId` 均存在于 `REAGENTS`、`hook-snippets.generated.json` 声明者键集合与 `upstreamHooks` 对齐；
        *   **只读索引与依赖树**：`RECIPES_BY_PRODUCT` 排序、`INVERSE_SOURCE_BY_REAGENT`、无环依赖树与 `(dispenserTier, dispenserEmag)` 动态优先级路由；
        *   **解析器与写权限**：`required_reagents = null` 基类过滤、尾随 `/` 归一化、无 `=` 列表项与尾随逗号、容忍 `REACTION_TAG_ACTIVE` 笔误、带默认参数缩进 proc（如 `impure = FALSE`）、位掩码与单文件局部 `#define`/`#undef`、确定性无碰撞 ID 派生、无叶覆写继承声明者查找与 `..()` 截断链、`HEAD !== UPSTREAM_BASELINE.commit` 默认中止保护，以及 `pharmacy-extract --write` 不修改 manifest。

---

#### Phase 3: FermiChem 确定性引擎、求解器与上游指纹审计

##### 12. `src/pharmacy/engine/types.ts` (Create) & `src/pharmacy/engine/constants.ts` (Create)
*   **Actionable Steps**:
    *   在 `types.ts` 补齐 §3.1 核心顶层数据结构（Schema 概览）未展开的全部引擎内部、跨阶段契约与求解器精确接口：
        *   `ContainerState`: `{ id, label, kind, maxVolume, flags: { noReact: boolean }, chemTemp, reagents: ReagentInstance[], equilibria: EquilibriumState[], isReacting, destroyed, reactionTriggerCount: number, unportedHooksHit: string[], probHits: number }`；
        *   `EquilibriumState`: `{ recipeId, multiplier, targetVol, stepTargetVol, productRatio, minRate, timeDeficit, stepCount, reactionQualitySum, reactedVol, deltaT, deltaPh, speedMod, hIonMod, thermicMod, data: Record<string, number>, toDelete: boolean }`（`reactedVol` 每 tick 重算为杯内当前产物总量 + `stepAdd`；`data` 供 `offCooldown` 按调用次数累加计数器及钩子状态使用）；
        *   `LoweredMachineOp`: 判别联合，覆盖隐式/显式 `insert_beaker`、`eject_beaker`、`replace_beaker` 与各业务 `PharmacyAction`，附带 `sourceActionId` 与 `stepCost: 0 | 1`；
        *   `StepExecResult`: `{ actionId, status: 'ok' | 'clamped' | 'noop' | 'blocked' | 'destroyed' | 'suspended', reasonCode?: 'disabled' | 'no_target_container' | 'container_destroyed' | 'insufficient_reagent' | 'buffer_empty' | 'heater_off' | 'not_in_heater' | 'target_reacting' | 'invalid_hplc_beakers' | 'wait_timeout' | 'max_ticks_exceeded' | 'upstream_unresolved', warnings: Array<'heater_already_on' | 'background_reaction_active' | 'unported_hook_hit' | 'prob_branch_hit' | 'capacity_clamped' | 'no_safe_load_order'>, synthesizedMoves: LoweredMachineOp[], stepCost: number, startTime: number, endTime: number }`；
        *   `PurityDiagnostic`: `{ reagentId, finalVolume, finalPurity, isInverseCandidate, expectedInverseId?, expectedInversePurity?, avgReactantPurity, lowestPurityContributors: Array<{ reagentId, purity }>, avgDeltaPh, phBias: 'acidic' | 'basic' | 'neutral', outOfWindowShare, penalties: Array<'overheated' | 'overly_impure' | 'clear_inverse' | 'zero_purity_fallback'>, unportedHooksHit: string[] }`；
        *   `PrintedBatch`: `{ id, sourceActionId, category: ChemMasterCategory, label, count, unitVolume, unitSnapshot: BeakerSnapshot }`；
        *   `ResolveUpstreamResult`: `{ ok: true; snapshot: BeakerSnapshot } | { ok: false; reason: 'missing_upstream' | 'cycle' | 'upstream_failed' | 'beaker_missing' }`；
        *   `PharmacySimOptions`: `{ traceMode?: 'full' | 'summary_only'; maxTicks?: number; resolveUpstream?: (ref: UpstreamNodeRef) => ResolveUpstreamResult }`；
        *   `TimelineFrame`: `{ time: number; containers: Record<string, { temp: number; ph: number; totalVolume: number; volumes: Record<string, number>; purities: Record<string, number>; activeRecipeIds: string[] }> }`；
        *   `PharmacyEvent`: `{ time: number; kind: 'action' | 'reaction_start' | 'reaction_end' | 'overheated' | 'overly_impure' | 'explosion' | 'unported_hook' | 'prob_branch' | 'blocked'; containerId?: string; actionId?: string; recipeId?: string; ownerTypePath?: string; hookName?: HookName; message: string }`；
        *   `PharmacySimResult`: `{ status: 'ok' | 'failed'; totalTime: number; totalSteps: number; minInReactionIntervalS: number | null; hasSandbox: boolean; probHitsTotal: number; unportedHooksHit: string[]; initialBeakerErrors: Record<string, Exclude<ResolveUpstreamResult, { ok: true }>['reason']>; stepResults: StepExecResult[]; frames: TimelineFrame[]; events: PharmacyEvent[]; finalContainers: Record<string, ContainerState>; snapshotsByBeakerId: Record<string, BeakerSnapshot>; printedBatches: PrintedBatch[]; purityDiagnosticsByContainerId: Record<string, PurityDiagnostic[]> }`；
        *   `WorkingSimState`（含 `focusedBeakerId: string | null`）、`LiveRehearsalSession`（含 `baseProtocol`、`workingState`、`elapsedTicks: number`、`isRunning`）、`SweepSpec`、`OrderProbeResult`、`SweepPointResult`。
    *   在 `constants.ts` 直接复用 `src/engine/constants.ts` 既有的 `T0C`、`DEFAULT_REAGENT_TEMPERATURE`、`CHEMICAL_QUANTISATION_LEVEL`、`CHEMICAL_VOLUME_ROUNDING`、`CHEMICAL_NORMAL_PH`、`REAGENT_STANDARD_PURITY`、`PATCH_MAX_VOLUME`、`PILL_MAX_VOLUME`、`GROUP_ID_MIN`、`roundStep`、`clamp`，仅补充药房专属常量（不导入 `customHooks.ts`，保持单向零循环）：
        *   **严格拆分两套上限**：`HEATER_MAX_TARGET_TEMP = 1000`（反应室目标温上限兼 `adjustThermalEnergy` 默认 `maxTemp = 1000`、`minTemp = 2.7`）与 `CHEMICAL_MAXIMUM_TEMPERATURE = 99999`（用于 `setTemperature` 与 `equilibrium.ts` 反应放热上限，避免截断强放热反应）；
        *   `REAGENTS_TICK_S = 0.25`、`MACHINES_TICK_S = 2`、`FIRST_STEP_DT = 1`、`SPECIFIC_HEAT_DEFAULT = 200`、`BUFFER_IONIZING_STRENGTH = 30`、`SPEED_REAGENT_STRENGTH = 20`、`HEATER_BUFFER_CAP_EACH = 100`、`CHEM_MASTER_MAX_PRINT_COUNT = 50`、`DEFAULT_WAIT_UNTIL_MAX_SECONDS = 300`、`MAX_SIM_TICKS = 4800`、`SWEEP_MAX_SIM_TICKS = 1200`、`MAX_SWEEP_DURATION_MS = 1000`、`MAX_SWEEP_RUNS = 600`、`MAX_DAG_DEPTH = 8`、`ENGINE_DERIVATION_VERSION = 1`（手工版本常量）、`BEAKER_SPECS`（天关 `modular_zubbers` 覆写容量：`60/120/150/180/200/300/60u`）、`CHEM_MASTER_CATEGORIES`（含 7 类上游类别与精确容量上限：`pills 50u`、`patches 40u`、`medbottles 50u/100u`、`tubes 30u`、`hypos 50u/100u`、`pen_injectors 25u`、`darts 10u`）。

##### 13. `src/pharmacy/engine/holder.ts` (Create)
*   **Actionable Steps**:
    *   实现容器理化核心：`computeHolderPh`（`update_total()` 将单试剂舍入 `0.0001`、`totalVolume` 舍入 `0.01`，并以已舍入 `totalVolume` 除 `totalPh`）、`computeHeatCapacity`、`getAveragePurity`、`addReagent`（精确复刻 `holder.dm`：超容截断、热容加权混温、以 `iter_reagent.creationPurity` 加权并回写 `purity`/`creationPurity`、支持 `overrideBasePh`、`if(!added_purity)` 回退 `glob_reagent.creationPurity`、`if(!added_ph)` 在 `0` pH 时回退默认 `ph`、透传并按逻辑或合并 `convertedFromInverse`、非反应态仅阻止 `< 0.01u` 新建试剂、合并守 `!isReacting` 而新建试剂跳过 `!isReacting` 同步递归触发 `handleReactions`）、`removeReagent`、`adjustAllReagentsPh`（逐试剂 `[0, 14]` 饱和钳制）、`adjustSpecificReagentPh`（不调用 `update_total()` 保持上游延后刷新行为）、`adjustThermalEnergy(container, deltaEnergy, minTemp = 2.7, maxTemp = HEATER_MAX_TARGET_TEMP)`、`setTemperature(container, temp)`（上限 `CHEMICAL_MAXIMUM_TEMPERATURE`）。
    *   实现 `transTo` 拦截体系：**先按目标容器空余容量 `maxVolume - totalVolume` 截断 `amount`**（满杯直接返回 `false` 阻断全部缓冲与助剂），逐试剂透传 `convertedFromInverse`，并严格按上游实码实现 5 种 `intercept_reagents_transfer`：`acidic_buffer` / `basic_buffer`（四前置条件、达 `0`/`14` 边界仍自消耗）、`purity_tester`（`<=` 不查 `inverse_chem` 非空）、`speed_agent`（无活跃反应正常入杯；有反应按 `amount /= len`、`power = clamp((amount / targetVol) * 20 * creationPurity, 0, 2)` 调 `reactTimestep(power, creationPurity)` 及多反应 `1/N` 扣减 Bug）、`inversing_buffer`（`1:10` 转化 `<=` 组分、置 `convertedFromInverse = true`、余量 `conversionBuffer / 10` 入杯、归零遇后续试剂裸 `return` 不扣源 Bug、缺 `!inverse_chem` 检查销毁无逆产物试剂、逆产物以默认 `300K`/`ph` 且 `no_react = false` 入杯）。

##### 14. `src/pharmacy/engine/customHooks.ts` (Create)
*   **Actionable Steps**:
    *   实现完整通用上游辅助：`reagentExplode`（按 `power = modifier + round(vol / strengthdiv, 1)` 判定：`power <= 0` 仅 `clearReagents` 不炸杯，仅 `power > 0` 清杯并置 `destroyed = true`）、`clearProducts`、`clearReactants`、`clearReagents`、`explodeSmoke`（清杯内全部反应物与产物）、`explodeInvertSmoke`（复刻 `recipes.dm` 著名 `||` 怪癖，仅按尾部 `clearReactants`/`clearProducts` 布尔参清杯）、`offCooldown`（复刻 `recipes.dm` 基于 `equilibrium.data[id]` 的按调用次数累加器 `+= timeDeficit ? 0.5 : 0.25` 与 `initial_delay` 反向累加 Bug）、`getInversePurity(reagent, purity?)`（含 `!inverseChem || !inverseChemVal` 返 `0` 与 `if(!purity) purity = reagent.purity` 守卫，主公式 `min(1 - inverse_chem_val + purity + 0.01, 1)`）。
    *   定义两类受审计声明者钩子表：`CUSTOM_HOOK_REGISTRY: Readonly<Record<string, PharmacyHookHandler>>`（键格式 `${ownerTypePath}::${hookName}`，签名 `(ctx: HookExecContext) => HookExecResult | void`，`HookExecResult = { allow?: boolean; endReaction?: boolean }`）与 `VERIFIED_COSMETIC_HOOKS: ReadonlySet<string>`（经人工核验仅含纯视听逻辑的声明者键），并导出 `AUDITED_HOOK_KEYS` 供 `pharmacy-audit-lib.ts` 纳入 SHA-256 指纹审计。是否执行基类 `/datum/chemical_reaction` 默认惩罚/逻辑直接由 `upstreamHooks[hookName]` 声明者链尾部是否包含 `'/datum/chemical_reaction'` 决定（消除 21 处双倍惩罚风险）。
    *   **封闭移植清单（按上游声明者精确锁定）**：① `cat2_medicines.dm` 全部 8 个带钩子配方（`helbital`、`aiuri`、`hercuri` [复刻 `if(off_cooldown(...)) return` 反向冷却怪癖]、`convermol`、`tirimol`、`multiver`、`syriniver`、`penthrite`，均复刻 `helbital`/`multiver`/`penthrite` 直接修改 `holder.chemTemp` 无上限行为）；② `medicine.dm` 与 `modular_skyrat/.../medicine_recipes.dm` 全部 8 个动力学钩子配方（`oculine`、`inacusiate`、`albuterol_to_convermol`、`ephedrine`、`mannitol`、`neurine`、`antihol`、`lidocaine`；刷实体绷带的 `medsuture`/`medmesh`/`poultice` 保持不移植并触发未移植标示）；③ `drugs.dm` 的 `methamphetamine`（含私有辅助 `temp_meth_explosion`；刷实体物品的 `meth_crystal`/`moon_rock`/`blastoff_ampoule`/`saturnx_glob` 保持不移植）；④ `others.dm` 的 `sodiumchloride::pre_reaction_other_checks`、`nitrous_oxide::overheated`（空覆写，链不含基类）与 `nitrous_oxide::overly_impure`（`clear_products`）；⑤ `pyrotechnics.dm` 中与医药/毒品直接耦合的 `cryostylane`（`hercuri` 直接前体，全 5 钩子）与 `reagent_explosion`（`nitrous_oxide`/`methsplosion`/`penthrite_explosion_*`/`potassium_explosion` 父类）；⑥ `catalysts.dm` 与 `reaction_agents.dm` 的 3 个催化/反应剂声明者（`catalyst_precursor_ph`、`medical_speed_catalyst`、`prefactor_b`——自动覆盖 `prefactor_b/speed_agent`）；⑦ `food_mixtures.dm` 的 `/datum/chemical_reaction/food` 钩子声明者（自动覆盖 `food/caramel` 与 `food/caramel_burned`）；⑧ 独立导出辅助 `applyCatalystAgents`（严格校验 `ispath(product, target_reagent_type)`、`>= 10u`、`speed` 累加 `timeDeficit += creationPurity * 0.05 * modifier`、`ph`/`temp` 走 `((creationPurity - 0.5) * 2) * modifier` 含 `< 0.5` 变号反转，移走后覆写值永不复位；不列入 `AUDITED_HOOK_KEYS`，由核心文件中的 `catalyst_reagents.dm` 审计覆盖）。世界/生物副作用（火场、烟雾、粒子）统一抽象为结构化事件，含 `prob()` 分支走 `ctx.rng()` 并累加 `container.probHits`（注意 BYOND 单参数 `round(x)` 等价于 `Math.floor(x)`，两参数 `round(x, step)` 复用 `roundStep`）。

##### 15. `src/pharmacy/engine/equilibrium.ts` (Create)
*   **Actionable Steps**:
    *   实现 `handleReactions(container, ctx)`：遍历反应前拷贝快照 `cached_reagents` 并查 `SPARSE_REACTANT_INDEX`、按上游 `&&` 优先于 `||` 校验 `required_temp`、建立平衡前沿声明者链调用 `pre_reaction_other_checks`、复刻上游 `reactions.dm` `&&` 恒假怪癖使 `REACTION_INSTANT`（及 `!length(results)` 配方）以 `granularity = 1` 跳过 pH 校验直接 `instantReact`（产出体积乘 `averagePurity`，递增 `container.reactionTriggerCount`）；非即时反应以 `granularity = 0.0001` 启动新建 `EquilibriumState`（递增 `container.reactionTriggerCount`）并同步执行首步 `reactTimestep(eq, 1.0)`（不发加热信号；即使首步置 `toDelete = true` 仍留至下一 `0.25s` tick 才 `endReaction`、发 `heat_reagents(0.25)` 并 `finishReacting`）。
    *   实现 `reactTimestep(eq, dt, ctx)`：每 tick 入口重算 `reactedVol`、计算 `deltaT`（含冷反应）与 `deltaPh` → 先沿声明者链执行 `reaction_step`（允许直接改写 `deltaT`/`deltaPh`/`thermicMod`）→ 再应用 `speedMod` 缩放与 `purity = deltaPh * getAveragePurity() * purityModifier` → 催化剂与 `rate_up_lim`/`min_rate` 量化 → 反应物 `removeReagent` + 产物 `addReagent(..., overrideBasePh = true)` + 双侧 `adjustSpecificReagentPh`（区分 `REACTION_PH_VOL_CONSTANT` 与普通模式，不调 `update_total()`）→ 放/吸热能量换算（标准模式 `adjustThermalEnergy(heatEnergy * SPECIFIC_HEAT_DEFAULT, 0, CHEMICAL_MAXIMUM_TEMPERATURE)`，支持 `REACTION_HEAT_ARBITARY`）→ `checkFailStates`（`overheated` 与按多产物逐个触发的 `overly_impure`，直接按 `upstreamHooks` 声明者链是否包含 `'/datum/chemical_reaction'` 决定是否执行基类惩罚）→ 多反应并发结束守卫（仅 `equilibria.length === 1` 当步置 `toDelete`）→ `endReaction` 执行 `reaction_finish`（含 `REACTION_CLEAR_INVERSE` `purity <= inverseChemVal && purity != 1` 就地反相并置 `convertedFromInverse = true`、默认 `ph`、`no_react = false`）；累积 `PurityDiagnostic`，并对链中既非基类又不在 `CUSTOM_HOOK_REGISTRY` / `VERIFIED_COSMETIC_HOOKS` 的声明者写入 `unportedHooksHit`。

##### 16. `src/pharmacy/engine/machines.ts` (Create)
*   **Actionable Steps**:
    *   `dispenseBatch`：按 `dispense_recipe` 逐行以 **`added_purity = 1`**（对齐上游 `base_reagent_purity = 1`）调用 `addReagent` + `handleReactions`，校验 T1–T4 / Emag / 自由取料来源。
    *   `grindBatch`：仅允许 `GRINDER_REAGENT_IDS` 批处理入杯，按上游默认不传 `added_purity`（回退试剂自身 `creationPurity`，忽略实机 `6s / speed` 研磨耗时）。
    *   `heatBeaker`：`energy = (targetTemp - chemTemp) * (0.1 * heaterTier) * dt * heatCapacity`（默认设定温 `300K`、电源默认 `off`、`targetTemp` 钳制 `[0, 1000]K`，实际降温受 `adjustThermalEnergy` `minTemp = 2.7K` 限制）；反应期走 `0.25s` 信号、非反应期走 `2.0s` 边界（仅 `heatBeaker` 返回 `true` 时调 `handleReactions`），互斥避免重复加热。
    *   `doseHeaterBuffer` & `refillHeaterBuffer`：操作抽象默认初始满槽 `200u` `NO_REACT` 容器（酸/碱各上限 `100u`），`doseHeaterBuffer` 将请求 `amount` 按 `Math.round` 钳制至 `[1, 100]` 整数后走 `transTo`（受目标烧杯空余容量前置截断，满杯返回 `blocked`），单槽 `refillHeaterBuffer` 补满至 `100u` 并计 `1` 步。
    *   `runHplc`：按上游 `chem_mass_spec.dm` 耗时公式 `sum((((target.mass * vol) + (target.mass * source.getInversePurity() * 0.1)) * 0.0035) + 10) * (1 / hplcTier)`（对普通试剂同样调用 `source.getInversePurity()`；`delayTime <= 0` 中止）沿 `2.0s` 周期推进至完成（等效 `ceil(delayTime / 2) * 2` 秒）；闭区间 `[lowerMass, upperMass]` 匹配，窗外与已达 `initial(purity)` 组分留在 `hplc_in`；普通组分提纯后保留体积 `vol * (1 - (initial - purity))` 写入 `hplc_out`（超容按 `addReagent` 截断并标 `clamped`）；低纯度逆产物按严格 `purity < inverseChemVal` 判定、按 `inverseReagent.mass` 匹配窗口、按 **100% 体积无损耗**、继承源试剂 `ph` 写入 `hplc_out` 并置 `convertedFromInverse = true`（均先 `removeReagent` 再 `addReagent`）。
    *   `chemMasterTransfer` & `chemMasterPrint`：缓冲容量 `2 * chemMasterBeakerKind.maxVolume`（无 `NO_REACT`，仅拒绝向 `target.isReacting` 传输，允许从反应中烧杯抽至空闲缓冲槽）；`reagentId: 'ALL'` 按实机逐试剂顺序执行 `transTo(..., 1000)`（每转移一种触发目标 `handleReactions()`，若点燃反应使 `target.isReacting === true` 则阻断后续试剂）；`direction: 'destroy'` 时 `beakerId` 可选；打印为 `0s` 瞬时抽象（忽略实机每件 `max(1 - tier * 0.25, 0.25)s` 耗时），`count` 钳制 `[1, 50]`，严格按上游纯份数均分公式 `actualUnitVolume = min(round(buffer.totalVolume / count, 0.01), getContainerMaxVolume(category, largeVariant))` 写入 `printedBatches`（缓冲区为空返回 `blocked`，被上限压缩返回 `clamped`）。
    *   **动作余量与非法输入统一判定边界**：源容器/目标缓冲槽可用量 `<= 0`（或指定试剂缺失）→ `blocked`（`buffer_empty` / `insufficient_reagent`）；`0 < 可用量 < 请求量` 或目标超容截断 → 按 SS13 `trans_to` 实机语义转出可行量并记 `clamped`（目标超容附 `capacity_clamped` 警告）；请求 `amount <= 0` → `noop`。

##### 17. `src/pharmacy/engine/simulator.ts` (Create) & `src/pharmacy/engine/recipeLoader.ts` (Create)
*   **Actionable Steps**:
    *   导出 `lowerProtocolToMachineOps(protocol)`：
        *   `action.enabled === false` 直接产出 `noop`（`reasonCode: 'disabled'`），不合成移杯微操作；
        *   追踪全机台（`dispenser`/`grinder`/`heater`/`hplc_in`/`hplc_out`/`chemmaster`）在位状态与当前 `focusedBeakerId`：校验 `hplc_run` 的 `inBeakerId !== outBeakerId`；HPLC 双槽正好互换时按 `eject(hplc_in)` → `eject(hplc_out)` → `insert(hplc_in)` → `insert(hplc_out)` 合成无死锁序列；
        *   无状态防并行加热规则与 `focusedBeakerId` 转移：仅在推进全局时钟的 4 个入口（`wait_seconds` / `wait_until` / `hplc_run` / 进入 `LiveRehearsalSession`）前检查 `if (heater.on && slot.heater && slot.heater !== focusedBeakerId)`（`wait_until` 指定 `targetContainerId` 时以目标为焦点），满足则当场合成 `eject(heater)`；`focusedBeakerId` 严格按 §3.2.1 转移表更新（单杯动作→`beakerId`、`pour`→`toBeakerId`、`hplc_run`→`outBeakerId`、`chemmaster_transfer`→`to_buffer ? 'chemmaster_buffer' : (beakerId ?? focusedBeakerId)`、缺省 `beakerId` 的 `heater_toggle(on: true)` 若 `slot.heater` 非空则同步为 `slot.heater`、`empty_beaker`/`eject_beaker`/`heater_refill_buffer`/`chemmaster_print` 不变）；`pour` 任一参与杯在任意机台时先 `eject`、`eject_beaker` 显式退杯，并附加只读隐式搬运步数徽章（如 `+1步`/`+2步`）。
    *   导出共享内核 `createWorkingState`、`cloneWorkingState`、`stepOneTick`、`extractSimResult` 与无状态入口 `runPharmacySimulation(protocol, catalog, options)`：
        *   上游解析注入与 `hasSandbox` 谓词：通过 `options?.resolveUpstream` 回调解析 `upstream_node`（引擎不反向导入 `storage.ts`）；解析失败时将对应烧杯初始化为空杯并在 `initialBeakerErrors[beakerId]` 记入原因，后续首个操作该杯的动作返回 `blocked`（`upstream_unresolved`）并挂起后续步；`hasSandbox` 为真当且仅当存在 `sandbox_fixture` 起点、任一启用 `dispense_batch` 含 `sandboxOverride` 或超当前分配器权限，或继承自上游 `BeakerSnapshot.taint.hasSandbox`；
        *   `wait_until('reaction_done')` 仅追踪目标容器的 `targetContainer.reactionTriggerCount`（同时覆盖 `REACTION_INSTANT` 与 `equilibrium` 启动，不受其他背景杯自发反应干扰）：若开始时未在反应但烧杯位于通电反应室且未达 `targetTemp`，推进升温直至目标容器触发反应并结束（或触发 `REACTION_INSTANT` 即刻完成）；若不在通电升温或达温后仍零触发则返回 `noop`；缺省 `maxSeconds` 默认 `300s`，超时且 `equilibria.length > 0` 返回 `blocked`（`wait_timeout`），超 `MAX_SIM_TICKS = 4800` 返回 `blocked`（`max_ticks_exceeded`）；缺省 `targetContainerId` 且无前序操作容器返回 `noop`（`no_target_container`）；
        *   `wait_until('temp_reached')` 容差 `±0.5K`，未放杯或反应室关机返回 `blocked`；
        *   实现全部 14 类动作计步器与反应期不同时刻人工操作最短间隔统计，输出 `purityDiagnosticsByContainerId`、`printedBatches` 与诊断 JSON。
    *   在 `src/pharmacy/engine/recipeLoader.ts` 导出 `buildRecipeLoadPlan(recipe, scale, benchBeakers, options)`：
        *   `scale` 判别联合：`{ mode: 'target_output'; volume: number; productId?: string } | { mode: 'multiplier'; multiplier: number }`（`productId` 缺省取 `results` 中占比最高的主产物）；`required_reagents` 线性缩放、`required_catalysts` 固定最小触发量；
        *   按当前 `(dispenserTier, dispenserEmag)` 动态优先级三路分流（当前档位分配器 `dispense_batch` > 磨粉机 `grind_batch` > 合成前体）：合成前体匹配台面已有烧杯时排除 `options.targetBeakerId`，优先选前体占比最高且绝对量 `>= neededAmount` 的烧杯，按 `min(b.totalVolume, roundStep(neededAmount / (reagentVol / b.totalVolume), 0.01))` 生成 `pour` 并在伴生非目标组分时附带稀释提示，不足时返回 `missingPrecursors[]`（仅显式启用沙盒直出时生成自由取料行）；
        *   结合目标杯当前温度、`SPARSE_REACTANT_INDEX` 与 `pre_reaction_other_checks` 排布子集顺序，无安全序或超目标杯余容时返回结构化警示。

##### 18. `src/pharmacy/engine/solvers.ts` (Create)
*   **Actionable Steps**:
    *   导出 `solvePreReactionTargetPh(container, heaterBufferTank, nextLookaheadLines, bufferSpec, targetPh, catalog)`：
        *   `bufferSpec` 联合类型：`{ kind: 'heater_tank'; forcedDirection?: 'acidic_buffer' | 'basic_buffer' } | { kind: 'reagent'; reagentId: string; maxAmount: number; step: 0.1 | 1 }`；
        *   以 `holder.ts` 真实前向求值函数（oracle）做统一单路径求解：端点 + 20 点均匀粗网格探测（返回 `'precondition_failed' | 'saturation_unreachable' | 'tank_insufficient' | 'non_monotonic_fallback'` 诊断）→ 框定最优区间执行 15 步局部二分 → 按合法步进量化（`heater_tank` 为 `1u` 整数步进），`floor`/`ceil` 两档回验平局按「落入最佳 pH 窗优先 → 误差最小 → 缓冲量更小」择优。
    *   导出单维分片扫描入口 `runOneDimSweep`（内部复用 `dyadicFractions()` 序列生成器与点间让出调度器 `runChunkedSweep`）：
        *   可扫动作字段白名单：`dispense_batch.lines[i].amount`、`grind_batch.lines[i].amount`、`pour.amount`、`heater_set_temp.targetTemp`、`heater_dose_buffer.amount`、`wait_seconds.seconds`；
        *   于任意动作边界 `k` 前截取短暂内存前缀检查点（保存 `WorkingSimState` + `rng.getState()`），单点仿真保持 100% 同步（`SWEEP_MAX_SIM_TICKS = 1200`），仅在扫描点之间按 `>= 16ms` 让出主线程（受 `MAX_SWEEP_DURATION_MS = 1000` / `MAX_SWEEP_RUNS = 600` 约束）；
        *   连续标量用 `dyadicFractions()` 渐进加密扫描（展示前排序；一键缩窄局部精扫步进跟随目标动作合法步进）；离散候选缓冲试剂列表默认取当前分配器/磨粉机可用无副反应试剂或用户自选列表，按 `[5, 10, 20, 30]u`（或指定单剂量）轮询评估；结果排序键：`targetPurity DESC, totalSteps ASC`。
    *   导出 `evaluateOrderBoundaries`：复用同一前缀检查点与 `dyadicFractions()` 序列，`N > 4` 关闭全排列仅留「枚举最后触发原料」与「单行插位」；先结合当前容器温度、`SPARSE_REACTANT_INDEX` 与 `pre_reaction_other_checks` 剪枝；对整张 `dispense_batch` 搭配反应室缓冲探针时，显式按「拆出最后触发行 + 步间插缓冲 + 计入真实搬运步数」构造候选协议；双向反应室轴默认 `[-remainingAcid, +remainingBasic]`（上限 `[-100, +100]`），普通缓冲药轴 `[0, min(beakerFreeVol, 100)]`，跨可行顺序按轮交错采样并附 pH 偏酸↔偏碱翻转标记。

##### 19. `scripts/pharmacy-audit-lib.ts` (Create)、`scripts/pharmacy-audit.ts` (Create)、`scripts/pharmacy-upstream-manifest.json` (Create) & `package.json` (Modify — 注册 `pharmacy:audit`)
*   **Actionable Steps**:
    *   `pharmacy-upstream-manifest.json` Schema：`{ schemaVersion: 1, baseCommit: string, coreFiles: Record<relPath, sha256>, auditedHooks: Record<ownerHookKey, { kind: 'ported' | 'cosmetic'; file: string; sha256: string; helperProcs: Record<procName, sha256> }> }`，监控范围涵盖 `## Additional Resources` 所列 25 份核心 `.dm` 文件及 `customHooks.ts` 导出的全部 `AUDITED_HOOK_KEYS`（按声明者 `${ownerTypePath}::${hookName}` 索引，含移植钩子、纯视听核验钩子及其私有辅助 proc 如 `temp_meth_explosion`）。
    *   按仓库 `*-lib.ts` + 薄 CLI 分层惯例：将指纹对比与签收纯逻辑放入 `scripts/pharmacy-audit-lib.ts`（供 Vitest 无副作用导入单测），`scripts/pharmacy-audit.ts` 仅作 CLI 入口（通过 `--stamp` 触发唯一 manifest 写回）；在 `package.json` 注册 `pharmacy:audit`: `bun scripts/pharmacy-audit.ts`。

##### 20. `src/pharmacy/__tests__/fermiEngine.test.ts` (Create) & `src/pharmacy/__tests__/catalogAndExtract.test.ts` (Modify — 补审计用例)
*   **Actionable Steps**:
    *   `fermiEngine.test.ts` 按 4 组主题编写回归用例：
        *   ① **核心物理与上游怪癖**：双轨时钟互斥不重复加热、首步 `1.0s` 无加热及首步 `toDelete` 延后 1 tick 结算、`REACTION_INSTANT` `&&` 怪癖与产率乘平均纯度、`addReagent` 以 `creationPurity` 混液（`overly_impure` 产物下 tick 抹平）/`0` 纯度回退 `creationPurity`/`0` pH 倒杯重置/`overrideBasePh`/新建试剂同步递归链式反应、`REACTION_PH_VOL_CONSTANT`、`CHEMICAL_MAXIMUM_TEMPERATURE = 99999` 高温放热乘 `SPECIFIC_HEAT_DEFAULT (200)`、`beaker_cryo`（`60u`）阻止反应与酸碱缓冲但正常传热、`trans_to` 满杯截断与 5 种反应助剂拦截（含 `inversing_buffer` 余量入杯/不扣源 Bug、`speed_agent` 公式与多反应 `1/N` 扣减）、`catalyst_agent` `< 0.5` 变号反转与移除不复位、`offCooldown` 计数器、声明者链含/不含基类 `/datum/chemical_reaction` 惩罚及 `cryostylane`/`reagent_explosion`/`explodeInvertSmoke` `||` 怪癖；
        *   ② **6 设备边界与余量语义**：天关 7 种烧杯精确容量（`60/120/150/180/200/300/60u`）、分配器强制 `added_purity = 1`（`sugar`/`ethanol` 不掉 `0.5`）、磨粉机默认 `creationPurity`、`heater_refill_buffer` 单槽 100u 上限、部分余量不足 `clamped` 与耗尽/满杯 `blocked`、`jerrycan_200` 禁入 `chemMasterBeakerKind`、HPLC 闭区间/耗时/保留体积/窗外留存/逆产物 100% 无损耗继承源 `ph` 转出并经 `ChemMaster` 透传 `convertedFromInverse`、ChemMaster 7 类容器精确容量（含 `medbottles`/`hypos` `50/100u`、`pen_injectors 25u`、`darts 10u`）与 `'ALL'` 逐试剂顺序传输遇反应阻断；
        *   ③ **三大黄金场景与装入规划**：巴美坦链、喷替酸多杯前体链（且 `sodiumchloride` 不误报失真）、单杯 180u 原位混合贴片，以及 `buildRecipeLoadPlan` 催化剂固定量/动态 `(dispenserTier, dispenserEmag)` 三路分流/稀释前体换算/温度感知防副反应排序；
        *   ④ **降级器与求解器**：无状态防并行加热不变量（不误弹单步 `replace_beaker`、时钟推进前自动弹非焦点加热杯、全 14 动作 `focusedBeakerId` 转移）、`wait_until` 升温起反应（含 `REACTION_INSTANT` 且不受背景杯自发反应误终止）/ `wait_timeout` 与 `max_ticks_exceeded` 熔断、HPLC 双槽互换、`upstream_unresolved` 阻断、`1u` 整数步进与满杯不可达诊断 + `floor`/`ceil` 回验、任意边界 `k` 前缀检查点与 `rng.getState()` 比特级一致、`dyadicFractions()` 渐进加密与轮询截断、`LiveRehearsalSession` 提交回协议与实时演练结果一致。
    *   在 `catalogAndExtract.test.ts` 导入 `scripts/pharmacy-audit-lib.ts` 补齐基于内联合成 `.dm` fixture 的指纹漂移（含声明者 `VERIFIED_COSMETIC_HOOKS` 与私有辅助 proc 变更检出）单测。

---

#### Phase 4: 存储、不可变分支树与跨模式导出桥接

##### 21. `src/pharmacy/storage.ts` (Create)
*   **Actionable Steps**:
    *   **根存储 Schema 与冷启动默认态**：
        *   `PharmacyWorkbenchStorageV1`: `{ schemaVersion: 1, activeTargetId: string, draftsByTargetId: Record<string, { protocol: PharmacyProtocol; activeParentNodeId: string | null; updatedAt: number }>, recentTargetOrder: string[] }`（LRU 保留最多 `20` 个目标草稿；ID 命名空间约定单药目标 `id === reagentId`、复合目标 `compound:<id>` 防重名，切至未保存单药时按目录即时构造并在首次存分支时落盘；冷启动默认目标为 `sal_acid`，默认台面 `1` 只 `beaker_120` 大烧杯空杯，满配 T4，只读游标位于末尾）；
        *   `PharmacyTreesStorageV1`: `{ schemaVersion: 1, targets: Record<string, ResearchTarget>, nodesById: Record<string, ExperimentTreeNode> }`；
        *   `PharmacyArchiveJsonV1`: `{ schemaVersion: 1, exportedAt: number, targets: ResearchTarget[], nodes: ExperimentTreeNode[] }`；
        *   写盘统一返回 `{ ok: boolean; error?: 'quota_exceeded' | 'unavailable'; strippedCache?: boolean }`。
    *   **双 Key 语义化并发写回与 `trees:v1` 依赖删除**：提供 `updatePharmacyTreesInStorage(updater, storage?)` 与 `updatePharmacyWorkbenchInStorage(updater, storage?)`（按 `targetId` 局部更新防双标签页编辑不同目标互覆）+ `storage` 事件监听；实现 `appendBranchNode`、同目标删中间节点上挂并置 `branchStepIndex = null`、`findDownstreamTreeDependents`（仅扫描 `trees:v1` 跨目标传递闭包）以及 `deleteTreeNode(nodeId, mode: 'node_only' | 'cascade')`（`'node_only'` 模式必须在同一次 `updatePharmacyTreesInStorage` 事务内清空全部传递下游节点的 `cachedDerivation`，防止脏缓存掩盖已删上游；两种模式均绝不越界篡改 `workbench:v1` 中其他目标草稿）。
    *   **单键缓存与纯函数目标摘要派生**：`cachedDerivation` 仅由单一 `simKey`（`${baselineCommit}:${ENGINE_DERIVATION_VERSION}`）守卫，存目标无关仿真产物（`snapshotsByBeakerId`、`printedBatches`、`simStats`、`primaryImpurityByReagentId`）；导出纯函数 `deriveTargetSummary(cachedDerivation, target)` 在展示期即时派生 `ExperimentSummary`；导出同步纯函数 `resolveUpstreamSnapshot(ref, allTrees, catalog)`（命中 `cachedDerivation` 前先执行 O(depth ≤ 8) 祖先节点存在性校验，未命中则在深度 `≤ 8` 下同步 `summary_only` 重放，返回 `{ ok: true, snapshot } | { ok: false, reason: 'missing_upstream' | 'cycle' | 'upstream_failed' | 'beaker_missing' }`）与独立异步分片批量刷新 `refreshOutdatedTreesChunked`。
    *   **配额与宽容安全归档**：按 UTF-16 字节（`str.length * 2 ≤ 1 MB` / `≤ 200` 节点）做软配额护栏，触发超限时直接剥离 `cachedDerivation` 并维持内存态运行；JSON 导出自动附带上游闭包，导入做白名单字段重建（显式丢弃 `__proto__`/`constructor`/`prototype`、单文件 `≤ 2 MB`、忽略外部携带的 `cachedDerivation` 按需重算），仅丢弃自身 Schema 损坏的节点，上游缺失时保留合法下游节点并在导入报告标明 `missing_upstream`。

##### 22. `src/pharmacy/exportBridge.ts` (Create)
*   **Actionable Steps**:
    *   导出 `auditExportToMetabolism(source: BeakerSnapshot | PrintedBatch, options: { beakerDeliveryMethod?: 'INGEST' | 'PATCH' | 'INJECT'; channel: 'regimen_library' | 'share_url' })`：
        *   固定导出 **1 份**容器（同容器多组分共享 `groupId = GROUP_ID_MIN (1)`）；
        *   容器映射：`pills` → `INGEST`、`patches` → `PATCH`、`hypos`/`pen_injectors`/`darts` → `INJECT`、`medbottles`/`tubes`/台面烧杯 → `options.beakerDeliveryMethod ?? 'INGEST'`；
        *   校验主站 `REAGENTS` 收录（`mappedDoses.length === 0` 时返回不可导出状态）；覆盖 `DOSE_BOUNDS`（`volume: [0.01, 500]`、`purity: [0.05, 1]`、`temp: [5, 1200]`）夹取提示、复用 `regimenStorage.ts` 的 `getContainerMeta(method).maxVolume` 校验载体总容量提示、纯度下界跨越 `inverseChemVal` 预警，以及基于 `ReagentInstance.convertedFromInverse` 运行时标记记录 `invertedReagentIds`（不误判直接合成的双身份试剂如 `blacktar_liquid`）。
    *   导出 `saveExportToRegimenLibrary(auditResult, name, storage?)`：调用 `updateSavedRegimensInStorage`，若 `name` 已存在自动追加递增后缀 `(2)`/`(3)` 防止静默覆盖既有方案。
    *   导出 `buildCleanMetabolismShareUrl(auditResult, currentHref)`：基于 `new URL(currentHref)` 执行 `url.searchParams.delete('mode')` 兼容 `base: './'` 子路径，再复用 `scenarioShare.ts` 的 `buildScenarioShareUrl`。

##### 23. `src/pharmacy/__tests__/storageAndBridge.test.ts` (Create)
*   **Actionable Steps**:
    *   **存储与树测试**：不可变追加、同目标删中间节点置空 `branchStepIndex`、`deleteTreeNode` 的 `'node_only'`（同事务清空下游 `cachedDerivation`、下游保留并标 `missing_upstream`）与 `'cascade'` 两种模式且不越界修改 `workbench:v1`、单键 `simKey` + `deriveTargetSummary` 编辑复合目标即时更新、同步 `resolveUpstreamSnapshot` 祖先存在性核验与四类错误返回、异步 `refreshOutdatedTreesChunked`、DAG 环与深度 `≤ 8`、`updatePharmacyTreesInStorage` 与 `updatePharmacyWorkbenchInStorage` 双 Key 并发写回、`workbench:v1` LRU 20 上限、UTF-16 配额剥离 `cachedDerivation` 并维持内存态运行、JSON 白名单防原型污染/忽略外部 `cachedDerivation` 与上游缺失保留下游报告。
    *   **导出桥接测试**：固定单份导出同 `groupId`、7 类容器 + 烧杯途径映射、`DOSE_BOUNDS`（含 `0.01u` 微量无放大）夹取、跨反相阈值预警、`convertedFromInverse` 运行时标记不误判直接合成双身份试剂、空映射阻断、剥离 `?mode=pharmacy` 子路径 URL、同名方案自动后缀追加与 `updateSavedRegimensInStorage` 并发写回。

---

#### Phase 5: 制药工作台 UI、顶层接入与文档收敛

##### 24. `src/pharmacy/hooks/usePharmacyPlayback.ts` (Create) & `src/pharmacy/hooks/usePharmacyWorkbench.ts` (Create)
*   **Actionable Steps**:
    *   `usePharmacyPlayback`：管理只读视图游标与协议尾部 `LiveRehearsalSession`（复用共享步进内核、整数 `elapsedTicks` 计量，启动前执行无状态防并行加热检查、`visibilitychange` 切后台自动暂停、卸载清理计时器与监听，暂停/动作/退出合并为单次协议提交与单条撤销记录）。
    *   `usePharmacyWorkbench`：管理当前研究目标、草稿协议、内存级撤销/重做栈（支持 `Ctrl+Z`/`Ctrl+Y` 及 macOS `Cmd+Z`/`Cmd+Shift+Z`，上限 50 步；表单输入聚焦、IME 组合态 [`isImeComposing`] 或 `dialog:modal, [role="dialog"][aria-modal="true"]` 打开时自动屏蔽快捷键；修改设备等级与随机种子均入撤销栈）、`useMemo` 确定性重放、`refreshOutdatedTreesChunked` 后台刷新与双 Key `storage` 同步。

##### 25. `src/pharmacy/styles/pharmacy.css` (Create)
*   **Actionable Steps**:
    *   单一作用域 CSS 文件，全部规则冠以 `.ph-*` 前缀，消费 `src/styles/tokens.css` 与 `src/styles/shared.css`；在 `html[data-app-mode="pharmacy"], html[data-app-mode="pharmacy"] body` 下于 `min-width: 1025px` 启用 `height: 100%; overflow: hidden;` 双栏独立列滚动（44%/56%，适配 `1280×800` 与 `1440×900`），`≤ 1024px` 保持自然单列滚动并在 `@media (max-width: 1024px)` 下覆写 `--toast-bottom` 以避让右下角 `ScrollJumpButton`（不反向污染 `shared/overlays.css`）。

##### 26. `src/pharmacy/PharmacyApp.tsx` (Create) 及模块化组件清单（`src/pharmacy/components/`，Create）
*   **Actionable Steps**（复用既有 `src/components/NumericInput.tsx`、`src/components/TooltipHost.tsx`、`src/components/ui/ModalDialog.tsx`、`src/components/ui/CollapsibleSection.tsx`、`src/components/ui/SliderNumericRow.tsx`、`src/components/ui/ToastHost.tsx`、`src/components/ui/ScrollJumpButton.tsx`、`src/components/charts/ChartSvgFrame.tsx` [含 `ChartPanelShell` / `LegendLineChip`]、`src/hooks/useToast.ts`、`src/hooks/useMediaQuery.ts` 与 `src/utils/browser.ts` [`copyTextToClipboard` / `downloadTextFile` / `isImeComposing`]；按本仓 `patient/`、`regimen/`、`charts/` 分目录惯例拆分复杂机台与独立弹窗，避免单文件巨石组件）：
    *   `src/pharmacy/PharmacyApp.tsx`：顶层装配、独立 `<TooltipHost />`、`<ToastHost />`、`<ScrollJumpButton targetId="ph-diagnosis-section" enabled={useMediaQuery('(max-width: 1024px)')} />` 与双栏骨架。
    *   `src/pharmacy/components/PharmacyHeader.tsx`、`CompoundTargetModal.tsx`、`ArchiveModal.tsx`：顶栏研究目标切换器、撤销/重做、步进/`1x` 实时演练控制条、保存新分支与重置，以及两个独立弹窗（复合目标编辑器与 JSON 归档导入/导出，均复用 `ModalDialog`）。
    *   `src/pharmacy/components/BeakerTray.tsx`：常驻多烧杯托盘（`beaker_60` / `beaker_120` / `beaker_150` / `beaker_180` / `jerrycan_200` / `beaker_300` / `beaker_cryo` [60u]）、切换操作杯/观测杯/正式输出杯、新建烧杯与配置起始来源。
    *   `src/pharmacy/components/MachineWorkbench.tsx` + `src/pharmacy/components/machines/`（`DispenserPanel.tsx`、`HeaterPanel.tsx`、`HplcPanel.tsx`、`ChemMasterPanel.tsx`、`GrinderAndPourPanel.tsx`）：左栏「手操」Tab 容器与分机台子面板（分配器 [T1–T4 + Emag + 自由取料]、反应室 [`heaterTier` T1–T4 调节 + 温控/空机关电 + 200u（酸/碱各上限 100u）缓冲槽 + 单槽补槽 + 前瞻目标 pH 逆求]、HPLC [`hplcTier` T1–T4 调节 + 谱峰预览 + 逆产物/随机 `mass` 避峰提示]、ChemMaster 3000 [`2 * chemMasterBeakerKind.maxVolume` 缓冲槽 + 7 类容器批量打印，含 `medbottles`/`hypos` `50u`/`100u` 双档]、磨粉机 [列表直显各原料默认入杯 `creationPurity`%] 与烧杯互倒及显式 `eject_beaker`）。
    *   `src/pharmacy/components/ProtocolTimeline.tsx`：左栏「工艺轴」Tab，配料卡零弹窗行内编辑（启停、快搜换药、`NumericInput` / `SliderNumericRow` 微调、`@dnd-kit/core` 拖拽调序、一键「拆出为后一步」）、步间插步与 `eject_beaker`、只读隐式搬运步数徽章（如 `+1步`/`+2步`）、前瞻目标 pH 逆求、只读游标条、显式「从此步新建分支」、失效步高亮与后续 `suspended` 折叠态。
    *   `src/pharmacy/components/SweepDrawer.tsx`：1s 分片单维参数扫描（连续渐进加密与离散候选缓冲试剂）及加料顺序扫描抽屉，含进度条、取消按钮与一键缩窄局部精扫。
    *   `src/pharmacy/components/RecipeBrowser.tsx`：左栏「配方」Tab，全量配方搜索与逆产物来源检索、递归前体依赖树（点击下钻 + 顶栏面包屑、多配方切换下拉、分配器可直出项默认折叠并支持展开查看合成配方）、最佳带锁定到右图、调用 `buildRecipeLoadPlan` 按目标产量/倍率与选定烧杯一键装入工艺。
    *   `src/pharmacy/components/HookSnippetModal.tsx`：异步动态加载并纯文本渲染 `hook-snippets.generated.json` 源码片段的弹窗（复用 `ModalDialog`）。
    *   `src/pharmacy/components/FinishedProductsPanel.tsx`：左栏「成品」Tab，展示 ChemMaster 批量成品（`printedBatches`）与台面烧杯，固定单份触发双通道导出（台面烧杯/药瓶提供投递途径选择）。
    *   `src/pharmacy/components/ExportAuditModal.tsx`：导出前结构化审计确认弹窗（映射清单、非代谢过滤、`DOSE_BOUNDS` 夹取、跨反相阈值预警、已转化逆产物与双通道执行）。
    *   `src/pharmacy/components/PurityDiagnosticsCard.tsx`：右栏置顶「产物纯度与不纯归因卡」，含观测容器切换、总步数、最短间隔、失真标记、`prob()` 种子数值输入与随机切换按钮、各产物最终纯度/反相态与四维不纯原因拆解。
    *   `src/pharmacy/components/PharmacyCharts.tsx`：右栏中段紧凑曲线区（内联管理切图状态），复用 `ChartSvgFrame` / `ChartPanelShell` / `LegendLineChip`，默认仅常驻「温度 & pH 曲线」（最佳带、过热线、垂直事件标尺与最多 4 条对照树虚线），可选切图查看组分体积或纯度-时间曲线，支持折叠。
    *   `src/pharmacy/components/ComparisonTreePanel.tsx`：右栏下半默认首 Tab，不可变分支树（最多 3 级缩进 + 扁平排序 + 实机/沙盒筛选）、单药/复合指标列（经 `deriveTargetSummary` 实时派生）、勾选虚线叠图（≤4）、载回、依赖删除三选确认弹窗、跨目标「基于上游新分支衍生对照分支」及旧基线重算提示。
    *   `src/pharmacy/components/BeakerSlicePanel.tsx`：右栏下半「当前烧杯切片」Tab，逐组分切片表、活跃平衡反应状态与「复制诊断 JSON」（复用 `copyTextToClipboard`）。
    *   `src/pharmacy/components/PharmacyEventLog.tsx`：右栏下半「事件日志」Tab，按时刻分组记录事件、点击跳时刻与打开 `HookSnippetModal`。

##### 27. `src/Root.tsx` (Create)、`src/main.tsx` (Modify)、`src/App.tsx` (Modify — 样式入口)、`src/styles/metabolism/layout.css` (Modify)、`src/styles/shared/overlays.css` (Modify) & `src/styles/index.css` (Delete)
*   **Actionable Steps**:
    *   `src/Root.tsx` 静态导入 `src/App.tsx`，仅在 `?mode=pharmacy` 时 `React.lazy` 动态加载 `src/pharmacy/PharmacyApp.tsx`（外包 `Suspense` 骨架屏 + 轻量 `ErrorBoundary` 提供刷新兜底）；在 `useLayoutEffect` 中同步设置 `document.documentElement.dataset.appMode = 'metabolism' | 'pharmacy'`（避免主站首帧滚动条闪烁），并同步切换 `document.title`（药房模式设为「天关13 制药工艺研究台」）。
    *   调整样式聚合入口：`src/main.tsx` 直接引入 `src/styles/tokens.css` 与 `src/styles/shared.css` 并渲染 `<Root />`；`src/App.tsx` 独立引入 `src/styles/metabolism.css`；同阶段删除 `src/styles/index.css`。
    *   修改 `src/styles/metabolism/layout.css`：将 `@media (min-width: 901px)` 的根滚动锁定精确限定为 `html[data-app-mode="metabolism"], html[data-app-mode="metabolism"] body { height: 100%; overflow: hidden; }`；在 `src/styles/shared/overlays.css` 中将 `.toast-container` 底距改为 `bottom: var(--toast-bottom, ...)`（共享层保持零业务模式判断，由 `pharmacy.css` 在 `≤ 1024px` 下覆写 `--toast-bottom`）。

##### 28. `src/engine/__tests__/docsSync.test.ts` (Modify)、`docs/ARCHITECTURE.md` (Modify) & `docs/UPSTREAM_CACHE.md` (Verify/Sync)
*   **Actionable Steps**:
    *   在 `docs/ARCHITECTURE.md` 第 1 节登记 `src/Root.tsx`、拆分后的样式入口（移除已删除的 `src/styles/index.css`，确保同阶段 `docsSync.test.ts` 链接校验不报错）、`src/pharmacy/` 与 `scripts/pharmacy-*`，第 4 节更新双域隔离不变量（文档保持 `≤ 30 KB`，不写入全量配方明细）；因 `?mode=pharmacy` 属隐藏入口，本期不改动 `CHANGELOG.md`。
    *   在 `src/engine/__tests__/docsSync.test.ts` 将 `docs/designs/pharmacy-simulator.md` 同步纳入两处 `docFiles` 校验列表（或抽取为单一常量），并将 `src/pharmacy/data/catalog.generated.json`（`baselineCommit`）与 `scripts/pharmacy-upstream-manifest.json`（`baseCommit`）纳入既有 `UPSTREAM_BASELINE.commit` 上游基线一致性校验；需要访问 `../Tianguan13` 的上游比对用例在离线环境自动跳过。
    *   同步核对 `docs/UPSTREAM_CACHE.md` 中的化学房上游文件索引与实现保持一致。

---

### Verification Plan

*   **编译、类型检查与生产构建**：
    *   `bun run typecheck`（`tsc --noEmit` 严格模式通过，无未用局部变量/参数）；
    *   `bun run build`（`tsc -b && vite build` 通过，核查 `dist/assets/` 确认 `PharmacyApp`、`catalog.generated.json` 与 `hook-snippets.generated.json` 均落在独立 lazy chunk，主代谢模拟器初始 chunk 不含 `src/pharmacy/` 代码与数据）；
    *   离线 Nix 构建验证（在具备 Nix 环境的机器执行 `nix build`；若修改了 `bun.lock` 须先执行 `nix develop -c bun2nix -o bun.nix`）：确认无 `../Tianguan13` 访问权时构建通过。
*   **自动化测试与上游对账**：
    *   `bun run test`（`vitest run` 全部既有测试文件与新增 4 个 `src/pharmacy/__tests__/*.test.ts` 文件全部通过，主站 `baselineDiff.test.ts`、`reagentContracts.test.ts`、`upstreamTools.test.ts`、`regimenStorage.test.ts` 与 `docsSync.test.ts` 无回归）；
    *   `bun run pharmacy:audit`（在存在 `../Tianguan13` 时验证无未预期指纹漂移）。
*   **手工 / 浏览器端到端验证**：
    *   主站访问 `/`：确认无任何药房公开入口，既有场景编辑、`#s=` 分享与方案库无回归；
    *   视口矩阵：在 `1440×900`、`1280×800`、`960×800`（验证 `901–1024px` 单列滚动无根滚动锁定且 Toast 不遮挡跳转按钮）与 `≤ 900px` 视口下分别访问 `/?mode=pharmacy` 及子路径 `./?mode=pharmacy`；
    *   CUJ 1：水杨酸多组缓冲方案对比 → 绑定快照至沙丁胺醇压至 `< 0.25` → HPLC 提纯高纯度巴美坦；
    *   CUJ 2：配料卡拆步 → 前瞻目标 pH 逆求（`1u` 反应室整数步进）→ 1s 分片渐进密扫、离散候选缓冲试剂扫描与加料顺序扫描；
    *   CUJ 3：只读游标、显式分支自动留档、失效步停机挂起与 `1x` 实时演练折叠提交；
    *   CUJ 4：单只油桶/烧杯先合成 `120u` 甘露醇，原位补加 `30u` 丙酮 + `30u` 氧气转化为 `90u` 神经碱 + 残留 `90u` 甘露醇（合计 `180u`）→ ChemMaster 均分为 `9` 张 `20u` 贴片；
    *   CUJ 5：配方浏览器逐层下钻喷替酸前体树（面包屑回溯）+ 多配方切换 + 按产量装入并多杯装配高纯度喷替酸（`sodiumchloride` 不误报失真）；
    *   CUJ 6：将单张 `20u` 复合贴片（含 `0.01u` 级微量残留）导出至给药方案库及新标签页打开主站 `#s=`，验证双标签页 `storage` 同步互不覆盖。

--------------------------------------------------------------------------------

*Drafted with EGM*
