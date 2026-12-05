import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

// store.js 在 import 时读 DSH_HOME，所以先设环境变量再动态 import
const home = await mkdtemp(path.join(tmpdir(), 'cav-home-'))
process.env.DSH_HOME = home
const { apply, VOICE } = await import('../lib/index.js')

function makeHost() {
  const sections = new Map()
  const listeners = new Map()
  const tools = new Map()
  const strips = new Map()
  const panels = new Map()
  const ctx = {
    systemPrompt: {
      section(def) {
        sections.set(def.name, def)
        return () => {}
      },
    },
    on(name, handler) {
      listeners.set(name, handler)
      return () => {}
    },
    tools: {
      register(def) {
        tools.set(def.name, def)
        return () => {}
      },
    },
    inject(_deps, cb) {
      cb({
        dshGo: {
          strip(id, fn) {
            strips.set(id, fn)
          },
          panel(id, cfg) {
            panels.set(id, cfg)
          },
          refresh() {},
          on() {},
        },
      })
    },
  }
  apply(ctx, { thresholdChars: 500 })
  return { sections, listeners, tools, strips, panels }
}

function bigText(lines = 200) {
  return Array.from({ length: lines }, (_, i) => (i === 90 ? 'ERROR boom' : `row ${i} ${'x'.repeat(20)}`)).join('\n')
}

test('说少：注册了一段表达规则，内容是「先结论、代码原样」', () => {
  const host = makeHost()
  const section = host.sections.get('caveman-voice')
  assert.ok(section)
  assert.equal(typeof section.order, 'number')
  assert.match(section.text, /先给结论/)
  assert.match(section.text, /代码、命令、路径、报错原文一字不改/)
  assert.equal(section.text, VOICE)
})

test('读少：post-execute 把超长输出换掉，并留下 restore 线索', async () => {
  const host = makeHost()
  const handler = host.listeners.get('tools/post-execute')
  assert.ok(handler)
  const text = bigText()
  const exec = { name: 'bash', agent: { id: 'session-a' }, signal: undefined }
  const result = { isError: false, content: [{ type: 'text', text }] }
  const decision = await handler(exec, result, async () => ({ kind: 'accept' }))
  assert.equal(decision.kind, 'accept')
  assert.ok(decision.content[0].text.length < text.length)
  assert.match(decision.content[0].text, /caveman 折叠/)
  const id = decision.content[0].text.match(/caveman_restore\("([a-z0-9]+)"\)/)?.[1]
  assert.ok(id)
  const restored = await host.tools.get('caveman_restore').execute({ id }, { agent: { id: 'session-a' } })
  assert.equal(restored.text, text)
})

test('读少：read 工具的结果不折叠', async () => {
  const host = makeHost()
  const handler = host.listeners.get('tools/post-execute')
  const text = bigText()
  const decision = await handler(
    { name: 'read', agent: { id: 's' } },
    { isError: false, content: [{ type: 'text', text }] },
    async () => ({ kind: 'accept' }),
  )
  assert.deepEqual(decision, { kind: 'accept' }) // 原样放行，正文仍走 result.content
})

test('读少：短结果不折叠，块结构原样保留', async () => {
  const host = makeHost()
  const handler = host.listeners.get('tools/post-execute')
  const blocks = [
    { type: 'text', text: 'ok' },
    { type: 'image', data: 'x' },
  ]
  const decision = await handler(
    { name: 'bash', agent: { id: 's' } },
    { isError: false, content: blocks },
    async () => ({ kind: 'accept' }),
  )
  assert.deepEqual(decision, { kind: 'accept' })
})

test('restore：找不到 id 时说人话', async () => {
  const host = makeHost()
  const out = await host.tools.get('caveman_restore').execute({ id: 'deadbeef00' }, { agent: { id: 's' } })
  assert.match(out.text, /找不到这段原文/)
})

test('dsh-go：状态条与面板都注册了', () => {
  const host = makeHost()
  assert.equal(host.strips.has('caveman-strip'), true)
  assert.equal(host.panels.has('caveman'), true)
  const view = host.panels.get('caveman').view({ sessionId: 's' }, { locale: 'zh-CN' })
  assert.equal(view.v, 2)
  assert.match(JSON.stringify(view), /折叠/)
})
