/**
 * 布尔表达式报错的单测。
 *
 * 最重要的一条是**一致性**：非空表达式要么两边都认为合法，要么两边都认为非法。
 * 两边不一致时，界面就会「不报错也搜不出来」——那是最难查的一种症状。
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { describeQueryError, hasBooleanSyntax, parseQuery } from './query.ts'

describe('describeQueryError：各类错误', () => {
  it('引号没闭合：给出引号的位置', () => {
    const error = describeQueryError('雨 "街道')
    assert.ok(error)
    assert.equal(error.kind, 'unclosedQuote')
    assert.equal(error.at, 2)
  })

  it('括号没闭合：给出左括号的位置', () => {
    const error = describeQueryError('雨 AND (街道')
    assert.ok(error)
    assert.equal(error.kind, 'unclosedParen')
    assert.equal(error.at, 6)
  })

  it('多了一个右括号', () => {
    const error = describeQueryError('雨)')
    assert.ok(error)
    assert.equal(error.kind, 'unexpectedClose')
    assert.equal(error.at, 1)
  })

  it('括号里是空的', () => {
    const error = describeQueryError('()')
    assert.ok(error)
    assert.equal(error.kind, 'emptyGroup')
    assert.equal(error.at, 0)
  })

  it('操作符缺operand：结尾是操作符', () => {
    const error = describeQueryError('雨 AND')
    assert.ok(error)
    assert.equal(error.kind, 'danglingOperator')
    assert.equal(error.at, 2)
    assert.equal(error.word, 'and')
  })

  it('操作符缺operand：开头是操作符', () => {
    const error = describeQueryError('AND 雨')
    assert.ok(error)
    assert.equal(error.kind, 'danglingOperator')
    assert.equal(error.at, 0)
  })

  it('操作符缺operand：两个操作符挨着', () => {
    const error = describeQueryError('雨 AND OR 街')
    assert.ok(error)
    assert.equal(error.kind, 'danglingOperator')
  })

  it('操作符缺operand：括号里只有操作符', () => {
    const error = describeQueryError('雨 AND (NOT)')
    assert.ok(error)
    assert.equal(error.kind, 'danglingOperator')
  })

  it('操作符缺operand：括号里操作符后面直接是右括号', () => {
    const error = describeQueryError('雨 AND (街道 OR )')
    assert.ok(error)
    assert.equal(error.kind, 'danglingOperator')
  })

  it('空表达式没有错误', () => {
    assert.equal(describeQueryError(''), null)
    assert.equal(describeQueryError('   '), null)
  })

  it('合法的表达式没有错误', () => {
    assert.equal(describeQueryError('雨'), null)
    assert.equal(describeQueryError('雨 AND (街道 OR 巷) NOT 音乐'), null)
    assert.equal(describeQueryError('雨 街道'), null)
    assert.equal(describeQueryError('(雨)'), null)
    assert.equal(describeQueryError('NOT 雨'), null)
    assert.equal(describeQueryError('雨 AND NOT 街'), null)
  })
})

describe('describeQueryError 与 parseQuery 的判定一致', () => {
  const cases = [
    '',
    '   ',
    '雨',
    '雨 AND (街道 OR 巷) NOT 音乐',
    '雨 街道',
    '(雨)',
    '雨)',
    '雨 AND (街道',
    '雨 AND (',
    '雨 AND',
    'AND 雨',
    'OR 雨',
    'NOT 雨',
    '雨 AND NOT 街',
    '雨 AND NOT',
    '雨 AND OR 街',
    '雨 OR OR 街',
    '()',
    '雨 AND (NOT)',
    '雨 AND (街道 OR )',
    '雨 AND (街道 OR 巷',
    '雨 "街道',
    '"街道 雨"',
    '雨 (街道) 巷',
    '雨 且 街',
    '雨 或 街',
    '雨 非 街',
    '雨 ! 街',
    '雨 AND (雨 OR 雨) NOT 雨',
  ]

  for (const input of cases) {
    it(`「${input}」两边一致`, () => {
      const error = describeQueryError(input)
      const valid = parseQuery(input) !== null
      if (!input.trim()) {
        /* 空串两边都不「有效」，但也不是错误 */
        assert.equal(error, null)
        return
      }
      assert.equal(error === null, valid, `describeQueryError=${JSON.stringify(error)} parseQuery valid=${valid}`)
    })
  }
})

describe('hasBooleanSyntax', () => {
  it('普通词不算布尔写法', () => {
    assert.equal(hasBooleanSyntax('雨'), false)
    assert.equal(hasBooleanSyntax(''), false)
    assert.equal(hasBooleanSyntax('雨声 街道'), false)
  })

  it('出现操作符或括号就是布尔写法', () => {
    assert.equal(hasBooleanSyntax('雨 AND 街'), true)
    assert.equal(hasBooleanSyntax('雨 OR 街'), true)
    assert.equal(hasBooleanSyntax('雨 NOT 街'), true)
    assert.equal(hasBooleanSyntax('雨 且 街'), true)
    assert.equal(hasBooleanSyntax('雨 或 街'), true)
    assert.equal(hasBooleanSyntax('雨 非 街'), true)
    assert.equal(hasBooleanSyntax('雨 ! 街'), true)
    assert.equal(hasBooleanSyntax('(雨)'), true)
    assert.equal(hasBooleanSyntax('雨 AND (街道 OR 巷) NOT 音乐'), true)
  })
})
