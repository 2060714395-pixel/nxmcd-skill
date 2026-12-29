---
name: nxmcd
description: NX 机电概念设计（MCD）实战：在已有装配中建立或修改刚体、碰撞体、运动副、位置控制、信号、仿真序列与 C# RuntimeBehavior，并用 NXOpen journal、日志和真实 GUI 仿真闭环验证。
whenToUse: 用户要求 NX / UG 机电概念设计（MCD）、刚体、碰撞体、运动副、位置控制、信号、仿真序列、RuntimeBehavior、运动仿真，或编写 NXOpen / journal 自动化脚本时加载。
---

# NXMCD — NX 机电概念设计实战技能

这是一份从真实 NX 2406 项目中提炼出来的工作指南：在一个已有的五站自动化装配里，不给设备重建模型，而是用 MCD 给机器人补上刚体/碰撞/运动副/信号/运行逻辑，完成“夹取样芯 → 原地调头 → 渐升并送向绿色传送带 → 到达信号 → 放下 → 回程 → 转回原位”。

> 适用版本：Siemens NX 2406（NXOpen Python / Mechatronics）；运行框架为 DSH 0.4.0-rc.1。不同 NX 版本对象名、单位、UI 布局可能不同，先跑最小实验再迁移经验。

## 一句话方法

**先看懂已有装配的物理结构 → 在副本上用 Builder 建/改对象并 Validate/Commit → 用真实 GUI 仿真、日志、截图/像素差闭环验证 → 才把结果写回原件。**

## 我的理解（来自本轮对话的用户视角）

> 这是“我”对 NX MCD 的直觉化理解，不是对官方定义的逐字复述；用来在动手前想清楚每类对象到底在管什么。与 NX 文档冲突时以文档和实测为准。

- **刚体**：不是“把零件标成刚体”这么简单；它是零件成为 MCD 物理参与者的资格：有质量、质心、惯量、位姿和速度。后面要驱动、连接、碰撞、被样芯跟随的零件，都要先有刚体。静态支承件也需要（固定）刚体或明确的接触对象。
- **碰撞体**：刚体在碰撞检测中的几何代表。它是附加的一层形状（常用实体生成 Convex 包络），不是显示网格本身；只有进入碰撞计算的刚体/碰撞体才真的参与检测。做碰撞分析时要用它，扫掠/放样时更要把它带在手上，别只盯着“机械臂本体”。
- **运动副**：约束两个部件之间的相对自由度。选型先问：只能转（铰链 Hinge）、只能滑（滑动 Sliding）、既能滑又能转（柱面 Cylindrical）、沿指定轨迹（路径约束 PathConstraint）、还是锁死（固定 Fixed）。写清 base/attachment、轴/锚点、方向、上下限和初始位姿；路径约束只限制轨迹，不等于驱动。
- **位置控制 / 速度控制**：挂在运动副上的“驱动器”，是运动副的配套，不是另外造一个副。一个运动副同一时刻最好只由一套清晰的约束/驱动支配；切换前先想清楚谁还处于 Active。
- **信号**：运行时的握手/数据变量，Bool 表示条件；输入型信号（如 `开始运行`）由查看器或外部置位，输出型信号（如 `夹紧到位`、`到达传送带前`）由运行逻辑写回。信号初值、输入/输出类型、在何时复位都要设计。
- **仿真序列（Gantt）**：在时间轴/规则表上安排操作、触发、条件、暂停和参数，适合“可预见的顺序动作”。但把 Gantt 的触发条件和实时信号/运行时状态接在一起时，必须在目标 NX 上实测它确实由信号门控；不要假设。
- **RuntimeBehavior**：运行中的自定义大脑（C# 状态机）。它可以读写刚体的位置/姿态/速度、关节角度、位置控制器的位置/速度/Active、以及信号；因此“门控、闭环、等待、反馈”都能精确落在这里。本项目的最终交付就是用 RuntimeBehavior 实现全流程；Gantt 只是调试阶段尝试过的路线。
- **验证观**：静态模型看起来对、仿真单帧看起来对，都不算数。要跑完整时间线，打开日志逐项核对位置/角度/信号，并用真实截图（最好做像素差）确认物体真的到了该去的地方；`Stop` 会重置仿真，很多“复位后消失”不能当成失败，必须区分停止前后。
- **轨迹 frame 一致性**：整个运动过程中机器人的姿态基架必须保持（z 不下降、不倾倒/不翻滚）。“原地调头”必须绕竖直轴 yaw，而不是把任意倾斜当作旋转；工程上要检查世界坐标的 Z 是否恒定。

## 适用场景与推荐路线

