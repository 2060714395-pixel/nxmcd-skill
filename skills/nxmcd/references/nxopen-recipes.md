# NXOpen Python 配方（NX 2406 / MCD）

> 所有片段来自实际可运行的构建脚本。它们是**骨架**，变量名和对象按你的模型替换；新 NX 版本请先用 `CreateXxxBuilder(existing)` 打印字段确认。

## 0. 一个 journal 的骨架

```python
# -*- coding: utf-8 -*-
import os, traceback
import NXOpen
import NXOpen.Mechatronics as M

LOG = r'C:\your\work\build_out.txt'
L = []
def say(s):
    print(str(s), flush=True)
    L.append(str(s))

try:
    sess = NXOpen.Session.GetSession()
    part, status = sess.Parts.OpenBaseDisplay(r'C:\your\work\copy.prt')
    pm = part.PhysicsManager
    say('opened %s status=%s RBs=%d' % (part.Name, status, len(list(pm.RigidBodies))))
    # ... builders ...
    # part.Save(NXOpen.BasePart.SaveComponents.TrueValue, NXOpen.BasePart.CloseAfterSave.FalseValue)
    say('MY_BUILD_OK')
except Exception:
    say(traceback.format_exc())
finally:
    open(LOG, 'w', encoding='utf-8').write('\n'.join(L))
```

- dsh-nx 的 `run-journal` 必须看到脚本打印的结束 token；建议输入脚本用绝对路径，或固定 `--workdir`。
- 探测脚本只读：`OpenBaseDisplay` 后不要 Commit/Save。`dir()` 不可靠，用 `CreateXxxBuilder(existing)` 访问 `Destination`, `Speed`, `LowerLimit`, `UpperLimit`, `AxisVector`, `Point`, `Vector`, `Geometry` 等真实属性。
- `part.Save(...)` 后检查文件大小/mtime。对 top 装配要两个文件都保存到同一个目录并确认引用正确。

## 1. 信号（Bool Input / Output）

```python
def add_signal(pm, name, io):
    b = pm.Signals.CreateSignalBuilder(M.Signal.Null)
    b.Name = name
    sd = b.GetSignalDataV2()
    sd.EDataType = M.SignalBuilderDataType.Bool
    sd.EIOType = io                         # Input 或 Output
    if sd.BoolValueExp is not None:
        sd.BoolValueExp.SetFormula('false') # 交付默认 false
    b.SetSignalDataV2(sd)
    assert b.Validate() is True
    sig = b.Commit()
    return sig

# 例：start = add_signal(pm, '开始运行', M.SignalBuilderIOType.Input)
#     done  = add_signal(pm, '到达传送带前', M.SignalBuilderIOType.Output)
```

**回读验证**：新建 builder `b2=pm.Signals.CreateSignalBuilder(sig)`，`sd2=b2.GetSignalDataV2()`，打印 `EDataType/EIOType/BoolValueExp.Equation`。

**坑**：写 `m_Arrive.BoolValue = true` 后马上读取常还是旧值 false，下一 tick 才变；C# 中不要以立即读回判断失败。`Stop` 会复位运行时信号。

## 2. 刚体（RigidBody）

### 2.1 取刚体几何

```python
rbs = {rb.Name: rb for rb in pm.RigidBodies}
base = rbs['底座']
b = pm.RigidBodies.CreateRigidBodyBuilder(base)
geoms = list(b.Geometry.GetArray())   # 可能是体/面/组件；按需过滤 NXOpen.Body
b.Destroy()
```

### 2.2 给顶层装配里的组件新建刚体（样芯实例）

```python
root = part.ComponentAssembly.RootComponent
target = next(c for c in root.GetChildren() if c.Name == '白底白盖')

builder = pm.RigidBodies.CreateRigidBodyBuilder(M.RigidBody.Null)
builder.Name = '样芯刚体'
builder.MassProperty = M.RigidBodyBuilderMassPropertiesOption.Automatic
builder.SetGeometry([target])           # 可以把 Component 作为几何选择

cs = part.CoordinateSystems.CreateCoordinateSystem(
    NXOpen.Point3d(0.0, 0.0, 0.0),
    NXOpen.Vector3d(1.0, 0.0, 0.0),
    NXOpen.Vector3d(0.0, 1.0, 0.0))
builder.Orientation = cs                # 必须设置
pt = part.Points.CreatePoint(NXOpen.Point3d(0.0, 0.0, 0.0))
builder.MassCenterPoint = pt            # 必须设置，否则 Validate 可能 False / Commit 报错
assert builder.Validate() is True
sample = builder.Commit()
part.Save(NXOpen.BasePart.SaveComponents.TrueValue, NXOpen.BasePart.CloseAfterSave.FalseValue)
```

