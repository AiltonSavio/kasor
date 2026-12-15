import { type ComponentType, lazy, useState } from "react";

/**
 * A lazily loaded component that can be loaded ahead: once `load()` has resolved, its first render draws at once and
 * never shows the Suspense fallback. Not loaded ahead, it behaves as `lazy` does.
 */
export function preloadable<P extends object>(loader: () => Promise<ComponentType<P>>) {
  let loaded: ComponentType<P> | undefined;
  let loading: Promise<ComponentType<P>> | undefined;
  const load = () => {
    loading ??= loader().then(
      (component) => {
        loaded = component;
        return component;
      },
      (error: unknown) => {
        loading = undefined;
        throw error;
      },
    );
    return loading;
  };
  const Lazy = lazy(() => load().then((component) => ({ default: component })));
  // biome-ignore lint/correctness/noComponentHookFactories: made once per module, like `lazy`, never during a render
  function Preloadable(props: P) {
    // Chosen once per mount: a component that began lazy stays lazy, so loading never remounts it.
    const [Ready] = useState(() => loaded);
    const Drawn = (Ready ?? Lazy) as ComponentType<P>;
    return <Drawn {...props} />;
  }
  return Object.assign(Preloadable, { load });
}
