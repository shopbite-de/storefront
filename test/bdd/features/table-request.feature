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
    Then my table is "Anfrage ist da"
    And I start at the top of the page
    And I read when the restaurant answers
    And I am told to keep the link, because no mail is sent
    And the restaurant has 1 request for a table
    When the restaurant answers my request with "confirmed"
    And half a minute passes on the page
    Then my table is "Ihr Tisch ist reserviert"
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
    Then my table is "Anfrage ist da"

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
    Then my table is "Anfrage ist da"

  Scenario: A double tap and a reload while the request is sent
    When I open the page for a table on a phone
    And I look for a table for 2 tomorrow at "19:00"
    And I enter my name and number
    And I tap twice on send, and the answer is lost
    Then I am told that the request may have arrived, and it cannot be changed
    When I load the page of my request again
    Then my table is "Anfrage ist da"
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
      | confirmed | Ihr Tisch ist reserviert       |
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
    And I am told "Bei Fragen rufen Sie uns gern an."
    When I open the link of a table without its code
    Then I read "Der Link ist unvollständig" and can call
    And I am told "Bitte öffnen Sie den ganzen Link, oder rufen Sie uns an."

  Scenario: The secret code stays in the link
    Given what the page tells anybody is watched
    When I have asked for a table for 2 tomorrow at "19:00"
    And I open the start page from there
    And I open the link of my table again
    Then my table is "Anfrage ist da"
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
    And what the page tells anybody is watched
    When I open the start page
    Then nothing offers a table online
    When I open the contact page
    Then nothing offers a table online
    When I open the page for a table on a phone
    Then I am asked to call instead
    And nothing was asked or kept about a table

  Scenario: The restaurant takes no more requests, but keeps mine
    Given I have asked for a table for 2 tomorrow at "19:00"
    When guests can no longer ask for a table online
    And the restaurant answers my request with "confirmed"
    And half a minute passes on the page
    Then my table is "Ihr Tisch ist reserviert"
    When I load the page of my request again
    Then my table is "Ihr Tisch ist reserviert"
    And nothing offers a table online

  Scenario: The people are chosen with the keyboard
    When I open the page for a table on a phone
    And I go to the people with the Tab key and choose 4 with the arrow keys
    And I look for a table tomorrow at "19:00"
    Then the request is for "4 Personen"

  Scenario: Forward after another choice
    When I open the page for a table on a phone
    And I look for a table for 2 tomorrow at "19:00"
    Then the request is for "2 Personen"
    When I go back in the browser
    And I choose 4 people
    And I go forward in the browser
    Then I choose people, day and time again, for 4
    When I look for a table tomorrow at "19:00"
    Then the request is for "4 Personen"
    When I send my name and number
    Then my table is "Anfrage ist da"
    And the restaurant has a request for 4 people

  Scenario: A table after midnight
    Given the restaurant is open until after midnight
    When I open the page for a table on a phone
    And I choose tomorrow at "00:30"
    Then the form names the night to the day after tomorrow
    When I look for a table
    Then the request names the night to the day after tomorrow
    When I send my name and number
    Then my table is "Anfrage ist da"
    And the page names the night to the day after tomorrow
    And so does the question whether to cancel

  Scenario: Other times after midnight
    Given the restaurant is open until after midnight
    When I open the page for a table on a phone
    And I look for a table for 2 tomorrow at "01:00"
    Then I get the times in the order of the clock, each with its table
    And some of them are after midnight

  Scenario: The times are in the order of the clock
    When I open the page for a table on a phone
    And I look for a table for 2 tomorrow at "21:30"
    Then I get the times in the order of the clock, each with its table

  Scenario: The skip link leaves the secret link alone
    Given I have asked for a table for 2 tomorrow at "19:00"
    When I skip to the content with the keyboard
    Then my table is "Anfrage ist da"
    When a link of the page jumps to its content
    And I load the page of my request again
    Then my table is "Anfrage ist da"

  Scenario: The start page's own buttons
    When I open the start page
    Then both buttons to reserve a table lead to the form, also without JavaScript
    When guests can no longer ask for a table online
    And I open the start page
    Then both buttons to reserve a table dial

  Scenario: Starting over after a lost answer leaves no second request
    When I open the page for a table on a phone
    And I look for a table for 2 tomorrow at "19:00"
    And I enter my name and number
    And I tap twice on send, and the answer is lost
    Then I am told that the request may have arrived, and it cannot be changed
    When the shop answers again and I start over
    Then I choose people, day and time again
    And my first request is cancelled at the restaurant

  Scenario: Starting over keeps a table that is confirmed meanwhile
    When I open the page for a table on a phone
    And I look for a table for 2 tomorrow at "19:00"
    And I enter my name and number
    And I tap twice on send, and the answer is lost
    And the restaurant answers my request with "confirmed"
    And the shop answers again and I start over
    Then my table is "Ihr Tisch ist reserviert"
    And my first request is still confirmed at the restaurant

  Scenario: Nothing of a request without an answer stays for long
    When I open the page for a table on a phone
    And I look for a table for 2 tomorrow at "19:00"
    And I enter my name and number
    And I tap twice on send, and the answer is lost
    Then the tab still knows my number
    When I open the imprint, and half an hour passes
    Then the tab no longer knows my number

  Scenario: A table in another night than the one asked for
    Given the restaurant is open until after midnight
    And the restaurant offers the night before instead
    When I open the page for a table on a phone
    And I look for a table for 2 tomorrow at "00:30"
    Then I am shown the night before, and can still decide

  Scenario: Nothing can be changed while the tables are looked for
    When I open the page for a table on a phone
    And I look for a table, and the answer takes its time
    Then people, day and time are locked until it is there

  Scenario: Nothing free, and nobody to call
    Given the shop has no telephone number
    When I open the page for a table on a phone
    And nothing is free
    And I look for a table for 2 tomorrow at "19:00"
    Then I read the heading "Nichts frei"
    And nobody is asked to call

  Scenario: Starting over while the shop does not answer
    When I open the page for a table on a phone
    And I look for a table for 2 tomorrow at "19:00"
    And I enter my name and number
    And I tap twice on send, and the answer is lost
    And I start over
    Then I am told "Sie kann bei uns angekommen sein. Bitte rufen Sie uns an, bevor Sie neu anfragen."

  Scenario: A shop without a telephone number
    Given the shop has no telephone number
    When I open the page for a table on a phone
    Then nobody is asked to call
    When I open the link of a table that does not exist
    Then nobody is asked to call

  Scenario: Neither page is for a search engine
    Then both pages for a table say noindex, in the page and in its headers

  Scenario: Larger groups on a narrow phone
    Given guests can come in groups of 14
    When I open the page for a table on a narrow phone
    Then the button for more people shows its whole word

  Scenario: The table is found again without its link, and cancelled
    Given I have asked for a table for 2 tomorrow at "19:00"
    When the restaurant answers my request with "confirmed"
    And I close the browser and come back to the start page
    Then the shop shows "Ihr Tisch" for tomorrow at "19:00"
    When I open my table from there
    Then my table is "Ihr Tisch ist reserviert"
    And I see "Reservierung stornieren" without scrolling
    And the address holds no code, but I can copy the link
    When I press "Reservierung stornieren" and think better of it
    Then my table is "Ihr Tisch ist reserviert"
    When I cancel my reservation
    Then my table is "Storniert"
    And my first request is cancelled at the restaurant
    When I open the start page
    Then the shop shows no table of mine

  Scenario: A request that waits is found again and withdrawn
    Given I have asked for a table for 2 tomorrow at "19:00"
    When I close the browser and come back to the page for a table
    Then the shop shows "Ihre Tischanfrage" for tomorrow at "19:00"
    When I open my table from there
    Then I see "Anfrage zurückziehen" without scrolling
    When I withdraw my request
    Then my table is "Storniert"

  Scenario Outline: What the staff did meanwhile: <answer>
    Given I have asked for a table for 2 tomorrow at "19:00"
    When the restaurant answers my request with "<answer>"
    And I close the browser and come back to the start page
    Then the shop tells me "<told>"
    And the page did not jump while it loaded
    When I have had a moment to read it
    And I open the start page
    Then the shop shows no table of mine

    Examples:
      | answer    | told       |
      | declined  | Abgelehnt  |
      | cancelled | Storniert  |

  Scenario: The staff moves the table
    Given I have asked for a table for 2 tomorrow at "19:00"
    When the restaurant answers my request with "confirmed"
    And the restaurant answers my request with "moved"
    And I close the browser and come back to the start page
    Then the shop shows "Ihr Tisch" for tomorrow at "20:00"

  Scenario: Two tables
    Given I have asked for a table for 2 tomorrow at "19:00"
    And I have asked for a table for 4 tomorrow at "12:00"
    When I close the browser and come back to the start page
    Then the shop shows "Ihre Tischanfrage und 1 weiterer Termin" for tomorrow at "12:00"
    When I open my table from there
    Then I can choose between my tables at "12:00" and "19:00"
    When I choose the one at "19:00"
    Then my table is "Anfrage ist da"
    When I withdraw my request
    And I open the start page
    Then the shop shows "Ihre Tischanfrage" for tomorrow at "12:00"

  Scenario: The table is taken off this device
    Given I have asked for a table for 2 tomorrow at "19:00"
    When I close the browser and come back to the start page
    And I open my table from there
    And I take the table off this device
    Then I am told "Die Reservierung selbst ist nicht storniert."
    And the address is no link of a table
    And this device keeps nothing of it
    And the restaurant has 1 request for a table
    When I open the start page
    Then the shop shows no table of mine

  Scenario: What to do on another device
    Given I have asked for a table for 2 tomorrow at "19:00"
    When I open the link on another device
    Then the other device shows my table, and keeps none

  Scenario: The restaurant goes back to its book
    Given I have asked for a table for 2 tomorrow at "19:00"
    When the restaurant answers my request with "confirmed"
    And guests can no longer ask for a table online
    And I close the browser and come back to the page for a table
    Then I am asked to call instead
    And the shop shows "Ihr Tisch" for tomorrow at "19:00"
    When I open my table from there
    And I cancel my reservation
    Then my table is "Storniert"

  Scenario: The shop does not answer about my table
    Given I have asked for a table for 2 tomorrow at "19:00"
    When the shop no longer answers about tables
    And I close the browser and come back to the start page
    Then the shop shows "Ihre Tischanfrage" for tomorrow at "19:00"
    When I open my table from there
    Then I am told "Der Stand Ihrer Reservierung konnte nicht geladen werden."
    When the shop answers about tables again, and I try again
    Then my table is "Anfrage ist da"

  Scenario: A guest without a table
    Given what the page tells anybody is watched
    When I open the start page
    And I open the page for a table on a phone
    And I open the contact page
    And I open the wishlist
    Then nothing was asked or kept about a table

  Scenario: The secret code of a kept table
    Given what the page tells anybody is watched
    And I have asked for a table for 2 tomorrow at "19:00"
    When I close the browser and come back to the start page
    Then the page and what a script can read hold no code
    When I open my table from there
    Then my table is "Anfrage ist da"
    And its code stood in no address, referrer, statistics or message

  Scenario Outline: A kept table moves nothing on a slow phone: <page>
    Given I have asked for a table for 2 tomorrow at "19:00"
    When the restaurant answers my request with "confirmed"
    And I come back to the <page> on a slow phone
    Then the page did not jump while it loaded

    Examples:
      | page             |
      | start page       |
      | page for a table |
      | page of my table |

  Scenario: The way to a kept table with the keyboard
    Given I have asked for a table for 2 tomorrow at "19:00"
    When I close the browser and come back to the start page
    And I go to my table with the keyboard
    Then my table is "Anfrage ist da"

  Scenario Outline: On to the <page> before the shop has answered about my table
    Given I have asked for a table for 2 tomorrow at "19:00"
    When I close the browser and come back to the start page
    And I open my table and go on to the <page> before the shop has answered
    Then I am on the <page>, and its address holds no code

    Examples:
      | page     |
      | menu     |
      | wishlist |

  Scenario: The shop has no reservations for a while
    Given I have asked for a table for 2 tomorrow at "19:00"
    When the restaurant answers my request with "confirmed"
    And the restaurant answers my request with "off"
    And I close the browser and come back to the start page
    Then the shop shows no table, but keeps it
    When I open the start page
    And the restaurant answers my request with "on"
    And a minute passes and I go on to the contact page
    Then the shop shows "Ihr Tisch" for tomorrow at "19:00"

  Scenario: An answer to another tab comes after the table was taken off
    Given I have asked for a table for 2 tomorrow at "19:00"
    When the restaurant answers my request with "confirmed"
    And I close the browser and come back to the start page
    And I open my table from there
    And I take the table off this device while another tab still waits for an answer
    And I open the start page
    Then the late answer has brought no table back

  Scenario: The answer to a cancel in another tab comes after the table was taken off
    Given I have asked for a table for 2 tomorrow at "19:00"
    When the restaurant answers my request with "confirmed"
    And I close the browser and come back to the start page
    And I open my table from there
    And I take the table off this device while another tab still waits for its cancel
    And I open the address my table had
    Then I am told "Zu diesem Link gibt es keine Reservierung"

  Scenario: A tab in the background does not tell in my place
    Given I have asked for a table for 2 tomorrow at "19:00"
    When the restaurant answers my request with "declined"
    And a tab in the background loads the shop
    And I close the browser and come back to the start page
    Then the shop tells me "Abgelehnt"

  Scenario: The staff cancels while I look around in the shop
    Given I have asked for a table for 2 tomorrow at "19:00"
    When I close the browser and come back to the start page
    Then the shop shows "Ihre Tischanfrage" for tomorrow at "19:00"
    When the restaurant answers my request with "cancelled"
    And a minute passes and I go on to the contact page
    Then the shop tells me "Storniert"

  Scenario: Back through a page the server does not render
    Given I have asked for a table for 2 tomorrow at "19:00"
    When I close the browser and come back to the wishlist
    Then the shop shows "Ihre Tischanfrage" for tomorrow at "19:00"
    When I go on to the page for a table
    Then the shop shows "Ihre Tischanfrage" for tomorrow at "19:00"

  Scenario: The guest who cancelled loads the page again
    Given I have asked for a table for 2 tomorrow at "19:00"
    When the restaurant answers my request with "confirmed"
    And I close the browser and come back to the start page
    And I open my table from there
    And I cancel my reservation
    Then my table is "Storniert"
    When I load the page of my request again
    Then my table is "Storniert"
    When I open the start page
    Then the shop shows no table of mine

  Scenario: The end the guest was told stays on its page
    Given I have asked for a table for 2 tomorrow at "19:00"
    When I close the browser and come back to the start page
    And the restaurant answers my request with "cancelled"
    And I open my table from there
    Then my table is "Storniert"
    When I have had a moment to read it
    And I load the page of my request again
    Then my table is "Storniert"

  Scenario: One that has ended below the fold is told when I get there
    Given I have four confirmed tables and then a declined one
    When I open the list of my tables on a phone held sideways
    And I look at the top of it for a while
    Then the shop has not told me "Abgelehnt" yet
    When I scroll to "Abgelehnt"
    And I have had a moment to read it
    And I open the list of my tables on a phone held sideways
    Then "Abgelehnt" is no longer among my tables

  Scenario: A list taller than the screen
    Given I have four confirmed tables and then a declined one
    When I open the list of my tables on a very small screen
    And I scroll to "Abgelehnt"
    And I have had a moment to read it
    And I open the list of my tables on a very small screen
    Then "Abgelehnt" is no longer among my tables

  Scenario: The guest who opened the page without its link cancels
    Given I have asked for a table for 2 tomorrow at "19:00"
    When I close the browser and come back to the page of my table
    And I withdraw my request
    And I load the page of my request again
    Then my table is "Storniert"

  Scenario: The end below the fold of its own page is told when I get there
    Given I have asked for a table for 2 tomorrow at "19:00"
    When the restaurant answers my request with "cancelled"
    And I close the browser and come back to the page of my table, which I have magnified four times
    And I look at the top of it for a while
    Then the page of my table has not told me "Storniert" yet
    When I scroll to "Storniert" on the page
    And I have had a moment to read it
    And I open the start page
    Then the shop shows no table of mine
