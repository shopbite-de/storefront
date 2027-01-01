# the ShopBite plugin takes them from 1.17.0 on
@takes-preorders
Feature: An order for another day
  A restaurant that takes orders for the next days (#694) offers the day
  first. No order moves to another day by itself: with nothing left today the
  guest is asked for the day. "In 2 days" is a day of the restaurant's calendar.

  Background:
    Given my cart holds a "Spaghetti Bolognese"

  Scenario: A guest orders on a day off for another day
    Given the restaurant takes orders up to 3 days ahead
    And the restaurant has a day off today
    When I go to the checkout
    Then I am asked for a day, and none is chosen
    When I enter my details as a guest
    Then the order button asks for a day
    When I choose the day in 2 days with the keyboard
    And I wish to get my order at "18:30"
    Then I read above the order button the day in 2 days and "18:30"
    When I place the order
    Then my order is confirmed
    And the restaurant has my order for "18:30" in 2 days
    And the page tells me the day in 2 days and "18:30"
    And my order is "Erhalten"
    When the restaurant takes my order into the kitchen
    And I load the page again
    Then my order is "Erhalten"
    And the page tells me the day in 2 days and "18:30"

  # a backend forgets a guest long before that day (Shopware: by its `context_lifetime`)
  Scenario: A guest looks at the order on a later day
    Given the restaurant takes orders up to 14 days ahead
    When I go to the checkout
    And I enter my details as a guest
    And I choose the day in 14 days with the keyboard
    And I wish to get my order at "18:30"
    And I place the order
    Then my order is confirmed
    When I do not visit the shop for more than a day
    And I open the page of my order
    Then my order is "Erhalten"
    And the page tells me the day in 14 days and "18:30"
    When I load the page again
    Then my order is "Erhalten"
    And another browser cannot open the page of my order

  Scenario: A guest logs out after ordering for another day
    Given the restaurant takes orders up to 3 days ahead
    When I go to the checkout
    And I enter my details as a guest
    And I choose the day in 2 days with the keyboard
    And I place the order
    Then my order is confirmed
    And the page does not offer to hide my order
    When I log out as a guest
    Then I can no longer open the page of my order

  # the header offers no logout to a guest the backend has forgotten
  Scenario: A guest hides the order on a shared device
    Given the restaurant takes orders up to 3 days ahead
    When I go to the checkout
    And I enter my details as a guest
    And I choose the day in 2 days with the keyboard
    And I place the order
    Then my order is confirmed
    When I do not visit the shop for more than a day
    And I open the page of my order
    Then my order is "Erhalten"
    When I hide my order on this device with the keyboard
    Then I am told that my order is no longer shown here
    And I can no longer open the page of my order

  Scenario: A guest picks up an order on another day
    Given the restaurant takes orders up to 3 days ahead
    When I go to the checkout
    And I choose "Abholung"
    Then I am asked for my wished pickup time
    When I enter my details as a guest
    And I choose the day in 1 day with the keyboard
    And I wish to get my order at "12:15"
    And I place the order
    Then my order is confirmed
    And the restaurant has my order for "12:15" in 1 day
    And the page tells me the day in 1 day and "12:15"

  Scenario: A customer reads the day in the account
    Given the restaurant takes orders up to 3 days ahead
    And I am a logged-in customer
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I choose the day in 2 days with the keyboard
    And I wish to get my order at "18:30"
    And I place the order
    Then my order is confirmed
    When the restaurant takes my order into the kitchen
    And I open my orders
    Then the list has my order as received, for the day in 2 days and "18:30"
    When I open that order
    Then my order is "Erhalten"
    And the page tells me the day in 2 days and "18:30"

  Scenario: The day stays chosen after a reload
    Given the restaurant takes orders up to 3 days ahead
    When I go to the checkout
    And I choose the day in 2 days with the keyboard
    And I wish to get my order at "18:30"
    And I reload the checkout
    Then I read above the order button the day in 2 days and "18:30"
    When I choose "Abholung"
    Then I am asked for my wished pickup time
    And I read above the order button the day in 2 days and "18:30"

  Scenario: The chosen day becomes a day off before the guest orders
    Given the restaurant takes orders up to 3 days ahead
    When I go to the checkout
    And I enter my details as a guest
    And I choose the day in 2 days with the keyboard
    And I wish to get my order at "18:30"
    And the restaurant enters a day off in 2 days
    And I place the order
    Then I am told that the restaurant is closed on that day
    And no order is placed
    And the day in 2 days is no longer offered
    When I choose the day in 1 day with the keyboard
    And I place the order
    Then my order is confirmed

  Scenario: The restaurant pauses ordering before a guest orders for another day
    Given the restaurant takes orders up to 3 days ahead
    When I go to the checkout
    And I enter my details as a guest
    And I choose the day in 2 days with the keyboard
    And the restaurant pauses ordering
    And I place the order
    Then I am told the restaurant takes no orders right now
    And no order is placed

  Scenario Outline: The restaurant takes orders for today only once I have chosen another day
    Given the restaurant takes orders up to 3 days ahead
    When I go to the checkout
    And I enter my details as a guest
    And I choose the day in 2 days with the keyboard
    And the restaurant takes orders for today only
    And I <look again>
    Then I am asked for a time of today instead of the other day
    When I wish to get my order an hour after the earliest time
    Then I read that my order is for today
    When I place the order
    Then my order is confirmed
    And the restaurant has my order for today

    Examples:
      | look again                      |
      | reload the checkout             |
      | wait for the checkout to notice |

  Scenario: The restaurant takes fewer days ahead than the one I have chosen
    Given the restaurant takes orders up to 3 days ahead
    When I go to the checkout
    And I enter my details as a guest
    And I choose the day in 2 days with the keyboard
    And the restaurant takes orders up to 1 day ahead by now
    And I place the order
    Then I am told that the day is too far ahead
    And no order is placed
    And the order button asks for a day
    When I reload the checkout
    Then I am asked for another day than the one I chose

  Scenario: Only the days ahead the restaurant takes are offered
    Given the restaurant takes orders up to 2 days ahead
    And the restaurant has a day off in 1 day
    When I go to the checkout
    Then the checkout offers today and the day in 2 days

  Scenario: A guest orders for today as before
    Given the restaurant takes orders up to 3 days ahead
    When I go to the checkout
    Then my order is for today, with a time filled in
    When I enter my details as a guest
    And I place the order
    Then my order is confirmed
    And the page tells me my wished time

  Scenario: A restaurant that takes orders for today only
    Given the restaurant is open
    When I go to the checkout
    Then the checkout offers no other day

  @memory-only
  # the quickstart opens once a day
  Scenario Outline: The choice of a day moves nothing on a <screen>
    Given the restaurant takes orders up to 3 days ahead
    And the restaurant serves lunch now and dinner later
    When I open the checkout on a <screen> with a slow connection
    Then the checkout offers "Heute Mittag" and "Heute Abend"
    And the page did not jump while it loaded
    And the choice pushed nothing down
    When I choose the day in 2 days with the keyboard
    Then the checkout offers "Mittag" and "Abend"
    And the choice of the day moved nothing

    Examples:
      | screen  |
      | phone   |
      | desktop |

  Scenario: Choosing the first day moves nothing where the restaurant opens once a day
    Given the restaurant takes orders up to 3 days ahead
    And the restaurant has a day off today
    When I open the checkout on a phone with a slow connection
    Then I am asked for a day, and none is chosen
    When I choose the day in 2 days with the keyboard
    Then the checkout offers no other opening
    And neither the choice of the day nor the time field moved

  # one opening is no choice, and an empty place for the cards of another day
  # looked like a fault (#745)
  @memory-only
  Scenario: The openings of a day appear once it is chosen
    Given the restaurant takes orders up to 3 days ahead
    And the restaurant has a day off today
    And the restaurant serves lunch now and dinner later
    When I go to the checkout
    Then I am asked for a day, and none is chosen
    And nothing stands between the day and the time
    When I choose the day in 2 days with the keyboard
    Then the checkout offers "Mittag" and "Abend"

  @memory-only
  Scenario Outline: One opening is left today and another day has two, on a <screen>
    Given the restaurant takes orders up to 3 days ahead
    And the restaurant is closed until dinner
    When I open the checkout on a <screen> with a slow connection
    Then the checkout offers no other opening
    And nothing stands between the day and the time
    And the page did not jump while it loaded
    And the choice pushed nothing down
    When I choose the day in 2 days with the keyboard
    Then the checkout offers "Vormittag" and "Abend"
    When I choose today with the keyboard
    Then the checkout offers no other opening
    And nothing stands between the day and the time
    When I enter my details as a guest
    And I place the order
    Then my order is confirmed
    And the restaurant has my order for "17:30"

    Examples:
      | screen  |
      | phone   |
      | desktop |

  @memory-only
  Scenario Outline: A day with two openings chosen before arrives on a <screen>
    Given the restaurant takes orders up to 3 days ahead
    And the restaurant is closed until dinner
    When I go to the checkout
    And I choose the day in 2 days with the keyboard
    And I open the checkout on a <screen> with a slow connection
    Then the checkout offers "Vormittag" and "Abend"
    And the page did not jump while it loaded
    And the choice pushed nothing down

    Examples:
      | screen  |
      | phone   |
      | desktop |

  @memory-only
  Scenario Outline: It gets too late for lunch with the evening chosen and nothing moves (<width> px, <days> days ahead)
    Given the restaurant takes orders up to <days> days ahead
    And the restaurant serves lunch now and dinner later
    And my screen is <width> px wide
    When I go to the checkout
    And I enter my details as a guest
    And I choose "Heute Abend" with the keyboard
    And I see where my details are asked for
    And I leave the checkout open until it is too late for lunch
    Then I read that only "Heute Abend" is still possible
    And the focus is on that line
    And my details are asked for at the same place
    When I place the order
    Then my order is confirmed
    And the restaurant has my order for "17:30"

    Examples:
      | width | days |
      | 320   | 3    |
      | 390   | 3    |
      | 1280  | 3    |
      | 390   | 0    |

  # the preselected one: the page asks for a time in the place of the cards
  @memory-only
  Scenario Outline: It gets too late for lunch before I chose a time, and nothing moves (<width> px, <days> days ahead)
    Given the restaurant takes orders up to <days> days ahead
    And the restaurant serves lunch now and dinner later
    And my screen is <width> px wide
    When I go to the checkout
    And I enter my details as a guest
    And I see where my details are asked for
    And I leave the checkout open until it is too late for lunch
    Then I am asked for a new time
    And I read that only "Heute Abend" is still possible
    And my details are asked for at the same place

    Examples:
      | width | days |
      | 320   | 3    |
      | 390   | 3    |
      | 1280  | 3    |
      | 412   | 0    |

  # the room is that of the chosen method, not of a usual lead time
  @memory-only
  Scenario Outline: The openings left for a pickup arrive on a <screen>, <days> days ahead
    Given the restaurant takes orders up to <days> days ahead
    And lunch ends too soon for a delivery, not for a pickup
    When I go to the checkout
    Then the checkout offers no other opening
    When I choose "Abholung"
    Then the checkout offers "Heute Mittag" and "Heute Abend"
    When I open the checkout on a <screen> with a slow connection
    Then the checkout offers "Heute Mittag" and "Heute Abend"
    And the page did not jump while it loaded
    And the choice pushed nothing down

    Examples:
      | screen  | days |
      | phone   | 3    |
      | desktop | 3    |
      | phone   | 0    |
