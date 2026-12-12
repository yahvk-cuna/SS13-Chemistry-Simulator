# 内置试剂速查索引（REAGENT_INDEX）

> 本文档由 `bun run docs:gen` 基于 [src/engine/reagents.ts](../src/engine/reagents.ts) 自动生成，请勿手动编辑。
> 按多特征交集筛选或获取 `reagents.ts` 实时行号请运行：`bun run reagents -- [--trait <特征>] [--category <分类>] [关键词]`。
> 上游 `Tianguan13` 对应 `.dm` 源码路径映射（按归类默认文件 + 例外清单）见 [UPSTREAM_CACHE.md](UPSTREAM_CACHE.md) 第 2 节。

- **收录总数**：220 种
- **机制特征（`--trait`）**：`无过敏`、`纯度无关效果`、`无过量(无OD)`、`有过量(OD)`、`有逆反应`、`无肝可代`、`死后生效`、`阿片类`
- **作用靶点（`--trait`）**：`全伤`、`钝伤`、`烧伤`、`毒素`、`窒息`、`耐力`、`止血`、`补血`、`伤口愈合`、`清毒清除`、`危急抢救`、`止痛`、`大脑`、`心脏`、`肝脏`、`肺部`、`胃部`、`眼睛`、`耳朵`、`辐射`、`专效解毒`、`抗晕止吐`、`镇静催眠`、`促醒清醒`、`致幻/神经`、`温控灭火`、`尸体复活`、`催化/底物`

