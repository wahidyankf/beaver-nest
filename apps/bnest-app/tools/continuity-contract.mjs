/**
 * @typedef {{ commandId: string, payload: unknown, sequence: number }} SessionEvent
 * @typedef {{ commands: Map<string, SessionEvent>, events: SessionEvent[] }} Session
 */

export class ResumableSessionStore {
  /** @type {Map<string, Session>} */
  sessions;

  constructor() {
    this.sessions = new Map();
  }

  /**
   * @param {string} sessionId
   * @param {string} commandId
   * @param {unknown} payload
   * @returns {SessionEvent}
   */
  apply(sessionId, commandId, payload) {
    const session = this.#session(sessionId);
    const duplicate = session.commands.get(commandId);
    if (duplicate) {
      return duplicate;
    }

    const event = {
      commandId,
      payload: structuredClone(payload),
      sequence: session.events.length + 1,
    };
    session.events.push(event);
    session.commands.set(commandId, event);
    return structuredClone(event);
  }

  /**
   * @param {string} sessionId
   * @param {number} lastAcknowledgedSequence
   * @returns {{ events: SessionEvent[], sessionId: string, snapshot: SessionEvent[], version: number }}
   */
  resume(sessionId, lastAcknowledgedSequence) {
    const session = this.#session(sessionId);
    if (
      !Number.isInteger(lastAcknowledgedSequence) ||
      lastAcknowledgedSequence < 0 ||
      lastAcknowledgedSequence > session.events.length
    ) {
      throw new Error("Acknowledged sequence is outside the session history");
    }

    return {
      events: structuredClone(session.events.slice(lastAcknowledgedSequence)),
      sessionId,
      snapshot: structuredClone(session.events),
      version: session.events.length,
    };
  }

  /**
   * @param {string} sessionId
   * @returns {Session}
   */
  #session(sessionId) {
    if (!/^[a-z0-9-]+$/u.test(sessionId)) {
      throw new Error("Session identifier is invalid");
    }
    const existing = this.sessions.get(sessionId);
    if (existing) {
      return existing;
    }
    /** @type {Session} */
    const created = { commands: new Map(), events: [] };
    this.sessions.set(sessionId, created);
    return created;
  }
}
