Feature: The shop changes my cart
  A dish or an extra sells out, or less of it is left than the cart holds.
  The backend says so only once, to whichever request comes first; the
  guest is told all the same, and never about a change of their own.

  Scenario: Less is left than the cart holds
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I add one more "Spaghetti Bolognese" in my cart
    And only 1 "Spaghetti Bolognese" is left
    And another request of mine reaches the backend first
    And I load the page again
    Then my cart says that "Spaghetti Bolognese" is now 1
    And my cart holds 1 "Spaghetti Bolognese"
    When I load the page again
    Then my cart says that "Spaghetti Bolognese" is now 1
    When I confirm that I have read it
    Then my cart says nothing about a change
    When I load the page again
    Then my cart says nothing about a change

  Scenario: A dish next to another one sells out
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    And my cart also holds a "Tiramisu"
    When "Tiramisu" sells out
    And I add one more "Spaghetti Bolognese" in my cart
    Then my cart says that "Tiramisu" is no longer available
    And my cart holds 2 "Spaghetti Bolognese"

  Scenario: A dish costs something else when the guest comes back
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When "Spaghetti Bolognese" costs "9,50 €" now
    And I load the page again
    Then my cart says that "Spaghetti Bolognese" costs "9,50 € statt 9,00 €"
    When I confirm that I have read it
    And I load the page again
    Then my cart says nothing about a change

  Scenario: The guest asks for more than there is
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When only 1 "Spaghetti Bolognese" is left
    And I add one more "Spaghetti Bolognese" in my cart
    Then my cart says that "Spaghetti Bolognese" is now 1

  # needs the ShopBite plugin 1.16.3, which takes a sold-out extra off its dish
  @memory-only
  Scenario: An extra sells out
    Given the restaurant is open
    And my cart holds a "Pizza Margherita" with "Extra Salami"
    When "Extra Salami" sells out
    And I go to the checkout
    Then the checkout says that "Extra Salami" is no longer available for "Pizza Margherita"

  Scenario: The last dish sells out before the checkout is reloaded
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And "Spaghetti Bolognese" sells out
    And another request of mine reaches the backend first
    And I load the page again
    Then the checkout says that "Spaghetti Bolognese" is no longer available
    And there is no order button

  Scenario: My own changes are not reported, whatever tab they come from
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I add one more "Spaghetti Bolognese" in my cart
    Then my cart says nothing about a change
    When another tab adds one more "Spaghetti Bolognese"
    And I load the page again
    Then my cart says nothing about a change
    When another tab removes everything
    And I load the page again
    Then my cart says nothing about a change

  Scenario: Another dish sells out at the moment I order an earlier order again
    Given the restaurant is open
    And I am a logged-in customer
    And I have ordered
      | quantity | dish                |
      | 2        | Spaghetti Bolognese |
    And my cart holds a "Spaghetti Bolognese"
    And my cart also holds a "Tiramisu"
    When I open my orders
    And "Tiramisu" sells out
    And I order it again
    Then the cart says "2 Gerichte aus Bestellung"
    And my cart says that "Tiramisu" is no longer available
    And my cart holds 3 "Spaghetti Bolognese"

  Scenario: The answer to an earlier order again is lost
    Given the restaurant is open
    And I am a logged-in customer
    And I have ordered
      | quantity | dish                |
      | 2        | Spaghetti Bolognese |
    And my cart holds a "Spaghetti Bolognese"
    When I order it again but the answer is lost
    Then I am told to press again and that nothing comes twice
    And my cart says nothing about a change
    When I order it again after a reload
    Then the cart says "2 Gerichte aus Bestellung"
    And my cart says nothing about a change
    And my cart holds 3 "Spaghetti Bolognese"

  Scenario: I read the messages of my cart with the keyboard
    Given the restaurant is open
    And my cart holds a "Tiramisu"
    And my cart also holds a "Spaghetti Bolognese"
    And my cart also holds a "Spaghetti Napoli"
    And my cart also holds a "Insalata verde"
    When "Tiramisu" sells out
    And "Spaghetti Napoli" sells out
    And I load the page again
    Then my cart shows from top to bottom
      | „Tiramisu“ ist leider nicht mehr verfügbar.         |
      | Spaghetti Bolognese                                 |
      | „Spaghetti Napoli“ ist leider nicht mehr verfügbar. |
      | Insalata verde                                      |
    When I read the first message of my cart with the keyboard
    Then my cart shows from top to bottom
      | Spaghetti Bolognese                                 |
      | „Spaghetti Napoli“ ist leider nicht mehr verfügbar. |
      | Insalata verde                                      |
    And the message about "Spaghetti Napoli" has the focus
    When I press Enter twice
    Then my cart shows from top to bottom
      | Spaghetti Bolognese |
      | Insalata verde      |
    And the name of "Insalata verde" has the focus

  Scenario: I read a message of my cart with the mouse
    Given the restaurant is open
    And my cart holds a "Tiramisu"
    And my cart also holds a "Insalata verde"
    When "Tiramisu" sells out
    And I load the page again
    And I read the first message of my cart with the mouse
    Then the name of "Insalata verde" has the focus without a ring

  Scenario Outline: The stock drops before the order is placed
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I add one more "Spaghetti Bolognese" in my cart
    And I go to the checkout
    And I enter my details as a guest
    And only 1 "Spaghetti Bolognese" is left<when>
    And I place the order
    Then I am told that my cart has changed
    And the checkout says that "Spaghetti Bolognese" is now 1
    And no order is placed
    When I place the order
    Then my order is confirmed
    And my cart says nothing about a change

    Examples:
      | when                              |
      |                                   |
      | , once my order is on its way     |

  # needs the ShopBite plugin 1.16.3, which takes a sold-out extra off its dish
  @memory-only
  Scenario: A free extra sells out while the order is on its way
    Given the restaurant is open
    And the extra "Extra Salami" costs nothing
    And my cart holds a "Pizza Margherita" with "Extra Salami"
    When I go to the checkout
    And I enter my details as a guest
    And only 0 "Extra Salami" is left, once my order is on its way
    And I place the order
    Then I am told that my cart has changed
    And the checkout says that "Extra Salami" is no longer available for "Pizza Margherita"
    And no order is placed
    When I place the order
    Then my order is confirmed

  # at Berlin's night the quickstart has no second opening left
  @memory-only
  Scenario Outline: A dish sells out and I come back later and order at once
    Given <hours>
    And my cart holds a "Spaghetti Bolognese"
    And my cart also holds a "Tiramisu"
    When I go to the checkout
    And I enter my details as a guest
    And "Tiramisu" sells out
    And I come back after a quarter of an hour and place the order
    Then I am told that my cart has changed
    And no order is placed
    When I place the order
    Then my order is confirmed
    And the confirmation shows my wished time

    Examples:
      | hours                                            |
      | the restaurant is open                           |
      | the restaurant serves lunch now and dinner later |

  # the demo restaurant's customers have a cart per device
  @shopware-only
  Scenario: A login on another device adds to my cart
    Given the restaurant is open
    And I am a logged-in customer
    And my cart holds a "Tiramisu"
    When I go to the checkout
    And I add a "Tiramisu" on another device and log in there
    And I load the page again
    Then my cart holds 2 "Tiramisu"
    And my cart says nothing about a change

  Scenario Outline: The checkout does not jump when a change comes with my own
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    And my cart also holds a "Tiramisu"
    When I open the checkout on a <screen> with a slow connection
    And only <left> "<dish>" is left
    And I press for one more "Spaghetti Bolognese" on a slow connection
    Then the checkout says that <news>
    And the page did not jump since the press

    Examples:
      | screen  | left | dish                | news                                   |
      | desktop | 0    | Tiramisu            | "Tiramisu" is no longer available      |
      | phone   | 0    | Tiramisu            | "Tiramisu" is no longer available      |
      | desktop | 1    | Spaghetti Bolognese | "Spaghetti Bolognese" is now 1         |
      | phone   | 1    | Spaghetti Bolognese | "Spaghetti Bolognese" is now 1         |

  Scenario Outline: A dish sells out while I look at my cart on a phone
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    And my cart also holds a "Tiramisu"
    And my cart also holds a "Spaghetti Napoli"
    When I open my cart on a phone
    And "<dish>" sells out
    And I press for one more "Spaghetti Bolognese" in the open cart on a slow connection
    Then I see at its place that "<dish>" is no longer available
    And the page did not jump since the press
    And I can confirm it there

    Examples:
      | dish                |
      | Tiramisu            |
      | Spaghetti Bolognese |

  Scenario: The last dish sells out while I look at my cart on a phone
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I open my cart on a phone
    And "Spaghetti Bolognese" sells out
    And I press for one more "Spaghetti Bolognese" in the open cart on a slow connection
    Then I see at its place that "Spaghetti Bolognese" is no longer available
    And the page did not jump since the press
    And I can confirm it there

  Scenario Outline: The checkout does not jump when I go on after a change
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    And my cart also holds a "Tiramisu"
    When I open the checkout on a <screen> with a slow connection
    And I enter my details as a guest
    And "Tiramisu" sells out
    And I place the order
    Then I am told that my cart has changed
    When I press for one more "Spaghetti Bolognese" on a slow connection
    Then I see at its place that "Tiramisu" is no longer available
    And the page did not jump since the press
    And I can confirm it there

    Examples:
      | screen  |
      | desktop |
      | phone   |

  Scenario Outline: The checkout does not jump when it tells of a change
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    And my cart also holds a "Tiramisu"
    When "Tiramisu" sells out
    And I open the checkout on a <screen> with a slow connection
    Then the checkout says that "Tiramisu" is no longer available
    And the page did not jump while it loaded
    And its largest content was there at once

    Examples:
      | screen  |
      | desktop |
      | phone   |

  # the button at the top: then most of the page below is on the screen, and
  # a message that pushes it down moves the most
  Scenario Outline: The checkout does not jump when the change comes with the order
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    And my cart also holds a "Tiramisu"
    When I open the checkout on a <screen> with a slow connection
    And I enter my details as a guest
    And "Tiramisu" sells out
    And I place the order at the <place> of the screen on a slow connection
    Then I am told that my cart has changed
    And I see the answer to my order below the button
    And the page did not jump since the press

    Examples:
      | screen       | place  |
      | desktop      | top    |
      | desktop      | bottom |
      | laptop       | top    |
      | laptop       | bottom |
      | narrow-phone | top    |
      | narrow-phone | bottom |
      | phone        | top    |
      | phone        | bottom |
      | wide-phone   | top    |
      | wide-phone   | bottom |

  # at the bottom: then the dish, whose message pushes down what is below it,
  # is on the screen too
  Scenario Outline: The checkout does not jump when a dish of my order is short
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    And my cart also holds a "Tiramisu"
    And my cart also holds a "Tiramisu"
    When I open the checkout on a <screen> with a slow connection
    And I enter my details as a guest
    And only 1 "Tiramisu" is left
    And I place the order at the bottom of the screen on a slow connection
    Then I am told that my cart has changed
    And I see the answer to my order below the button
    And the page did not jump since the press

    Examples:
      | screen       |
      | laptop       |
      | narrow-phone |
      | phone        |

  Scenario: A long answer to my order covers no link I reach with the keyboard
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    And my cart also holds a "Tiramisu"
    And my cart also holds a "Spaghetti Napoli"
    And my cart also holds a "Insalata verde"
    When I open the checkout on a narrow-phone with a slow connection
    And I enter my details as a guest
    And "Tiramisu" sells out
    And "Spaghetti Napoli" sells out
    And "Insalata verde" sells out
    And I place the order
    Then I am told that my cart has changed
    When I go on with the keyboard to the footer
    Then nothing covers the link with the focus

  Scenario Outline: The checkout does not jump when another total comes with the order
    Given the restaurant is open
    And a delivery costs "2,50 €"
    And my cart holds a "Spaghetti Bolognese"
    When I open the checkout on a <screen> with a slow connection
    And I enter my details as a guest
    Then the checkout shows the delivery costs "2,50 €"
    But a delivery costs "4,00 €"
    When I place the order at the top of the screen on a slow connection
    Then I am told the total has changed
    And I see the answer to my order below the button
    And the page did not jump since the press

    Examples:
      | screen       |
      | desktop      |
      | narrow-phone |
      | phone        |
