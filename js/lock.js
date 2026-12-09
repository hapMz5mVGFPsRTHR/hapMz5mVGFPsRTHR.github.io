// Verschlüsselung des Admin-Bereichs, nur mit dem im Browser eingebauten Web Crypto.
// Ein zufälliger Schlüssel verschlüsselt die Dateien. Das Passwort schließt nur diesen Schlüssel auf,
// deshalb ändert ein neues Passwort nur die kleine Schlüsseldatei.
const ITERATIONS = 600_000;
const encoder = new TextEncoder();
const toBase64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const fromBase64 = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
const random = n => crypto.getRandomValues(new Uint8Array(n));

async function passwordKey(password, salt, iterations) {
  const base = await crypto.subtle.importKey('raw', encoder.encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function seal(raw, password) {
  const salt = random(16);
  const iv = random(12);
  const key = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await passwordKey(password, salt, ITERATIONS), raw);
  return JSON.stringify({ version: 1, iterations: ITERATIONS, salt: toBase64(salt), iv: toBase64(iv), key: toBase64(key) });
}

async function makeLock(raw) {
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  return {
    async encrypt(blob) {
      const iv = random(12);
      return new Blob([iv, await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, await blob.arrayBuffer())]);
    },
    async decrypt(blob) {
      const data = new Uint8Array(await blob.arrayBuffer());
      try {
        return new Blob([await crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.subarray(0, 12) }, key, data.subarray(12))]);
      } catch {
        throw new Error('Die Datei lässt sich nicht entschlüsseln. Sie wurde wohl nicht im Admin-Bereich hochgeladen oder ist beschädigt.');
      }
    },
    reseal: password => seal(raw, password),
  };
}

export async function createKeyFile(password) {
  const raw = random(32);
  return { text: await seal(raw, password), lock: await makeLock(raw) };
}

export async function unlock(text, password) {
  let raw;
  try {
    const file = JSON.parse(text);
    const key = await passwordKey(password, fromBase64(file.salt), file.iterations);
    raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(file.iv) }, key, fromBase64(file.key));
  } catch {
    throw new Error('Falsches Passwort.');
  }
  return makeLock(raw);
}
