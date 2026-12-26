Feature: The state of an order
  After ordering, guests see on the page they have open that the kitchen
  has their order (#647). The page asks by itself, seldom and only while
  somebody looks at it.

  Background:
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    And I go to the checkout
    And I enter my details as a guest
    And I place the order
    And my order is confirmed

  Scenario Outline: The state on the <page>
    When I keep the <page> open
    Then my order is "Erhalten"
    And the page tells me my wished time
    When the restaurant takes my order into the kitchen
    And half a minute passes
    Then my order is "In der Küche"
    And I was told so once, and nothing moved
    When the restaurant completes my order
    And half a minute passes
    Then my order is "Fertig"
    And I was told so once, and nothing moved
    And the page asks no more

    Examples:
      | page              |
      | confirmation page |
      | order page        |

  Scenario Outline: The order arrives on a phone's <page>
    When I open the <page> on a phone with a slow connection
    Then the page did not jump while it loaded

    Examples:
      | page              |
      | confirmation page |
      | order page        |

  Scenario: The restaurant cancels the order
    When I keep the confirmation page open
    And the restaurant cancels my order
    And half a minute passes
    Then my order is "Storniert"
    And I am asked to call the restaurant
    And the page no longer thanks me
    And I was told so once, and nothing moved
    And the page asks no more

  Scenario: A cancelled order opened again on a phone
    When the restaurant cancels my order
    And I open the cancelled order's confirmation on a phone with a slow connection
    Then the page no longer thanks me
    And the page did not jump while it loaded

  # a shop that prints no receipts never leaves this state
  Scenario: Nobody changes the state of the order
    When I keep the confirmation page open
    And two minutes pass
    Then my order is "Erhalten"
    And the page has asked at most every 15 seconds

  Scenario: The guest looks at another tab
    When I keep the confirmation page open
    And I look at another tab
    And the restaurant takes my order into the kitchen
    And two minutes pass
    Then the page has not asked meanwhile
    When I come back to the page
    Then my order is "In der Küche"

  Scenario: The state cannot be read for a while
    When I keep the confirmation page open
    And the restaurant takes my order into the kitchen
    And half a minute passes
    And the state of my order cannot be read
    And two minutes pass
    Then my order is "In der Küche"
    And the page has asked less often
    When the state of my order can be read again
    And the restaurant completes my order
    And a minute passes
    Then my order is "Fertig"

  Scenario: The page does not disturb a new cart in another tab
    When I keep the confirmation page open
    And I add a "Spaghetti Bolognese" to the cart in another tab
    And two minutes pass
    Then the cart in the other tab holds 1 dish
    And my order is still one order

  Scenario: The session ends in another tab
    When I keep the confirmation page open
    And the restaurant takes my order into the kitchen
    And half a minute passes
    And my session ends
    And two minutes pass
    Then my order is "In der Küche"
    And the page has asked once since then
