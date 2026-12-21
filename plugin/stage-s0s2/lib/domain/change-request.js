/**
 * 变更请求（CR）的判据：这次改动到底在不在"用户批准过的范围"里。
 *
 * 为什么要单独一层纯函数：CR 从"记录"改成"闸门"以后，`store.js` 里有两处
 * 必须用同一套判据——写入时挡越界（`patchDraft`），生成新版本时查覆盖
 * （`lockDraft`）。判据写在两处就会漂移：一处放行的路径，另一处会判违规，
 * 最后没人说得清"批准的到底是什么"。所以判据只写在这里，store 只负责调用。
 *
 * 这一层刻意不碰 fs、不碰 store 状态：`node --test` 里直接 import 就能跑，
 * 不用先造一个工作区、锁一次、解一次才能验证。
 *
 * 点分路径的约定（与 `schema.setPath` / `patch.js` / `layout.js` 一致）：
 *   - 层级用 `.` 分隔；
 *   - 数组下标是数字段，`architecture.0.parts` 落在 `architecture.0` 之内；
 *   - 段名不做转义——字段名本来就不许带 `.`。
 */

/** 把一条点分路径拆成段；非字符串、空串、空段一律丢掉。 */
function segmentsOf(path) {
  if (typeof path !== 'string') return []
  return path.split('.').map(segment => segment.trim()).filter(Boolean)
}

/**
 * `path` 是否落在 `scope` 之内：等于某一项，或者是某一项的后代。
 *
 * 逐段比较而不是字符串前缀比较——`architecture.1` 不是 `architecture.10`
 * 的祖先，`parts` 也不是 `parts_extra` 的祖先。字符串前缀会把这两件事判反。
 *
 * `scope` 为空或缺失一律返回 false：**没有批准范围就是什么都没批准**，
 * 这是闸门而不是白名单的默认值。
 *
 * @param {string} path 要检查的点分路径，如 `architecture.0.parts`
 * @param {string[]} scope CR 里批准的范围，如 `['architecture.0', 'constraints.board']`
 * @returns {boolean}
 */
export function pathWithinScope(path, scope) {
  const target = segmentsOf(path)
  if (target.length === 0) return false
  if (!Array.isArray(scope) || scope.length === 0) return false
  for (const entry of scope) {
    const allowed = segmentsOf(entry)
    if (allowed.length === 0) continue
    if (allowed.length > target.length) continue
    if (allowed.every((segment, index) => segment === target[index])) return true
  }
  return false
}

function isContainer(value) {
  return value !== null && typeof value === 'object'
}

function walkDiff(left, right, path, out) {
  if (Object.is(left, right)) return
  // 两边同是对象或同是数组才继续往下走；否则是"整块被换掉"。
  const sameShape = isContainer(left) && isContainer(right)
    && Array.isArray(left) === Array.isArray(right)
  if (!sameShape) {
    // 标量变了，或者对象/数组/标量之间整体替换：只报这一条，不再往里走。
    // 往里走会报出一串"父节点已经从 A 换成 B"的噪音，审查时反而看不出改了什么。
    out.push(path || '*')
    return
  }
  const keys = new Set([...Object.keys(left), ...Object.keys(right)])
  for (const key of keys) {
    walkDiff(left[key], right[key], path ? `${path}.${key}` : key, out)
  }
}

/**
 * 两份 JSON 之间变化的叶子路径。
 *
 * 返回点分路径，数组下标是数字段（`architecture.0.reason`）。未变的子树整段
 * 跳过——生成新版本时要比的是"这一轮到底改了几处"，不是把整份 spec 摊开。
 *
 * 删掉的键、新增的键都算变化：`{a:1}` → `{}` 报 `a`，`{}` → `{a:1}` 也报 `a`。
 * 两侧都是对象/数组时逐层比较；一边是容器一边不是（整体替换）时只报容器路径。
 *
 * 顺序跟着键的遍历顺序走，同一份输入永远得到同一份输出。
 *
 * @param {unknown} before 改动前（通常是已锁版本）
 * @param {unknown} after  改动后（通常是当前草案）
 * @returns {string[]}
 */
export function changedPaths(before, after) {
  const out = []
  walkDiff(before, after, '', out)
  return out
}
