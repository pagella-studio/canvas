# 更新日志

## [未发布]

## [1.1.0] - 2026-12-29

### 界面

- 小地图 `<canvas>` 改由 `api.theme.getToken`（含 `getComputedStyle` 回退）读取 `--text-muted` 与 `--pagella-accent` 并订阅 `theme:change` 重绘；回退色值对齐 Pagella 最新默认中性配色。
- 为画布右键菜单和选中工具栏的操作项增加间距。
- 画布底色、选中状态、小地图和工具栏使用 Pagella 的配色和圆角。
