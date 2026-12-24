import { readFileSync } from "node:fs";
import path from "node:path";
import { expect } from "@playwright/test";
import {
  judgeDocument,
  liveProblems,
  parseFrame,
  previousRevisionFixture,
  replyRefusals,
  subscriptionRefusals,
} from "./family-chat-previous-revision-judge";
import type { Refusal } from "./family-chat-previous-revision-judge";
import { repositoryRoot } from "./routed-rollout-env";

// Support for the earlier-revision scenarios in family-chat-rollback-floor.steps.ts: the held browser's GraphQL wire
// (HTTP and socket) replays the previous bundle's documents, judges each against the frozen schema, and logs answers.

const FIXTURE =
  "apps/bnest-app/assets/test/support/family_chat_previous_revision.json";
const PREVIOUS_REVISION = previousRevisionFixture(
  JSON.parse(readFileSync(path.join(repositoryRoot, FIXTURE), "utf8")),
);

/** What a route answers the page with: a live answer, or a body the wire writes itself. */
export type WireFulfilment<Answer extends WireResponse> =
  | Readonly<{ response: Answer }>
  | Readonly<{ body: string; contentType: string; status: number }>;

/** A live answer, as the wire reads it: a Playwright API response, or a test double of one. */
export interface WireResponse {
  readonly ok: () => boolean;
  readonly status: () => number;
  readonly text: () => Promise<string>;
}

/** The parts of a Playwright route the wire uses, so a test double can stand in for one. */
export interface WireRoute<Answer extends WireResponse> {
  readonly abort: () => unknown;
  readonly continue: (options?: Readonly<{ postData: string }>) => unknown;
  readonly fetch: (options: Readonly<{ postData: string }>) => Promise<Answer>;
  readonly fulfill: (options: WireFulfilment<Answer>) => unknown;
  readonly request: () => { readonly postData: () => string | null };
}

type MessageHandler = (message: string | Buffer) => void;

/** The parts of a Playwright web socket route the wire uses. */
export interface WireSocket {
  readonly connectToServer: () => {
    readonly onMessage: (handler: MessageHandler) => void;
    readonly send: (message: string | Buffer) => void;
  };
  readonly onMessage: (handler: MessageHandler) => void;
  readonly send: (message: string | Buffer) => void;
}

/** The parts of a Playwright page the wire routes, so a test double can stand in for one. */
export interface WirePage<Answer extends WireResponse> {
  readonly route: (
    url: string,
    handler: (route: WireRoute<Answer>) => unknown,
  ) => Promise<unknown>;
  readonly routeWebSocket: (
    url: Readonly<RegExp>,
    handler: (socket: WireSocket) => unknown,
  ) => Promise<unknown>;
}

// The live server answers the re-subscribed subscription within this time.
const SUBSCRIPTION_ANSWER_TIMEOUT_MS = 15_000;

/** A refused document, with the number it was sent under. */
interface SentRefusal extends Refusal {
  readonly sent: number;
}

interface PreviousRevisionTraffic {
  accepted: Map<string, number[]>;
  answered: Set<string>;
  floorRefusals: SentRefusal[];
  judged: Map<string, number>;
  liveErrors: Refusal[];
  rewritten: Map<string, number>;
}

/** What the held page put on the wire, and what the rolled-back schema refused. */
export const previousRevisionTraffic: PreviousRevisionTraffic = {
  /** The send number of each judged or replayed document the live server answered without an error, by operation name. */
  accepted: new Map<string, number[]>(),
  /** Each replayed or judged operation the live server has answered, over HTTP or the socket. */
  answered: new Set<string>(),
  /** Each refused document, with its operation and the reason. */
  floorRefusals: [],
  /** Documents judged against the frozen rolled-back schema, counted by operation name; cleared when judging is armed. */
  judged: new Map<string, number>(),
  /** Each document, or subscription push, the live server answered wrongly, over HTTP or the socket. */
  liveErrors: [],
  /** Documents sent as the previous bundle's text, counted by operation name. */
  rewritten: new Map<string, number>(),
};

