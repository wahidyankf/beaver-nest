import { expect } from "vitest";
import {
  contrastRatio,
  declarationsFor,
  lengthPx,
  cornerRadii,
  resolveVars,
} from "../support/shipped_css";
import {
  TOUCH_TARGET_PX,
  laidOut,
  pixels,
  step,
} from "./codex_layout.part1.steps";
import {
  codexTemplateIndex,
  headerKeepsControlsOnRows,
} from "./codex_layout.part3.steps";
import {
  ATTACH_TOGGLE,
  COMPOSER_TEXTAREA,
  SEND_BUTTON,
} from "./codex_layout.part5.steps";

step("the Codex header keeps its controls on wrapping rows", () => {
  headerKeepsControlsOnRows(laidOut());
});

// The 110 pixel limit is measured in Chromium (codex-header-height.steps.ts). Here the shipped rules that make it true:
// the header's height follows its rows, and its rows wrap on a phone, so no fixed height can hold a third row. The
// number 110 is not read here: the unit layer cannot bound a height in pixels, so it checks the rule, not the limit.
step("the Codex header is at most 110 pixels tall", () => {
  const env = laidOut();
  const header = declarationsFor(".chat-header", env);
  if (env.width <= 767) {
    // A phone: the rows wrap, so the height follows them and no fixed height can hold a third row.
    expect(header["height"], "the header has a fixed height on a phone").toBe(
      "auto",
    );
    expect(header["flex-wrap"], "the header rows do not wrap on a phone").toBe(
      "wrap",
    );
  } else {
    // A short landscape window keeps one row, whose fixed height must stay within the limit.
    const height = lengthPx(resolveVars(header["height"] ?? ""), env);
    expect(
      height,
      "the one-row header is taller than 110 px",
    ).toBeLessThanOrEqual(110);
  }
});

step("the Codex header keeps its controls on a small phone", () => {
  headerKeepsControlsOnRows(laidOut());
});

step("the Send button is beside the message box", () => {
  const composer = declarationsFor(".composer", laidOut());
  expect(composer["display"], ".composer is not a grid").toBe("grid");
  expect(
    composer["grid-template-columns"],
    "the Send button does not share the composer's row",
  ).toBe("minmax(0, 1fr) auto");
  const composerAt = codexTemplateIndex('class="composer"');
  const box = codexTemplateIndex('data-role="chat-composer"');
  const send = codexTemplateIndex('"composer-send"');
  expect(
    composerAt < box && box < send,
    "the Send button is not in the composer after the message box",
  ).toBe(true);
});

step("a Codex conversation holds three short messages", () => {
  // The three messages are sent in the browser (codex-phone-layout.steps.ts). Here the precondition the layout rules
  // need: the conversation is rendered above the composer, so its messages are the room the rules measure.
  const conversation = codexTemplateIndex('id="chat-conversation"');
  const composer = codexTemplateIndex('id="chat-composer-form"');
  expect(
    conversation >= 0 && conversation < composer,
    "the conversation is not rendered above the composer in chat_live.ex",
  ).toBe(true);
});

