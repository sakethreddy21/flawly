import { createReadStream, statSync } from "node:fs";
import { extname } from "node:path";
import { Readable } from "node:stream";

const TYPES: Record<string, string> = { ".jpg": "image/jpeg", ".webm": "video/webm" };

/** Sends a picture or video. Browsers ask for videos in parts. */
export function sendFile(request: Request, path: string): Response {
  const type = TYPES[extname(path)];
  if (!type) return Response.json({ error: "There is no such file." }, { status: 404 });
  const { size } = statSync(path);
  const headers: Record<string, string> = { "content-type": type, "accept-ranges": "bytes", "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff" };
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") ?? "");
  let [start, end] = [0, size - 1];
  if (range?.[1]) {
    start = Number(range[1]);
    if (range[2]) end = Math.min(Number(range[2]), end);
  } else if (range?.[2]) {
    start = Math.max(0, size - Number(range[2]));
  }
  if (start > end) return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
  const body = Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream;
  return new Response(body, {
    status: range ? 206 : 200,
    headers: { ...headers, "content-length": String(end - start + 1), ...(range && { "content-range": `bytes ${start}-${end}/${size}` }) },
  });
}
