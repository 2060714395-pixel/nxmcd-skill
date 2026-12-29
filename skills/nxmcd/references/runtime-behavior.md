# RuntimeBehavior（C#）状态机模板

适用：NX 2406 MCD，`pm.RuntimeBehaviors`。本项目最终交付就是两个 RuntimeBehavior 拼成的完整流程：旧的“开始→取料→前进→夹紧→返回”和新的“调头→渐升平移→到达信号→放下→回程→转回”。C# 能拿到 NXOpen 运行时的 `RigidBody`、`MCDSignal`、`PathConstraintJoint`、`SlidingJoint`、`HingeJoint`、`PositionControl` 等对象，因此适合做信号门控、角度/位置反馈、切换约束、精确停车。

> 下面的常量/坐标来自五站模型，复制到别的装配前**必须替换**；量级参考：行程米、夹爪 0.008 m、位置控制速度 0.02–0.30 m/s、角速度 0.25 rad/s。

## 1. 类与生命周期

```csharp
using System;
using System.IO;
using System.Text;
using NXOpen;
using NXOpen.VectorArithmetic;

public class UserBehavior : BehaviorDef
{
    private RigidBody m_Base, m_Sample;
    private MCDSignal m_Start, m_Clamped, m_Arrive;
    private PathConstraintJoint m_Fwd, m_Ret;
    private SlidingJoint m_Guide, m_Turn, m_SX, m_SY;
    private PositionControl m_PcL, m_PcR, m_Lift1, m_Lift2, m_PcSX, m_PcSY;
    // ... 常量和状态变量

    public override void Define(IDefinitionContext access)
    {
        access.Connect("Base", out m_Base);
        access.Connect("StartSignal", out m_Start);
        access.Connect("ClampSignal", out m_Clamped);
        access.Connect("ForwardPath", out m_Fwd);
        access.Connect("ReturnPath", out m_Ret);
        access.Connect("ClampLeft", out m_PcL);
        access.Connect("ClampRight", out m_PcR);
        access.Connect("SampleBody", out m_Sample);
        access.Connect("GuideJoint", out m_Guide);
        access.Connect("TurnHinge", out m_Turn);
        access.Connect("Lift1", out m_Lift1);
        access.Connect("Lift2", out m_Lift2);
        access.Connect("SlideX", out m_SX);
        access.Connect("SlideY", out m_SY);
        access.Connect("PcSlideX", out m_PcSX);
        access.Connect("PcSlideY", out m_PcSY);
        access.Connect("ArriveSignal", out m_Arrive);
    }

    public override void Start(IRuntimeContext context)
    {
        Log("NEW init ...");
        m_State = 0; m_T = 0.0; m_Post = false; m_Released = false;
        m_SawTurn = false; m_SawBack = false;
        if (m_Start != null)   m_Start.BoolValue = false;
        if (m_Clamped != null) m_Clamped.BoolValue = false;
        if (m_Arrive != null)  m_Arrive.BoolValue = false;
        if (m_Turn != null) { try { m_Turn.Active = false; } catch {} }
        if (m_SX != null) m_SX.Active = false;
        if (m_SY != null) m_SY.Active = false;
        if (m_PcSX != null) m_PcSX.Active = false;
        if (m_PcSY != null) m_PcSY.Active = false;
        if (m_Sample != null) { m_SampleStart = m_Sample.Position; m_SO0 = m_Sample.Orientation; m_SO0ok = true; }
        Log("LIFT0 pos=" + m_Lift1.Position + "/" + m_Lift2.Position);
    }

    public override void Step(IRuntimeContext context, double dt) { /* 状态机，见下 */ }
    public override void Stop(IRuntimeContext context) { Log("STOP state=" + m_State); }
    public override void Refresh(IRuntimeContext context) { }
    public override void Repaint() { }
}
```

- 必须是 `public class ... : BehaviorDef`；`Define/Start/Step/Stop` 的签名照上面，`Step` 有 `double dt`。
- 绑定在 Python 侧：`SetPhysicsObject("UserBehavior", 1-based index, obj)`，序号 = `access.Connect` 出现顺序（本项目 1..17）。**新增绑定时务必同步更新两边的顺序**。
- `Start` 每次仿真开始都会执行；`Stop` 只记日志。`Stop` 后 NX 可能复位到初始状态，别把 Stop 之后画面当完成态。
- 修改 C# 后必须重新 `StoreExecutableCode`/`Source`、Commit、Save，并重开 NX 才会重新编译。

