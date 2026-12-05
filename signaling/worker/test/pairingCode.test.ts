import { describe, expect, it } from 'vitest'
import {
  PAIRING_CODE_ALPHABET,
  normalizePairingCode
} from '../../../shared/protocol/signaling'
import { generatePairingCode } from '../src/pairingCode'

describe('pairingCode', () => {
  it('generates 8-character XXXX-XXXX codes from the unambiguous alphabet', () => {
    const code = generatePairingCode()
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/)

    for (const ch of code.replace('-', '')) {
      expect(PAIRING_CODE_ALPHABET.includes(ch)).toBe(true)
    }
  })

  it('normalizes lowercase, spaced, and unhyphenated pairing codes', () => {
    expect(normalizePairingCode('k7m9 p3tx')).toBe('K7M9-P3TX')
    expect(normalizePairingCode('k7m9p3tx')).toBe('K7M9-P3TX')
    expect(normalizePairingCode('  k7m9-p3tx  ')).toBe('K7M9-P3TX')
  })

  it('rejects ambiguous characters (0, O, 1, I) and wrong lengths', () => {
    expect(normalizePairingCode('K7M0-P3TX')).toBeNull()
    expect(normalizePairingCode('K7MO-P3TX')).toBeNull()
    expect(normalizePairingCode('K7M1-P3TX')).toBeNull()
    expect(normalizePairingCode('K7MI-P3TX')).toBeNull()
    expect(normalizePairingCode('ABC')).toBeNull()
  })
})