| 需求 | 推荐路线 |
| --- | --- |
| 在已有装配中补刚体、碰撞体、运动副 | NXOpen Python builder 批量建/改，GUI 检查设计树 |
| 只做一次静态建模且对象很少 | NX GUI 手动；脚本反而绕 |
| 固定顺序的简单动作（夹→走→放） | 可先试 Gantt；验证信号触发，不行就转 RuntimeBehavior |
| 有信号握手、位置/角度反馈、条件分支、复位 | **C# RuntimeBehavior 状态机** |
| 需要真实产出交付 | 副本验证 → 原文件备份 → 部署 → 原件重新打开复验 |

## 标准工作流

1. **只读摸底**
   - `sess.Parts.OpenBaseDisplay(path)` 拿 part；`part.PhysicsManager` 查看 `RigidBodies / CollisionBodies / HingeJoints / SlidingJoints / PathConstraintJoints / PositionControls / Signals / RuntimeBehaviors`，`part.GanttCollection` 查看仿真序列。
   - 统计名称、Tag、几何、限位、初始值、现有行为和信号；不要改动原件。注意：**Tag 会在保存/重开后重编号**，不要硬编码；用 Name 查找并通过 `SetPhysicsObject` 重新绑定。
   - `dir()`、`getattr` 对 NXOpen 动态属性经常看不到；用 `CreateXxxBuilder(existing)` 读取已知属性。
2. **复制到测试工作区**
   - 对含引用的顶层 `.prt` 要连整个目录复制（子装配引用相对路径）；保留“修改前备份”。
   - 原件只在测试副本（含父文件、子文件都正确引用）全套通过后，最后一步覆盖并复验。
3. **用 Builder 建/改**
   - 新建：集合 `.CreateXxxBuilder(M.Xxx.Null)`（不要传 `None`；部分集合/版本对 `None` 会异常）；修改已有：`CreateXxxBuilder(existing)`。
   - 必须 `Validate() is True` 再 `Commit()`；确认 `Commit()` 返回对象非空；异常用 `traceback` 写日志。检查 `Validate` 的约束（见下）。
   - 保存：`part.Save(...)` 或 `sess.Parts.Save` 相关；顶层与子件都要完整保存。
4. **运行 NXOpen 批处理（dsh-nx）**
   - 在当前环境用 `dsh-nx` 的 `run-journal`：`node <profile>/node_modules/dsh-nx/bin/dsh-nx.mjs run-journal .\_work\x.py --expect TOKEN --workdir .\_work\run --timeout 300 --log .\_work\run\x.log`。
   - 脚本要打印 token 并 flush；先看 log/out 文件里的计数、Validate、Commit 返回值。`dsh-nx` 的后台 NX 不等于当前桌面交互 NX。
   - `dsh-nx` 可能需要放宽沙箱权限；若 `doctor` 报 `spawnSync ... EPERM`/MSVCDir，先查权限而不是修改模型。
5. **交互 NX 仿真验证**
   - 用 `ugs_router.exe -ug "<完整.prt路径>"` 打开测试副本；等待加载（常见 30–50 秒），遇到“组件已部分加载/另一版本”对话框点 OK。
   - Runtime Viewer 每次重开都是空的：需要把信号重新“添加到察看器”；运行时值默认 false，需手动置 true 触发流程（或调试时临时的自动开始，交付前务必改回 false）。
   - 运行后会生成行为日志（本技能用绝对路径 log 文件）；先等流程走完，再读日志，不要反复点播放。
   - `Stop` 会复位仿真/信号/样芯位置（本项目）；要截“完成态”图必须在 Stop 前截。需要确认“最终物体位置是否在目标处”时，对比 Stop 前后的像素差和日志。
6. **回归与部署**
   - 变更后至少复验：启动前静止不动；门控信号 true 才动作；全状态按时间走；到点信号/释放；返回/回转；最终无碰撞/无下沉；复位后恢复原始状态。
   - 原件备份后覆盖；再启动一次原件确认父文件正确加载、没有引用测试文件名。
   - 交付时保留数据库/构建脚本/日志/验证截图，让下次修改可复现。

## 五个核心对象（最小 API 地图）

