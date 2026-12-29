// The real browser transport: `fetch`-based query/mutation over
// `/api/graphql`, and GraphQL subscriptions over Absinthe's control-topic
// protocol on the bare `phoenix` channel client (tech-doc 008; `@absinthe/
// socket` is abandoned upstream -- see Phase 0/3 -- so this implements the
// documented Absinthe.Phoenix wire protocol directly):
//
//   1. Join the `__absinthe__:control` channel once per socket.
//   2. Push a `"doc"` event with `{query, variables}`; the reply carries
//      `{subscriptionId}`.
//   3. Join a channel named after that `subscriptionId`; every commit is
//      pushed to it as a `"subscription:data"` event with `{result}`.
//
// `request` and the socket a subscription client opens are the room's two
// ways out to the server; `family_chat.js` takes each as a parameter
// defaulting to the ones here, so a caller can hand the room others.

/** @typedef {import("phoenix").Socket} PhxSocket */
/** @typedef {import("phoenix").Channel} PhxChannel */

const GRAPHQL_PATH = "/api/graphql";
const SOCKET_PATH = "/api/graphql/socket";
const CONTROL_TOPIC = "__absinthe__:control";

/** @returns {string} the page's CSRF token, or empty when the page has none */
function csrfToken() {
  const meta = document.querySelector("meta[name='csrf-token']");
  return meta instanceof HTMLMetaElement ? meta.content : "";
}

/**
 * A GraphQL response body. Only its being an object is checked here; each caller narrows the `data` and `errors`
 * its own document returns.
 * @typedef {{data?: unknown, errors?: unknown}} GraphqlResponse
 */

/**
 * @typedef {(query: string, variables: Record<string, unknown>) => Promise<GraphqlResponse>} GraphqlRequest
 */

/**
 * Opens (but does not connect) the socket a subscription client runs over.
 * @typedef {(path: string) => Promise<PhxSocket>} ConnectSocket
 */

/**
 * The `message` of one GraphQL error, as text; anything without one reads as empty.
 * @param {unknown} error
 * @returns {string}
 */
function errorMessage(error) {
  if (typeof error !== "object" || error === null || !("message" in error)) {
    return "";
  }
  return typeof error.message === "string" ? error.message : "";
}

/**
 * @param {unknown} errors
 * @returns {boolean}
 */
function mentionsAttachments(errors) {
  if (!Array.isArray(errors)) {
    return false;
  }
  return errors.some((error) => errorMessage(error).includes("attachmentIds"));
}

/**
 * Whether a document is a mutation. A mutation's header names its attachment variable, so stripping one line from it
 * leaves an invalid document; transport.js resends a refused mutation itself.
 * @param {string} query
 * @returns {boolean}
 */
function isMutation(query) {
  return /^\s*mutation\b/u.test(query);
}

/**
 * @param {string} query
 * @returns {string}
 */
function withoutAttachments(query) {
  return query.replace(/^.*attachmentIds.*$\n?/mu, "");
}

/**
 * @param {Response} response
 * @returns {Promise<GraphqlResponse>}
 */
async function responseBody(response) {
  /** @type {unknown} */
  const payload = await response.json();
  if (typeof payload !== "object" || payload === null) {
    throw new Error("the GraphQL endpoint answered without a response object");
  }
  return payload;
}

/**
 * Real HTTP query/mutation transport used by the outbox and room load.
 * @type {GraphqlRequest}
 */
export async function request(query, variables) {
  const response = await fetch(GRAPHQL_PATH, {
    body: JSON.stringify({ query, variables }),
    credentials: "same-origin",
    headers: {
      "content-type": "application/json",
      "x-csrf-token": csrfToken(),
    },
    method: "POST",
  });
  const payload = await responseBody(response);
  // A slot rolled back to before photos existed refuses any query naming
  // attachmentIds. Retry the query once without the field (and its variable):
  // the caller reads a missing attachmentIds as no photos. A mutation is not
  // retried here; its caller resends it without attachments.
  if (
    mentionsAttachments(payload.errors) &&
    query.includes("attachmentIds") &&
    !isMutation(query)
  ) {
    const { attachmentIds: _dropped, ...rest } = variables;
    const retry = await fetch(GRAPHQL_PATH, {
      body: JSON.stringify({
        query: withoutAttachments(query),
        variables: rest,
      }),
      credentials: "same-origin",
      headers: {
        "content-type": "application/json",
        "x-csrf-token": csrfToken(),
      },
      method: "POST",
    });
    return responseBody(retry);
  }
  return payload;
}