**关键**：
- 只设 `Orientation` 或只设 `MassCenterPoint` 之一的尝试曾 Validate 失败（报 4035002）。
- 顶层刚体不在子装配的 `PM` 里；保存/重开后 Tag 变，C# 绑定要重新用对象做。
- 顶层新建刚体的几何初始 Position 可为 `(0,0,0)`，而几何中心在世界 `c0`（如 `(1959.14,375.38,692.15)mm`）。这个差异导致“Position 日志正确但物体看不见”的坑。

## 3. 碰撞体（CollisionBody）

```python
# 新建（每个刚体一个 Convex 包络）
geoms = bodies_of(rb)                    # 通常是 NXOpen.Body 列表
cb = pm.CollisionBodies.CreateCollisionBodyBuilder(M.CollisionBody.Null)
cb.Name = rb.Name + '_碰撞体'
cb.CollisionShape = M.CollisionBodyBuilderCollisionShapeTypes.Convex
cb.CollisionProperties = M.CollisionBodyBuilderShapePropertyTypes.Automatic
cb.Category = 0
cb.CollisionFactor = 1.0
cb.HighlightOnCollision = True
cb.SetGeometry(geoms)
cb.CalculateConvex()
assert cb.Validate() is True
c = cb.Commit()
cb.Destroy()

# 修改已有
cb = pm.CollisionBodies.CreateCollisionBodyBuilder(old_cb)
...
```

**注意**：`Convex` 的包络形状和源几何/尺寸有关；碰撞盒尺寸不当时，扫掠路径的 bbox 检查会和真实碰撞差很多。碰撞检测还依赖碰撞对/传感器/碰撞组等设置，建完碰撞体要实际跑仿真验证。若修改已有碰撞体，读取 `CollisionShape`、`CollisionProperties`、`Category`、`CollisionFactor` 等先确认原设置。

## 4. 铰链副（HingeJoint）

```python
hb = pm.HingeJoints.CreateHingeJointBuilder(M.HingeJoint.Null)
hb.Name = '整机原地转向铰链'
hb.SetAttachment(base_rb)                 # 可选 hb.SetBase(base_rb)；不设即相对地
hb.MotionType = M.PhysicsJointBuilderMotionTypes.Dynamics
px, py, pz = 17.030, -0.736, -54.068       # 部件局部坐标；本案例=底座质心
hb.Point = robot.Points.CreatePoint(NXOpen.Point3d(px, py, pz))
hb.AxisVector = robot.Directions.CreateDirection(
    NXOpen.Point3d(px, py, pz),
    NXOpen.Vector3d(0.0, 0.0, 1.0),
    NXOpen.SmartObjectUpdateOption.WithinModeling)
hb.EnableLowerLimit = False
hb.EnableUpperLimit = False
assert hb.Validate() is True
hinge = hb.Commit()
```

- 运行时 `hinge.Angle` 单位 rad；`Angle` 在激活初期可能先是 0 或 2π，取决于当前状态，**不要硬编码初值**：在首次使用时记录 `m_Ang0 = hinge.Angle`，角度差用 `d = cur - m_Ang0`（跨圈用 ±2π 归一化）。
- 用 `m_Base.AngularVelocity = new Vector3(0,0,-speed)` 产生绕世界/当前基架的转动。在本项目里最终成功的 -62° yaw 就是靠铰链 Angle 反馈停止：到 `|angle − ang0| ≥ target` 时把 AngularVelocity 置 0，并核对完整朝向矩阵与世界 Z 坐标。
- 转动期间**保持其他支承约束关闭**，否则两个地面滑动副会把底座锁死；反之，停掉铰链之前要确认已有新的支承。
- 不能把铰链留在远端而让底座移动：铰链接地锚点在原位，底座会被绕着旧锚点画弧。先回原位再开铰链。

## 5. 滑动副（SlidingJoint）

