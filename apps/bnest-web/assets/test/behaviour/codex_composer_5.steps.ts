import { readFileSync } from "node:fs";
import { declarationsFor, lengthPx, resolveVars } from "../support/shipped_css";
import { remember } from "./support/scenario_memory";
import { templateFor } from "./support/appearance";
import {
  TOUCH_TARGET_PX,
  check,
  click,
  currentPage,
  step,
} from "./codex_composer_support";
import { colourOf, contrastOf, laidOut } from "./codex_composer_support_2";
import {
  NON_TEXT_CONTRAST_MIN,
  TEXT_CONTRAST_MIN,
  ratioText,
} from "../support/wcag_contrast";

step("the Clear chat button fills on hover", () => {
  const env = laidOut();
  check(!env.coarse, "the scenario's pointer is not a fine pointer");
  const fill = declarationsFor(".clear-chat-button:hover", env)["background"];
  check(
    fill !== undefined,
    "the Clear chat hover fill is absent for a fine pointer",
  );
});

step("every options panel control is at least 44 pixels tall", () => {
  const env = laidOut();
  const height = lengthPx(
    resolveVars(
      declarationsFor(".chat-actions select", env)["min-height"] ?? "",
    ),
    env,
  );
  check(
    height >= TOUCH_TARGET_PX,
    `the options controls are ${height} px tall`,
  );
});

step("the Codex options panel is closed", () => {
  check(
    currentPage()
      .document.querySelector("[data-role='chat-options']")
      ?.classList.contains("is-open") !== true,
    "the options panel is still open",
  );
});

step("the Options button reports it is closed", () => {
  check(
    currentPage()
      .document.querySelector("[data-role='chat-options-toggle']")
      ?.getAttribute("aria-expanded") === "false",
    "the Options button still says it is open",
  );
});

step("the visitor taps the message box", () => {
  click("[data-role='chat-composer']");
});

step(
  "the Show raw label is at least 4.5 to 1 against the visitor's bubble",
  () => {
    const env = laidOut();
    const bubble = declarationsFor(".message-visitor", env);
    const ratio = contrastOf(
      colourOf(declarationsFor(".own-raw-toggle", env)["color"], bubble),
      colourOf(bubble["background"], bubble),
    );
    check(
      ratio >= TEXT_CONTRAST_MIN,
      `the Show raw label is ${ratioText(ratio)} to 1`,
    );
  },
);

step(
  "the Show raw focus ring is at least 3 to 1 against the visitor's bubble",
  () => {
    const env = laidOut();
    const bubble = declarationsFor(".message-visitor", env);
    const ratio = contrastOf(
      colourOf(bubble["--chat-focus-ring"], bubble),
      colourOf(bubble["background"], bubble),
    );
    check(
      ratio >= NON_TEXT_CONTRAST_MIN,
      `the Show raw focus ring is ${ratioText(ratio)} to 1`,
    );
  },
);

step("an approved admin opens {string}", (pathname) => {
  // The page is served by this template; a scenario on a route with no template is an error, not a pass.
  check(
    readFileSync(templateFor(pathname), "utf8").length > 0,
    `no template serves ${pathname}`,
  );
  remember("openedPath", pathname);
});

step("the visitor's pointer is a fine pointer", () => {
  remember("codexCoarse", false);
});

step("the visitor opens the Codex options panel", () => {
  click("[data-role='chat-options-toggle']");
  check(
    currentPage()
      .document.querySelector("[data-role='chat-options']")
      ?.classList.contains("is-open") === true,
    "the options panel did not open",
  );
});
