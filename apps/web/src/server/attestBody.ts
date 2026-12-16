const MAX_BYTES = 16 * 1024;

export function unexpectedField() {
  return Response.json(
    {
      ok: false,
      kind: "refused",
      reason: "invalid-request",
      message: "The request carries a field that is not allowed.",
    },
    { status: 422 },
  );
}

const tooLarge = () =>
  Response.json({ ok: false, kind: "refused", reason: "invalid-request" }, { status: 413 });

/** Count bytes as they arrive because a streamed request may have no declared length. */
export async function attestBody<T>(request: Request): Promise<T | undefined | Response> {
  if (Number(request.headers.get("content-length")) > MAX_BYTES) return tooLarge();
  const reader = request.body?.getReader();
  if (!reader) return;
  const bytes = new Uint8Array(MAX_BYTES);
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.byteLength > MAX_BYTES) {
        void reader.cancel().catch(() => undefined);
        return tooLarge();
      }
      bytes.set(value, size);
      size += value.byteLength;
    }
    const body = JSON.parse(new TextDecoder().decode(bytes.subarray(0, size)));
    if (body && typeof body === "object" && !Array.isArray(body)) return body as T;
  } catch {
    return undefined;
  } finally {
    reader.releaseLock();
  }
}
