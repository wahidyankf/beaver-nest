Feature: Family chat GraphQL API

  Background:
    Given an approved user is logged in

  Rule: Authorized room query

  # Behaviour: BN-GQL-01
  Scenario: A member queries the authorized room list
    When the user queries the family chat room list
    Then the response lists exactly the active "Ruang Keluarga" room

  # Behaviour: BN-GQL-01
  Scenario: A member queries Ruang Keluarga by its slug
    When the user queries the family chat room "ruang-keluarga"
    Then the response returns the "Ruang Keluarga" room

  Rule: Bounded message pagination

  Background:
    Given an approved user is logged in
    And the family chat room holds a known ordered history of messages

  # Behaviour: BN-GQL-02
  Scenario: The latest page is returned without a cursor
    When the user queries family chat messages with no cursor
    Then the response returns at most 50 messages ascending by server ID
    And "hasOlder" reflects whether an older message exists

  # Behaviour: BN-GQL-03
  Scenario: A beforeId page returns older history
    When the user queries family chat messages before a known message ID
    Then the response returns older messages ascending by server ID

  # Behaviour: BN-GQL-03
  Scenario: An afterId page returns catch-up history
    When the user queries family chat messages after a known committed message ID
    Then the response returns newer messages ascending by server ID
    And "hasNewer" reflects whether another page remains

  # Behaviour: BN-GQL-04
  # Behaviour: BN-ERR-05
  Scenario Outline: A message page request with invalid arguments is rejected
    When the user queries family chat messages with <arguments>
    Then the response is a safe "VALIDATION_FAILED" error

    Examples:
      | arguments                      |
      | both a beforeId and an afterId |
      | limit 0                        |
      | limit -1                       |
      | limit 51                       |

  Rule: Bounded body rendering per page

  Background:
    Given an approved user is logged in
    And the family chat room holds a known ordered history of messages

  Scenario: A page asks for each message's body HTML once
    When the user queries one page of family chat messages asking for bodyHtml once
    Then the response returns at most 50 messages ascending by server ID
    And every message in the response has body HTML containing "history"

  # Behaviour: BN-GQL-05
  Scenario: A page that asks for each message's body HTML under ten aliases is refused
    When the user queries one page of family chat messages asking for bodyHtml under ten aliases
    Then the response is a safe "VALIDATION_FAILED" error

  Rule: Idempotent message send

  # Behaviour: BN-GQL-06
  Scenario: A member sends a message and gets the committed message back
    When the user sends the family chat message "Dinner is ready" with a fresh client message ID
    Then the response returns the committed message with a server ID and commit time
    And the family chat room holds exactly one message with that client message ID

  Scenario: A sent message names its sender by display username, not raw user ID
    When the user sends the family chat message "Dinner is ready" with a fresh client message ID
    Then the response reports the sender's real display username, not their raw user ID

  # Behaviour: BN-GQL-07
  Scenario Outline: Retrying a client message ID returns the first commit
    Given the user already sent a family chat reply to a known message with a known client message ID
    When <retry>
    Then the response returns the original committed message unchanged
    And that message's quote still names the reply target committed first
    And the family chat room still holds exactly one message for that client message ID

    Examples:
      | retry                                                                      |
      | the user resends a different body with the same client message ID          |
      | the user resends the same client message ID naming a different reply target |

  # Behaviour: BN-GQL-07
  Scenario: Retrying the same client message ID returns the original commit
    Given the user already sent the family chat message "Dinner is ready" with a known client message ID
    When the user resends a different body with the same client message ID
    Then the response returns the original committed message unchanged
    And the family chat room still holds exactly one message for that client message ID

  Rule: Replying to a message

  # Behaviour: BN-GQL-08
  Scenario: A member sends a reply and the commit carries its quote
    Given a family chat message from another member is already committed in "ruang-keluarga"
    When the user sends the family chat message "On my way" naming that message as the reply target
    Then the response returns the committed message with a server ID and commit time
    And the response's quote names that reply target's server ID
    And the response's quote reports that target's sender display name and a preview of its body

  Scenario: A message sent with no reply target has no quote
    When the user sends the family chat message "Dinner is ready" with a fresh client message ID
    Then the response returns the committed message with a server ID and commit time
    And the response's message carries no quote

  # Behaviour: BN-GQL-08
  Scenario: A quote is shortened to a bounded preview
    Given a committed family chat message whose body is 400 graphemes long
    When the user sends a family chat reply naming that message as the reply target
    Then the response's quote preview keeps at most 160 graphemes before its ellipsis
    And the response's quote preview ends with an ellipsis
    And the quoted message's own body is returned in full, unshortened

  # Behaviour: BN-GQL-09
  Scenario Outline: A reply target the server cannot honour is rejected before commit
    When the user sends a family chat reply whose reply target <target>
    Then the response reports a validation failure
    And the family chat room holds no message for that client message ID

    Examples: unhonourable reply targets
      | target                           |
      | names a server ID no message has |
      | is not a positive integer        |

  # Behaviour: BN-GQL-09
  # Exemption(e2e): no public operation creates a second room or commits a message into one, so the exact origin holds no message of another room to name; alternative-proof: bnest-app:test:integration / A reply target in a different room is rejected before commit
  @e2e-exempt
  Scenario: A reply target in a different room is rejected before commit
    When the user sends a family chat reply whose reply target names a message in a different room
    Then the response reports a validation failure
    And the family chat room holds no message for that client message ID

  # Behaviour: BN-GQL-08
  Scenario: A reply to a reply quotes only its immediate parent
    Given a committed family chat message "Nanti aku jemput jam 5"
    And a committed family chat reply to it reading "Oke, aku siapin"
    When the user sends a family chat reply naming that reply as the reply target
    Then the response's quote names the reply it answers
    And that quote carries no quote of its own

  Rule: Sender display name reflects the current account, not a historical snapshot

  # Behaviour: BN-GQL-10
  # Exemption(e2e): no public operation renames an account, so the exact origin cannot change a sender's display name after the commit; alternative-proof: bnest-app:test:integration / Re-querying an older message shows the sender's current display name
  @e2e-exempt
  Scenario: Re-querying an older message shows the sender's current display name
    Given the user sent the family chat message "Dinner is ready" and it was committed
    And a system message was posted to the room
    And the sender's account display name later changes to "Renamed Member"
    When the user later re-queries family chat messages
    Then the response reports "Renamed Member" as that message's sender display name, not the name stored at commit time
    And the system message's sender display name remains unaffected by the account rename

  # Behaviour: BN-GQL-10
  # Exemption(e2e): no public operation renames an account, so the exact origin cannot change the quoted sender's display name after the commit; alternative-proof: bnest-app:test:integration / A quoted sender name follows the current account too
  @e2e-exempt
  Scenario: A quoted sender name follows the current account too
    Given the user replied to a message committed under the sender's earlier display name
    And the sender's account display name later changes to "Renamed Member"
    When the user later re-queries family chat messages
    Then the reply's quote reports "Renamed Member" as the quoted sender's display name
    And that name matches the display name shown on the quoted message itself

  Rule: Safe errors for unauthenticated, forbidden, invalid, and missing-room operations

  # Behaviour: BN-GQL-11
  # Behaviour: BN-ERR-05
  Scenario: An unauthenticated visitor is denied family chat data
    Given a visitor has no authenticated Bnest session
    When the visitor queries the family chat room list
    Then the response is a safe "UNAUTHENTICATED" error

  # Behaviour: BN-GQL-11
  # Exemption(integration): every role an account can be stored with grants the family chat capability, so no integration boundary can log in as an account that lacks it; alternative-proof: bnest-app:test:unit / A user without family chat capability is forbidden from the room query
  @integration-exempt
  # Exemption(e2e): every role an account can be stored with grants the family chat capability, so no account the exact origin can log in as lacks it; alternative-proof: bnest-app:test:unit / A user without family chat capability is forbidden from the room query
  @e2e-exempt
  Scenario: A user without family chat capability is forbidden from the room query
    Given an approved user without family chat capability is logged in
    When the user queries the family chat room "ruang-keluarga"
    Then the response is a safe "FORBIDDEN" error
    And the response reveals no hidden room state

  # Behaviour: BN-GQL-11
  # Exemption(integration): every role an account can be stored with grants the family chat capability, so no integration boundary can log in as an account that lacks it; alternative-proof: bnest-app:test:unit / A user without family chat capability is forbidden from sending a message
  @integration-exempt
  # Exemption(e2e): every role an account can be stored with grants the family chat capability, so no account the exact origin can log in as lacks it; alternative-proof: bnest-app:test:unit / A user without family chat capability is forbidden from sending a message
  @e2e-exempt
  Scenario: A user without family chat capability is forbidden from sending a message
    Given an approved user without family chat capability is logged in
    When the user sends the family chat message "Not allowed" with a fresh client message ID
    Then the response is a safe "FORBIDDEN" error

  # Behaviour: BN-GQL-12
  # Behaviour: BN-ERR-05
  Scenario Outline: Invalid message text is rejected before commit
    When the user sends the family chat message "<body>" with a fresh client message ID
    Then the response is a safe "<code>" error
    And the family chat room gains no new message

    Examples:
      | body                                 | code              |
      | whitespace-only-body                 | VALIDATION_FAILED |
      | over-4000-graphemes-normalized-body  | BODY_TOO_LONG     |
      | over-16-kib-body                     | BODY_TOO_LARGE    |

  # Behaviour: BN-GQL-13
  # Behaviour: BN-ERR-05
  Scenario: A missing room is reported safely without enumerating hidden rooms
    When the user queries the family chat room "no-such-room"
    Then the response is a safe "ROOM_NOT_FOUND" error

  Rule: Post-commit subscription and catch-up

  # Behaviour: BN-GQL-14
  Scenario: A subscriber receives exactly one event per committed message
    Given the user holds an authorized "familyChatMessageCommitted" subscription for "ruang-keluarga"
    When another member sends the family chat message "Subscribed event" with a fresh client message ID
    Then the subscriber receives exactly one committed-message event matching that message
    And a duplicate retry of the same client message ID publishes no second event

  # Behaviour: BN-GQL-09
  Scenario: A rejected reply target publishes no event
    Given the user holds an authorized "familyChatMessageCommitted" subscription for "ruang-keluarga"
    When the user sends a family chat reply whose reply target names a server ID no message has
    Then the response reports a validation failure
    And no committed-message event is published

  # Behaviour: BN-GQL-15
  Scenario: A subscriber catches up a missed event through afterId
    Given a message committed before the user's subscription started
    When the user establishes the "familyChatMessageCommitted" subscription for "ruang-keluarga"
    And the user queries family chat messages after their last known committed message ID
    Then the response includes the message committed before the subscription started

  Scenario: A subscribed reply arrives carrying its quote
    Given the user holds an authorized "familyChatMessageCommitted" subscription for "ruang-keluarga"
    When another member sends a family chat reply to one of the user's messages
    Then the subscriber receives exactly one committed-message event matching that reply
    And that event's message carries a quote naming the message it answers

  # Behaviour: BN-GQL-15
  Scenario: A reply caught up through afterId carries its quote
    Given a family chat reply committed before the user's subscription started
    When the user establishes the "familyChatMessageCommitted" subscription for "ruang-keluarga"
    And the user queries family chat messages after their last known committed message ID
    Then the response includes that reply
    And that reply carries a quote naming the message it answers

  Rule: Message body as safe HTML

  # Behaviour: BN-GQL-16
  Scenario: A message carries its body as safe HTML
    When the user sends the family chat message "**Dinner** is ready" with a fresh client message ID
    Then the response returns the committed message with a server ID and commit time
    And the response's bodyHtml is the family chat message body element
    And the response's bodyHtml contains "<strong>Dinner</strong> is ready"

  # Behaviour: BN-GQL-16
  Scenario: Raw HTML in a message body is escaped in bodyHtml
    When the user sends the family chat message "<script>alert(1)</script> and <b>bold</b>" with a fresh client message ID
    Then the response's bodyHtml contains "&lt;script&gt;alert(1)&lt;/script&gt; and &lt;b&gt;bold&lt;/b&gt;"
    And the response's bodyHtml lacks "<script"
    And the response's bodyHtml lacks "<b>"

  # Behaviour: BN-GQL-16
  Scenario Outline: bodyHtml makes the same image decisions as the Codex chat
    When the user sends the family chat message "<body>" with a fresh client message ID
    Then the response's bodyHtml shows the image as "<decision>" at "<address>"

    Examples:
      | body                                                                        | decision   | address                                                |
      | ![Chart](https://images.example.com/chart.png)                              | inline     | https://images.example.com/chart.png                   |
      | ![Chart](http://images.example.com/chart.png)                               | link only  | http://images.example.com/chart.png                    |
      | ![Icon](data:image/svg+xml;base64,PHN2ZyAvPg==)                             | withheld   | data:image/svg+xml;base64,PHN2ZyAvPg==                 |
      | ![Script](javascript:alert)                                                 | withheld   | javascript:alert                                       |
      | ![Beaver Nest logo](apps/bnest-app/priv/static/images/beaver-nest-logo.png) | repository | apps/bnest-app/priv/static/images/beaver-nest-logo.png |

  Scenario: A subscription push carries bodyHtml
    Given the user holds an authorized "familyChatMessageCommitted" subscription for "ruang-keluarga"
    When another member sends the family chat message "**Dinner** is ready" with a fresh client message ID
    Then the subscriber receives exactly one committed-message event matching that message whose bodyHtml contains "<strong>Dinner</strong> is ready"

  Scenario: A quote carries a plain text preview and no HTML
    Given a committed family chat message "**Dinner** <b>is</b> ready"
    When the user sends a family chat reply naming that message as the reply target
    Then the response's quote reports that target's sender display name and a preview of its body
    And the family chat quote type declares no bodyHtml field

  # Behaviour: BN-GQL-17
  Scenario: bodyHtml marks a valid mermaid fence for drawing
    When the user sends this family chat message with a fresh client message ID:
      """
      ```mermaid
      flowchart TD
        A[Pick up] --> B[Dinner]
      ```
      """
    Then the response's bodyHtml marks a diagram for drawing
    And the response's bodyHtml contains "flowchart TD"

  # Behaviour: BN-GQL-17
  Scenario: bodyHtml keeps an unacceptable mermaid fence as a code block with a note
    When the user sends this family chat message with a fresh client message ID:
      """
      ```mermaid
      architecture-beta
        group api(cloud)[API]
      ```
      """
    Then the response's bodyHtml keeps the diagram as a code block with the note "this diagram type is not supported"

  # Behaviour: BN-GQL-17
  Scenario: bodyHtml escapes hostile text inside a mermaid fence
    When the user sends this family chat message with a fresh client message ID:
      """
      ```mermaid
      flowchart TD
        A["<script>alert(1)</script>"] --> B
      ```
      """
    Then the response's bodyHtml marks a diagram for drawing
    And the response's bodyHtml contains "&lt;script&gt;alert(1)&lt;/script&gt;"
    And the response's bodyHtml lacks "<script"

  Rule: Web Push configuration and subscription through GraphQL

  # Behaviour: BN-GQL-18
  Scenario: A member reads the Web Push configuration
    When the user queries the Web Push configuration
    Then the response reports whether Web Push is available
    And the response includes the public application server key only when configured and safe

  # Behaviour: BN-GQL-18
  Scenario: A member reads their current Web Push subscription state
    When the user queries their current Web Push subscription
    Then the response reports enabled state and expiration only

  # Behaviour: BN-GQL-19
  Scenario: A member enables Web Push for this device only
    When the user upserts a valid Web Push subscription for this session
    Then the response reports the subscription enabled
    And no other session of that user and no other user reads that subscription as enabled

  # Behaviour: BN-GQL-19
  Scenario: A member disables Web Push on this device
    Given the user has an enabled Web Push subscription for this session
    When the user disables their current Web Push subscription
    Then the response reports the subscription disabled

  # Behaviour: BN-GQL-19
  Scenario: Disabling Web Push again still reports disabled
    Given the user has disabled their Web Push subscription for this session
    When the user disables their current Web Push subscription again
    Then the response still reports the subscription disabled

  # Behaviour: BN-GQL-20
  # Exemption(e2e): a push request the refusal must prevent would leave from inside the server process, which the exact origin cannot observe; alternative-proof: bnest-app:test:integration / An unsafe Web Push subscription endpoint is rejected
  @e2e-exempt
  Scenario Outline: An unsafe Web Push subscription endpoint is rejected
    When the user upserts a Web Push subscription with endpoint "<endpoint>"
    Then the response is a safe "VALIDATION_FAILED" error
    And the member's current Web Push subscription still reads disabled
    And no subscription row is stored or requested over the network

    Examples:
      | endpoint                                   |
      | http://push.example.com/unapproved-host    |
      | https://203.0.113.7/ip-literal-endpoint     |
      | https://push.allowed.example.com:8443/nondefault-port |
      | https://user@push.allowed.example.com/userinfo-present |

  # Behaviour: BN-GQL-21
  Scenario: A visitor with no session is refused every Web Push subscription operation
    Given a visitor has no authenticated Bnest session
    When the caller runs each Web Push subscription operation
    Then each Web Push subscription operation answers a safe "UNAUTHENTICATED" error reading "Authentication required."
    And the Web Push configuration query still answers the caller
    And no Web Push subscription is stored

  # Behaviour: BN-GQL-21
  # Exemption(e2e): a browser session always carries the session digest its login stored, so the exact origin cannot present a session without one; alternative-proof: bnest-app:test:integration / A signed-in session with no session digest is refused every Web Push subscription operation
  @e2e-exempt
  Scenario: A signed-in session with no session digest is refused every Web Push subscription operation
    Given the signed-in session has no session digest
    When the caller runs each Web Push subscription operation
    Then each Web Push subscription operation answers a safe "UNAUTHENTICATED" error reading "Authentication required."
    And the Web Push configuration query still answers the caller
    And no Web Push subscription is stored

  # Behaviour: BN-GQL-21
  Scenario: Push queries and mutations refuse unauthenticated callers
    Given a visitor has no authenticated Bnest session
    When the caller runs each Web Push subscription operation
    Then each Web Push subscription operation answers a safe "UNAUTHENTICATED" error reading "Authentication required."
    And the Web Push configuration query still answers the caller
    And no Web Push subscription is stored

  Rule: Cookie/CSRF and session-derived identity

  # Behaviour: BN-GQL-25
  # Behaviour: BN-GQL-26
  # Behaviour: BN-ERR-05
  Scenario Outline: The GraphQL endpoint refuses a malformed request before executing it
    When the user sends a GraphQL request that is <request>
    Then the response has HTTP status <status> and a safe "<code>" error
    And the response carries no GraphQL data

    Examples:
      | request                    | status | code                   |
      | a GET                      | 405    | METHOD_NOT_ALLOWED     |
      | a body typed as plain text | 415    | UNSUPPORTED_MEDIA_TYPE |
      | a body over 64 KiB         | 413    | PAYLOAD_TOO_LARGE      |
      | malformed JSON             | 400    | VALIDATION_FAILED      |

  # Behaviour: BN-GQL-25
  Scenario Outline: A non-POST request is 405, a non-JSON content type is 415
    When the user sends a GraphQL request that is <request>
    Then the response has HTTP status <status> and a safe "<code>" error
    And the response carries no GraphQL data

    Examples:
      | request                    | status | code                   |
      | a GET                      | 405    | METHOD_NOT_ALLOWED     |
      | a body typed as plain text | 415    | UNSUPPORTED_MEDIA_TYPE |

  # Behaviour: BN-GQL-22
  Scenario: A mutation without a valid CSRF token is rejected
    When the user sends a family chat message mutation with a missing CSRF token
    Then the response is a 403 envelope with a safe "CSRF_REJECTED" error

  # Exemption(e2e): the socket's resolved Absinthe context, the roles it carries included, has no read-back at the exact origin; alternative-proof: bnest-app:test:integration / A socket connection acts as the signed-in member whatever identity its parameters claim
  @e2e-exempt
  Scenario: A socket connection acts as the signed-in member whatever identity its parameters claim
    When the user's browser opens the family chat GraphQL socket with the authenticated session
    Then a subscription opened on the socket is authorised as the signed-in member
    And the socket context carries the server-resolved current user and session digest
    And socket parameters claiming another identity or role are ignored

  # Behaviour: BN-HTTP-21
  Scenario: The socket rejects a connection with no valid session
    Given a visitor has no authenticated Bnest session
    When the visitor's browser opens the family chat GraphQL socket
    Then the socket handshake is rejected

  Rule: GraphiQL disabled in production

  # Behaviour: BN-GQL-23
  # Exemption(e2e): a production-compiled release is not started for exact-origin E2E; alternative-proof: bnest-app:test:integration / A production endpoint does not serve GraphiQL
  @e2e-exempt
  Scenario: A production endpoint does not serve GraphiQL
    Given the endpoint is configured for the production environment
    When a visitor requests the GraphiQL page
    Then the response is not found (404)
    And no GraphiQL route is compiled or mounted

  Rule: Image attachments

  Scenario: A member sends a photo-only message with uploaded attachment ids
    When the user sends a family chat photo message with a fresh client message ID
    Then the response returns the committed message with 1 attachment
    And the family chat room holds exactly one message with that client message ID

  Scenario: An empty family chat message without photos is rejected
    When the user sends an empty family chat message with a fresh client message ID
    Then the response is a safe "VALIDATION_FAILED" error

  Scenario: A message naming another member's photo is rejected
    Given another member has uploaded a photo
    When the user sends a family chat message naming that photo
    Then the response is a safe "VALIDATION_FAILED" error

  Scenario: A reply to a photo-only message previews as Photo
    Given another member has sent a photo-only message
    When the user replies to that message with a fresh client message ID
    Then the response returns the committed message quoting "Photo"
