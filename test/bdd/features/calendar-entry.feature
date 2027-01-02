# the ShopBite plugin's side of a table is not released yet
@memory-only
Feature: A confirmed table in the guest's calendar
  A guest whose table is confirmed takes it into the calendar (#747). The
  file says nothing that leads to the reservation, and the page says when
  what stands in the calendar is no longer right.

  Background:
    Given guests can ask for tables of 2, 4 and 4 online

  Scenario: Confirmed while the guest waits
    Given I have asked for a table for 2 tomorrow at "19:00"
    And what the page tells anybody is watched
    Then no entry for the calendar is offered
    When the restaurant answers my request with "confirmed"
    And half a minute passes on the page
    Then my table is "Ihr Tisch ist reserviert"
    And nothing moved on the page
    When I take the table into my calendar with the keyboard
    Then the entry is for 2 people tomorrow at "19:00" with 2 reminders
    And it leads nobody to my reservation
    And the page stays as it is, with the focus on the button
    And its code stood in no address, referrer, statistics or message

  Scenario Outline: The calendar of <calendar> opens with the table filled in
    Given I have asked for a table for 2 tomorrow at "19:00"
    And the restaurant answers my request with "confirmed"
    And I open my confirmed table again
    When I open the calendar of <calendar> with my table
    Then that calendar has my table for 2 people tomorrow at "19:00" filled in
    And it learns nothing about me or my reservation
    When the restaurant answers my request with "moved"
    And I open my confirmed table again
    Then the page says that my calendar may have the old entry
    When I cancel my reservation
    Then I am told "Termin im Kalender? Bitte dort selbst löschen."

    Examples:
      | calendar        |
      | Google          |
      | Outlook         |
      | Outlook at work |

  Scenario: "Back" closes the window, and no more
    Given I have asked for a table for 2 tomorrow at "19:00"
    And the restaurant answers my request with "confirmed"
    And I open my confirmed table again
    When I open the ways into my calendar, and go back
    Then I am still at my table, and its tile has the focus
    When I close the ways into my calendar, and go back
    Then I am no longer at my table

  Scenario: The staff moves the table
    Given I have asked for a table for 2 tomorrow at "19:00"
    And the restaurant answers my request with "confirmed"
    And I open my confirmed table again
    When the restaurant answers my request with "moved"
    And I open my confirmed table again
    Then the page says nothing about what my calendar has
    When I take the table into my calendar
    And the restaurant answers my request with "moved"
    And I open my confirmed table again
    Then the page says that my calendar may have the old entry
    When I take the table into my calendar
    Then the entry is for 2 people tomorrow at "21:00" with 2 reminders
    And it is the same entry as before, and newer
    When I open my confirmed table again
    Then the page says nothing about what my calendar has

  Scenario: The new time is taken, and the page stays open
    Given I have asked for a table for 2 tomorrow at "19:00"
    And the restaurant answers my request with "confirmed"
    And I open my confirmed table again
    And I take the table into my calendar
    And the restaurant answers my request with "moved"
    And I open my confirmed table again
    Then the page says that my calendar may have the old entry
    When I take the table into my calendar with the keyboard
    And a quarter of a minute passes on the page
    Then the entry is for 2 people tomorrow at "20:00" with 2 reminders
    And the page says nothing about what my calendar has
    And the page stays as it is, with the focus on the button

  Scenario: Moved while the page is open
    Given I have asked for a table for 2 tomorrow at "19:00"
    And the restaurant answers my request with "confirmed"
    And half a minute passes on the page
    When the restaurant answers my request with "moved"
    And I take the table into my calendar with the keyboard
    And a quarter of a minute passes on the page
    Then the entry is for 2 people tomorrow at "19:00" with 2 reminders
    And the page says that my calendar may have the old entry
    And nothing moved on the page
    And the page stays as it is, with the focus on the button
    When I take the table into my calendar
    And a quarter of a minute passes on the page
    Then the entry is for 2 people tomorrow at "20:00" with 2 reminders
    And the page says nothing about what my calendar has

  Scenario: Cancelled while the page is open
    Given I have asked for a table for 2 tomorrow at "19:00"
    And the restaurant answers my request with "confirmed"
    And half a minute passes on the page
    When the restaurant answers my request with "cancelled"
    And I take the table into my calendar with the keyboard
    And a quarter of a minute passes on the page
    Then my table is "Storniert"
    And I am told "Termin im Kalender? Bitte dort selbst löschen."
    And the heading of the page has the focus

  Scenario: The guest cancels
    Given I have asked for a table for 2 tomorrow at "19:00"
    And the restaurant answers my request with "confirmed"
    And I open my confirmed table again
    When I take the table into my calendar
    And I cancel my reservation
    Then my table is "Storniert"
    And I am told "Termin im Kalender? Bitte dort selbst löschen."
    And no entry for the calendar is offered

  Scenario: The restaurant cancels, and the guest comes back later
    Given I have asked for a table for 2 tomorrow at "19:00"
    And the restaurant answers my request with "confirmed"
    And I open my confirmed table again
    When I take the table into my calendar
    And the restaurant answers my request with "cancelled"
    And I come back later with the link of my table
    Then my table is "Storniert"
    And I am told "Termin im Kalender? Bitte dort selbst löschen."

  Scenario Outline: A request that is <answer>
    Given I have asked for a table for 2 tomorrow at "19:00"
    When the restaurant answers my request with "<answer>"
    And half a minute passes on the page
    Then my table is "<title>"
    And no entry for the calendar is offered
    And the page says nothing about what my calendar has

    Examples:
      | answer   | title           |
      | declined | Abgelehnt       |
      | expired  | Nicht bestätigt |

  Scenario: In the account it is the same entry
    Given I am a logged-in customer
    And I have asked for a table for 2 tomorrow at "19:00"
    And the restaurant answers my request with "confirmed"
    And I open my confirmed table again
    When I take the table into my calendar
    And I open my confirmed table in the account
    And I take the table into my calendar
    Then it is the same entry as before, and newer
    When the restaurant answers my request with "moved"
    And I open my confirmed table in the account
    Then the page says that my calendar may have the old entry

  Scenario: The shop does not offer it
    Given the shop offers no entries for the calendar
    And I have asked for a table for 2 tomorrow at "19:00"
    When the restaurant answers my request with "confirmed"
    And half a minute passes on the page
    Then my table is "Ihr Tisch ist reserviert"
    And no entry for the calendar is offered
