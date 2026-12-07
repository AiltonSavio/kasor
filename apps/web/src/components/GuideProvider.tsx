"use client";

import { usePathname } from "next/navigation";
import {
  createContext,
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { browserStorage, createGuide, type GuideEnd, runWithGuide, type StoryId } from "@/lib/guideState";
import { storyToOffer } from "@/lib/guideStories";

/** The story itself, loaded when one opens: most visits never show one. */
const GuideStory = lazy(() => import("./GuideStory").then((m) => ({ default: m.GuideStory })));

type GuideApi = {
  openGuide: (story?: StoryId) => Promise<GuideEnd>;
  beforePurchase: () => Promise<"go" | "cancel">;
};

const GuideContext = createContext<GuideApi>({
  openGuide: async () => "skipped",
  beforePurchase: async () => "go",
});

export const useGuide = () => useContext(GuideContext);

export function GuideProvider({ children }: { children: ReactNode }) {
  const guides = useRef<Partial<Record<StoryId, ReturnType<typeof createGuide>>>>({});
  const guideFor = useCallback(
    (id: StoryId) => (guides.current[id] ??= createGuide(browserStorage(), id)),
    [],
  );
  const finish = useRef<((end: GuideEnd) => void) | undefined>(undefined);
  const [open, setOpen] = useState(0);
  const [story, setStory] = useState<StoryId>("borrow");
  const [purchase, setPurchase] = useState(false);

  const show = useCallback((id: StoryId, forPurchase: boolean) => {
    setStory(id);
    setPurchase(forPurchase);
    setOpen((n) => n + 1);
    return new Promise<GuideEnd>((resolve) => {
      finish.current = resolve;
    });
  }, []);

  const end = (how: GuideEnd) => {
    if (how !== "cancelled") guideFor(story).markSeen();
    setOpen(0);
    finish.current?.(how);
    finish.current = undefined;
  };

  const api = useMemo<GuideApi>(
    () => ({
      openGuide: (id = "borrow") => show(id, false),
      beforePurchase: async () =>
        (
          await runWithGuide(
            guideFor("borrow"),
            () => show("borrow", true),
            async () => "go" as const,
          )
        ).proceeded
          ? "go"
          : "cancel",
    }),
    [show, guideFor],
  );

  const pathname = usePathname();
  useEffect(() => {
    if (open) return;
    const offer = storyToOffer(pathname, (id) => !guideFor(id).shouldShow());
    if (offer) void show(offer, false);
  }, [pathname, open, guideFor, show]);

  const openedAt = useRef(pathname);
  const endOnNavigation = useEffectEvent(() => end(purchase ? "cancelled" : "skipped"));
  useEffect(() => {
    if (!open) {
      openedAt.current = pathname;
      return;
    }
    if (pathname !== openedAt.current) endOnNavigation();
  }, [pathname, open]);

  return (
    <GuideContext.Provider value={api}>
      {children}
      {open ? (
        <Suspense fallback={null}>
          <GuideStory key={open} story={story} purchase={purchase} onEnd={end} />
        </Suspense>
      ) : null}
    </GuideContext.Provider>
  );
}
