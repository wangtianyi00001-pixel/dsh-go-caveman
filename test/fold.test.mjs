import assert from 'node:assert/strict'
import test from 'node:test'

import { DEFAULTS, foldText, isFoldableTool, shouldFoldText, sliceRestore } from '../lib/fold.js'

function bigLog(lines = 300) {
  const out = []
  for (let i = 0; i < lines; i += 1) {
    if (i === 150) out.push('ERROR: connection refused at db:5432')
    else out.push(`[${String(i).padStart(4, '0')}] processing record ${i} ok`)
  }
  return out.join('\n')
}

test('shouldFoldText：短文本不折、已折叠的不再折', () => {
  assert.equal(shouldFoldText('short'), false)
  assert.equal(shouldFoldText('x'.repeat(DEFAULTS.thresholdChars + 10)), true)
  assert.equal(shouldFoldText(`${'x'.repeat(DEFAULTS.thresholdChars + 10)}\ncaveman 折叠…`), false)
})

test('foldText：保头、保尾、捞错误行，并写明怎么恢复', () => {
  const text = bigLog()
  const r = foldText(text, 'abcd1234')
  assert.equal(r.folded, true)
  assert.ok(r.text.length < text.length)
  assert.match(r.text, /\[0000\]/)          // 开头
  assert.match(r.text, /\[0299\]/)          // 结尾
  assert.match(r.text, /ERROR: connection refused/) // 中间的错误行
  assert.match(r.text, /caveman_restore\("abcd1234"\)/)
  assert.ok(r.removedLines > 200)
  assert.ok(r.keptErrorLines >= 1)
})

test('foldText：没有错误行时也给得出可读结果', () => {
  const text = Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n')
  const r = foldText(text, 'aaaa1111', { thresholdChars: 500 })
  assert.equal(r.folded, true)
  assert.equal(r.keptErrorLines, 0)
  assert.match(r.text, /caveman 折叠/)
  assert.match(r.text, /line 199/)
})

test('foldText：短到不该折时原样返回', () => {
  const text = 'a\nb\nc'
  const r = foldText(text, 'bbbb2222')
  assert.equal(r.folded, false)
  assert.equal(r.text, text)
})

test('isFoldableTool：read 与恢复工具不折，bash / search 折', () => {
  assert.equal(isFoldableTool('bash'), true)
  assert.equal(isFoldableTool('search_files'), true)
  assert.equal(isFoldableTool('read'), false)
  assert.equal(isFoldableTool('caveman_restore'), false)
})

test('sliceRestore：按 offset 继续读，并说明还有多少', () => {
  const text = 'x'.repeat(1000)
  const first = sliceRestore(text, { limit: 400 })
  assert.equal(first.total, 1000)
  assert.equal(first.truncated, true)
  assert.match(first.text, /offset=400/)
  const tail = sliceRestore(text, { offset: 400, limit: 400 })
  assert.match(tail.text, /还有 200 字符/)
})
