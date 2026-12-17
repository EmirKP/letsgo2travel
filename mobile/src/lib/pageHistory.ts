type Page = { view: string; tab: string; cityCode?: string; budgetCityQuery?: string };
type Write = { page: Page; url: string; replace: boolean };
type RestorePage = (event: Pick<PopStateEvent, "state">) => void;

// The host may evict its oldest entries or briefly refuse same-document
// writes. Keep one latest destination while limited, never a stack of taps.
export function createPageHistory(host: Window) {
  const history = host.history;
  let depth = 0;
  let first = 0;
  let waiting: Write | undefined;
  let timer: number | undefined;
  let restore: RestorePage | undefined;

  function cancel() {
    if (timer !== undefined) host.clearTimeout(timer);
    timer = undefined;
    waiting = undefined;
  }

  function flush(attempt = 0) {
    timer = undefined;
    if (!waiting) return;
    const { page, url, replace } = waiting;
    const next = replace ? depth : depth + 1;
    try {
      history[replace ? "replaceState" : "pushState"]({ ...page, depth: next }, "", url);
    } catch (error) {
      if ((error as { name?: string })?.name !== "SecurityError") throw error;
      // WebKit can reject a burst of rapid switches. Keep the selected
      // page interactive and bound the retries even if the document closes.
      if (attempt < 5) timer = host.setTimeout(() => flush(attempt + 1), 400 * 2 ** attempt);
      return;
    }
    waiting = undefined;
    depth = next;
    // A Back traversal does not shorten history.length. Only update the
    // lower bound after writing, including when branching after Back.
    if (history.length > 0) first = Math.max(first, next + 1 - history.length);
  }

  return {
    get current() { return Math.max(0, depth - first) + (waiting && !waiting.replace ? 1 : 0); },
    // During a deferred write, a second city or budget selection must be
    // compared with what is onscreen, not the previous address.
    get url() { return waiting?.url ?? host.location.href; },
    get budgetCityQuery() { return waiting ? waiting.page.budgetCityQuery : history.state?.budgetCityQuery; },
    start(initial: number, onRestore: RestorePage) {
      depth = initial;
      first = 0;
      restore = onRestore;
      return () => { cancel(); restore = undefined; };
    },
    write(page: Page, url: string, replace = false) {
      const same = waiting && host.location.hash === url && history.state?.view === page.view && history.state?.tab === page.tab
        && history.state?.budgetCityQuery === page.budgetCityQuery;
      if (same) { cancel(); return; }
      // Replacing a queued push must not replace the page it came from.
      waiting = { page, url, replace: replace && (!waiting || waiting.replace) };
      if (timer === undefined) flush();
    },
    arrive(value: unknown) {
      cancel();
      const next = typeof value === "number" && Number.isInteger(value) ? Math.max(0, value) : Math.max(0, depth - 1);
      const direction = next > depth ? "forward" : "back";
      depth = next;
      return direction;
    },
    back() {
      if (waiting && !waiting.replace && restore) {
        // The displayed destination has not taken a history slot yet.
        // Restore the last committed page without skipping it.
        restore({ state: history.state });
      } else {
        cancel();
        history.back();
      }
    },
  };
}