## 2. 最终状态机（0–20）

| 状态 | 动作 | 离开条件 |
| --- | --- | --- |
| 0 | 零速度，等 `开始运行` | `m_Start.BoolValue == true` → 1 |
| 1 | 旧路径：世界 `(0,−0.08,0)` 前进 | `m_T >= 5.30` → 2 |
| 2 | 停 0.30 s，把左右夹爪 PositionControl 设 Speed 0.02、Position 0.008、Active=true | 延时到 → 3 |
| 3 | 等 0.50 s；置 `夹紧到位=true`；Fwd.Active=false，Ret.Active=true；记 `m_FwdY` | 延时到 → 4 |
| 4 | 旧路径回程 `(0,+0.08,0)` | `m_T >= 5.30` → 5 |
| 5 | 停 0.60 s 后清旧状态：关闭 Fwd/Ret，关闭旧导向滑轨 `m_Guide`，同一 tick 打开转向铰链 `m_Turn`；捕获 `m_P0` | → 6 |
| 6 | 转向：首次记下 `m_Ang0=m_Turn.Angle`；调 `m_Base.AngularVelocity=(0,0,−0.25)`；角度差跨圈归一 | `dAngle <= −1.082104136`（−62°）时角速度归零、`m_Yaw=dAngle` → 8 |
| 8 | 停 0.60 s；**原地开始抬升并同时出发**：两升降 PC 的 Speed 用“真实分配”的渐升速度，Position 到总抬升 760 mm 对应值；打开 X 位置控制 & X 滑轨，关闭铰链 | → 10 |
| 10 | X 平移 | 到 `m_P0.x + D_X_M` 或 16 s 超时 → 记 XDONE；**先停掉 X 的 PC/滑轨**；Y 从 0 开始命令 `+0.503164` → 11 |
| 11 | Y 平移 | 到 `m_P0.y + D_Y_M` 或 8 s 超时 → 放下落位（升降从 760 降到 744 mm 对应值）→ 12 |
| 12 | 等 0.40 s 落稳；置 `到达传送带前=true` | → 13 |
| 13 | 等信号（`m_Arrive==null || m_Arrive.BoolValue`）；两夹爪 PC 回到 Position=0（松开）；`m_Released=true` | → 14 |
| 14 | 等 1.00 s 松开；升降 PC 再回 760 mm 对应值 | → 15 |
| 15 | 等 0.60 s；Y 位置控制回 0，SY 滑轨 Active=true | → 16 |
| 16 | 等回程 | Y 回到 `m_P0.y` 或 8 s 超时 → 停 Y；关 SY/PcSY；**X 回程命令 −3.8747**（必须已设对称限位）；X PC/SX 打开 → 17 |
| 17 | X 回程 | 回到 `m_P0.x` 或 16 s 超时 → 停 X，关 X/Y 滑轨与 PC，开铰链、降升降到 0 → 18 |
| 18 | 等 2.20 s 降下 | → 19 |
| 19 | 首次记 `m_AngBack0`；向 **+0.25 rad/s** 转回；`dBack = cur−ang0`（<−1 加 2π） | `dBack >= |m_Yaw|−0.0005` → 角速度归零，state 20，日志 `COMPLETE` |
| 20 | 一直零速保持，直到用户 Stop | — |

关键轨迹：夹着样芯沿 **yaw −62°** 的方向移动；X 是 `−3.87471466564 m`，Y 是 `+0.50316408396 m`，总抬升 760 mm（到点再降 16 mm 到 744 mm）。所有 `m_Base.Position` 是米。

## 3. 必须照抄的三个控制块

### 3.1 用铰链角度反馈做原地 yaw —— 不要按时间瞎切

