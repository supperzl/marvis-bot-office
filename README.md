# Marvis Bot Office

一个轻量、本地优先的 Orca 右侧栏 Canvas 办公室。它把真实 Bot、Worker 与 `Needs you` 事项放进可点击的 Marvis 办公平面图：点红色气泡可看完整上下文、选择推荐答复或直接回车发送；没有 CDN、网络请求或构建框架。

![Wide office](assets/screenshot-wide.png)

![Sidebar office](assets/screenshot-sidebar.png)

## Features / 功能

- 读取本机 Orca Bot、工作区和 Needs-you 项；决策回复走原生 item 路由。
- 原生 JavaScript + Canvas 2D，随 Orca 深浅色与暖纸主题变量自适应；使用本地捆绑的 Orca 官方 agent/model 图标（无 CDN）。
- 决策室、茶水健身厅、吸烟室、洗手间与自适应开放办公区；Bot 可在门洞图上按 95 px/s 正交移动。
- 本地 Owner 预设形象；可选本地图片路径只由插件设置读取，不上传。
- P0 决策、P1 工作、P2 完成待机、P3 闲置摸鱼的状态和独占休闲槽位。

## Install / 安装

```sh
orca plugin install supperzl/marvis-bot-office
```

安装后在 **Marvis Office: Open** 命令或状态栏项目打开。首次运行代码型插件时，请在 Orca 显示的能力确认卡中启用。

## Local development / 本地开发

```sh
orca plugin dev load .
node --test test/office.test.mjs
```

## Settings / 设置

| Setting | Default | Meaning |
| --- | --- | --- |
| `refreshIntervalSeconds` | `25` | Fallback local refresh, 8–120 seconds |
| `idleSlackDelayMinutes` | `2` | Idle time before a Bot may slack, 0–30 minutes |
| `enableIdleSlacking` | `true` | Enable leisure movement |
| `ownerAvatarMode` | `preset:marvis` | Ten built-in Owner chair modes |
| `ownerAvatarPath` | empty | Optional local image path, never uploaded |
| `language` | `auto` | `auto`, `zh`, or `en` |

## Credits and disclaimer / 致谢与说明

Data/Worker and native decision-routing ideas are adapted from [TornadoDai/orca-bot-office](https://github.com/TornadoDai/orca-bot-office), MIT. The Marvis-style 2D presentation and sprite build reference [winterBI/marvis-office](https://github.com/winterBI/marvis-office). Related art belongs to its rights holders and is included for educational/personal use; this project is unaffiliated with those projects or their rights holders.

This plugin reads only local Orca data. It does not call external services, upload avatars, offer a Talent Market, or include usage/token dashboards.
