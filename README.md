# RankStitch · 顺序合并工作台

**Merge two reordered lists against their shared original.** RankStitch makes conflicting order constraints visible, lets you decide just the tangled groups, and exports the relationships you overruled.

当产品经理和开发分别调整同一个迭代清单时，照搬任意一版都会丢掉另一人的修改。RankStitch 逐对比较条目，把彼此独立的修改自动合并。遇到无法同时满足的先后要求，会给出一个由三条关系组成的循环，并标明每条关系来自哪一版。

**TypeScript · 浏览器本地运行 · 无服务端 · MIT**

## 运行与演示

需要 Node.js 20+ 和 npm。在仓库根目录执行：

```sh
npm ci
npm test
```

双击 `dist/index.html` 即可使用。构建会把样式和程序打包进这个单文件，运行时无需联网。只想构建可用 `npm run build`。`npm run check` 仅做类型检查。

1. 默认示例中，A 把「快捷搜索」移到「离线草稿」前，B 把「批量导出」移到「快捷搜索」前。两人都保留了「离线草稿」先于「批量导出」的要求。
2. 在冲突卡片上选择「采用方案 A」。留意组外的「变更记录」依旧排在「权限面板」前，这来自 B 的另一处修改。
3. 打开「检查全部先后关系」，勾选「只看未采纳」。导出的 JSON 会保留这些取舍。
4. 切换到「展览动线」体验两组独立冲突。可以手动调整、逐组裁决、撤销或重做，也可用 Alt + 方向键调整输入。

```mermaid
flowchart LR
    A["离线草稿"] -->|基准| B["批量导出"]
    B -->|方案 B| C["快捷搜索"]
    C -->|方案 A| A
```

## 导入自己的清单

「导入清单」支持逐行粘贴，或读取以下结构的 UTF-8 JSON。可直接试用 [示例文件](example.json)。选择文件后点击「应用并比较」。

```json
{
  "base": ["草稿", "搜索", "导出", "权限", "日志"],
  "left": ["搜索", "草稿", "导出", "权限", "日志"],
  "right": ["草稿", "导出", "搜索", "日志", "权限"]
}
```

- 每列必须包含同一组 1 至 80 个唯一名称，每项最多 72 个 Unicode 码点。名称去除首尾空白后按 NFC 归一化，区分大小写。导入文件最大 1 MB。
- **固定成员集合**是有意的边界。名称即身份。新增、删除、重命名需要先由使用者处理，缺项、重复项会提示修正。
- 未裁决时可以保存进度，虚线预览采用组内基准顺序。完成后可复制逐行清单或导出结果。两种 JSON 都能重新导入，结果会根据输入和决议重新计算。
- 页面不持久化输入。清单与决议只在当前页面内存中，导出文件包含原始内容。请在关闭页面之前保存进度。

## 为什么只需展示三条边

[merge.ts](merge.ts) 实现无界面依赖的核心。对每一对条目，如果任一方反转基准顺序，就使用反转后的方向。若两人都反转，则方向必然一致。每对恰有一条有向边，构成竞赛图。边上记录 `base`、`left`、`right` 或 `both`。

- 用 Tarjan 算法划分强连通分量。任意两个分量之间的边方向必须一致，否则两个分量可互达。缩点后各组顺序唯一，人工选择只影响组内。
- 非平凡分量中固定一个点 V。将其余点分为 V 指向的集合 X 和指向 V 的集合 Y。强连通性保证存在 X 到 Y 的边，否则 V 无法到达 Y。因此可以找到 V → X → Y → V 的三角形。这是最短的矛盾证据。更大的分量可能存在多个这样的环。
- 决议绑定三份组内顺序。拖动输入会使相关的旧决议失效，不影响其余组。最终按选定顺序扫描组内条目对，把所有反向边写进 `overridden`。不会自动宣称这个决议具有最少改动。
- 建图、分量分解和搜索证据的总体时间与空间为 O(n²)。80 项对应 3,160 对关系，明细表支持按条目筛选。

## Tests and files

`merge.test.mjs` exhaustively checks all 14,400 pairs of permutations on five items against a separate inversion-mask oracle. It also verifies triangle witnesses, cross-group ordering, decision invalidation, exact loss reports, Unicode inputs, JSON round trips and the self-contained build.

| File | Role |
| --- | --- |
| [merge.ts](merge.ts) | Typed merge engine, validation, decisions and receipts |
| [app.ts](app.ts) | Undo history, drag and keyboard controls, import and export |
| [template.html](template.html) · [style.css](style.css) | Responsive interface and native dialogs |
| [build.mjs](build.mjs) | Bundles the offline file with esbuild |

Contributions are welcome. Include a small pair of revisions and a regression test when proposing a change to the merge rules.

[MIT License](LICENSE)
