# bench_t1_pwr_mgmt_4l — 多厂商横评夹具

`bench/run.mjs --case tests/cases/bench_t1_pwr_mgmt_4l` 用的固定案例工作区。

- 来源：`tests/cases/t1_pwr_mgmt_4l` 的锁定方案 v6（sha256:f5500bf0fe34a9b1），保留 board/spec 全部版本、board/draft、board/change-requests、board/doc 与 .marginguard 事件链；
- 去掉 S4/S5/S6 的输出（board/project、board/route、board/checks、.selfprove-before），所以每家模型都必须自己用工具把工程、布线、闸门报告重新跑出来，不能靠夹具里的旧结果蒙混；
- 任务提示见 TASK.md；判定见 bench/README.md（exit 0 + s6-report.json ok===true + 存在网表文件）。
