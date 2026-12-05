import { scrypt } from "@noble/hashes/scrypt.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const limit = 16 * 1024 * 1024;
const webAAD = encoder.encode("Vaultora web copy v1");
function reject(message) {
  throw new Error(message);
}
function keyMaterial(bytes, salt) {
  try {
    return scrypt(bytes, salt, {
      N: 131072,
      r: 8,
      p: 1,
      dkLen: 32,
      maxmem: 192 * 1024 * 1024,
    });
  } finally {
    bytes.fill(0);
  }
}
async function importKey(bytes, purpose) {
  try {
    return await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, [
      purpose,
    ]);
  } finally {
    bytes.fill(0);
  }
}
function text(value, max = 8192) {
  if (typeof value !== "string" || value.length > max)
    reject("The backup contains an invalid entry.");
  return value;
}
function normalize(raw) {
  if (
    !raw ||
    !Array.isArray(raw.vaults) ||
    !raw.vaults.length ||
    !Array.isArray(raw.items)
  )
    reject("This backup has an unsupported structure.");
  const vaults = raw.vaults.map((v) => ({
    id: text(v.id, 36),
    name: text(v.name, 48),
  }));
  const ids = new Set(vaults.map((v) => v.id));
  return {
    vaults,
    items: raw.items.map((i) => {
      const kind = i.kind ?? (i.game ? "Gaming account" : "Login");
      if (
        !ids.has(i.vaultId) ||
        !["Login", "Gaming account", "Secure note", "Recovery codes"].includes(
          kind,
        )
      )
        reject("The backup contains an unsupported entry.");
      if (
        i.custom != null &&
        (!Array.isArray(i.custom) || i.custom.length > 12)
      )
        reject("The backup contains invalid custom fields.");
      if (i.tags != null && (!Array.isArray(i.tags) || i.tags.length > 12))
        reject("The backup contains invalid tags.");
      const custom = (i.custom ?? []).map((f) => ({
        name: text(f.name, 64),
        value: text(f.value, 2048),
        hidden: f.hidden === true,
      }));
      const tags = (i.tags ?? []).map((tag) => text(tag, 32));
      const entry = {
        vaultId: i.vaultId,
        title: text(i.title, 160),
        kind,
        username: text(i.username ?? "", 1024),
        password: text(i.password ?? "", 4096),
        website: text(i.website ?? "", 2048),
        notes: text(i.notes ?? ""),
        secret: text(i.secret ?? ""),
        favorite: i.favorite === true,
        custom,
        tags,
      };
      if (i.game)
        entry.game = {
          platform: text(i.game.platform, 32),
          status: text(i.game.status, 32),
          health: text(i.game.health, 32),
          passwordStatus: text(i.game.passwordStatus ?? i.game.pwStatus, 32),
          skins: Number(i.game.skins),
          vbucks: Number(i.game.vbucks),
          rare: text(i.game.rare, 2048),
        };
      if (i.authenticator) {
        const { secret, algorithm, digits, period } = i.authenticator;
        if (
          typeof secret !== "string" ||
          !/^[A-Z2-7]{16,256}$/.test(secret) ||
          !["SHA1", "SHA256", "SHA512"].includes(algorithm) ||
          ![6, 8].includes(digits) ||
          !Number.isInteger(period) ||
          period < 1 ||
          period > 300
        )
          reject("This backup contains an unsupported authenticator.");
        entry.authenticator = { secret, algorithm, digits, period };
      }
      return entry;
    }),
  };
}
async function openDesktop(buffer, passphrase) {
  const bytes = new Uint8Array(buffer);
  const header = bytes.subarray(0, 9);
  if (
    bytes.length <= 53 ||
    bytes.length > limit ||
    new TextDecoder().decode(header.subarray(0, 8)) !== "VAULTORA" ||
    ![1, 2, 3].includes(header[8])
  )
    reject("Choose a supported Vaultora encrypted backup.");
  const key = await importKey(
    keyMaterial(encoder.encode(passphrase), bytes.subarray(9, 25)),
    "decrypt",
  );
  const data = new Uint8Array(bytes.length - 37);
  data.set(bytes.subarray(53));
  data.set(bytes.subarray(37, 53), data.length - 16);
  let clear;
  try {
    clear = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: bytes.subarray(25, 37), additionalData: header },
        key,
        data,
      ),
    );
  } catch {
    reject("Could not open the backup. Check your master passphrase and file.");
  }
  try {
    return normalize(JSON.parse(decoder.decode(clear)));
  } finally {
    clear.fill(0);
  }
}
function webKey(passphrase, pin, salt, purpose) {
  const credentials = encoder.encode(
    JSON.stringify(["vaultora-web-v1", passphrase, pin]),
  );
  return importKey(keyMaterial(credentials, salt), purpose);
}
function params(iv) {
  return { name: "AES-GCM", iv, additionalData: webAAD };
}
async function enroll(buffer, passphrase, pin) {
  const state = await openDesktop(buffer, passphrase);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await webKey(passphrase, pin, salt, "encrypt");
  const plaintext = encoder.encode(JSON.stringify(state));
  if (plaintext.length > limit) {
    plaintext.fill(0);
    reject("The web copy exceeds the vault size limit.");
  }
  try {
    const ciphertext = await crypto.subtle.encrypt(params(iv), key, plaintext);
    return { state, record: { version: 1, salt, iv, ciphertext } };
  } finally {
    plaintext.fill(0);
  }
}
async function unlock(record, passphrase, pin) {
  if (
    record?.version !== 1 ||
    !(record.salt instanceof Uint8Array) ||
    record.salt.length !== 16 ||
    !(record.iv instanceof Uint8Array) ||
    record.iv.length !== 12 ||
    !(record.ciphertext instanceof ArrayBuffer) ||
    record.ciphertext.byteLength > limit + 16
  )
    reject(
      "The saved web copy is invalid. Remove it and import your encrypted backup again.",
    );
  const key = await webKey(passphrase, pin, record.salt, "decrypt");
  let clear;
  try {
    clear = new Uint8Array(
      await crypto.subtle.decrypt(params(record.iv), key, record.ciphertext),
    );
  } catch {
    reject("Could not unlock. Check your master passphrase and web PIN.");
  }
  try {
    return { state: normalize(JSON.parse(decoder.decode(clear))) };
  } finally {
    clear.fill(0);
  }
}
self.onmessage = async ({ data }) => {
  const { record, buffer, passphrase, pin } = data;
  try {
    if (
      typeof passphrase !== "string" ||
      !passphrase.trim() ||
      passphrase.length > 1024 ||
      !/^\d{8,12}$/.test(pin)
    )
      reject("Enter your master passphrase and an 8–12 digit web PIN.");
    self.postMessage({
      ok: true,
      ...(await (buffer
        ? enroll(buffer, passphrase, pin)
        : unlock(record, passphrase, pin))),
    });
  } catch (error) {
    self.postMessage({
      ok: false,
      message:
        error instanceof Error ? error.message : "Unable to open the vault.",
    });
  }
};
