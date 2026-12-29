# NXMCD

[![DeepSeek Harness skill plugin](https://img.shields.io/badge/DeepSeek%20Harness-skill%20plugin-2563eb)](https://github.com/2060714395-pixel/nxmcd-skill)

把一次真实的 NX 2406 五站建模项目里跑通过的 **NX 机电概念设计（MCD）** 经验，做成 DeepSeek Harness 的可复用 Skill 插件：

> **建刚体、碰撞体、运动副、位置控制、信号、仿真序列，以及用 C# RuntimeBehavior 做闭环运动控制。**

![NXMCD 概览](assets/screenshots/overview.png)

它不是一个只复述菜单的教程，而是一份可以照着干、也知道哪里会翻车的实战手册。

## 内容

- **用户视角的理解**：刚体、碰撞体、运动副、位置控制、信号、仿真序列各自在管什么，什么时候该用哪一种。
- **可套用的 NXOpen Python 配方**：RigidBody / CollisionBody / Hinge / Sliding / PathConstraint / PositionControl / Signal 的 Builder 创建、必填属性、Validate 陷阱、Commit、保存与 RuntimeBehavior 绑定。
- **可套用的 C# RuntimeBehavior 模板**：信号门控、铰链角度反馈、边前进边渐升、到达信号、释放样芯、回程、转回原姿态。
- **怎么证明真的对**：dsh-nx 后台构建、交互 NX 仿真、Runtime Viewer、日志、截图/像素差和原件复验。
- **真实失败档案**：单位 mm/m、世界坐标 vs 局部坐标、约束打架、直接写位姿、双滑轨锁死、回程/转回时的原点、样芯旋转公式等坑及原因。

## 安装

### GitHub Release 预构建包（推荐）

本版本未发布到 npm；预构建包见 [NXMCD v1.0.0](https://github.com/2060714395-pixel/nxmcd-skill/releases/tag/v1.0.0)，tarball 直接地址：

```text
https://github.com/2060714395-pixel/nxmcd-skill/releases/download/v1.0.0/nxmcd-skill-1.0.0.tgz
```

在 dsh-market / DSH 的插件安装入口选择该 tarball，或把下载好的 `.tgz` 交给 DSH 助手，以该 bundle 包安装。v1.0.0 的 SHA-256 和文件大小以 Release 资产页为准。

### 仓库 / 本地目录安装

可直接把仓库作为 DSH bundle 来源，或把仓库目录交给 DSH：

```text
plugin_manager install_bundle target=<仓库绝对路径>\nxmcd-skill
```

安装后确认 bundle `nxmcd-skill` 为启用；会话的技能清单里应出现 `nxmcd`。可直接说“用 NXMCD 技能”，或让 DSH 按 `description/whenToUse` 自动加载。

## 技能结构

```text
nxmcd-skill/
├─ package.json          # DSH bundle 清单（engines.dsh: ^0.4.0-rc.1）
├─ cordis.patch.yml      # 插入 nxmcd-skill 插件
├─ index.js              # 读取 SKILL.md 并注册到 ctx.skills
├─ locale/{zh,en}.json   # 管理页标题/简介
├─ icon.svg              # 矢量源图标
├─ assets/
│  ├─ icon-180.png       # 市场图标
│  └─ screenshots/overview.png
├─ screenshots.json      # dsh-market / awesome-dsh-plugin 截图声明
├─ README.md
├─ LICENSE
└─ skills/nxmcd/
   ├─ SKILL.md
   └─ references/
      ├─ nxopen-recipes.md              # NXOpen Python 配方
      ├─ runtime-behavior.md            # C# 状态机模板
      ├─ verification-and-gui.md        # 验证/GUI/查看器/截图
      └─ case-five-station.md           # 五站建模一页式档案
```

## 阅读顺序

1. `skills/nxmcd/SKILL.md` — 先看“一句话方法”“我的理解”和“关键教训”。
2. `references/nxopen-recipes.md` — 动手建对象、改控制、做绑定、创造信号。
3. `references/runtime-behavior.md` — 写状态机和几何跟随。
4. `references/verification-and-gui.md` — 在真实 NX 中验证，以及 GUI/查看器排错。
5. `references/case-five-station.md` — 看完整案例的路径与复盘。

## 权限与数据

- 插件本身只**读取包内的 Markdown 文件**，并把 `nxmcd` 注册到 DSH 技能列表；不访问网络、不读写模型、不安装依赖、不带安装脚本。
- 实际做 NX 操作时，需要你已配置 NX 2406 与 `dsh-nx`（或 NXOpen journal 工具）；这些操作由会话中的助手按你的指令执行。
- 技能不含任何私有模型、账号、密钥或本机绝对路径。

## 来源与边界

- 来自 2026-12-25 至 2026-12-29 的真实 NX 2406 五站建模会话：先完成样芯搬运的旧流程，再完成“取样芯 → 原地调头 → 渐升送向绿色传送带 → 到达信号 → 放下 → 回程 → 转回原姿态”，并最终覆盖原件复验。
- 代码常量（坐标、行程、角度、速度）来自该模型，**换模型要重新探测**；API 和 UI 布局换 NX 版本/分辨率也可能不同。
- 交付采用 RuntimeBehavior 方案；**Gantt/仿真序列只记录了踩过的坑，不是本项目的成功路径**。
- 这是会话经验沉淀，不是 Siemens 官方文档；与官方文档/实际验证冲突时，以实测为准。

## License

[MIT](LICENSE)
