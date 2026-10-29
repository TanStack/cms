import { describe, expect, it } from 'vitest'
import {
  isLikelyPhpSerialized,
  maybePhpUnserialize,
  phpUnserialize,
} from '../src/index'

describe('phpUnserialize scalars', () => {
  it('parses null, booleans, integers, and floats', () => {
    expect(phpUnserialize('N;')).toBeNull()
    expect(phpUnserialize('b:1;')).toBe(true)
    expect(phpUnserialize('b:0;')).toBe(false)
    expect(phpUnserialize('i:-42;')).toBe(-42)
    expect(phpUnserialize('d:3.25;')).toBe(3.25)
    expect(phpUnserialize('d:INF;')).toBe(Number.POSITIVE_INFINITY)
    expect(phpUnserialize('d:-INF;')).toBe(Number.NEGATIVE_INFINITY)
    expect(phpUnserialize('d:NAN;')).toBeNaN()
  })

  it('unpacks strings that are themselves serialized', () => {
    expect(phpUnserialize('s:4:"i:7;";')).toBe(7)
    expect(phpUnserialize('s:5:"i:7x;";')).toBe('i:7x;')
  })
})

describe('phpUnserialize compound values', () => {
  it('keeps associative arrays as objects', () => {
    expect(phpUnserialize('a:2:{s:1:"a";i:1;i:5;s:1:"b";}')).toEqual({
      a: 1,
      5: 'b',
    })
  })

  it('strips private and protected visibility prefixes from object props', () => {
    expect(
      phpUnserialize(
        'O:3:"Foo":3:{s:8:"\0Foo\0bar";i:1;s:6:"\0*\0baz";i:2;s:3:"qux";i:3;}',
      ),
    ).toEqual({ __phpClassName: 'Foo', bar: 1, baz: 2, qux: 3 })
  })

  it('resolves back-references by value index, ignoring keys', () => {
    expect(
      phpUnserialize('O:8:"stdClass":2:{s:1:"a";s:2:"hi";s:1:"b";r:2;}'),
    ).toEqual({ __phpClassName: 'stdClass', a: 'hi', b: 'hi' })

    const cyclic = phpUnserialize('O:8:"stdClass":1:{s:4:"self";r:1;}') as {
      self: unknown
    }
    expect(cyclic.self).toBe(cyclic)

    expect(phpUnserialize('a:1:{i:0;R:99;}')).toEqual([null])
  })
})

describe('phpUnserialize errors', () => {
  it.each([
    ['', /unexpected EOF/],
    ['i:x;', /invalid integer "x"/],
    ['s:-1:"";', /invalid string length "-1"/],
    ['s:9:"short";', /exceeds input length/],
    ['s:2:"abc";', /expected '"', got 'c'/],
    ['a:-1:{}', /invalid array count "-1"/],
    ['a:1:{i:0;i:1;', /expected '}', got 'EOF'/],
    ['b:1', /unexpected EOF while reading until ';'/],
    ['x:1;', /unsupported type 'x'/],
    ['i:1;i:2;', /trailing bytes after value/],
  ])('rejects %j', (input, message) => {
    expect(() => phpUnserialize(input)).toThrow(message)
  })

  it('ignores surrounding whitespace', () => {
    expect(phpUnserialize('  \n\ti:1;\r\n ')).toBe(1)
  })
})

describe('isLikelyPhpSerialized', () => {
  it.each(['N;', ' b:1; ', 'd:-1.5;', 'd:INF;', 'a:0:{}', 'O:3:"Foo":0:{}'])(
    'accepts %j',
    (input) => expect(isLikelyPhpSerialized(input)).toBe(true),
  )

  it.each(['hello', 'i:1', 'b:2;', '{"a":1}'])('rejects %j', (input) =>
    expect(isLikelyPhpSerialized(input)).toBe(false),
  )
})

describe('maybePhpUnserialize', () => {
  it('passes through non-strings, blanks, and plain text', () => {
    expect(maybePhpUnserialize(5)).toBe(5)
    expect(maybePhpUnserialize('   ')).toBe('   ')
    expect(maybePhpUnserialize('plain')).toBe('plain')
  })

  it('decodes PHP serialized and JSON payloads', () => {
    expect(maybePhpUnserialize('a:1:{i:0;s:1:"x";}')).toEqual(['x'])
    expect(maybePhpUnserialize(' {"a":1} ')).toEqual({ a: 1 })
    expect(maybePhpUnserialize('[1,2]')).toEqual([1, 2])
  })

  it('returns the raw string when a payload is malformed', () => {
    expect(maybePhpUnserialize('a:2:{i:0;i:1;}')).toBe('a:2:{i:0;i:1;}')
    expect(maybePhpUnserialize('{not json}')).toBe('{not json}')
  })
})
