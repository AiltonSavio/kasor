import { notifyManager } from "@tanstack/react-query";

// The data cache tells screens about new answers on a zero-delay timer; tests with a manual clock would never see them.
notifyManager.setScheduler(queueMicrotask);
