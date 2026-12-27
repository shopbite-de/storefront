Feature: Searching the menu
  Whichever way guests reach the results of a search, "nothing found" is
  only said when nothing was found, and the restaurant's statistics hold
  each search once, with the number of dishes the guest saw.

  The terms find the same dishes on both backends. Shopware also finds
  words that are close to a term ("Sushi" finds "Schinken"), and nothing on
  the menu is close to "Currywurst". The dishes with "Gorgonzola" differ in
  price, so sorting them has one right answer.

  Background:
    Given the restaurant is open

  Scenario: From the menu page
    When I open the menu
    And I search for "Bolognese"
    Then the search says it found 3 dishes for "Bolognese"
    And these searches were reported
      | Bolognese | 3 |

  Scenario: From the menu page, the answer takes a while
    Given a search takes a while
    When I open the menu
    And I search for "Bolognese"
    Then the page says that it is searching
    And these searches were reported
      |  |
    When the search is answered
    Then the search says it found 3 dishes for "Bolognese"
    And these searches were reported
      | Bolognese | 3 |

  Scenario: A link to the results
    When I open the link to the search for "Bolognese"
    Then the search says it found 3 dishes for "Bolognese"
    And these searches were reported
      | Bolognese | 3 |

  Scenario: Nothing found
    When I open the menu
    And I search for "Currywurst"
    Then the search says it found 0 dishes for "Currywurst"
    And these searches were reported
      | Currywurst | 0 |

  # The quickstart's extras are products without a menu section; the memory
  # menu has none as products, so only the Shopware run fails without the rule.
  Scenario: Extras are found with their dish, not on their own
    When I open the link to the search for "Extra"
    Then the search says it found 0 dishes for "Extra"
    When I search for "Salami"
    Then the search says it found 1 dish for "Salami"
    And these searches were reported
      | Extra  | 0 |
      | Salami | 1 |
    When I add a "Pizza Salami" with "Extra Salami" to the cart
    Then my cart holds 1 "Pizza Salami +Extra Salami"

  Scenario: Another search on the results page
    When I open the link to the search for "Currywurst"
    And I search for "Bolognese"
    Then the search says it found 3 dishes for "Bolognese"
    And these searches were reported
      | Currywurst | 0 |
      | Bolognese  | 3 |

  Scenario: Another search on the results page, the answer takes a while
    Given a search takes a while
    When I open the link to the search for "Bolognese"
    And I search for "Currywurst"
    Then the page says that it is searching
    When the search is answered
    Then the search says it found 0 dishes for "Currywurst"
    And these searches were reported
      | Bolognese  | 3 |
      | Currywurst | 0 |

  Scenario: Another search before the first one is answered
    Given a search takes a while
    When I open the menu
    And I search for "Bolognese"
    And I search for "Margherita"
    Then the page says that it is searching
    When the search is answered
    Then the search says it found 1 dish for "Margherita"
    And these searches were reported
      | Margherita | 1 |

  Scenario: Back to the search before
    When I open the link to the search for "Bolognese"
    And I search for "Margherita"
    Then the search says it found 1 dish for "Margherita"
    When I go back
    Then the search says it found 3 dishes for "Bolognese"
    And these searches were reported
      | Bolognese  | 3 |
      | Margherita | 1 |
      | Bolognese  | 3 |

  Scenario: Back to the results from another page
    When I open the menu
    And I search for "Bolognese"
    Then the search says it found 3 dishes for "Bolognese"
    When I open my wishlist from the results
    And I go back
    Then the search says it found 3 dishes for "Bolognese"
    And these searches were reported
      | Bolognese | 3 |
      | Bolognese | 3 |

  Scenario: Sorting the results is no other search
    When I open the link to the search for "Gorgonzola"
    And I sort the dishes by "Preis aufsteigend"
    Then the first dish is "Spaghetti Gorgonzola"
    And these searches were reported
      | Gorgonzola | 2 |

  Scenario: A sorting that fails keeps the results
    When I open the link to the search for "Gorgonzola"
    And the connection breaks
    And I sort the dishes by "Preis aufsteigend"
    Then the search says it found 2 dishes for "Gorgonzola"
    And the first dish is "Bistecca al Gorgonzola"
    And the results are sorted by "Beste Ergebnisse"
    And these searches were reported
      | Gorgonzola | 2 |
    When the connection is back
    And I sort the dishes by "Preis aufsteigend"
    Then the first dish is "Spaghetti Gorgonzola"
    And the results are sorted by "Preis aufsteigend"

  Scenario: Sorting while another search is on its way, which fails
    Given a search takes a while
    When I open the link to the search for "Bolognese"
    And I search for "Margherita"
    Then the page says that it is searching
    When the connection breaks
    And I sort the dishes by "Preis aufsteigend"
    Then the page says that the search failed
    And these searches were reported
      | Bolognese | 3 |

  Scenario: From the menu page, the search fails
    When I open the menu
    And the connection breaks
    And I search for "Bolognese"
    Then the page says that the search failed
    And these searches were reported
      |  |
    When the connection is back
    And I try the search again with the keyboard
    Then the search says it found 3 dishes for "Bolognese"
    And the search result has the focus
    And these searches were reported
      | Bolognese | 3 |

  Scenario: The same search again after it failed
    When I open the link to the search for "Bolognese"
    And the connection breaks
    And I search for "Margherita"
    Then the page says that the search failed
    When the connection is back
    And I search for "Margherita"
    Then the search says it found 1 dish for "Margherita"
    And these searches were reported
      | Bolognese  | 3 |
      | Margherita | 1 |

  Scenario: Another search on the results page fails
    When I open the link to the search for "Bolognese"
    And the connection breaks
    And I search for "Margherita"
    Then the page says that the search failed
    And these searches were reported
      | Bolognese | 3 |
    When the connection is back
    And I search for "Carbonara"
    Then the search says it found 1 dish for "Carbonara"
    And these searches were reported
      | Bolognese | 3 |
      | Carbonara | 1 |

  # what the server sends, so the same as with JavaScript switched off
  Scenario Outline: A search sent before the scripts of <page> have loaded
    When I search for "Bolognese" on "<page>" before the scripts have loaded
    Then the search says it found 3 dishes for "Bolognese"
    When the scripts have loaded
    Then the search says it found 3 dishes for "Bolognese"
    And the search field says "Bolognese"
    And these searches were reported
      | Bolognese | 3 |

    Examples:
      | page                |
      | /Speisekarte/Pizza/ |
      | /suche              |
      | /suche?q=Currywurst |

  Scenario Outline: Text typed before the scripts of <page> have loaded
    When I type "Bolognese" into the search field of "<page>" before the scripts have loaded
    And I watch whether the page jumps
    And the scripts have loaded
    Then the search field says "Bolognese"
    And the page came to life as the server sent it
    And the page has not jumped
    When I send the search
    Then the search says it found 3 dishes for "Bolognese"
    And the search field says "Bolognese"

    Examples:
      | page                |
      | /Speisekarte/Pizza/ |
      | /suche              |
      | /suche?q=Currywurst |

  # the sorting and "Filter": at 390 px one row had room for them only in the
  # narrower font of the system; at 1024 px, with three columns, the one of the
  # dishes is as narrow as a phone, and a single row would cut the sorting off
  Scenario Outline: On a screen <width> px wide a menu section stays in place while it gets ready
    Given my screen is <width> px wide
    And the fonts take a while
    When I type "Bolognese" into the search field of "/Speisekarte/Pizza/" before the scripts have loaded
    And I watch whether the page jumps
    And the fonts have loaded
    And the scripts have loaded
    Then the search field says "Bolognese"
    And the page has not jumped
    And the sorting has room for its names

    Examples:
      | width |
      | 390   |
      | 1024  |
      | 1350  |

  Scenario: The term of the address cleared before the scripts have loaded
    When I type "" into the search field of "/suche?q=Bolognese" before the scripts have loaded
    And the scripts have loaded
    Then the search field says ""
    And the search says it found 3 dishes for "Bolognese"

  # the browser would put the text of before into the field of the page
  Scenario Outline: Back to <page> after a search sent before the scripts have loaded
    When I search for "Margherita" on "<page>" before the scripts have loaded
    And the scripts have loaded
    Then the search says it found 1 dish for "Margherita"
    When I go back
    And the scripts have loaded
    Then the search field says "<term>"

    Examples:
      | page                | term      |
      | /Speisekarte/Pizza/ |           |
      | /suche?q=Bolognese  | Bolognese |

  Scenario Outline: The address <address> of an older version
    When I open the address "<address>"
    Then the search says it found 3 dishes for "Bolognese"
    And the search field says "Bolognese"
    And these searches were reported
      | Bolognese | 3 |

    Examples:
      | address                              |
      | /suche?search=Bolognese              |
      | /Speisekarte/Pizza/?search=Bolognese |

  # the suggestions are a setting of the shop, which only this run has
  @memory-only
  Scenario: Suggestions when nothing was found
    When I open the menu
    And I search for "Currywurst"
    Then the search says it found 0 dishes for "Currywurst"
    And the page suggests "Tiramisu"

  @memory-only
  Scenario: Suggestions after a link to a search that finds nothing
    When I open the link to the search for "Currywurst"
    Then the search says it found 0 dishes for "Currywurst"
    And the page suggests "Tiramisu"

  # the server sends them too, or they would be painted late
  @memory-only
  Scenario: Suggestions before the scripts have loaded
    When I search for "Currywurst" on "/suche" before the scripts have loaded
    Then the search says it found 0 dishes for "Currywurst"
    And the page suggests "Tiramisu"
    When the scripts have loaded
    Then the page suggests "Tiramisu"

  @memory-only
  Scenario: Suggestions for a text typed before the scripts have loaded
    When I type "Currywurst" into the search field of "/Speisekarte/Pizza/" before the scripts have loaded
    And the scripts have loaded
    And I send the search
    Then the search says it found 0 dishes for "Currywurst"
    And the page suggests "Tiramisu"

  @memory-only
  Scenario: Suggestions that never come hold nothing up
    Given the suggestions never come
    When I open the link to the search for "Currywurst" and get the page within 3 seconds
    Then the search says it found 0 dishes for "Currywurst"
    And the page suggests nothing
    When I search for "Bolognese"
    Then the search says it found 3 dishes for "Bolognese"
    And these searches were reported
      | Currywurst | 0 |
      | Bolognese  | 3 |

  @memory-only
  Scenario: Suggestions that come late follow
    Given the suggestions never come
    When I open the link to the search for "Currywurst" and get the page within 3 seconds
    Then the page suggests nothing
    When the suggestions come after all
    Then the page suggests "Tiramisu"

  @memory-only
  Scenario: Suggestions that fail
    Given the suggestions fail
    When I open the link to the search for "Currywurst" and get the page within 3 seconds
    Then the search says it found 0 dishes for "Currywurst"
    And the page suggests nothing
    When I search for "Bolognese"
    Then the search says it found 3 dishes for "Bolognese"

  Scenario: Back from an old address inside the shop
    When I open the link to the search for "Bolognese"
    And I search for "Margherita"
    Then the search says it found 1 dish for "Margherita"
    When I follow a link in the shop to "/Speisekarte/Pizza/?search=Carbonara"
    Then the search says it found 1 dish for "Carbonara"
    When I go back
    Then the search says it found 1 dish for "Margherita"
    And the search field says "Margherita"

  Scenario: From a menu section to the results, nothing jumps
    Given a search takes a while
    And my screen is a phone's
    When I open the address "/Speisekarte/Pizza/"
    And I watch whether the page jumps
    And I search for "Bolognese"
    Then the page says that it is searching
    When the search is answered
    Then the search says it found 3 dishes for "Bolognese"
    And the page has not jumped

  Scenario Outline: From <before> to <after> on the results page, nothing jumps
    Given a search takes a while
    And my screen is a phone's
    When I open the link to the search for "<before>"
    And I watch whether the page jumps
    And I search for "<after>"
    Then the page says that it is searching
    When the search is answered
    Then the search says it found <dishes> for "<after>"
    And the page has not jumped

    Examples:
      | before     | after      | dishes   |
      | Bolognese  | Margherita | 1 dish   |
      | Bolognese  | Currywurst | 0 dishes |
      | Currywurst | Bolognese  | 3 dishes |

  Scenario: Back and forward between two searches
    When I open the link to the search for "Bolognese"
    And I search for "Margherita"
    Then the search says it found 1 dish for "Margherita"
    When I go back
    Then the search says it found 3 dishes for "Bolognese"
    And the search field says "Bolognese"
    And the title of the page is "Suche"
    When I go forward
    Then the search says it found 1 dish for "Margherita"
    And the search field says "Margherita"
    And the title of the page is "Suche"

  Scenario: Back and forward between the menu and the results
    When I open the menu section "Pizza"
    And I search for "Bolognese"
    Then the search says it found 3 dishes for "Bolognese"
    And the search field says "Bolognese"
    When I go back
    Then the title of the page is "Pizza"
    When I go forward
    Then the search says it found 3 dishes for "Bolognese"
    And the search field says "Bolognese"
    And the title of the page is "Suche"

  Scenario: Back while a search is on its way
    Given a search takes a while
    When I open the link to the search for "Bolognese"
    And I search for "Margherita"
    Then the page says that it is searching
    When I go back
    Then the search field says "Bolognese"
    When the search is answered
    Then the search says it found 3 dishes for "Bolognese"
    And the search field says "Bolognese"
    And these searches were reported
      | Bolognese | 3 |

  Scenario: Back from a search that failed
    When I open the link to the search for "Bolognese"
    And the connection breaks
    And I search for "Margherita"
    Then the page says that the search failed
    And the search field says "Margherita"
    When the connection is back
    And I go back
    Then the search says it found 3 dishes for "Bolognese"
    And the search field says "Bolognese"

  Scenario: Back to the search page without a term
    When I open the address "/suche"
    And I search for "Bolognese"
    Then the search says it found 3 dishes for "Bolognese"
    When I go back
    Then the search field says ""
    And these searches were reported
      | Bolognese | 3 |

  # the server cannot reach a Shopware that this scenario would have to stop
  @memory-only
  Scenario: A link to the results, the search fails
    Given the backend answers no search
    When I open the link to the search for "Bolognese"
    Then the page says that the search failed
    And these searches were reported
      |  |
