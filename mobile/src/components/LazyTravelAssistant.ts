import { lazyPage } from "./lazyPage";

// Shared with the Tools tab so the directory and its shell load in parallel.
// Opening just the phrase book still doesn't request the directory.
export const LazyTravelAssistant = lazyPage(async () => ({
  default: (await import("./TravelAssistant")).TravelAssistant,
}));
