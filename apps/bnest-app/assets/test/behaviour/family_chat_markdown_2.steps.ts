import { computedStyleOf, device } from "./support/browser_room";
import { asDom } from "../support/boundary";
import {
  PHONE_WIDTH_PX,
  assertThat,
  quoteOf,
  renderedBody,
  step,
  targetRow,
} from "./family_chat_markdown_support";

step("the message fits the phone width", async () => {
  const body = await renderedBody();
  const bubble = targetRow()?.querySelector<HTMLElement>(
    ".family-chat-message-bubble",
  );
  if (!bubble) {
    throw new Error("the message has no bubble");
  }
  assertThat(
    device().viewport.width === PHONE_WIDTH_PX,
    "the viewport is not 390",
  );
  // The wide table and image stay inside their bubble, which may shrink below its content.
  const table = body.querySelector<HTMLElement>("table");
  if (!table) {
    throw new Error("the message has no table");
  }
  assertThat(bubble.contains(table), "the table is outside its bubble");
  assertThat(
    computedStyleOf(bubble).getPropertyValue("min-width") === "0",
    "the bubble does not allow shrinking",
  );
  assertThat(
    computedStyleOf(table).getPropertyValue("overflow-x") === "auto",
    "the table does not scroll inside the bubble",
  );
  const image = body.querySelector<HTMLElement>("img");
  if (!image) {
    throw new Error("the message has no image");
  }
  assertThat(bubble.contains(image), "the image is outside");
  assertThat(
    computedStyleOf(image).getPropertyValue("max-width") === "100%",
    "the image is not limited to the bubble width",
  );
});

step("the image in the message loads", async () => {
  // This layer reads that the image element carries its address; the request and the decoded size
  // (`naturalWidth`) are the Playwright adapter's.
  const body = await renderedBody();
  const image = body.querySelector("img");
  assertThat(
    image !== null && (image.getAttribute("src") ?? "") !== "",
    "the message shows no image to load",
  );
});

step("the reply quotes {string} as plain text", async (text) => {
  await renderedBody();
  const quote = quoteOf(asDom<HTMLElement>(targetRow()));
  const preview = quote.querySelector<HTMLElement>(
    '[data-role="family-chat-message-quote-preview"]',
  );
  assertThat(preview !== null, "the quote has no preview");
  assertThat(
    preview?.textContent === text && preview.children.length === 0,
    `the quote reads ${JSON.stringify(preview?.textContent)}`,
  );
});

step("the quote contains no link", async () => {
  await renderedBody();
  const quote = quoteOf(asDom<HTMLElement>(targetRow()));
  assertThat(
    quote.querySelector("a, strong, em, code, img, del") === null,
    `the quote holds ${quote.innerHTML}`,
  );
});