```python
sb = pm.SlidingJoints.CreateSlidingJointBuilder(M.SlidingJoint.Null)
sb.Name = '二级前移_X滑轨'
sb.SetBase(None)                          # 接地；如果相对其它刚体则 SetBase(other_rb)
sb.SetAttachment(base_rb)
sb.MotionType = M.PhysicsJointBuilderMotionTypes.Dynamics
sb.Vector = robot.Directions.CreateDirection(NXOpen.Point3d(px, py, pz),
    NXOpen.Vector3d(0.0, -1.0, 0.0), NXOpen.SmartObjectUpdateOption.WithinModeling)
sb.EnableLowerLimit = True
sb.EnableUpperLimit = True
sb.LowerLimit.Value = -3874.71466564      # mm! 负极限用于回程
sb.UpperLimit.Value =  3874.71466564      # mm!
assert sb.Validate() is True
sj = sb.Commit()
```

**重要单位**：`LowerLimit/UpperLimit` 实测是 **mm**。之前把 `3.8747` 当米填进去，实际只走 3.9 mm；位置控制给 0.3 m/s 也走不动。

**方向映射**：本案例底座本地 `+X` 在初始顶层装配里对应世界 `−Y`，本地 `Y` 对应世界 `+X`；新建的 X/Y 方向向量为本地 `(0,-1,0)`/`(-1,0,0)`。方向一定要在顶层实测，而不是只看部件坐标。给滑轨做带限位的返回运动，先给对称上下限，见主 SKILL 的“位置控制归零”教训。

## 6. 路径约束（PathConstraintJoint）

```python
cs = part.CoordinateSystems
csA = cs.CreateCoordinateSystem(NXOpen.Point3d(408.1845,0,0),
        NXOpen.Vector3d(1,0,0), NXOpen.Vector3d(0,1,0))
csB = cs.CreateCoordinateSystem(NXOpen.Point3d(0,0,0),
        NXOpen.Vector3d(1,0,0), NXOpen.Vector3d(0,1,0))

pb = pm.PathConstraintJoints.CreatePathConstraintJointBuilder(M.PathConstraintJoint.Null)
pb.Name = '机器人返回起始位置路径'
pb.PathType = M.PathConstraintJointBuilderPathTypes.FromCoordinateSystems
pb.Positioning = False
pb.PathPreview = False
pb.SetAttachment(base_rb)
fl = pb.FrameList
for c in (csA, csB):
    fb = pb.NewPathFrame()
    fb.PathFrame = c
    fl.Append(fb)
pb.MotionType = M.PhysicsJointBuilderMotionTypes.Dynamics
pb.GeneratePathCurves()
print(pb.GetPathCurves())

pt = part.Points.CreatePoint(NXOpen.Point3d(408.1845, 0.0, 0.0))
dr = part.Directions.CreateDirection(NXOpen.Point3d(408.1845, 0.0, 0.0),
        NXOpen.Vector3d(-1.0,0.0,0.0), NXOpen.SmartObjectUpdateOption.WithinModeling)
pb.PointOnCurve = pt
pb.AxisVector = dr
assert pb.Validate() is True
ret = pb.Commit()
```

- `Validate` 前必须给 `PointOnCurve`、`AxisVector`（在 `GeneratePathCurves()` 后）；否则常见 `4035002`。
- `FrameList` 是 `NXObject.ObjectList`，用 `.Append(frame)`；读长度用 `.Length`。
- 路径 constraint 自身不给速度；运行时赋 `LinearVelocity` 沿路径方向才动，在顶层要用世界方向（408.1845mm 的行程，给 0.08 m/s 约 5.10 s）。
- 回转/弯道可以尝试用坐标系 frame 序列约束朝向，但本项目最后没有靠路径帧做转体，而是用铰链+反馈；如用路径转弯必须实测实际朝向。

## 7. 位置控制（PositionControl）

```python
pcb = pm.PositionControls.CreatePositionControlBuilder(M.PositionControl.Null)
pcb.Name = '左手夹爪左夹紧位置控制'
pcb.SetAxisJoint(sj)
pcb.Destination.SetFormula('0')
pcb.Speed.SetFormula('0')
pcb.UseAcceleration = False
assert pcb.Validate() is True
pc = pcb.Commit()
```

- 运行时 `pc.Position`、`pc.Speed` 是 **m / m/s**；`pc.Active` 可启停。
- 启动时设置 `Active=True`，再把 `Position` 设到目标、`Speed` 设到速度。夹紧时为绕开 30mm 限位，把每指目标设为 0.008 m、速度 0.02 m/s；松开目标回到 0。
- 若把 `PositionControl` 停用后再启用，该轴在当前位置的读数可能归零；回程目标要相对“重新激活后的零位”计算（需要对称限位/从 0 走到 −行程，或保持控制器一直 Active 只改速度）。
- 位置控制是弹簧-阻尼式驱动，`Position` 有容差；需等容差再发下一个信号。日志里的 `pcL=True:0.01` 就是达到目标后读回。

