export interface Sent { id: number; chat: number; text: string; files: string[]; buttons: { text: string; data?: string; url?: string }[]; silent: boolean }
export const TOKEN = "123456789:invented-key-of-a-bot-for-the-tests";
export const OWNER = { id: 501, first_name: "Ana", username: "ana_pop" };
export const STRANGER = { id: 777, first_name: "Somebody" };

/** A pretend Telegram with one bot. It keeps what the bot wrote, and what people wrote or pressed until the bot has seen it. */
export class FakeTelegram {
  messages: Sent[] = [];
  /** The little texts that appear when a button is pressed. */
  answers: { text: string; alert: boolean }[] = [];
  calls: string[] = [];
  updates: any[] = [];
  /** Answers a method with this error instead. */
  refuse = new Map<string, [number, string]>();
  /** The line is broken. */
  down = false;
  hook = "";
  /** What people sent, by its name at Telegram. */
  files = new Map<string, { path: string; bytes: Uint8Array }>();
  #next = 1;
  /** The clock of the test, in milliseconds. */
  now: () => number = Date.now;

  write(text: string, from: { id: number } = OWNER, chat: object = { id: from.id, type: "private" }): void {
    this.updates.push({ update_id: 900 + this.#next++, message: { message_id: this.#next++, date: Math.floor(this.now() / 1000), chat, from, text } });
  }

  /** Any other message: with a voice note, a photo, or as an answer to a message of the bot. */
  send(more: { text?: string; caption?: string; voice?: { bytes: Uint8Array; seconds: number; mime?: string }; photo?: Uint8Array; album?: string; answers?: Sent; [other: string]: unknown }, from: { id: number } = OWNER): void {
    const { voice, photo, album, answers, ...rest } = more;
    const keep = (path: string, bytes: Uint8Array) => {
      const id = `file-${this.#next++}`;
      this.files.set(id, { path: `${path}_${this.#next++}`, bytes });
      return { file_id: id, file_size: bytes.length };
    };
    this.updates.push({ update_id: 900 + this.#next++, message: {
      message_id: this.#next++, date: Math.floor(this.now() / 1000), chat: { id: from.id, type: "private" }, from, ...rest,
      ...(voice && { voice: { ...keep("voice/file", voice.bytes), duration: voice.seconds, mime_type: voice.mime ?? "audio/ogg" } }),
      // Telegram offers every photo in several sizes, the small ones first.
      ...(photo && { photo: [{ ...keep("photos/small", new Uint8Array([0])), width: 90, height: 67 }, { ...keep("photos/file", photo), width: 1280, height: 960 }] }),
      ...(album && { media_group_id: album }),
      ...(answers && { reply_to_message: { message_id: answers.id, date: 0, chat: { id: answers.chat, type: "private" }, from: { id: 1, is_bot: true }, text: answers.text } }),
    } });
  }

  press(button: string, message: Sent = this.last, from: { id: number } = OWNER): void {
    const data = message.buttons.find((b) => b.text === button)?.data;
    if (!data) throw new Error(`There is no button "${button}", only: ${message.buttons.map((b) => b.text).join(", ")}`);
    this.pressData(data, message, from);
  }

  pressData(data: string, message: Sent, from: { id: number } = OWNER): void {
    this.updates.push({ update_id: 900 + this.#next++, callback_query: { id: `q${this.#next++}`, from, data, message: { message_id: message.id, chat: { id: message.chat, type: "private" } } } });
  }

  get last(): Sent {
    return this.messages.at(-1)!;
  }

  fetch = async (url: URL, init?: RequestInit): Promise<Response> => {
    const [, bot, method] = url.pathname.split("/") as [string, string, string];
    this.calls.push(method);
    if (this.down) throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } });
    const no = (status: number, description: string) => Response.json({ ok: false, error_code: status, description }, { status });
    if (bot === "file") {
      const file = url.pathname.startsWith(`/file/bot${TOKEN}/`) && [...this.files.values()].find((f) => url.pathname.endsWith(`/${f.path}`));
      return file ? new Response(new Uint8Array(file.bytes)) : no(404, "Not Found");
    }
    if (bot !== `bot${TOKEN}`) return no(401, "Unauthorized");
    const refused = this.refuse.get(method);
    if (refused) return no(...refused);
    const form = init?.body instanceof FormData ? init.body : null;
    const input = form ? Object.fromEntries([...form].filter(([, v]) => typeof v === "string")) : JSON.parse(String(init?.body));
    const yes = (result: unknown) => Response.json({ ok: true, result });
    const buttons = () => ((input.reply_markup?.inline_keyboard ?? []) as { text: string; callback_data?: string; url?: string }[][]).flat().map((b) => ({ text: b.text, data: b.callback_data, url: b.url }));
    switch (method) {
      case "getMe": return yes({ id: 1, is_bot: true, first_name: "Desk", username: "ana_desk_bot" });
      case "getWebhookInfo": return yes({ url: this.hook });
      case "getUpdates": {
        this.updates = this.updates.filter((u) => u.update_id >= input.offset);
        for (const until = Date.now() + input.timeout * 1000; !this.updates.length && Date.now() < until && !init?.signal?.aborted; ) await new Promise((r) => setTimeout(r, 20));
        init?.signal?.throwIfAborted();
        return yes(this.updates.slice(0, 100));
      }
      case "getFile": {
        const file = this.files.get(input.file_id);
        return file ? yes({ file_id: input.file_id, file_path: file.path }) : no(400, "Bad Request: invalid file_id");
      }
      case "deleteMessage": {
        const at = this.messages.findIndex((x) => x.id === input.message_id && x.chat === input.chat_id);
        if (at < 0) return no(400, "Bad Request: message to delete not found");
        this.messages.splice(at, 1);
        return yes(true);
      }
      case "answerCallbackQuery": this.answers.push({ text: input.text, alert: input.show_alert }); return yes(true);
      case "editMessageText": case "editMessageReplyMarkup": {
        const m = this.messages.find((x) => x.id === input.message_id && x.chat === input.chat_id);
        if (!m) return no(400, "Bad Request: message to edit not found");
        if (method === "editMessageText") m.text = input.text;
        m.buttons = buttons();
        return yes({ message_id: m.id });
      }
      default: {
        if (!method.startsWith("send")) return no(404, "Not Found");
        if ((input.text ?? "x").length > 4096) return no(400, "Bad Request: message is too long");
        const files = form ? [...form].flatMap(([, v]) => (typeof v === "string" ? [] : [(v as File).name])) : [];
        const m: Sent = { id: this.#next++, chat: Number(input.chat_id), text: input.text ?? "", files, buttons: buttons(), silent: String(input.disable_notification) === "true" };
        this.messages.push(m);
        return yes(method === "sendMediaGroup" ? [{ message_id: m.id }] : { message_id: m.id });
      }
    }
  };
}