/**
 * The refused documents the live server has not answered without an error. A refused document is retried without the
 * field the rolled-back schema refuses, and that retry must be answered without an error. Each refusal is settled by
 * the earliest accepted send of the same operation that was sent after it and that no earlier refusal has taken, so an
 * answer to a document sent before a refusal never settles it.
 *
 * @returns {string[]} Each operation with refusals left unsettled, as "operation: N refused without an accepted retry".
 */
export function unretriedRefusals(): string[] {
  const { accepted, floorRefusals } = previousRevisionTraffic;
  const operations = [
    ...new Set(floorRefusals.map((refusal) => refusal.operation)),
  ];
  return operations.flatMap((operation) => {
    const refusedAt = floorRefusals
      .filter((refusal) => refusal.operation === operation)
      .map((refusal) => refusal.sent)
      .toSorted((first, second) => first - second);
    const acceptedAt = [...(accepted.get(operation) ?? [])].toSorted(
      (first, second) => first - second,
    );
    let next = 0;
    let unsettled = 0;
    for (const sent of refusedAt) {
      while (next < acceptedAt.length && (acceptedAt[next] ?? 0) <= sent) {
        next += 1;
      }
      if (next < acceptedAt.length) {
        next += 1;
      } else {
        unsettled += 1;
      }
    }
    return unsettled === 0
      ? []
      : [`${operation}: ${unsettled} refused without an accepted retry`];
  });
}

export function refusals(): string[] {
  return previousRevisionTraffic.floorRefusals.map(
    (r) => `${r.operation}: ${r.reason}`,
  );
}

/**
 * The live server's wrong answers to replayed documents, in the form the steps print.
 *
 * @returns {string[]} Each wrong answer as "operation: reason".
 */
export function liveRefusals(): string[] {
  return previousRevisionTraffic.liveErrors.map(
    (r) => `${r.operation}: ${r.reason}`,
  );
}

/**
 * Waits for the live server's answer to the page's subscription, which can land after a step starts, then expects no
 * live refusal.
 *
 * @param {string} wording - How the step names the subscription in its failure message.
 */
export async function expectLiveServerAnswered(wording: string): Promise<void> {
  await expect
    .poll(
      () => previousRevisionTraffic.answered.has("FamilyChatMessageCommitted"),
      {
        message: `the live server never answered the ${wording} FamilyChatMessageCommitted subscription`,
        timeout: SUBSCRIPTION_ANSWER_TIMEOUT_MS,
      },
    )
    .toBe(true);
  const live = liveRefusals();
  expect(
    live,
    `the live server refused a replayed previous-bundle document: ${live.join("; ")}`,
  ).toEqual([]);
}

const GRAPHQL_ROUTE = "**/api/graphql";
const HTTP_STATUS_OK = 200;
const SOCKET_ROUTE = /\/api\/graphql\/socket\/websocket/u;
// Absinthe's control topic: its "doc" push carries a subscription document.
const CONTROL_TOPIC = "__absinthe__:control";
const OPERATION = /^\s*(?:query|mutation|subscription)\s+(?<operation>\w+)/u;
// A Phoenix v2 frame's header is its first four elements: join_ref, ref, topic and event.
const FRAME_HEADER_LENGTH = 4;
const FRAME_PAYLOAD = 4;

interface Request {
  readonly query: string;
  readonly variables: Readonly<Record<string, unknown>>;
}
/** Armed per page: `replay` sends the previous bundle's text, `judge` records each refusal. */
interface Wire {
  replay: boolean;
  judge: boolean;
}
const wires = new WeakMap<object, Wire>();

// Each judged or replayed document takes the next number when it is sent, so an answer is matched to the refusals
// sent before it and never to one sent earlier.
let documentsSent = 0;

function nextSend(): number {
  documentsSent += 1;
  return documentsSent;
}

