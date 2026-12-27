# The memory restaurant's clock reads 12:xx. The quickstart's is Berlin's: at
# night no second opening of the day is left.
@memory-only
Feature: An order for a later opening today
  A restaurant with lunch and dinner takes orders for the evening at noon
  (#653). Whoever wants to eat now orders as before, and no order moves to
  the evening by itself.

  Background:
    Given my cart holds a "Spaghetti Bolognese"

  Scenario: A guest orders at noon for the evening
    Given the restaurant serves lunch now and dinner later
    When I go to the checkout
    Then the checkout offers "Heute Mittag" and "Heute Abend"
    And my order is for "Heute Mittag"
    When I enter my details as a guest
    And I choose "Heute Abend" with the keyboard
    And I wish to get my order at "19:15"
    And I place the order
    Then my order is confirmed
    And the restaurant has my order for "19:15"
    When I keep the confirmation page open
    Then my order is "Erhalten"
    And the page says that it is prepared in time
    When the restaurant takes my order into the kitchen
    And half a minute passes
    Then my order is "Erhalten"
    And the page tells me my wished time
    When it is time to cook my order
    Then my order is "In der Küche"
    And I was told so once, and nothing moved

  Scenario: A guest orders at noon for now
    Given the restaurant serves lunch now and dinner later
    When I go to the checkout
    And I enter my details as a guest
    And I place the order
    Then my order is confirmed
    When I keep the confirmation page open
    And the restaurant takes my order into the kitchen
    And half a minute passes
    Then my order is "In der Küche"

  Scenario: A guest orders while the restaurant is closed
    Given the restaurant is closed until dinner
    When I go to the checkout
    Then I am told that I order now for after the opening
    And the checkout offers no other opening
    When I enter my details as a guest
    And I place the order
    Then my order is confirmed
    And the restaurant has my order for "17:30"

  Scenario: Lunch ends while the checkout is open
    Given the restaurant serves lunch now and dinner later
    When I go to the checkout
    And I enter my details as a guest
    And I leave the checkout open until lunch is over
    Then I am asked for a new time
    And no order is placed
    When I wish to get my order at "18:30"
    And I place the order
    Then my order is confirmed
    And the restaurant has my order for "18:30"

  Scenario: Lunch ends right before the guest orders
    Given the restaurant serves lunch now and dinner later
    When I go to the checkout
    And I enter my details as a guest
    And lunch is over when I place the order
    Then I am told that the time is no longer possible
    And no order is placed

  Scenario Outline: The choice arrives on a <screen>
    Given the restaurant serves lunch now and dinner later
    When I open the checkout on a <screen> with a slow connection
    Then the checkout offers "Heute Mittag" and "Heute Abend"
    And the page did not jump while it loaded
    And the choice pushed nothing down

    Examples:
      | screen  |
      | phone   |
      | desktop |

  Scenario: A restaurant that opens once a day
    Given the restaurant is open
    When I go to the checkout
    Then the checkout offers no other opening
