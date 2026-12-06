import { publicPolicy } from "../src/server/publicCache";

/** One named market (or the list) per object. Buffer JSON so concurrent readers each get their own body. */
export function marketAnswers(now = Date.now) {
  type Answer = { text: string; status: number; expires: number };
  let kept: Answer | undefined;
  let pending: Promise<Answer> | undefined;
  return async (read: () => Promise<Response>): Promise<Response> => {
    async function load() {
      const response = await read();
      const share =
        response.status === 200 && /\bs-maxage=5\b/.test(response.headers.get("cache-control") ?? "");
      const answer = {
        text: await response.text(),
        status: response.status,
        expires: share ? now() + 5000 : 0,
      };
      if (share) kept = answer;
      return answer;
    }
    let answer = kept;
    if (!answer || now() >= answer.expires) {
      pending ??= load().finally(() => {
        pending = undefined;
      });
      answer = await pending;
    }
    const seconds = Math.floor((answer.expires - now()) / 1000);
    return new Response(answer.text, {
      status: answer.status,
      headers: {
        "content-type": "application/json",
        "cache-control": answer.status === 200 ? publicPolicy(seconds - 1) : "no-store",
      },
    });
  };
}
