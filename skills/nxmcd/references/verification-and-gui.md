# 验证与交互 GUI 实战手册

NX MCD 的结果不是“脚本 Commit 成功”就算完成：静态模型、日志、截图是三种独立证据，必须对齐。本文件记录五站项目中最省时间的验证流程和踩过的坑。

## 1. 三层证据

| 层 | 工具 | 要看什么 |
| --- | --- | --- |
| 后台构建 | dsh-nx `run-journal` + 输出文件 | Validate 是否 True、Commit 返回对象非空、Tag/Name、绑定列表、保存结果文件大小/mtime |
| 运行日志 | C# RuntimeBehavior 写绝对路径日志 | 每状态时间、Base 位置、Angle、Orientation、PC 位置、active、样芯 Position、COMPLETE/STOP |
| 真实画面 | 交互 NX + 仿真 + 截图/OCR/像素差 | 物体是否在目标处、是否还夹着、是否悬空、姿态是否正常；Stop 前后的差异 |

缺任何一层都会出假成功：例如测试 21 中日志说样芯 Position 在目标附近，但首版截图看不见，最后发现是转动公式错，后来改为 `R·c0+q` 才在绿带上看到约 9×8 px 的亮色样芯。

## 2. 后台 NX（dsh-nx / NXOpen journal）

```powershell
$node='C:\Users\PC\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe'
$cli='C:\Users\PC\.dsh\profiles\desktop\node_modules\dsh-nx\bin\dsh-nx.mjs'
$env:NX_HOME='D:\Program Files\Siemens\NX 2406'
& $node $cli run-journal .\_work\build_final.py --expect MY_BUILD_OK `
  --workdir .\_work\sigrun --timeout 300 --log .\_work\run\build.log 2>&1 | Select-Object -Last 4
```

- 输出里常见 `OK <秒>`；脚本必须先 print token，所有主要对象/验证结果写到 `_work\*_out.txt`。
- PowerShell 会因 stderr 显示 `NativeCommandError`；以 token/输出文件为准，但别忽略真实 traceback。
- 运行中的桌面 NX 与 journal 的后台 NX 是**两个进程**。后台保存测试副本不会刷新已打开的旧 GUI。
- `run-journal` 需要可用的 NX 许可/沙箱写权限；如果 `dsh-nx doctor` 报 `spawnSync ... EPERM` 或临时文件错误，先检查沙箱/权限，不要先怀疑模型。
- 保存需要 `part.Save(NXOpen.BasePart.SaveComponents.TrueValue, NXOpen.BasePart.CloseAfterSave.FalseValue)`；若先 OpenBaseDisplay 其他 part，Save 目标要明确。
- 脚本里不要依赖旧 Tag；跨保存 Tag 重编号。用 Name/对象引用，并写绑定日志。

## 3. 交互 NX 启动/加载/前台

- 打开测试副本：`& 'D:\Program Files\Siemens\NX 2406\UGII\ugs_router.exe' -ug "<完整路径>\五站建模.prt"`；有时 `-use_file_dir <dir>` 会报权限，直接传完整 part 路径最稳。等待 30–50 s；标题/加载完再操作，别连续点 Play。
- 常见弹窗“组件已部分加载”/“另一版本”：截图读其按钮中心再点 OK，然后等 15–30 s 到主窗口。
- 截图用全屏抓取（如 `$work\screen_cap.py` + `mss`/PIL），因为 CUA 的窗口坐标与屏幕坐标有偏移；但**屏幕分辨率、窗口最大化、NX 新开都会改变坐标**，不能跨会话硬编码。每轮先抓全屏并 OCR/裁剪，再决定点击坐标。
- 读取图像（尤其 CUA `read_image`）可能把 DSH 拉到前台；任何鼠标/键盘动作前先显式把 NX 提到前台。`WScript.Shell.AppActivate('NX - 机电概念设计')` 在本环境经常不够；枚举顶层窗口并 `ShowWindow(SW_RESTORE)` + `SetForegroundWindow` 最可靠（见 `_work\nx_focus.py`）。我们曾把点击落到 DSH，误以为 NX 无响应。
- 窗口最大化可用 `ShowWindow(hwnd, 3)`；注意它的逻辑/物理矩形受 DPI 影响。此前 1920×1080 的坐标在 2560×1600 下全部作废；例如“值”勾选框从约 `(426,270)` 变为 `(620,485)`。
- 其他应用（如 Bambu Studio）曾弹到前台挡住 NX；可最小化无关窗口，但只操作本项目自己的测试 NX，别误关用户窗口。结束测试可 `Stop-Process -Id <ugraf pid>`（只杀自己启动的）；更稳的是确认路径属于 `ws_v18test` 的进程。

## 4. Runtime Viewer（运行时察看器）

每个新开的 NX 里，查看器默认是空的（“未选定机电”）；模型里的信号不会自动出现在查看器。要手动添加：

1. 点左侧竖栏的“机电导航器”图标，展开树，滚到底部；信号一般在 `机电`/`信号` 分组下。
2. Runtime Viewer 是左侧竖栏另一个图标（量规/表盘样，旧截图约 x≈18；在 2560 窗口约 `(130,435)`，机电导航器约 `(130,380)`——每次以截图/OCR 为准）。
3. 找到 `开始运行`、`夹紧到位`、`到达传送带前` 行。
4. **左键单击行图标或类型列**，再**右键**：右键菜单里找“添加到察看器”。直接点中文文本容易进入原地重命名（出现细边框输入框）；此时 Esc 取消，点信号行左侧图标/空白列再右键。
5. 在菜单还打开时截图，OCR/裁剪后点“添加到察看器”行的中心。如果先 `read_image` 时间太长菜单可能失焦；可用脚本在同一次抓屏→OCR→点击流程里做（本机 `_work\menu_add_click.py` 思路）。
6. 添加后打开 Runtime Viewer；每加一个信号，看到的行可能按名称排序/在下方，以画面为准。

**查看器列与编辑**：

- 窄窗口只显示“图”等少数列；要拖住查看器**左边界**往右拉宽（鼠标移到边界会变成左右箭头，用 `GetCursorInfo` 判断而不是盲拖），直到出现“值”列，显示 `false`/`true`。
- 双击“值”单元格（旧布局约 x426→新布局 x646；双点必须在单元格/文字上）才会在 false↔true 切换；“图”列的勾只是绘图显示，不是值。**不要点击“图”的复选框还期待开始运行变 true。**
- 通过 `开始运行` 值从 false→true 启动流程；用一次仿真看 TICK 日志 `state=1 start=True` 才确认真的门控生效。
- 交付模型必须让 `开始运行` 默认 false（Build 时 `BoolValueExp.SetFormula('false')` + Validate）。测试时可临时默认 true 绕过查看器操作，但复验/交付必须恢复 false，并另跑一次从 false 点击→true 的完整运行。

## 5. 仿真按钮、等待与 Stop

- 顶部功能区切到“主页/装配”的仿真组，播放（Play）和停止（Stop）才明显可用；在 1920 窗口常规位置约 `(365,75)`/`(402,75)`，在最大化 2560 的 Home ribbon 约 `(517,173)`/`(578,172)`。坐标以当前截图为准，不同 NX 页面（首页/工具/曲线）按钮位置会变。
- 第一次点播放后，启动+仿真初始化可能延迟十几秒到半分钟；判定开始成功看日志文件是否出现 `START`/新的 `Start` 调用，**不要因为暂时无反应反复点**。反复点可能开始/停止交替，日志会出现第二个 `STATE0`/中断。
- 等日志 `COMPLETE`（或明确的稳定 state20）再抓最终截图；期间不要移动/改窗口大小。
- `Stop` 会清运行时状态并把信号复位、样芯回到初始位（本例）。**完成态截图一定在 Stop 前拍**；Stop 后再截一张用于差分/复位验证。
- 日志文件用追加还是重写在每次测试时只用一份新路径；例如 test21 用 `_work\s2_test21_log.txt`。若旧日志还在，Play 后看 `LastWriteTime` 和总行数，而非文件是否存在。

## 6. 截图/像素差：小物体不是“看见好像有”

1. 用同一机位、同一窗口大小、同一视角，在做到目标状态后截图（例如 `s2_t21_final.png`）。
2. 保持仿真，点 Stop，再截一张（`s2_t21_stopped.png`）；不要改变视角。
3. 用 PIL 比较两张图的同一区域，统计变化像素、bbox、亮色像素（样芯在绿带上是近白 `#fdfdfd`，背景皮带是绿色）。
4. 本例最终样芯在 2560 图中仅约 `(868..876, 495..502)`，9×8 像素、约 40 个像素差分；所以必须 crop 放大 + diff，不能靠缩略图。
5. 差分不限于目标区域：如果亮斑在别处，可能是样芯没跟对；若 Stop 后目标区消失而原工位出现，则可能是复位。
6. 对“朝向/是否下沉”不能只凭一张透视图的“看起来直立”。至少检查：每 tick 的 `m_Base.Position.z` 恒定；`m_Base.Orientation` 完整 3×3 与初始的 `Rz(θ)·R0` 一致；`m_Turn.Angle` 实际值；必要时取俯视/侧视图。

