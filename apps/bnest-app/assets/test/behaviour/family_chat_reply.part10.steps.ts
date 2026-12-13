import { recall } from "./support/scenario_memory";
import {
  expect,
  messageElement,
  quoteIn,
  step,
} from "./family_chat_reply.part1.steps";

step("existing replies still render their quotes", () => {
  for (const key of ["firstReplyId", "secondReplyId"]) {
    const quote = quoteIn(messageElement(recall<string>(key)));
    expect(
      quote.textContent?.includes("Jam berapa?") === true,
      `the quote lost the original message text: ${JSON.stringify(quote.textContent)}`,
    );
  }
});
