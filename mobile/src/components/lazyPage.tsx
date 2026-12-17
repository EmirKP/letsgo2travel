import { lazy, useState, type ComponentType } from "react";

/** A press can warm the next page without mounting it or fetching user data.
 * The renderer stays fixed for the lifetime of the page, even if the import
 * completes between two renders. An unprepared visit still uses Suspense. */
export function lazyPage<Props extends object>(load: () => Promise<{ default: ComponentType<Props> }>) {
  let pending: ReturnType<typeof load> | undefined;
  let ready: ComponentType<Props> | undefined;
  function request() {
    return pending ??= load().then(module => {
      ready = module.default;
      return module;
    }, error => {
      pending = undefined;
      throw error;
    });
  }

  const Cold = lazy(request);
  function Page(props: Props) {
    const [Screen] = useState<ComponentType<Props>>(() => ready ?? Cold);
    return <Screen {...props} />;
  }
  Page.prepare = () => { void request().catch(() => {}); };
  return Page;
}
