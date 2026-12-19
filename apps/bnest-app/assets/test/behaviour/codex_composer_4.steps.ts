import { readFileSync } from "node:fs";
import { declarationsFor, lengthPx, resolveVars } from "../support/shipped_css";
import { contrastRatio } from "./support/appearance";
import {
  CHAT_TEMPLATE,
  PHONE_WIDTH_PX,
  TOUCH_TARGET_PX,
  check,
  step,
} from "./codex_composer_support";
import { laidOut } from "./codex_composer_support_2";
import { TEXT_CONTRAST_MIN, ratioText } from "../support/wcag_contrast";

/** How far the options panel sits from the window's right edge. */
const OPTIONS_INSET_PX = 12;

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex header is compact on a phone
step("the brand link is not covered by any header control", () => {
  // The Playwright adapter hit-tests the brand link. Here the source order keeps every other control after the brand
  // on a phone (the layout has no CSS order overrides), and on a wide short window the row does not wrap, so no control
  // can start over the brand.
  const env = laidOut();
  if (env.width > PHONE_WIDTH_PX) {
    check(
      declarationsFor(".chat-header", env)["flex-wrap"] === "nowrap",
      "the header wraps on a wide short window",
    );
    return;
  }
  const source = readFileSync(CHAT_TEMPLATE, "utf8");
  const brand = source.indexOf("brand-identity");
  for (const role of [
    "chat-options-toggle",
    "repository-access",
    "model-badge",
  ]) {
    check(source.indexOf(role) > brand, `${role} is not after the brand`);
  }
  check(
    Number(declarationsFor(".brand-identity", env)["order"] ?? "0") === 0,
    "the brand link is moved in the row",
  );
});

step(
  "the repository access state and the model badge are visible without opening Options",
  () => {
    // Both sit in the header before the Options panel, so the panel's closed state never hides them. On a phone no
    // rule hides them either.
    const env = laidOut();
    if (env.width <= PHONE_WIDTH_PX) {
      for (const selector of [".chat-access", ".model-badge"]) {
        check(
          declarationsFor(selector, env)["display"] !== "none",
          `${selector} is hidden on a phone`,
        );
      }
    }
    const source = readFileSync(CHAT_TEMPLATE, "utf8");
    const badge = source.indexOf('class="model-badge"');
    const panel = source.indexOf('id="chat-options"');
    check(
      source.includes('data-role="repository-access"'),
      "no repository access state in the header",
    );
    check(
      badge !== -1 && panel !== -1 && badge < panel,
      "the model badge sits inside the Options panel",
    );
  },
);

step("the options panel has no fade over its controls", () => {
  // The scrolling row fades its right edge. The panel is not a scrolling row, so the fade must not reach it.
  const env = laidOut();
  check(
    declarationsFor(".chat-actions", env)["mask-image"] === "none",
    `the options panel keeps a fade: ${declarationsFor(".chat-actions", env)["mask-image"]}`,
  );
});

step("the options panel does not cover the repository access state", () => {
  // The panel hangs below the header, so it starts at the header's bottom edge and not over its controls.
  const env = laidOut();
  const top = declarationsFor(".chat-actions", env)["inset-block-start"] ?? "";
  check(
    top.includes("100%"),
    `the options panel starts at ${top}, not below the header`,
  );
  // On a phone the panel is hidden until the visitor opens it, so the panel's controls never cover the header.
  if (env.width <= PHONE_WIDTH_PX) {
    check(
      declarationsFor(".chat-actions", env)["display"] === "none",
      "the options panel is shown while closed",
    );
    check(
      declarationsFor(".chat-actions.is-open", env)["display"] === "flex",
      "an open options panel is not shown",
    );
  }
});

step(
  "the header holds the brand, the repository access state and the options button",
  () => {
    const source = readFileSync(CHAT_TEMPLATE, "utf8");
    for (const role of [
      "brand-identity",
      "chat-access",
      "chat-options-toggle",
    ]) {
      check(source.includes(role), `the header has no ${role}`);
    }
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex header controls are at least 44 pixels tall on a touch screen
step("the options button is at least 44 pixels across and tall", () => {
  const env = laidOut();
  const declared = declarationsFor(".chat-options-toggle", env);
  const height = lengthPx(resolveVars(declared["min-height"] ?? ""), env);
  const width = lengthPx(resolveVars(declared["min-width"] ?? ""), env);
  check(
    height >= TOUCH_TARGET_PX && width >= TOUCH_TARGET_PX,
    `the options button is ${width} by ${height} px`,
  );
});

step("the model selector is on screen in the options panel", () => {
  check(
    readFileSync(CHAT_TEMPLATE, "utf8").includes('id="model-picker"'),
    "no model picker in the panel",
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex options panel holds the model, the effort and Clear chat
step("the reasoning effort selector is on screen in the options panel", () => {
  check(
    readFileSync(CHAT_TEMPLATE, "utf8").includes('id="effort-picker"'),
    "no effort picker in the panel",
  );
});

step("the Clear chat control is on screen in the options panel", () => {
  check(
    /data-role="chat-options"[\s\S]*?data-role="clear-chat"/u.test(
      readFileSync(CHAT_TEMPLATE, "utf8"),
    ),
    "no Clear chat button after the options panel opens in chat_live.ex",
  );
});

step("the options panel is no wider than the screen", () => {
  const env = laidOut();
  const width = lengthPx(
    resolveVars(declarationsFor(".chat-actions", env)["width"] ?? ""),
    env,
  );
  check(
    width <= env.width,
    `the options panel is ${width} px on a ${env.width} px screen`,
  );
});

step(
  "the options panel keeps 12 pixels from the right edge of the screen",
  () => {
    // The header pads its edges by 0.75rem; the panel sits from the header's padding edge, so 0.75rem is the 12 pixel gap.
    const env = laidOut();
    const inset = lengthPx(
      resolveVars(
        declarationsFor(".chat-actions", env)["inset-inline-end"] ?? "",
      ),
      env,
    );
    check(
      inset === OPTIONS_INSET_PX,
      `the options panel is ${inset} px from the right edge`,
    );
  },
);

// A tap leaves :hover on the button, so the fill must come from the `(hover: hover)` rule and not the bare selector.
// Each step's expectation comes from the scenario's pointer, which the Given sets before this Then.
// The hint's text must read on the composer behind it (WCAG AA, 4.5 to 1), using the shipped colour tokens.
step(
  "the send shortcut hint has at least 4.5 to 1 contrast with the composer",
  () => {
    const env = laidOut();
    const ink = resolveVars(
      declarationsFor(".composer-hint", env)["color"] ?? "",
    );
    const background = resolveVars(
      declarationsFor(".composer", env)["background"] ?? "",
    );
    const ratio = contrastRatio(ink, background);
    check(
      ratio >= TEXT_CONTRAST_MIN,
      `the hint reads ${ratioText(ratio)} to 1 on the composer`,
    );
  },
);

step("the Clear chat button does not fill on hover", () => {
  const env = laidOut();
  check(env.coarse, "the scenario's pointer is not a touch pointer");
  const fill = declarationsFor(".clear-chat-button:hover", env)["background"];
  check(
    fill === undefined,
    `the Clear chat hover fill is ${fill} for a touch pointer`,
  );
});