| 概念 | 集合（`part.PhysicsManager` / part） | 新建 | 关键点 |
| --- | --- | --- | --- |
| 刚体 | `pm.RigidBodies` | `CreateRigidBodyBuilder(M.RigidBody.Null)` | 设置质量/质心/朝向；顶层组件可先 `SelectObjectList` 选组件 Body。新建刚体必须同时给 `Orientation` 与 `MassCenterPoint`，否则 `Validate` 常失败（4035002） |
| 碰撞体 | `pm.CollisionBodies` | `CreateCollisionBodyBuilder(M.CollisionBody.Null)` | `CollisionShape = ...CollisionShapeTypes.Convex`、`CollisionProperties = ...ShapePropertyTypes.Automatic`、`SetGeometry(bodies)`、`CalculateConvex()`；已有对象用 builder 修改 |
| 铰链副 | `pm.HingeJoints` | `CreateHingeJointBuilder(M.HingeJoint.Null)` | `SetAttachment(rb)`（+ 可选 `SetBase(rb)`）、`Point`、`AxisVector`、`MotionType = ...MotionTypes.Dynamics`；旋转由 `AngularVelocity` 或角度/位置控制驱动 |
| 滑动副 | `pm.SlidingJoints` | `CreateSlidingJointBuilder(M.SlidingJoint.Null)` | `SetBase`、`SetAttachment`、`Vector`、`EnableLower/UpperLimit`、`Lower/UpperLimit.Value` **单位是 mm**；地面导向时 `SetBase(None)` |
| 位置控制 | `pm.PositionControls` | `CreatePositionControlBuilder(M.PositionControl.Null)` | `SetAxisJoint(sj)`、`Destination` 与 `Speed` 是表达式（`SetFormula("...")`，运行时 `Position`/`Speed` 是 double，**m / m/s**）；`UseAcceleration`、`Active` |
| 路径约束 | `pm.PathConstraintJoints` | `CreatePathConstraintJointBuilder(M.PathConstraintJoint.Null)` | `PathType=FromCoordinateSystems`，`FrameList` 追加带 `PathFrame` 的 frame，`GeneratePathCurves()` 后还要设 `PointOnCurve` 与 `AxisVector` 才可 Validate；`Active` 可切换路径 |
| 信号 | `pm.Signals` | `CreateSignalBuilder(M.Signal.Null)` | `Name`，`GetSignalDataV2()/SetSignalDataV2(sd)`，`sd.EDataType = ...SignalBuilderDataType.Bool`，`sd.EIOType = ...SignalBuilderIOType.Input/Output`；`BoolValueExp.SetFormula('false')`。运行时 `MCDSignal.BoolValue` |
| 运行时行为 | `pm.RuntimeBehaviors` | `CreateRuntimeBehaviorBuilder(existing)`（改现有）或 `M.RuntimeBehavior.Null` | `StoreExecutableCode("UserBehavior.cs", code)` + `Source=code`；`SetPhysicsObject("UserBehavior", 1-based index, obj)`；C# `BehaviorDef` 的 `Start/Step/Stop` |
| 仿真序列 | `part.GanttCollection` | `CreateGanttOperationBuilder(M.GanttOperationObject.Null)` | 操作/条件/参数/触发；本案例试过 trigger 条件在信号 false 时未可靠门控，最终没有用 Gantt；若要采用，先做最小闭环实验 |

更完整的代码骨架和参数见 `references/nxopen-recipes.md`；C# 行为模板见 `references/runtime-behavior.md`。

## 本项目的关键教训（最值得先读）

1. **单位是头号杀手**
   - CAD/建模坐标是 mm；运行时 `RigidBody.Position`、`LinearVelocity`、位置控制 `Position/Speed` 是 m 或 m/s。
   - SlidingJoint 的 `LowerLimit/UpperLimit` 用的是 mm（我们在早期误填了米数值 3.8747，结果运动了 3.87 mm 就停；改成 3874.71 才对）。
   - 位置控制曾用 8/20 把夹爪冲到 30 mm 限位；运行时改 0.008/0.02 m 才对。
2. **局部坐标 vs 世界坐标**
   - 部件局部 X 在顶层装配里可能对应世界 −Y；`LinearVelocity` 在顶层是**世界**方向（去程 −Y、回程 +Y）。
   - 滑动副的 `Vector` 是建模局部方向；在顶层要按装配变换映射。`RigidBody.Orientation` 是绕世界原点旋转的矩阵，不只是绕质心；对顶层样芯实测关系是 `P_world = R · c0_world + Position`（c0 是位置为 0 时的几何世界位置）。
3. **一个自由度只留一套驱动**
   - 同时激活 X 与 Y 两个滑动副会让底座卡死；先禁用要离开的滑块/位置控制，启用新的那一个。设置后属性读取可能延迟一个 step 才变（有时 immediate read 还是旧值），不要用 immediate 读值判定失败；看 TICK 日志。
   - 从铰链转到直线之前要停掉导向滑轨并把新滑轨/位置控制接管；从直线回铰链前，先把机器人送回铰链的锚点，再开铰链。否则会在远端绕旧锚点画弧、角度也会被重置。
