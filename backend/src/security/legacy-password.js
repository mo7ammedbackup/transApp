export function decryptLegacyPassword(cipherText) {
  if (typeof cipherText !== 'string' || cipherText.length === 0) return null;
  const normalized = cipherText.trimEnd();
  if (!normalized) return null;
  const length = normalized.length;
  const plainText = Array.from(normalized, character => {
    const code = character.charCodeAt(0) - length;
    return code >= 32 && code <= 126 ? String.fromCharCode(code) : null;
  });
  return plainText.every(character => character !== null) ? plainText.join('') : null;
}