/**
 * @typedef {{
 *   connectSocket: ConnectSocket,
 *   socket: PhxSocket | null,
 *   controlChannel: PhxChannel | null,
 *   generation: number, // bumped by close(); a socket or join from an older generation is discarded
 *   pendingControl: Promise<PhxChannel> | null,
 *   hasOpenedBefore: boolean,
 *   disconnectListeners: Set<() => void>,
 *   reconnectListeners: Set<() => void>,
 * }} SubscriptionState
 */

/** @type {ConnectSocket} */
async function openPhoenixSocket(path) {
  const { Socket } = await import("phoenix");
  return new Socket(path);
}

/**
 * @param {ConnectSocket} connectSocket
 * @returns {SubscriptionState}
 */
function createSubscriptionState(connectSocket) {
  return {
    connectSocket,
    controlChannel: null,
    disconnectListeners: new Set(),
    generation: 0,
    hasOpenedBefore: false,
    pendingControl: null,
    reconnectListeners: new Set(),
    socket: null,
  };
}

/**
 * Opens the room's socket and wires its lifecycle. Called once per socket: a later control join reuses it.
 * @param {SubscriptionState} state
 * @returns {Promise<PhxSocket>}
 */
async function openControlSocket(state) {
  const { generation } = state;
  const socket = await state.connectSocket(SOCKET_PATH);
  if (state.generation !== generation) {
    // The room closed while the socket opened, so the socket is not the room's: it goes.
    socket.disconnect();
    throw new Error("the room closed while its socket opened");
  }
  state.socket = socket;
  // `phoenix`'s own exponential-backoff reconnect fires `onOpen` again after
  // any drop (including a Caddy cutover to a replacement slot) -- every open
  // after the first is exactly the "promoted slot" signal tech-doc 003's
  // reconnect sequence needs to trigger on.
  socket.onOpen(() => {
    if (state.hasOpenedBefore) {
      for (const listener of state.reconnectListeners) {
        listener();
      }
    }
    state.hasOpenedBefore = true;
  });
  // A drop is reported as soon as the socket closes, ahead of the reopen. A socket the room has closed itself reports
  // late, after `close` let it go, and is not a drop.
  socket.onClose(() => {
    if (state.socket !== socket || !state.hasOpenedBefore) {
      return;
    }
    for (const listener of state.disconnectListeners) {
      listener();
    }
  });
  socket.connect();
  return socket;
}

/** How long a control join may take before it counts as failed: phoenix's own default. */
const CONTROL_JOIN_TIMEOUT_MS = 10_000;

/**
 * Joins the control channel on the room's socket, opening the socket first when it is not open yet. A join that is
 * refused or times out leaves its channel, so phoenix does not rejoin it in the background.
 * @param {SubscriptionState} state
 * @returns {Promise<PhxChannel>}
 */
async function joinControlChannel(state) {
  const { generation } = state;
  const socket = state.socket ?? (await openControlSocket(state));
  const channel = socket.channel(CONTROL_TOPIC, {});
  await new Promise((resolve, reject) => {
    channel
      .join(CONTROL_JOIN_TIMEOUT_MS)
      .receive("ok", () => resolve(channel))
      .receive("error", () => {
        channel.leave();
        reject(new Error("the control channel was refused"));
      })
      .receive("timeout", () => {
        channel.leave();
        reject(new Error("the control channel did not join in time"));
      });
  });
  if (state.generation !== generation) {
    // The room closed while the channel joined: the channel is not the room's, so it leaves.
    channel.leave();
    throw new Error("the room closed while the control channel joined");
  }
  return channel;
}

/**
 * Joins the control channel for one pending attempt and records it on the state. A join that settles after the room
 * has closed is discarded, and does not become the state's channel. The attempt clears the state's pending join only
 * while that join is still its own.
 * @param {SubscriptionState} state
 * @param {{promise: Promise<PhxChannel> | null}} attempt - the attempt, whose promise is the state's pending join
 * @returns {Promise<PhxChannel>}
 */
async function sharedControlChannel(state, attempt) {
  try {
    const channel = await joinControlChannel(state);
    state.controlChannel = channel;
    return channel;
  } finally {
    if (state.pendingControl === attempt.promise) {
      state.pendingControl = null;
    }
  }
}

/**
 * The control channel every subscription shares. While one join is running, a subscribe that arrives waits for that
 * join rather than starting another on a second socket. A failed join is not kept, so the next subscribe joins again.
 * @param {SubscriptionState} state
 * @returns {Promise<PhxChannel>}
 */
