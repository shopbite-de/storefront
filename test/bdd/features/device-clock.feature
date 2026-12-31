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

  # the ShopBite plugin's side of it is not released yet
  @memory-only
  Scenario Outline: The form for a table keeps to today with a clock that is <wrong>
    Given the clock of my device is <wrong>
    And the restaurant is open
    And guests can ask for tables of 2, 4 and 4 online
    And the shop's live answers take their time
    When I open the form for a table
    And the shop's live answers arrive
    Then today is selected
    And the days never changed
    And the page came to life as the server sent it

    Examples:
      | wrong         |
      | 12 hours slow |
      | 24 hours slow |
      | 12 hours fast |
      | 24 hours fast |
      | 400 days slow |
      | 400 days fast |

  # the ShopBite plugin's side of it is not released yet
  @memory-only
  Scenario: The day I chose for a table stays with a clock that is 400 days fast
    Given the clock of my device is 400 days fast
    And the restaurant is open
    And guests can ask for tables of 2, 4 and 4 online
    And the shop's live answers take their time
    When I open the form for a table
    And I choose the day after tomorrow
    And the shop's live answers arrive
    Then the day after tomorrow is still selected

  # the ShopBite plugin's side of it is not released yet
  @memory-only
  Scenario: A later visit to the form for a table starts from the present day
    Given the restaurant is open
    And guests can ask for tables of 2, 4 and 4 online
    When I open the form for a table
    And I leave the form for the start page, and a day passes
    And I go to the form again
    Then the day selected is the new day

  # the ShopBite plugin's side of it is not released yet
  @memory-only
  Scenario: Back from another tab before the shop answers, today is still selected
    Given the clock of my device is 24 hours fast
    And the restaurant is open
    And guests can ask for tables of 2, 4 and 4 online
    And the shop's live answers take their time
    When I open the form for a table
    And I look at another tab for a moment
    Then today is selected
    And the days never changed
    When the shop's live answers arrive
    Then today is selected
    And the days never changed

  # the ShopBite plugin's side of it is not released yet
  @memory-only
  Scenario: Back from the free tables today is still selected
    Given the clock of my device is 24 hours fast
    And the restaurant is open
    And guests can ask for tables of 2, 4 and 4 online
    And the shop's live answers take their time
    When I open the form for a table
    And I look for a table and go back before the answers
    Then today is selected
    When the shop's live answers arrive
    Then today is selected

  # the ShopBite plugin's side of it is not released yet
  @memory-only
  Scenario: A day accepted with its time stays when the shop is open after all
    Given guests can ask for tables of 2, 4 and 4 online
    And the restaurant has closed for today
    And only the shop's live answers, which take their time, say that it is still open
    When I open the form for a table
    And I choose the first time of tomorrow
    And the shop's live answers arrive
    Then today can be chosen now
    And tomorrow is still selected, with its first time

  # the ShopBite plugin's side of it is not released yet
  @memory-only
  Scenario: Back to the free times after a short sleep
    Given the restaurant is open
    And guests can ask for tables of 2, 4 and 4 online
    When I open the page for a table on a phone
    And I look for a table, and only other times are free
    And I choose the first time
    And I enter my name and number
    And my device sleeps for 2 minutes
    And I go back in the browser
    Then I can choose from the free times again

  # the ShopBite plugin's side of it is not released yet
  @memory-only
  Scenario: The new day after a night without an answer of the shop
    Given the restaurant is open
    And guests can ask for tables of 2, 4 and 4 online
    And no live answer of the shop arrives
    When I open the form for a table
    And my device sleeps for 14 hours
    Then the day selected is the new day
