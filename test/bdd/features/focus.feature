Feature: Buttons that take their time
  A button that waits for an answer cannot be pressed again, and guests who
  use the keyboard or a screen reader stay where they are.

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