function ensureControlChannel(state) {
  if (state.controlChannel) {
    return Promise.resolve(state.controlChannel);
  }
  if (state.pendingControl === null) {
    /** @type {{promise: Promise<PhxChannel> | null}} */
    const attempt = { promise: null };
    const promise = sharedControlChannel(state, attempt);
    attempt.promise = promise;
    state.pendingControl = promise;
  }
  return state.pendingControl;
}

/**
 * Wires up delivery for one already-established subscription -- the pure
 * (no network I/O of its own) decision of *how* to receive commits once the
 * `"doc"` push already returned a `subscriptionId`.
 *
 * Absinthe delivers each commit as a "fastlane" PubSub push straight to this
 * socket's transport process, addressed by a topic equal to
 * `subscriptionId` -- it is never a joinable Phoenix channel
 * (`Absinthe.Phoenix.Socket`'s own routing macro only defines `join/3` for
 * the reserved `__absinthe__:control` topic; joining any other
 * `__absinthe__:*` topic, including this one, crashes the channel process
 * with `FunctionClauseError`). `socket.channel(topic, {})` alone is enough
 * to receive it: phoenix.js dispatches an incoming push to any channel
 * object whose topic matches, regardless of join state (`Channel.
 * isMember`/`trigger` never check `state`) -- so registering the listener is
 * sufficient and `.join()` must never be called here.
 * @param {PhxSocket} socket
 * @param {string} subscriptionId
 * @param {(result: unknown) => void} onData
 * @returns {PhxChannel} the data channel, for `unsubscribe` to unregister.
 */
function attachSubscriptionChannel(socket, subscriptionId, onData) {
  const dataChannel = socket.channel(subscriptionId, {});
  dataChannel.on("subscription:data", ({ result }) => onData(result));
  return dataChannel;
}

/**
 * Cancels the subscription a reply answered with, when the reply came after the client had given up on it.
 * @param {PhxChannel} channel - the control channel the document was pushed on
 * @param {unknown} reply
 */
function cancelLateSubscription(channel, reply) {
  if (
    typeof reply === "object" &&
    reply !== null &&
    "subscriptionId" in reply &&
    typeof reply.subscriptionId === "string"
  ) {
    channel.push("unsubscribe", { subscriptionId: reply.subscriptionId });
  }
}

/**
 * How long phoenix keeps the reply binding of a subscription document's push. Longer than the client's own deadline,
 * so a reply that comes after the client gave up is still received, and cancelled. Phoenix drops the binding when the
 * push times out, which would leave that subscription open on the server with nothing to cancel it.
 */
const DOC_PUSH_TIMEOUT_MS = 120_000;
/** How long one subscribe attempt waits for its document's reply before it gives up on that attempt. */
const DOC_REPLY_DEADLINE_MS = 10_000;

/**
 * One push of a subscription document, settled by the control channel's reply, or by the client's deadline.
 * @param {PhxChannel} channel
 * @param {string} docQuery
 * @param {Record<string, unknown>} variables
 * @returns {Promise<{ok: true, reply: unknown} | {ok: false, reason: unknown}>}
 */
function pushDoc(channel, docQuery, variables) {
  return new Promise((resolve) => {
    // Once the attempt has given up, a reply that still comes is cancelled rather than kept.
    let gaveUp = false;
    const deadline = setTimeout(() => {
      gaveUp = true;
      resolve({
        ok: false,
        reason: "the subscription did not answer in time",
      });
    }, DOC_REPLY_DEADLINE_MS);
    channel
      .push("doc", { query: docQuery, variables }, DOC_PUSH_TIMEOUT_MS)
      .receive("ok", (reply) => {
        clearTimeout(deadline);
        if (gaveUp) {
          cancelLateSubscription(channel, reply);
          return;
        }
        resolve({ ok: true, reply });
      })
      .receive("error", (reason) => {
        clearTimeout(deadline);
        if (!gaveUp) {
          resolve({ ok: false, reason });
        }
      });
    // Phoenix's own push timeout comes long after the deadline above, which settles the attempt first.
  });
}

/**
 * @param {unknown} reply - the control channel's answer to a `"doc"` push
 * @returns {string}
 */
function subscriptionIdOf(reply) {
  if (
    typeof reply === "object" &&
    reply !== null &&
    "subscriptionId" in reply &&
    typeof reply.subscriptionId === "string"
  ) {
    return reply.subscriptionId;
  }
  throw new Error("the subscription reply carried no subscription id");
}

/**
 * One subscription attempt against the control channel. A slot rolled back
 * to before photos existed refuses any document naming attachmentIds; the
 * first such refusal resubscribes once without the field, so live updates
 * survive the rollback (the message simply carries no photo ids).
 * @param {PhxChannel} channel
 * @param {PhxSocket} activeSocket
 * @param {Record<string, unknown>} variables
 * @param {(result: unknown) => void} onData
 * @returns {(docQuery: string, stripped: boolean) => Promise<{unsubscribe: () => void}>}
 */
