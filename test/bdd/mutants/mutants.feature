# Mutants of the scenarios in test/bdd/features. Each one is steps that
# pass (a prefix of a real scenario, or steps it uses) followed by ONE last
# step that is false there: a changed expectation, or the assertion of the
# opposite outcome. `@fail` makes a failing mutant pass, and the reporter
# test/bdd/mutants/lastStepReporter.ts fails the run unless every mutant
# ran all its other steps and failed at its last one. So each assertion of
# the suite is shown to be able to fail, for its own reason.
#
#   SHOPBITE_TEST_SEAMS=1 pnpm build && pnpm test:bdd:mutants   (memory)
#
# CI runs it nightly (bdd-mutants.yaml); run it by hand when steps change.
# A new assertion step gets a mutant here.
Feature: Mutants of the behaviour scenarios

  # --- menu.feature

  @fail
  Scenario: M01 a section the menu does not have
    Given the restaurant is open
    When I open the menu
    Then I see the menu sections
      | Vorspeisen |
      | Burger     |

  @fail
  Scenario: M02 one dish fewer in the section
    Given the restaurant is open
    When I open the menu section "Pizza"
    Then the section says it has 13 dishes

  @fail
  Scenario: M03 another price
    Given the restaurant is open
    When I open the menu section "Pizza"
    Then I see the dish "Pizza Margherita" from "8,00 €"

  @fail
  Scenario: M04 a search result left out
    Given the restaurant is open
    When I search the menu for "Bolognese"
    Then I see exactly these dishes
      | Gnocchi Bolognese   |
      | Spaghetti Bolognese |

  @fail
  Scenario: M05 the vegetarian dishes without the filter
    Given the restaurant is open
    When I open the menu section "Pizza"
    Then I see exactly these dishes
      | Pizza Funghi           |
      | Pizza Margherita       |
      | Pizza Quattro Formaggi |
      | Pizza Vegetaria        |

  @fail
  Scenario: M06 the cheapest dish without sorting
    Given the restaurant is open
    When I open the menu section "Nudeln"
    Then the first dish is "Spaghetti Napoli"

  @fail
  Scenario: M07 the extra that was not chosen
    Given the restaurant is open
    When I add a "Pizza Margherita" to the cart
    Then my cart holds 1 "Pizza Margherita +Extra Salami"

  @fail
  Scenario: M08 the ingredient that was not removed
    Given the restaurant is open
    When I add a "Pizza Margherita" to the cart
    Then my cart holds 1 "Pizza Margherita -Käse"

  @fail
  Scenario: M09 the larger size's price for the normal size
    Given the restaurant is open
    When I add a "Pizza Margherita" to the cart
    Then my cart total is "10,00 €"

  @fail
  Scenario: M10 another total
    Given the restaurant is open
    When I add "Spaghetti Bolognese" from the menu section "Nudeln"
    Then my cart total is "8,00 €"

  @fail
  Scenario: M43 a side dish the sheet does not start with
    Given the restaurant is open
    When I open the dish "Bistecca al Gorgonzola"
    Then the dish sheet starts with these choices
      | Reis   |
      | Medium |

  @fail
  Scenario: M44 the main variant's price without a main variant
    Given the restaurant is open
    When I open the dish "Pizza Margherita"
    Then the dish sheet's price is "10,00 €"

  # --- cart.feature

  @fail
  Scenario: M11 two without adding one more
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    Then my cart holds 2 "Spaghetti Bolognese"

  @fail
  Scenario: M12 empty without removing
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    Then my cart is empty

  @fail
  Scenario: M13 pickup chosen for a new guest
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then "Abholung" is chosen

  @fail
  Scenario: M14 a pickup time while delivery is chosen
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then I am asked for my wished pickup time

  @fail
  Scenario: M15 a delivery time while pickup is chosen
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I choose "Abholung"
    Then I am asked for my wished delivery time

  @fail
  Scenario: M16 the pickup lead time for delivery
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then the earliest wished time is 15 minutes from now

  # --- ordering.feature

  @fail
  Scenario: M17 an order confirmed before it is placed
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    Then my order is confirmed

  @fail
  Scenario: M18 a wished time the order does not have
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I place the order
    Then my order is confirmed
    And the confirmation shows the wished time "03:00"

  @fail
  Scenario: M19 a dish the order does not have
    Given the restaurant is open
    And my cart holds a "Pizza Margherita" with "Extra Salami"
    When I go to the checkout
    And I choose "Abholung"
    And I enter my details as a guest
    And I place the order
    Then my order is confirmed
    And the confirmation lists "Pizza Margherita"

  @fail
  Scenario: M20 no order although it was placed
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I place the order
    Then no order is placed

  @fail
  Scenario: M21 "opens tomorrow" while open
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    Then the restaurant shows it opens again tomorrow

  @fail
  Scenario: M22 "closed" while open
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    Then I am told the restaurant is closed now

  @fail
  Scenario: M23 no order button while open
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    Then I cannot place the order

  @fail
  Scenario: M24 no adding while taking orders
    Given the restaurant is open
    When I open the menu section "Nudeln"
    Then I cannot add "Spaghetti Bolognese" to my cart

  @fail
  Scenario: M25 "no orders" on a dish while taking orders
    Given the restaurant is open
    When I open the menu section "Nudeln"
    Then the dish "Spaghetti Bolognese" says the restaurant takes no orders right now

  @fail
  Scenario: M26 "no orders" while taking orders
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I place the order
    Then I am told the restaurant takes no orders right now

  # --- account.feature

  @fail
  Scenario: M27 logged in without logging in
    Given I have an account
    Then I am logged in

  @fail
  Scenario: M28 logged out after logging in
    Given I have an account
    When I log in
    Then I am logged out

  @fail
  Scenario: M29 "wrong password" for the right one
    Given I have an account
    When I log in
    Then I am told the e-mail or password is wrong

  @fail
  Scenario: M30 "e-mail on its way" without asking
    Given I have an account
    Then I am told an e-mail is on its way

  @fail
  Scenario: M31 a reset mail without asking
    Given I have an account
    Then I receive an e-mail with a link to set a new password

  @fail
  Scenario: M32 the new password before it is set
    Given I have an account
    When I ask for a new password
    Then I receive an e-mail with a link to set a new password
    And I can log in with the new password

  @fail
  Scenario: M33 the form to set a new password without a link
    When I open the page to set a new password without a link
    Then I am asked for a new password

  @fail
  Scenario: M34 "incomplete or expired" for a link that works
    Given I have an account
    When I ask for a new password
    Then I receive an e-mail with a link to set a new password
    When I open that link
    Then I am told the link is incomplete or has expired

  @fail
  Scenario: M35 a new link offered on the form to set the password
    Given I have an account
    When I ask for a new password
    Then I receive an e-mail with a link to set a new password
    When I open that link
    Then I can request a new link from there

  # --- wishlist.feature

  @fail
  Scenario: M36 an extra the saved dish does not have
    Given I am a logged-in customer
    When I save a "Pizza Margherita" with "Extra Käse" to my wishlist
    Then my wishlist shows "Pizza Margherita" with "Extra Salami"

  @fail
  Scenario: M37 a dish that was not saved
    Given I am a logged-in customer
    Then my wishlist shows "Pizza Margherita"

  @fail
  Scenario: M38 the guest's dish on another device without logging in
    Given I have an account
    And I saved a "Pizza Margherita" to my wishlist as a guest
    Then my wishlist shows "Pizza Margherita" on another device too

  # --- forms.feature

  @fail
  Scenario: M39 a search, which the browser sends in the address
    Given the restaurant is open
    When I fill in and send the search form with JavaScript switched off
    Then nothing I entered is in the address

  @fail
  Scenario: M40 "needs JavaScript" on the search
    Given the restaurant is open
    When I fill in and send the search form with JavaScript switched off
    Then I am told the form needs JavaScript

  @fail
  Scenario: M41 the search button before the scripts run
    Given the restaurant is open
    When I fill in and send the search form with JavaScript switched off
    Then the form cannot be sent

  @fail
  Scenario: M42 the login button without scripts
    Given the restaurant is open
    When I fill in and send the login form with JavaScript switched off
    Then the form can be sent

  # --- ordering.feature, the total

  @fail
  Scenario: M46 a free delivery in the checkout
    Given the restaurant is open
    And a delivery costs "2,50 €"
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    Then the checkout shows the delivery costs "kostenlos"

  @fail
  Scenario: M47 a free delivery on the confirmation
    Given the restaurant is open
    And a delivery costs "2,50 €"
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I place the order
    Then my order is confirmed
    Then the confirmation shows the delivery costs "0,00 €"

  @fail
  Scenario: M54 a changed total although it is the one shown
    Given the restaurant is open
    And a delivery costs "2,50 €"
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I place the order
    Then I am told the total has changed

  @fail
  Scenario: M59 a choice that was saved said not to be
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I choose "Abholung"
    Then I am told my choice was not saved

  @fail
  Scenario: M60 a change not saved although none was made
    Given the restaurant is open
    And a delivery costs "2,50 €"
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    But a delivery costs "4,00 €"
    When I place the order
    Then I am told a change may not have been saved

  @fail
  Scenario: M61 a payment method ruled out although it is allowed
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    Then I am told my payment method cannot be used

  @fail
  Scenario: M62 an order not confirmed although none was sent
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    Then I am told my order is not confirmed

  @fail
  Scenario: M63 an order placed although none was sent
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    Then my order is placed once

  @fail
  Scenario: M64 a payment method that is for a pickup only with a delivery
    Given the restaurant is open
    And cash is taken for a pickup only
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then the checkout offers to pay by "Barzahlung, Kartenzahlung"

  @fail
  Scenario: M65 a payment method chosen that was replaced
    Given the restaurant is open
    And cash is taken for a pickup only
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then "Barzahlung" is chosen to pay

  @fail
  Scenario: M66 a payment method replaced although it is allowed
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then I am told that "Kartenzahlung" replaced "Barzahlung"

  @fail
  Scenario: M67 a replaced payment method kept quiet
    Given the restaurant is open
    And cash is taken for a pickup only
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then I am told of no other payment method

  # --- compression.feature

  @fail
  Scenario: M55 a compressed page for a client that reads none
    Given the restaurant is open
    When a client that accepts "identity" asks for the menu
    Then the page arrives compressed as "br"

  @fail
  Scenario: M56 an uncompressed page for a browser
    Given the restaurant is open
    When a client that accepts "br" asks for the menu
    Then the page arrives uncompressed

  @fail
  Scenario: M57 a dish the menu does not have
    Given the restaurant is open
    When a client that accepts "br" asks for the menu
    Then the page lists the dish "Burger"

  @fail
  Scenario: M58 the menu as a page that does not exist
    Given the restaurant is open
    When a client that accepts "br" asks for the menu
    Then the client reads that the page does not exist

  # --- ordering.feature, the address

  @fail
  Scenario: M69 no delivery to an address the restaurant delivers to
    Given the restaurant is open
    And a delivery goes to the postal code "12345" only
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    Then I am told there is no delivery to my address

  @fail
  Scenario: M70 no problem with a delivery outside the area
    Given the restaurant is open
    And a delivery goes to the postal code "12347" only
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I change my postal code to "99999"
    Then I am told of no problem with the delivery

  @fail
  Scenario: M71 the delivery costs of before the address changed
    Given the restaurant is open
    And a delivery costs "2,50 €"
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    But a delivery costs "4,00 €"
    When I change my postal code to "12347"
    Then the checkout shows the delivery costs "2,50 €"

  @fail
  Scenario: M72 cash still offered after the address rules it out
    Given the restaurant is open
    And cash is taken in the postal code "12345" only
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I change my postal code to "12347"
    Then the checkout offers to pay by "Barzahlung, Kartenzahlung"

  @fail
  Scenario: M73 a page that jumped
    Given the restaurant is open
    When I open the checkout on a desktop with a slow connection
    And a notice pushes the page down
    Then the page did not jump while it loaded

  # without its cart the checkout keeps the footer back
  @fail
  Scenario: M74 the opening hours while the cart is still loading
    Given the restaurant is open
    When I open the checkout but the cart does not arrive
    Then I see the restaurant's opening hours below

  @fail
  Scenario: M75 the largest content after the first paint
    Given the restaurant is open
    When I open the checkout on a phone with a slow connection
    And a large notice shows up late
    Then its largest content was there at once

  @fail
  Scenario: M76 a cart still loading although it is there
    Given the restaurant is open
    When I open the checkout on a phone with a slow connection
    Then I am told that my cart is loading

  @fail
  Scenario: M77 opening hours without a page open
    Given the restaurant is open
    When a client that accepts "br" asks for the menu
    Then the restaurant's opening hours come back below

  # --- a cart that cannot be loaded

  @fail
  Scenario: M78 a filled cart that could not be loaded
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    Then my cart says that it could not be loaded

  @fail
  Scenario: M79 an empty checkout whose cart could not be loaded
    Given the restaurant is open
    When I go to the checkout
    Then the checkout says that my cart could not be loaded

  @fail
  Scenario: M80 a filled checkout without an order button
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    Then there is no order button

  # --- a cart that is still loading

  @fail
  Scenario: M81 an empty cart that is still loading
    Given the restaurant is open
    When I open the menu
    Then my cart says that it is loading

  @fail
  Scenario: M82 a loaded cart whose button names no number
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    Then the cart button names no number of dishes

  # --- the focus of a button that loads

  @fail
  Scenario: M83 the focus of a button nobody pressed
    Given the restaurant is open
    When I open the menu
    Then the button to add a "Spaghetti Bolognese" has the focus

  @fail
  Scenario: M84 a login that nobody pressed twice
    Given the restaurant is open
    And I have an account
    When I log in
    Then the login was sent once

  @fail
  Scenario: M85 the focus of a checkout just opened
    Given the restaurant is open
    When I go to the checkout
    Then the heading of the checkout has the focus

  @fail
  Scenario: M86 the focus of a voucher field nobody used
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then the voucher field has the focus

  # --- dish links

  @fail
  Scenario: M87 a page that is not what the server sent
    Given the restaurant is open
    When I open the link of "Pizza Margherita" but its page arrives changed
    Then the page came to life as the server sent it

  @fail
  Scenario: M88 a page that depends on its query
    Given the restaurant is open
    When I search the menu for "Bolognese"
    Then search engines read the same as on the plain menu page

  @fail
  Scenario: M89 the sheet of a dish the menu does not have
    Given the restaurant is open
    When I open the link of a dish the menu does not have on a desktop
    Then the dish sheet shows "Pizza Margherita"

  @fail
  Scenario: M90 no sheet after a dish link
    Given the restaurant is open
    When I open the link of "Pizza Margherita" on a desktop
    Then no dish sheet is open

  @fail
  Scenario: M91 a dish that is not sold out
    Given the restaurant is open
    When I open the link of "Pizza Margherita" on a desktop
    Then the dish sheet says that it is sold out

  @fail
  Scenario: M92 the address while the dish sheet is open
    Given the restaurant is open
    When I open the link of "Pizza Margherita" on a desktop
    Then the address is the plain menu page's

  # --- the focus when a row goes away

  @fail
  Scenario: M93 the focus of an order nobody touched
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    And my cart also holds a "Pizza Margherita"
    When I go to the checkout
    Then the dish after it in my order has the focus

  @fail
  Scenario: M94 the focus of an only dish nobody touched
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then the only dish in my order has the focus

  @fail
  Scenario: M95 the focus of an empty cart nobody touched
    Given the restaurant is open
    When I open the menu
    Then the empty cart next to the menu has the focus

  @fail
  Scenario: M96 the focus after the keyboard removed a dish
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    And my cart also holds a "Pizza Margherita"
    When I go to the checkout
    And I remove "Spaghetti Bolognese" from my order with the keyboard
    Then neither the focus nor the page has moved

  @fail
  Scenario: M97 an order with two of a dish
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    And my cart also holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then my order holds 1 dishes, one of each

  @fail
  Scenario: M98 the button for more in a sheet just opened
    Given the restaurant is open
    When I open the dish "Pizza Margherita"
    Then the button for more has the focus

  @fail
  Scenario: M99 the button for fewer in a sheet just opened
    Given the restaurant is open
    When I open the dish "Pizza Margherita"
    Then the button for fewer has the focus

  @fail
  Scenario: M100 the focus of an address nobody deleted
    Given the restaurant is open
    And I am a logged-in customer
    And my address book also has "Waldstr. 1" and "Seeweg 2"
    When I delete the address "Waldstr. 1" with the mouse
    Then the address "Seeweg 2" has the focus

  @fail
  Scenario: M101 the button for a new address after a deletion
    Given the restaurant is open
    And I am a logged-in customer
    And my address book also has "Waldstr. 1" and "Seeweg 2"
    When I delete the address "Waldstr. 1" with the keyboard
    Then the button "Neue Adresse" still has the focus

  @fail
  Scenario: M280 the Tab key in an order nobody touched
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    And my cart also holds a "Pizza Margherita"
    When I go to the checkout
    Then the Tab key leads to the buttons of the dish after it

  @fail
  Scenario: M286 a page that scrolled said to have stayed
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    And my cart also holds a "Pizza Margherita"
    When I go to the checkout
    And I press Enter and the space bar
    Then the page has not scrolled

  @fail
  Scenario: M287 a ring after the keyboard said to be missing
    Given the restaurant is open
    And my cart holds a "Tiramisu"
    And my cart also holds a "Insalata verde"
    When "Tiramisu" sells out
    And I load the page again
    And I read the first message of my cart with the keyboard
    Then the name of "Insalata verde" has the focus without a ring

  @fail
  Scenario: M288 a dish behind the header said to be in full view
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    And my cart also holds a "Pizza Margherita"
    And my cart also holds a "Tiramisu"
    And my screen is a phone's
    When I go to the checkout
    And I go to the last dish of my order, the one before right below the header
    And I remove it with Enter
    And the page scrolls on by 40 px
    Then the last dish of my order has the focus in full view

  @fail
  Scenario: M301 a heading behind the header said to be in full view
    Given the restaurant is open
    And my cart holds a "Tiramisu"
    And my screen is a phone's
    When "Tiramisu" sells out
    And I go to the checkout
    And I read the last message right below the header with Enter
    And the page scrolls on by 40 px
    Then the heading of the checkout has the focus in full view

  @fail
  Scenario: M304 a message behind the header said to be in full view
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    And my cart also holds a "Tiramisu"
    And my cart also holds a "Insalata verde"
    And my screen is a phone's
    When "Spaghetti Bolognese" sells out
    And "Insalata verde" sells out
    And I go to the checkout
    And I read the first message right below the header with Enter
    And the page scrolls on by 400 px
    Then the message about "Insalata verde" in my order has the focus in full view

  # --- the footer while ordering stops

  @fail
  Scenario: M302 a pause in the footer while taking orders
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I look at the end of the page
    Then the footer says that online ordering is paused

  @fail
  Scenario: M303 opening hours that moved said to be where they were
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    And my screen is 320 px wide
    When I go to the checkout
    And I look at the end of the page
    And the page scrolls on by -40 px
    Then the opening hours in the footer are where they were

  # --- the suggestions of the checkout while ordering stops

  @fail
  Scenario: M281 a suggestion in a checkout opened during a pause
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When the restaurant pauses ordering before I go on from the menu to the checkout
    Then the checkout suggests "Insalata verde"

  @fail
  Scenario: M282 no suggestions while taking orders
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then the checkout suggests nothing

  @fail
  Scenario: M283 a suggestion that can be added said to be paused
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then the checkout says that "Insalata verde" cannot be added for now

  @fail
  Scenario: M284 a suggestion nobody added
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then "Insalata verde" is in my order

  @fail
  Scenario: M285 a page that moved said to have stayed
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    And my screen is a phone's
    When I go to the checkout
    And I enter my details as a guest
    But the restaurant pauses ordering as I place the order at the top of the screen
    Then I am told the restaurant takes no orders right now
    When a notice pushes the order button down
    Then the page has hardly moved

  # --- the store status while ordering is paused

  @fail
  Scenario: M102 a pause in the header while taking orders
    Given the restaurant is open
    When I open the start page
    Then the header says that online ordering is paused

  @fail
  Scenario: M103 a pause on the start page while taking orders
    Given the restaurant is open
    When I open the start page
    Then the start page says that online ordering is paused

  @fail
  Scenario: M104 only open in the header during a pause
    Given the restaurant has paused ordering
    When I open the start page
    Then the header says that the restaurant is open

  # --- contact details from the backend

  @fail
  Scenario: M105 a telephone the footer does not have
    Given the restaurant is open
    And the restaurant is at "Marktplatz 5, 54321 Neustadt" with the telephone "+49 987 654321"
    When I open the start page
    Then the footer shows "Marktplatz 5, 54321 Neustadt" and the telephone "+49 987 111111"

  @fail
  Scenario: M106 a telephone the header does not call
    Given the restaurant is open
    And the restaurant is at "Marktplatz 5, 54321 Neustadt" with the telephone "+49 987 654321"
    When I open the start page
    Then the header calls "+49 987 111111"

  @fail
  Scenario: M107 an address the start page does not have
    Given the restaurant is open
    And the restaurant is at "Marktplatz 5, 54321 Neustadt" with the telephone "+49 987 654321"
    When I open the start page
    Then the start page shows the address "Marktplatz 6, 54321 Neustadt"

  @fail
  Scenario: M108 a telephone search engines do not read
    Given the restaurant is open
    And the restaurant is at "Marktplatz 5, 54321 Neustadt" with the telephone "+49 987 654321"
    When I open the start page
    Then search engines read "Marktplatz 5, 54321 Neustadt" and the telephone "+49 987 111111"

  @fail
  Scenario: M109 a telephone AI assistants do not read
    Given the restaurant is open
    And the restaurant is at "Marktplatz 5, 54321 Neustadt" with the telephone "+49 987 654321"
    When I open the start page
    Then AI assistants read "Marktplatz 5, 54321 Neustadt" and the telephone "+49 987 111111"

  # --- the state of an order

  @fail
  Scenario: M110 in the kitchen although nobody took the order
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I place the order
    Then my order is confirmed
    When I keep the confirmation page open
    And half a minute passes
    Then my order is "In der Küche"

  @fail
  Scenario: M111 a delivery time on a pickup order
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I choose "Abholung"
    And I enter my details as a guest
    And I place the order
    Then my order is confirmed
    When I keep the confirmation page open
    Then the page tells me my wished time

  @fail
  Scenario: M112 a call asked for although the order is in the kitchen
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I place the order
    Then my order is confirmed
    When I keep the confirmation page open
    And the restaurant takes my order into the kitchen
    And half a minute passes
    Then I am asked to call the restaurant

  @fail
  Scenario: M113 a change told although there was none
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I place the order
    Then my order is confirmed
    When I keep the confirmation page open
    And half a minute passes
    Then I was told so once, and nothing moved

  @fail
  Scenario: M114 no more questions while the order is open
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I place the order
    Then my order is confirmed
    When I keep the confirmation page open
    Then the page asks no more

  @fail
  Scenario: M115 the usual pace on a page in the background
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I place the order
    Then my order is confirmed
    When I keep the confirmation page open
    And I look at another tab
    And two minutes pass
    Then the page has asked at most every 15 seconds

  @fail
  Scenario: M116 no question on a page in view
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I place the order
    Then my order is confirmed
    When I keep the confirmation page open
    And two minutes pass
    Then the page has not asked meanwhile

  @fail
  Scenario: M117 fewer questions while the state can be read
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I place the order
    Then my order is confirmed
    When I keep the confirmation page open
    And two minutes pass
    Then the page has asked less often

  @fail
  Scenario: M118 a dish more in the other tab's cart
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I place the order
    Then my order is confirmed
    When I keep the confirmation page open
    And I add a "Spaghetti Bolognese" to the cart in another tab
    Then the cart in the other tab holds 2 dish

  @fail
  Scenario: M119 one order although none was placed
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then my order is still one order

  @fail
  Scenario: M120 a single question while the session lives
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I place the order
    Then my order is confirmed
    When I keep the confirmation page open
    And two minutes pass
    Then the page has asked once since then

  @fail
  Scenario: M121 no thanks although the order is in the kitchen
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I place the order
    Then my order is confirmed
    When I keep the confirmation page open
    And the restaurant takes my order into the kitchen
    And half a minute passes
    Then the page no longer thanks me

  @fail
  Scenario: M122 the number of dishes of another search
    Given the restaurant is open
    When I open the link to the search for "Bolognese"
    Then the search says it found 1 dish for "Bolognese"

  @fail
  Scenario: M123 still searching although the answer is there
    Given the restaurant is open
    And a search takes a while
    When I open the menu
    And I search for "Bolognese"
    Then the page says that it is searching
    When the search is answered
    Then the search says it found 3 dishes for "Bolognese"
    And the page says that it is searching

  @fail
  Scenario: M124 a failed search although nothing was found
    Given the restaurant is open
    When I open the link to the search for "Currywurst"
    Then the page says that the search failed

  @fail
  Scenario: M125 the focus on the result without a second attempt
    Given the restaurant is open
    When I open the link to the search for "Bolognese"
    Then the search result has the focus

  @fail
  Scenario: M126 a search reported without its dishes
    Given the restaurant is open
    When I open the link to the search for "Bolognese"
    Then these searches were reported
      | Bolognese | 0 |

  @fail
  Scenario: M127 a sorting nobody has chosen
    Given the restaurant is open
    When I open the link to the search for "Bolognese"
    Then the results are sorted by "Preis aufsteigend"

  # --- an order for a later opening today

  @fail
  Scenario: M128 two openings although the restaurant opens once
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then the checkout offers "Heute Mittag" and "Heute Abend"

  @fail
  Scenario: M129 no choice although dinner follows lunch
    Given the restaurant serves lunch now and dinner later
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then the checkout offers no other opening

  @fail
  Scenario: M130 the evening chosen for a guest who wants to eat now
    Given the restaurant serves lunch now and dinner later
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then my order is for "Heute Abend"

  @fail
  Scenario: M131 the evening for an order for now
    Given the restaurant serves lunch now and dinner later
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I place the order
    Then my order is confirmed
    And the restaurant has my order for "19:15"

  @fail
  Scenario: M132 in time for later although the kitchen starts now
    Given the restaurant serves lunch now and dinner later
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I place the order
    Then my order is confirmed
    When I keep the confirmation page open
    Then the page says that it is prepared in time

  @fail
  Scenario: M133 closed although lunch runs
    Given the restaurant serves lunch now and dinner later
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then I am told that I order now for after the opening

  @fail
  Scenario: M134 a new time asked for although lunch runs
    Given the restaurant serves lunch now and dinner later
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    Then I am asked for a new time

  @fail
  Scenario: M135 the time over although it is possible
    Given the restaurant serves lunch now and dinner later
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I place the order
    Then I am told that the time is no longer possible

  @fail
  Scenario: M136 in the kitchen hours before it has to start
    Given the restaurant serves lunch now and dinner later
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I choose "Heute Abend" with the keyboard
    And I wish to get my order at "19:15"
    And I place the order
    Then my order is confirmed
    When I keep the confirmation page open
    And the restaurant takes my order into the kitchen
    And half a minute passes
    Then my order is "In der Küche"

  @fail
  Scenario: M137 the details pushed down
    Given the restaurant serves lunch now and dinner later
    When I open the checkout on a phone with a slow connection
    And a notice pushes the page down
    Then the choice pushed nothing down

  @fail
  Scenario: M138 another time above the order button
    Given the restaurant serves lunch now and dinner later
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then I read above the order button "Lieferung heute Abend, 19:15 Uhr"

  @fail
  Scenario: M139 the earliest time told although nothing is wrong
    Given the restaurant serves lunch now and dinner later
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then I am told the earliest time, and it is the one shown

  @fail
  Scenario: M140 the time changed although nothing did
    Given the restaurant serves lunch now and dinner later
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then I am told that the time has changed

  # --- search.feature, the field, the title, the suggestions, the footer

  @fail
  Scenario: M141 the field of another search
    Given the restaurant is open
    When I open the link to the search for "Bolognese"
    Then the search field says "Margherita"

  @fail
  Scenario: M142 the title of another page
    Given the restaurant is open
    When I open the link to the search for "Bolognese"
    Then the title of the page is "Pizza"

  @fail
  Scenario: M143 suggestions although dishes were found
    Given the restaurant is open
    When I open the link to the search for "Bolognese"
    Then the page suggests "Tiramisu"

  @fail
  Scenario: M144 no jump although the footer comes into view
    Given the restaurant is open
    When I open the menu section "Pizza"
    And I watch whether the page jumps
    And I open my wishlist from the results
    Then the page has not jumped

  @fail
  Scenario: M145 no suggestions although nothing was found
    Given the restaurant is open
    When I open the link to the search for "Currywurst"
    Then the page suggests nothing

  @fail
  Scenario: M146 room for the sorting on a screen too narrow for it
    Given the restaurant is open
    When I open the menu section "Pizza"
    And my screen is 200 px wide
    Then the sorting has room for its names

  # --- order-again.feature

  @fail
  Scenario: M155 the count of another order
    Given the restaurant is open
    And I am a logged-in customer
    And I have ordered
      | quantity | dish                |
      | 2        | Spaghetti Bolognese |
    When I order it again
    Then the cart says "3 Gerichte aus Bestellung"

  @fail
  Scenario: M156 nothing is missing although a dish is gone
    Given the restaurant is open
    And I am a logged-in customer
    And I have ordered
      | quantity | dish                |
      | 2        | Spaghetti Bolognese |
    When "Spaghetti Bolognese" is off the menu
    And I order it again
    Then nothing is missing and every price is the same

  @fail
  Scenario: M157 another reason for a missing dish
    Given the restaurant is open
    And I am a logged-in customer
    And I have ordered
      | quantity | dish                |
      | 2        | Spaghetti Bolognese |
    When "Spaghetti Bolognese" is off the menu
    And I order it again
    Then the cart says that these are missing
      | 2× Spaghetti Bolognese | Das ist gerade ausverkauft. |

  @fail
  Scenario: M158 a new price although it is the same
    Given the restaurant is open
    And I am a logged-in customer
    And I have ordered
      | quantity | dish                |
      | 2        | Spaghetti Bolognese |
    When I order it again
    Then the cart says that "Spaghetti Bolognese" costs "9,50 € statt 9,00 €"

  @fail
  Scenario: M159 another quantity in the cart
    Given the restaurant is open
    And I am a logged-in customer
    And I have ordered
      | quantity | dish                |
      | 2        | Spaghetti Bolognese |
    When I order it again
    Then my cart holds exactly
      | 1 | Spaghetti Bolognese |  |

  @fail
  Scenario: M160 dishes in the cart twice
    Given the restaurant is open
    And I am a logged-in customer
    And I have ordered
      | quantity | dish                |
      | 2        | Spaghetti Bolognese |
    When I order it again
    Then my cart holds 4 dishes

  @fail
  Scenario: M161 the focus on the button while the cart is open
    Given the restaurant is open
    And I am a logged-in customer
    And I have ordered
      | quantity | dish                |
      | 2        | Spaghetti Bolognese |
    When I order it again
    Then the cart says "2 Gerichte aus Bestellung"
    And the button to order again has the focus

  @fail
  Scenario: M162 a dish sheet nobody opened
    Given the restaurant is open
    And I am a logged-in customer
    And I have ordered
      | quantity | dish                |
      | 2        | Spaghetti Bolognese |
    When I order it again
    Then the dish sheet of "Pizza Salami" is open

  @fail
  Scenario: M163 press again although it worked
    Given the restaurant is open
    And I am a logged-in customer
    And I have ordered
      | quantity | dish                |
      | 2        | Spaghetti Bolognese |
    When I order it again
    Then I am told to press again and that nothing comes twice

  @fail
  Scenario: M164 log in again although logged in
    Given the restaurant is open
    And I am a logged-in customer
    And I have ordered
      | quantity | dish                |
      | 2        | Spaghetti Bolognese |
    When I order it again without a connection
    Then I am asked to log in again

  @fail
  Scenario: M165 no orders although the restaurant takes them
    Given the restaurant is open
    And I am a logged-in customer
    And I have ordered
      | quantity | dish                |
      | 2        | Spaghetti Bolognese |
    When I open my orders
    Then my order says that the restaurant takes no orders

  # --- an order for later, below the time and in the account

  @fail
  Scenario: M166 the evening below the time of an order for now
    Given the restaurant serves lunch now and dinner later
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then I read below the time "Lieferung ca. 19:15 Uhr"

  @fail
  Scenario: M167 in the kitchen in the account although nobody has to start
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
    Then the list says "In Bearbeitung" of my order

  @fail
  Scenario: M168 a pickup time on a delivery order
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I place the order
    Then my order is confirmed
    And the page tells me my wished pickup time

  # --- cart-changes.feature

  @fail
  Scenario: M170 the dish that is still there
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    And my cart also holds a "Tiramisu"
    When "Tiramisu" sells out
    And I load the page again
    Then my cart says that "Spaghetti Bolognese" is no longer available

  @fail
  Scenario: M147 another quantity than is left
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I add one more "Spaghetti Bolognese" in my cart
    And only 1 "Spaghetti Bolognese" is left
    And I load the page again
    Then my cart says that "Spaghetti Bolognese" is now 2

  @fail
  Scenario: M148 silence although a dish has gone
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When "Spaghetti Bolognese" sells out
    And I load the page again
    Then my cart says nothing about a change

  @fail
  Scenario: M149 a dish gone from the checkout although none has
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then the checkout says that "Spaghetti Bolognese" is no longer available

  @fail
  Scenario: M150 the extra of another dish
    Given the restaurant is open
    And my cart holds a "Pizza Margherita" with "Extra Salami"
    When "Extra Salami" sells out
    And I go to the checkout
    Then the checkout says that "Extra Salami" is no longer available for "Pizza Salami"

  @fail
  Scenario: M151 a lower quantity in the checkout although nothing changed
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then the checkout says that "Spaghetti Bolognese" is now 1

  @fail
  Scenario: M152 the order held back although the guest had seen the change
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    And my cart also holds a "Tiramisu"
    When "Tiramisu" sells out
    And I go to the checkout
    And I enter my details as a guest
    And I place the order
    Then I am told that my cart has changed

  @fail
  Scenario: M153 a jump after the press
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    And my cart also holds a "Tiramisu"
    When I open the checkout on a phone with a slow connection
    And I enter my details as a guest
    And "Tiramisu" sells out
    And I place the order on a slow connection
    Then I am told that my cart has changed
    When a notice pushes the order button down
    Then the page did not jump since the press

  @fail
  Scenario: M154 a dish gone from the open cart although none has
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I open my cart on a phone
    And I press for one more "Spaghetti Bolognese" in the open cart on a slow connection
    Then I see at its place that "Spaghetti Bolognese" is no longer available

  @fail
  Scenario: M171 the message below a dish that stands above it
    Given the restaurant is open
    And my cart holds a "Tiramisu"
    And my cart also holds a "Spaghetti Bolognese"
    When "Tiramisu" sells out
    And I load the page again
    Then my cart shows from top to bottom
      | Spaghetti Bolognese                         |
      | „Tiramisu“ ist leider nicht mehr verfügbar. |

  @fail
  Scenario: M172 the focus on a message nobody was led to
    Given the restaurant is open
    And my cart holds a "Tiramisu"
    And my cart also holds a "Spaghetti Bolognese"
    When "Tiramisu" sells out
    And I load the page again
    Then the message about "Tiramisu" has the focus

  @fail
  Scenario: M173 the focus on another dish than the next one
    Given the restaurant is open
    And my cart holds a "Tiramisu"
    And my cart also holds a "Spaghetti Bolognese"
    And my cart also holds a "Spaghetti Napoli"
    When "Tiramisu" sells out
    And I load the page again
    And I read the first message of my cart with the keyboard
    Then the name of "Spaghetti Napoli" has the focus

  @fail
  Scenario: M174 the answer to the order off the screen
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    And my cart also holds a "Tiramisu"
    When I open the checkout on a phone with a slow connection
    And I enter my details as a guest
    And "Tiramisu" sells out
    And I place the order at the top of the screen on a slow connection
    Then I am told that my cart has changed
    When I scroll back to the top of the page
    Then I see the answer to my order below the button

  @fail
  Scenario: M175 a covered link with the focus
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I open the checkout on a phone with a slow connection
    And I go on with the keyboard to the footer
    And a notice covers the page
    Then nothing covers the link with the focus

  # --- the time after a reload

  @fail
  Scenario: M176 the earliest time filled in for a guest who typed a later one
    Given the restaurant serves lunch now and dinner later
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I wish to get my order at "13:55"
    And I reload the checkout
    Then the earliest time is filled in

  @fail
  Scenario: M232 the checkout empty although it still has the dish
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then the checkout is empty, although nobody said what became of my order

  @fail
  Scenario: M177 a time asked for although the restaurant has closed
    Given the restaurant has closed for today
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    Then the order button asks for a time

  # --- orders for another day (#694)

  @fail
  Scenario: M178 a day asked for although today has a time left
    Given the restaurant takes orders up to 3 days ahead
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then I am asked for a day, and none is chosen

  @fail
  Scenario: M179 the button asks for a day although one is chosen
    Given the restaurant takes orders up to 3 days ahead
    And the restaurant has a day off today
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I choose the day in 1 day with the keyboard
    Then the order button asks for a day

  @fail
  Scenario: M180 another day above the button than the chosen one
    Given the restaurant takes orders up to 3 days ahead
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I choose the day in 2 days with the keyboard
    And I wish to get my order at "18:30"
    Then I read above the order button the day in 1 day and "18:30"

  @fail
  Scenario: M181 an order kept for another day than the chosen one
    Given the restaurant takes orders up to 3 days ahead
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I choose the day in 2 days with the keyboard
    And I wish to get my order at "18:30"
    And I place the order
    Then my order is confirmed
    And the restaurant has my order for "18:30" in 1 day

  @fail
  Scenario: M182 the day on the order's page that nobody chose
    Given the restaurant takes orders up to 3 days ahead
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I place the order
    Then my order is confirmed
    And the page tells me the day in 2 days and "18:30"

  @fail
  Scenario: M183 the list says a day of an order for today
    Given the restaurant takes orders up to 3 days ahead
    And I am a logged-in customer
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I place the order
    Then my order is confirmed
    When I open my orders
    Then the list has my order as received, for the day in 1 day and "18:30"

  @fail
  Scenario: M184 a day off nobody entered
    Given the restaurant takes orders up to 3 days ahead
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I choose the day in 2 days with the keyboard
    And the restaurant pauses ordering
    And I place the order
    Then I am told that the restaurant is closed on that day

  @fail
  Scenario: M185 a day that is still offered
    Given the restaurant takes orders up to 3 days ahead
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then the day in 2 days is no longer offered

  @fail
  Scenario: M186 a day off offered
    Given the restaurant takes orders up to 2 days ahead
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then the checkout offers today and the day in 2 days

  @fail
  Scenario: M187 no choice of a day where there is one
    Given the restaurant takes orders up to 3 days ahead
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then the checkout offers no other day

  @fail
  Scenario: M188 today filled in on a day off
    Given the restaurant takes orders up to 3 days ahead
    And the restaurant has a day off today
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then my order is for today, with a time filled in

  @fail
  Scenario: M189 a page that moved when the day was chosen
    Given the restaurant takes orders up to 3 days ahead
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I choose the day in 2 days with the keyboard
    And a notice pushes the page down
    Then the choice of the day moved nothing

  @fail
  Scenario: M190 a day taken back although it is possible
    Given the restaurant takes orders up to 3 days ahead
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I choose the day in 2 days with the keyboard
    And I reload the checkout
    Then I am asked for a time of today instead of the other day

  @fail
  Scenario: M191 an order for today said of another day
    Given the restaurant takes orders up to 3 days ahead
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I choose the day in 2 days with the keyboard
    Then I read that my order is for today

  @fail
  Scenario: M192 an order for another day kept for today
    Given the restaurant takes orders up to 3 days ahead
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I choose the day in 2 days with the keyboard
    And I place the order
    Then my order is confirmed
    And the restaurant has my order for today

  @fail
  Scenario: M193 a day called too far ahead that became a day off
    Given the restaurant takes orders up to 3 days ahead
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I choose the day in 2 days with the keyboard
    And the restaurant enters a day off in 2 days
    And I place the order
    Then I am told that the day is too far ahead

  @fail
  Scenario: M194 another day asked for although the chosen one is possible
    Given the restaurant takes orders up to 3 days ahead
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I choose the day in 2 days with the keyboard
    And I reload the checkout
    Then I am asked for another day than the one I chose

  @fail
  Scenario: M195 a time field that moved when the day was chosen
    Given the restaurant takes orders up to 3 days ahead
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I choose the day in 2 days with the keyboard
    And a notice pushes the page down
    Then neither the choice of the day nor the time field moved

  @fail
  Scenario: M289 nothing between day and time although there are two openings
    Given the restaurant takes orders up to 3 days ahead
    And the restaurant serves lunch now and dinner later
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then nothing stands between the day and the time

  @fail
  Scenario: M290 one opening said to be left while there are two
    Given the restaurant serves lunch now and dinner later
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I choose "Heute Abend" with the keyboard
    Then I read that only "Heute Abend" is still possible

  @fail
  Scenario: M291 the focus said to be on a line nobody was sent to
    Given the restaurant serves lunch now and dinner later
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I leave the checkout open until lunch is over
    Then I read that only "Heute Abend" is still possible
    And the focus is on that line

  # --- another-day.feature: the order's page on a later day (#700)

  @fail
  Scenario: M196 another browser shut out, said of the browser that ordered
    Given the restaurant takes orders up to 3 days ahead
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I choose the day in 2 days with the keyboard
    And I place the order
    Then my order is confirmed
    When I do not visit the shop for more than a day
    And I open the page of my order
    Then I can no longer open the page of my order

  @fail
  Scenario: M197 an order that can be hidden, said to offer nothing
    Given the restaurant takes orders up to 3 days ahead
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I choose the day in 2 days with the keyboard
    And I place the order
    Then my order is confirmed
    When I do not visit the shop for more than a day
    And I open the page of my order
    Then the page does not offer to hide my order

  @fail
  Scenario: M198 an order that is shown, said to be hidden
    Given the restaurant takes orders up to 3 days ahead
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I choose the day in 2 days with the keyboard
    And I place the order
    Then my order is confirmed
    When I do not visit the shop for more than a day
    And I open the page of my order
    Then I am told that my order is no longer shown here

  # --- later-today.feature: before the only opening of the day (#702)

  @fail
  Scenario: M199 a page that moved said to stand still
    Given the restaurant opens only for dinner today
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I see where my details are asked for
    And a notice pushes the page down
    Then my details are asked for at the same place

  # --- later-today.feature: a typed time (#708)

  @fail
  Scenario: M200 a possible time said to be too early
    Given the restaurant serves lunch now and dinner later
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I choose "Abholung"
    And I type the earliest time
    Then my time still stands there, and I read that it is too early

  @fail
  Scenario: M201 a time that is too early said to be possible
    Given the restaurant serves lunch now and dinner later
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I choose "Abholung"
    And I type the earliest time
    And I choose "Lieferung"
    Then my time still stands there, and it is possible

  # --- later-today.feature: a restaurant that opens within the hour (#707)

  @fail
  Scenario: M202 minutes said to be missing on the start page while open
    Given the restaurant is open
    When I open the start page
    Then the start page says "Jetzt geöffnet bis 22:00" and names no minutes

  @fail
  Scenario: M203 minutes said to be on the start page while closed
    Given the restaurant opens within the hour and again for dinner
    When I open the start page
    Then the start page says "Geschlossen, öffnet 13:00 Uhr" and in how many minutes it delivers

  @fail
  Scenario: M204 the kitchen said to wait although the restaurant is open
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    And I enter my details as a guest
    And I place the order
    Then my order is confirmed
    And the page does not say that the kitchen has started

  @fail
  Scenario: M205 the restaurant said to be open although it is closed
    Given the restaurant opens within the hour and again for dinner
    And my cart holds a "Spaghetti Bolognese"
    When I go to the checkout
    Then I am told that I order now for after the opening
    And I am told that the restaurant is open now

  # --- account.feature, cart-changes.feature: a guest who comes back

  @fail
  Scenario: M206 a copy of a session that is still logged in
    Given I am a logged-in customer
    And somebody has a copy of my session
    Then the copy of my session opens no account

  @fail
  Scenario: M207 a new price said to be another one
    Given the restaurant is open
    And my cart holds a "Spaghetti Bolognese"
    When "Spaghetti Bolognese" costs "9,50 €" now
    And I load the page again
    Then my cart says that "Spaghetti Bolognese" costs "9,80 € statt 9,00 €"

  # --- table-request.feature

  @fail
  Scenario: M208 a request said to be confirmed
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    Then my table is "Ihr Tisch ist reserviert"

  @fail
  Scenario: M209 two requests where there is one
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    Then the restaurant has 2 request for a table

  @fail
  Scenario: M210 details said to be kept although none were typed
    Given guests can ask for tables of 2, 4 and 4 online
    When I open the page for a table on a phone
    And I look for a table for 2 tomorrow at "19:00"
    Then my name and number are still there

  @fail
  Scenario: M211 a request said to be open although it was never sent
    Given guests can ask for tables of 2, 4 and 4 online
    When I open the page for a table on a phone
    And I look for a table for 2 tomorrow at "19:00"
    Then I am told that the request may have arrived, and it cannot be changed

  @fail
  Scenario: M212 fewer times than there are
    Given guests can ask for tables of 2, 4 and 4 online
    When I open the page for a table on a phone
    And I look for a table for 2 tomorrow at "21:30"
    Then I get at most 1 times to choose from

  @fail
  Scenario: M213 a shop that takes requests said to take none
    Given guests can ask for tables of 2, 4 and 4 online
    When I open the page for a table on a phone
    Then I am asked to call instead

  @fail
  Scenario: M214 a cancellation said to be lost before there was one
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    Then I am told that the cancellation may not have arrived

  @fail
  Scenario: M215 the way to a table said to be missing
    Given guests can ask for tables of 2, 4 and 4 online
    When I open the start page
    Then nothing offers a table online

  @fail
  Scenario: M216 the way to a table where there is none
    Given guests can no longer ask for a table online
    When I open the start page
    Then I can ask for a table online, and the telephone stays

  @fail
  Scenario: M217 a link without its code said to be unknown
    Given guests can ask for tables of 2, 4 and 4 online
    When I open the link of a table that does not exist
    And I open the link of a table without its code
    Then I read "Nicht gefunden" and can call

  @fail
  Scenario: M218 a larger group than there are tables for
    Given guests can ask for tables of 2, 4 and 4 online
    When I open the page for a table on a phone
    Then I can choose 1 to 6 people, and read whom to call for more

  @fail
  Scenario: M219 a request for other people than chosen
    Given guests can ask for tables of 2, 4 and 4 online
    When I open the page for a table on a phone
    And I look for a table for 2 tomorrow at "19:00"
    Then the request is for "4 Personen"

  @fail
  Scenario: M220 other people at the restaurant than sent
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    Then the restaurant has a request for 4 people

  @fail
  Scenario: M221 a time in the evening said to be in the night
    Given guests can ask for tables of 2, 4 and 4 online
    And the restaurant is open until after midnight
    When I open the page for a table on a phone
    And I choose tomorrow at "19:00"
    Then the form names the night to the day after tomorrow

  @fail
  Scenario: M222 an evening's table said to be in the night
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    Then the page names the night to the day after tomorrow

  @fail
  Scenario: M223 a request said to be cancelled although it is open
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    Then my first request is cancelled at the restaurant

  @fail
  Scenario: M224 buttons said to dial while guests can ask online
    Given guests can ask for tables of 2, 4 and 4 online
    When I open the start page
    Then both buttons to reserve a table dial

  @fail
  Scenario: M225 buttons said to lead to a form that is not there
    Given guests can no longer ask for a table online
    When I open the start page
    Then both buttons to reserve a table lead to the form, also without JavaScript

  @fail
  Scenario: M226 a shop with a number said to ask nobody to call
    Given guests can ask for tables of 2, 4 and 4 online
    When I open the page for a table on a phone
    Then nobody is asked to call

  @fail
  Scenario: M227 a cancelled request said to be still confirmed
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    When I withdraw my request
    Then my first request is still confirmed at the restaurant

  @fail
  Scenario: M228 a number said to be gone while the request waits
    Given guests can ask for tables of 2, 4 and 4 online
    When I open the page for a table on a phone
    And I look for a table for 2 tomorrow at "19:00"
    And I enter my name and number
    And I tap twice on send, and the answer is lost
    Then the tab no longer knows my number

  @fail
  Scenario: M229 the night asked for said to be the one before
    Given guests can ask for tables of 2, 4 and 4 online
    And the restaurant is open until after midnight
    When I open the page for a table on a phone
    And I look for a table for 2 tomorrow at "01:00"
    Then I am shown the night before, and can still decide

  @fail
  Scenario: M230 fields said to be locked before the search
    Given guests can ask for tables of 2, 4 and 4 online
    When I open the page for a table on a phone
    Then people, day and time are locked until it is there

  @fail
  Scenario: M231 nothing said to be free while tables are
    Given guests can ask for tables of 2, 4 and 4 online
    When I open the page for a table on a phone
    And I look for a table for 2 tomorrow at "19:00"
    Then I read the heading "Nichts frei"

  # --- device-clock.feature, the year in the footer

  @fail
  Scenario: M233 the device's year said to be in the footer
    Given the clock of my device is 400 days fast
    And the restaurant is open
    When I open the start page
    Then the footer shows the year on my device

  # --- device-clock.feature, the form for a table

  @fail
  Scenario: M251 today said to be selected after another choice
    Given the restaurant is open
    And guests can ask for tables of 2, 4 and 4 online
    When I open the form for a table
    And I choose the day after tomorrow
    Then today is selected

  @fail
  Scenario: M252 the days said to stay while the guest chooses
    Given the restaurant is open
    And guests can ask for tables of 2, 4 and 4 online
    When I open the form for a table
    And I choose the day after tomorrow
    Then the days never changed

  @fail
  Scenario: M253 the day after tomorrow said to be selected without a choice
    Given the restaurant is open
    And guests can ask for tables of 2, 4 and 4 online
    When I open the form for a table
    Then the day after tomorrow is still selected

  @fail
  Scenario: M254 a new day said to be selected on the same day
    Given the restaurant is open
    And guests can ask for tables of 2, 4 and 4 online
    When I open the form for a table
    Then the day selected is the new day

  @fail
  Scenario: M255 tomorrow said to be selected with its first time before a choice
    Given guests can ask for tables of 2, 4 and 4 online
    And the restaurant has closed for today
    When I open the form for a table
    Then tomorrow is still selected, with its first time

  @fail
  Scenario: M256 today said to be open when the restaurant has closed
    Given guests can ask for tables of 2, 4 and 4 online
    And the restaurant has closed for today
    When I open the form for a table
    Then today can be chosen now

  @fail
  Scenario: M257 the free times said to be there at the first step
    Given the restaurant is open
    And guests can ask for tables of 2, 4 and 4 online
    When I open the form for a table
    Then I can choose from the free times again

  @fail
  Scenario: M260 a request said to be declined although it waits
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    When I close the browser and come back to the start page
    Then the shop tells me "Abgelehnt"

  @fail
  Scenario: M261 a kept table said to be gone
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    When I close the browser and come back to the start page
    Then the shop shows no table of mine

  @fail
  Scenario: M262 a code said to be out of the address that holds it
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    Then the address holds no code, but I can copy the link

  @fail
  Scenario: M263 the link of a table said to be none
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    Then the address is no link of a table

  @fail
  Scenario: M264 a button said to be there that belongs to a confirmed table
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    When I close the browser and come back to the start page
    And I open my table from there
    Then I see "Reservierung stornieren" without scrolling

  @fail
  Scenario: M265 two tables said to be there where there is one
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    When I close the browser and come back to the start page
    Then I can choose between my tables at "12:00" and "19:00"

  @fail
  Scenario: M266 the guest's own device said to keep nothing
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    When I open the link on another device
    And the restaurant answers my request with "declined"
    And I open the link on another device
    Then the other device shows my table, and keeps none

  @fail
  Scenario: M267 a guest with a table said to have none
    Given guests can ask for tables of 2, 4 and 4 online
    And what the page tells anybody is watched
    And I have asked for a table for 2 tomorrow at "19:00"
    Then nothing was asked or kept about a table

  @fail
  Scenario: M268 a page said to hold nothing where nothing is kept
    Given guests can ask for tables of 2, 4 and 4 online
    When I open the start page
    Then the page and what a script can read hold no code

  @fail
  Scenario: M269 the wishlist said to be reached from the start page
    Given guests can ask for tables of 2, 4 and 4 online
    When I open the start page
    Then I am on the wishlist, and its address holds no code

  @fail
  Scenario: M270 a table that is shown said to be hidden
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    When I close the browser and come back to the start page
    Then the shop shows no table, but keeps it

  @fail
  Scenario: M271 an end below the fold said to have been told
    Given guests can ask for tables of 2, 4 and 4 online
    And I have four confirmed tables and then a declined one
    When I open the list of my tables on a phone held sideways
    And I have had a moment to read it

  @fail
  Scenario: M272 a table said to be gone although nobody took it off
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    When I close the browser and come back to the start page
    Then the late answer has brought no table back

  @fail
  Scenario: M273 a table that is kept said to have left nothing
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    Then this device keeps nothing of it

  @fail
  Scenario: M274 an end the guest looked at said to be untold
    Given guests can ask for tables of 2, 4 and 4 online
    And I have four confirmed tables and then a declined one
    When I open the list of my tables on a phone held sideways
    And I scroll to "Abgelehnt"
    And I have had a moment to read it
    Then the shop has not told me "Abgelehnt" yet

  @fail
  Scenario: M275 an end that nobody has seen said to be gone
    Given guests can ask for tables of 2, 4 and 4 online
    And I have four confirmed tables and then a declined one
    When I open the list of my tables on a very small screen
    Then "Abgelehnt" is no longer among my tables

  @fail
  Scenario: M276 the wishlist of a guest without a table said to hold one
    Given guests can ask for tables of 2, 4 and 4 online
    When another site opens the wishlist in my browser
    Then the page holds the time of my table

  @fail
  Scenario: M277 a table said to be at another time
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    When I close the browser and come back to the start page
    Then the shop shows "Ihre Tischanfrage" for tomorrow at "20:00"

  @fail
  Scenario: M278 an end read on its own page said to be untold
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    When the restaurant answers my request with "cancelled"
    And I close the browser and come back to the page of my table, which I have magnified four times
    And I scroll to "Storniert" on the page
    And I have had a moment to read it
    Then the page of my table has not told me "Storniert" yet

  @fail
  Scenario: M279 the page of a kept table said to find none
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    When I close the browser and come back to the page of my table
    Then I am told "Zu diesem Link gibt es keine Reservierung"

  # --- account-reservations.feature

  @fail
  Scenario: M305 the form said to know no name
    Given guests can ask for tables of 2, 4 and 4 online
    And I am a logged-in customer
    When I open the page for a table on a phone
    And I look for a table for 2 tomorrow at "19:00"
    Then the form has the name "" and the number "0123456789"

  @fail
  Scenario: M306 the account said to have the name typed for a table
    Given guests can ask for tables of 2, 4 and 4 online
    And I am a logged-in customer
    And I have asked for a table for 2 tomorrow at "19:00"
    Then my account has the name "Ada Beispiel" and the number "0123456789"

  @fail
  Scenario: M307 a table to come said to be among the past ones
    Given guests can ask for tables of 2, 4 and 4 online
    And I am a logged-in customer
    And I have asked for a table for 2 tomorrow at "19:00"
    When I log in on another device
    Then my account there has "Angefragt" for tomorrow at "19:00" among "Vergangen oder abgesagt"

  @fail
  Scenario: M308 an open request said to be confirmed on the other device
    Given guests can ask for tables of 2, 4 and 4 online
    And I am a logged-in customer
    And I have asked for a table for 2 tomorrow at "19:00"
    When I log in on another device
    Then my account there has "Angefragt" for tomorrow at "19:00" among "Kommende"
    When I open that table there
    Then the other device says "Ihr Tisch ist reserviert"

  @fail
  Scenario: M309 the heading said to have the focus without a cancel
    Given guests can ask for tables of 2, 4 and 4 online
    And I am a logged-in customer
    And I have asked for a table for 2 tomorrow at "19:00"
    When I log in on another device
    Then my account there has "Angefragt" for tomorrow at "19:00" among "Kommende"
    When I open that table there
    Then the other device says "Anfrage ist da", and its heading has the focus

  @fail
  Scenario: M310 a start page with the bar said to be the list
    Given guests can ask for tables of 2, 4 and 4 online
    And I am a logged-in customer
    And I have asked for a table for 2 tomorrow at "19:00"
    When I close the browser and come back to the start page
    Then the page names my table once

  @fail
  Scenario: M311 a table of one's own said to be unknown
    Given guests can ask for tables of 2, 4 and 4 online
    And I am a logged-in customer
    And I have asked for a table for 2 tomorrow at "19:00"
    When I open the address of my table in the account on another device of mine
    Then they read the same as for a table that does not exist

  @fail
  Scenario: M312 a table of one's own said not to be cancelled
    Given guests can ask for tables of 2, 4 and 4 online
    And I am a logged-in customer
    And I have asked for a table for 2 tomorrow at "19:00"
    When I open the address of my table in the account on another device of mine
    Then they cannot cancel it either

  @fail
  Scenario: M313 a customer said to be asked to log in
    Given guests can ask for tables of 2, 4 and 4 online
    And I am a logged-in customer
    When I open my tables in the account
    Then I am asked to log in

  @fail
  Scenario: M314 a customer's page said to ask nothing about tables
    Given guests can ask for tables of 2, 4 and 4 online
    And I am a logged-in customer
    And what the page tells anybody is watched
    When I open my tables in the account
    Then nothing was asked about tables in an account

  @fail
  Scenario: M315 a way to the tables said to be missing
    Given guests can ask for tables of 2, 4 and 4 online
    And I am a logged-in customer
    When I open my account, and then my orders
    Then the account has no way to my tables

  @fail
  Scenario: M316 a way to the tables said to be there without any
    Given the restaurant is open
    And I am a logged-in customer
    When I open my account, and then my orders
    Then the account has a way to my tables

  @fail
  Scenario: M317 a table said not to be in the account it was asked for with
    Given guests can ask for tables of 2, 4 and 4 online
    And I am a logged-in customer
    And I have asked for a table for 2 tomorrow at "19:00"
    Then the account in this browser has 0 tables

  @fail
  Scenario: M318 the heading said to have the focus after a mere reload
    Given guests can ask for tables of 2, 4 and 4 online
    And I am a logged-in customer
    And I have asked for a table for 2 tomorrow at "19:00"
    When I open my table on its page
    Then the heading of the page has the focus

  @fail
  Scenario: M319 a confirmed table said to offer no entry
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    When the restaurant answers my request with "confirmed"
    And I open my confirmed table again
    Then no entry for the calendar is offered

  @fail
  Scenario: M320 a cancelled table said to leave nothing to delete
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    When the restaurant answers my request with "confirmed"
    And I open my confirmed table again
    And I take the table into my calendar
    And I cancel my reservation
    And my table is "Storniert"
    Then the page says nothing about what my calendar has

  @fail
  Scenario: M321 the file of a moved table said to have the old time
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    When the restaurant answers my request with "confirmed"
    And the restaurant answers my request with "moved"
    And I open my confirmed table again
    And I take the table into my calendar
    Then the entry is for 2 people tomorrow at "19:00" with 2 reminders

  @fail
  Scenario: M322 a file with the code of the table
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    And the file of my table had its code
    When the restaurant answers my request with "confirmed"
    And I open my confirmed table again
    And I take the table into my calendar
    Then it leads nobody to my reservation

  @fail
  Scenario: M323 the focus said to be on a button nobody has pressed
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    When the restaurant answers my request with "confirmed"
    And I open my confirmed table again
    Then the page stays as it is, with the focus on the button

  @fail
  Scenario: M324 another table said to be the same entry
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    When the restaurant answers my request with "confirmed"
    And I open my confirmed table again
    And I take the table into my calendar
    And I have asked for a table for 4 tomorrow at "12:00"
    And the restaurant answers my request with "confirmed"
    And I open my confirmed table again
    And I take the table into my calendar
    Then it is the same entry as before, and newer

  @fail
  Scenario: M325 a table cancelled under an open page said to be confirmed
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    When the restaurant answers my request with "confirmed"
    And half a minute passes on the page
    And the restaurant answers my request with "cancelled"
    And I take the table into my calendar
    And a quarter of a minute passes on the page
    Then my table is "Ihr Tisch ist reserviert"

  @fail
  Scenario: M326 a table moved under an open page said to be right in the calendar
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    When the restaurant answers my request with "confirmed"
    And half a minute passes on the page
    And the restaurant answers my request with "moved"
    And I take the table into my calendar
    And a quarter of a minute passes on the page
    Then the page says nothing about what my calendar has

  @fail
  Scenario: M327 an entry taken anew said to be still the old one
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    When the restaurant answers my request with "confirmed"
    And I open my confirmed table again
    And I take the table into my calendar
    And the restaurant answers my request with "moved"
    And I open my confirmed table again
    And I take the table into my calendar
    And a quarter of a minute passes on the page
    Then the page says that my calendar may have the old entry

  @fail
  Scenario: M328 a cancelled table said to come as a confirmed one
    Given guests can ask for tables of 2, 4 and 4 online
    And I am a logged-in customer
    And I have asked for a table for 2 tomorrow at "19:00"
    When the restaurant answers my request with "cancelled"
    Then the server's page of my table says "Ihr Tisch ist reserviert"

  @fail @messages
  Scenario: M329 messages said to be off and never asked about
    Given guests can ask for tables of 2, 4 and 4 online
    And the restaurant sends messages about tables
    And I have asked for a table for 2 tomorrow at "19:00"
    When I switch the messages on
    Then the device can notify me, and it has not asked for anything

  @fail @messages
  Scenario: M330 a requested table said to have a change of time to tell
    Given guests can ask for tables of 2, 4 and 4 online
    And the restaurant sends messages about tables
    And I have asked for a table for 2 tomorrow at "19:00"
    Then I read what messages will come: "und wenn sich die Zeit ändert"

  @fail @messages
  Scenario: M331 a switch pressed with the keyboard said to be on after a no
    Given guests can ask for tables of 2, 4 and 4 online
    And the restaurant sends messages about tables
    And I have asked for a table for 2 tomorrow at "19:00"
    When I switch the messages on, and close the browser's question
    Then the messages are on, and the switch keeps the focus

  @fail @messages
  Scenario: M332 messages said to be on after switching off
    Given guests can ask for tables of 2, 4 and 4 online
    And the restaurant sends messages about tables
    And I have asked for a table for 2 tomorrow at "19:00"
    When I switch the messages on
    And I switch the messages off
    Then the messages are on

  @fail @messages
  Scenario: M333 messages said to be off after a reload
    Given guests can ask for tables of 2, 4 and 4 online
    And the restaurant sends messages about tables
    And I have asked for a table for 2 tomorrow at "19:00"
    When I switch the messages on
    And I load the page of my table once more
    Then the messages are off

  @fail @messages
  Scenario: M334 messages said to be blocked before any question
    Given guests can ask for tables of 2, 4 and 4 online
    And the restaurant sends messages about tables
    And I have asked for a table for 2 tomorrow at "19:00"
    Then I read why there are no messages, and no switch is left

  @fail @messages
  Scenario: M335 a press that worked said to have failed
    Given guests can ask for tables of 2, 4 and 4 online
    And the restaurant sends messages about tables
    And I have asked for a table for 2 tomorrow at "19:00"
    When I switch the messages on
    Then I am told that it did not work, and can try again

  @fail @messages
  Scenario: M336 nothing said to offer messages
    Given guests can ask for tables of 2, 4 and 4 online
    And the restaurant sends messages about tables
    And I have asked for a table for 2 tomorrow at "19:00"
    Then nothing offers messages

  @fail @messages
  Scenario: M337 an iPhone's way told on another device
    Given guests can ask for tables of 2, 4 and 4 online
    And the restaurant sends messages about tables
    And I have asked for a table for 2 tomorrow at "19:00"
    Then I read the two steps to the home screen, and that there is the calendar

  @fail @messages
  Scenario: M338 a device said to be unknown while its messages are on
    Given guests can ask for tables of 2, 4 and 4 online
    And the restaurant sends messages about tables
    And I have asked for a table for 2 tomorrow at "19:00"
    When I switch the messages on
    Then no message reaches me any more

  @fail @messages
  Scenario: M339 a restaurant said to have no device
    Given guests can ask for tables of 2, 4 and 4 online
    And the restaurant sends messages about tables
    And I have asked for a table for 2 tomorrow at "19:00"
    When I switch the messages on
    Then the restaurant has no device of mine

  @fail @messages
  Scenario: M340 a confirmation shown with another time
    Given guests can ask for tables of 2, 4 and 4 online
    And the restaurant sends messages about tables
    And I have asked for a table for 2 tomorrow at "19:00"
    When I switch the messages on
    And its message "confirmed" arrives
    Then the device shows "Ihr Tisch ist bestätigt" for tomorrow at "20:00"

  @fail @messages
  Scenario: M341 a message for a known table said to hold no day
    Given guests can ask for tables of 2, 4 and 4 online
    And the restaurant sends messages about tables
    And I have asked for a table for 2 tomorrow at "19:00"
    When I switch the messages on
    And its message "confirmed" arrives
    Then the device shows "Neuigkeiten zu Ihrem Tisch" and no day

  @fail @messages
  Scenario: M342 a message said to be gone while the customer is logged in
    Given guests can ask for tables of 2, 4 and 4 online
    And the restaurant sends messages about tables
    And I have asked for a table for 2 tomorrow at "19:00"
    When I switch the messages on
    And its message "confirmed" arrives
    Then the device shows no message

  @fail @messages
  Scenario: M343 a tap said to find the page that was left
    Given guests can ask for tables of 2, 4 and 4 online
    And the restaurant sends messages about tables
    And I have asked for a table for 2 tomorrow at "19:00"
    When I switch the messages on
    And I leave the page of my table
    And its message "confirmed" arrives
    And I tap the message
    Then the page I have open comes to the front

  @fail @messages
  Scenario: M344 a kept table said to be unknown after a tap
    Given guests can ask for tables of 2, 4 and 4 online
    And the restaurant sends messages about tables
    And I have asked for a table for 2 tomorrow at "19:00"
    When I switch the messages on
    And I leave the page of my table
    And its message "confirmed" arrives
    And I tap the message
    Then I read that this device shows no table for it

  @fail @messages
  Scenario: M345 a shop with messages said to load nothing for them
    Given guests can ask for tables of 2, 4 and 4 online
    And the restaurant sends messages about tables
    And what the page asks the shop is watched
    And I have asked for a table for 2 tomorrow at "19:00"
    Then nothing of it was loaded or asked

  @fail @messages
  Scenario: M346 messages said to reach a device that has ended them
    Given guests can ask for tables of 2, 4 and 4 online
    And the restaurant sends messages about tables
    And I have asked for a table for 2 tomorrow at "19:00"
    When I switch the messages on
    And I switch the messages off
    Then messages still reach me

  @fail @messages
  Scenario: M347 a table kept until its visit said to be kept longer
    Given guests can ask for tables of 2, 4 and 4 online
    And the restaurant sends messages about tables
    And I have asked for a table for 2 tomorrow at "19:00"
    When I switch the messages on
    Then this device keeps the table for 3 days more

  @fail @messages
  Scenario: M348 a page said to show a time nobody has moved it to
    Given guests can ask for tables of 2, 4 and 4 online
    And the restaurant sends messages about tables
    And I have asked for a table for 2 tomorrow at "19:00"
    When I switch the messages on
    And its message "confirmed" arrives
    And I tap the message
    Then my table is at "20:00"

  @fail @messages
  Scenario: M349 a login of its own said to lead to the table
    Given guests can ask for tables of 2, 4 and 4 online
    And the restaurant sends messages about tables
    And I am a logged-in customer
    And I have asked for a table for 2 tomorrow at "19:00"
    When I switch the messages on
    Then I am at my table in the account

  @fail @messages
  Scenario: M350 a browser that can said not to
    Given guests can ask for tables of 2, 4 and 4 online
    And the restaurant sends messages about tables
    And I have asked for a table for 2 tomorrow at "19:00"
    When I switch the messages on
    Then I read that this browser cannot, and that there is the calendar

  @fail @messages
  Scenario: M351 a confirmed table said to be cancelled
    Given guests can ask for tables of 2, 4 and 4 online
    And the restaurant sends messages about tables
    And I have asked for a table for 2 tomorrow at "19:00"
    When I switch the messages on
    And its message "confirmed" arrives
    Then the device says that the table for tomorrow at "19:00" is cancelled, and whom to ask

  @fail
  Scenario: M352 a moved table said to open the calendar at its old time
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    When the restaurant answers my request with "confirmed"
    And the restaurant answers my request with "moved"
    And I open my confirmed table again
    And I open the calendar of Google with my table
    Then that calendar has my table for 2 people tomorrow at "19:00" filled in

  @fail
  Scenario: M353 the window's own button said to leave the focus on the tile after going back
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    When the restaurant answers my request with "confirmed"
    And I open my confirmed table again
    And I close the ways into my calendar, and go back
    Then I am still at my table, and its tile has the focus

  @fail
  Scenario: M354 going back with the window open said to leave the table
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    When the restaurant answers my request with "confirmed"
    And I open my confirmed table again
    And I open the ways into my calendar, and go back
    Then I am no longer at my table

  @fail
  Scenario: M355 a calendar that is given the code of the table
    Given guests can ask for tables of 2, 4 and 4 online
    And I have asked for a table for 2 tomorrow at "19:00"
    When the restaurant answers my request with "confirmed"
    And I open my confirmed table again
    And the calendar of Google was given the code of my table
    Then it learns nothing about me or my reservation
