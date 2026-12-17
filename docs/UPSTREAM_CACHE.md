# 上游 `Tianguan13` 源码检索缓存（UPSTREAM_CACHE）

> 记录已在上游 `Tianguan13` 仓库验证存在的精确 `.dm` / `.json` 路径、关键符号与机制结论（注意 `atmospherics/`、`impure_reagents/`、`drinks/`、`food_and_drinks/`、`living/blood.dm` 等非直观子目录）。
>
> - **上游仓库位置**：固定位于同级目录 `../Tianguan13`（需要查阅但无法读取时请主动提示用户）；以下路径均相对上游仓库根目录。
> - **当前基准提交**：`78584ebfda1171afe325084f992a95e07b42ea26`
> - **在线 Wiki 参考**：TG13 中文 Wiki 药物章节（`https://tgwiki.spacestation14cn.com/index.php?title=Guide_to_chemistry#%E8%8D%AF%E7%89%A9_2`）

---

## 1. 化学机制核心与宏定义

- `tgstation.dme`：全库 BYOND 编译入口与 `#include` 加载顺位清单（主线及全部 `modular_*` 覆写顺序的权威来源：主线 `code\` → `modular_skyrat\` → `modular_zh\` → `modular_zubbers\` → `modular_zzplurt\` → `modular_tianguan\`；覆写规范见 `modular_zzplurt/readme.md`、`modular_zubbers/readme.md`）
- `code/__DEFINES/reagents.dm`、`code/__DEFINES/reagents_specific_heat.dm`、`code/__DEFINES/mobs.dm` & `code/__HELPERS/reagents.dm`：`REAGENTS_METABOLISM`、`REAGENTS_EFFECT_MULTIPLIER` / `REM`（`2.5`）、`METABOLIZE_FREE_CONSTANT`、`CHEMICAL_QUANTISATION_LEVEL`、`CHEMICAL_VOLUME_ROUNDING`、`SPECIFIC_HEAT_DEFAULT`、常见试剂性状/化学标记宏
- `code/_globalvars/lists/reagents.dm`：全局试剂表、全局化学反应稀疏索引构建及 ChemMaster 可打印容器分类列表
- `code/__DEFINES/atmospherics/atmos_mob_interaction.dm`：`T0C`、`BODYTEMP_NORMAL`、`BODYTEMP_HEAT_DAMAGE_LIMIT`、`BODYTEMP_COLD_DAMAGE_LIMIT` 及冷热损伤层级常量
- `code/__DEFINES/blood.dm` & `code/datums/wounds/slash.dm`：`BLOOD_VOLUME_NORMAL`（560u）、各百分比警戒阈值及 `TRAIT_BLOOD_FOUNTAIN`（阻止凝血并在出血伤口每 tick 施加 `+0.25` 出血加速）
- `code/modules/reagents/chemistry/holder/mob_life.dm`：`metabolize()`、肝脏毒素耐受跳过逻辑、毒素伤肝累加公式与上限、入体纯度反相（`process_mob_reagent_purity`）、静滞（Stasis）处理
- `code/modules/reagents/chemistry/holder/holder.dm` & `properties.dm`：试剂容器的加液、移除、传输与加权纯度/pH/热容/温度计算
- `code/modules/reagents/chemistry/holder/reactions.dm`、`code/modules/reagents/chemistry/equilibrium.dm` & `code/modules/reagents/chemistry/recipes.dm`：反应触发调度、平衡动力学步进与 `/datum/chemical_reaction` 配方基类定义
- `code/modules/reagents/chemistry/reagents.dm`：`/datum/reagent` 基类、纯度缩放过量阈值、逆产物纯度换算与分子量默认分配
- `code/modules/reagents/chemistry/reagents/reaction_agents_reagents.dm` & `catalyst_reagents.dm`：酸碱缓冲剂/反应助剂的转移拦截机制与催化剂定义
- `code/controllers/subsystem/processing/reagents.dm` & `code/controllers/subsystem/machines.dm`：化学反应子系统与机器子系统的周期配置

---

## 2. 药物、毒素与杂质定义

- **内置试剂归类（`ReagentDef.category`）→ 上游默认 `.dm` 与例外映射**（覆盖全部内置试剂，见 [REAGENT_INDEX.md](REAGENT_INDEX.md)）：
  - `c2` → 默认 `code/modules/reagents/chemistry/reagents/cat2_medicine_reagents.dm`
    - 例外：`granibitaluri` 位于 `code/modules/reagents/chemistry/reagents/medicine_reagents.dm`（`/datum/reagent/medicine/granibitaluri`）
  - `superior` / `unique` / `special` → 默认 `code/modules/reagents/chemistry/reagents/medicine_reagents.dm`（含 `/datum/reagent/medicine/New()` 中设定的 `REAGENT_REVERSE_METABOLISM`）
    - 例外：`determination`（`/datum/reagent/determination`）与 `godblood`（`/datum/reagent/medicine/omnizine/godblood`）位于 `code/modules/reagents/chemistry/reagents/other_reagents.dm`；`honey` 位于 `code/modules/reagents/chemistry/reagents/food_reagents.dm`；`lidocaine` 位于 `modular_skyrat/modules/modular_reagents/code/reagents/medicine.dm`
    - 覆写提示：`rezadone` 与 `regen_jelly` 的 `expose_mob` 在 `modular_skyrat/master_files/code/modules/reagents/medicine_reagents/medicine_reagents.dm` 中有扩展覆写
  - `drug` → 主线默认 `code/modules/reagents/chemistry/reagents/drug_reagents.dm`（`nicotine` 在 `modular_skyrat/master_files/code/modules/reagents/chemistry/reagents.dm` 有成瘾权重覆写）
    - 例外：`twitch` / `demoneye` 位于 `modular_skyrat/modules/deforest_medical_items/code/chemicals/`；`cocaine` / `freebase_cocaine` / `opium` / `heroin` / `blacktar` / `blacktar_liquid` / `pcp` / `quaalude` / `thc` / `thc_concentrated` 位于 `modular_skyrat/modules/morenarcotics/code/`（`cocaine.dm` 另含可卡因与游离碱可卡因的体内即时合并反应）；`copium` 位于 `modular_zzplurt/code/modules/reagents/chemistry/reagents/drug_reagents.dm`
  - `toxin` → 默认 `code/modules/reagents/chemistry/reagents/toxin_reagents.dm`（已全量收录全部常规毒素与强酸系，含 `acid`、`fluacid`、`nitracid`、`industrial_waste`、`cyanide`、`plasma`、`tetrodotoxin` 等；其中 `modular_skyrat/modules/customization/modules/reagents/chemistry/reagents/toxin_reagents.dm` 为 `plasma` 与 `acid` 覆写了 `process_flags = REAGENT_ORGANIC | REAGENT_SYNTHETIC`）
    - 例外：`bio_acid`（`/datum/reagent/toxin/acid/bio_acid`）位于 `code/modules/antagonists/changeling/powers/_biodegrade_bioacid.dm`；`c4_b_gone`（`/datum/reagent/toxin/acid/c4_b_gone`）位于 `modular_zubbers/code/game/objects/items/grenades/plastic.dm`
  - `inverse` → 默认 `code/modules/reagents/chemistry/reagents/impure_reagents/impure_medicine_reagents.dm`（位于 `reagents/impure_reagents/` 子目录，含 `permonid`、`monkey_dust`、`epoetin_alfa`、`sadness` 等毒品逆产物）
    - 例外：`lidopaine`（`/datum/reagent/inverse/lidocaine`）位于 `modular_skyrat/modules/modular_reagents/code/reagents/medicine.dm`；`chloralax` / `methanol` / `ipecacide` / `rosenol` 位于 `code/modules/reagents/chemistry/reagents/impure_reagents/impure_toxin_reagents.dm`；`toxic_monomers`（`/datum/reagent/inverse` 基类）位于 `code/modules/reagents/chemistry/reagents/impure_reagents.dm`
  - `helper` → 按类型分属 4 个文件：
    - 食物/糖（`nutriment`、`peptides`、`sugar`，`/datum/reagent/consumable` 基类含 `REAGENT_UNAFFECTED_BY_METABOLISM` 与营养值，另含 `caramel` 焦糖）：`code/modules/reagents/chemistry/reagents/food_reagents.dm`
    - 饮品（`ethanol`）：`code/modules/reagents/chemistry/reagents/drinks/alcohol_reagents.dm`（位于 `reagents/drinks/` 子目录）
    - 常规溶剂、麻醉气体与接触灼烧剂（`water`、`nitrous_oxide`、`impedrezene`、`hydrogen_peroxide`、`acetone_oxide`、`fuel`）：`code/modules/reagents/chemistry/reagents/other_reagents.dm`
    - 纵火与高温烧伤剂（`clf3`、`phlogiston`、`napalm`、`thermite`）：`code/modules/reagents/chemistry/reagents/pyrotechnic_reagents.dm`
- **后续扩展待接入目录**：
  - `code/modules/reagents/chemistry/reagents/` 下还有 `atmos_gas_reagents.dm`、`pyrotechnic_reagents.dm`、`catalyst_reagents.dm`、`reaction_agents_reagents.dm`、`unique/`（含 `code/modules/reagents/chemistry/reagents/unique/eigenstasium.dm` 中的 `/datum/reagent/eigenstate` 本征素）
  - 模组目录中的其余未接入药物与边缘子类型：
    - `modular_skyrat/modules/synths/code/reagents/reagents.dm`：合成人专用药物 `/datum/reagent/medicine/system_cleaner`、`liquid_solder`、`nanite_slurry` 及 `/datum/reagent/medicine/taste_suppressor`（以及 `syndicate_nanites`、`stimulants`、`leporazine` 的 `REAGENT_SYNTHETIC` 标记覆写）
    - `modular_skyrat/modules/customization/modules/reagents/chemistry/reagents/other_reagents.dm`：`/datum/reagent/medicine/dermagen`（外涂祛疤）
    - `modular_skyrat/modules/modular_reagents/code/reagents/medicine.dm`：另含 `/datum/reagent/medicine/coagulant/fabricated`（医疗枪合成凝血剂）
    - `modular_zubbers/code/modules/antagonists/heretic/paths/void.dm`（`/datum/reagent/medicine/cryoxadone/heretic` 虚空之触）与 `modular_zubbers/code/modules/antagonists/heretic/knowledge/tricksters_cackle.dm`（`/datum/reagent/medicine/omnizine/heretic` 骗术师的狂笑）
    - 边缘违禁品子类型：`modular_skyrat/modules/morenarcotics/code/cocaine.dm`（`coca_powder`、`coca_paste`）、`thc.dm`（`thc/hash`）、`modular_skyrat/modules/cortical_borer/code/cortical_borer_chems.dm`（`methamphetamine/borer_version`）

---

## 3. 化学配方与体内即时反应

- `code/modules/reagents/chemistry/recipes/pyrotechnics.dm`：`彭斯莱特 + 肾上腺素` 与 `彭斯莱特 + 阿托品` 体内爆炸及清血反应（另含 `smoke_powder` 烟雾粉等用到糖的配方）
- `code/modules/food_and_drinks/recipes/food_mixtures.dm`（位于 `food_and_drinks/recipes/` 而非 `chemistry/recipes/`）：`有丝分裂素代谢因子 + 营养物 → 治疗肽`、`代谢抑制因子 + 营养物 → 朊病毒肽`、`/datum/chemical_reaction/food/caramel`（糖 `>= 413.15 K` 加热制焦糖）与 `/datum/chemical_reaction/food/caramel_burned`（焦糖 `>= 483.15 K` 烧焦变碳 `/datum/reagent/carbon`）
- `code/modules/reagents/chemistry/recipes/others.dm`：`/datum/chemical_reaction/eigenstate`（`bluespace + stable_plasma + caramel` 合成 `eigenstate` 本征素，需 `>= 350 K`、最佳 `600 K` / pH `9–12`，`chemistrytips.txt` 亦提示先将糖转为焦糖）
- 后续若扩展烧杯合成 / pH / 反应热，主线合成配方位于 `code/modules/reagents/chemistry/recipes/` 下的 `cat2_medicines.dm`、`medicine.dm`、`drugs.dm`、`toxins.dm`、`others.dm`、`special.dm`、`catalysts.dm`、`reaction_agents.dm`、`slime_extracts.dm`；模组配方分布于 `modular_skyrat/modules/modular_reagents/code/recipes/medicine_recipes.dm`、`modular_skyrat/modules/morenarcotics/code/`、`modular_zubbers/code/modules/reagents/chemistry/reagents/Recipes/others.dm`（物种变身配方）与 `modular_zzplurt/code/modules/reagents/chemistry/recipes/drugs.dm`。

---

## 4. 器官生理与人体损伤

- **器官基类与内脏**：
  - `code/modules/surgery/organs/_organ.dm`（标准器官阈值与被动自愈 `STANDARD_ORGAN_HEALING = 50/100000`）
  - `code/modules/surgery/organs/internal/liver/_liver.dm`（有机肝/进化肝/赛博肝 T1–T3、`liver_failure` 阶段效果、无肝惩罚）
  - `code/modules/surgery/organs/internal/stomach/_stomach.dm`（胃部吸收速率与消化逻辑）
  - `code/modules/surgery/organs/internal/heart/_heart.dm`（心脏衰竭与心停骤停触发）
  - `code/modules/surgery/organs/internal/lungs/_lungs.dm`（肺损伤影响呼吸频率与窒息阈值）
  - `strings/i18n/health_scan_labels.json`（器官健康扫描 4 档官汉状态：`正常` / `轻微损伤` / `严重损伤` / `无功能`）
- **碳基/人类生命循环与子系统周期**：
  - `code/modules/mob/living/life.dm`、`code/modules/mob/living/carbon/life.dm`、`code/modules/mob/living/carbon/carbon.dm`、`code/modules/mob/living/carbon/damage_procs.dm`、`code/modules/mob/living/damage_procs.dm`
  - `code/modules/mob/living/carbon/human/life.dm`、`code/modules/mob/living/carbon/human/_species.dm`（体表/核心温传导与自动回温对数方程）
  - `code/modules/mob/living/blood.dm`（位于 `living/` 而非 `carbon/`：失血、造血、低血量缺氧计算与 `get_blood_volume(apply_modifiers = TRUE)` 盐水稀释上限 `SALINE_DILUTION_CAP`）
  - `code/datums/status_effects/_status_effect.dm`、`code/datums/status_effects/stacking_effect.dm`、`code/datums/status_effects/drug_effects.dm`（叠加状态效果基类及 `/datum/status_effect/stacking/saline_glucose_dilution`：初始 `stacks = 1`、上限 `200`、衰减系数 `0.02/层`，在血中存活每秒 `+1` 线性把盐水血量倍率从 `~5x` 降至 `1x`，无盐水后按 `1/s` 衰减恢复）
  - `code/datums/status_effects/debuffs/stamcrit.dm`（耐力损耗 `>= 100` 触发倒地及 10 秒重置定时器）
  - `code/controllers/subsystem/mobs.dm` & `code/controllers/subsystem/processing/processing.dm`：`SSmobs` 周期 `wait = 2 SECONDS`，`SSprocessing` 周期 `wait = 1 SECONDS`（嵌入物/贴片驱动）
  - `code/modules/reagents/stacked_effects/stacked_effects.dm`：`GLOB.stacked_metabolization_effect`（`metabolize()` 末尾的多试剂协同副作用钩子，当前主要为咖啡/茶类饮品组合效果）
- **酸液腐蚀与试剂暴露管线**：
  - `code/modules/mob/living/living_defense.dm` & `code/modules/mob/living/carbon/human/human_defense.dm`：`/mob/living/expose_reagents`（按 `BIO` 护甲折算 `TOUCH|VAPOR` 透皮系数）、`/mob/living/carbon/human/expose_reagents`（内外供气屏蔽 `INHALE`）与 `/mob/living/carbon/human/acid_act(acidpwr, acid_volume, bodyzone_hit)`（`acidity = acidpwr * min(acid_volume * 0.005, 0.1)`；有衣物部位优先腐蚀最外层非 `UNACIDABLE` 衣物，裸露部位受 `acidity` 钝伤 + `2 * acidity` 烧伤，裸头按 `min(acidpwr * acid_volume * 0.1, 90)%` 触发毁容/剃发与 2 倍伤害；未指定部位时同时腐蚀背槽、腰带与手持物品）
  - `code/game/objects/obj_defense.dm`、`code/__DEFINES/acid.dm`、`code/modules/clothing/clothing.dm` & `code/datums/components/acid.dm`：`/obj/acid_act` 挂载 `/datum/component/acid`（由 `SSacid` 驱动持续腐蚀，含物品默认 `max_integrity = 200`、`MOVABLE_ACID_VOLUME_MAX = 300`、`ACID_DECAY_BASE = 1`、`ACID_DECAY_SCALING = 1` 及地面酸蚀衰减）

---

## 5. 制药容器、机器与成品获取

- `code/modules/reagents/reagent_containers/patch.dm` & `code/datums/embedding.dm`：`/obj/item/reagent_containers/applicator/patch`（上限 `40u`）默认挂载 `/datum/embedding/med_patch`（`embed_into` 注册进 `SSprocessing`，每次 `process_effect` 调用 `trans_to(owner, 0.75, PATCH)` 按容器内各组分含量比例同时缓释总计 `0.75u`，静滞暂停）；全库唯一绑定 `/datum/embedding/med_patch/instant` 即时一次性释放全部药量的物品是预制 `patch/synthflesh`（`20u` 100% 纯度合成肉）。
- `code/modules/reagents/reagent_containers/pill.dm`：`/obj/item/reagent_containers/applicator/pill` 单颗上限 `volume = 50`（`50u`），口服进入胃部消化。
- `code/_globalvars/lists/reagents.dm`：`GLOB.reagent_containers[CAT_PATCHES]` 仅包含 `/obj/item/reagent_containers/applicator/patch/style`（全部继承缓释基类），ChemMaster 与压药机均不能打印任意药物的即时贴片。
- `code/modules/reagents/reagent_containers/cups/_cup.dm`、`modular_zubbers/master_files/code/modules/reagents/reagent_containers/cups/_cup.dm` & `code/modules/reagents/reagent_containers/jerrycan.dm`：各规格烧杯（普通、大、塑料、超材料、蓝空与低温静滞烧杯 `beaker/noreact`）、天关13 烧杯容量覆写与 200u 塑料油桶定义
- `code/modules/reagents/reagent_containers/cups/bottle.dm`、`modular_zubbers/code/modules/reagents/reagent_containers/cups/bottle.dm`、`modular_skyrat/modules/hyposprays/code/hypovials.dm`、`modular_zubbers/code/modules/pen_medipens/pen_medipens.dm` & `modular_skyrat/modules/medical/code/smartdarts.dm`：ChemMaster 3000 可打印药瓶、注射小瓶、自动注射笔与智能毒镖容量定义
- `code/modules/reagents/chemistry/machinery/chem_dispenser.dm` & `modular_zubbers/code/modules/reagents/chemistry/machinery/chem_dispenser.dm`：化学分配器基础原料、天关13 四档/Emag 升级原料覆写与配方录制/出液逻辑
- `code/modules/reagents/chemistry/machinery/chem_heater.dm` & `tgui/packages/tgui/interfaces/ChemHeater.tsx`：反应室控温、微激光升级系数、内置酸碱缓冲槽逻辑与 TGUI 交互步进
- `code/modules/reagents/chemistry/machinery/chem_mass_spec.dm`：高效液相色谱仪（HPLC 光谱机）质量筛选提纯与逆产物分离逻辑
- `code/modules/reagents/chemistry/machinery/reagentgrinder.dm`、`code/game/objects/items.dm`、`code/datums/materials/`、`code/modules/hydroponics/grown/` & `code/modules/research/xenobiology/xenobiology.dm`：全能磨粉机研磨与榨汁逻辑、物品默认材料研磨映射、矿石/材料试剂表、可研磨/榨汁植物与史莱姆核心研磨产出定义
- `code/modules/reagents/chemistry/machinery/chem_master.dm` & `tgui/packages/tgui/interfaces/ChemMaster.tsx`：`ChemMaster 3000` 缓冲区转移、可打印容器类别（药丸、缓释贴片、药瓶、试管、注射药瓶、自动笔、毒镖）与分析面板纯度分档（`bad`/`average`/`good`）定义
- `code/modules/reagents/chemistry/items.dm`：`/obj/item/reagent_scanner` 试剂扫描仪输出格式（纯度按 `round(reagent.purity, 0.000001) * 100`% 显示）
- `code/modules/plumbing/plumbers/pill_press.dm`：`Chemical Press`（`/obj/machinery/plumbing/pill_press`）接入化学管道后，可设置单份容量并在 `CAT_PATCHES` 类别下自动批量压制缓释贴片。
- `code/game/objects/items/storage/medkit.dm` & `code/modules/vending/medical.dm`：`/obj/item/storage/medkit/advanced`（高级急救箱，含 `3` 张预制合成肉即时贴片）可在 `NanoMed Plus` 的 `premium` 栏位购买。
- `modular_zubbers/code/game/machinery/lizard_gas.dm` & `modular_zubbers/code/modules/research/designs/deforest_brand_bioregen_designs.dm`：`DeForest Brand Bio-Regenerator`（`/obj/machinery/biogenerator/lizard_gas_medvendor`）可消耗 `500 biomass` 打印预制 `patch/synthflesh`。
- `code/game/machinery/iv_drip.dm`、`code/modules/reagents/reagent_containers/chem_pack.dm` & `code/modules/reagents/reagent_containers/blood_pack.dm`：`/obj/machinery/iv_drip` 每次挂接单个容器（`100u` `/obj/item/reagent_containers/chem_pack`、`200u` `/obj/item/reagent_containers/blood` 或烧杯），在 `process(seconds_per_tick)` 中以 `transfer_rate * seconds_per_tick`（`transfer_rate` 上限 `5u/s`，即 `10u/tick`）调用 `trans_to(..., methods = INJECT)`，按容器余量比例共享同一输液泵速率。
- `code/modules/reagents/reagent_containers/syringes.dm` & `code/modules/reagents/reagent_containers/hypospray.dm`：普通注射器 `/obj/item/reagent_containers/syringe` 上限 `15u`（可选推注量 `5/10/15u`）；`/obj/item/reagent_containers/hypospray` 高压注射枪常规容量 `30u`（`CMO` `60u`、`combat` `90u`），每次按 `amount_per_transfer_from_this` 分次注入；紫色豪华生存笔 `/obj/item/reagent_containers/hypospray/medipen/survival/luxury/purple` 含 `5u` `/datum/reagent/medicine/regen_jelly/diluted`（稀释再生凝胶）。
- `code/modules/reagents/reagent_containers/medigel.dm`、`code/modules/reagents/reagent_containers/inhaler.dm` & `code/modules/reagents/reagent_containers/spray.dm`：医用凝胶瓶 `60u`（单次喷涂 `5/10u`，以 `PATCH` 方式作用）；吸入器；喷雾瓶 `250u`（单次 `5/10u` 生成 `chempuff`）。
- `code/modules/atmospherics/machinery/components/unary_devices/cryo.dm`：`/obj/machinery/cryo_cell` 冷冻舱装入烧杯后，在舱内气体达到 `CRYO_MIN_GAS_MOLES`（`5`）且乘员存活未满血/尚有伤口时，持续以 `VAPOR` 方式按 `(0.5 / (efficiency * 25)) * dt` 消耗烧杯药液并按 `efficiency * 25` 放大传输量。

---

## 6. 药物过敏、呕吐与化学过敏突变

- `code/datums/quirks/negative_quirks/allergic.dm` & `modular_zubbers/code/datums/quirks/negative_quirks/allergies.dm`：
  - `/datum/quirk/item_quirk/allergic`（极端药物过敏）：挂载 `COMSIG_MOB_REAGENT_TICK` 信号回调 `block_metab`，从 `/datum/reagent/medicine` 排除 `GLOB.allergy_reagent_blacklist` 后随机抽取 6 种过敏原（注意 `granibitaluri` 上游定义为 `/datum/reagent/medicine/granibitaluri`，不在 `/c2` 黑名单子树下）。
  - 若体内存在 `/datum/reagent/medicine/epinephrine`（肾上腺素），返回 `COMSIG_MOB_STOP_REAGENT_METABOLISM`（跳过过敏毒素/组胺与自身代谢消耗，但 `on_mob_life` 与过量判定照常执行）。
  - 若无肾上腺素：每 tick 追加 `3 * dt` 毒素（6 tox）并注入 `3 * dt` 组胺（6u `/datum/reagent/toxin/histamine`），同时有 `SPT_PROB(10, dt)`（约 19%/tick）触发 `vomit(VOMIT_CATEGORY_DEFAULT)` 及从 `list(ORGAN_SLOT_BRAIN, ORGAN_SLOT_APPENDIX, ORGAN_SLOT_LUNGS, ORGAN_SLOT_HEART, ORGAN_SLOT_LIVER, ORGAN_SLOT_STOMACH)` 6 选 1 造成 `+10` 器官损伤。
- `code/datums/mutations/body.dm`：
  - `/datum/mutation/chemical_allergy`（化学过敏基因突变）：在 `on_life` 中检测血液内是否存在属于 `medicine/drug` 且不在 `GLOB.allergy_reagent_blacklist` / `mannitol` / `mutadone`、且 `reagent.metabolizing && reagent.volume >= 1` 的危险试剂；满足时以 `SPT_PROB(80, dt)` 为总门控，独立判定 `33%`（disgust 上限 100 `+24`、tox `+pick(2,3,4)`）、`12%`（jitter/dizzy `+6`、blood_volume 按 `BLOOD_VOLUME_OKAY = 392u` 下限扣 `pick(12,16,20,24)`）、`6%`（confusion `+4`、`losebreath >= 4`），不受肾上腺素阻断。
- `code/modules/mob/living/carbon/carbon.dm`、`code/game/turfs/turf.dm` & `code/__DEFINES/mobs.dm`：
  - `/mob/living/carbon/proc/vomit`（`VOMIT_CATEGORY_DEFAULT` 非空腹/非纯吐血路径）降低 `tox` `3` 点并调用 `/turf/proc/add_vomit_floor` → `clear_reagents_to_vomit_pool`，按 `purge_ratio = 0.1` 转出胃内 10% 溶液，并对非食物试剂额外移除至多 `10u`；`mobs.dm` 定义 `BLOOD_VOLUME_OKAY`（`560 * 0.7 = 392`）与 `DISGUST_LEVEL_VERYDISGUSTED = 100`。
- `code/modules/reagents/chemistry/reagents/toxin_reagents.dm`、`code/datums/diseases/anaphylaxis.dm`、`code/datums/quirks/negative_quirks/food_allergy.dm`、`code/modules/mob/living/taste.dm`、`code/game/objects/items/devices/scanners/health_analyzer.dm` & `modular_skyrat/modules/medical/code/smartdarts.dm`：
  - `/datum/reagent/toxin/histamine` 组胺及 `/datum/reagent/toxin/mindbreaker` 路径；`/datum/disease/anaphylaxis` 属于食物过敏引发的 3 阶段疾病（`sugar` 与 `caramel` 均在 `expose_mob(..., INGEST)` 中调用 `/mob/living/proc/check_allergic_reaction(SUGAR, ...)`）；医疗扫描仪 `health_analyzer` 与智能毒镖 `smartdarts` 读取 `quirk/allergic` 列表展示过敏警示。

---

## 7. 上游官汉词库结构

> 优先通过 `bun run i18n -- [--fuzzy] [--all] <关键词...>` 按优先级自动查询并完成哈希两跳，避免直接通读大 JSON。

- `tools/i18n/mt/glossary.zh-Hans.json`（P1 权威术语表）：扁平键值对象，值兼有纯字符串 `"译名"` 与 `{ "zh": "译名", "note": "译注" }` 两种形态。
- `strings/i18n/zh-Hans/tgui.json`（P2 TGUI 界面译文）：扁平 `英文 → 中文` 映射。
- `strings/i18n/en/datum.json` + `strings/i18n/zh-Hans/datum.json`（P2 试剂/datum 译文）：键为 `datum.<16位哈希>`，查询英文需先在 `en/datum.json` 定位哈希再跳查 `zh-Hans/datum.json`；`strings/i18n/en/obj.json` + `strings/i18n/zh-Hans/obj.json` 与 `strings/i18n/en/mob.json` + `strings/i18n/zh-Hans/mob.json` 结构相同。
- `strings/i18n/health_scan_labels.json`（P2 健康扫描标签）：译文嵌套在顶层 `"zh-Hans"` 对象下（含 HTML 片段键，如器官状态 `>Mildly Damaged</font>`）。
- `strings/i18n/type_vars.json`（扩展类型反查）：顶层分 `"name"` 与 `"desc"` 两张表，将 `/area`、`/obj`、`/mob`、`/turf` 的 BYOND 路径映射到对应域哈希键（不含 `/datum/reagent/` 路径）。