## 8. RuntimeBehavior 构建与绑定（Python 侧）

```python
code = open(CS, 'r', encoding='utf-8').read()
b = pm.RuntimeBehaviors.CreateRuntimeBehaviorBuilder(beh)  # beh=已存在行为；新建用 M.RuntimeBehavior.Null
b.StoreExecutableCode('UserBehavior.cs', code)
b.Source = code

base_objs = [rb, s_start, s_clamp, fwd, ret, pcL, pcR]
names = ['Base','StartSignal','ClampSignal','ForwardPath','ReturnPath','ClampLeft','ClampRight']
for i,(nm,obj) in enumerate(zip(names, base_objs)):
    b.SetPhysicsObject('UserBehavior', i+1, obj)  # 1-based！

# 顶层样芯与机器人在不同 part；打开 top 拿 top-level RB 再绑定
top, _ = sess.Parts.OpenBaseDisplay(TOP)
sample = next(x for x in top.PhysicsManager.RigidBodies if x.Name == '样芯刚体')
b.SetPhysicsObject('UserBehavior', 8, sample)
b.SetPhysicsObject('UserBehavior', 9, guide)
b.SetPhysicsObject('UserBehavior', 10, hinge)
# 11..17: Lift1, Lift2, SlideX, SlideY, PcSlideX, PcSlideY, ArriveSignal

assert b.Validate() is True
b.Commit()
part.Save(NXOpen.BasePart.SaveComponents.TrueValue, NXOpen.BasePart.CloseAfterSave.FalseValue)
```

- 绑定索引必须与 C# `access.Connect(...)` 顺序严格一致。我们曾在新增第 9 个绑定后漏改样芯索引，导致 `SampleBody`/`GuideJoint` 都绑错——构建 Validate 仍可能通过，但运行会错乱，**要对照绑定日志**。
- 永远按对象引用重绑，不按 Tag。保存/重新打开会把 Tag 全部换新。
- 修改 `RuntimeBehavior.Source` 与 `StoreExecutableCode` 后要 Commit/Save；新开 NX 才会重新编译 C#，模拟器里才是新逻辑。

## 9. Gantt（仿真序列）速记

本次实际探测到的入口/类型（仅作索引，若采用先用小模型验证）：

- 集合：`gc = part.GanttCollection`；已有操作可迭代；builder 用 `gc.CreateGanttOperationBuilder(M.GanttOperationObject.Null)`（已有用 `CreateGanttOperationBuilder(op)`），记得设 `Context = part`。
- 枚举：`M.GanttOperationBuilderOperationType` 含 `Simple=0, Commpound=16, Trigger=32, Pause=64`（拼写确为 Commpound）。
- 条件/参数 builder：`gc.CreateGanttOperationConditionBuilder()`、`gc.CreateGanttOperationParameterBuilder()`；条件里有 `SignalObject`、`PhysicsObject`、`PropertyId`、`PropertyName`、`Condition`、`ConditionValue` 等。
- **痛点**：在本项目 NX2406 中试过给 `开始运行` 信号做 trigger 条件，信号 false 时运动仍会执行；查了操作/触发/运行时参数仍未可靠闭环。最终选择 RuntimeBehavior 控制，Gantt 未留在交付模型。若用户明确要“仿真序列”，仍先问是否必须用 Gantt 表达，或者 Gantt 只做阶段编排而关键门控放 RuntimeBehavior。

## 10. 文件/引用检查

- `part.Name` 是内部名；`part.FullPath` 是当前路径。测试副本中如果复制后重命名 top，保存过会引用错误子件名。
- 部署前确认：原 top 被打开后 `part.ComponentAssembly.RootComponent` 下的子件都可用（无“部分加载”/无缺件）；否则先回滚。
- 本项目最终成功版本在 `E:\DSH aiwork\_work\ws_v18test\...`（测试副本）并覆盖回原件；原始备份在 `E:\DSH aiwork\_work\before_stage2_delivery\` 和 `E:\DSH aiwork\机器人肢体动_MCD完善_原始备份.prt`。
