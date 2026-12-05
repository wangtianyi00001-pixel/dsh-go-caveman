/**
 * 确定性折叠：不调模型，只看行。
 *
 * 目标不是「把输出变小」这么简单——是把**模型不需要的行**去掉，同时保住三类东西：
 *   1) 开头（命令/请求的上下文）
 *   2) 结尾（结果/退出状态）
 *   3) 错误行（散落在中间的那几条，往往才是答案）
 *
 * 原文不丢：调用方先把整段存到磁盘，再把 id 交给这里，模型可以用
 * caveman_restore 按需取回。
 */

export const DEFAULTS = Object.freeze({
  /** 低于这个字符数不折：小结果折了反而亏。 */
  thresholdChars: 2400,
  /** 保留开头多少行。 */
  headLines: 28,
  /** 保留结尾多少行。 */
  tailLines: 12,
  /** 中间最多保留多少条错误行。 */
  maxKeptErrorLines: 24,
  /** 单次 restore 最多返回多少字符。 */
  maxRestoreChars: 40_000,
})

/** 这些工具的输出不折：模型明确要看全文，或者折叠会破坏结构。 */
const SKIP_TOOLS = new Set(['read', 'caveman_restore', 'present', 'write', 'edit', 'apply_patch', 'applyPatch'])

const ERROR_RE = /(error|exception|failed|failure|fatal|panic|traceback|denied|refused|timed? ?out|not found|✗|错误|失败|异常|拒绝|超时)/i

/** 折叠标记：也用来避免对同一段结果重复折叠。 */
export const FOLD_MARK = 'caveman 折叠'

export function isFoldableTool(name) {
  return !SKIP_TOOLS.has(String(name ?? ''))
}

export function shouldFoldText(text, options = {}) {
  const cfg = { ...DEFAULTS, ...options }
  if (typeof text !== 'string' || text.length <= cfg.thresholdChars) return false
  if (text.includes(FOLD_MARK)) return false
  return true
}

function fmtCount(n) {
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}m`
  if (n >= 1e4) return `${(n / 1e3).toFixed(1)}k`
  return String(n)
}

/**
 * 折叠一段文本。
 * @returns {{ text: string, folded: boolean, removedLines: number, removedChars: number, keptErrorLines: number }}
 */
export function foldText(text, id, options = {}) {
  const cfg = { ...DEFAULTS, ...options }
  if (!shouldFoldText(text, cfg)) {
    return { text, folded: false, removedLines: 0, removedChars: 0, keptErrorLines: 0 }
  }
  const lines = text.split('\n')
  const head = lines.slice(0, cfg.headLines)
  const tail = lines.slice(Math.max(cfg.headLines, lines.length - cfg.tailLines))
  const middle = lines.slice(cfg.headLines, Math.max(cfg.headLines, lines.length - cfg.tailLines))

  const errors = []
  for (const line of middle) {
    if (errors.length >= cfg.maxKeptErrorLines) break
    if (ERROR_RE.test(line)) errors.push(line.trimEnd())
  }

  const kept = [...head, ...errors, ...tail]
  const keptChars = kept.join('\n').length
  const removedChars = Math.max(0, text.length - keptChars)
  const removedLines = Math.max(0, lines.length - head.length - tail.length - errors.length)
  const marker = `…[${FOLD_MARK} ${removedLines} 行 / ${fmtCount(removedChars)} 字符；原文：caveman_restore("${id}")]…`

  const body = errors.length
    ? `${head.join('\n')}\n${marker}\n\n…… 中间的错误行（保留了 ${errors.length} 条）……\n${errors.join('\n')}\n……\n${tail.join('\n')}`
    : `${head.join('\n')}\n${marker}\n${tail.join('\n')}`

  return {
    text: body,
    folded: true,
    removedLines,
    removedChars,
    keptErrorLines: errors.length,
  }
}

/** restore 时的切片；offset/limit 按字符算，超上限就截断并说明。 */
export function sliceRestore(text, { offset = 0, limit = DEFAULTS.maxRestoreChars } = {}) {
  const start = Number.isFinite(offset) && offset > 0 ? Math.floor(offset) : 0
  const max = Math.min(
    DEFAULTS.maxRestoreChars,
    Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : DEFAULTS.maxRestoreChars,
  )
  const slice = text.slice(start, start + max)
  const more = start + max < text.length
  return {
    text: more ? `${slice}\n…（还有 ${text.length - start - max} 字符；用 offset=${start + max} 继续）` : slice,
    total: text.length,
    offset: start,
    truncated: more,
  }
}