## 7. 常见假象与排查顺序

| 症状 | 优先怀疑 |
| --- | --- |
| Play 没反应 | NX 不在前台/点击错功能区/首次启动慢/信号值没真变 true |
| 仿真立刻停或反复回 state0 | 多次点 Play/Stop；看到两个 START；Stop 复位 |
| 机器人不动 | 多个地面滑轨/PC 同时 Active；限位单位 mm 误填 m；旧路径 Active；速度方向被约束投影为 0 |
| 到目标前停住几 mm | PositionControl 被停用又启用后坐标归零 / 滑块限位 0..正；给对称行程或别关 |
| 转向时先下沉 | 关旧导向和开铰链之间插了等待；应在同一 tick 切换 |
| 转向后底座画弧跑偏 | 在远端开铰链；锚点还在原位，先把底座送回原位 |
| 样芯日志到了但画面没有 | 刚体旋转公式：应为 `P=R·c0+q`，不是 `c_rot−c0`；或 `m_Released` 后又被更新；或其实被遮挡/太小没做像素差 |
| 刚体被拖走/下沉 | 把整个姿态直接赋值（`Orientation=...`）会让物理求解器发散；用铰链角速度和反馈，或保持支承 |
| 原件加载缺件 | top 引用了测试名/绝对错误路径；重开 true 原件并查 ComponentAssembly |
| OCR 乱码 | 全屏截图后用 1920/2560 对应字体尺寸；窄查看器/小字先 crop 放大 3–4×；不要只按 OCR 不确定坐标点 |

## 8. 收尾清单

- [ ] 测试副本全套通过：默认 false→点击 true→完整状态链→COMPLETE；截图/差分/日志三者一致。
- [ ] 原件备份；部署覆盖；重新启动**原件**确认加载无缺失、标题正常。
- [ ] 保留 `交付_第二阶段_运行日志.txt`、构建脚本、最终源码、最终/停止/对比截图、备份。
- [ ] 报告中说明“哪些是测试副本、哪些已覆盖原件”，不省略失败路线和局限（如样芯松开后是否靠重力/是否悬空）。
