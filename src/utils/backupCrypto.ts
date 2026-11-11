/**
 * Шифрование секретов (API-ключей) в файле резервной копии.
 *
 * Пароль превращается в ключ через PBKDF2-SHA256, сами данные шифруются
 * AES-256-GCM. Соль и вектор случайные, у каждого экспорта свои. GCM
 * проверяет целостность: неверный пароль или правка файла дают ошибку, а не
 * мусор вместо ключа.
 */

export interface BackupSecrets {
  /** Ключ основного подключения. */
  apiKey: string;
  /** Ключи сохранённых пресетов по id пресета. */
  presets: Record<string, string>;
}

export interface EncryptedSecrets {
  v: 1;
  kdf: "PBKDF2-SHA256";
  iterations: number;
  salt: string;
  iv: string;
  data: string;
}

const ITERATIONS = 310_000;

export class BackupDecryptError extends Error {
  constructor(message = "Неверный пароль или файл повреждён.") {
    super(message);
    this.name = "BackupDecryptError";
  }
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function deriveKey(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number
): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function encryptSecrets(
  secrets: BackupSecrets,
  passphrase: string
): Promise<EncryptedSecrets> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt, ITERATIONS);
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(JSON.stringify(secrets))
  );

  return {
    v: 1,
    kdf: "PBKDF2-SHA256",
    iterations: ITERATIONS,
    salt: toBase64(salt),
    iv: toBase64(iv),
    data: toBase64(new Uint8Array(cipher)),
  };
}

export function isEncryptedSecrets(value: unknown): value is EncryptedSecrets {
  const record = value as EncryptedSecrets | null;
  return Boolean(
    record &&
      typeof record === "object" &&
      record.v === 1 &&
      typeof record.salt === "string" &&
      typeof record.iv === "string" &&
      typeof record.data === "string" &&
      Number.isFinite(record.iterations)
  );
}

export async function decryptSecrets(
  envelope: EncryptedSecrets,
  passphrase: string
): Promise<BackupSecrets> {
  // Потолок итераций защищает от файла, который подвесит вкладку.
  if (envelope.iterations < 1 || envelope.iterations > 5_000_000) {
    throw new BackupDecryptError("Файл бэкапа повреждён: неверные параметры шифрования.");
  }

  try {
    const key = await deriveKey(passphrase, fromBase64(envelope.salt), envelope.iterations);
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromBase64(envelope.iv) },
      key,
      fromBase64(envelope.data)
    );
    const parsed = JSON.parse(new TextDecoder().decode(plain)) as Partial<BackupSecrets>;

    return {
      apiKey: typeof parsed.apiKey === "string" ? parsed.apiKey : "",
      presets:
        parsed.presets && typeof parsed.presets === "object"
          ? Object.fromEntries(
              Object.entries(parsed.presets).filter(
                (entry): entry is [string, string] => typeof entry[1] === "string"
              )
            )
          : {},
    };
  } catch (cause) {
    if (cause instanceof BackupDecryptError) throw cause;
    throw new BackupDecryptError();
  }
}
