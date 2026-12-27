import { apiAddress } from "./here.ts";

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

let onSignedOut = () => {};
export const whenSignedOut = (fn: () => void) => void (onSignedOut = fn);

async function request(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(apiAddress(path), {
      method,
      signal,
      ...(body instanceof FormData ? { body } : body !== undefined && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new ApiError("The app does not answer. Is it still running?", 0);
  }
  if (response.ok) return response;
  const message = ((await response.json().catch(() => null)) as { error?: string } | null)?.error;
  if (response.status === 401 && !path.startsWith("/auth/")) onSignedOut();
  throw new ApiError(message ?? `The app answered with error ${response.status}.`, response.status);
}

const json = async <T>(r: Promise<Response>) => (await r).json() as Promise<T>;
export const api = {
  get: <T>(path: string) => json<T>(request("GET", path)),
  post: <T>(path: string, body: unknown = {}, signal?: AbortSignal) => json<T>(request("POST", path, body, signal)),
  put: <T>(path: string, body: unknown) => json<T>(request("PUT", path, body)),
  delete: <T = { ok: true }>(path: string) => json<T>(request("DELETE", path)),
  /** Sends a large file as it is, and says how far it got. */
  send: <T>(path: string, file: Blob, progress: (part: number) => void) => new Promise<T>((done, fail) => {
    const x = new XMLHttpRequest();
    x.open("POST", apiAddress(path));
    x.upload.onprogress = (e) => { if (e.lengthComputable) progress(e.loaded / e.total); };
    x.onerror = () => fail(new ApiError("The connection to the app broke off. Try again.", 0));
    x.onload = () => {
      let answer: unknown = null;
      try { answer = JSON.parse(x.responseText); } catch { /* not from the app itself */ }
      if (x.status >= 200 && x.status < 300 && answer) return done(answer as T);
      if (x.status === 401) onSignedOut();
      fail(new ApiError((answer as { error?: string } | null)?.error ?? `The app answered with error ${x.status}.`, x.status));
    };
    x.send(file);
  }),
  /** Reads events while the server is still working. */
  async stream<T>(path: string, body: unknown, onEvent: (event: T) => void): Promise<void> {
    const response = await request("POST", path, body);
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read().catch(() => { throw new ApiError("The connection to the app broke off. Load the page again to see how far it got.", 0); });
      if (done) return;
      buffer += value;
      const parts = buffer.split("\n\n");
      buffer = parts.pop()!;
      for (const part of parts) {
        const data = part.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
        if (data) onEvent(JSON.parse(data) as T);
      }
    }
  },
};

export const errorText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");