// --- Then: the Send button, the box's resize handle and placeholder, and the Send colour (ADR 005) ---------
// The rendered edges are measured by the Playwright adapter. Here the shipped rules must put Send on the box's last
// edge: the field wrapper has no bottom margin, its label and the box are blocks, and the row aligns its items to the end.
step(
  "the Send button's top and bottom edges are within 1 pixel of the message box's",
  () => {
    const env = laidOut();
    expect(
      pixels(
        declarationsFor(".composer .fieldset", env)["margin-bottom"],
        "the field wrapper's bottom margin",
        env,
      ),
    ).toBe(0);
    expect(declarationsFor(".composer .fieldset > label", env)["display"]).toBe(
      "block",
    );
    expect(
      pixels(
        declarationsFor(".composer .fieldset", env)["padding-bottom"],
        "the field wrapper's bottom padding",
        env,
      ),
    ).toBe(0);
    expect(declarationsFor(".composer textarea", env)["display"]).toBe("block");
    expect(declarationsFor(".composer", env)["align-items"]).toBe("end");
    // At rest the box and Send share one height, so their top edges match as well as their bottom edges.
    const boxHeight = pixels(
      declarationsFor(".composer textarea", env)["min-height"],
      "the message box's resting height",
      env,
    );
    expect(
      pixels(
        declarationsFor(".send-button", env)["min-height"],
        "the Send button's resting height",
        env,
      ),
    ).toBe(boxHeight);
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Attach, the message box and Send share one height at rest
step("the Attach button, the message box and Send share one height", () => {
  // Attach and Send declare one min-height at every breakpoint, equal to the message box's resting min-height, so at
  // rest their top and bottom edges coincide. The rendered edges are measured by the Playwright adapter.
  const env = laidOut();
  const send = pixels(
    declarationsFor(SEND_BUTTON, env)["min-height"],
    "the Send button's height",
    env,
  );
  expect(
    pixels(
      declarationsFor(ATTACH_TOGGLE, env)["min-height"],
      "the Attach button's height",
      env,
    ),
  ).toBe(send);
  expect(
    pixels(
      declarationsFor(COMPOSER_TEXTAREA, env)["min-height"],
      "the message box's resting height",
      env,
    ),
  ).toBe(send);
  expect(send).toBeGreaterThanOrEqual(TOUCH_TARGET_PX);
});

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The empty Codex message box keeps its resting height with a wide font
step(
  "the empty Codex message box keeps its resting height with a wide font",
  () => {
    // A wide font can wrap the placeholder onto more lines than the box has room for, and field-sizing counts every
    // line, so the empty box would grow past its resting min-height. The shipped placeholder rule keeps it on one line
    // with its overflow cut. The rendered height is measured in Chromium by bnest-app-fe-e2e.
    const placeholder = declarationsFor(
      ".composer textarea::placeholder",
      laidOut(),
    );
    expect(placeholder["white-space"], "the placeholder's white-space").toBe(
      "nowrap",
    );
    expect(placeholder["overflow"], "the placeholder's overflow").toBe(
      "hidden",
    );
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Attach and Send keep one height with photos and a refusal
step("the Attach button and Send share their top and bottom edges", () => {
  const env = laidOut();
  expect(
    pixels(
      declarationsFor(ATTACH_TOGGLE, env)["min-height"],
      "the Attach button's height",
      env,
    ),
  ).toBe(
    pixels(
      declarationsFor(SEND_BUTTON, env)["min-height"],
      "the Send button's height",
      env,
    ),
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Attach button, the message box and Send keep a gap on a short window
step(
  "the Attach button, the message box and Send keep at least {int} pixels between them",
  (minimum) => {
    const env = laidOut();
    expect(
      pixels(
        declarationsFor(".composer", env)["column-gap"],
        "the composer's column gap",
        env,
      ),
    ).toBeGreaterThanOrEqual(Number(minimum));
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex message box has no resize handle
step("the Codex message box has no resize handle", () => {
  expect(declarationsFor(".composer textarea", laidOut())["resize"]).toBe(
    "none",
  );
});

step(
  "the Codex message box placeholder has at least 4.5 to 1 contrast with the box",
  () => {
    const env = laidOut();
    const ink = resolveVars(
      declarationsFor(".composer textarea::placeholder", env)["color"] ?? "",
    );
    const background = resolveVars(
      declarationsFor(".composer textarea", env)["background"] ?? "",
    );
    expect(
      contrastRatio(ink, background),
      `${ink} on ${background}`,
    ).toBeGreaterThanOrEqual(4.5);
  },
);

step(
  "the Codex Send button has the same background as the Family Chat Send button",
  () => {
    const env = laidOut();
    const codex = resolveVars(
      declarationsFor(".send-button", env)["background"] ?? "",
    );
    const family = resolveVars(
      declarationsFor(".family-chat-send", env)["background"] ?? "",
    );
    expect(codex, "the Codex Send button background").not.toBe("");
    expect(codex).toBe(family);
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex Send button has four equal round corners that match the Family Chat Send button
step("the Codex Send button has four equal corner radii", () => {
  const radius = resolveVars(
    declarationsFor(".send-button", laidOut())["border-radius"] ?? "",
  );
  expect(radius, "the Codex Send button border-radius").not.toBe("");
  const [topLeft, topRight, bottomRight, bottomLeft] = cornerRadii(radius);
  expect([topRight, bottomRight, bottomLeft]).toEqual([
    topLeft,
    topLeft,
    topLeft,
  ]);
});

step(
  "the Codex Send button has the same corner radius as the Family Chat Send button",
  () => {
    const env = laidOut();
    const codex = resolveVars(
      declarationsFor(".send-button", env)["border-radius"] ?? "",
    );
    const family = resolveVars(
      declarationsFor(".family-chat-send", env)["border-radius"] ?? "",
    );
    expect(codex, "the Codex Send button border-radius").not.toBe("");
    expect(codex).toBe(family);
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex Send button and the Family Chat Send button share one colour
step("the Codex Send button text meets the contrast target", () => {
  const declared = declarationsFor(".send-button", laidOut());
  const ratio = contrastRatio(
    resolveVars(declared["background"] ?? ""),
    resolveVars(declared["color"] ?? ""),
  );
  expect(ratio).toBeGreaterThanOrEqual(4.5);
});
