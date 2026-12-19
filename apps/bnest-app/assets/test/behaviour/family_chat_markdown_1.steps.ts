import {
  activePage,
  otherMember,
  post,
  rowFor,
  server,
  visitor,
  waitFor,
} from "./support/browser_room";
import { remember } from "./support/scenario_memory";
import { replyThroughMenu } from "./family_chat_reply.steps";
import { ownInlineContrast } from "../support/own_bubble";
import { asDom } from "../support/boundary";
import {
  OWN_INLINE_ELEMENTS,
  TWO_LINES,
  WIDE_MESSAGE,
  assertThat,
  linksIn,
  renderedBody,
  step,
  targetRow,
} from "./family_chat_markdown_support";
import { TEXT_CONTRAST_MIN, ratioText } from "../support/wcag_contrast";

// --- Given and When: who sent what -----------------------------------------------

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A new message keeps the focused message's content reachable
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A committed message is shown as formatted Markdown
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: An https image in a message is shown inline
step("{word} has sent the family chat message {string}", (sender, body) => {
  remember("markdownTarget", post({ body, sender: otherMember(sender) }).id);
});

step("{word} has sent a message typed on two lines", (sender) => {
  remember(
    "markdownTarget",
    post({ body: TWO_LINES, sender: otherMember(sender) }).id,
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A wide image or table fits a phone-width message
step("{word} has sent a wide image and a wide table", (sender) => {
  remember(
    "markdownTarget",
    post({ body: WIDE_MESSAGE, sender: otherMember(sender) }).id,
  );
});

step(
  "{word} sends the family chat message {string} while the visitor watches",
  async (sender, body) => {
    const message = post({ body, sender: otherMember(sender) });
    remember("markdownTarget", message.id);
    await waitFor(
      () => rowFor(message.id) !== null,
      "the live message to reach the room",
    );
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A message that is still sending is shown as typed
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A message that is still sending shows its diagram source as typed
step("the server holds the visitor's next message unanswered", () => {
  server().setSendOutcome(visitor().id, "hold");
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The quote card can be used from the keyboard
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Replying to a formatted message quotes plain text
step("the visitor replies to the message with {string}", async (body) => {
  await waitFor(() => targetRow() !== null, "the message to reply to");
  const id = await replyThroughMenu(asDom<HTMLElement>(targetRow()), body);
  if (id === null) {
    throw new Error("the room refused the reply");
  }
  remember("markdownTarget", id);
});

step(
  "the struck text, the link, the inline code, the quote and the table cell each have a contrast ratio of at least 4.5 to 1 on my own bubble",
  async () => {
    // The rendered own body must hold each element, or the contrast of a missing element would pass unseen. The
    // message renders once the server confirms it, so the page is waited on first.
    const { document } = activePage().window;
    await waitFor(
      () =>
        document.querySelector(
          ".family-chat-message--own .markdown-body del",
        ) !== null,
      "the own message's struck text is rendered",
    );
    for (const { label, selector } of OWN_INLINE_ELEMENTS) {
      assertThat(
        document.querySelector(`.family-chat-message--own ${selector}`) !==
          null,
        `${label} is not in the rendered own message`,
      );
    }
    for (const { label, selector } of OWN_INLINE_ELEMENTS) {
      const ratio = ownInlineContrast(selector);
      assertThat(
        ratio >= TEXT_CONTRAST_MIN,
        `${label} is ${ratioText(ratio)}:1 on the own bubble`,
      );
    }
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A formatted message that arrives live is formatted
step("the message shows {string} in bold", async (text) => {
  const body = await renderedBody();
  assertThat(
    [...body.querySelectorAll("strong")].some(
      (strong) => strong.textContent === text,
    ),
    `no bold ${JSON.stringify(text)} in ${body.innerHTML}`,
  );
});

step("the message links {string} to {string}", async (text, address) => {
  const body = await renderedBody();
  assertThat(
    linksIn(body).some(
      (link) =>
        link.textContent === text && link.getAttribute("href") === address,
    ),
    `no link ${JSON.stringify(text)} to ${address} in ${body.innerHTML}`,
  );
});

step("the message shows the text {string}", async (text) => {
  const body = await renderedBody();
  assertThat(
    body.textContent.includes(text),
    `the message reads ${JSON.stringify(body.textContent)}`,
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Raw HTML in a message is shown as text and never runs
step("the message contains no script or image element", async () => {
  const body = await renderedBody();
  assertThat(
    body.querySelector("script, img") === null,
    `the message holds ${body.innerHTML}`,
  );
});

step(
  "the message shows {string} as typed text with no formatting",
  async (text) => {
    const body = await renderedBody(false);
    assertThat(
      body.dataset["bodyFormat"] === "text",
      `the body is ${String(body.dataset["bodyFormat"])}, not text`,
    );
    assertThat(
      body.textContent === text && body.children.length === 0,
      `the body reads ${JSON.stringify(body.textContent)}`,
    );
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Typed line breaks in a message are kept
step("the message keeps its two lines on separate lines", async () => {
  const body = await renderedBody();
  const text = body.textContent.replaceAll(/\s+/gu, " ").trim();
  assertThat(body.querySelector("br") !== null, "no line break in the message");
  assertThat(
    text.includes("First line") && text.includes("Second line"),
    `the message reads ${JSON.stringify(text)}`,
  );
});

step("the message shows the image {string} from {string}", async (alt, src) => {
  const body = await renderedBody();
  const image = body.querySelector("img");
  assertThat(
    image?.getAttribute("alt") === alt && image.getAttribute("src") === src,
    `the message shows ${body.innerHTML}`,
  );
});

step("the message shows no image", async () => {
  const body = await renderedBody();
  assertThat(
    body.querySelector("img") === null,
    `the message shows an image: ${body.innerHTML}`,
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Links in a message open in a new tab
step("the links in the message open in a new tab", async () => {
  const body = await renderedBody();
  const links = linksIn(body);
  assertThat(links.length > 0, "the message has no link");
  for (const link of links) {
    assertThat(
      link.getAttribute("target") === "_blank" &&
        (link.getAttribute("rel") ?? "").includes("noopener"),
      `the link ${link.outerHTML} does not open in a new tab`,
    );
  }
});
