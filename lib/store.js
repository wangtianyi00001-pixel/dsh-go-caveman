/**
 * 原文仓库：每次折叠前把完整文本落盘，id 交给模型。
 *
 * 只写 $DSH_HOME/cache/dsh-caveman/，文件名是随机 id；读的时候严格校验 id，
 * 避免路径穿越。找不到就返回 null，让工具说人话而不是抛错。
 */
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const HOME = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
export const CACHE_DIR = path.join(HOME, 'cache', 'dsh-caveman')
const ID_RE = /^[a-z0-9]{6,32}$/
const MAX_BYTES = 5 * 1024 * 1024

export function newId() {
  return randomBytes(8).toString('hex')
}

export function isValidId(id) {
  return typeof id === 'string' && ID_RE.test(id)
}

export async function saveOriginal(id, text) {
  if (!isValidId(id)) throw new Error('bad id')
  await mkdir(CACHE_DIR, { recursive: true })
  const file = path.join(CACHE_DIR, `${id}.txt`)
  const body = Buffer.byteLength(text, 'utf8') > MAX_BYTES ? text.slice(0, MAX_BYTES) : text
  await writeFile(file, body, 'utf8')
  return file
}

export async function loadOriginal(id) {
  if (!isValidId(id)) return null
  try {
    return await readFile(path.join(CACHE_DIR, `${id}.txt`), 'utf8')
  } catch {
    return null
  }
}
