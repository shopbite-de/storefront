@memory-only
Feature: Tables in the customer's account
  Who is logged in finds the tables they asked for in their account (#746),
  on every device, and the form knows their name and number. Without an
  account everything stays as it is: the link, and what the device keeps.

  Background:
    Given guests can ask for tables of 2, 4 and 4 online

  Scenario: The form is filled in, and can be changed for this request
    Given I am a logged-in customer
    When I open the page for a table on a phone
    And I look for a table for 2 tomorrow at "19:00"
    Then the form has the name "Erika Muster" and the number "0123456789"
    And I am told "Ihr Konto bleibt, wie es ist, auch wenn Sie hier etwas ändern."
    When I send my name and number
    Then my table is "Anfrage ist da"
    And the restaurant has 1 request for a table
    And my account has the name "Erika Muster" and the number "0123456789"

  Scenario: Asked for on one device, cancelled on another
    Given I am a logged-in customer
    And I have asked for a table for 2 tomorrow at "19:00"
    When I log in on another device
    Then my account there has "Angefragt" for tomorrow at "19:00" among "Kommende"
    When the restaurant answers my request with "confirmed"
    And I open that table there
    Then the other device says "Ihr Tisch ist reserviert"
    When I cancel it there
    Then the other device says "Storniert", and its heading has the focus
    And my account there has "Storniert" for tomorrow at "19:00" among "Vergangen oder abgesagt"
    When a minute passes and I go on to the contact page
    Then the shop tells me "Storniert"

  Scenario: Cancelled in the account, and no longer announced on this device
    Given I am a logged-in customer
    And I have asked for a table for 2 tomorrow at "19:00"
    When I open my tables in the account
    Then the page names my table once
    When I open my table in the account and cancel it
    And I open the contact page
    Then the shop shows no table of mine

  Scenario Outline: The page comes with the table: <title>
    Given I am a logged-in customer
    And I have asked for a table for 2 tomorrow at "19:00"
    And the restaurant answers my request with "<answer>"
    Then the server's page of my table says "<title>"

    Examples:
      | answer    | title     |
      | confirmed | Ihr Tisch ist reserviert |
      | cancelled | Storniert |

  Scenario: Logging out takes it off the device, the account brings it back
    Given I am a logged-in customer
    And I have asked for a table for 2 tomorrow at "19:00"
    When I log out
    Then the shop shows no table of mine
    When I log in
    And I open my tables in the account
    Then the page names my table once

  Scenario: Nobody else can open or cancel it
    Given I am a logged-in customer
    And I have asked for a table for 2 tomorrow at "19:00"
    When another customer opens the address of my table in the account
    Then they read the same as for a table that does not exist
    And they cannot cancel it either
    And my table is "Anfrage ist da"

  Scenario: Without an account nothing is different
    Given what the page tells anybody is watched
    And I have asked for a table for 2 tomorrow at "19:00"
    When I open my tables in the account without a login
    Then I am asked to log in
    And nothing was asked about tables in an account
    When I open the page for a table on a phone
    And I look for a table for 2 tomorrow at "20:00"
    Then the form has the name "" and the number ""

  Scenario: The shop's plugin knows no tables in accounts
    Given I am a logged-in customer
    And I have asked for a table for 2 tomorrow at "19:00"
    When the restaurant answers my request with "older"
    And I open my account, and then my orders
    Then the account has no way to my tables
    When I open my table from there
    Then my table is "Anfrage ist da"

  Scenario: The restaurant takes no more requests, but one table is to come
    Given I am a logged-in customer
    And I have asked for a table for 2 tomorrow at "19:00"
    And guests can no longer ask for a table online
    When I open my account, and then my orders
    Then the account has a way to my tables
    When I open my tables in the account
    And I open my table in the account and cancel it
    And I open my account, and then my orders
    Then the account has no way to my tables

  Scenario: Logged out in another tab
    Given I am a logged-in customer
    And I have asked for a table for 2 tomorrow at "19:00"
    When I open my tables in the account
    And I log out in another tab
    And I open the table in the list
    Then I am asked to log in

  Scenario: The list arrives late
    Given I am a logged-in customer
    And I have asked for a table for 2 tomorrow at "19:00"
    When I open my tables in the account on a slow phone
    Then the page names my table once
    And nothing moved on the page

  Scenario: A request without an answer goes with the logout
    Given I am a logged-in customer
    When I open the page for a table on a phone
    And I look for a table for 2 tomorrow at "19:00"
    And I tap twice on send, and the answer is lost
    Then I am told that the request may have arrived, and it cannot be changed
    When I log out
    And "Ben Beispiel" logs in, in another tab
    And the shop answers again and I open the page for a table
    And I look for a table for 2 tomorrow at "20:00"
    Then the form has the name "Ben Beispiel" and the number "0987654321"
    And the account in this browser has 0 tables

  Scenario: After a logout the guest still hears that a request may have arrived
    Given I am a logged-in customer
    When I open the page for a table on a phone
    And I look for a table for 2 tomorrow at "19:00"
    And I tap twice on send, and the answer is lost
    And I log out
    And the shop answers again and I open the page for a table
    Then I am told "Wir wissen nicht, ob Ihre letzte Anfrage angekommen ist."
    When I look for a table for 2 tomorrow at "20:00"
    Then the form has the name "" and the number ""

  Scenario: A plugin without tables in accounts: a request goes with the logout too
    Given the shop's plugin knows no tables in accounts
    And I am a logged-in customer
    When I open the page for a table on a phone
    And I look for a table for 2 tomorrow at "19:00"
    Then the form has the name "Erika Muster" and the number "0123456789"
    When I tap twice on send, and the answer is lost
    Then I am told that the request may have arrived, and it cannot be changed
    When I log out on the account page of another tab
    Then I am told "Wir wissen nicht, ob Ihre letzte Anfrage angekommen ist."
    When I look for a table for 2 tomorrow at "20:00"
    Then the form has the name "" and the number ""

  Scenario: A request without an answer is not the next customer's
    Given I am a logged-in customer
    When I open the page for a table on a phone
    And I look for a table for 2 tomorrow at "19:00"
    And I tap twice on send, and the answer is lost
    And "Ben Beispiel" logs in, in another tab
    And five minutes pass, the shop answers again and I open the page for a table
    Then I choose people, day and time again
    When I look for a table for 2 tomorrow at "20:00"
    Then the form has the name "Ben Beispiel" and the number "0987654321"
    And the account in this browser has 0 tables

  Scenario: Another customer logs in, in another tab
    Given I am a logged-in customer
    When I open the page for a table on a phone
    And I look for a table for 2 tomorrow at "19:00"
    Then the form has the name "Erika Muster" and the number "0123456789"
    When "Ben Beispiel" logs in, in another tab
    And I send the request
    Then I am told "Die Anmeldung in diesem Browser hat sich geändert."
    And the form has the name "Ben Beispiel" and the number "0987654321"
    And the account in this browser has 0 tables
    When I send the request
    Then my table is "Anfrage ist da"
    And the account in this browser has 1 table

  Scenario: A login between the typing and the press
    When I open the page for a table on a phone
    And I look for a table for 2 tomorrow at "19:00"
    And I enter my name and number
    And "Ben Beispiel" logs in, in another tab
    And I send the request
    Then I am told "Die Anmeldung in diesem Browser hat sich geändert."
    And my name and number are still there
    When I send the request
    Then my table is "Anfrage ist da"
    And the account in this browser has 1 table

  Scenario: The form is emptied when I log out in another tab
    Given I am a logged-in customer
    When I open the page for a table on a phone
    And I look for a table for 2 tomorrow at "19:00"
    Then the form has the name "Erika Muster" and the number "0123456789"
    When I log out on the account page of another tab
    Then I am told "Die Anmeldung in diesem Browser hat sich geändert."
    And the form has the name "" and the number ""

  Scenario: The same customer logs in again
    Given I am a logged-in customer
    When I open the page for a table on a phone
    And I look for a table for 2 tomorrow at "19:00"
    And I enter my name and number
    And my login ends, and I log in again in another tab
    And I send the request
    Then my table is "Anfrage ist da"
    And the account in this browser has 1 table

  Scenario Outline: The restaurant has no reservations any more when I cancel: <where>
    Given I am a logged-in customer
    And I have asked for a table for 2 tomorrow at "19:00"
    When I open my table <where>
    And the restaurant answers my request with "off"
    And I withdraw my request
    Then I am told "Online nehmen wir zurzeit keine Tischanfragen an."
    And the heading of the page has the focus

    Examples:
      | where          |
      | in the account |
      | on its page    |
