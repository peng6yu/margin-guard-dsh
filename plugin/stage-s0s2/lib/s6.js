// Thin wrapper: S6 六道闸门引擎与 S7 自证位于 plugin/stage-s6/lib/；此处仅做转发，避免调用方路径分叉。
export { runGates, selectSpec, GatesError, default } from '../../stage-s6/lib/index.js'
export { runSelfprove, SelfproveError } from '../../stage-s6/lib/selfprove.js'
