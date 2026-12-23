import { checkCaller, failure, getStudio } from "../../../../../src/server/get.ts";

type Context = { params: Promise<{ id: string }> };

/** Server-sent events: everything so far, then live until the job ends. */
export async function GET(request: Request, { params }: Context) {
  try {
    checkCaller(request);
    const studio = await getStudio();
    const { id } = await params;
    const encoder = new TextEncoder();
    let stop: () => void = () => {};
    // Fails here, before the stream starts, when the job does not exist.
    const early: string[] = [];
    let send: (text: string) => void = (text) => void early.push(text);
    let close = () => {};
    let ended = false;
    stop = studio.watch(id, {
      event: (event) => send(`data: ${JSON.stringify(event)}\n\n`),
      end: (error) => {
        send(`event: end\ndata: ${JSON.stringify({ error })}\n\n`);
        ended = true;
        close();
      },
    });
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const text of early) controller.enqueue(encoder.encode(text));
        if (ended) return controller.close();
        send = (text) => controller.enqueue(encoder.encode(text));
        close = () => controller.close();
      },
      cancel() {
        stop();
      },
    });
    return new Response(body, { headers: { "content-type": "text/event-stream", "cache-control": "no-store", "x-accel-buffering": "no" } });
  } catch (error) {
    return failure(error);
  }
}