function recordAccepted(operation: string, sent: number): void {
  previousRevisionTraffic.accepted.set(operation, [
    ...(previousRevisionTraffic.accepted.get(operation) ?? []),
    sent,
  ]);
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function operationName(query: string): string | undefined {
  return OPERATION.exec(query)?.groups?.["operation"];
}

// The query and variables of a request body or a "doc" push, where they have the types a request carries.
function requestOf(
  fields: Readonly<Record<string, unknown>>,
): Partial<Request> {
  const { query, variables } = fields;
  return {
    ...(typeof query === "string" ? { query } : {}),
    ...(isRecord(variables) ? { variables } : {}),
  };
}

/**
 * The operation whose document the previous bundle's text replaces, when replay is armed and the bundle has it.
 *
 * @param {string} query - The document the page sent.
 * @param {Readonly<Wire>} wire - What the page's wire is armed to do.
 * @returns {string | undefined} The replayed operation, or undefined.
 */
function replayedOperation(
  query: string,
  wire: Readonly<Wire>,
): string | undefined {
  const operation = operationName(query);
  if (!wire.replay || operation === undefined) {
    return undefined;
  }
  return Object.hasOwn(PREVIOUS_REVISION.previousClient.documents, operation)
    ? operation
    : undefined;
}

/**
 * The name a document is recorded under when it is judged or replayed; undefined for a document nothing watches.
 *
 * @param {string} query - The document the page sent.
 * @param {Readonly<Wire>} wire - What the page's wire is armed to do.
 * @returns {string | undefined} The recorded name, or undefined.
 */
function watchedOperation(
  query: string,
  wire: Readonly<Wire>,
): string | undefined {
  const replayed = replayedOperation(query, wire);
  if (replayed !== undefined || !wire.judge) {
    return replayed;
  }
  return operationName(query) ?? "(unnamed)";
}

/**
 * The request as it goes out: the previous bundle's text while the replay is armed, judged while judging is armed.
 *
 * @param {Readonly<Partial<Request>>} body - The query and variables the page sent.
 * @param {Readonly<Wire>} wire - What the page's wire is armed to do.
 * @returns {{refused: string, sent: Request, sentAt: number}} The query and variables sent on, and the reasons the rolled-back schema refuses them ("" when it accepts them).
 */
function onTheWire(
  body: Readonly<Partial<Request>>,
  wire: Readonly<Wire>,
): { refused: string; sent: Request; sentAt: number } {
  const sentAt = nextSend();
  const request = { query: body.query ?? "", variables: body.variables ?? {} };
  const operation = operationName(request.query) ?? "";
  const replayed = replayedOperation(request.query, wire);
  const frozen =
    replayed === undefined
      ? undefined
      : PREVIOUS_REVISION.previousClient.documents[replayed];
  const sent = frozen
    ? {
        query: frozen.document,
        variables: Object.fromEntries(
          Object.entries(request.variables).filter(
            ([name]: readonly [string, unknown]) =>
              frozen.variables.includes(name),
          ),
        ),
      }
    : request;
  if (replayed !== undefined) {
    const count = previousRevisionTraffic.rewritten.get(replayed) ?? 0;
    previousRevisionTraffic.rewritten.set(replayed, count + 1);
  }
  let refused = "";
  if (wire.judge) {
    const judgedAs = operation === "" ? "(unnamed)" : operation;
    previousRevisionTraffic.judged.set(
      judgedAs,
      (previousRevisionTraffic.judged.get(judgedAs) ?? 0) + 1,
    );
    const reasons = judgeDocument(
      sent.query,
      sent.variables,
      PREVIOUS_REVISION.rolledBackSlot.schema,
    );
    if (reasons.length > 0) {
      refused = reasons.join("; ");
      previousRevisionTraffic.floorRefusals.push({
        operation,
        reason: refused,
        sent: sentAt,
      });
    }
  }
  return { refused, sent, sentAt };
}

// A Phoenix v2 frame is [join_ref, ref, topic, event, payload]; only the control topic's "doc" push carries a document.
// A judged or replayed push's ref is kept against its operation, so the reply that answers it can be checked.
function frameOnWire(
  message: string | Buffer,
  wire: Readonly<Wire>,
  remember: (ref: string, operation: string, sent: number) => void,
): { toPage: string } | { toServer: string | Buffer } {
  const frame = parseFrame(message);
  if (frame === undefined || frame[2] !== CONTROL_TOPIC || frame[3] !== "doc") {
    return { toServer: message };
  }
  const pushedPayload = frame[FRAME_PAYLOAD];
  const payload = isRecord(pushedPayload) ? pushedPayload : {};
  const body = requestOf(payload);
  const { refused, sent, sentAt } = onTheWire(body, wire);
  const watched = watchedOperation(body.query ?? "", wire);
  if (watched !== undefined) {
    remember(String(frame[1]), watched, sentAt);
  }
  if (refused !== "") {
    // A refused push is answered by an error reply, as the rolled-back schema answers it; it never reaches the server.
    return {
      toPage: JSON.stringify([
        frame[0],
        frame[1],
        CONTROL_TOPIC,
        "phx_reply",
        { response: { errors: [{ message: refused }] }, status: "error" },
      ]),
    };
  }
  return {
    toServer: JSON.stringify([
      ...frame.slice(0, FRAME_HEADER_LENGTH),
      { ...payload, ...sent },
    ]),
  };
}

/**
 * Sends a judged or replayed document to the live server, and answers the page with its answer.
 *
 * @param {WireRoute<Answer>} route - The page's intercepted request.
 * @param {string} postData - The body to send to the live server.
 * @param {string} watched - The operation the document is recorded under.
 * @param {number} sent - The number the document was sent under.
 * @returns {Promise<unknown>} What the route's abort or fulfil returned.
 */
async function answerLive<Answer extends WireResponse>(
  route: WireRoute<Answer>,
  postData: string,
  watched: string,
  sent: number,
): Promise<unknown> {
  // The live server answers judged and replayed documents unchanged; a fault is recorded for the Then, never thrown.
  // The readiness probe is judged and answered but not recorded: waitForRoutedReads already requires its six answers.
  const recorded = watched !== "Probe";
  const live = await route.fetch({ postData }).catch((error: unknown) => {
    if (recorded) {
      previousRevisionTraffic.liveErrors.push({
        operation: watched,
        reason: `no answer: ${String(error)}`,
      });
    }
    if (recorded) {
      previousRevisionTraffic.answered.add(watched);
    }
    return null;
  });
  if (live === null) {
    return route.abort();
  }
  const text = await live.text().catch(() => "");
  if (recorded) {
    const problems = liveProblems(live.ok(), live.status(), text);
    previousRevisionTraffic.liveErrors.push(
      ...problems.map((reason) => ({
        operation: watched,
        reason,
      })),
    );
    if (problems.length === 0) {
      recordAccepted(watched, sent);
    }
  }
  if (recorded) {
    previousRevisionTraffic.answered.add(watched);
  }
  return route.fulfill({ response: live });
}

/**
 * Routes one page's GraphQL traffic, HTTP and socket, once.
 *
 * @param {WirePage<Answer>} page - The page whose traffic is routed.
 * @returns {Promise<Wire>} What the page's wire is armed to do.
 */
async function wirePage<Answer extends WireResponse>(
  page: WirePage<Answer>,
): Promise<Wire> {
  const known = wires.get(page);
  if (known !== undefined) {
    return known;
  }
  const wire: Wire = { judge: false, replay: false };
  wires.set(page, wire);
  await page.route(GRAPHQL_ROUTE, async (route) => {
    if (!wire.replay && !wire.judge) {
      return route.continue();
    }
    const parsed: unknown = JSON.parse(route.request().postData() ?? "{}");
    const fields = isRecord(parsed) ? parsed : {};
    const body = requestOf(fields);
    const { refused, sent, sentAt } = onTheWire(body, wire);
    const postData = JSON.stringify({ ...fields, ...sent });
    const watched = watchedOperation(body.query ?? "", wire);
    if (watched === undefined) {
      return route.continue({ postData });
    }
    if (refused !== "") {
      // The rolled-back schema refuses this document: the page gets GraphQL errors, as that schema answers it, and the
      // live server never sees it.
      return route.fulfill({
        body: JSON.stringify({ errors: [{ message: refused }] }),
        contentType: "application/json",
        status: HTTP_STATUS_OK,
      });
    }
    return answerLive(route, postData, watched, sentAt);
  });
  await page.routeWebSocket(SOCKET_ROUTE, (socket) => {
    const server = socket.connectToServer();
    // This connection's judged or replayed pushes, by ref, so each reply is matched to the operation it answers.
    const pushed = new Map<string, string>();
    const sentAt = new Map<string, number>();
    socket.onMessage((message) => {
      const routed = frameOnWire(message, wire, (ref, operation, sent) => {
        pushed.set(ref, operation);
        sentAt.set(ref, sent);
      });
      if ("toPage" in routed) {
        socket.send(routed.toPage);
        return;
      }
      server.send(routed.toServer);
    });
    // Taking over the server's messages stops Playwright passing them on, so each is judged and then sent on.
    server.onMessage((message) => {
      const frame = parseFrame(message);
      const ref = frame?.[3] === "phx_reply" ? String(frame[1]) : undefined;
      const replied = ref === undefined ? undefined : pushed.get(ref);
      const sent = ref === undefined ? undefined : sentAt.get(ref);
      if (replied !== undefined) {
        previousRevisionTraffic.answered.add(replied);
        if (sent !== undefined && replyRefusals(message, pushed).length === 0) {
          recordAccepted(replied, sent);
        }
      }
      previousRevisionTraffic.liveErrors.push(
        ...replyRefusals(message, pushed),
        ...subscriptionRefusals(message).map((reason) => ({
          operation: "subscription",
          reason,
        })),
      );
      socket.send(message);
    });
  });
  return wire;
}

/**
 * Routes the page's GraphQL traffic without changing or judging any of it yet. Playwright routes a socket through the
 * patch it injects into each new document, so a page already loaded keeps opening its sockets unrouted: install this
 * before the navigation whose document is to be judged, and a held page's later reconnects are then seen.
 *
 * @param {WirePage<Answer>} page - The page whose traffic is routed.
 */
export async function routeGraphqlWire<Answer extends WireResponse>(
  page: WirePage<Answer>,
): Promise<void> {
  await wirePage(page);
}

/**
 * The page's GraphQL requests go out as the frozen previous bundle sends them, HTTP and socket alike. Install it before
 * the navigation that loads the page's history and subscription: a request already sent is not rewritten.
 *
 * @param {WirePage<Answer>} page - The page whose requests are rewritten.
 */
export async function sendPreviousBundleDocuments<Answer extends WireResponse>(
  page: WirePage<Answer>,
): Promise<void> {
  const wire = await wirePage(page);
  previousRevisionTraffic.rewritten.clear();
  previousRevisionTraffic.liveErrors = [];
  previousRevisionTraffic.answered.clear();
  wire.replay = true;
}

/**
 * Judges each document the page sends from now on against the frozen rolled-back schema, and checks its live answer.
 *
 * @param {object} page - The page whose wire was installed before it loaded.
 */
export function judgeAgainstRolledBackSlot(page: object): void {
  const wire = wires.get(page);
  if (wire === undefined) {
    throw new Error(
      "install the wire before the page loads (routeGraphqlWire): a route added to a loaded page never sees its sockets, so nothing would be judged",
    );
  }
  previousRevisionTraffic.judged.clear();
  previousRevisionTraffic.floorRefusals = [];
  previousRevisionTraffic.liveErrors = [];
  previousRevisionTraffic.accepted.clear();
  previousRevisionTraffic.answered.clear();
  wire.judge = true;
}

/**
 * Forgets which operations the live server has answered, and nothing else. The rollback scenario judges from before
 * its history loads, so the answers so far belong to the newer slot: the wait for the re-subscribed subscription must
 * be satisfied by the rolled-back slot's answer, not by the first subscription's. The refusals, live errors and judged
 * counts of the earlier phase stay, so a refusal then is not hidden.
 */
export function forgetAnsweredBeforeRollback(): void {
  previousRevisionTraffic.answered.clear();
}
