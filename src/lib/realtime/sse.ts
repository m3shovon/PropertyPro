import { subscribe, type RealtimeEvent } from "./bus";

const HEARTBEAT_MS = 25_000;

export function createSseStream(
  signal: AbortSignal,
  filter: (event: RealtimeEvent) => boolean
): Response {
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    start(controller) {
      let closed = false;
      let heartbeat: ReturnType<typeof setInterval> | null = null;
      let unsubscribeListener: (() => void) | null = null;

      const cleanup = () => {
        if (heartbeat) {
          clearInterval(heartbeat);
          heartbeat = null;
        }
        unsubscribeListener?.();
        unsubscribeListener = null;
      };

      const send = (data: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify(data)}\n\n`)
          );
        } catch {
          closed = true;
          cleanup();
        }
      };

      const sendComment = (text: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`: ${text}\n\n`));
        } catch {
          closed = true;
          cleanup();
        }
      };

      send({ type: "ready" });
      if (closed) return;

      unsubscribeListener = subscribe((event) => {
        if (filter(event)) send(event);
      });

      heartbeat = setInterval(() => sendComment("ping"), HEARTBEAT_MS);

      const close = () => {
        if (closed) {
          cleanup();
          return;
        }
        closed = true;
        cleanup();
        try {
          controller.close();
        } catch {
          // ignore
        }
      };

      if (signal.aborted) {
        close();
      } else {
        signal.addEventListener("abort", close, { once: true });
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
