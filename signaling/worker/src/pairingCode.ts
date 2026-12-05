import {
  PAIRING_CODE_ALPHABET,
  PAIRING_CODE_LENGTH
} from '../../../shared/protocol/signaling'

/**
 * Generates a cryptographically random, unambiguous 8-character pairing code ("XXXX-XXXX").
 */
export function generatePairingCode(
  fillRandom: (buf: Uint8Array) => void = (buf) => crypto.getRandomValues(buf)
): string {
  const alphabetLen = PAIRING_CODE_ALPHABET.length // 32 (divides 256 evenly: zero modulo bias)
  const bytes = new Uint8Array(PAIRING_CODE_LENGTH)
  fillRandom(bytes)

  let raw = ''
  for (let i = 0; i < PAIRING_CODE_LENGTH; i += 1) {
    raw += PAIRING_CODE_ALPHABET[bytes[i] % alphabetLen]
  }

  return `${raw.slice(0, 4)}-${raw.slice(4)}`
}

export function generateParticipantId(): string {
  return `peer-${crypto.randomUUID().slice(0, 8)}`
}
