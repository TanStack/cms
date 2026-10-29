/**
 * Zero-dependency PHP `serialize()` parser for WordPress `wp_postmeta`,
 * ACF field definitions, Yoast SEO metadata, and Elementor payloads.
 *
 * Operates on UTF-8 byte offsets so multi-byte characters (emojis, em-dashes,
 * non-ASCII text) inside `s:<byteLength>:"..."` unpack with 100% fidelity.
 */

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8')

const CHAR_COLON = 0x3a // ':'
const CHAR_SEMI = 0x3b // ';'
const CHAR_QUOTE = 0x22 // '"'
const CHAR_OPEN_BRACE = 0x7b // '{'
const CHAR_CLOSE_BRACE = 0x7d // '}'

class PhpUnserializer {
  private readonly bytes: Uint8Array
  private pos = 0
  private readonly refs: Array<unknown> = []

  constructor(input: string) {
    this.bytes = encoder.encode(input)
  }

  get isAtEnd(): boolean {
    while (this.pos < this.bytes.length) {
      const b = this.bytes[this.pos]
      if (b === 0x20 || b === 0x0a || b === 0x0d || b === 0x09) {
        this.pos++
      } else {
        break
      }
    }
    return this.pos >= this.bytes.length
  }

  private expectByte(expected: number, label: string): void {
    const actual = this.bytes[this.pos]
    if (actual !== expected) {
      throw new Error(
        `PHP unserialize error at byte ${this.pos}: expected '${label}', got '${actual !== undefined ? String.fromCharCode(actual) : 'EOF'}'`,
      )
    }
    this.pos++
  }

  private readUntil(delimiter: number): string {
    const start = this.pos
    while (this.pos < this.bytes.length && this.bytes[this.pos] !== delimiter) {
      this.pos++
    }
    if (this.pos >= this.bytes.length) {
      throw new Error(
        `PHP unserialize error: unexpected EOF while reading until '${String.fromCharCode(delimiter)}' from byte ${start}`,
      )
    }
    const text = decoder.decode(this.bytes.subarray(start, this.pos))
    this.pos++ // consume delimiter
    return text
  }

  private readRawString(byteLength: number): string {
    this.expectByte(CHAR_QUOTE, '"')
    if (this.pos + byteLength > this.bytes.length) {
      throw new Error(
        `PHP unserialize error: string of ${byteLength} bytes exceeds input length at byte ${this.pos}`,
      )
    }
    const value = decoder.decode(
      this.bytes.subarray(this.pos, this.pos + byteLength),
    )
    this.pos += byteLength
    this.expectByte(CHAR_QUOTE, '"')
    return value
  }

  /** PHP numbers `r:`/`R:` back-references by values only, never keys. */
  private parseKey(): unknown {
    const refCount = this.refs.length
    const key = this.parseValue()
    this.refs.length = refCount
    return key
  }

