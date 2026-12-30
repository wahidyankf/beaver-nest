// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for `js/logout.js`: logging out removes this
// member's queued family-chat messages from the device before the session
// ends, and never blocks the log-out itself.

import { afterEach, describe, expect, it, beforeEach, vi } from "vitest";
import { wireLogoutQueueClearing } from "../../js/logout.js";

const USER = "test-user-logout-1";

function renderLogoutForm(userId: string | null = USER): HTMLFormElement {
  document.body.innerHTML = `
    <form action="/logout" method="post" data-role="logout"
      ${userId === null ? "" : `data-current-user-id="${userId}"`}>
      <button type="submit">Log out</button>
    </form>`;
  const form = document.querySelector("form");
  if (!form) {
    throw new Error("no form rendered");
  }
  return form;
}

/**
 * Records the order the browser saw things happen in.
 *
 * @param {HTMLFormElement} form - The log-out form.
 * @param {(event: string) => void} record - Records what happened, in order.
 */
function trackSubmit(
  form: HTMLFormElement,
  record: (event: string) => void,
): void {
  form.submit = () => {
    record("submitted");
  };
}

async function submit(form: HTMLFormElement): Promise<boolean> {
  const event = new Event("submit", { bubbles: true, cancelable: true });
  form.dispatchEvent(event);
  return event.defaultPrevented;
}

// The most timer turns a test waits for the page to settle.
const MAX_TURNS = 200;

async function until(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < MAX_TURNS; attempt += 1) {
    if (predicate()) {
      return;
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- each turn lets the queued work run before the next check, so the turns cannot overlap
    await vi.advanceTimersByTimeAsync(1);
  }
  throw new Error("timed out");
}

afterEach(() => {
  document.body.innerHTML = "";
});

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("wireLogoutQueueClearing: clearing before the request", () => {
  it("clears the member's queue before the log-out request is sent", async () => {
    const events: string[] = [];
    const form = renderLogoutForm();
    trackSubmit(form, (event) => {
      events.push(event);
    });
    wireLogoutQueueClearing({
      persistence: {
        clearUser: async (userId: string) => {
          await Promise.resolve();
          events.push(`cleared ${userId}`);
        },
      },
    });

    expect(await submit(form)).toBe(true);
    await until(() => events.includes("submitted"));

    expect(events).toEqual([`cleared ${USER}`, "submitted"]);
  });
  it("still logs out when the device refuses to clear", async () => {
    const events: string[] = [];
    const form = renderLogoutForm();
    trackSubmit(form, (event) => {
      events.push(event);
    });
    wireLogoutQueueClearing({
      persistence: {
        clearUser: async () => {
          throw new Error("storage unavailable");
        },
      },
    });

    await submit(form);
    await until(() => events.includes("submitted"));

    expect(events).toEqual(["submitted"]);
  });
});

describe("wireLogoutQueueClearing: a stuck clear and repeat presses", () => {
  it("does not hold the log-out hostage to a clear that never finishes", async () => {
    const events: string[] = [];
    const form = renderLogoutForm();
    trackSubmit(form, (event) => {
      events.push(event);
    });
    wireLogoutQueueClearing({
      persistence: {
        clearUser: async () =>
          new Promise<void>(() => {
            // Never settles, so the call stays pending.
          }),
      },
      timeoutMs: 5,
    });

    await submit(form);
    await until(() => events.includes("submitted"));

    expect(events).toEqual(["submitted"]);
  });
  it("submits only once however many times it is pressed", async () => {
    const events: string[] = [];
    const form = renderLogoutForm();
    const clearMs = 5;
    const laterMs = 20;
    trackSubmit(form, (event) => {
      events.push(event);
    });
    wireLogoutQueueClearing({
      persistence: {
        clearUser: async () => {
          await vi.advanceTimersByTimeAsync(clearMs);
        },
      },
    });

    await submit(form);
    expect(await submit(form)).toBe(true);
    await until(() => events.includes("submitted"));
    await vi.advanceTimersByTimeAsync(laterMs);

    expect(events).toEqual(["submitted"]);
  });
});

describe("wireLogoutQueueClearing: forms and pages", () => {
  it("leaves a log-out form that names no member to submit on its own", async () => {
    const form = renderLogoutForm(null);
    let cleared = false;
    wireLogoutQueueClearing({
      persistence: {
        clearUser: async () => {
          cleared = true;
        },
      },
    });

    expect(await submit(form)).toBe(false);
    expect(cleared).toBe(false);
  });
  it("does nothing on a page without a log-out form", () => {
    document.body.innerHTML = "<main></main>";

    expect(() => {
      wireLogoutQueueClearing({
        persistence: {
          clearUser: async () => {
            // Clearing succeeds at once.
          },
        },
      });
    }).not.toThrow();
  });
});
