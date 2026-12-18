/** `work`, waited for at most `ms`: past that it fails with `words`, and whatever `work` answers later is dropped. */
export function within<T>(ms: number, work: Promise<T>, words: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(words)), ms);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}