function createDocAttempt(channel, activeSocket, variables, onData) {
  /**
   * @param {string} docQuery
   * @param {boolean} stripped
   * @returns {Promise<{unsubscribe: () => void}>}
   */
  async function attempt(docQuery, stripped) {
    const answer = await pushDoc(channel, docQuery, variables);
    if (answer.ok) {
      const subscriptionId = subscriptionIdOf(answer.reply);
      const dataChannel = attachSubscriptionChannel(
        activeSocket,
        subscriptionId,
        onData,
      );
      return {
        unsubscribe: () => {
          dataChannel.off("subscription:data");
          channel.push("unsubscribe", { subscriptionId });
        },
      };
    }
    if (
      !stripped &&
      docQuery.includes("attachmentIds") &&
      JSON.stringify(answer.reason).includes("attachmentIds")
    ) {
      return attempt(withoutAttachments(docQuery), true);
    }
    throw new Error(
      `the subscription was refused: ${JSON.stringify(answer.reason)}`,
    );
  }
  return attempt;
}

/**
 * @typedef {(
 *   query: string,
 *   variables: Record<string, unknown>,
 *   onData: (result: unknown) => void,
 * ) => Promise<{unsubscribe: () => void}>} Subscribe
 */

/**
 * @typedef {object} LifecycleMethods
 * @property {() => void} close
 * @property {(listener: () => void) => () => void} onDisconnect
 * @property {(listener: () => void) => () => void} onReconnect
 * @property {() => void} reconnectNow
 */

/**
 * @param {SubscriptionState} state
 * @returns {Subscribe}
 */
function createSubscribeMethod(state) {
  /**
   * @param {string} query - a GraphQL subscription document.
   * @param {Record<string, unknown>} variables
   * @param {(result: unknown) => void} onData
   * @returns {Promise<{unsubscribe: () => void}>}
   */
  return async function subscribe(query, variables, onData) {
    const channel = await ensureControlChannel(state);
    // `ensureControlChannel` opens `socket` before it joins the control
    // channel; this narrows the mutable state field to a `const` the
    // callback below can safely capture, since control-flow narrowing does
    // not persist across an async callback boundary on its own.
    const activeSocket = state.socket;
    if (!activeSocket) {
      throw new Error("family chat socket missing after control channel join");
    }
    const attempt = createDocAttempt(channel, activeSocket, variables, onData);
    return attempt(query, false);
  };
}

/**
 * @param {SubscriptionState} state
 * @returns {LifecycleMethods}
 */
function createLifecycleMethods(state) {
  return {
    close() {
      state.generation += 1;
      state.socket?.disconnect();
      state.socket = null;
      state.controlChannel = null;
      state.pendingControl = null;
      // A fresh socket's very next open is a genuine first connect, not a
      // reconnect -- closing must not leave a stale "already open once"
      // memory behind for it.
      state.hasOpenedBefore = false;
    },

    /**
     * @param {() => void} listener
     * @returns {() => void} unsubscribe
     */
    onDisconnect(listener) {
      state.disconnectListeners.add(listener);
      return () => state.disconnectListeners.delete(listener);
    },

    /**
     * @param {() => void} listener
     * @returns {() => void} unsubscribe
     */
    onReconnect(listener) {
      state.reconnectListeners.add(listener);
      return () => state.reconnectListeners.delete(listener);
    },

    /**
     * Forces a fresh connection attempt, bypassing phoenix's own `connect()`
     * no-op guard (it skips connecting whenever a connection object still
     * exists, even if the underlying transport silently died -- exactly
     * what a mobile PWA's background suspension does). Deliberately does
     * not reset `hasOpenedBefore`, unlike `close()`: the next `onOpen` must
     * still be recognized as a reconnect, so the existing reconnect
     * listeners (and the catch-up sequence they run) fire for it.
     */
    reconnectNow() {
      state.socket?.disconnect(() => state.socket?.connect());
    },
  };
}

/**
 * Lazily builds one `phoenix` Socket and one control-channel join per page,
 * shared by every subscription this room opens.
 * @param {{connectSocket?: ConnectSocket}} [options] - a real `phoenix` Socket by default.
 * @returns {{subscribe: Subscribe} & LifecycleMethods}
 */
export function createSubscriptionClient({
  connectSocket = openPhoenixSocket,
} = {}) {
  const state = createSubscriptionState(connectSocket);
  return {
    subscribe: createSubscribeMethod(state),
    ...createLifecycleMethods(state),
  };
}
