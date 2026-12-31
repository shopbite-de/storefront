Feature: A device with a wrong clock
  The restaurant's time decides what a guest can order, not the clock of the
  guest's device (#682): one that is wrong orders like any other.

  Scenario Outline: A guest orders with a clock that is <wrong>
    Given the clock of my device is <wrong>
    And the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then the header says that the restaurant is open
    And the earliest wished time is 30 minutes from now
    And the page came to life as the server sent it
    When I enter my details as a guest
    And I place the order
    Then my order is confirmed
    And the confirmation shows my wished time

    Examples:
      | wrong           |
      | 10 minutes slow |
      | 10 minutes fast |
      | 3 hours slow    |
      | 3 hours fast    |
      | 12 hours fast   |

  # by this clock the order is long done (#685)
  Scenario: I follow my order with a clock that is 12 hours fast
    Given the clock of my device is 12 hours fast
    And the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I place the order
    Then my order is confirmed
    When the restaurant takes my order into the kitchen
    And half a minute passes
    Then my order is "In der Küche"

  # at Berlin's night the quickstart has no second opening left
  @memory-only
  Scenario Outline: The checkout stands still with a clock that is <wrong>
    Given the clock of my device is <wrong>
    And the restaurant serves lunch now and dinner later
    And my cart holds a "Spaghetti Bolognese"
    When I open the checkout on a phone with a slow connection
    Then my order is for "Heute Mittag"
    And the page did not jump while it loaded
    And the choice pushed nothing down
    And the page came to life as the server sent it

    Examples:
      | wrong         |
      | 3 hours slow  |
      | 12 hours fast |

  # at Berlin's night the quickstart has no second opening left
  @memory-only
  Scenario Outline: The evening stays chosen with a clock that is <wrong>
    Given the clock of my device is <wrong>
    And the restaurant serves lunch now and dinner later
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then my order is for "Heute Mittag"
    When I choose "Heute Abend" with the keyboard
    And I wish to get my order at "19:15"
    And I reload the checkout
    Then my order is for "Heute Abend"
    And I read above the order button "Lieferung heute Abend, 19:15 Uhr"
    When I enter my details as a guest
    And I place the order
    Then my order is confirmed
    And the restaurant has my order for "19:15"

    Examples:
      | wrong         |
      | 3 hours slow  |
      | 12 hours fast |

  # more than a year, so that it is another one on every day (#724)
  Scenario Outline: The footer shows the restaurant's year with a clock that is <wrong>
    Given the clock of my device is <wrong>
    And the restaurant is open
    When I open the start page
    Then the footer shows the year at the restaurant
    And the page came to life as the server sent it

    Examples:
      | wrong         |
      | 400 days slow |
      | 400 days fast |
