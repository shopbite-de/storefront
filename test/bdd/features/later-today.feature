# The memory restaurant's clock begins at 12:41. The quickstart's is Berlin's:
# at night no second opening of the day is left.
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
    Then I read below the time "Lieferung ca. 19:15 Uhr"
    When I place the order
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

  Scenario: A customer reads the same about an order for the evening in the account
    Given the restaurant serves lunch now and dinner later
    And I am a logged-in customer
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I choose "Heute Abend" with the keyboard
    And I wish to get my order at "19:15"
    And I place the order
    Then my order is confirmed
    When the restaurant takes my order into the kitchen
    And I open my orders
    Then the list says "Erhalten · Wunschlieferzeit: 19:15 Uhr" of my order
    When I open that order
    Then my order is "Erhalten"

  Scenario Outline: The evening stays chosen on the way back to the checkout
    Given the restaurant serves lunch now and dinner later
    When I go to the checkout
    And I choose "Heute Abend" with the keyboard
    And I wish to get my order at "19:15"
    And I <leave>
    Then my order is for "Heute Abend"
    And I read above the order button "Lieferung heute Abend, 19:15 Uhr"
    When I enter my details as a guest
    And I place the order
    Then my order is confirmed
    And the restaurant has my order for "19:15"
    # the next order starts with now again
    Given my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then my order is for "Heute Mittag"

    Examples:
      | leave                          |
      | reload the checkout            |
      | look at the menu and come back |

  Scenario: A time filled in for me follows the shipping method after a reload
    Given the restaurant serves lunch now and dinner later
    When I go to the checkout
    And I choose "Heute Abend" with the keyboard
    And I choose "Heute Mittag" again
    And I reload the checkout
    And I choose "Abholung"
    Then I am asked for my wished pickup time
    And the earliest time is filled in
    When I enter my details as a guest
    And I place the order
    Then my order is confirmed

  Scenario: A time I typed stays after a reload
    Given the restaurant serves lunch now and dinner later
    When I go to the checkout
    And I wish to get my order at "13:55"
    And I reload the checkout
    And I choose "Abholung"
    Then I am asked for my wished pickup time
    And I read above the order button "Abholung heute Mittag, 13:55 Uhr"

  Scenario: A time I typed stays after a reload in a restaurant with one opening
    Given the restaurant is open
    When I go to the checkout
    And I wish to get my order at "13:55"
    And I reload the checkout
    And I enter my details as a guest
    And I place the order
    Then my order is confirmed
    And the restaurant has my order for "13:55"
    # nothing of it is left for the next order
    Given my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then the earliest time is filled in

  Scenario Outline: The time of an order whose answer got lost is not left for the next one
    Given <hours>
    When I go to the checkout
    And I enter my details as a guest
    And I wish to get my order at "13:55"
    And I place the order but its answer gets lost
    Then the checkout is empty, although nobody said what became of my order
    When I add a "Spaghetti Bolognese" from the menu on the same page
    And I go on to the checkout
    Then the earliest time is filled in

    Examples:
      | hours                                            |
      | the restaurant is open                           |
      | the restaurant serves lunch now and dinner later |

  # this tab hears of the order only with the next dish
  Scenario Outline: The time of an order another tab placed is not left for the next one
    Given <hours>
    When I go to the checkout
    And I enter my details as a guest
    And I wish to get my order at "13:55"
    And I place the order in another tab
    And I add a "Spaghetti Napoli" from the menu on the same page
    And I go on to the checkout
    Then the earliest time is filled in

    Examples:
      | hours                                            |
      | the restaurant is open                           |
      | the restaurant serves lunch now and dinner later |

  Scenario: The time stays when another dish joins the cart
    Given the restaurant is open
    When I go to the checkout
    And I wish to get my order at "13:55"
    And I add a "Spaghetti Napoli" from the menu on the same page
    And I go on to the checkout
    And I enter my details as a guest
    And I place the order
    Then my order is confirmed
    And the restaurant has my order for "13:55"

  Scenario: A time outside the opening is not replaced without a word
    Given the restaurant serves lunch now and dinner later
    When I go to the checkout
    And I wish to get my order at "16:00"
    And I choose "Abholung"
    Then I am asked for my wished pickup time
    And I read above the order button "Noch keine gültige Zeit gewählt"

  Scenario Outline: A time I typed stays when it is no longer possible
    Given the restaurant serves lunch now and dinner later
    And my screen is <width> px wide
    When I go to the checkout
    And I choose "Abholung"
    And I type the earliest time
    And I see where my details are asked for
    And <what happens>
    Then my time still stands there, and I read that it is too early
    And the sign of the reason stands beside its first line
    And my details are asked for at the same place

    Examples:
      | width | what happens              |
      | 320   | I choose "Lieferung"      |
      | 375   | I choose "Lieferung"      |
      | 412   | I choose "Lieferung"      |
      | 320   | a quarter of an hour passes |
      | 375   | a quarter of an hour passes |
      | 412   | a quarter of an hour passes |

  Scenario: A time I typed is possible again with the method I had
    Given the restaurant serves lunch now and dinner later
    When I go to the checkout
    And I choose "Abholung"
    And I type the earliest time
    And I choose "Lieferung"
    Then my time still stands there, and I read that it is too early
    When I choose "Abholung"
    Then my time still stands there, and it is possible

  Scenario: A wrong time in a restaurant with one opening does not read as closed
    Given the restaurant is open
    When I go to the checkout
    And I enter my details as a guest
    And I wish to get my order at "23:00"
    Then the order button asks for a time
    When I choose "Abholung"
    Then I am asked for my wished pickup time
    And the order button asks for a time

  Scenario Outline: The evening chosen before arrives on a <screen>
    Given the restaurant serves lunch now and dinner later
    When I go to the checkout
    And I choose "Heute Abend" with the keyboard
    And I open the checkout on a <screen> with a slow connection
    Then my order is for "Heute Abend"
    And the page did not jump while it loaded
    And the choice pushed nothing down

    Examples:
      | screen  |
      | phone   |
      | desktop |

  Scenario Outline: A guest comes back to the checkout and orders at once
    Given <hours>
    When I go to the checkout
    And I enter my details as a guest
    And I come back after a quarter of an hour and place the order
    Then I am told that the time is no longer possible
    And I am told the earliest time, and it is the one shown
    And no order is placed
    When I place the order
    Then my order is confirmed

    Examples:
      | hours                                         |
      | the restaurant is open                        |
      | the restaurant serves lunch now and dinner later |

  Scenario: A guest orders while a change to pickup is still being saved
    Given the restaurant serves lunch now and dinner later
    When I go to the checkout
    And I enter my details as a guest
    And I choose pickup and place the order before that is saved
    Then my order is confirmed
    And the page tells me my wished pickup time

  Scenario: A guest changes the time right after pressing the button
    Given the restaurant serves lunch now and dinner later
    When I go to the checkout
    And I enter my details as a guest
    And I place the order and change the time to "13:55" at once
    Then I am told that the time has changed
    And no order is placed
    When I place the order
    Then my order is confirmed
    And the restaurant has my order for "13:55"

  Scenario: A guest orders at noon for now
    Given the restaurant serves lunch now and dinner later
    When I go to the checkout
    Then I read below the time "Lieferzeit ca. 30 Minuten"
    When I enter my details as a guest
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

  Scenario: A restaurant with one opening closes and opens again while the checkout is open
    Given the restaurant is open
    When I go to the checkout
    And I enter my details as a guest
    And I leave the checkout open until the day after
    Then I am asked for a new time
    And no order is placed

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
    And I read below the time "Lieferzeit ca. 30 Minuten"

  Scenario: A guest orders before the only opening of the day
    Given the restaurant opens only for dinner today
    When I go to the checkout
    Then the checkout offers no other opening
    And I read below the time "Lieferung ca. 17:30 Uhr"
    When I enter my details as a guest
    And I place the order
    Then my order is confirmed
    And the restaurant has my order for "17:30"

  Scenario Outline: The line below the time changes and nothing moves
    Given the restaurant opens only for dinner today
    And my screen is <width> px wide
    When I go to the checkout
    And I see where my details are asked for
    And I choose "Abholung"
    Then I read below the time "Abholbereit ca. 17:30 Uhr"
    And my details are asked for at the same place
    When I wish to get my order at "19:15"
    Then I read below the time "Abholbereit ca. 19:15 Uhr"
    And my details are asked for at the same place
    When I choose "Lieferung"
    Then I read below the time "Lieferung ca. 19:15 Uhr"
    And my details are asked for at the same place

    Examples: narrow, where one method's line is longer, and a usual phone
      | width |
      | 320   |
      | 363   |
      | 390   |

  Scenario Outline: Another opening is chosen and nothing moves
    Given the restaurant opens this afternoon and for dinner
    And my screen is <width> px wide
    When I go to the checkout
    Then the checkout offers "Heute Nachmittag" and "Heute Abend"
    When I see where my details are asked for
    And I choose "Heute Abend" with the keyboard
    Then I read below the time "Lieferung ca. 17:30 Uhr"
    And my details are asked for at the same place
    When I choose "Heute Nachmittag" again
    Then I read below the time "Lieferung ca. 14:00 Uhr"
    And my details are asked for at the same place

    Examples:
      | width |
      | 320   |
      | 363   |
      | 390   |

  Scenario Outline: The evening is chosen at lunch and nothing moves
    Given the restaurant serves lunch now and dinner later
    And my screen is <width> px wide
    When I go to the checkout
    And I see where my details are asked for
    And I choose "Heute Abend" with the keyboard
    Then my details are asked for at the same place
    When I choose "Heute Mittag" again
    Then my details are asked for at the same place

    Examples:
      | width |
      | 320   |
      | 375   |
      | 412   |

  Scenario Outline: A restaurant that opens within the hour names the time
    Given the restaurant opens within the hour and again for dinner
    And my screen is <width> px wide
    When I go to the checkout
    Then I am told that I order now for after the opening
    And I read below the time "Lieferung ca. 13:\d\d Uhr"
    When I see where my details are asked for
    And I choose "Abholung"
    Then I read below the time "Abholbereit ca. 13:\d\d Uhr"
    And my details are asked for at the same place
    When I choose "Heute Abend" with the keyboard
    Then I read below the time "Abholbereit ca. 17:30 Uhr"
    And my details are asked for at the same place
    When I choose "Lieferung"
    Then I read below the time "Lieferung ca. 17:30 Uhr"
    And my details are asked for at the same place

    Examples:
      | width |
      | 320   |
      | 375   |
      | 412   |

  Scenario Outline: The restaurant opens while the checkout is open
    Given the restaurant opens within the hour and again for dinner
    And my screen is <width> px wide
    When I go to the checkout
    Then I am told that I order now for after the opening
    When I see where my details are asked for
    And I leave the checkout open until the restaurant has opened
    Then I read below the time "Lieferzeit ca. 30 Minuten"
    And I am told that the restaurant is open now
    And my details are asked for at the same place

    Examples:
      | width |
      | 320   |
      | 375   |
      | 412   |
      | 1350  |

  Scenario Outline: The kitchen has not started with an order before the opening
    Given the restaurant opens within the hour and again for dinner
    And my screen is a phone's
    When I go to the checkout
    And I enter my details as a guest
    And I place the order
    Then my order is confirmed
    When I keep the <page> page open
    Then my order is "Erhalten"
    When the restaurant takes my order into the kitchen
    And half a minute passes
    Then my order is "Erhalten"
    And the page does not say that the kitchen has started
    When the restaurant opens
    Then my order is "In der Küche"
    And I was told so once, and nothing moved

    Examples:
      | page         |
      | confirmation |
      | order        |

  Scenario: The kitchen has not started with a pickup before the opening
    Given the restaurant opens within the hour and again for dinner
    When I go to the checkout
    And I choose "Abholung"
    And I enter my details as a guest
    And I place the order
    Then my order is confirmed
    When the restaurant takes my order into the kitchen
    And I keep the confirmation page open
    Then my order is "Erhalten"
    And the page does not say that the kitchen has started

  Scenario Outline: The start page names no minutes while closed
    Given the restaurant opens within the hour and again for dinner
    And my screen is <width> px wide
    Then the start page promises nothing before it knows the hours
    When I open the start page
    Then the start page says "Geschlossen, öffnet 13:00 Uhr" and names no minutes
    And its facts stand where the server put them
    When I stay on the start page until the restaurant opens
    Then the start page says "Jetzt geöffnet bis 14:30" and in how many minutes it delivers
    And nothing on the start page has moved

    Examples:
      | width |
      | 320   |
      | 375   |
      | 412   |

  Scenario: The only opening begins while the checkout is open
    Given the restaurant opens only for dinner today
    And my screen is a phone's
    When I go to the checkout
    Then I read below the time "Lieferung ca. 17:30 Uhr"
    When I see where my details are asked for
    And I leave the checkout open until dinner has begun
    Then I read below the time "Lieferzeit ca. 30 Minuten"
    And my details are asked for at the same place

  Scenario: A customer reads the state of an order for now in the account
    Given the restaurant is open
    And I am a logged-in customer
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I place the order
    Then my order is confirmed
    When the restaurant takes my order into the kitchen
    And I open my orders
    Then the list says "In Bearbeitung" of my order
