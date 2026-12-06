// The little of the Workers runtime that `worker/index.ts` uses. The app is type-checked as a browser and Node program,
// and Cloudflare's own types redeclare `Request` and `Response`, so the whole set cannot be loaded beside it.
declare module "cloudflare:workers" {
  export type DurableStorage = {
    get<T>(key: string): Promise<T | undefined>;
    put(key: string, value: unknown): Promise<void>;
    delete(key: string): Promise<boolean>;
    deleteAll(): Promise<void>;
    setAlarm(at: number): Promise<void>;
  };
  export abstract class DurableObject {
    protected ctx: { storage: DurableStorage; waitUntil(work: Promise<unknown>): void };
    protected env: unknown;
  }
}

declare class HTMLRewriter {
  on(
    selector: string,
    handlers: { element(element: { setAttribute(name: string, value: string): void }): void },
  ): this;
  transform(response: Response): Response;
}