  parseValue(): unknown {
    const typeByte = this.bytes[this.pos]
    if (typeByte === undefined) {
      throw new Error('PHP unserialize error: unexpected EOF')
    }
    const typeChar = String.fromCharCode(typeByte)
    this.pos++

    switch (typeChar) {
      case 'N': {
        this.expectByte(CHAR_SEMI, ';')
        this.refs.push(null)
        return null
      }
      case 'b': {
        this.expectByte(CHAR_COLON, ':')
        const raw = this.readUntil(CHAR_SEMI)
        const val = raw === '1'
        this.refs.push(val)
        return val
      }
      case 'i': {
        this.expectByte(CHAR_COLON, ':')
        const raw = this.readUntil(CHAR_SEMI)
        const val = Number.parseInt(raw, 10)
        if (Number.isNaN(val)) {
          throw new Error(`PHP unserialize error: invalid integer "${raw}"`)
        }
        this.refs.push(val)
        return val
      }
      case 'd': {
        this.expectByte(CHAR_COLON, ':')
        const raw = this.readUntil(CHAR_SEMI)
        const val =
          raw === 'INF'
            ? Number.POSITIVE_INFINITY
            : raw === '-INF'
              ? Number.NEGATIVE_INFINITY
              : raw === 'NAN'
                ? Number.NaN
                : Number.parseFloat(raw)
        this.refs.push(val)
        return val
      }
      case 's': {
        this.expectByte(CHAR_COLON, ':')
        const lenStr = this.readUntil(CHAR_COLON)
        const byteLen = Number.parseInt(lenStr, 10)
        if (Number.isNaN(byteLen) || byteLen < 0) {
          throw new Error(
            `PHP unserialize error: invalid string length "${lenStr}"`,
          )
        }
        const rawStr = this.readRawString(byteLen)
        this.expectByte(CHAR_SEMI, ';')
        const unnested = isLikelyPhpSerialized(rawStr)
          ? tryPhpUnserialize(rawStr, rawStr)
          : rawStr
        this.refs.push(unnested)
        return unnested
      }
      case 'a': {
        this.expectByte(CHAR_COLON, ':')
        const countStr = this.readUntil(CHAR_COLON)
        const count = Number.parseInt(countStr, 10)
        if (Number.isNaN(count) || count < 0) {
          throw new Error(
            `PHP unserialize error: invalid array count "${countStr}"`,
          )
        }
        this.expectByte(CHAR_OPEN_BRACE, '{')
        const entries: Array<[string | number, unknown]> = []
        const placeholderIndex = this.refs.length
        this.refs.push(null)

        let isSequentialList = true
        for (let i = 0; i < count; i++) {
          const k = this.parseKey()
          const v = this.parseValue()
          if (typeof k !== 'number' || k !== i) {
            isSequentialList = false
          }
          entries.push([
            typeof k === 'number' || typeof k === 'string' ? k : String(k),
            v,
          ])
        }
        this.expectByte(CHAR_CLOSE_BRACE, '}')

        if (isSequentialList) {
          const arr = entries.map(([, v]) => v)
          this.refs[placeholderIndex] = arr
          return arr
        }
        const obj: Record<string, unknown> = {}
        for (const [k, v] of entries) {
          obj[String(k)] = v
        }
        this.refs[placeholderIndex] = obj
        return obj
      }
      case 'O': {
        this.expectByte(CHAR_COLON, ':')
        const nameLenStr = this.readUntil(CHAR_COLON)
        const nameLen = Number.parseInt(nameLenStr, 10)
        const className = this.readRawString(nameLen)
        this.expectByte(CHAR_COLON, ':')
        const propCountStr = this.readUntil(CHAR_COLON)
        const propCount = Number.parseInt(propCountStr, 10)
        this.expectByte(CHAR_OPEN_BRACE, '{')

        const obj: Record<string, unknown> = { __phpClassName: className }
        this.refs.push(obj)

        for (let i = 0; i < propCount; i++) {
          const rawKey = String(this.parseKey())
          // Clean PHP private/protected visibility prefixes: \0*\0prop or \0Class\0prop
          const cleanKey = rawKey.replace(/^\0(?:\*|[^\0]+)\0/, '')
          obj[cleanKey] = this.parseValue()
        }
        this.expectByte(CHAR_CLOSE_BRACE, '}')
        return obj
      }
      case 'r':
      case 'R': {
        this.expectByte(CHAR_COLON, ':')
        const refIdxStr = this.readUntil(CHAR_SEMI)
        const refIdx = Number.parseInt(refIdxStr, 10) - 1
        return this.refs[refIdx] ?? null
      }
      default:
        throw new Error(
          `PHP unserialize error: unsupported type '${typeChar}' at byte ${this.pos - 1}`,
        )
    }
  }
}

export function isLikelyPhpSerialized(value: string): boolean {
  const trimmed = value.trim()
  if (trimmed === 'N;') return true
  return /^(?:b:[01];|i:-?\d+;|d:(?:-?\d+(?:\.\d+)?|INF|-INF|NAN);|s:\d+:"[\s\S]*";|a:\d+:\{[\s\S]*\}|O:\d+:"[^"]+":\d+:\{[\s\S]*\})$/.test(
    trimmed,
  )
}

function tryPhpUnserialize(input: string, fallback: unknown): unknown {
  try {
    return phpUnserialize(input)
  } catch {
    return fallback
  }
}

/**
 * Unserialize a PHP `serialize()` string into a clean JS value.
 * Throws if the input is not valid PHP serialized data.
 */
export function phpUnserialize(input: string): unknown {
  const parser = new PhpUnserializer(input.trim())
  const value = parser.parseValue()
  if (!parser.isAtEnd) {
    throw new Error('PHP unserialize error: trailing bytes after value')
  }
  return value
}

/**
 * Safely unserializes a `wp_postmeta` string if it contains PHP serialized data
 * or JSON; otherwise returns the original primitive/string.
 */
export function maybePhpUnserialize(value: unknown): unknown {
  if (typeof value !== 'string') return value
  const trimmed = value.trim()
  if (!trimmed) return value

  if (isLikelyPhpSerialized(trimmed)) {
    try {
      return phpUnserialize(trimmed)
    } catch {
      // Fall through if malformed
    }
  }

  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      return JSON.parse(trimmed)
    } catch {
      // Return raw string
    }
  }

  return value
}