```csharp
double cur = m_Turn.Angle;
if (!m_SawTurn) { m_SawTurn = true; m_Ang0 = cur; Log("TURN START ang0=" + cur.ToString("F5")); }
double dAngle = cur - m_Ang0;
if (dAngle > 1.0) dAngle -= 2.0 * Math.PI;      // 跨 2π
if (dAngle <= TURN_TARGET) {                    // TURN_TARGET = -1.082104136
    m_Base.AngularVelocity = new Vector3(0.0, 0.0, 0.0);
    m_Yaw = dAngle;
    m_State = 8;
} else {
    m_Base.AngularVelocity = new Vector3(0.0, 0.0, -TURN_SPEED); // -0.25 rad/s
}
```

- `m_Turn.Angle` 的初值依激活动作会是 `0` 或约 `2π`；**每次进入转动状态时现记 `m_Ang0`**，不要假设。
- 转折到回程时 `dBack = cur−m_AngBack0`，若 <−1 就 +2π；目标用 `Math.Abs(m_Yaw)`，角速度取 `+TURN_SPEED`。
- 停止用角度反馈能自动补偿实际角速度与命令的偏差；如果纯定时，本例−0.25命令实际只走−62°附近，会有几度差。
- **转向和前进/滑轨切换必须同一 tick 完成**：先关旧导向、开铰链且不能插入等待；否则底座悬空会下沉，`Angle` 归零导致后续反馈失效。

### 3.2 样芯跟随：用绝对世界公式，不要累加

铁律（本模型实测）：顶层刚体 `Orientation` 是绕**世界原点**的旋转矩阵，位置是 `Position`：

```
P_world(q) = R · c0 + q
```

其中 `c0` 是刚体初始 Position=0 时其几何中心的世界坐标，`R` 是刚体朝向，`q` 是 `RigidBody.Position`（米）。因此放开手前要设：

```csharp
Matrix3 R = new Matrix3();
R.Rotate(0.0, 0.0, 1.0, m_Yaw);                // 绕世界 Z，单位 rad
double c0x = 1.959140, c0y = 0.375380;          // 样芯初始几何中心（米）
double c1y = c0y + 0.4081845;                  // 旧流程前进并夹取后的中心 y
Vector3 rel = R.Apply(new Vector3(c0x - m_P0.x, c1y - m_P0.y, 0.0));
double Cx = m_P0.x + rel.x;
double Cy = m_P0.y + rel.y;                    // 转动后样芯应处的世界中心
Vector3 q = m_Base.Position - m_P0;             // 底座相对转动起点的平移
double zs = m_Lift1.Position + m_Lift2.Position;
Vector3 rc0 = R.Apply(new Vector3(c0x, c0y, 0.0));
m_Sample.Position = new Vector3(Cx + q.x - rc0.x, Cy + q.y - rc0.y, zs);

Matrix3 so = new Matrix3();
for (int k = 0; k < 9; k++) so.m[k] = m_SO0.m[k];
so.MultFront(R);
m_Sample.Orientation = so;
```

- 旧流程（`state 1–5`）用更简单的相对跟随：`state<=3` 时 `m_Sample.Position = m_SampleStart`；`4–5` 时 `new Vector3(start.x, start.y+(Base.y−m_FwdY), start.z)`。但注意初始刚体 Position 常是 0 而 c0 不是 0——真正相对实际几何要按上面的 c0 公式。本项目 `m_SampleStart=(0,0,0)`、`c0=(1.95914,0.37538,0.69215)`。
- **不要每 tick 在旧值上 `+= BaseDelta`**：Position 有微小的读回误差，反复累加会漂移；每次算绝对目标。
- 释放时设 `m_Released=true`，之后不要再改样芯 Position（否则会被凭空拖走）。
- 初始 `m_Sample.Orientation` 不一定是单位阵（一定要保存 `m_SO0`，不要 `new Matrix3()` 当单位阵）；`R = Rotate(z, m_Yaw)` 的符号与转向一致（负角→顺时针）。

### 3.3 渐升 + 平移同启动，真实分配

本项目最终：总抬升 760 mm 用两个升降联锁实现：

