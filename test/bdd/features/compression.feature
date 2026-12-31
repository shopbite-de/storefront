Feature: Compressed pages
  A phone on a slow connection waits for the page before it shows anything,
  so the server compresses the HTML for every client that can read it.

  Background:
    Given the restaurant is open

  Scenario Outline: The menu for a browser that reads <encoding>
    When a client that accepts "<encoding>" asks for the menu
    Then the page arrives compressed as "<encoding>"
    And the page lists the dish "Pizza Margherita"

    Examples:
      | encoding |
      | br       |
      | gzip     |

  Scenario: The menu for a client that reads no compression
    When a client that accepts "identity" asks for the menu
    Then the page arrives uncompressed
    And the page lists the dish "Pizza Margherita"

  # the server renders this page through a request to itself
  Scenario: A page that does not exist stays readable
    When a client that accepts "br" asks for a page that does not exist
    Then the client reads that the page does not exist

  # The page holds the customer's e-mail address and repeats its own
  # address. If it were compressed, its size would tell another site that
  # opens it with guesses, and listens on the network, what it holds
  # (BREACH).
  Scenario: Another site opens the menu of a logged-in customer
    Given I am a logged-in customer
    When another site opens the menu in my browser
    Then the page arrives uncompressed

  # the browser renders this page, so no page of the app says what it holds
  @memory-only
  Scenario: Another site opens the wishlist of a guest with a table
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    When another site opens the wishlist in my browser
    Then the page holds the time of my table
    And the page arrives uncompressed

  Scenario: A logged-in customer opens the menu in the shop
    Given I am a logged-in customer
    When I follow a link of the shop to the menu
    Then the page arrives compressed as "br"
