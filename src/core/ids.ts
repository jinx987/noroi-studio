/** Stable ids: readable prefix + random suffix. Never derived from array index. */
export function newId(prefix = 'id'): string {
  const rand =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 14)
  return `${prefix}_${rand}`
}

/** Content-ish hash used only for duplicate detection (size + sampled bytes). */
export function hashBytes(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf)
  let h1 = 0x811c9dc5
  let h2 = 0x1000193
  const step = Math.max(1, Math.floor(bytes.length / 4096))
  for (let i = 0; i < bytes.length; i += step) {
    h1 = (h1 ^ bytes[i]) * 0x01000193
    h2 = (h2 + bytes[i] * (i + 1)) >>> 0
  }
  return `${bytes.length.toString(36)}-${(h1 >>> 0).toString(36)}-${h2.toString(36)}`
}
