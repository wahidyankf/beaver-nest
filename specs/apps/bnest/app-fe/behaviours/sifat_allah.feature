Feature: Revising the 20 attributes of Allah

  Background:
    Given an approved child is logged in

  # Behaviour: BN-SIFAT-01
  Scenario: A child opens the revision dashboard
    When a visitor opens "/apps/sifat-allah"
    Then the page displays the heading "Misi Hafal 40 Sifat Allah"
    And the page displays the text "20 pasangan: nama, arti, dan lawannya"
    And the page displays the text "40 nama sifat, 120 soal hafalan"
    And the page displays the text "6 soal tiap pasangan"
    And the page displays the text "0% hafal"
    And the progress shows "0 dari 120 soal sudah hafal"
    And the progress shows "120 soal masih perlu diulang"
    And the study mode is available
    And the quiz mode is available

  # Behaviour: BN-SIFAT-02
  Scenario: A child learns a pair and keeps the progress after a reload
    Given a visitor opens "/apps/sifat-allah"
    When the visitor starts learning
    Then the study card shows "Wujud" and "Ada"
    And the study card uses green for wajib and orange for mustahil
    When the visitor marks the current pair as remembered
    Then the progress shows "6 dari 120 soal sudah hafal"
    And the progress shows "114 soal masih perlu diulang"
    When the visitor reloads the page
    Then the progress shows "6 dari 120 soal sudah hafal"
    And the study card shows "Wujud" and "Ada"

  # Behaviour: BN-SIFAT-06
  Scenario: A child resets saved progress from the mission
    Given a visitor opens "/apps/sifat-allah"
    When the visitor starts learning
    And the visitor marks the current pair as remembered
    And the visitor returns to the mission
    And the visitor asks to reset Sifat Allah progress
    And the visitor confirms resetting Sifat Allah progress
    Then the progress shows "0 dari 120 soal sudah hafal"
    And the progress shows "120 soal masih perlu diulang"
    When the visitor reloads the page
    Then the progress shows "0 dari 120 soal sudah hafal"

  # Behaviour: BN-SIFAT-03
  Scenario: A child learns the earliest pair that is not remembered yet
    Given a visitor opens "/apps/sifat-allah"
    When the visitor starts learning
    And the visitor marks the current pair as remembered
    And the visitor returns to the mission
    And the visitor starts learning
    Then the study card shows "Qidam" and "Dahulu"

  # Behaviour: BN-SIFAT-07
  Scenario Outline: A quiz skips individual questions that are already remembered
    Given a visitor opens "/apps/sifat-allah"
    And the visitor has remembered the first pair by "<how>"
    When the visitor starts a quiz
    Then the page displays the text "Apa lawan dari Qidam?"

    Examples:
      | how              |
      | study mark       |
      | a correct answer |

  # Behaviour: BN-SIFAT-07
  Scenario: A quiz prioritizes individual questions that are not remembered yet
    Given a visitor opens "/apps/sifat-allah"
    When the visitor starts learning
    And the visitor marks the current pair as remembered
    And the visitor returns to the mission
    And the visitor starts learning
    And the visitor marks the current pair as remembered
    And the visitor returns to the mission
    And the visitor starts a quiz
    Then the page displays the text "Apa arti Fana’?"

  # Behaviour: BN-SIFAT-07
  Scenario: A quiz continues as reinforcement after every pair is remembered
    Given a visitor opens "/apps/sifat-allah"
    And the visitor has remembered every Sifat Allah pair
    When the visitor starts a quiz
    Then the page displays the text "Apa arti Wujud?"
    When the visitor continues to the next quiz question
    Then the page displays the text "Apa lawan dari Qidam?"

  # Behaviour: BN-SIFAT-04
  # Exemption(integration): touch gestures require a browser input implementation; alternative-proof: bnest-app-fe-e2e:test:e2e / A child swipes through a learning session
  @integration-exempt
  Scenario: A child swipes through a learning session
    Given a visitor opens "/apps/sifat-allah"
    When the visitor starts learning
    And the visitor swipes left on the study card
    Then the study card shows "Qidam" and "Dahulu"
    When the visitor swipes right on the study card
    Then the study card shows "Wujud" and "Ada"

  # Behaviour: BN-SIFAT-05
  Scenario: A child can return to the mission while learning
    Given a visitor opens "/apps/sifat-allah"
    When the visitor starts learning
    And the visitor returns to the mission
    Then the study mode is available
    And the quiz mode is available

  # Behaviour: BN-SIFAT-05
  # Exemption(integration): browser history navigation requires a browser session; alternative-proof: bnest-app-fe-e2e:test:e2e / Browser Back returns a child from a quiz to the mission
  @integration-exempt
  Scenario: Browser Back returns a child from a quiz to the mission
    Given a visitor opens "/apps/sifat-allah"
    When the visitor starts a quiz
    And the visitor goes back in the browser
    Then the study mode is available
    And the quiz mode is available

  # Behaviour: BN-SIFAT-08
  Scenario: A child receives kind feedback for a correct quiz answer
    Given a visitor opens "/apps/sifat-allah"
    When the visitor starts a quiz
    And the visitor answers "Ada"
    Then the page displays the text "Betul!"
    And the progress shows "1 jawaban benar"
    And the progress shows "1 dari 120 soal sudah hafal"
    And the progress shows "119 soal masih perlu diulang"

  # Behaviour: BN-SIFAT-09
  Scenario: A quiz locks one answer and moves on automatically
    Given a visitor opens "/apps/sifat-allah"
    When the visitor starts a quiz
    And the visitor answers "Ada"
    Then the quiz answer choices are locked
    When five seconds pass after a quiz answer
    Then the page displays the text "Apa lawan dari Qidam?"

  # Behaviour: BN-SIFAT-09
  Scenario: A child sees correct answers in varied positions
    Given a visitor opens "/apps/sifat-allah"
    When the visitor starts a quiz
    Then the quiz puts correct answers in varied positions

  # Behaviour: BN-SIFAT-10
  Scenario: A child keeps the current quiz question after a reload
    Given a visitor opens "/apps/sifat-allah"
    When the visitor starts a quiz
    And the visitor continues to the next quiz question
    Then the page displays the text "Apa lawan dari Qidam?"
    When the visitor reloads the page
    Then the page displays the text "Apa lawan dari Qidam?"

  # Behaviour: BN-SIFAT-04
  # Exemption(integration): touch gestures require a browser input implementation; alternative-proof: bnest-app-fe-e2e:test:e2e / A child swipes through quiz questions
  @integration-exempt
  Scenario: A child swipes through quiz questions
    Given a visitor opens "/apps/sifat-allah"
    When the visitor starts a quiz
    And the visitor swipes left on the quiz question
    Then the page displays the text "Apa lawan dari Qidam?"
    When the visitor swipes right on the quiz question
    Then the page displays the text "Apa arti Wujud?"

  # Behaviour: BN-SIFAT-11
  Scenario Outline: A child practises every question form of a pair
    Given a visitor opens "/apps/sifat-allah"
    When the visitor starts a quiz
    And the visitor reaches quiz question number <question number>
    Then the page displays the text "<expected question>"
    When the visitor answers "<correct answer>"
    Then the page displays the text "Betul!"

    Examples:
      | question number | expected question                                    | correct answer              |
      | 2               | Apa lawan dari Qidam?                                | Hudus                       |
      | 3               | Apa arti Fana’?                                      | Binasa                      |
      | 4               | Sifat wajib apa yang artinya Berbeda dengan makhluk? | Mukhalafatuhu lil hawaditsi |
      | 5               | Apa lawan dari Qiyamuhu bighairihi?                  | Qiyamuhu binafsihi          |

  # Behaviour: BN-SIFAT-08
  # Behaviour: BN-SIFAT-12
  Scenario: A difficult pair is kept for another try
    Given a visitor opens "/apps/sifat-allah"
    When the visitor starts a quiz
    And the visitor answers "Lemah"
    Then the page displays the text "Belum tepat. Jawaban yang benar: Ada. Nanti kita ulang lagi, ya."
    And the revision list contains "Wujud"

  # Behaviour: BN-SIFAT-12
  Scenario: A child retests a difficult pair until it is correct
    Given a visitor opens "/apps/sifat-allah"
    When the visitor starts a quiz
    And the visitor answers "Lemah"
    And the visitor returns to the mission
    And the visitor starts focused review
    Then the page displays the text "Apa arti Wujud?"
    When the visitor answers "Lemah" in focused review
    Then the page displays the text "Belum tepat. Jawaban yang benar: Ada. Coba sekali lagi, ya."
    When the visitor continues focused review
    Then the page displays the text "Apa arti Wujud?"
    When the visitor answers "Ada" in focused review
    Then the page displays the text "Mantap! Wujud sudah kamu kuasai."
    When the visitor continues focused review
    Then the page displays the text "Ulangi yang masih bikin bingung (0)"

  # Behaviour: BN-SIFAT-04
  # Behaviour: BN-SIFAT-14
  # Exemption(integration): combined browser gestures and history are not observable at the local process boundary; alternative-proof: bnest-app-fe-e2e:test:e2e / A child moves through remembered individual questions
  @integration-exempt
  Scenario: A child moves through remembered individual questions
    Given a visitor opens "/apps/sifat-allah"
    When the visitor starts learning
    And the visitor marks the current pair as remembered
    And the visitor returns to the mission
    And the visitor starts learned review
    And the visitor continues to the next quiz question
    Then the page displays the text "Apa lawan dari Wujud?"
    When the visitor swipes right on the quiz question
    Then the page displays the text "Apa arti Wujud?"

  # Behaviour: BN-SIFAT-13
  Scenario: Every answered question moves between the review lists immediately
    Given a visitor opens "/apps/sifat-allah"
    When the visitor starts a quiz
    And the visitor answers "Ada"
    And the visitor returns to the mission
    Then the page displays the text "Ulangi yang sudah hafal (1)"
    And the page displays the text "Ulangi yang masih bikin bingung (0)"
    And the progress shows "1 dari 120 soal sudah hafal"
    And the progress shows "119 soal masih perlu diulang"
    When the visitor starts learned review
    Then the page displays the text "Apa arti Wujud?"
    When the visitor answers "Lemah"
    And the visitor returns to the mission
    Then the page displays the text "Ulangi yang sudah hafal (0)"
    And the page displays the text "Ulangi yang masih bikin bingung (1)"
    And the progress shows "0 dari 120 soal sudah hafal"
    And the progress shows "120 soal masih perlu diulang"
    When the visitor starts focused review
    And the visitor answers "Ada" in focused review
    And the visitor returns to the mission
    Then the page displays the text "Ulangi yang sudah hafal (1)"
    And the page displays the text "Ulangi yang masih bikin bingung (0)"
    And the progress shows "1 dari 120 soal sudah hafal"
    And the progress shows "119 soal masih perlu diulang"

  # Behaviour: BN-SIFAT-13
  # Behaviour: BN-SIFAT-14
  Scenario: A pair moves between remembered and difficult review
    Given a visitor opens "/apps/sifat-allah"
    When the visitor starts learning
    And the visitor marks the current pair as remembered
    And the visitor returns to the mission
    And the visitor starts learned review
    And the visitor answers "Lemah"
    And the visitor returns to the mission
    Then the page displays the text "Ulangi yang sudah hafal (5)"
    And the page displays the text "Ulangi yang masih bikin bingung (1)"
    And the progress shows "5 dari 120 soal sudah hafal"
    And the progress shows "115 soal masih perlu diulang"
    When the visitor starts focused review
    And the visitor answers "Ada" in focused review
    Then the progress shows "6 dari 120 soal sudah hafal"
    And the progress shows "114 soal masih perlu diulang"
    And the visitor continues focused review
    Then the page displays the text "Ulangi yang sudah hafal (6)"
    And the page displays the text "Ulangi yang masih bikin bingung (0)"

  # Behaviour: BN-SIFAT-12
  Scenario: A child gets another difficult pair before repeating one
    Given a visitor opens "/apps/sifat-allah"
    When the visitor starts a quiz
    And the visitor answers "Lemah"
    And the visitor continues to the next quiz question
    And the visitor answers "Fana’"
    And the visitor returns to the mission
    And the visitor starts focused review
    Then the page displays the text "Apa arti Wujud?"
    When the visitor answers "Lemah" in focused review
    And the visitor continues focused review
    Then the page displays the text "Apa lawan dari Qidam?"
    When the visitor answers "Fana’" in focused review
    And the visitor continues focused review
    Then the page displays the text "Apa arti Wujud?"

  # Behaviour: BN-SIFAT-15
  @fe-vitest-unit
  # Exemption(integration): reach: confetti is drawn by browser JavaScript from the `sifat-celebrate` push event, which Phoenix.LiveViewTest never executes (it can assert only the event); alternative-proof: bnest-app-fe-e2e:test:e2e / A celebration plays on success and is skipped with reduced motion
  @integration-exempt
  Scenario Outline: A celebration plays on success and is skipped with reduced motion
    Given a visitor opens "/apps/sifat-allah"
    When the visitor starts a quiz
    And the visitor answers "<answer>" with "<motion>" motion preference
    Then the celebration layer holds <pieces> pieces
    And the page displays the text "<feedback>"

    Examples:
      | answer | motion  | pieces | feedback                                                              |
      | Ada    | allowed | 14     | Betul!                                                                |
      | Ada    | reduced | 0      | Betul!                                                                |
      | Lemah  | allowed | 0      | Belum tepat. Jawaban yang benar: Ada. Nanti kita ulang lagi, ya. |

  # Behaviour: BN-SIFAT-16
  # Exemption(e2e): reach: the e2e server's SQLite store is healthy and no browser action makes its write fail; alternative-proof: bnest-app:test:integration / A failed progress save says the saved progress is unchanged
  @e2e-exempt
  Scenario: A failed progress save says the saved progress is unchanged
    Given a visitor with saved Sifat Allah progress studies the next pair
    When the progress store rejects saves
    And the visitor marks the current pair while saves fail
    Then the page shows the failed save notice
    When the visitor reloads the page
    Then the progress shows the earlier saved progress

  # Behaviour: BN-SIFAT-17
  Scenario Outline: The page says where progress is stored for this user
    Given <ready>
    When the revision page opens
    Then the page shows the storage note "<message>"

    Examples:
      | ready                      | message                       |
      | the signed-in child is ready | Tersimpan aman untuk akun ini |
      | the local browser is ready | Tersimpan di browser ini      |