| ID | 中文名 | 归类 | 作用靶点 | 代谢 / OD / 基准纯度 | 关键机制 / 逆产物 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `libital` | 利比特 | c2 | 钝伤 | 0.1u/s · 无OD · 75% | 无过敏 · 纯度影响药效 · 逆→`libitoil`(<30%) |
| `helbital` | 赫比妥 | c2 | 钝伤 | 0.1u/s · OD 35u · 75% | 无过敏 · 纯度影响药效 · 逆→`helgrasp`(<30%) |
| `probital` | 益生泰尔 | c2 | 钝伤 | 0.1u/s · OD 20u · 75% | 无过敏 · 纯度影响药效 · 逆→`metafactor`(<50%) |
| `aiuri` | 艾尤里 | c2 | 烧伤 | 0.1u/s · 无OD · 75% | 无过敏 · 纯度影响药效 · 逆→`aivime`(<35%) |
| `lenturi` | 伦图里 | c2 | 烧伤 | 0.1u/s · 无OD · 75% | 无过敏 · 纯度影响药效 · 逆→`lentslurri`(<40%) |
| `hercuri` | 赫丘利 | c2 | 烧伤、温控灭火 | 0.1u/s · OD 25u · 75% | 无过敏 · 纯度影响药效 · 逆→`herignis`(<30%) |
| `granibitaluri` | 格兰尼比塔卢里 | c2 | 钝伤、烧伤、止痛 | 0.1u/s · OD 50u | — |
| `synthflesh` | 合成肉 | c2 | 钝伤、烧伤 | 0.2u/s · 无OD · 75% | 无过敏 · 纯度影响药效 |
| `multiver` | 多功能解毒剂 | c2 | 毒素、清毒清除 | 0.1u/s · 无OD · 75% | 无过敏 · 纯度影响药效 · 逆→`monover`(<35%) |
| `seiver` | 赛维尔 | c2 | 毒素、辐射 | 0.1u/s · 无OD · 75% | 无过敏 · 纯度影响药效 · 逆→`technetium`(<45%) |
| `syriniver` | 木泰尔 | c2 | 毒素、清毒清除 | 0.15u/s · OD 6u · 75% | 无过敏 · 纯度影响药效 |
| `musiver` | 穆西弗 | c2 | 毒素、清毒清除 | 0.05u/s · OD 25u · 75% | 无过敏 · 纯度影响药效 |
| `tirimol` | 特里莫尔 | c2 | 窒息 | 0.1u/s · 无OD · 75% | 无过敏 · 纯度影响药效 · 逆→`super_melatonin`(<25%) |
| `convermol` | 肯尔莫 | c2 | 窒息 | 0.1u/s · OD 35u · 75% | 无过敏 · 纯度影响药效 · 逆→`coveroli`(<50%) |
| `penthrite` | 彭斯莱特 | c2 | 危急抢救、心脏、全伤 | 0.1u/s · OD 50u · 75% | 无过敏 · 纯度影响药效 · 逆→`nooartrium`(<25%) |
| `sal_acid` | 水杨酸 | superior | 钝伤 | 0.1u/s · OD 25u | 纯度影响药效 · 逆→`benzoic_acid`(<30%) |
| `oxandrolone` | 奥沙雄龙 | superior | 烧伤 | 0.1u/s · OD 25u | 纯度影响药效 · 逆→`oxymetholone`(<30%) |
| `salbutamol` | 沙丁胺醇 | superior | 窒息 | 0.05u/s · 无OD | 逆→`bamethan`(<25%) |
| `albuterol` | 沙丁胺醇（吸入型） | superior | 肺部、窒息 | 0.2u/s · OD 30u | 无过敏 |
| `regen_jelly` | 再生果冻 | superior | 全伤、钝伤、烧伤、毒素、窒息 | 0.2u/s · 无OD | 无过敏 |
| `diluted_regen_jelly` | 稀释再生凝胶 | superior | 全伤、钝伤、烧伤、毒素、窒息 | 0.025u/s · 无OD | 无过敏 |
| `pen_acid` | 喷替酸 | superior | 毒素、清毒清除、辐射 | 0.1u/s · 无OD | 逆→`pendetide`(<40%) |
| `atropine` | 阿托品 | superior | 危急抢救、全伤 | 0.05u/s · OD 35u | 逆→`hyoscyamine`(<35%) |
| `calomel` | 甘汞 | superior | 清毒清除 | 0.2u/s · OD 20u | — |
| `ammoniated_mercury` | 氨化汞 | superior | 毒素、清毒清除 | 0.02u/s · OD 10u | 逆→`ammoniated_sludge`(<50%) |
| `cryoxadone` | 冰晶沙酮 | superior | 全伤、伤口愈合、温控灭火 | 0.2u/s · 无OD | — |
| `pyroxadone` | 吡洛沙酮 | superior | 全伤、伤口愈合、温控灭火 | 0.2u/s · 无OD | — |
| `rezadone` | 瑞扎酮 | superior | 钝伤、烧伤、尸体复活 | 0.2u/s · OD 30u | 逆→`inreziniver`(<25%) |
| `mannitol` | 甘露醇 | unique | 大脑 | 0.2u/s · OD 15u · 75% | 纯度影响药效 · 逆→`toxic_monomers`(<45%) |
| `neurine` | 神经碱 | unique | 大脑、尸体复活 | 0.2u/s · 无OD · 75% | 纯度影响药效 · 逆→`neruwhine`(<50%) · 无肝可代 · 死后生效 |
| `mutadone` | 突变酮 | unique | 专效解毒、抗晕止吐 | 0.2u/s · 无OD | — |
| `potass_iodide` | 碘化钾 | unique | 辐射、毒素 | 0.4u/s · 无OD | — |
| `salglu_solution` | 盐水葡萄糖溶液 | unique | 补血、钝伤、烧伤 | 0.1u/s · OD 60u | 无过敏 |
| `ephedrine` | 麻黄碱 | unique | 耐力、抗晕止吐 | 0.1u/s · OD 30u · 75% | 纯度影响药效 · 逆→`corazargh`(<40%) |
| `diphenhydramine` | 苯海拉明 | unique | 专效解毒、抗晕止吐 | 0.1u/s · 无OD | 无过敏 |
| `oculine` | 明目素 | unique | 眼睛 | 0.2u/s · OD 30u · 75% | 纯度影响药效 · 逆→`oculater`(<45%) |
| `inacusiate` | 复聪剂 | unique | 耳朵 | 0.2u/s · 无OD · 75% | 纯度影响药效 · 逆→`tinacusiate`(<30%) |
| `epinephrine` | 肾上腺素 | unique | 危急抢救、耐力 | 0.05u/s · OD 30u | 无过敏 |
| `antihol` | 安替霍尔 | unique | 专效解毒、毒素 | 0.2u/s · 无OD · 75% | 纯度影响药效 · 逆→`prohol`(<35%) |
| `insulin` | 胰岛素 | unique | 专效解毒 | 0.1u/s · 无OD | 无过敏 |
| `strange_reagent` | 奇异试剂 | unique | 尸体复活 | 0.25u/s · 无OD | 无过敏 |
| `synaptizine` | 突触嗪 | unique | 抗晕止吐 | 0.2u/s · 无OD | — |
| `synaphydramine` | 双苯突触嗪 | unique | 专效解毒、抗晕止吐 | 0.2u/s · 无OD | 无过敏 |
| `spaceacillin` | 太空西林 | unique | 专效解毒 | 0.02u/s · 无OD | 逆→`sepsisillin`(<30%) |
| `mine_salve` | 矿工药膏 | unique | 止痛、钝伤、烧伤 | 0.08u/s · 无OD | — |
| `modafinil` | 莫达非尼 | unique | 促醒清醒、耐力 | 0.02u/s · OD 20u | — |
| `morphine` | 吗啡 | unique | 止痛、耐力、镇静催眠 | 0.1u/s · OD 30u | 纯度影响药效 · 阿片类 |
| `haloperidol` | 氟哌啶醇 | unique | 清毒清除、镇静催眠 | 0.08u/s · 无OD | — |
| `leporazine` | 莱波拉嗪 | unique | 温控灭火 | 0.2u/s · 无OD | — |
| `higadrite` | 海加德 | unique | 肝脏 | 0.2u/s · 无OD | 无肝可代 |
| `psicodine` | 赛可定 | unique | 大脑、抗晕止吐 | 0.05u/s · OD 30u | — |
| `coagulant` | 血石 | unique | 止血 | 0.05u/s · OD 20u | 无过敏 |
| `seraka_extract` | 塞拉卡提取物 | unique | 止血 | 0.04u/s · OD 10u | 无过敏 |
| `banana_peel` | 捣烂的香蕉皮 | unique | 止血 | 0.1u/s · OD 20u | 无过敏 |
| `determination` | 决心 | unique | 伤口愈合、止痛 | 0.15u/s · 无OD | 非药豁免过敏 · 无肝可代 |
| `ondansetron` | 昂丹司琼 | unique | 抗晕止吐 | 0.1u/s · 无OD | — |
| `naloxone` | 纳洛酮 | unique | 专效解毒、促醒清醒 | 0.1u/s · 无OD | — |
| `lidocaine` | 利多卡因 | unique | 止痛 | 0.04u/s · OD 20u | 逆→`lidopaine`(<55%) |
| `sansufentanyl` | 三氟芬太尼 | unique | 止痛、镇静催眠 | 0.2u/s · 无OD | 无过敏 |
| `inaprovaline` | 伊纳普罗瓦林 | unique | 窒息、肺部 | 0.2u/s · 无OD | — |
| `omnizine` | 万灵素 | special | 全伤、钝伤、烧伤、毒素、窒息 | 0.05u/s · OD 30u | — |
| `protozine` | 原质素 | special | 全伤、钝伤、烧伤、毒素、窒息 | 0.05u/s · OD 30u | 无过敏 |
| `godblood` | 神血 | special | 全伤、钝伤、烧伤、毒素、窒息 | 0.05u/s · OD 150u | 无过敏 |
| `honey` | 蜂蜜 | special | 全伤、催化/底物 | 0.2u/s · 无OD · 50% | 非药豁免过敏 |
| `earthsblood` | 大地之血 | special | 全伤、耐力 | 0.2u/s · OD 25u | — |
| `silibinin` | 水飞蓟宾 | special | 肝脏 | 0.3u/s · 无OD | — |
| `polypyr` | 聚吡喃鎓低聚物 | special | 肺部、钝伤 | 0.05u/s · OD 50u | — |
| `metafactor` | 有丝分裂素代谢因子 | special | 催化/底物 | 0.0125u/s · OD 10u | 逆→`probital_failed`(<10%) |
| `muscle_stimulant` | 肌肉兴奋剂 | special | 耐力、止痛 | 0.2u/s · 无OD | 无过敏 |
| `cordiolis_hepatico` | 科迪奥利斯肝心素 | special | 心脏、肝脏 | 0.2u/s · 无OD | 无过敏 · 无肝可代 |
| `stimulants` | 兴奋剂 | special | 耐力、危急抢救 | 0.1u/s · OD 60u | — |
| `syndicate_nanites` | 修复纳米机器人 | special | 全伤、大脑 | 0.2u/s · OD 30u | 无过敏 |
| `changelingadrenaline` | 变形怪肾上腺素 | special | 耐力、抗晕止吐 | 0.2u/s · OD 30u | 无过敏 |
| `changelinghaste` | 变形怪加速 | special | 耐力 | 0.5u/s · 无OD | 无过敏 |
| `adminordrazine` | 阿德米诺德嗪 | special | 全伤、钝伤、烧伤、毒素、窒息 | 0.2u/s · 无OD | 无过敏 · 死后生效 |
| `libitoil` | 力比多油 | inverse | 逆产物 | 0.2u/s · 无OD | 逆产物 |
| `helgrasp` | 赫尔之握 | inverse | 逆产物 | 0.5u/s · 无OD | 逆产物 |
| `aivime` | 艾维姆 | inverse | 逆产物 | 0.2u/s · 无OD | 逆产物 |
| `lentslurri` | 伦茨卢里 | inverse | 逆产物 | 0.2u/s · 无OD | 逆产物 |
| `herignis` | 赫里格尼斯 | inverse | 逆产物、温控灭火 | 0.2u/s · OD 25u | 纯度影响药效 · 逆产物 |
| `monover` | 莫诺维尔 | inverse | 逆产物、毒素 | 0.2u/s · 无OD | 纯度影响药效 · 逆产物 |
| `technetium` | 锝99 | inverse | 逆产物 | 0.15u/s · 无OD | 纯度影响药效 · 逆产物 |
| `super_melatonin` | 超级褪黑素 | inverse | 逆产物、镇静催眠 | 0.2u/s · 无OD | 无肝可代 · 死后生效 · 逆产物 |
| `coveroli` | 可维罗利 | inverse | 逆产物、肺部 | 0.2u/s · 无OD | 逆产物 |
| `nooartrium` | 努阿特姆 | inverse | 逆产物、尸体复活 | 0.025u/s · OD 20u | 纯度影响药效 · 无肝可代 · 死后生效 · 逆产物 |
| `benzoic_acid` | 苯甲酸 | inverse | 逆产物 | 0.2u/s · 无OD | 逆产物 |
| `oxymetholone` | 羟甲烯龙 | inverse | 逆产物 | 0.1u/s · OD 25u | 逆产物 |
| `bamethan` | 巴美坦 | inverse | 逆产物 | 0.04u/s · 无OD | 逆产物 |
| `pendetide` | 彭德泰德 | inverse | 逆产物、清毒清除 | 0.0125u/s · 无OD | 逆产物 |
| `hyoscyamine` | 莨菪碱 | inverse | 逆产物、心脏、胃部 | 0.1u/s · OD 40u | 逆产物 |
| `ammoniated_sludge` | 氨化污泥 | inverse | 逆产物 | 0.2u/s · 无OD | 逆产物 |
| `inreziniver` | 因雷齐尼韦 | inverse | 逆产物 | 0.025u/s · 无OD | 逆产物 |
| `neruwhine` | 内鲁瓦因 | inverse | 逆产物 | 0.0125u/s · 无OD | 逆产物 |
| `corazargh` | 科拉扎尔格 | inverse | 逆产物、心脏 | 0.5u/s · 无OD | 无肝可代 · 死后生效 · 逆产物 |
| `oculater` | 奥库莱特 | inverse | 逆产物 | 0.1u/s · 无OD | 逆产物 |
| `tinacusiate` | 蒂纳库西亚特 | inverse | 逆产物 | 0.02u/s · 无OD | 逆产物 |
| `prohol` | 普罗霍尔 | inverse | 逆产物 | 0.025u/s · 无OD | 逆产物 |
| `lidopaine` | 利多巴因 | inverse | 逆产物、心脏、耐力 | 0.08u/s · 无OD | 逆产物 |
| `sepsisillin` | 败血西林 | inverse | 逆产物 | 0.05u/s · 无OD | 逆产物 |
| `probital_failed` | 代谢抑制因子 | inverse | 逆产物 | 0.0125u/s · OD 10u | 逆产物 |
| `peptides_failed` | 朊病毒肽 | inverse | 逆产物、大脑 | 0.2u/s · 无OD | 逆产物 |
| `toxic_monomers` | 有毒单体 | inverse | 逆产物、毒素 | 0.2u/s · 无OD | 逆产物 |
| `permonid` | 珀莫尼德 | inverse | 止痛、镇静催眠 | 0.05u/s · OD 20u | 逆产物 · 阿片类 |
| `monkey_dust` | 猴尘 | inverse | 镇静催眠、致幻/神经 | 0.1u/s · 无OD | 逆产物 |
| `epoetin_alfa` | 依泊汀阿尔法 | inverse | 止血、补血、心脏 | 0.125u/s · OD 20u | 逆产物 |
| `sadness` | 悲伤 | inverse | 镇静催眠、清毒清除、致幻/神经 | 0.05u/s · 无OD | 逆产物 |
| `chloralax` | 氯拉莱克斯 | inverse | 毒素 | 0.05u/s · 无OD | 逆产物 |
| `nutriment` | 营养物 | helper | 催化/底物 | 0.2u/s · 无OD · 50% | — |
| `peptides` | 肽 | helper | 钝伤、烧伤 | 0.2u/s · 无OD · 50% | 非药豁免过敏 |
| `toxin` | 毒素 | toxin | 毒素 | 0.2u/s · 无OD | 纯度影响药效 · 毒素 |
| `amatoxin` | 鹅膏毒肽 | toxin | 毒素 | 0.2u/s · 无OD | 纯度影响药效 · 毒素 |
| `anacea` | 安纳西 | toxin | 清毒清除 | 0.016u/s · 无OD · 75% | 纯度影响药效 · 毒素 |
| `lexorin` | 莱克索林 | toxin | 窒息 | 0.2u/s · 无OD · 75% | 纯度影响药效 · 毒素 |
| `histamine` | 组胺 | toxin | 毒素 | 0.05u/s · OD 30u | 毒素 |
| `mindbreaker` | 碎心者毒素 | toxin | 致幻/神经 | 0.2u/s · 无OD · 75% | 逆→`rosenol`(<25%) · 毒素 |
| `ethanol` | 乙醇 | helper | 催化/底物 | 0.06u/s · 无OD | 酒精 |
| `sugar` | 糖 | helper | 催化/底物 | 1u/s · OD 120u | — |
| `water` | 水 | helper | 催化/底物、补血、温控灭火 | 0.2u/s · 无OD | — |
| `nitrous_oxide` | 一氧化二氮 | helper | 镇静催眠、致幻/神经 | 0.3u/s · 无OD | — |
| `chloralhydrate` | 水合氯醛 | toxin | 镇静催眠、毒素 | 0.3u/s · 无OD · 75% | 纯度影响药效 · 逆→`chloralax`(<25%) · 毒素 |
| `fentanyl` | 芬太尼 | toxin | 大脑、毒素、镇静催眠 | 0.1u/s · 无OD · 75% | 纯度影响药效 · 毒素 · 阿片类 |
| `zombiepowder` | 僵尸粉 | toxin | 镇静催眠、毒素、耐力 | 0.2u/s · 无OD · 75% | 纯度影响药效 · 毒素 |
| `space_drugs` | 太空毒品 | drug | 致幻/神经 | 0.1u/s · OD 30u | 毒品 |
| `cannabis` | 大麻 | drug | 致幻/神经、镇静催眠 | 0.025u/s · 无OD | 毒品 |
| `nicotine` | 尼古丁 | drug | 抗晕止吐、窒息 | 0.025u/s · OD 15u | 毒品 |
| `krokodil` | 克罗科地尔 | drug | 大脑、毒素、钝伤 | 0.1u/s · OD 20u | 纯度影响药效 · 逆→`permonid`(<30%) · 阿片类 · 毒品 |
| `methamphetamine` | 甲基苯丙胺 | drug | 耐力、抗晕止吐、大脑 | 0.15u/s · OD 20u | 毒品 |
| `bath_salts` | 浴盐 | drug | 耐力、止痛、抗晕止吐、大脑、致幻/神经 | 0.1u/s · OD 20u | 逆→`monkey_dust`(<30%) · 毒品 |
| `aranesp` | 阿兰奈斯 | drug | 耐力、毒素、窒息 | 0.1u/s · 无OD | 逆→`epoetin_alfa`(<50%) · 毒品 |
| `happiness` | 幸福 | drug | 止痛、抗晕止吐、大脑、致幻/神经 | 0.1u/s · OD 20u | 逆→`sadness`(<40%) · 毒品 |
| `pumpup` | 打气 | drug | 止痛、耐力、毒素 | 0.4u/s · OD 30u | 毒品 |
| `maint_powder` | 维护区粉末 | drug | 大脑、致幻/神经 | 0.1u/s · OD 15u | 毒品 |
| `maint_sludge` | 维护区污泥 | drug | 止痛、毒素 | 0.4u/s · OD 25u | 毒品 |
| `maint_tar` | 维护区焦油 | drug | 抗晕止吐、肝脏、毒素 | 0.1u/s · OD 30u | 毒品 |
| `mushroomhallucinogen` | 蘑菇致幻剂 | drug | 致幻/神经 | 0.04u/s · OD 30u | 毒品 |
| `blastoff` | 发射惹 | drug | 肺部、致幻/神经 | 0.1u/s · OD 30u | 毒品 |
| `saturnx` | 土星-X | drug | 肝脏、致幻/神经 | 0.1u/s · OD 25u | 毒品 |
| `saturnx_stable` | 稳定化土星-X | drug | 肝脏、致幻/神经 | 0.03u/s · OD 50u | 毒品 |
| `kronkaine` | 克朗凯因 | drug | 耐力、促醒清醒、心脏 | 0.15u/s · OD 20u | 毒品 |
| `gore` | 血腥 | drug | 耐力、促醒清醒、心脏 | 0.15u/s · OD 20u | 毒品 |
| `syndol` | 辛迪尔 | drug | 肝脏、致幻/神经 | 0.1u/s · OD 10u | 毒品 |
| `impedrezene` | 因佩德雷泽 | helper | 大脑、镇静催眠 | 0.2u/s · 无OD | 阿片类 |
| `twitch` | 抽搐 | drug | 心脏、耐力、毒素、致幻/神经 | 0.13u/s · OD 15u | 毒品 |
| `demoneye` | DemonEye | drug | 危急抢救、耐力、止痛、促醒清醒、心脏 | 0.13u/s · OD 15u | 毒品 |
| `cocaine` | 可卡因 | drug | 耐力、止痛、抗晕止吐、心脏 | 0.1u/s · OD 20u | 毒品 |
| `freebase_cocaine` | 游离碱可卡因 | drug | 耐力、止痛、抗晕止吐、心脏 | 0.1u/s · OD 15u | 毒品 |
| `opium` | 鸦片 | drug | 钝伤、烧伤、镇静催眠 | 0.1u/s · OD 30u | 纯度影响药效 · 毒品 |
| `heroin` | 海洛因 | drug | 钝伤、烧伤、镇静催眠 | 0.1u/s · OD 20u | 纯度影响药效 · 逆→`blacktar_liquid`(<25%) · 毒品 |
| `blacktar` | 黑焦油海洛因 | drug | 毒素、钝伤、烧伤、致幻/神经 | 0.1u/s · OD 10u | 纯度影响药效 · 毒品 |
| `blacktar_liquid` | 液态黑焦油海洛因 | drug | 毒素、钝伤、烧伤、致幻/神经 | 0.1u/s · OD 10u | 纯度影响药效 · 毒品 |
| `pcp` | PCP | drug | 耐力、抗晕止吐、心脏、大脑、致幻/神经 | 0.1u/s · OD 10u | 毒品 |
| `quaalude` | 安眠酮 | drug | 镇静催眠、耐力、致幻/神经 | 0.1u/s · OD 20u | 纯度影响药效 · 毒品 |
| `thc` | THC | drug | 致幻/神经、镇静催眠 | 0.1u/s · OD 30u | 纯度影响药效 · 毒品 |
| `thc_concentrated` | 浓缩 THC | drug | 致幻/神经、镇静催眠 | 0.1u/s · OD 30u | 纯度影响药效 · 毒品 |
| `copium` | 自欺剂 | drug | 抗晕止吐、致幻/神经 | 0.1u/s · OD 30u | 毒品 |
| `acid` | 硫酸 | toxin | 钝伤、烧伤、毒素 | 0.2u/s · 无OD | 纯度影响药效 · 无肝可代 · 毒素 |
| `fluacid` | 氟硫酸 | toxin | 钝伤、烧伤、毒素 | 0.2u/s · 无OD · 75% | 纯度影响药效 · 无肝可代 · 毒素 |
| `nitracid` | 硝酸 | toxin | 钝伤、烧伤、毒素 | 0.2u/s · 无OD · 75% | 纯度影响药效 · 无肝可代 · 毒素 |
| `industrial_waste` | 工业废料 | toxin | 钝伤、烧伤、毒素 | 0.2u/s · 无OD · 75% | 纯度影响药效 · 无肝可代 · 毒素 |
| `bio_acid` | 适应性生物酸 | toxin | 钝伤、烧伤 | 0.2u/s · 无OD | 无肝可代 · 毒素 |
| `c4_b_gone` | c4-b-gone | toxin | 钝伤、烧伤、毒素 | 0.2u/s · 无OD | 纯度影响药效 · 无肝可代 · 毒素 |
| `hydrogen_peroxide` | 过氧化氢 | helper | 烧伤 | 0.2u/s · 无OD | — |
| `acetone_oxide` | 过氧化丙酮 | helper | 烧伤、温控灭火 | 0.2u/s · 无OD | — |
| `fuel` | 焊接燃料 | helper | 毒素、温控灭火 | 0.2u/s · 无OD | — |
| `clf3` | 三氟化氯 | helper | 烧伤、温控灭火 | 2u/s · 无OD | — |
| `phlogiston` | 燃素 | helper | 烧伤、温控灭火 | 0.2u/s · 无OD | 无肝可代 |
| `napalm` | 凝固汽油 | helper | 烧伤、温控灭火 | 0.2u/s · 无OD | 无肝可代 |
| `thermite` | 铝热剂 | helper | 烧伤 | 0.2u/s · 无OD | — |
| `methanol` | 甲醇 | inverse | 眼睛 | 0.05u/s · 无OD | 逆产物 |
| `ipecacide` | 吐根苷 | inverse | 抗晕止吐 | 0.05u/s · 无OD | 逆产物 |
| `rosenol` | 罗森诺尔 | inverse | 致幻/神经 | 0.1u/s · 无OD | 逆产物 |
| `mutagen` | 不稳定诱变剂 | toxin | 毒素、致幻/神经 | 0.2u/s · 无OD · 75% | 毒素 |
| `plasma` | 等离子 | toxin | 毒素、温控灭火 | 0.2u/s · 无OD | 纯度影响药效 · 毒素 |
| `hot_ice` | 热冰沙冰 | toxin | 毒素、温控灭火 | 0.2u/s · 无OD | 纯度影响药效 · 毒素 |
| `carnivorousblood` | 食肉之血 | toxin | 补血 | 0.3u/s · 无OD | 无肝可代 · 死后生效 · 毒素 |
| `slimejelly` | 史莱姆果冻 | toxin | 毒素、钝伤 | 0.2u/s · 无OD | 毒素 |
| `carpotoxin` | 鲤毒素 | toxin | 毒素 | 0.2u/s · 无OD | 纯度影响药效 · 毒素 |
| `ghoulpowder` | 食尸鬼粉末 | toxin | 毒素、窒息、致幻/神经 | 0.2u/s · 无OD · 75% | 纯度影响药效 · 毒素 |
| `mindbreaker_fish` | 水母致幻剂 | toxin | 致幻/神经 | 0.2u/s · 无OD · 75% | 逆→`rosenol`(<25%) · 毒素 |
| `plantbgone` | Plant-B-Gone | toxin | 毒素 | 0.2u/s · 无OD | 纯度影响药效 · 毒素 |
| `weedkiller` | 除草剂 | toxin | 毒素 | 0.2u/s · 无OD | 纯度影响药效 · 毒素 |
| `pestkiller` | 杀虫剂 | toxin | 毒素 | 0.2u/s · 无OD | 纯度影响药效 · 毒素 |
| `pestkiller_organic` | 天然害虫杀手 | toxin | 毒素 | 0.2u/s · 无OD | 纯度影响药效 · 毒素 |
| `spore` | 孢子毒素 | toxin | 毒素、眼睛 | 0.2u/s · 无OD | 纯度影响药效 · 毒素 |
| `spore_burning` | 燃烧孢子毒素 | toxin | 毒素、烧伤、温控灭火 | 0.2u/s · 无OD | 纯度影响药效 · 毒素 |
| `fakebeer` | B33r | toxin | 镇静催眠、毒素 | 0.3u/s · 无OD | 纯度影响药效 · 毒素 |
| `coffeepowder` | 咖啡渣 | toxin | 毒素、促醒清醒 | 0.2u/s · 无OD | 纯度影响药效 · 毒素 |
| `teapowder` | 研磨茶叶 | toxin | 毒素、促醒清醒 | 0.2u/s · 无OD | 纯度影响药效 · 毒素 |
| `mushroom_powder` | 蘑菇粉 | toxin | 毒素 | 0.2u/s · 无OD | 纯度影响药效 · 毒素 |
| `mutetoxin` | 沉默毒素 | toxin | 致幻/神经 | 0.2u/s · 无OD · 75% | 纯度影响药效 · 毒素 |
| `staminatoxin` | 蒂利嗪 | toxin | 耐力 | 0.2u/s · 无OD | 毒素 |
| `polonium` | 钋 | toxin | 辐射、毒素 | 0.025u/s · 无OD | 毒素 |
| `formaldehyde` | 甲醛 | toxin | 毒素 | 0.1u/s · 无OD · 75% | 纯度影响药效 · 逆→`methanol`(<25%) · 毒素 |
| `venom` | 毒液 | toxin | 钝伤、毒素 | 0.05u/s · 无OD | 纯度影响药效 · 毒素 |
| `cyanide` | 氰化物 | toxin | 毒素、窒息 | 0.025u/s · 无OD · 75% | 纯度影响药效 · 毒素 |
| `bad_food` | 坏食物 | toxin | 毒素 | 0.05u/s · 无OD | 纯度影响药效 · 毒素 |
| `itching_powder` | 瘙痒粉 | toxin | 钝伤、毒素 | 0.08u/s · 无OD · 75% | 毒素 |
| `initropidril` | 伊尼曲匹得 | toxin | 毒素、窒息、心脏 | 0.1u/s · 无OD | 纯度影响药效 · 毒素 |
| `pancuronium` | 泮库溴铵 | toxin | 窒息、致幻/神经 | 0.05u/s · 无OD | 毒素 |
| `sodium_thiopental` | 硫喷妥钠 | toxin | 镇静催眠、耐力 | 0.15u/s · 无OD | 毒素 |
| `sulfonal` | 索佛那 | toxin | 镇静催眠、毒素 | 0.025u/s · 无OD · 75% | 纯度影响药效 · 毒素 |
| `amanitin` | 鹅膏蕈氨酸 | toxin | 毒素 | 0.1u/s · 无OD | 毒素 |
| `lipolicide` | 脂解剂 | toxin | 毒素 | 0.1u/s · 无OD · 75% | 逆→`ipecacide`(<25%) · 毒素 |
| `coniine` | 毒芹碱 | toxin | 毒素、窒息 | 0.012u/s · 无OD | 纯度影响药效 · 毒素 |
| `spewium` | 喷吐素 | toxin | 清毒清除、抗晕止吐 | 0.2u/s · OD 29u | 毒素 |
| `curare` | 箭毒 | toxin | 毒素、窒息、致幻/神经 | 0.025u/s · 无OD | 纯度影响药效 · 毒素 |
| `heparin` | 肝素 | toxin | 清毒清除、止血 | 0.04u/s · 无OD · 75% | 毒素 |
| `rotatium` | 旋转素 | toxin | 毒素、致幻/神经 | 0.12u/s · 无OD · 75% | 纯度影响药效 · 毒素 |
| `delayed` | 毒素微胶囊 | toxin | 毒素 | 0u/s · 无OD | 毒素 |
| `mimesbane` | 默剧演员之灾 | toxin | 致幻/神经 | 0.2u/s · 无OD · 75% | 毒素 |
| `bonehurtingjuice` | 骨痛汁 | toxin | 耐力、钝伤 | 0.2u/s · OD 50u · 75% | 毒素 |
| `bungotoxin` | 邦戈毒素 | toxin | 心脏 | 0.1u/s · 无OD | 毒素 |
| `leadacetate` | 乙酸铅 | toxin | 毒素、大脑、耳朵 | 0.2u/s · 无OD | 纯度影响药效 · 毒素 |
| `hunterspider` | 蜘蛛毒素 | toxin | 毒素 | 0.2u/s · 无OD | 纯度影响药效 · 毒素 |
| `viperspider` | 蝰蛇蜘蛛毒素 | toxin | 毒素、致幻/神经 | 0.2u/s · 无OD | 纯度影响药效 · 毒素 |
| `tetrodotoxin` | 河豚毒素 | toxin | 毒素、耐力、窒息、大脑、肺部、心脏 | 0.02u/s · 无OD | 纯度影响药效 · 毒素 |
| `gatfruit` | 植物毒素 | toxin | 毒素 | 0.2u/s · 无OD | 纯度影响药效 · 毒素 |
| `gibbium` | 吉比姆 | toxin | 致幻/神经 | 0.8u/s · 无OD | 毒素 |
| `spider_serum` | 蜘蛛血清 | toxin | 补血、致幻/神经 | 0.2u/s · 无OD | 毒素 |
| `berserker` | 狂战士毒素 | toxin | 止痛、耐力、大脑、毒素 | 0.2u/s · 无OD | 纯度影响药效 · 毒素 |
