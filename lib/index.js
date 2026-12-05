/**
 * dsh-caveman：让 agent「说少、读少」。
 *
 * 两块石头：
 *   说少 —— 往系统提示里加一段表达规则（先结论、代码原样、否定词不省）。
 *   读少 —— 在工具结果进上下文前折叠：保开头、保结尾、捞中间的错误行，
 *           原文落盘，模型用 caveman_restore 按需取回。
 *
 * 所有折叠都是确定性的行级操作，不调模型；失败一律放行原文，绝不把工具调用弄挂。
 */
import { DEFAULTS, foldText, isFoldableTool, shouldFoldText, sliceRestore } from './fold.js'
import { loadOriginal, newId, saveOriginal } from './store.js'

export const name = 'dsh-caveman'

export const inject = ['tools', 'systemPrompt']

export const VOICE = `# 表达风格：能省就省，但不丢信息
- 先给结论，再给理由。不要寒暄，不要复述我的问题。
- 一句话一个意思；能用短句就不用长句。
- 代码、命令、路径、报错原文一字不改地引用。
- 数字、单位、否定词（不 / 没 / 不要 / 只）绝不省。
- 安全警告、不可逆操作、我明显困惑时，用完整句子说清楚，之后恢复简短。
- 如果简写反而更长，就用正常写法。`

const DEFAULT_CONFIG = {
  voice: true,
  fold: true,
  thresholdChars: DEFAULTS.thresholdChars,
  headLines: DEFAULTS.headLines,
  tailLines: DEFAULTS.tailLines,
  maxKeptErrorLines: DEFAULTS.maxKeptErrorLines,
}

