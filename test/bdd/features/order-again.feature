Feature: Order again
  A customer who orders often puts the dishes of an earlier order into the
  cart with one press, and reads what is missing or costs something else.

  Background:
    Given the restaurant is open
    And I am a logged-in customer
    And I have ordered
      | quantity | dish                | size       | with                       | without |
      | 2        | Spaghetti Bolognese |            |                            |         |
      | 1        | Pizza Salami        | Groß 40 cm |                            |         |
      | 1        | Pizza Margherita    | Groß 40 cm | Extra Salami, Extra Oliven |         |
      | 3        | Insalata verde      |            |                            | Zwiebeln |

  Scenario: Every dish comes back as it was ordered
    When I order it again
    Then the cart says "7 Gerichte aus Bestellung"
    And nothing is missing and every price is the same
    And my cart holds exactly
      | 2 | Spaghetti Bolognese                          |            |
      | 1 | Pizza Salami                                 | Groß 40 cm |
      | 1 | Pizza Margherita +Extra Salami +Extra Oliven | Groß 40 cm |
      | 3 | Insalata verde -Zwiebeln                     |            |

  # The memory restaurant's clock begins at 12:41: 13:55 is always possible.
  @memory-only
  Scenario: The time I chose stays when I order the same dish again
    Given the restaurant serves lunch now and dinner later
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I wish to get my order at "13:55"
    And I open my orders
    And another tab adds one more "Spaghetti Bolognese"
    And I order it again
    Then my cart holds 9 dishes
    When I go to the checkout
    Then I read above the order button "Lieferung heute Mittag, 13:55 Uhr"

  @memory-only
  Scenario: The time I chose stays when I order again before my cart is there
    Given the restaurant serves lunch now and dinner later
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I wish to get my order at "13:55"
    And I open my orders and order it again before my cart is loaded
    Then my cart holds 8 dishes
    When I go to the checkout
    Then I read above the order button "Lieferung heute Mittag, 13:55 Uhr"

  Scenario: From the page of the order, with the keyboard
    When I open that order
    And I order it again with the keyboard
    Then the cart says "7 Gerichte aus Bestellung"
    When I close the cart with the keyboard
    Then the button to order again has the focus

  Scenario: What is in the cart stays
    Given my cart also holds a "Spaghetti Bolognese"
    And my cart also holds a "Tiramisu"
    When I order it again
    Then the cart says "Was vorher im Warenkorb lag, ist noch da."
    And my cart holds exactly
      | 3 | Spaghetti Bolognese                          |            |
      | 1 | Tiramisu                                     |            |
      | 1 | Pizza Salami                                 | Groß 40 cm |
      | 1 | Pizza Margherita +Extra Salami +Extra Oliven | Groß 40 cm |
      | 3 | Insalata verde -Zwiebeln                     |            |

  Scenario: Dishes that are gone or sold out are left out and named
    Given "Spaghetti Bolognese" is off the menu
    And "Insalata verde" is sold out for today
    When I order it again
    Then the cart says "2 Gerichte aus Bestellung"
    And the cart says that these are missing
      | 2× Spaghetti Bolognese      | Das gibt es nicht mehr.        |
      | 3× Insalata verde -Zwiebeln | Das ist gerade ausverkauft.    |
    And my cart holds exactly
      | 1 | Pizza Salami                                 | Groß 40 cm |
      | 1 | Pizza Margherita +Extra Salami +Extra Oliven | Groß 40 cm |

  Scenario: A dish whose size or extra is gone is never changed
    Given "Pizza Salami" is no longer made in "Groß 40 cm"
    And "Extra Oliven" is off the menu
    When I order it again
    Then the cart says that these are missing
      | 1× Pizza Salami (Groß 40 cm)                                 | Diese Größe oder Auswahl gibt es nicht mehr. |
      | 1× Pizza Margherita +Extra Salami +Extra Oliven (Groß 40 cm) | „Extra Oliven“ gibt es dazu nicht mehr.      |
    And my cart holds exactly
      | 2 | Spaghetti Bolognese      | |
      | 3 | Insalata verde -Zwiebeln | |
    When I choose the "Pizza Salami" anew
    Then the dish sheet of "Pizza Salami" is open

  Scenario: An extra that is sold out
    Given "Extra Oliven" is sold out for today
    When I order it again
    Then the cart says that these are missing
      | 1× Pizza Margherita +Extra Salami +Extra Oliven (Groß 40 cm) | „Extra Oliven“ ist gerade ausverkauft. |

  Scenario: A dish that costs something else than last time
    Given "Spaghetti Bolognese" costs "9,50 €" now
    When I order it again
    Then the cart says that "Spaghetti Bolognese" costs "9,50 € statt 9,00 €"

  Scenario: Two presses in a row
    When I press to order it again twice in a row
    Then the cart says "7 Gerichte aus Bestellung"
    And my cart holds 7 dishes

  Scenario: The answer is lost on the way
    When I order it again but the answer is lost
    Then I am told to press again and that nothing comes twice
    And my cart holds 7 dishes
    When I order it again after a reload
    Then the cart says "7 Gerichte aus Bestellung"
    And my cart holds 7 dishes

  Scenario: The connection is gone at the press
    When I order it again without a connection
    Then I am told to press again and that nothing comes twice
    And my cart holds 0 dishes
    When I order it again
    Then the cart says "7 Gerichte aus Bestellung"
    And my cart holds 7 dishes

  Scenario: Something is taken out of the cart before the second press
    Given my cart also holds a "Tiramisu"
    When I order it again but the answer is lost
    Then I am told to press again and that nothing comes twice
    When I remove "Tiramisu" from my cart
    And I order it again after a reload
    Then the cart says "7 Gerichte aus Bestellung"
    And my cart holds 7 dishes

  Scenario: The session has ended meanwhile
    When I order it again but my session has ended
    Then I am asked to log in again
    And my cart holds 0 dishes

  Scenario: The restaurant takes no orders right now
    Given the restaurant has paused ordering
    When I open my orders
    Then my order says that the restaurant takes no orders
