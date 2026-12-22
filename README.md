# @ra2remake/map-editor

不依赖浏览器和文件系统的地图编辑器 View 模型。依赖 `@ra2remake/view` 和 `@ra2remake/engine`。在工作区根目录运行 `npm run build`，启动后从主菜单打开「地图编辑器」，也可访问 `/map-editor`。

## 操作

- 「打开」按名称、地图包或用户地图库查找。用户地图可在列表中确认删除，MOD 原图不可删除。编辑器默认展示双人河谷，点「新建」可选空白平地。
- 左键单击使用笔刷，拖动框选后松开，填充矩形内的有效格。一次框选只占一次撤销。右键或中键平移，滚轮缩放。右侧支持输入格坐标定位、放置，点击小地图跳转。
- 可在本地地表贴图和通行类型图之间切换。缺少对应资源时使用通行图。画布把各高度投影到同一网格，格子检查器显示海拔。贴图模式放大后会显示实际建筑，远景和缺图时使用颜色标记。
- 打开「物件库」，按类型、名称或 ID 筛选，选择后点击地图放置。切回「选取」，点物件在右侧逐个编辑或删除，也可双击打开简单编辑。复杂内容使用「编辑 JSON」或「源数据」。
- 放置单位时选中立方或出生点编号。出生点在界面从 1 开始，逻辑文件中 `slot` 从 0 开始。选取后在右侧删除任意出生点，确认后剩余位置重新编号。
- 「地图设置 → 开局人数与席位限制」可以指定人数上下限、禁用外部 BOT，并逐个席位固定国家 ID、颜色、队伍或出生位置。留空允许玩家自行选择。将上下限设成同一个数即可固定人数。限制外部 BOT 时，「BOT 逻辑」中保存到地图内的策略仍可用。没有可用 BOT 且至少需要两人时，请开联机房间。
- 地图设置可更换气候、时间、大小、模式和局部规则。气候切换按通行类型重新选择图块。若将裁掉出生点，会先询问。确认后只保留范围内的出生点，原属已移除玩家的单位转为中立。保存前至少要有一个出生点。
- 「倍数扩大」分别输入宽、高的正整数倍数，设为 1 可保持该方向不变。点「应用倍数扩大」会使用上方表单的尺寸。新尺寸单边至多 400，宽高之和小于 512。
- 单位、规则、资源、事件和 BOT 的局部定义随地图保存。在地图上用「触发区」标记格子，再选择触发器的「进入区域」。区域 ID 对应同名格子。地图载入时根据已启用的 MOD 解析局部定义。
- Ctrl+S 保存。用户地图可覆盖或另存为新地图，列表显示上次修改时间。新地图及 MOD 地图只保存到导入器使用的用户目录 `library/maps` 和 `library/display/maps`。保存前会按满员出生点编译并运行一帧。原地图包始终保留。

## 席位数据格式

项目文件的 `map.field.lobby` 对应发布后逻辑文件和地图索引的 `lobby`。例如，四个出生点的地图可以允许两到三名玩家，并将第三席固定为法国、第四个出生点、第六种颜色、第八队。

```json
{
  "minPlayers": 2,
  "maxPlayers": 3,
  "disableBots": true,
  "seats": [{}, {}, { "country": "french", "position": 4, "color": 6, "team": 8 }]
}
```

人数范围为 1 到出生点数，最多 16。颜色为 1 到 16，出生点从 1 开始，两者各自不能重复。队伍为 1 到 8，0 表示独立。席位编号与出生点编号相互独立。开局时只计算实际参战者，旁观者和空席不计入人数。地图自带的 BOT 放在 `pack.definitions.controllers` 中。

导入 `.map`、`.mpr` 或 `.yrm` 时，可选用以下扩展段。将人数上下限改为单项 `Players=3` 即固定三人。原有 `[Basic]` 的出生点上限不会强制满员。

```ini
[RTSLobby]
MinPlayers=2
MaxPlayers=3
DisableBots=yes

[RTSSeat3]
Country=french
Position=4
Color=6
Team=8

[RTSBot:guardian]
Label=Guardian
Mode=defend
Cadence=30
Produce=yes
```

`Mode` 支持 `attack`、`defend`、`scout` 和 `hold`。此例仅允许使用地图的 Guardian 策略。联机时，所有客户端和对战服务器都需安装同一份地图。

## 在其他前端使用

```js
import * as map from '@ra2remake/map-editor/index.js'
import { History } from '@ra2remake/view/apps/editor.js'

const history = new History(map.create(64, 64, 'temperate'))
history.change(doc => map.resize(doc, 72, 72))
map.validate(history.doc)
const thumbnail = map.preview(history.doc.map)
```

`project` 与 `locate` 在游戏格与菱形图坐标之间转换。显示端自行选择缩放比例。用 `clippedStarts(doc, w, h)` 预览被裁掉的编号，用户确认后调用 `resize(doc, w, h, true)`。用 `expand(doc, sx, sy, reference)` 进行倍数扩大。传入合并后的规则可避免复制的围墙与建筑地基重叠。用 `objectChoices` 获取可放置的物件，用 `placedAt` 枚举选中位置的物件，再调用 `properties`、`updateItem` 或 `deleteItem`。每次修改后重新获取物件索引。地图的 `field` 为游戏逻辑，`landscape` 为显示数据，`pack` 为地图限定的扩展。读写、授权和图集由宿主提供，模型不解析外部路径。
