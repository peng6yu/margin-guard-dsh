# 任务：把已锁定的 4 层电源管理板从 S4 出图跑到 S6 六道闸门

工作区里 board/spec/v6.json 已由用户锁定（sha256:f5500bf0fe34a9b1）。当前只有锁定方案与历史记录，没有工程文件、布线结果和闸门报告。请用 MarginGuard 工具完成下面四步，直到六道闸门全过：

1. mg_build_project：把锁定方案生成嘉立创EDA工程（原理图 + PCB 摆放）。
2. mg_check_project：跑 S4 十项检查（A1–A10），必须 10/10 通过。
3. mg_route_board：完成多层布线（0 未布通、DRC 0 违例），它会同时导出制版文件。
4. mg_gates：跑 S6 六道闸门，board/checks/s6-report.json 的 ok 必须为 true。

规则：
- 不要修改 board/spec/ 下任何文件，也不要 mg_request_lock / mg_spec_patch / mg_change_request——方案已锁定，只读。
- 不要手写 board/project、board/route、board/checks 下的文件；这些只能由工具生成。
- 每步先看工具返回：ok:false 时按返回的原因/next 处理后重试（例如先 mg_check_project 再 mg_gates）。
- 完成后用两三句话汇报：S4 检查结果、布线结果（布通/未布通/DRC）、六道闸门各道结论。
