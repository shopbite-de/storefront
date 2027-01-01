Feature: Ordering
  A guest orders for delivery or pickup at a wished time. The restaurant
  takes orders only while it is open and has not paused ordering.

  Scenario: A guest orders for delivery
    Given the restaurant is open
    And my cart holds a "Pizza Margherita" with "Extra Salami"
    When I go to the checkout
    And I enter my details as a guest
    And I wish to get my order an hour after the earliest time
    And I place the order
    Then my order is confirmed
    And the confirmation shows my wished time
    And the confirmation lists "Pizza Margherita +Extra Salami"

  Scenario: A guest orders for pickup
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I choose "Abholung"
    And I enter my details as a guest
    And I place the order
    Then my order is confirmed
    And the confirmation shows my wished time

  Scenario: No ordering after today's opening hours
    Given the restaurant has closed for today
    And my cart holds a "Spaghetti Bolognese"
    Then the restaurant shows it opens again tomorrow
    When I go to the checkout
    And I enter my details as a guest
    Then I am told the restaurant is closed now
    And I cannot place the order

  Scenario: No dishes into the cart while the restaurant has paused ordering
    Given the restaurant has paused ordering
    When I open the menu section "Nudeln"
    Then I cannot add "Spaghetti Bolognese" to my cart
    And the dish "Spaghetti Bolognese" says the restaurant takes no orders right now

  Scenario: The restaurant says that it has paused ordering
    Given the restaurant has paused ordering
    When I open the start page
    Then the header says that online ordering is paused
    And the start page says that online ordering is paused

  # the checkout asks every 10 s whether the restaurant takes orders
  Scenario: The restaurant pauses ordering while the guest is in the checkout
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then the header says that the restaurant is open
    But the restaurant pauses ordering
    Then the header says that online ordering is paused

  Scenario Outline: The footer stays where it is when ordering is paused, <width> px wide
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    And my screen is <width> px wide
    When I go to the checkout
    And I look at the end of the page
    But the restaurant pauses ordering
    Then the footer says that online ordering is paused
    And the page has hardly moved
    And the opening hours in the footer are where they were

    Examples:
      | width |
      | 320   |
      | 360   |
      | 390   |

  Scenario: An order placed after the restaurant paused ordering is refused
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    But the restaurant pauses ordering
    And I place the order
    Then I am told the restaurant takes no orders right now
    And no order is placed

  # only the memory menu has dishes that the checkout suggests
  @memory-only
  Scenario Outline: Ordering is paused as the guest presses at the <place> of a <screen>
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    And my screen is a <screen>'s
    When I go to the checkout
    And I enter my details as a guest
    Then the checkout suggests "Insalata verde"
    But the restaurant pauses ordering as I place the order at the <place> of the screen
    Then I am told the restaurant takes no orders right now
    And the page has hardly moved
    And the checkout says that "Insalata verde" cannot be added for now
    And no order is placed

    Examples:
      | screen      | place  |
      | phone       | top    |
      | phone       | bottom |
      | small-phone | header |
      | desktop     | top    |

  @memory-only
  Scenario Outline: Ordering is paused for a while as the guest reads, on a <screen>
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    And my screen is a <screen>'s
    When I go to the checkout
    Then the checkout suggests "Insalata verde"
    When the restaurant pauses ordering while I read the suggestions
    Then the page has hardly moved
    And the checkout says that "Insalata verde" cannot be added for now
    When the restaurant takes orders again
    Then the checkout suggests "Insalata verde"
    And the page has hardly moved
    When I add the suggestion "Insalata verde"
    Then "Insalata verde" is in my order

    Examples:
      | screen  |
      | phone   |
      | desktop |

  # the page still knows from the menu that the restaurant took orders
  @memory-only
  Scenario: A checkout opened while ordering is paused suggests nothing
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When the restaurant pauses ordering before I go on from the menu to the checkout
    Then the checkout suggests nothing
    When the restaurant takes orders again
    Then the checkout suggests "Insalata verde"

  Scenario: The delivery costs change while the guest orders
    Given the restaurant is open
    And a delivery costs "2,50 €"
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    Then the checkout shows the delivery costs "2,50 €"
    But a delivery costs "4,00 €"
    When I place the order
    Then I am told the total has changed
    And the checkout shows the delivery costs "4,00 €"
    And no order is placed
    When I place the order
    Then my order is confirmed
    And the confirmation shows the delivery costs "4,00 €"

  Scenario: The delivery costs change while the order is on its way
    Given the restaurant is open
    And a delivery costs "2,50 €"
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I place the order but a delivery costs "4,00 €" before it arrives
    Then I am told the total has changed
    And the checkout shows the delivery costs "4,00 €"
    And no order is placed
    When I place the order
    Then my order is confirmed
    And the confirmation shows the delivery costs "4,00 €"

  # delivery and pickup at the same price: the total says nothing
  Scenario: Another tab changes to pickup while the order is on its way
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I place the order but another tab changes to "Abholung" before it arrives
    Then I am told a change may not have been saved
    And "Abholung" is chosen
    And no order is placed
    When I place the order
    Then my order is confirmed

  Scenario: Another tab changes to pickup while I change the payment method
    Given the restaurant is open
    And I can pay in two ways
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I place the order and change the payment method while another tab changes to "Abholung"
    Then I am told a change may not have been saved
    And "Abholung" is chosen
    And no order is placed
    When I place the order
    Then my order is confirmed

  Scenario: The change to pickup is not saved
    Given the restaurant is open
    And a delivery costs "2,50 €"
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I choose "Abholung" but it is not saved
    Then I am told my choice was not saved
    And "Lieferung" is chosen
    When I enter my details as a guest
    And I place the order
    Then my order is confirmed
    And the confirmation shows the delivery costs "2,50 €"

  Scenario: The guest changes to pickup and back on a slow connection
    Given the restaurant is open
    And a delivery costs "2,50 €"
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I choose "Abholung" and at once "Lieferung" on a slow connection
    Then "Lieferung" is chosen
    And the checkout shows the delivery costs "2,50 €"
    When I enter my details as a guest
    And I place the order
    Then my order is confirmed
    And the confirmation shows the delivery costs "2,50 €"

  # the quickstart has no rule for its payment methods
  @memory-only
  Scenario: The payment methods follow the change to pickup and back
    Given the restaurant is open
    And cash is taken for a pickup only
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then the checkout offers to pay by "Kartenzahlung"
    When I choose "Abholung"
    Then the checkout offers to pay by "Barzahlung, Kartenzahlung"
    And "Kartenzahlung" is chosen to pay
    And I am told that "Kartenzahlung" replaced "Barzahlung"
    When I choose to pay by "Barzahlung"
    Then I am told of no other payment method
    And I enter my details as a guest
    And I choose "Lieferung"
    Then the checkout offers to pay by "Kartenzahlung"
    And "Kartenzahlung" is chosen to pay
    And I am told that "Kartenzahlung" replaced "Barzahlung"
    When I place the order
    Then my order is confirmed

  @memory-only
  Scenario: The payment method is ruled out before the guest orders
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I choose to pay by "Barzahlung"
    And I enter my details as a guest
    But cash is taken for a pickup only
    When I place the order
    Then I am told that "Kartenzahlung" replaced "Barzahlung"
    And no order is placed
    When I place the order
    Then my order is confirmed

  @memory-only
  Scenario: The payment methods belong to the last change on a slow connection
    Given the restaurant is open
    And cash is taken for a pickup only
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I choose "Abholung" and at once "Lieferung" on a slow connection
    Then the checkout offers to pay by "Kartenzahlung"
    When I choose "Abholung"
    And I choose "Lieferung" and at once "Abholung" on a slow connection
    Then the checkout offers to pay by "Barzahlung, Kartenzahlung"
    When I place the order
    Then my order is confirmed

  # the payment methods of before stay on the page
  @memory-only
  Scenario: The change to delivery rules out the payment method
    Given the restaurant is open
    And cash is taken for a pickup only
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I choose "Abholung"
    And I choose to pay by "Barzahlung"
    And I enter my details as a guest
    And I choose "Lieferung" but the new payment methods do not arrive
    Then I am told my payment method cannot be used
    And the checkout offers to pay by "Barzahlung, Kartenzahlung"
    When I choose to pay by "Kartenzahlung", "Barzahlung" and "Kartenzahlung" in a row on a slow connection
    And I place the order
    Then my order is confirmed

  Scenario: The connection dies while the guest changes to pickup
    Given the restaurant is open
    And a delivery costs "2,50 €"
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I choose "Abholung" and place the order while the connection is dead
    Then I am told a change may not have been saved
    And "Lieferung" is chosen
    And no order is placed
    When I place the order
    Then my order is confirmed
    And the confirmation shows the delivery costs "2,50 €"

  Scenario: The connection dies before my order arrives
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I place the order but the connection dies before it arrives
    Then I am told my order is not confirmed
    And no order is placed
    When I place the order
    Then my order is confirmed

  Scenario: The connection dies before my order is answered
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I place the order but the connection dies before its answer
    Then I am told my order is not confirmed
    And my order is placed once

  # a Shopware cannot be told to answer one request late
  @memory-only
  Scenario: The change to pickup is saved after the browser gave it up
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I choose "Abholung" while another request of mine holds it up for too long
    Then "Abholung" is chosen
    And I am asked for my wished pickup time
    When I place the order
    Then my order is confirmed

  # a Shopware cannot be told to answer one request late
  @memory-only
  Scenario: The change to pickup is saved after the guest reloaded the page
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I choose "Abholung" and reload the page before it is saved
    Then "Lieferung" is chosen
    When my change is saved
    And I place the order
    Then I am told a change may not have been saved
    And "Abholung" is chosen
    And no order is placed
    When I place the order
    Then my order is confirmed

  Scenario: The new cart does not arrive after the guest changes to delivery
    Given the restaurant is open
    And a delivery costs "2,50 €"
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I choose "Abholung"
    And I enter my details as a guest
    Then the checkout shows the delivery costs "kostenlos"
    When I choose "Lieferung" but the new cart does not arrive
    And I place the order
    Then I am told the total has changed
    And the checkout shows the delivery costs "2,50 €"
    And no order is placed
    When I place the order
    Then my order is confirmed

  # no reload and no press of the order button in between
  Scenario: The guest corrects an address the restaurant does not deliver to
    Given the restaurant is open
    And a delivery goes to the postal code "12347" only
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    Then I am told there is no delivery to my address
    When I change my postal code to "12347"
    Then I am told of no problem with the delivery
    When I change my postal code to "99999"
    Then I am told there is no delivery to my address
    And no order is placed
    When I change my postal code to "12347"
    And I place the order
    Then my order is confirmed

  Scenario: The delivery costs follow a changed address
    Given the restaurant is open
    And a delivery costs "2,50 €"
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    Then the checkout shows the delivery costs "2,50 €"
    But a delivery costs "4,00 €"
    When I change my postal code to "12347"
    Then the checkout shows the delivery costs "4,00 €"
    When I place the order
    Then my order is confirmed
    And the confirmation shows the delivery costs "4,00 €"

  # the quickstart has no rule for its payment methods
  @memory-only
  Scenario: The payment methods follow a changed address
    Given the restaurant is open
    And cash is taken in the postal code "12345" only
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then the checkout offers to pay by "Kartenzahlung"
    When I enter my details as a guest
    Then the checkout offers to pay by "Barzahlung, Kartenzahlung"
    When I choose to pay by "Barzahlung"
    And I change my postal code to "12347"
    Then the checkout offers to pay by "Kartenzahlung"
    And "Kartenzahlung" is chosen to pay
    And I am told that "Kartenzahlung" replaced "Barzahlung"
    When I place the order
    Then my order is confirmed

  Scenario: The new cart does not arrive after the guest corrects the address
    Given the restaurant is open
    And a delivery goes to the postal code "12347" only
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    Then I am told there is no delivery to my address
    When I change my postal code to "12347" but the new cart does not arrive at first
    Then I am told of no problem with the delivery
    When I place the order
    Then my order is confirmed

  Scenario: The last of two addresses counts on a slow connection
    Given the restaurant is open
    And a delivery goes to the postal code "12347" only
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I change my postal code to "12347" and at once to "99999" on a slow connection
    Then I am told there is no delivery to my address
    When I change my postal code to "99999" and at once to "12347" on a slow connection
    Then I am told of no problem with the delivery
    When I place the order
    Then my order is confirmed

  Scenario Outline: The checkout does not jump while it loads
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I open the checkout on a <screen> with a slow connection
    Then the page did not jump while it loaded
    And its largest content was there at once
    And I see the restaurant's opening hours below

    Examples:
      | screen  |
      | desktop |
      | phone   |

  Scenario Outline: The empty checkout does not jump while it loads
    Given the restaurant is open
    When I open the checkout on a <screen> with a slow connection
    Then the page did not jump while it loaded
    And its largest content was there at once
    And I see the restaurant's opening hours below

    Examples:
      | screen  |
      | desktop |
      | phone   |

  Scenario: The cart does not arrive when the guest opens the checkout
    Given the restaurant is open
    When I open the checkout but the cart does not arrive
    Then I am told that my cart is loading
    And the restaurant's opening hours come back below

  Scenario: The cart cannot be loaded when the guest opens the checkout
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout but my cart cannot be loaded
    Then the checkout says that my cart could not be loaded
    And there is no order button
    When I try to load my cart again
    And I enter my details as a guest
    And I place the order
    Then my order is confirmed
