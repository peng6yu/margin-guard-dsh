# vendor/

`vendor/dsh/` 是未修改的 dsh 运行时复制品（约 1.4 GB），不提交到 Git。

获取方式见 `scripts/fetch-dsh.sh`。本仓库的裁剪和品牌改动都在**运行时之外**
完成：

- 组合裁剪：`profile/cordis.patch.yml`
- 浏览器内品牌：`plugin/brand/`
- 静态壳资源：`scripts/patch-web.mjs` + `web-overrides/`
- 预设内的插件工具行：`scripts/patch-vendor.mjs`
- 用户可见文案：`scripts/patch-copy.mjs`

重新复制 `vendor/dsh` 后，重跑 `npm run bootstrap` 即可恢复全部改动。
