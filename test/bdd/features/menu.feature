Feature: Menu
  A guest browses the restaurant's menu by section, searches and filters it,
  and puts dishes together the way they want them.

  Background:
    Given the restaurant is open

  Scenario: The menu lists its sections
    When I open the menu
    Then I see the menu sections
      | Vorspeisen      |
      | Salate          |
      | Pizza           |
      | Nudeln          |
      | Fleischgerichte |
      | Fisch           |
      | Nachtisch       |
      | Getränke        |

  Scenario: A section lists its dishes with prices
    When I open the menu section "Pizza"
    Then the section says it has 14 dishes
    And I see the dish "Pizza Margherita" from "7,00 €"
    And I see the dish "Pizza Salami" from "8,00 €"

  Scenario: Searching the menu finds dishes by name
    When I search the menu for "Bolognese"
    Then I see exactly these dishes
      | Gnocchi Bolognese     |
      | Spaghetti Bolognese   |
      | Tagliatelle Bolognese |

  Scenario: Filtering a section shows only vegetarian dishes
    When I open the menu section "Pizza"
    And I filter the dishes by "Vegetarisch"
    Then I see exactly these dishes
      | Pizza Funghi            |
      | Pizza Margherita        |
      | Pizza Quattro Formaggi  |
      | Pizza Vegetaria         |

  Scenario: Sorting a section by price puts the cheapest dish first
    When I open the menu section "Nudeln"
    And I sort the dishes by "Preis aufsteigend"
    Then the first dish is "Spaghetti Napoli"

  Scenario: A dish with an extra goes into the cart
    When I add a "Pizza Margherita" with "Extra Salami" to the cart
    Then my cart holds 1 "Pizza Margherita +Extra Salami"
    And my cart total is "8,50 €"

  Scenario: A dish without an ingredient goes into the cart
    When I add a "Pizza Margherita" without "Käse" to the cart
    Then my cart holds 1 "Pizza Margherita -Käse"
    And my cart total is "7,00 €"

  Scenario: A larger size costs more
    When I add a "Pizza Margherita" in size "Groß 40 cm" to the cart
    Then my cart holds 1 "Pizza Margherita"
    And my cart total is "10,00 €"

  # needs a ShopBite plugin that names the main variant (newer than 1.12.0)
  @names-main-variant
  Scenario: A dish without a main variant starts with its first options
    When I open the dish "Bistecca al Gorgonzola"
    Then the dish sheet starts with these choices
      | Pommes frites |
      | Medium        |
    And the dish sheet's price is "26,00 €"

  Scenario: A dish with a main variant starts with it
    Given the main variant of "Pizza Margherita" is "Groß 40 cm"
    When I open the dish "Pizza Margherita"
    Then the dish sheet starts with these choices
      | Groß 40 cm |
    And the dish sheet's price is "10,00 €"
    When I add a "Pizza Margherita" to the cart
    Then my cart total is "10,00 €"

  Scenario: A main variant at the price of the others
    Given the main variant of "Schnitzel Wiener Art" is "Reis"
    When I open the dish "Schnitzel Wiener Art"
    Then the dish sheet starts with these choices
      | Reis |
    And the dish sheet's price is "12,50 €"

  # The links of search engines and shared messages (?produkt=<number>)
  Scenario Outline: A dish link opens the dish on a page that fits the server's
    When I open the link of "Pizza Margherita" on a <screen>
    Then the dish sheet shows "Pizza Margherita"
    And the page came to life as the server sent it
    And search engines read the same as on the plain menu page
    When I close the dish sheet
    Then the address is the plain menu page's

    Examples:
      | screen  |
      | desktop |
      | phone   |

  # a variant is not in the list: the browser asks for it
  Scenario Outline: A link to a size of a dish opens it on a page that fits the server's
    When I open the link of "Pizza Margherita" in size "Groß 40 cm" on a <screen>
    Then the dish sheet shows "Pizza Margherita"
    And the page came to life as the server sent it

    Examples:
      | screen  |
      | desktop |
      | phone   |

  Scenario Outline: A link of a dish the menu does not have opens the plain menu
    When I open the link of a dish the menu does not have on a <screen>
    Then no dish sheet is open
    And the page came to life as the server sent it

    Examples:
      | screen  |
      | desktop |
      | phone   |

  # the quickstart's Shopware sells nothing out
  @memory-only
  Scenario Outline: The link of a sold-out dish opens it on a page that fits the server's
    Given "Pizza Margherita" is sold out
    When I open the link of "Pizza Margherita" on a <screen>
    Then the dish sheet shows "Pizza Margherita"
    And the dish sheet says that it is sold out
    And the page came to life as the server sent it

    Examples:
      | screen  |
      | desktop |
      | phone   |

  Scenario: A dish without choices goes straight from the menu into the cart
    When I add "Spaghetti Bolognese" from the menu section "Nudeln"
    Then my cart holds 1 "Spaghetti Bolognese"
    And my cart total is "9,00 €"
