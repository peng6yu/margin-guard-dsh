// Thin wrapper: S6 六道闸门引擎位于 plugin/stage-s6/lib/index.js；此处仅做转发，避免调用方路径分叉。
export { runGates, selectSpec, GatesError, default } from '../../stage-s6/lib/index.js'
