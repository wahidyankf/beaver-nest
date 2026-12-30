Feature: Family chat room

  Background:
    Given an approved user is logged in

  Rule: Canonical route

  # Behaviour: BN-HTTP-16
  # Behaviour: BN-HTTP-17
  Scenario Outline: A visitor reaches Ruang Keluarga from either family chat address
    When a visitor opens "<address>"
    Then the current route is "/family-chat/ruang-keluarga"
    And the page displays the heading "Ruang Keluarga"

    Examples:
      | address                     |
      | /family-chat                |
      | /family-chat/ruang-keluarga |

  # Behaviour: BN-FAM-01
  @fe-vitest-unit
  # Exemption(integration): the notice is hidden by browser JavaScript from GraphQL results and Phoenix.ConnTest executes no JavaScript, so it sees only the static shell; alternative-proof: bnest-web-fe-e2e:test:e2e / The room shows an empty state before any message
  @integration-exempt
  Scenario: The room shows an empty state before any message
    Given a visitor opens "/family-chat/ruang-keluarga" with no messages
    Then the room shows "Start the family conversation."
    And the room shows "Messages from everyone at home will appear here."
    When the first message arrives
    Then the empty state notice is gone

  # Behaviour: BN-HTTP-18
  Scenario: An unknown room slug is a plain not found response
    When a visitor opens "/family-chat/no-such-room"
    Then the room answers not found with the body "Not found"
    And the room reveals no room name

  Rule: Online send status

  # Behaviour: BN-FAM-02
  @fe-vitest-unit
  Scenario: A member sends a message online and sees it reach Sent
    Given a visitor opens "/family-chat/ruang-keluarga"
    When the visitor sends the family chat message "On my way"
    Then the message shows status "Sending"
    And the message reaches status "Sent"

  # Behaviour: BN-FAM-03
  @fe-vitest-unit
  Scenario: A network failure shows Retrying then automatic recovery
    Given a visitor opens "/family-chat/ruang-keluarga"
    When the visitor sends a family chat message during a retryable network failure
    Then the message shows status "Retrying in …"
    When the network recovers
    Then the message reaches status "Sent"

  # Behaviour: BN-FAM-04
  @fe-vitest-unit
  Scenario: A non-retryable rejection shows Couldn't send
    Given a visitor opens "/family-chat/ruang-keluarga"
    When the visitor sends a family chat message the server rejects as invalid
    Then the message shows status "Couldn't send"
    And no automatic retry is attempted

  Rule: Bounded per-room outbox

  # Behaviour: BN-FAM-05
  @fe-vitest-unit
  Scenario: A 101st waiting message in one room is refused with a retry-or-discard hint
    Given a visitor opens "/family-chat/ruang-keluarga"
    And the visitor already has 100 messages waiting to send in this room
    When the visitor attempts to queue one more message
    Then the new message is not queued
    And the composer explains the retry-or-discard remediation

  Rule: Message actions

  # Behaviour: BN-FAM-06
  @fe-vitest-unit
  Scenario Outline: A member opens the message action menu
    Given a visitor opens "/family-chat/ruang-keluarga" with at least one committed message
    When the visitor <entry point> on that message
    Then the message action menu opens for that message
    And keyboard focus is inside the menu

    Examples:
      | entry point                                   |
      | presses and holds for 500 milliseconds        |
      | opens the browser context menu                |
      | activates the actions control                  |
      | moves focus to the message and presses Enter  |

  @fe-vitest-unit
  Scenario: Closing the menu returns focus to the message it came from
    Given the message action menu is open for a committed message
    When the visitor presses Escape
    Then the menu closes
    And keyboard focus is on that same message

  @fe-vitest-unit
  Scenario: A press that turns into a scroll does not open the menu
    Given a visitor opens "/family-chat/ruang-keluarga"
    When the visitor presses a message and moves more than 10 pixels before releasing
    Then no action menu opens

  @fe-vitest-unit
  Scenario: Only one menu is open at a time
    Given the message action menu is open for one committed message
    When the visitor opens the menu on a different message
    Then only the second message has an open menu

  # Behaviour: BN-CFG-10
  @fe-vitest-unit
  Scenario: A committed message offers both actions
    Given a visitor opens "/family-chat/ruang-keluarga" with at least one committed message
    When the visitor opens the action menu on that message
    Then the menu offers exactly "Reply" and "Copy text"
    And both actions are available

  @fe-vitest-unit
  Scenario Outline: The actions control is visible, large enough to press, beside its bubble and inside the history
    Given the viewport is set to "<viewport>"
    And a visitor opens "/family-chat/ruang-keluarga" with at least one committed message
    When the page is laid out
    Then the actions control of that message is visible without a hover
    And the actions control of that message is at least 44 by 44 CSS pixels
    And the actions control of that message does not overlap its bubble
    And the actions control of that message is inside the history
    And the actions control of that message has an accessible name

    Examples:
      | viewport          |
      | narrow 320x568    |
      | phone 360x640     |
      | mobile 390x844    |
      | landscape 844x390 |
      | tablet 768x1024   |
      | desktop 1280x800  |

  @fe-vitest-unit
  Scenario: The actions control has an accessible name
    Given a visitor opens "/family-chat/ruang-keluarga" with at least one committed message
    When the page is laid out
    Then the actions control of that message has an accessible name

  @fe-vitest-unit
  Scenario: Holding a message to open its menu clears the text the browser selects during the press
    Given a visitor opens "/family-chat/ruang-keluarga" with at least one committed message
    When the visitor presses and holds for 900 milliseconds on that message while the browser selects its text
    Then the message action menu opens for that message
    And no text is selected in the room

  # Behaviour: BN-FAM-10
  @fe-vitest-unit
  Scenario Outline: A message that is not yet committed cannot be replied to
    Given the visitor's own message is in the "<state>" state
    When the visitor opens the action menu on it
    Then "Reply" is present and unavailable
    And the menu states that the message must send before it can be replied to
    And "Copy text" remains available

    Examples:
      | state                  |
      | Waiting for connection |
      | Sending                |
      | Retrying               |
      | Couldn't send          |

  @fe-vitest-unit
  Scenario: A system message can be replied to like any other
    Given the room holds a committed system message
    When the visitor opens the action menu on it
    Then "Reply" is available

  # Behaviour: BN-FAM-07
  @fe-vitest-unit
  Scenario: Copying a message puts its text on the clipboard
    Given the visitor opens the action menu on a message whose body is "Dinner is ready"
    When the visitor chooses "Copy text"
    Then the clipboard holds exactly "Dinner is ready"
    And the room announces that the message was copied

  # Behaviour: BN-FAM-07
  @fe-vitest-unit
  # Exemption(e2e): a rejected Clipboard API promise is driven directly in the frontend Vitest+Gherkin harness, where a real browser would grant permission instead; alternative-proof: bnest-web:test:unit:fe / A refused clipboard is reported, not swallowed
  @e2e-exempt
  # Exemption(integration): a refused clipboard write is a browser API outcome the server never reaches; alternative-proof: bnest-web:test:unit:fe / A refused clipboard is reported, not swallowed
  @integration-exempt
  Scenario: A refused clipboard is reported, not swallowed
    Given the browser refuses clipboard write access
    When the visitor chooses "Copy text" on a committed message
    Then the room states that the text could not be copied
    And the menu closes

  @fe-vitest-unit
  @fine-pointer
  Scenario: A fine-pointer Enter send keeps keyboard focus in the Family composer
    Given a visitor opens "/family-chat/ruang-keluarga" with focus in the composer
    And the visitor's pointer is a fine pointer
    When the visitor types "Keyboard send" and presses "Enter" in the family composer
    Then keyboard focus is in the message input
    And the family room sends 1 messages

  @fe-vitest-unit
  # Exemption(integration): the actions control is drawn by the browser from each committed message, which Phoenix.LiveViewTest never renders; alternative-proof: bnest-web-fe-e2e:test:e2e / Every message in the history has an actions control
  @integration-exempt
  Scenario: Every message in the history has an actions control
    When a visitor opens "/family-chat/ruang-keluarga" with at least one committed message
    Then every message in the history has an actions control

  Rule: Composing a reply

  # Behaviour: BN-FAM-08
  @fe-vitest-unit
  Scenario: Choosing Reply puts the target above the message input
    Given the visitor opens the action menu on a message from "Ayah" reading "Nanti aku jemput jam 5"
    When the visitor chooses "Reply"
    Then the composer shows a reply strip naming "Ayah"
    And the strip shows the text of that message
    And keyboard focus is in the message input
    And the room announces that the visitor is replying to "Ayah"

  @fe-vitest-unit
  Scenario Outline: Typing right after choosing Reply reaches the message input
    Given the viewport is set to "<viewport>"
    And a visitor opens "/family-chat/ruang-keluarga" with at least one committed message
    When the visitor <entry point> on that message
    And the visitor chooses "Reply" and types "Oke, jam lima" at once
    And a moment later keyboard focus is still in the message input
    Then the message input holds "Oke, jam lima"

    Examples:
      | viewport         | entry point                                     |
      | narrow 320x568   | presses and holds for 900 milliseconds          |
      | narrow 320x568   | activates the actions control                   |
      | narrow 320x568   | moves focus to the message and presses Enter    |
      | desktop 1280x800 | presses and holds for 900 milliseconds          |
      | desktop 1280x800 | activates the actions control                   |
      | desktop 1280x800 | moves focus to the message and presses Enter    |

  @fe-vitest-unit
  Scenario: A long quoted message is shortened in the strip
    Given the selected message body is 400 graphemes long
    When the reply strip renders it
    Then at most 160 graphemes are shown before the ellipsis
    And the shown text ends with an ellipsis

  # Behaviour: BN-FAM-08
  @fe-vitest-unit
  Scenario Outline: The member abandons the reply
    Given the composer shows a reply strip
    And the visitor has typed "Oke" without sending
    When the visitor <action>
    Then the reply strip is gone
    And the message input still holds "Oke"

    Examples:
      | action                                    |
      | activates the cancel control on the strip |
      | presses Escape in the message input       |

  @fe-vitest-unit
  Scenario: The reply target does not survive a reload
    Given the composer shows a reply strip
    When the visitor reloads the page
    Then no reply strip is shown

  @fe-vitest-unit
  Scenario: Sending clears the reply target
    Given the composer shows a reply strip
    When the visitor sends the message
    Then no reply strip is shown
    And the next message the visitor sends carries no reply target

  Rule: Reading a reply

  # Behaviour: BN-FAM-09
  @fe-vitest-unit
  Scenario Outline: A reply carries its quote through each arrival path
    Given another member has replied to one of the visitor's messages
    When the reply reaches the visitor through <path>
    Then the reply renders a quote naming the original sender
    And the quote shows the original message text

    Examples:
      | path                                    |
      | the first history page                  |
      | an older history page                   |
      | the live subscription                   |
      | reconnect catch-up after a dropped socket |

  @fe-vitest-unit
  Scenario: A reply to a reply shows only one level of quote
    Given message A exists
    And message B is a reply to A
    When a reply to B is rendered
    Then that reply shows a quote of B
    And that quote shows no quote of its own

  # Behaviour: BN-FAM-09
  @fe-vitest-unit
  Scenario: The original is already on screen
    Given a reply and the message it quotes are both loaded
    When the visitor activates the quote
    Then the history scrolls to the original message
    And that message is highlighted
    And keyboard focus moves to it

  # Behaviour: BN-FAM-09
  @fe-vitest-unit
  Scenario: The original is above the loaded window
    Given a reply quotes a message two older pages above the loaded window
    When the visitor activates the quote
    Then older pages are loaded until the original is present
    And the history scrolls to it

  @fe-vitest-unit
  Scenario: The original is beyond the jump bound
    Given a reply quotes a message more than five older pages above the loaded window
    When the visitor activates the quote
    Then no more than five older pages are requested
    And the room states that the message is too far back to jump to

  @fe-vitest-unit
  Scenario: Highlighting respects reduced motion
    Given the visitor's system requests reduced motion
    When the visitor jumps to a quoted message
    Then the message is marked without an animated pulse

  Rule: Keyboard reach of the message history

  # Behaviour: BN-FAM-11
  @fe-vitest-unit
  @fine-pointer
  Scenario: The whole journey works from the keyboard alone
    Given a visitor opens "/family-chat/ruang-keluarga" using only a keyboard
    And the visitor's pointer is a fine pointer
    When the visitor moves focus into the history, selects a message, opens the menu, chooses "Reply", types, and sends
    Then the sent message renders a quote of the selected message
    And focus is never left on a control the visitor cannot operate

  # Behaviour: BN-FAM-11
  @fe-vitest-unit
  Scenario: Tab does not walk through every message in the room
    Given the history holds 50 messages
    When the visitor presses Tab from the control before the history
    Then focus enters the history exactly once
    And the arrow keys move between messages

  @fe-vitest-unit
  Scenario: A quote exposes an accessible name naming its sender
    Given a reply quoting a message from "Ayah" is rendered
    When assistive technology reads that reply
    Then the quote exposes an accessible name naming "Ayah"
    And the quote is exposed as an activatable control

  # Behaviour: BN-FAM-11
  @fe-vitest-unit
  Scenario Outline: The keys that move focus through the history bring the focused message into view
    Given the viewport is set to "desktop 1440x900"
    And the history holds 50 messages
    When a visitor opens "/family-chat/ruang-keluarga"
    And the history is laid out on the screen
    And the visitor presses Tab from the control before the history
    And the visitor presses "ArrowUp" <lead presses> times
    Then the focused message is the message with the number <start>
    When the visitor presses "<key>" <presses> times
    Then the focused message is inside the visible history
    And the focused message is the message with the number <number>

    Examples:
      | lead presses | start | key       | presses | number |
      | 0            | 49    | ArrowUp   | 30      | 19     |
      | 0            | 49    | Home      | 1       | 0      |
      | 30           | 19    | ArrowDown | 15      | 34     |
      | 30           | 19    | End       | 1       | 49     |

  @fe-vitest-unit
  Scenario: The action menu opened from the keyboard sits beside its message
    Given the viewport is set to "desktop 1440x900"
    And the history holds 50 messages
    When a visitor opens "/family-chat/ruang-keluarga"
    And the history is laid out on the screen
    And the visitor presses Tab from the control before the history
    And the visitor presses "ArrowUp" 30 times
    And the visitor presses "Enter"
    Then the message action menu is beside the focused message inside the screen

  @fe-vitest-unit
  Scenario: A message taller than the window shows its top when focus reaches it
    Given the viewport is set to "landscape 844x390"
    And the history holds 49 messages and a message taller than the window follows them
    When a visitor opens "/family-chat/ruang-keluarga"
    And the history is laid out on the screen
    And the visitor presses Tab from the control before the history
    And the visitor presses "ArrowUp" 1 times
    Then the focused message is not the newest message
    And the visitor presses "ArrowDown" 1 times
    Then the focused message is the tall message
    And the top of the focused message is inside the visible history

  @fe-vitest-unit
  Scenario: A message already in view does not move the history
    Given the viewport is set to "desktop 1440x900"
    And the history holds 50 messages
    When a visitor opens "/family-chat/ruang-keluarga"
    And the history is laid out on the screen
    And the visitor presses Tab from the control before the history
    And the visitor presses "ArrowUp" 30 times
    And the history's position is noted
    And the visitor presses "ArrowDown" 1 times
    Then the focused message is inside the visible history
    And the focused message is the message with the number 20
    And the history has not moved since its position was noted

  Rule: Family Chat conversation has most of a phone screen

  @fe-vitest-unit
  Scenario Outline: The Family Chat history has most of the screen with an empty draft
    Given the viewport is set to "<viewport>"
    And the visitor's pointer is a touch pointer
    When a visitor opens "/family-chat/ruang-keluarga"
    And the page is laid out
    Then the history takes at least <share> percent of the screen with an empty draft

    Examples:
      | viewport          | share |
      | narrow 320x568    | 58    |
      | phone 360x640     | 62    |
      | mobile 390x844    | 75    |
      | landscape 844x390 | 52    |

  @fe-vitest-unit
  Scenario: The newest message is fully above the composer on a phone
    Given the viewport is set to "mobile 390x844"
    And the visitor's pointer is a touch pointer
    And the history holds 3 messages
    When a visitor opens "/family-chat/ruang-keluarga"
    And the page is laid out
    Then the newest message is fully above the composer

  @fe-vitest-unit
  Scenario: The header and the composer leave most of a phone screen to the history
    Given the viewport is set to "mobile 390x844"
    And the visitor's pointer is a touch pointer
    And the history holds 3 messages
    When a visitor opens "/family-chat/ruang-keluarga"
    And the page is laid out
    Then the header and the composer take at most 180 pixels outside the history

  Rule: Family Chat composer hint

  # Behaviour: BN-FAM-32
  @fe-vitest-unit
  @fine-pointer
  Scenario Outline: The Family Chat send shortcut hint follows the pointer
    Given the viewport is set to "<viewport>"
    And the visitor's pointer is a <pointer> pointer
    When a visitor opens "/family-chat/ruang-keluarga"
    And the page is laid out
    Then the send shortcut hint reads "<hint>"
    And the send shortcut hint <row use>

    Examples:
      | pointer | viewport         | hint                                      | row use      |
      | fine    | desktop 1440x900 | Enter to send, Shift+Enter for a new line | takes a row  |
      | fine    | narrow 320x568   | Enter to send, Shift+Enter for a new line | takes a row  |
      | touch   | mobile 390x844   | Shift+Enter to send                       | takes no row |
      | touch   | tablet 1024x768  | Shift+Enter to send                       | takes no row |

  Rule: Family Chat message box reads clearly

  # Behaviour: BN-FAM-32
  @fe-vitest-unit
  Scenario: The Family Chat message box has an accessible name
    Given a visitor opens "/family-chat/ruang-keluarga"
    When the page is laid out
    Then the Family Chat message box is named "Message the family"

  # Behaviour: BN-FAM-32
  @fe-vitest-unit
  Scenario: The Family Chat message box placeholder meets the contrast target
    Given a visitor opens "/family-chat/ruang-keluarga"
    When the page is laid out
    Then the message box placeholder has at least 4.5 to 1 contrast with the box

  @fe-vitest-unit
  Scenario: The Family Chat Send button has four equal round corners
    Given a visitor opens "/family-chat/ruang-keluarga"
    When the page is laid out
    Then the Family Chat Send button has four equal corner radii

  Rule: Single light appearance in Family Chat

  # Behaviour: BN-FAM-31
  @fe-vitest-unit
  Scenario: Family Chat keeps one light appearance and has no theme control
    Given the visitor's system prefers a dark color scheme
    When an approved admin opens "/family-chat/ruang-keluarga"
    Then the page has no color theme control
    And the page background is light

  Rule: Keyboard reach of message content

  # Behaviour: BN-FAM-11
  @fe-vitest-unit
  Scenario: Tab moves from a message into its links and opens one
    Given Ayah has sent the family chat message "Dinner plan: [home](https://example.test/home) and [list](https://example.test/list)"
    When a visitor opens "/family-chat/ruang-keluarga"
    And the visitor presses Tab from the control before the history
    And the visitor presses "Tab"
    Then keyboard focus is on "home"
    When the visitor presses "Tab"
    Then keyboard focus is on "list"
    When the visitor presses "Enter"
    Then the link "list" opens its address in a new tab
    And no action menu opens

  # Behaviour: BN-FAM-11
  @fe-vitest-unit
  Scenario: Tab and Shift+Tab pass through message content without a trap
    Given Ayah has sent this family chat message:
      """
      Dinner plan: [home](https://example.test/home)

      | Menu | Drink | Dessert | Notes | Seats |
      | ---- | ----- | ------- | ----- | ----- |
      | Nasigorengkampungspesialbuatkeluargakitasemua | Tehmanisdengansusuhangatbersamakeluarga | Kuehmangkokdaripasarpagihariinisegarsekali | Pedasnyasedanglebihenakdimakanbersama | Tigaorangdewasadanduaanakkecil |

      ```mermaid
      flowchart TD
        A[Pick up] --> B[Dinner]
      ```
      """
    And the "table" in the message is wider than its box
    When a visitor opens "/family-chat/ruang-keluarga"
    Then the message shows a diagram labelled "Flowchart"
    When the visitor presses Tab from the control before the history
    And the visitor presses "Tab"
    Then keyboard focus is on "home"
    When the visitor presses "Tab"
    Then keyboard focus is on "table"
    When the visitor presses "Tab"
    Then keyboard focus is on "Diagram source"
    When the visitor presses "Tab"
    Then keyboard focus is outside the history
    When the visitor presses "Shift+Tab"
    Then keyboard focus is on "Diagram source"
    When the visitor presses "Shift+Tab"
    Then keyboard focus is on "table"
    When the visitor presses "Shift+Tab"
    Then keyboard focus is on "home"
    When the visitor presses "Shift+Tab"
    Then keyboard focus is on the message "Dinner plan"

  @fe-vitest-unit
  Scenario: Escape returns focus from message content to the message
    Given Ayah has sent the family chat message "Earlier note"
    And Ayah has sent the family chat message "Dinner plan: [home](https://example.test/home)"
    When a visitor opens "/family-chat/ruang-keluarga"
    And the visitor presses Tab from the control before the history
    And the visitor presses "Tab"
    Then keyboard focus is on "home"
    When the visitor presses "Escape"
    Then keyboard focus is on the message "Dinner plan"
    When the visitor presses "ArrowUp"
    Then keyboard focus is on the message "Earlier note"

  @fe-vitest-unit
  Scenario Outline: Keys inside message content keep their own meaning
    Given Ayah has sent this family chat message:
      """
      Dinner plan: [home](https://example.test/home)

      | Menu | Drink | Dessert | Notes | Seats |
      | ---- | ----- | ------- | ----- | ----- |
      | Nasigorengkampungspesialbuatkeluargakitasemua | Tehmanisdengansusuhangatbersamakeluarga | Kuehmangkokdaripasarpagihariinisegarsekali | Pedasnyasedanglebihenakdimakanbersama | Tigaorangdewasadanduaanakkecil |

      ```mermaid
      flowchart TD
        A[Pick up] --> B[Dinner]
      ```
      """
    And the "table" in the message is wider than its box
    When a visitor opens "/family-chat/ruang-keluarga"
    Then the message shows a diagram labelled "Flowchart"
    When the visitor presses Tab from the control before the history
    And the visitor presses "Tab" until keyboard focus is on "<content>"
    And the visitor presses "<key>"
    Then <effect>
    And the message "Dinner plan" is the keyboard stop
    And no action menu opens

    Examples:
      | content        | key        | effect                                         |
      | home           | Enter      | the link "home" opens its address in a new tab |
      | Diagram source | Enter      | the diagram source is shown                    |
      | Diagram source | Space      | the diagram source is shown                    |
      | table          | ArrowRight | the "table" is scrolled to the right           |

  @fe-vitest-unit
  Scenario: The diagram source opens from the keyboard
    Given Ayah has sent this family chat message:
      """
      ```mermaid
      flowchart TD
        A[Pick up] --> B[Dinner]
      ```
      """
    When a visitor opens "/family-chat/ruang-keluarga"
    Then the message shows a diagram labelled "Flowchart"
    When the visitor presses Tab from the control before the history
    And the visitor presses "Tab"
    Then keyboard focus is on "Diagram source"
    When the visitor presses "Enter"
    Then the diagram source is shown
    When the visitor presses "Tab"
    Then keyboard focus is outside the history

  @fe-vitest-unit
  Scenario: A scrolled diagram can be scrolled from the keyboard
    Given the viewport is set to "mobile 320x640"
    And Ayah has sent this family chat message:
      """
      ```mermaid
      flowchart LR
        A[Pick up the children from the school gate] --> B[Cook dinner together at home] --> C[Eat together at the table]
      ```
      """
    And the "diagram" in the message is wider than its box
    When a visitor opens "/family-chat/ruang-keluarga"
    Then the message shows a diagram labelled "Flowchart"
    When the visitor presses Tab from the control before the history
    And the visitor presses "Tab"
    Then keyboard focus is on "diagram"
    And the "diagram" shows a visible focus ring
    When the visitor presses "ArrowRight"
    Then the "diagram" is scrolled to the right
    And keyboard focus is on "diagram"

  @fe-vitest-unit
  Scenario Outline: A wide table, code block or diagram can be scrolled from the keyboard
    Given the viewport is set to "<viewport>"
    And Ayah has sent a wide "<kind>" message
    When a visitor opens "/family-chat/ruang-keluarga"
    And the visitor presses Tab from the control before the history
    And the visitor presses "Tab"
    Then keyboard focus is on "<kind>"
    And the "<kind>" shows a visible focus ring
    When the visitor presses "ArrowRight"
    Then the "<kind>" is scrolled to the right
    And keyboard focus is on "<kind>"

    Examples:
      | kind       | viewport       |
      | table      | mobile 390x844 |
      | code block | mobile 390x844 |
      | diagram    | mobile 320x640 |

  @fe-vitest-unit
  Scenario: A table or code block that fits is not a tab stop
    Given Ayah has sent this family chat message:
      """
      Dinner plan:

      | Menu | Seats |
      | ---- | ----- |
      | Rice | 4     |

      ```text
      rice for four
      ```
      """
    And the "table" in the message fits its box
    And the "code block" in the message fits its box
    When a visitor opens "/family-chat/ruang-keluarga"
    And the visitor presses Tab from the control before the history
    And the visitor presses "Tab"
    Then keyboard focus is outside the history

  @fe-vitest-unit
  Scenario: Only the focused message's links are reachable
    Given the history holds 50 messages, each with a link
    When a visitor opens "/family-chat/ruang-keluarga"
    And the visitor presses Tab from the control before the history
    And the visitor presses "Tab"
    Then keyboard focus is on "link 49"
    And exactly one link in the history is a tab stop
    When the visitor presses "Shift+Tab"
    Then keyboard focus is on the message "Note 49"
    When the visitor presses "ArrowUp"
    Then keyboard focus is on the message "Note 48"
    When the visitor presses "Tab"
    Then keyboard focus is on "link 48"

  @fe-vitest-unit
  Scenario: A new message keeps the focused message's content reachable
    Given Ayah has sent the family chat message "Dinner plan: [home](https://example.test/home)"
    When a visitor opens "/family-chat/ruang-keluarga"
    And the visitor presses Tab from the control before the history
    And Ayah sends the family chat message "Later note" while the visitor watches
    And the visitor presses "Tab"
    Then keyboard focus is on "home"
    And the message "Dinner plan" is the keyboard stop

  @fe-vitest-unit
  Scenario Outline: A diagram in an older message can be reached from the keyboard on a phone
    Given the viewport is set to "<viewport>"
    And a visitor opens "/family-chat/ruang-keluarga"
    And Ayah has sent this family chat message:
      """
      ```mermaid
      flowchart LR
        A[Pick up the children from the school gate] --> B[Cook dinner together at home] --> C[Eat together at the table]
      ```
      """
    And the "diagram" in the message is wider than its box
    When the visitor sends this family chat message:
      """
      Later note
      """
    And the visitor presses Tab from the control before the history
    Then the message "Later note" is the keyboard stop
    When the visitor presses "ArrowUp"
    Then the message "Pick up the children" is the keyboard stop
    When the visitor presses "Tab"
    Then keyboard focus is on "diagram"
    When the visitor presses "ArrowRight"
    Then the "diagram" is scrolled to the right
    When the visitor presses "Tab"
    Then keyboard focus is on "Diagram source"
    When the visitor presses "Enter"
    Then the diagram source is shown

    Examples:
      | viewport        |
      | narrow 320x568  |
      | mobile 390x844  |

  @fe-vitest-unit
  Scenario Outline: Keyboard focus stays in a diagram's message when its picture replaces the source
    Given the viewport is set to "<viewport>"
    And the diagram engine is held until the visitor releases it
    And Ayah has sent this family chat message:
      """
      ```mermaid
      flowchart LR
        A[Pick up the children from the school gate] --> B[Cook dinner together at home] --> C[Eat together at the table]
      ```
      """
    And Ayah has sent 12 family chat messages after that
    And a visitor opens "/family-chat/ruang-keluarga"
    And the "code block" in the message is wider than its box
    When the visitor presses Tab from the control before the history
    And the visitor presses "ArrowUp" until the message "Pick up the children" is the keyboard stop
    Then the message "Pick up the children" is the keyboard stop
    When the visitor presses "Tab"
    Then keyboard focus is on "code block"
    When the visitor releases the diagram engine
    Then the message shows a diagram labelled "Flowchart"
    And keyboard focus is inside the keyboard stop message

    Examples:
      | viewport        |
      | narrow 320x568  |
      | mobile 390x844  |

  @fe-vitest-unit
  Scenario: The quote card can be used from the keyboard
    Given Ayah has sent the family chat message "Dinner plan: at seven"
    When a visitor opens "/family-chat/ruang-keluarga"
    And the visitor replies to the message with "Thanks, see you there"
    And the visitor presses Tab from the control before the history
    And the visitor presses "Tab"
    Then keyboard focus is on "quote card"
    When the visitor presses "Enter"
    Then the message "Dinner plan" is the keyboard stop

  Rule: Resume, online reaction, backoff, and seven-day expiry

  # Behaviour: BN-FAM-12
  @fe-vitest-unit
  Scenario: Reopening the app resumes queued sends
    Given the visitor has a queued message left over from a closed session
    When the visitor reopens "/family-chat/ruang-keluarga"
    Then the queued message resumes toward Sent without visitor action

  # Behaviour: BN-FAM-12
  @fe-vitest-unit
  Scenario: A queued message survives a real browser reload while offline
    Given a fresh visitor opens "/family-chat/ruang-keluarga"
    When the visitor sends a family chat message during a retryable network failure
    Then the message shows status "Retrying in …"
    When the visitor reloads the page
    Then the message is durably queued for a closed tab to resume
    When the network recovers
    Then the message reaches status "Sent"

  # Behaviour: BN-FAM-12
  @fe-vitest-unit
  Scenario: A waiting message is sent as soon as the connection returns
    Given a visitor opens "/family-chat/ruang-keluarga"
    And a queued message shows status "Retrying in …"
    When the device reports it is back online
    Then the message starts sending at once and reaches status "Sent" without waiting out the countdown

  # Behaviour: BN-FAM-13
  @fe-vitest-unit
  Scenario: Each failed automatic retry waits longer than the last, up to one minute
    Given a visitor opens "/family-chat/ruang-keluarga"
    When a queued message fails five times with a retryable result
    Then the shown waits grow roughly 1, 2, 4, 8, 16 seconds and never exceed 60 seconds

  # Behaviour: BN-FAM-13
  @fe-vitest-unit
  Scenario: A message queued more than seven days becomes manual-only
    Given the visitor has a queued message created more than seven days ago
    When the visitor reopens "/family-chat/ruang-keluarga"
    Then the message is not automatically retried
    And the visitor can still manually retry or discard it

  # Behaviour: BN-FAM-14
  @fe-vitest-unit
  Scenario: An offline reply waits for the connection and stays a reply
    Given the visitor is offline with the room open
    When the visitor replies to a committed message
    Then the queued message shows status "Waiting for connection"
    And the waiting message will send as a reply to the message it answers

  # Behaviour: BN-FAM-14
  @fe-vitest-unit
  Scenario: A queued reply survives closing the app
    Given an offline reply is queued
    When the visitor reopens "/family-chat/ruang-keluarga" while still offline
    Then the queued reply is still present with its target

  # Behaviour: BN-FAM-14
  @fe-vitest-unit
  Scenario: A queued reply commits with its link on reconnect
    Given an offline reply is queued
    When the network recovers
    Then the reply reaches status "Sent" exactly once
    And the committed message renders its quote

  @fe-vitest-unit
  Scenario: A message queued before the update still sends after it
    Given a message was left waiting to send before the app was updated
    When the network recovers
    Then that message reaches status "Sent"
    And it commits as an ordinary message

  Rule: Auth expiry pause and logout isolation

  # Behaviour: BN-FAM-15
  @fe-vitest-unit
  Scenario: A waiting message stays waiting after sign-in expires and is never sent by another member
    Given a visitor opens "/family-chat/ruang-keluarga"
    And a message is queued
    When the visitor's authentication expires
    Then the message still shows status "Retrying in …"
    And another member signed in on the same device does not send it

  # Behaviour: BN-FAM-15
  @fe-vitest-unit
  # Exemption(integration): pausing the drain is browser outbox state, and a second user's queue on the same device is browser storage Phoenix.LiveViewTest never sees; alternative-proof: bnest-web-fe-e2e:test:e2e / Authentication expiry pauses the queue without cross-user drain
  @integration-exempt
  Scenario: Authentication expiry pauses the queue without cross-user drain
    Given a visitor opens "/family-chat/ruang-keluarga"
    And a message is queued
    When the visitor's authentication expires
    Then queue draining pauses for that namespace
    And no other user's session drains that queued message

  @fe-vitest-unit
  Scenario: Logging out discards the member's waiting messages
    Given a visitor opens "/family-chat/ruang-keluarga"
    And a message is queued
    When the visitor logs out
    Then the visitor's waiting messages are gone

  # Behaviour: BN-AUTH-08
  @fe-vitest-unit
  Scenario: Logging out turns off push notifications for this device session
    Given a visitor opens "/family-chat/ruang-keluarga"
    And a message is queued
    When the visitor logs out
    Then notifications are turned off for this device

  Rule: Live join before the room is ready

  # Behaviour: BN-FAM-38
  @fe-vitest-unit
  Scenario: A message committed while the live join is pending appears once the room is ready
    Given a visitor opens "/family-chat/ruang-keluarga" while the live subscription is still joining
    When a message is committed while the live subscription is still joining
    Then the room is not ready
    When the live subscription finishes joining
    Then the room is ready
    And the message committed during the join is shown

  # Behaviour: BN-FAM-39
  @fe-vitest-unit
  Scenario: A missed message is still fetched after its catch-up fails
    Given a visitor opens "/family-chat/ruang-keluarga" while the live subscription is still joining
    And the catch-up after the live join fails
    And a message is committed while the live subscription is still joining
    When the live subscription finishes joining
    And a message is committed while the room is live
    Then the offline banner is shown
    When the connection is re-established and the catch-up succeeds
    Then the room shows the message committed while the live subscription was joining
    And the room shows the message committed while the room was live
    And the offline banner is hidden

  # Behaviour: BN-FAM-40
  @fe-vitest-unit
  Scenario: Reaching the newest message during the join still fills the gap
    Given a visitor opens "/family-chat/ruang-keluarga" with unread messages past one page while the live subscription is still joining
    And the visitor reaches the newest message while the live subscription is still joining
    And a message is committed while the live subscription is still joining
    When the live subscription finishes joining
    Then the room shows the message committed while the live subscription was joining

  # Behaviour: BN-FAM-41
  @fe-vitest-unit
  Scenario: A message that arrives early is shown in its server order
    Given a visitor opens "/family-chat/ruang-keluarga" while the live subscription is still joining
    And the catch-up after the live join is held
    And a message is committed while the live subscription is still joining
    When the live subscription finishes joining
    And a message is committed while the room is live
    And the held catch-up is released
    Then the room shows the message committed while the live subscription was joining before the message committed while the room was live

  # Behaviour: BN-FAM-42
  @fe-vitest-unit
  Scenario: A join that never settles leaves the room usable and joins again
    Given a visitor opens "/family-chat/ruang-keluarga" while the live subscription never settles
    Then the room is ready
    And the offline banner is shown
    And the message box accepts input
    When the live subscription joins on a later attempt
    Then the offline banner is hidden

  # Behaviour: BN-FAM-43
  @fe-vitest-unit
  Scenario: A failed join is retried with growing delays until it succeeds
    Given a visitor opens "/family-chat/ruang-keluarga" while the first two live joins fail
    Then the offline banner is shown
    When the live subscription joins on a later attempt
    Then the room is ready
    And each retry waits longer than the one before it

  # Behaviour: BN-FAM-44
  @fe-vitest-unit
  Scenario: The offline banner clears once the room has caught up
    Given a visitor opens "/family-chat/ruang-keluarga" while the first live join fails
    And a message is committed while the live subscription is down
    Then the offline banner is shown
    When the live subscription joins on a later attempt
    Then the room shows the message committed while the live subscription was down
    And the offline banner is hidden

  # Behaviour: BN-FAM-45
  @fe-vitest-unit
  Scenario: A late join after a timeout leaves no second live subscription open
    Given a visitor opens "/family-chat/ruang-keluarga" while the first live join is held past its timeout
    Then the room is ready
    When the live subscription joins on a later attempt
    And the held live join finally answers
    Then the stale live subscription is cancelled
    And the room has one live subscription

  # Behaviour: BN-FAM-46
  @fe-vitest-unit
  Scenario Outline: A live message still arrives once a failed or timed-out live join has recovered
    Given a visitor opens "/family-chat/ruang-keluarga" while the first live join <outcome>
    When the live subscription joins on a later attempt
    And a message is committed while the room is live
    Then the room shows the message committed while the room was live

    Examples:
      | outcome                  |
      | fails                    |
      | is held past its timeout |

  Rule: Reconnect across Caddy promotion

  # Behaviour: BN-FAM-16
  # Behaviour: BN-REL-18
  @fe-vitest-unit
  # Exemption(integration): holding a socket across a live Caddy config reload crosses browser and release-infrastructure boundaries that Phoenix.LiveViewTest cannot observe; alternative-proof: bnest-web-fe-e2e:test:e2e / A connected client reconnects to the promoted slot without a page refresh
  @integration-exempt
  Scenario: A connected client reconnects to the promoted slot without a page refresh
    Given a visitor opens "/family-chat/ruang-keluarga" with the socket connected to the current slot
    When Caddy promotes a replacement slot
    Then the prior-slot socket closes
    And the browser subscribes on the promoted slot and completes catch-up within ten seconds
    And any queued send drains only after catch-up completes
    And the page does not reload

  @fe-vitest-unit
  # Exemption(integration): serving one revision's bundle against another revision's server crosses a release-infrastructure boundary Phoenix.LiveViewTest cannot stage; alternative-proof: bnest-web-fe-e2e:test:e2e / A browser still running the older app version can open the room and send after an update
  @integration-exempt
  Scenario: A browser still running the older app version can open the room and send after an update
    Given the newer app version is live
    When a browser running the previous app version opens "/family-chat/ruang-keluarga"
    Then the room loads
    And the visitor can send a message normally

  @fe-vitest-unit
  # Exemption(integration): rolling the routed slot back beneath a browser that keeps its bundle crosses a release-infrastructure boundary Phoenix.LiveViewTest cannot stage; alternative-proof: bnest-web-fe-e2e:test:e2e / After the app is rolled back, a visitor on the newer version can still open the room, reply, and see earlier quotes
  @integration-exempt
  Scenario: After the app is rolled back, a visitor on the newer version can still open the room, reply, and see earlier quotes
    Given a visitor on the newer version has a reply on screen
    When the app is rolled back to the previous version
    And the visitor replies again with the bundle it still holds
    Then the room loads
    And existing replies still render their quotes

  Rule: Reconnect on visibility resume

  # Behaviour: BN-FAM-16
  @fe-vitest-unit
  Scenario: A tab that lost its connection while hidden receives new messages again once it is shown, without reloading
    Given a visitor opens "/family-chat/ruang-keluarga" with the socket connected to the current slot
    When the tab is backgrounded with its connection silently dropped
    And the tab becomes visible again
    Then a fresh socket connection replaces the prior one
    And a message sent by another member now appears
    And the page does not reload

  @fe-vitest-unit
  @subscription-handshake
  Scenario: A reconnect never attempts to join the per-message subscription channel
    Given a visitor opens "/family-chat/ruang-keluarga" with the socket connected to the current slot
    When the tab is backgrounded with its connection silently dropped
    And the tab becomes visible again
    Then no phx_join frame is sent for any topic other than the control channel

  Rule: Release candidate proof

  # Behaviour: BN-FAM-33
  # This scenario's two near-simultaneous authenticated first requests
  # against a freshly promoted candidate independently reproduced a real
  # production race in `StorageCoordinator.ensure_started!/1`: an unlocked
  # check-and-maybe-restart let one request tear down the Ecto repo pid a
  # concurrent request was already mid-query against. Fixed with
  # `:global.trans/2` serialization (storage_coordinator.ex); see
  # learnings.md for the reproduction evidence.
  @fe-vitest-unit
  # Exemption(integration): promoting Caddy to a release candidate and driving two independent browser contexts against it crosses browser and release-infrastructure boundaries that Phoenix.LiveViewTest cannot observe; alternative-proof: bnest-web-fe-e2e:test:e2e / Two members prove draft, offline queue, and exact-once catch-up on the promoted candidate
  @integration-exempt
  Scenario: Two members prove draft, offline queue, and exact-once catch-up on the promoted candidate
    Given Caddy has promoted the release candidate
    And two members each open "/family-chat/ruang-keluarga"
    And one member queues a message while offline
    When the offline member's connection is restored
    Then the offline member's queued message drains exactly once after reconnect
    And neither member sees a duplicate or lost message

  Rule: Resuming at the last read position

  # Behaviour: BN-FAM-17
  @fe-vitest-unit
  Scenario: A returning member lands on the first unread message with an unread marker
    Given the family chat holds more earlier messages than one context page
    And the visitor has read the family chat up to a known message
    And 5 newer messages arrived while the visitor was away
    When the visitor reopens "/family-chat/ruang-keluarga"
    Then the first unread message is the first message in view
    And an unread marker separates the read messages from the new ones

  @fe-vitest-unit
  Scenario: Earlier messages are shown above the unread marker and older history can be loaded
    Given the family chat holds more earlier messages than one context page
    And the visitor has read the family chat up to a known message
    And 5 newer messages arrived while the visitor was away
    When the visitor reopens "/family-chat/ruang-keluarga"
    Then one bounded page of earlier messages is loaded above the unread marker
    And older history can still be loaded on request

  @fe-vitest-unit
  Scenario Outline: A member with nothing unread lands on the newest message
    Given <history>
    When <visit>
    Then the newest message is in view
    And no unread marker is shown

    Examples:
      | history                                                      | visit                                              |
      | the visitor has read every message in the family chat        | the visitor reopens "/family-chat/ruang-keluarga"  |
      | the visitor has never opened the family chat on this device  | a visitor opens "/family-chat/ruang-keluarga"      |

  @fe-vitest-unit
  Scenario: Reading down to the newest message moves the resume point
    Given the visitor has read the family chat up to a known message
    And 5 newer messages arrived while the visitor was away
    When the visitor reopens "/family-chat/ruang-keluarga"
    And the visitor scrolls down to the newest message
    And the visitor reopens "/family-chat/ruang-keluarga"
    Then the newest message is in view
    And no unread marker is shown

  # Behaviour: BN-FAM-18
  @fe-vitest-unit
  Scenario: More unread messages than one page still offer a way back to the newest
    Given the visitor left more unread messages behind than one page holds
    When the visitor reopens "/family-chat/ruang-keluarga"
    Then the first unread message is the first message in view
    And "New messages below" offers a way back to the newest message
    When the visitor jumps to the newest message
    Then the newest message is in view

  Rule: Composer focus and keyboard

  # Behaviour: BN-FAM-20
  @fe-vitest-unit
  Scenario: The composer keeps focus after a message is sent
    Given a visitor opens "/family-chat/ruang-keluarga" with focus in the composer
    When the visitor sends "Still typing" through the composer
    Then the composer still holds keyboard focus
    And activating the send control never takes focus from the message input
    And the composer is empty and ready for the next message

  # Behaviour: BN-FAM-19
  @fe-vitest-unit
  @fine-pointer
  Scenario Outline: Enter and Shift+Enter follow the pointer in Family Chat
    Given the viewport is set to "<viewport>"
    And the visitor's pointer is a <pointer>
    And a visitor opens "/family-chat/ruang-keluarga" with focus in the composer
    When the visitor types "Keyboard send" and presses "<key>" in the family composer
    Then the family room sends <sends> messages
    And the family composer shows "<box>"

    Examples:
      | viewport         | pointer       | key         | sends | box                        |
      | desktop 1440x900 | fine pointer  | Enter       | 1     | an empty box               |
      | desktop 1440x900 | fine pointer  | Shift+Enter | 0     | a new line after its draft |
      | narrow 320x568   | fine pointer  | Enter       | 1     | an empty box               |
      | narrow 320x568   | fine pointer  | Shift+Enter | 0     | a new line after its draft |
      | mobile 390x844   | touch pointer | Enter       | 0     | a new line after its draft |
      | mobile 390x844   | touch pointer | Shift+Enter | 1     | an empty box               |
      | tablet 1024x768  | touch pointer | Enter       | 0     | a new line after its draft |
      | tablet 1024x768  | touch pointer | Shift+Enter | 1     | an empty box               |

  # Behaviour: BN-FAM-19
  @fe-vitest-unit
  @fine-pointer
  Scenario Outline: Enter that confirms a composition does not send in Family Chat
    Given a visitor opens "/family-chat/ruang-keluarga" with focus in the composer
    And the visitor's pointer is a fine pointer
    And the visitor has typed "Still composing" without sending
    When the visitor confirms a <composition> composition with Enter in the family composer
    Then nothing is sent yet
    And the composer holds the draft "Still composing"

    Examples:
      | composition |
      | standard    |
      | Safari      |

  # Behaviour: BN-FAM-19
  @fe-vitest-unit
  @fine-pointer
  Scenario: Enter with keyCode 229 does not send in Family Chat
    Given a visitor opens "/family-chat/ruang-keluarga" with focus in the composer
    And the visitor's pointer is a fine pointer
    And the visitor has typed "Still composing" without sending
    When the visitor confirms a composition with keyCode 229 in the family composer
    Then nothing is sent yet
    And the composer holds the draft "Still composing"

  # Behaviour: BN-FAM-19
  @fe-vitest-unit
  @fine-pointer
  Scenario: A held Enter sends one message in Family Chat
    Given a visitor opens "/family-chat/ruang-keluarga" with focus in the composer
    And the visitor's pointer is a fine pointer
    And the visitor has typed "Held send" without sending
    When the visitor holds Enter in the family composer
    Then the family room sends 1 messages

  # Behaviour: BN-FAM-19
  @fe-vitest-unit
  Scenario: Shift+Enter does not send an empty Family Chat draft
    Given a visitor opens "/family-chat/ruang-keluarga" with focus in the composer
    And the visitor's pointer is a touch pointer
    When the visitor presses Shift+Enter with an empty draft
    Then nothing is sent yet
    And the composer is empty and ready for the next message

  # Behaviour: BN-FAM-20
  @fe-vitest-unit
  Scenario: Sending brings the visitor to their own message
    Given a visitor opens "/family-chat/ruang-keluarga" scrolled to a known older message
    When the visitor sends "Down here with everyone" through the composer
    Then the visitor's own message is in view

  Rule: Scroll anchor and live-region announcements

  # Behaviour: BN-FAM-21
  @fe-vitest-unit
  Scenario: Loading older history preserves the visitor's scroll anchor
    Given a visitor opens "/family-chat/ruang-keluarga" scrolled to a known older message
    When the visitor loads an older history page
    Then the previously visible message remains at the same visual position

  # Behaviour: BN-FAM-22
  @fe-vitest-unit
  Scenario: A new message is announced to assistive technology without moving focus from the composer
    Given a visitor opens "/family-chat/ruang-keluarga" with focus in the composer
    When another member's message arrives away from the bottom of the scroll position
    Then a live-region announcement names the new message
    And focus remains in the composer

  @fe-vitest-unit
  Scenario: A new message away from the bottom shows "New messages below" instead of scrolling
    Given a visitor opens "/family-chat/ruang-keluarga" with focus in the composer
    When another member's message arrives away from the bottom of the scroll position
    Then "New messages below" is shown instead of auto-scrolling

  Rule: Push permission UX and no authenticated caching

  # Behaviour: BN-FAM-23
  @fe-vitest-unit
  # Exemption(e2e): headless Playwright Chromium reports every notification permission as denied, always exposes Notification and PushManager, and is never an iOS browser, so it cannot present an undecided, subscribed, uninstalled, or unsupported device; alternative-proof: bnest-web:test:unit:fe / The room shows the correct push permission state
  @e2e-exempt
  # Exemption(integration): the device's notification permission, service worker, and push support are browser capabilities the server never sees; alternative-proof: bnest-web:test:unit:fe / The room shows the correct push permission state
  @integration-exempt
  Scenario Outline: The room shows the correct push permission state
    Given the visitor's device reports push state "<device state>"
    When a visitor opens "/family-chat/ruang-keluarga"
    Then the room shows the control "<control text>"

    Examples:
      | device state                | control text                              |
      | available, not yet decided  | Enable notifications                      |
      | subscription active         | Notifications on                          |
      | requires installation       | Install Beaver Nest first                 |
      | unsupported                 | Notifications unavailable in this browser |

  # Behaviour: BN-FAM-23
  @fe-vitest-unit
  Scenario: The room shows that notifications are blocked
    Given the visitor's device reports push state "permission denied"
    When a visitor opens "/family-chat/ruang-keluarga"
    Then the room shows the control "Notifications blocked"

  # Behaviour: BN-FAM-23
  @fe-vitest-unit
  # Exemption(e2e): headless Playwright Chromium reports the notification permission as denied, so the room never offers "Turn off" there and a subscription cannot be turned off from it; alternative-proof: bnest-web:test:unit:fe / A member disables notifications from the room
  @e2e-exempt
  # Exemption(integration): turning notifications off unsubscribes the browser's push subscription, a browser capability Phoenix.LiveViewTest never reaches; alternative-proof: bnest-web:test:unit:fe / A member disables notifications from the room
  @integration-exempt
  Scenario: A member disables notifications from the room
    Given a visitor opens "/family-chat/ruang-keluarga" with an active push subscription
    When the visitor selects "Turn off"
    Then the room shows the control "Enable notifications"

  # Behaviour: BN-FAM-24
  @fe-vitest-unit
  # Exemption(integration): inspecting the service worker's Cache Storage contents requires a real browser cache implementation; alternative-proof: bnest-web-fe-e2e:test:e2e / The service worker cache stores no authenticated content
  @integration-exempt
  Scenario: The service worker cache stores no authenticated content
    Given a visitor opens "/family-chat/ruang-keluarga" and exchanges messages
    When the service worker's Cache Storage is inspected
    Then it contains only static build assets
    And it contains no navigation response, message, or GraphQL response

  # Behaviour: BN-FAM-24
  @fe-vitest-unit
  Scenario: Opening the room offline shows no signed-in messages from the device's saved copy
    Given a visitor has exchanged messages
    When the visitor opens the room while offline
    Then the page shows no messages and no signed-in content

  Rule: Responsive and accessible presentation

  @fe-vitest-unit
  Scenario Outline: Every control in the room is reachable by keyboard with a visible focus indicator
    Given the viewport is set to "<viewport>"
    When a visitor opens "/family-chat/ruang-keluarga"
    Then every control is reachable by keyboard with a visible focus indicator

    Examples:
      | viewport             |
      | desktop 1280x800     |
      | tablet 768x1024      |
      | mobile 393x852       |
      | desktop 1280x800 200%|

  # Behaviour: BN-FAM-25
  @fe-vitest-unit
  Scenario Outline: The room has no horizontal page scroll
    Given the viewport is set to "<viewport>"
    When a visitor opens "/family-chat/ruang-keluarga"
    Then no horizontal page scroll is present

    Examples:
      | viewport             |
      | desktop 1280x800     |
      | tablet 768x1024      |
      | mobile 393x852       |
      | desktop 1280x800 200%|

  @fe-vitest-unit
  Scenario Outline: The room does not scroll the whole page vertically
    Given the viewport is set to "<viewport>"
    When a visitor opens "/family-chat/ruang-keluarga"
    Then no vertical page scroll is present

    Examples:
      | viewport          |
      | tablet 768x1024   |
      | desktop 1280x800  |
      | landscape 844x390 |

  @fe-vitest-unit
  Scenario Outline: The conversation keeps room on a short screen
    Given the viewport is set to "<viewport>"
    When a visitor opens "/family-chat/ruang-keluarga"
    Then the conversation list is at least half the viewport height
    And the message composer is on screen

    Examples:
      | viewport          |
      | landscape 844x390 |
      | short 390x422     |

  @fe-vitest-unit
  Scenario: A message uses most of a narrow phone's width
    Given the viewport is set to "narrow 320x640"
    And Ayah has sent the family chat message "Dinner is ready at home tonight, so please come to the big table by the window"
    When a visitor opens "/family-chat/ruang-keluarga"
    Then the message takes at least 80 percent of the viewport width

  @fe-vitest-unit
  Scenario: The message composer grows with a long draft and then stops at five lines
    Given a visitor opens "/family-chat/ruang-keluarga"
    When the visitor types a draft of 12 lines into the composer
    Then the message composer is at least two lines tall
    And the message composer is at most five lines tall
    And the Send button is on screen

  @fe-vitest-unit
  Scenario Outline: The message composer leaves most of a short screen to the conversation
    Given the viewport is set to "<viewport>"
    And a visitor opens "/family-chat/ruang-keluarga"
    When the visitor types a draft of 12 lines into the composer
    Then the message composer is at most 22 percent of the screen height

    Examples:
      | viewport          |
      | landscape 844x390 |
      | short 390x422     |

  @fe-vitest-unit
  Scenario Outline: The newest message stays above the composer when the draft grows
    Given the viewport is set to "<viewport>"
    And a visitor is at the bottom of the family chat conversation
    When the visitor types a draft of <lines> lines into the composer
    Then the newest message is in view above the composer

    Examples:
      | viewport          | lines |
      | mobile 390x844    | 3     |
      | landscape 844x390 | 6     |

  @fe-vitest-unit
  Scenario Outline: A long unbroken draft leaves the Family room inside the screen (a regression guard)
    Given the viewport is set to "<viewport>"
    And a visitor opens "/family-chat/ruang-keluarga"
    When the visitor types an unbroken 240 character address into the composer
    Then the Family room is inside the screen
    And the Send button is on screen and is not covered by the composer
    And no horizontal page scroll is present

    Examples:
      | viewport          |
      | narrow 320x568    |
      | mobile 390x844    |
      | landscape 844x390 |
      | tablet 768x1024   |
      | laptop 1024x768   |
      | desktop 1440x900  |

  @fe-vitest-unit
  Scenario: The Send button text meets the contrast target
    When a visitor opens "/family-chat/ruang-keluarga"
    Then the Send button text has a contrast ratio of at least 4.5 to 1

  Rule: Compact single-row Family Chat header

  # Behaviour: BN-FAM-34
  @fe-vitest-unit
  Scenario Outline: The Family Chat header keeps the brand, the title and the notifications control on one row
    Given the viewport is set to "<viewport>"
    And the visitor allows notifications
    And Ayah has sent the family chat message "Dinner is ready"
    When a visitor opens "/family-chat/ruang-keluarga"
    And the page is laid out
    Then the header keeps the brand, the title and the notifications control on one row
    And the header fits its own content
    And the room title shows "Ruang Keluarga" without truncation
    And the notifications control visibly reads "Enable"
    And the notifications control is named "Enable notifications"
    And the first message starts below the header

    Examples:
      | viewport         |
      | narrow 320x568   |
      | mobile 390x844   |
      | phablet 600x800  |
      | tablet 768x1024  |
      | desktop 1280x800 |

  # Behaviour: BN-FAM-34
  @fe-vitest-unit
  Scenario: The Family Chat header keeps one row with notifications on
    Given the viewport is set to "narrow 320x568"
    And the visitor allows notifications
    And Ayah has sent the family chat message "Dinner is ready"
    When a visitor opens "/family-chat/ruang-keluarga" with an active push subscription
    And the page is laid out
    Then the header keeps the brand, the title and the notifications control on one row
    And the header fits its own content
    And the room title shows "Ruang Keluarga" without truncation
    And the notifications control visibly reads "On"
    And the notifications control is named "Notifications on"
    And the turn-off control visibly reads "Off"
    And the turn-off control is named "Turn off"
    And the first message starts below the header

  Rule: Family Chat header and composer stay in place while the messages scroll

  # Behaviour: BN-FAM-26
  @fe-vitest-unit
  Scenario Outline: The Family Chat header and composer stay in place while the messages scroll
    Given a visitor opens "/family-chat/ruang-keluarga"
    And the history holds 30 messages
    And the viewport is set to "<viewport>"
    And the visitor's pointer is a touch pointer
    When the visitor scrolls the family conversation to the middle
    Then the Family Chat header is at the top of the screen
    And the Family Chat composer is at the bottom of the screen
    And the page does not scroll

    Examples:
      | viewport          |
      | narrow 320x568    |
      | mobile 360x740    |
      | mobile 390x844    |
      | landscape 844x390 |
      | tablet 768x1024   |

  @fe-vitest-unit
  Scenario Outline: The last Family Chat message is not hidden behind the composer
    Given a visitor opens "/family-chat/ruang-keluarga"
    And the history holds 30 messages
    And the viewport is set to "<viewport>"
    And the visitor's pointer is a touch pointer
    When the page is laid out
    Then the newest Family Chat message ends above the composer

    Examples:
      | viewport          |
      | narrow 320x568    |
      | mobile 390x844    |
      | landscape 844x390 |

  @fe-vitest-unit
  Scenario: The Family Chat message list keeps its overscroll inside itself
    Given a visitor opens "/family-chat/ruang-keluarga"
    And the history holds 30 messages
    And the viewport is set to "mobile 390x844"
    And the visitor's pointer is a touch pointer
    When the visitor scrolls the family conversation to the middle
    Then the Family Chat message list keeps its overscroll inside itself
    And the page does not scroll

  # Behaviour: BN-FAM-26
  @fe-vitest-unit
  @fine-pointer
  Scenario Outline: The Family Chat header and composer stay in place with a fine pointer
    Given a visitor opens "/family-chat/ruang-keluarga"
    And the history holds 30 messages
    And the viewport is set to "<viewport>"
    And the visitor's pointer is a fine pointer
    And the newest Family Chat message ends above the composer
    When the visitor scrolls the family conversation to the middle
    Then the Family Chat header is at the top of the screen
    And the Family Chat composer is at the bottom of the screen
    And the page does not scroll

    Examples:
      | viewport         |
      | desktop 1280x800 |
      | desktop 1440x900 |

  @fe-vitest-unit
  Scenario: A long Family Chat draft grows the message box to its cap and keeps Send and the header on screen
    Given a visitor opens "/family-chat/ruang-keluarga"
    And the history holds 30 messages
    And the viewport is set to "mobile 390x844"
    And the visitor's pointer is a touch pointer
    When the visitor types a draft of 14 lines into the composer
    Then the message composer is at least two lines tall
    And the message composer is at most five lines tall
    And the message composer stops at its five-line cap and scrolls the rest of the draft
    And the Family Chat Send button and header are on screen
    And the newest Family Chat message ends above the composer

  @fe-vitest-unit
  Scenario Outline: A smaller screen from the soft keyboard keeps the Family Chat header, composer and newest message on screen
    Given a visitor opens "/family-chat/ruang-keluarga"
    And the history holds 30 messages
    And the viewport is set to "<viewport>"
    And the visitor's pointer is a touch pointer
    When the soft keyboard shrinks the screen to "<shrunk>"
    Then the Family Chat composer is at the bottom of the screen
    And the newest Family Chat message ends above the composer
    And the Family Chat header is at the top of the screen
    And the Family Chat room follows the visible area through the --vvh height

    Examples:
      | viewport          | shrunk  |
      | mobile 390x844    | 390x430 |
      | landscape 844x390 | 844x240 |

  Rule: Formatted messages

  # Behaviour: BN-FAM-27
  @fe-vitest-unit
  Scenario: A committed message is shown as formatted Markdown
    Given Ayah has sent the family chat message "**Dinner** is at [home](https://example.test/home)"
    When a visitor opens "/family-chat/ruang-keluarga"
    Then the message shows "Dinner" in bold
    And the message links "home" to "https://example.test/home"

  # Behaviour: BN-FAM-27
  @fe-vitest-unit
  Scenario: Raw HTML in a message is shown as text and never runs
    Given Ayah has sent the family chat message "<img src=x onerror=alert(1)> <script>alert(1)</script> done"
    When a visitor opens "/family-chat/ruang-keluarga"
    Then the message shows the text "<script>alert(1)</script> done"
    And the message contains no script or image element

  @fe-vitest-unit
  Scenario: A message that is still sending is shown as typed
    Given a visitor opens "/family-chat/ruang-keluarga"
    And the server holds the visitor's next message unanswered
    When the visitor sends the family chat message "**not yet** typed"
    Then the message shows status "Sending"
    And the message shows "**not yet** typed" as typed text with no formatting

  @fe-vitest-unit
  Scenario: Typed line breaks in a message are kept
    Given Ayah has sent a message typed on two lines
    When a visitor opens "/family-chat/ruang-keluarga"
    Then the message keeps its two lines on separate lines

  # Behaviour: BN-FAM-28
  @fe-vitest-unit
  Scenario: An https image in a message is shown inline
    Given Ayah has sent the family chat message "![Garden](https://images.example.test/garden.png)"
    When a visitor opens "/family-chat/ruang-keluarga"
    Then the message shows the image "Garden" from "https://images.example.test/garden.png"

  # Behaviour: BN-FAM-28
  @fe-vitest-unit
  Scenario: A repository image in a message is shown inline
    Given a visitor opens "/family-chat/ruang-keluarga"
    When the visitor sends the family chat message "![Beaver Nest logo](apps/bnest-web/priv/static/images/beaver-nest-logo.png)"
    Then the message shows the image "Beaver Nest logo" from "/chat/images/apps/bnest-web/priv/static/images/beaver-nest-logo.png"

  # Behaviour: BN-FAM-28
  @fe-vitest-unit
  Scenario Outline: Images a message may not show stay as text
    Given a visitor opens "/family-chat/ruang-keluarga"
    When the visitor sends the family chat message "<message>"
    Then the message shows no image
    And the message shows the text "<text>"

    Examples:
      | message                                            | text                     |
      | ![Chart](http://example.test/chart.png)            | Chart (image not shown)  |
      | ![Icon](data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=) | [image not shown: Icon]  |
      | ![Local](javascript:alert(1))                      | [image not shown: Local] |

  # Behaviour: BN-FAM-27
  @fe-vitest-unit
  Scenario: A formatted message that arrives live is formatted
    Given a visitor opens "/family-chat/ruang-keluarga"
    When Ayah sends the family chat message "**Live** update" while the visitor watches
    Then the message shows "Live" in bold

  # Behaviour: BN-FAM-28
  @fe-vitest-unit
  Scenario: Links in a message open in a new tab
    Given Ayah has sent the family chat message "[home](https://example.test/home) and [list](https://example.test/list)"
    When a visitor opens "/family-chat/ruang-keluarga"
    Then the links in the message open in a new tab

  @fe-vitest-unit
  Scenario: A wide image or table fits a phone-width message
    Given Ayah has sent a wide image and a wide table
    And the viewport is set to "mobile 390x844"
    When a visitor opens "/family-chat/ruang-keluarga"
    Then the message fits the phone width
    And the image in the message loads

  # Behaviour: BN-FAM-30
  @fe-vitest-unit
  Scenario: Copying a formatted message copies what was typed
    Given the visitor opens the action menu on a message whose body is "**Dinner** is at [home](https://example.test/home)"
    When the visitor chooses "Copy text"
    Then the clipboard holds exactly "**Dinner** is at [home](https://example.test/home)"

  # Behaviour: BN-FAM-30
  @fe-vitest-unit
  Scenario: Replying to a formatted message quotes plain text
    Given Ayah has sent the family chat message "**Dinner** is at [home](https://example.test/home)"
    And a visitor opens "/family-chat/ruang-keluarga"
    When the visitor replies to the message with "Thanks"
    Then the reply quotes "**Dinner** is at [home](https://example.test/home)" as plain text
    And the quote contains no link

  @fe-vitest-unit
  Scenario: Inline text in my own message stays readable
    Given a visitor opens "/family-chat/ruang-keluarga"
    When the visitor sends this family chat message:
      """
      ~~struck~~ text with a [link](https://example.test/home) and `inline code`

      > a quoted line

      | Item | Cost |
      | --- | --- |
      | Bread | 2 |
      """
    Then the struck text, the link, the inline code, the quote and the table cell each have a contrast ratio of at least 4.5 to 1 on my own bubble

  Rule: Diagrams in messages

  # Behaviour: BN-FAM-29
  @fe-vitest-unit
  Scenario: A committed message with a mermaid flowchart shows a diagram
    Given Ayah has sent this family chat message:
      """
      ```mermaid
      flowchart TD
        A[Pick up] --> B[Dinner]
      ```
      """
    When a visitor opens "/family-chat/ruang-keluarga"
    Then the message shows a diagram labelled "Flowchart"
    And the message keeps its diagram source as text

  # Behaviour: BN-FAM-29
  @fe-vitest-unit
  Scenario: A diagram with a syntax error stays visible as source with a note
    Given Ayah has sent this family chat message:
      """
      ```mermaid
      flowchart TD
        A -->
      ```
      """
    When a visitor opens "/family-chat/ruang-keluarga"
    Then the message shows the note "Diagram not drawn: it has a syntax error."
    And the message keeps its diagram source as text

  @fe-vitest-unit
  Scenario: Hostile diagram text in a message is inert
    Given Ayah has sent this family chat message:
      """
      ```mermaid
      flowchart TD
        A["<img src=x onerror=window.bnestDiagramCanary=true>"] --> B
      ```

      ```mermaid
      flowchart TD
        A --> B
        click A "https://example.test/steal"
      ```
      """
    When a visitor opens "/family-chat/ruang-keluarga"
    Then the message shows a diagram labelled "Flowchart"
    And the message shows the note "Diagram not drawn: it uses settings that are not allowed."
    And no script from the message runs

  # Behaviour: BN-FAM-29
  @fe-vitest-unit
  Scenario Outline: An oversized, unsupported or surplus diagram in a message stays as source
    Given Ayah has sent the diagram message "<message>"
    When a visitor opens "/family-chat/ruang-keluarga"
    Then the message shows <drawn> drawn diagrams
    And the message shows the note "<note>"
    And the message keeps its diagram source as text

    Examples:
      | message              | drawn | note                                                                    |
      | oversized flowchart  | 0     | Diagram not drawn: it is too large.                                     |
      | unsupported diagram  | 0     | Diagram not drawn: this diagram type is not supported.                  |
      | five flowcharts      | 4     | Diagram not drawn: only the first 4 diagrams in a message are drawn.    |

  # Behaviour: BN-FAM-29
  @fe-vitest-unit
  Scenario: A diagram that arrives live is drawn
    Given a visitor opens "/family-chat/ruang-keluarga"
    When Ayah sends this family chat message while the visitor watches:
      """
      ```mermaid
      flowchart TD
        A[Pick up] --> B[Dinner]
      ```
      """
    Then the message shows a diagram labelled "Flowchart"

  @fe-vitest-unit
  Scenario: A message that is still sending shows its diagram source as typed
    Given a visitor opens "/family-chat/ruang-keluarga"
    And the server holds the visitor's next message unanswered
    When the visitor sends this family chat message:
      """
      ```mermaid
      flowchart TD
        A[Pick up] --> B[Dinner]
      ```
      """
    Then the message shows status "Sending"
    And the message shows the diagram source as typed text with no drawing

  # Behaviour: BN-FAM-29
  @fe-vitest-unit
  Scenario: A diagram stays as source when the diagram engine cannot load
    Given the diagram engine cannot be loaded
    And Ayah has sent this family chat message:
      """
      ```mermaid
      flowchart TD
        A[Pick up] --> B[Dinner]
      ```
      """
    When a visitor opens "/family-chat/ruang-keluarga"
    Then the message shows the note "Diagram not drawn: the diagram tool did not load."
    And the message keeps its diagram source as text

  @fe-vitest-unit
  Scenario: A diagram in another message adds no tab stop to the history
    Given Ayah has sent this family chat message:
      """
      ```mermaid
      flowchart TD
        A[Pick up] --> B[Dinner]
      ```
      """
    And Ayah has sent the family chat message "Dinner is ready"
    When a visitor opens "/family-chat/ruang-keluarga"
    Then the diagram message shows a diagram labelled "Flowchart"
    And the diagram message adds no tab stop

  # Behaviour: BN-FAM-30
  @fe-vitest-unit
  Scenario: Copying a message with a diagram copies the typed Markdown
    Given Ayah has sent this family chat message:
      """
      ```mermaid
      flowchart TD
        A[Pick up] --> B[Dinner]
      ```
      """
    And a visitor opens "/family-chat/ruang-keluarga"
    When the visitor opens the action menu on that message
    And the visitor chooses "Copy text"
    Then the clipboard holds the message as typed

  # Behaviour: BN-FAM-30
  @fe-vitest-unit
  Scenario: Replying to a message with a diagram quotes the typed Markdown as plain text
    Given Ayah has sent this family chat message:
      """
      ```mermaid
      flowchart TD
        A[Pick up] --> B[Dinner]
      ```
      """
    And a visitor opens "/family-chat/ruang-keluarga"
    When the visitor replies to the message with "Thanks"
    Then the reply quotes the typed message as plain text

  @fe-vitest-unit
  Scenario: A narrow diagram is readable on the own message bubble and fits a 320 px message
    Given the viewport is set to "mobile 320x640"
    And a visitor opens "/family-chat/ruang-keluarga"
    When the visitor sends this family chat message:
      """
      ```mermaid
      flowchart TD
        A[Pick up] --> B[Dinner]
      ```
      """
    Then the message shows a diagram labelled "Flowchart"
    And the drawn diagram sits on its own paper surface in the own bubble
    And the diagram fits the message bubble
    And no horizontal page scroll is present

  @fe-vitest-unit
  Scenario: A wide diagram keeps a readable size and scrolls inside its own box at 320 px
    Given the viewport is set to "mobile 320x640"
    And a visitor opens "/family-chat/ruang-keluarga"
    When the visitor sends this family chat message:
      """
      ```mermaid
      flowchart LR
        A[Pick up the children from the school gate] --> B[Cook dinner together at home] --> C[Eat together at the table]
      ```
      """
    Then the message shows a diagram labelled "Flowchart"
    And the diagram keeps a readable size
    And the diagram scrolls inside its own box
    And no horizontal page scroll is present

  @fe-vitest-unit
  Scenario: The newest message stays in view when a diagram draws
    Given a visitor is at the bottom of the family chat conversation
    And Ayah has sent a family chat message with a mermaid flowchart that is not yet drawn
    When the diagram is drawn
    Then the newest message is in view above the composer

  @fe-vitest-unit
  Scenario Outline: A wide diagram in a message uses most of a desktop column
    Given the viewport is set to "<viewport>"
    And a visitor opens "/family-chat/ruang-keluarga"
    When the visitor sends this family chat message:
      """
      ```mermaid
      flowchart LR
        A[Pick up the children from the school gate] --> B[Cook dinner together at home] --> C[Eat together at the table]
      ```
      """
    Then the message shows a diagram labelled "Flowchart"
    And the diagram bubble takes at least 80 percent of the message list width

    Examples:
      | viewport          |
      | tablet 768x1024   |
      | desktop 1024x768  |
      | desktop 1440x900  |

  Rule: Family Chat image attachments

  @fe-vitest-unit
  Scenario: A member sends a photo with a caption and sees the photo on the sent message
    Given a visitor opens "/family-chat/ruang-keluarga"
    When the visitor attaches a photo to the draft
    And the visitor types "Look at this" and sends the draft
    Then the message reaches status "Sent"
    And the sent message shows 1 photo

  @fe-vitest-unit
  Scenario: A member sends a photo with no caption
    Given a visitor opens "/family-chat/ruang-keluarga"
    When the visitor attaches a photo to the draft
    And the visitor sends the draft with its photo
    Then the message reaches status "Sent"
    And the sent message shows 1 photo

  @fe-vitest-unit
  Scenario: Removing the pending photo sends only the text
    Given a visitor opens "/family-chat/ruang-keluarga"
    When the visitor attaches a photo to the draft
    And the visitor removes the attached photo
    And the visitor types "Text only" and sends the draft
    Then the message reaches status "Sent"
    And the sent message shows 0 photos

  # Exemption(integration): the count check is the browser draft's own before any upload; the server side is proven by the unit attachment-limit rules; alternative-proof: bnest-web-fe-e2e:test:e2e / A fifth photo is refused
  @integration-exempt
  @fe-vitest-unit
  Scenario: A fifth photo is refused
    Given a visitor opens "/family-chat/ruang-keluarga"
    When the visitor attaches 5 photos to the draft
    Then the composer shows 4 photo previews
    And the composer explains "You can attach up to 4 photos."

  # Exemption(integration): the refusal is the browser draft's own byte check before any upload; the server side is proven by the unit PhotoBytes rules; alternative-proof: bnest-web-fe-e2e:test:e2e / A corrupt photo is refused and never sent
  @integration-exempt
  @fe-vitest-unit
  Scenario: A corrupt photo is refused and never sent
    Given a visitor opens "/family-chat/ruang-keluarga"
    When the visitor attaches a corrupt photo to the draft
    Then the composer shows 0 photo previews
    And the composer explains "Only PNG, JPEG, GIF or WebP photos can be attached."

  # Exemption(integration): the refusal is the browser draft's own byte check before any upload; the server side is proven by the unit PhotoBytes rules; alternative-proof: bnest-web-fe-e2e:test:e2e / A non-photo file is refused and the draft text remains
  @integration-exempt
  @fe-vitest-unit
  Scenario: A non-photo file is refused and the draft text remains
    Given a visitor opens "/family-chat/ruang-keluarga"
    When the visitor types "Keep this text" in the draft
    And the visitor attaches a text file to the draft
    Then the composer shows 0 photo previews
    And the composer explains "Only PNG, JPEG, GIF or WebP photos can be attached."
    And the message input still holds "Keep this text"

  @fe-vitest-unit
  Scenario: A failed photo upload keeps the draft and can be retried
    Given a visitor opens "/family-chat/ruang-keluarga"
    And photo uploads are failing
    When the visitor attaches a photo to the draft
    Then the composer shows a failed photo with a retry control
    When the visitor retries the photo upload
    And the visitor types "Retried photo" and sends the draft
    Then the message reaches status "Sent"
    And the sent message shows 1 photo

  @fe-vitest-unit
  Scenario: A member sends a photo while its upload is still in flight
    Given a visitor opens "/family-chat/ruang-keluarga"
    Given photo uploads are held
    When the visitor attaches a photo to the draft
    And the visitor types "Slow photo" and sends the draft without waiting
    And the held photo uploads complete
    Then the message reaches status "Sent"
    And the sent message shows 1 photo

  @fe-vitest-unit
  Scenario: A photo picked while a send waits for uploads goes with that message
    Given a visitor opens "/family-chat/ruang-keluarga"
    Given photo uploads are held
    When the visitor attaches a photo to the draft
    And the visitor types "Two photos" and sends the draft without waiting
    And the visitor attaches another photo to the draft
    And the held photo uploads complete
    Then the message reaches status "Sent"
    And the sent message shows 2 photos

  @fe-vitest-unit
  Scenario: A photo that fails while sending keeps the draft with one explanation
    Given a visitor opens "/family-chat/ruang-keluarga"
    Given photo uploads are held
    When the visitor attaches a photo to the draft
    And the visitor types "Keep this photo" and sends the draft without waiting
    And the held photo uploads fail
    Then the composer explains "A photo could not be saved yet. Try again or remove it."
    And the message input still holds "Keep this photo"
    And the composer shows 1 photo previews

  @fe-vitest-unit
  Scenario: A received photo message shows the photo at a fixed size
    Given another member has sent a photo message
    When a visitor opens "/family-chat/ruang-keluarga"
    Then the received message shows 1 photo
    And the photo keeps a fixed 112 by 112 size
