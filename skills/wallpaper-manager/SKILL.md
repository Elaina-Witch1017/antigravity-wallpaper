---
name: wallpaper-manager
description: 管理 Antigravity 界面自定义壁纸（打开「Antigravity 壁纸工坊」侧栏面板直连 Wallpaper Engine 动态视频/场景壁纸库、上传/切换本地壁纸、微调透明度与模糊度，或一键恢复默认纯净界面）。当用户想换壁纸、调用 Wallpaper Engine 壁纸、上传背景图、调整壁纸透明度或恢复默认界面时使用。
---

# Antigravity 壁纸工坊（Wallpaper Manager）

本插件通过内置侧边栏面板（`antigravity-wallpaper/wallpaper_studio`）以无损叠加层方式为 Antigravity 窗口添加自定义壁纸（支持本地图片与 Steam Wallpaper Engine 动态视频/Scene 场景壁纸），无需修改任何客户端文件。

## 快速引导

1. **打开侧栏面板（推荐）**：
   直接向用户提供一个可点击的侧栏链接，让用户直接选用 Wallpaper Engine 壁纸、同步桌面当前壁纸、上传本地图片，并实时微调或恢复默认界面：
   - `[打开壁纸工坊](sidecar://antigravity-wallpaper/wallpaper_studio/)`

2. **用户数据与配置文件位置**：
   - 设置文件：`~/.gemini/config/antigravity-wallpaper/settings.json`
   - 已上传壁纸画廊：`~/.gemini/config/antigravity-wallpaper/wallpapers/`
   - Wallpaper Engine 场景解包缓存：`~/.gemini/config/antigravity-wallpaper/we-cache/`（默认 200 MB LRU 自动淘汰，支持面板内一键「清理缓存」）

3. **通过配置快速恢复默认界面**：
   如果用户在对话中要求直接恢复默认界面，可将 `~/.gemini/config/antigravity-wallpaper/settings.json` 中的 `"enabled"` 设为 `false`（不会删除画廊中已上传的壁纸），或引导用户点击面板顶部的 **「恢复默认界面」** 按钮。