4. **位置控制停用后再启用可能按“当前物理位置=0”计**
   - 本机 NX2406 观察到：把 X 位置控制停掉后重新启用时，读数从 0 开始；如果滑轨下限还是 0，回程负方向无路可走。最终做法是给 X 滑轨 `LowerLimit = −travel`、`UpperLimit = +travel`，回程仍用 `Position = −travel`。这要按你的 NX 版本实测确认。
5. **路径约束（PathConstraint）**
   - 仅限制轨迹；路径上的实际运动仍需要速度/控制。建帧时要统一坐标轴方向；`PointOnCurve`、`AxisVector` 必须在 `GeneratePathCurves()` 后设置，Validate 才可能 True。
   - 路径 constraint 的 frame 朝向也约束物体姿态；用“坐标系序列”做旋转时务必验证实际最终 yaw，而不是以为设置了一对 frame 就自动对。
6. **姿态和样芯**
   - 样芯在高处不是只改位置就行：如果它随底座做 yaw，必须先按 `P_world = R·c0 + q` 算局部原点；早期错误把 Position 写成 `c_rot − c0`，日志说在目标处但屏幕完全看不到，实际是整体偏掉。
   - 释放/夹紧是位置控制；Position=0 是张开、正值是夹紧位置（本项目每指 8 mm 对应约 0.008 m，0.03 m 会碰限位）。松开后样芯可能没有重力支撑而“悬空”，这在不同模型里可能正常也可能需要额外传感器/跌落逻辑——务必看实际画面。
7. **信号与运行时**
   - `MCDSignal.BoolValue = true` 立即读回可能还是 false，下一 tick 才生效；不要因为立刻读回旧值就重发/误判。
   - `Stop` 会清空运行时状态并复位信号/样芯；交付的 `开始运行` 必须初值 false。
   - C# 中不能硬编码 Tag；用 `access.Connect("alias", out field)` + `SetPhysicsObject("UserBehavior", idx, obj)`，idx 是 1-based 且与 Connect 声明顺序完全一致。连接对象可以是刚体、信号、路径、位置控制、滑动/铰链副（运行时类型 `NXOpen.RigidBody`, `MCDSignal`, `PathConstraintJoint`, `PositionControl`, `SlidingJoint`, `HingeJoint` 等）。
8. **碰撞预算**
   - 用世界 bbox/叶级包围盒做保守碰撞检查：顶部装配、ST60 站、ST30 站、KUKA、传动带护栏/电机等都要覆盖；只查目标站不够。包围盒是保守的：它报碰撞不一定是真碰撞，它报不碰也不等于绝对安全；靠近时再用更细几何/实际仿真确认。
   - 本项目最终航线（yaw −62°、平移 −3874.7147 X、+503.1641 Y、总抬升约 744–760 mm）经过 L 形分步、多高度 1001 点采样才找到无碰路线；直线斜着抬升会在 u≈0.94–0.99 撞护栏。
9. **调试用证据，不靠感觉**
   - C# 日志每 0.5 s 写状态/位置/角度/速度/信号/控制器 active；复查 16 个状态的时间线。
   - 截图要看同一区域、同一裁剪的差异；本项目中最终样芯在传送带上只有约 9×8 像素的差别（27 个像素由灰变亮），必须做像素 diff 而不是“我看到好像有”。
   - 不要用单帧或“看起来直立”判断姿态；世界 Z 不变、朝向矩阵/角度、肢体 bbox 都要看。我们曾误把倾斜当 yaw，后来用完整朝向矩阵才确认是绕 Z 的纯 yaw。
10. **复制、回滚、复验**
    - 全程用 `ws_v18test` 等测试副本；回滚点至少 `before_stage2_delivery` 备份。
    - 文件改名/引用是最隐蔽的坑：测试时把 top 另存为别的文件名，会导致原件加载时引用旧测试件、部分组件缺失。最终部署要保证顶层引用真实子件路径，并重新打开原件确认。

## 本技能包导航

- `references/nxopen-recipes.md` — NXOpen Python 建刚体/碰撞体/铰链/滑动/路径/位置控制/信号/行为的代码骨架与 Validate 陷阱。
- `references/runtime-behavior.md` — C# RuntimeBehavior 状态机模板，含门控、缓升、转体、到达信号、返回与原位回转。
- `references/verification-and-gui.md` — 后台 journal + 交互 NX GUI 的验证清单、查看器/信号/播放/截图/像素差实战。
- `references/case-five-station.md` — 本项目（五站建模）一页式档案：对象、坐标、最终策略与失败路线。

本机原始工作档案（如仍保留）：`E:\DSH aiwork\_work\s2_final_beh.cs`、`s2_final_build.py`、`s2_final_verified.png`、`交付_第二阶段_运行日志.txt`；模型原件在 `C:\Users\PC\Desktop\五站建模\`。这些只作为案例证据，不应成为在新任务中跳过探测的理由。
