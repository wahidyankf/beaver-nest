import type {
  Browser,
  BrowserContext,
  BrowserContextOptions,
} from "@playwright/test";

// The denial wrapper (tools/run-integration-denied.sh) exports this variable as "1" when it runs the suite inside
// `bwrap --unshare-net`.
const networkDeniedVariable = "BNEST_NETWORK_DENIED";

// Runs in every document before the page's own scripts. Chromium reports navigator.onLine false in a network namespace
// that has only the loopback interface, so the app would show its offline banner and hold every send. The app still
// reaches its own server over loopback, so under denial the page reports online unless a test has emulated offline.
const reportOnlineScript = `
Object.defineProperty(Navigator.prototype, "onLine", {
  configurable: true,
  get() {
    return globalThis.bnestEmulatedOffline !== true;
  },
});
`;

export function networkDenied(
  environment: NodeJS.ProcessEnv = process.env,
): boolean {
  return environment[networkDeniedVariable] === "1";
}

// Makes every context of `browser` report navigator.onLine true under denial. Outside denial it changes nothing.
//
// Playwright's setOffline(false) cannot do this on its own: it clears the emulation, so Chromium falls back to the
// loopback-only state. The wrapper therefore keeps the emulated state itself. setOffline still reaches Chromium, so
// requests still fail while offline. The wrapper also tells the open pages about each change, because Chromium
// fires no online or offline event when the namespace is offline both before and after the change.
export function reportLoopbackOnline(browser: Browser): Browser {
  if (!networkDenied()) {
    return browser;
  }
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (
    options?: BrowserContextOptions,
  ): Promise<BrowserContext> => {
    const context = await newContext(options);
    await reportOnlineInContext(context);
    return context;
  };
  return browser;
}

async function reportOnlineInContext(context: BrowserContext): Promise<void> {
  await context.addInitScript(reportOnlineScript);
  const setOffline = context.setOffline.bind(context);
  let offline = false;
  context.setOffline = async (value: boolean): Promise<void> => {
    await setOffline(value);
    if (value === offline) {
      return;
    }
    offline = value;
    // Documents loaded later read this value before their own scripts run.
    await context.addInitScript(`globalThis.bnestEmulatedOffline = ${value};`);
    // Open pages get the new state now. A page closed in the meantime has nothing to tell, so its error is ignored.
    await Promise.all(
      context.pages().map((page) =>
        page
          .evaluate((state: boolean) => {
            (
              globalThis as { bnestEmulatedOffline?: boolean }
            ).bnestEmulatedOffline = state;
            globalThis.dispatchEvent(new Event(state ? "offline" : "online"));
          }, value)
          .catch(() => null),
      ),
    );
  };
}
