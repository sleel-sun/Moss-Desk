// Symmetric encryption for integration secrets stored in SQLite.
// AES-256-GCM, key from MOSS_SECRET_KEY or an auto-generated server/data/secret.key.
// Format: enc:v1:<iv base64>:<tag base64>:<ciphertext base64>

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.MOSS_DATA_DIR || path.join(__dirname, 'data');
const KEY_FILE = process.env.MOSS_SECRET_KEY_FILE || path.join(DATA_DIR, 'secret.key');
const PREFIX = 'enc:v1:';

let cachedKey = null;

function loadKey() {
  if (cachedKey) return cachedKey;
  const envKey = process.env.MOSS_SECRET_KEY;
  if (envKey && envKey.trim()) {
    // Accept a 32-byte hex/base64 key, or derive a stable key from any passphrase.
    const raw = envKey.trim();
    if (/^[0-9a-f]{64}$/i.test(raw)) cachedKey = Buffer.from(raw, 'hex');
    else {
      try {
        const b = Buffer.from(raw, 'base64');
        cachedKey = b.length === 32 ? b : crypto.createHash('sha256').update(raw).digest();
      } catch {
        cachedKey = crypto.createHash('sha256').update(raw).digest();
      }
    }
    return cachedKey;
  }
  fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true });
  if (!fs.existsSync(KEY_FILE)) {
    fs.writeFileSync(KEY_FILE, crypto.randomBytes(32).toString('base64'), { mode: 0o600 });
  }
  const file = fs.readFileSync(KEY_FILE, 'utf8').trim();
  try {
    const b = Buffer.from(file, 'base64');
    cachedKey = b.length === 32 ? b : crypto.createHash('sha256').update(file).digest();
  } catch {
    cachedKey = crypto.createHash('sha256').update(file).digest();
  }
  return cachedKey;
}

export function isEncrypted(value) {
  return typeof value === 'string' && value.startsWith(PREFIX);
}

export function encryptSecret(plain) {
  if (plain === undefined || plain === null || plain === '') return '';
  const text = String(plain);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', loadKey(), iv);
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSecret(value) {
  if (!value) return '';
  if (!isEncrypted(value)) return String(value);
  const parts = value.slice(PREFIX.length).split(':');
  if (parts.length !== 3) throw new Error('密钥格式无效');
  const [ivB64, tagB64, dataB64] = parts;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', loadKey(), Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    throw new Error('无法解密已保存的密钥，请重新填写');
  }
}

export function maskSecret(plain) {
  if (!plain) return '';
  const text = String(plain);
  if (text.length <= 8) return '••••••••';
  return `${text.slice(0, 3)}••••••••${text.slice(-4)}`;
}
