import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";
import { db, exportBackup, importBackup, setSetting } from "../src/db";
import { BackupDecryptError, decryptSecrets } from "../src/utils/backupCrypto";
import { DEFAULT_API_CONFIG } from "../src/types";

/**
 * API-ключи в файле бэкапа: открытым текстом не лежат, с паролем переезжают
 * вместе с копией, без пароля остаются на устройстве.
 */

const SECRET = "sk-test-very-secret-key";
const PRESET_SECRET = "sk-preset-secret";

async function seedKeys() {
  await setSetting("apiConfig", { ...DEFAULT_API_CONFIG, apiKey: SECRET });
  await setSetting("apiPresets", [
    {
      id: "preset-1",
      name: "Мой",
      createdAt: 1,
      config: { ...DEFAULT_API_CONFIG, apiKey: PRESET_SECRET },
    },
  ]);
}

async function readKeys() {
  const config = (await db.kv.get("apiConfig"))?.value as { apiKey: string };
  const presets = (await db.kv.get("apiPresets"))?.value as { config: { apiKey: string } }[];
  return { main: config?.apiKey, preset: presets?.[0]?.config.apiKey };
}

afterEach(async () => {
  await db.characters.clear();
  await db.sessions.clear();
  await db.messages.clear();
  await db.kv.clear();
});

describe("ключи в резервной копии", () => {
  it("не попадают в файл открытым текстом ни с паролем, ни без", async () => {
    await seedKeys();

    for (const passphrase of [undefined, "пароль"]) {
      const json = JSON.stringify(await exportBackup({ passphrase }));
      expect(json).not.toContain(SECRET);
      expect(json).not.toContain(PRESET_SECRET);
    }
  });

  it("без пароля поля secrets в файле нет", async () => {
    await seedKeys();
    expect((await exportBackup()).secrets).toBeUndefined();
  });

  it("с паролем переезжают через экспорт и импорт", async () => {
    await seedKeys();
    const bundle = JSON.parse(JSON.stringify(await exportBackup({ passphrase: "пароль" })));
    expect(bundle.secrets).toBeDefined();

    await db.kv.clear();

    const secrets = await decryptSecrets(bundle.secrets, "пароль");
    await importBackup(bundle, { secrets });

    expect(await readKeys()).toEqual({ main: SECRET, preset: PRESET_SECRET });
  });

  it("неверный пароль не расшифровывает ключи", async () => {
    await seedKeys();
    const bundle = JSON.parse(JSON.stringify(await exportBackup({ passphrase: "верный" })));

    await expect(decryptSecrets(bundle.secrets, "неверный")).rejects.toBeInstanceOf(
      BackupDecryptError
    );
  });

  it("импорт без пароля сохраняет текущие ключи устройства", async () => {
    await seedKeys();
    const bundle = JSON.parse(JSON.stringify(await exportBackup({ passphrase: "пароль" })));

    await importBackup(bundle);

    expect(await readKeys()).toEqual({ main: SECRET, preset: PRESET_SECRET });
  });

  it("старая копия с открытым ключом по-прежнему восстанавливается", async () => {
    await seedKeys();
    const legacy = {
      version: 2,
      appName: "NOCTURNE",
      exportedAt: 1,
      characters: [],
      sessions: [],
      messages: [],
      kv: (await db.kv.toArray()).map((record) => ({ ...record })),
    };
    await db.kv.clear();

    await importBackup(legacy);

    expect(await readKeys()).toEqual({ main: SECRET, preset: PRESET_SECRET });
  });
});
