// 테스트가 쓰는 config 값. 앱과 같은 파일을 읽는다
import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { Thresholds } from '../src/core/find-patterns'

const read = (name: string) => JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../config', name), 'utf8'))
export const thresholds: Thresholds = read('pattern-thresholds.json')
export const aliases: string[][] = read('item-aliases.json').groups
