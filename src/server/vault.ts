import { createCipheriv, createDecipheriv, createHmac, randomBytes, scryptSync } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Env } from "./env.ts";

/** Encrypts keys and passwords before they are written to the database. */
export class Vault {
  #key: Buffer;

  constructor(key: Buffer) {
    if (key.length !== 32) throw new Error("The encryption key must be 32 bytes");
    this.#key = key;
  }

  encrypt(text: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.#key, iv);
    const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
    return ["v1", iv, cipher.getAuthTag(), body]
      .map((p) => (typeof p === "string" ? p : p.toString("base64url")))
      .join(".");
  }

  decrypt(sealed: string): string {
    const [version, iv, tag, body] = sealed.split(".");
    if (version !== "v1" || !iv || !tag || body === undefined) throw new Error("Unknown encrypted format");
    const d = createDecipheriv("aes-256-gcm", this.#key, Buffer.from(iv, "base64url"), { authTagLength: 16 });
    d.setAuthTag(Buffer.from(tag, "base64url"));
    try {
      return Buffer.concat([d.update(Buffer.from(body, "base64url")), d.final()]).toString("utf8");
    } catch {
      throw new Error("A saved key cannot be read. The secret.key file or APP_SECRET has changed.");
    }
  }

  encryptJson(value: unknown): string {
    return this.encrypt(JSON.stringify(value));
  }

  decryptJson<T>(sealed: string): T {
    return JSON.parse(this.decrypt(sealed)) as T;
  }

  /** The same text always gives the same mark, and nobody can get the text back from it. */
  mark(text: string): string {
    return createHmac("sha256", this.#key).update(`mark/${text}`).digest("base64url");
  }
}

export function openVault(env: Env): Vault {
  if (env.appSecret) return new Vault(scryptSync(env.appSecret, "marketing-desk/v1", 32));
  const file = path.join(env.dataDir, "secret.key");
  if (!fs.existsSync(file)) {
    fs.mkdirSync(env.dataDir, { recursive: true });
    fs.writeFileSync(file, randomBytes(32).toString("base64"), { mode: 0o600, flag: "wx" });
  }
  return new Vault(Buffer.from(fs.readFileSync(file, "utf8").trim(), "base64"));
}