function fmtCount(n) {
  const v = Number(n) || 0
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)}m`
  if (v >= 1e4) return `${(v / 1e3).toFixed(1)}k`
  return String(Math.round(v))
}

export function apply(ctx, config = {}) {
  const cfg = { ...DEFAULT_CONFIG, ...(config && typeof config === 'object' ? config : {}) }
  const stats = new Map()

  // 折叠发生在 exec.agent 上，面板拿到的是 scope.sessionId；
  // agent.id 与 session.id 不是一个东西，统计键必须统一用会话 id，否则永远显示 0。
  const statsKeyOf = (exec) => String(exec?.agent?.session?.id ?? exec?.agent?.id ?? '(global)')
  const statsOf = (sessionId) => {
    const key = String(sessionId ?? '(global)')
    let s = stats.get(key)
    if (!s) {
      s = { folds: 0, charsIn: 0, charsOut: 0, restores: 0, recent: [] }
      stats.set(key, s)
    }
    return s
  }

  const systemPrompt = ctx.systemPrompt ?? (typeof ctx.get === 'function' ? ctx.get('systemPrompt') : undefined)

  if (cfg.voice) {
    try {
      systemPrompt?.section?.({ name: 'caveman-voice', order: 70, text: VOICE })
    } catch {
      /* 老宿主没有 systemPrompt：说少这块跳过，读少照常 */
    }
  }

  if (cfg.fold && typeof ctx.on === 'function') {
    ctx.on('tools/post-execute', async (exec, result, next) => {
      const decision = await next()
      try {
        if (decision.kind !== 'accept' || Object.hasOwn(decision, 'value')) return decision
        if (!isFoldableTool(exec?.name)) return decision
        // 默认决策是 { kind:'accept' }，正文在 result.content 上；别的监听器也可能已经换过
        const content = decision.content ?? result?.content
        // 找到最长的一段文本；其它块（图片、结构化块）原样保留
        let target = -1
        let longest = 0
        content.forEach((block, index) => {
          if (block?.type === 'text' && typeof block.text === 'string' && block.text.length > longest) {
            longest = block.text.length
            target = index
          }
        })
        if (target < 0 || !shouldFoldText(content[target].text, cfg)) return decision

        const original = content[target].text
        const id = newId()
        await saveOriginal(id, original)
        const folded = foldText(original, id, cfg)
        if (!folded.folded) return decision

        const replaced = content.slice()
        replaced[target] = { ...content[target], text: folded.text }
        const s = statsOf(statsKeyOf(exec))
        s.folds += 1
        s.charsIn += original.length
        s.charsOut += folded.text.length
        s.recent.unshift({ id, tool: String(exec?.name ?? 'tool'), before: original.length, after: folded.text.length, at: Date.now() })
        if (s.recent.length > 10) s.recent.length = 10
        return { ...decision, content: replaced }
      } catch {
        // 折叠是优化，不是功能依赖：出错就放行原文
        return decision
      }
    })
  }

  ctx.tools.register({
    name: 'caveman_restore',
    description:
      '取回一段被 caveman 折叠掉的工具输出原文。工具结果里出现 caveman_restore("id") 时，用这个 id 调它；默认一次最多返回 4 万字符，可用 offset 继续往后读。',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '折叠标记里的 id。' },
        offset: { type: 'integer', minimum: 0, description: '从第几个字符开始读，默认 0。' },
        limit: { type: 'integer', minimum: 200, maximum: 40000, description: '这次最多返回多少字符，默认 40000。' },
      },
      required: ['id'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: { text: { type: 'string' } },
        required: ['text'],
        additionalProperties: false,
      },
      render(_args, value) {
        return [{ type: 'text', text: typeof value?.text === 'string' ? value.text : '' }]
      },
    },
    async execute(args, exec) {
      const id = String(args?.id ?? '').trim()
      const text = await loadOriginal(id)
      if (text == null) {
        return { text: `找不到这段原文（id=${id || '空'}）。可能已经被清理，或 id 写错了。` }
      }
      const slice = sliceRestore(text, { offset: args?.offset, limit: args?.limit })
      statsOf(statsKeyOf(exec)).restores += 1
      return { text: slice.text }
    },
  })

  /* ---------------- dsh-go：状态条 + 面板 ---------------- */

  function scopeKeyOf(scope) {
    if (!scope || typeof scope !== 'object') return '(global)'
    const keys = ['callId', 'messageId', 'sessionId', 'turnId'].filter((k) => typeof scope[k] === 'string' && scope[k])
    if (!keys.length) return '(global)'
    return keys
      .sort()
      .map((k) => `${k}=${encodeURIComponent(scope[k])}`)
      .join('&')
  }

  function statsForScope(scope) {
    return statsOf(scope && typeof scope === 'object' ? scope.sessionId : undefined)
  }

  function stripTextOf(s) {
    if (!s || !s.folds) return '🐒 还没折叠'
    const saved = s.charsIn > 0 ? Math.round((1 - s.charsOut / s.charsIn) * 100) : 0
    return `🐒 省 ${saved}% · ${s.folds} 次`
  }

  ctx.inject(['dshGo'], (host) => {
    host.dshGo.strip('caveman-strip', (scope, emit) => {
      let alive = true
      let last = ''
      const push = () => {
        const text = stripTextOf(statsForScope(scope))
        if (!alive || text === last) return
        last = text
        try {
          emit({ text, icon: 'bolt', tone: 'muted' })
        } catch {
          /* 订阅已断开 */
        }
      }
      push()
      const timer = setInterval(push, 20_000)
      timer.unref?.()
      return () => {
        alive = false
        clearInterval(timer)
      }
    })

    const refreshPanel = (scope) => {
      try {
        host.dshGo.refresh?.('caveman', scope)
      } catch {
        /* 老桥接没有 refresh */
      }
    }

    host.dshGo.panel('caveman', {
      view: (scope, caps) => {
        const s = statsForScope(scope)
        const zh = !caps?.locale || String(caps.locale).startsWith('zh')
        const saved = s.charsIn > 0 ? Math.round((1 - s.charsOut / s.charsIn) * 100) : 0
        const recent = s.recent.slice(0, 5).map((r) => ({
          title: r.tool,
          subtitle: `${fmtCount(r.before)} → ${fmtCount(r.after)} 字符`,
          trailing: r.id,
        }))
        return {
          v: 2,
          accent: 'app',
          type: 'stack',
          title: zh ? '🐒 caveman' : '🐒 caveman',
          style: { card: 'surface', padding: 'M', gap: 'M' },
          children: [
            {
              type: 'row',
              children: [
                { type: 'metric', label: zh ? '折叠' : 'Folds', value: String(s.folds) },
                { type: 'metric', label: zh ? '省下' : 'Saved', value: `${saved}%`, tone: saved > 0 ? 'good' : undefined },
                { type: 'metric', label: zh ? '取回' : 'Restores', value: String(s.restores) },
              ],
            },
            {
              type: 'text',
              tone: 'muted',
              text: zh
                ? `读少：工具输出超过 ${cfg.thresholdChars} 字符就折叠，原文随时可 caveman_restore。说少：${cfg.voice ? '已开启' : '已关闭'}。`
                : `Read less: outputs over ${cfg.thresholdChars} chars get folded; originals restore on demand. Say less: ${cfg.voice ? 'on' : 'off'}.`,
            },
            ...(recent.length
              ? [{ type: 'list', items: recent }]
              : [{ type: 'text', tone: 'muted', text: zh ? '这一轮还没有折叠过任何输出。' : 'No folds in this session yet.' }]),
          ],
        }
      },
      data: (scope, emit) => {
        const s = statsForScope(scope)
        let alive = true
        const push = () => {
          if (!alive) return
          try {
            emit({ folds: String(s.folds), saved: `${s.charsIn > 0 ? Math.round((1 - s.charsOut / s.charsIn) * 100) : 0}%` })
          } catch {
            /* 订阅已断开 */
          }
        }
        push()
        const timer = setInterval(() => {
          push()
          refreshPanel(scope)
        }, 20_000)
        timer.unref?.()
        return () => {
          alive = false
          clearInterval(timer)
          stats.delete(String(scope?.sessionId ?? '(global)'))
        }
      },
    })
  })
}