```csharp
// 常量为本案例实际值（m,m/s），不要跨模型直接抄
const double LIFT1_760 = 0.550;  const double LIFT2_760 = 0.210;
const double LIFT1_744 = 0.538421052631579; const double LIFT2_744 = 0.205578947368421;
const double LIFT1_GRAD_SPEED = 0.10645945201022072;
const double LIFT2_GRAD_SPEED = 0.04064815440390245;
const double X_SPEED = 0.30;
...
m_Lift1.Speed = LIFT1_GRAD_SPEED; m_Lift2.Speed = LIFT2_GRAD_SPEED;
m_Lift1.Position = LIFT1_760;     m_Lift2.Position = LIFT2_760;
m_Lift1.Active = true;            m_Lift2.Active = true;
m_PcSX.Position = -D_X_M;         // +3.874714...
m_PcSX.Speed = X_SPEED;
m_SX.Active = true;
m_Turn.Active = false;
m_PcSX.Active = true;
```

- 两个升降 PC 的真实分配不是 760/0：应是 550 + 210 mm。做碰撞包络验证时，滑架2 只升第一段、以上部分升两段；**不能假设两个升降都按照总升高移动**。
- 渐升速度按比例 `(LIFTi_760/0.760) * 0.15` 约得上面常量；这样在 X 到 82% 行程时已基本到顶，尾部余下平走。
- 时间上碰撞检查需要按 `u=行程比例` 的连续插值做，不能只检查几个整数时间点；本项目最初按 `d1=总升高` 模拟，误以为 100% 清空，真实分配用稠密 u 扫描后才敢上 sim。
- X/ Y 位置控制与滑轨切换：**两个地面滑动副不能同时 Active**。X 到点后关 X 的 PC/滑轨再开 Y；Y 回程到点后关 Y 再开 X。观察到的 immediate `Active` 读值会滞后一 tick，不要据此误判未生效；用 TICK 日志看下一步。

## 4. 日志和容差

- 用 `File.AppendAllText(LOGPATH, line + Environment.NewLine, Encoding.UTF8)`；路径写成绝对 Windows 路径（`E:\...` 或工作区）；每 0.5 s 记 TICK：`state,t,start,clamp,vel,pos,sample,pcL,path,hj,ori,ang,thj,new,sx,sy`。
- 关键节点立即 `Log`：START、POST、TURN START/HIT、LIFTXCMD、XDONE、YCMD/YDONE、ARRIVED、RELEASECMD/RELEASED、RAISECMD、YBACKCMD/DONE、XBACKCMD/DONE、DOWN、TURNBACK START/HIT、COMPLETE、STOP。
- `POS_TOL = 0.0005` m；位置控制到点后停 0.4–0.6 s 再发下一动作；不要过于相信 `m_PcX.Position` 的即时读值（它可能滞后/被投影），以 `m_Base.Position` 和日志为准。
- `m_Arrive.BoolValue=true` 后立即读仍可能是 false；下一 tick 会变 true。释放分支写成 `if (m_Arrive == null || m_Arrive.BoolValue)` 防 null。
- `Stop` 是 `Log("STOP state="+m_State+" t="+m_T)`；事后校验必须读日志最后几行与上一帧截图。

## 5. 迁移到新模型的最小清单

1. 先用 Python 探测得到：各刚体世界 bbox、初始位姿 `m_P0`、样芯初始几何中心 `c0`、目标放置点、所需转角、每个升降滑轨的上下限与分配。
2. 写下状态表（上面的表可作模板），把常量换成新值，保留 `m_Ang0`、`POS_TOL`、超时兜底、绝对位置公式。
3. 一个动作只让一套约束有效；切换在同一 tick，不要让机器人自由落体。
4. 用验证脚本算 sweep；再做真实 sim 快照/像素差/日志三方对齐。**“日志里 Position 对但画面不见”往往就是姿态旋转中心理解错。**
5. 临时自动开始（Start 默认 true）仅在测试副本；交付前恢复 `开始运行` 默认 false，并 GUI 复验至少一次从 false→true。

原始完整代码（参考实现，含旧流程与注释）在本机 `E:\DSH aiwork\_work\s2_final_beh.cs`；最终构建脚本 `E:\DSH aiwork\_work\s2_final_build.py`。这些是案例档案，不保证与每个 NX 版本兼容。
