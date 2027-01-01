Feature: The keyboard focus stays where the guest is
  A button that waits for an answer cannot be pressed again, and guests who
  use the keyboard or a screen reader stay where they are, also when what
  they pressed goes away.

  Background:
    Given the restaurant is open

  Scenario: Adding a dish with the keyboard
    When I open the menu
    And I add a "Spaghetti Bolognese" with the keyboard, pressing Enter again and again
    Then the button to add a "Spaghetti Bolognese" has the focus
    And my cart holds 1 "Spaghetti Bolognese"

  Scenario: Enter again while the login is on its way
    Given I have an account
    When I log in with the keyboard, pressing Enter again and again
    Then the login was sent once
    And I am logged in

  Scenario: Loading the cart of the checkout again with the keyboard
    Given my cart holds a "Spaghetti Bolognese"
    When I go to the checkout but my cart cannot be loaded
    And I try to load my cart again with the keyboard
    Then the heading of the checkout has the focus

  Scenario: Entering a wrong voucher with the keyboard
    Given my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter the voucher "GIBTSNICHT", pressing Enter again and again
    Then the voucher field has the focus

  # --- rows that go away

  Scenario: Removing dishes in the checkout with the keyboard
    Given my cart holds a "Spaghetti Bolognese"
    And my cart also holds a "Pizza Margherita"
    And my cart also holds a "Tiramisu"
    When I go to the checkout
    And I remove "Pizza Margherita" from my order with the keyboard
    Then the dish after it in my order has the focus
    When I remove the last dish of the list from my order with the keyboard
    Then the only dish in my order has the focus
    When I remove the last dish of the list from my order with the keyboard
    Then the heading of the checkout has the focus

  Scenario: Enter and the space bar after a removal keep the next dish
    Given my cart holds a "Spaghetti Bolognese"
    And my cart also holds a "Pizza Margherita"
    And my cart also holds a "Tiramisu"
    When I go to the checkout
    And I remove "Pizza Margherita" from my order with the keyboard
    And I press Enter and the space bar
    Then my order holds 2 dishes, one of each
    And the page has not scrolled
    And the dish after it in my order has the focus
    And the Tab key leads to the buttons of the dish after it

  Scenario: The dish with the focus is not behind the header
    Given my cart holds a "Spaghetti Bolognese"
    And my cart also holds a "Pizza Margherita"
    And my cart also holds a "Tiramisu"
    And my screen is a phone's
    When I go to the checkout
    And I go to the last dish of my order, the one before behind the header
    And I remove it with Enter
    Then the last dish of my order has the focus in full view

  Scenario: A dish in full view takes the focus where it is
    Given my cart holds a "Spaghetti Bolognese"
    And my cart also holds a "Pizza Margherita"
    And my cart also holds a "Tiramisu"
    And my screen is a phone's
    When I go to the checkout
    And I go to the last dish of my order, the one before right below the header
    And I remove it with Enter
    Then the page has not scrolled
    And the last dish of my order has the focus in full view

  # the message stands below the name of its dish
  Scenario: The dish whose message I have read is not behind the header
    Given my cart holds a "Spaghetti Bolognese"
    And my cart also holds a "Tiramisu"
    And my cart also holds a "Tiramisu"
    And my screen is a phone's
    When only 1 "Tiramisu" is left
    And I go to the checkout
    And I read the last message right below the header with Enter
    Then the last dish of my order has the focus in full view

  Scenario: The dish before the one that is gone is not behind the header
    Given my cart holds a "Spaghetti Bolognese"
    And my cart also holds a "Tiramisu"
    And my screen is a phone's
    When "Tiramisu" sells out
    And I go to the checkout
    And I read the last message a little below the header with Enter
    Then the last dish of my order has the focus in full view

  Scenario: The heading of the emptied checkout is not behind the header
    Given my cart holds a "Tiramisu"
    And my screen is a phone's
    When "Tiramisu" sells out
    And I go to the checkout
    And I read the last message right below the header with Enter
    Then the heading of the checkout has the focus in full view

  Scenario: A dish in full view stays where it is when I have read its message
    Given my cart holds a "Spaghetti Bolognese"
    And my cart also holds a "Tiramisu"
    And my cart also holds a "Tiramisu"
    And my screen is a phone's
    When only 1 "Tiramisu" is left
    And I go to the checkout
    And I read the last message in the middle of the screen with Enter
    Then the page has not scrolled
    And the last dish of my order has the focus in full view

  Scenario: Nothing scrolls when I have read a message with the mouse
    Given my cart holds a "Spaghetti Bolognese"
    And my cart also holds a "Tiramisu"
    And my cart also holds a "Tiramisu"
    And my screen is a phone's
    When only 1 "Tiramisu" is left
    And I go to the checkout
    And I read the last message right below the header with the mouse
    Then the page has not scrolled

  # the order card is higher than the screen and goes along with the page
  Scenario: The next message of a long order is not below the screen
    Given my cart holds a "Spaghetti Bolognese"
    And my cart also holds a "Tiramisu"
    And my cart also holds a "Insalata verde"
    And my cart also holds a "Spaghetti Napoli"
    And my cart also holds a "Scampi Cocktail"
    And my cart also holds a "Mozzarella Caprese"
    And my cart also holds a "Insalata di Pollo"
    And my cart also holds a "Beilagensalat"
    And my screen is a laptop's
    When "Spaghetti Bolognese" sells out
    And "Beilagensalat" sells out
    And I go to the checkout
    And I read the first message in the middle of the screen with Enter
    Then the message about "Beilagensalat" in my order has the focus in full view

  Scenario: Removing the last dish next to the menu with the keyboard
    Given my cart holds a "Spaghetti Bolognese"
    When I open the menu
    And I remove "Spaghetti Bolognese" from the cart next to the menu with the keyboard
    Then the empty cart next to the menu has the focus

  Scenario Outline: Removing a dish in the checkout with a <pointer>
    Given my cart holds a "Spaghetti Bolognese"
    And my cart also holds a "Pizza Margherita"
    When I go to the checkout
    And I remove "Spaghetti Bolognese" from my order with a <pointer>
    Then neither the focus nor the page has moved

    Examples:
      | pointer |
      | mouse   |
      | finger  |

  Scenario: A held key removes one dish
    Given my cart holds a "Spaghetti Bolognese"
    And my cart also holds a "Pizza Margherita"
    And my cart also holds a "Tiramisu"
    When I go to the checkout
    And I remove "Spaghetti Bolognese" from my order, holding the key down
    Then my order holds 2 dishes, one of each

  Scenario: A held key counts down but does not remove the dish
    Given my cart holds a "Spaghetti Bolognese"
    And my cart also holds a "Pizza Margherita"
    When I go to the checkout
    And I make it 3 "Spaghetti Bolognese" and hold the key for fewer down
    Then my order holds 2 dishes, one of each

  Scenario: The quantity of a dish at its ends
    When I open the dish "Pizza Margherita"
    And I hold the key for more down until there are 100
    Then the button for more has the focus
    When I hold the key for fewer down until there is 1
    Then the button for fewer has the focus

  Scenario: Deleting an address with the keyboard
    Given I am a logged-in customer
    And my address book also has "Waldstr. 1" and "Seeweg 2"
    When I delete the address "Waldstr. 1" with the keyboard
    Then the address "Seeweg 2" has the focus
    When I delete the address "Seeweg 2" with the keyboard
    Then the address "Musterstraße 1" has the focus

  Scenario: Moving on while an address is still being deleted
    Given I am a logged-in customer
    And my address book also has "Waldstr. 1" and "Seeweg 2"
    When I delete the address "Waldstr. 1" with the keyboard and go on to "Neue Adresse" before the answer
    Then the button "Neue Adresse" still has the focus

  Scenario: Deleting an address with a mouse
    Given I am a logged-in customer
    And my address book also has "Waldstr. 1" and "Seeweg 2"
    When I delete the address "Waldstr. 1" with the mouse
    Then neither the focus nor the page has moved
