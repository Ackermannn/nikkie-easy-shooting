# RAPI // 火线

一个零依赖的浏览器固定阵地射击（stationary shooter）小游戏：Canvas 2D 渲染、纯原生 JS，没有构建步骤，也不需要任何第三方库。

- 主角立绘 + 呼吸/后坐/换弹动画
- 波次刷怪、命中率统计、历史最高分（localStorage）
- 弹匣 30 发，击杀敌人有 10% 概率掉落血包，射中血包回复 20% 最大生命
- 换弹、暂停、音效开关、命中反馈与受伤红屏

## 玩法

| 操作 | 说明 |
| --- | --- |
| 鼠标左键 | 开火 |
| 拖动鼠标 | 瞄准 |
| `R` | 换弹 |
| `ESC` | 暂停 |

## 本地运行

直接双击 `index.html` 即可开玩；也可以起一个本地静态服务器：

```bash
node serve.js          # 默认 http://localhost:3000
PORT=8080 node serve.js
```

## 在线试玩

开启 GitHub Pages 后访问：<https://ackermannn.github.io/nikkie-easy-shooting/>

## 目录结构

```
index.html      页面与 DOM 结构
style.css       HUD / 菜单 / 立绘样式
game.js         游戏逻辑（状态机、刷怪、射击、音效）
serve.js        可选的零依赖本地静态服务器
assets/         立绘贴图
```

## 说明

立绘素材仅用于个人练习与演示，版权归原作品所有。
