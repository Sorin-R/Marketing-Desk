import fs from "node:fs";
import type { Context } from "hono";
import { UserError } from "./context.ts";

/** Sends a file from the disk, or the part of it that a player asks for, so that people can jump to a place in it. */
export function sendFile(c: Context, file: string, mime: string): Response {
  const size = fs.statSync(file, { throwIfNoEntry: false })?.size;
  if (size === undefined) throw new UserError("The file is missing.", 404);
  c.header("cache-control", "private, max-age=86400");
  const range = /^bytes=(\d+)-(\d*)$/.exec(c.req.header("range") ?? "");
  const from = range ? +range[1]! : 0;
  const to = range?.[2] ? Math.min(+range[2], size - 1) : size - 1;
  if (from > to) return c.body(null, 416, { "content-range": `bytes */${size}` });
  return c.body(partOf(file, from, to), range ? 206 : 200, { "content-type": mime, "content-length": String(to - from + 1), "accept-ranges": "bytes", ...(range && { "content-range": `bytes ${from}-${to}/${size}` }) });
}

function partOf(file: string, start: number, end: number): ReadableStream {
  const stream = fs.createReadStream(file, { start, end });
  return new ReadableStream({
    start(controller) {
      stream.on("data", (chunk) => {
        controller.enqueue(new Uint8Array(chunk as Buffer));
        if ((controller.desiredSize ?? 1) <= 0) stream.pause();
      });
      stream.on("end", () => controller.close());
      stream.on("error", (e) => controller.error(e));
    },
    pull: () => void stream.resume(),
    cancel: () => void stream.destroy(),
  });
}
