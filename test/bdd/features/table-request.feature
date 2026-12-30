# the ShopBite plugin's side of it is not released yet
@memory-only
Feature: Asking for a table
  Guests ask for a table online (#714): how many they are, when they come,
  their name and number. A table is reserved only once the restaurant has
  confirmed it, and that stands on a page behind a secret link, because no
  mail is sent.

  Background:
    Given guests can ask for tables of 2, 4 and 4 online

  Scenario: The wished time is free
    When I open the page for a table on a phone
    Then I read that a table is reserved only once it is confirmed
    When I look for a table for 4 tomorrow at "19:00"
    And I send my name and number
    Then my table is "Angefragt"
    And I start at the top of the page
    And I read when the restaurant answers
    And I am told to keep the link, because no mail is sent
    And the restaurant has 1 request for a table
    When the restaurant answers my request with "confirmed"
    And half a minute passes on the page
    Then my table is "Bestätigt"
    And nothing moved on the page

  Scenario: Another time is free
    Given somebody has the table for 2 tomorrow at "19:00"
    And somebody has the table for 3 tomorrow at "19:00"
    And somebody has the table for 3 tomorrow at "19:00"
    When I open the page for a table on a phone
    And I look for a table for 2 tomorrow at "19:00"
    Then I am told "Um 19:00 Uhr ist kein Tisch mehr frei."
    And I get at most 4 times to choose from
    When I choose the first time
    And I send my name and number
    Then my table is "Angefragt"

  Scenario: Somebody else is faster
    When I open the page for a table on a phone
    And I look for a table for 2 tomorrow at "19:00"
    And I enter my name and number
    And somebody takes every table tomorrow at "19:00"
    And I send the request
    Then I am told "Dieser Tisch wurde gerade vergeben. Ihre Angaben bleiben erhalten."
    When I choose the first time
    Then my name and number are still there
    When I send the request
    Then my table is "Angefragt"

  Scenario: A double tap and a reload while the request is sent
    When I open the page for a table on a phone
    And I look for a table for 2 tomorrow at "19:00"
    And I enter my name and number
    And I tap twice on send, and the answer is lost
    Then I am told that the request may have arrived, and it cannot be changed
    When I load the page of my request again
    Then my table is "Angefragt"
    And the restaurant has 1 request for a table

  Scenario: Back leads to the step before
    When I open the page for a table on a phone
    And I look for a table for 2 tomorrow at "19:00"
    And I enter my name and number
    And I go back in the browser
    Then I choose people, day and time again
    When I look for a table for 4 tomorrow at "20:00"
    Then my name and number are still there

  Scenario: Too many people
    When I open the page for a table on a phone
    Then I can choose 1 to 4 people, and read whom to call for more

  Scenario: The restaurant switches the requests off meanwhile
    When I open the page for a table on a phone
    And guests can no longer ask for a table online
    And I look for a table for 2 tomorrow at "19:00"
    Then I am asked to call instead

  Scenario Outline: The restaurant answers with <answer>
    Given I have asked for a table for 2 tomorrow at "19:00"
    When the restaurant answers my request with "<answer>"
    And half a minute passes on the page
    Then my table is "<title>"
    And nothing moved on the page

    Examples:
      | answer    | title           |
      | confirmed | Bestätigt       |
      | declined  | Abgelehnt       |
      | expired   | Nicht bestätigt |

  Scenario: The guest cancels
    Given I have asked for a table for 2 tomorrow at "19:00"
    When I withdraw my request
    Then my table is "Storniert"
    And I can ask for another table

  Scenario: The answer to the cancellation is lost
    Given I have asked for a table for 2 tomorrow at "19:00"
    When I withdraw my request, and the answer is lost
    Then I am told that the cancellation may not have arrived
    When I confirm the cancellation again
    Then my table is "Storniert"

  Scenario: Two tabs
    Given I have asked for a table for 2 tomorrow at "19:00"
    When I open the link in a second tab and withdraw the request there
    And half a minute passes on the page
    Then my table is "Storniert"

  Scenario: A link that leads nowhere
    When I open the link of a table that does not exist
    Then I read "Nicht gefunden" and can call
    When I open the link of a table without its code
    Then I read "Der Link ist unvollständig" and can call

  Scenario: The secret code stays in the link
    Given what the page tells anybody is watched
    When I have asked for a table for 2 tomorrow at "19:00"
    And I open the start page from there
    And I open the link of my table again
    Then my table is "Angefragt"
    And its code stood in no address, referrer, statistics or message

  Scenario Outline: The pages stay in place on a slow phone
    When I open the <page> on a slow phone
    Then the page did not jump while it loaded

    Examples:
      | page               |
      | page for a table   |
      | page of my request |

  Scenario: The way there
    When I open the start page
    Then I can ask for a table online, and the telephone stays
    When I open the contact page
    Then I can ask for a table online, and the telephone stays

  Scenario: A shop that takes no requests online
    Given guests can no longer ask for a table online
    When I open the start page
    Then nothing offers a table online
    When I open the contact page
    Then nothing offers a table online
    When I open the page for a table on a phone
    Then I am asked to call instead

  Scenario: The restaurant takes no more requests, but keeps mine
    Given I have asked for a table for 2 tomorrow at "19:00"
    When guests can no longer ask for a table online
    And the restaurant answers my request with "confirmed"
    And half a minute passes on the page
    Then my table is "Bestätigt"
    When I load the page of my request again
    Then my table is "Bestätigt"
    And nothing offers a table online
