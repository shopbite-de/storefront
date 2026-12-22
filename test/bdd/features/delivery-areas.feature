@delivery-areas
Feature: Delivery areas
  A restaurant delivers to certain postal codes or towns, each area with a
  minimum order value and a delivery fee. The guest learns both before the
  order; whoever lives elsewhere can pick the order up. (A Shopware whose
  ShopBite plugin has no delivery areas skips this feature.)

  Background:
    Given the restaurant is open
    And the restaurant delivers to
      | area        | postal code | town       | minimum | fee  |
      | Stadtgebiet | 12345       |            | 8.00    | 2.50 |
      | Musterdorf  | 12346       | Musterdorf | 30.00   | 0.00 |
    And my cart holds a "Spaghetti Bolognese"

  Scenario: The cart says where the restaurant delivers to
    Then my cart lists the delivery areas
      | Stadtgebiet | ab 8,00 € · Lieferkosten 2,50 €   |
      | Musterdorf  | ab 30,00 € · Lieferung kostenlos |
    And my cart shows the delivery costs "je nach Adresse"

  Scenario: The fee of the guest's area is in the cart, the checkout and the order
    When I go to the checkout
    And I enter my details as a guest
    Then I am told I am in the delivery area "Stadtgebiet" with the minimum "8,00 €" and the fee "2,50 €"
    And the checkout shows the delivery costs "2,50 €"
    When I place the order
    Then my order is confirmed
    And the confirmation shows the delivery costs "2,50 €"

  Scenario: The guest does not wait for an area that does not answer
    Given the question for my delivery area gets no answer
    When I go to the checkout
    And I enter my details as a guest
    Then the checkout says only "Lieferkosten 2,50 €" about my address
    When I place the order
    Then my order is confirmed

  Scenario: The guest's cart keeps showing the fee
    When I go to the checkout
    And I enter my details as a guest
    And I open the menu
    Then my cart shows the delivery costs "2,50 €"

  Scenario: No delivery outside the areas, but a pickup
    When I go to the checkout
    And I enter my details as a guest in 99999 "Fernstadt"
    Then I am told the restaurant does not deliver to "99999 Fernstadt"
    And the checkout does not let me order: "Lieferung an diese Adresse nicht möglich"
    When I choose to pick it up instead
    Then "Abholung" is chosen
    And the checkout shows the delivery costs "kostenlos"
    When I place the order
    Then my order is confirmed

  Scenario: Another town of a postal code is not served
    When I go to the checkout
    And I enter my details as a guest in 12346 "Fernstadt"
    Then I am told the restaurant does not deliver to "12346 Fernstadt"

  Scenario: Below the minimum order value
    When I go to the checkout
    And I enter my details as a guest in 12346 "musterdorf"
    Then I am told what is missing to the minimum "30,00 €" of "Musterdorf"
    And the checkout does not let me order: "bis zum Mindestbestellwert"
    When I add more "Spaghetti Bolognese" until the minimum is reached
    And I place the order
    Then my order is confirmed

  Scenario: A pickup knows no areas
    When I go to the checkout
    And I choose "Abholung"
    And I enter my details as a guest in 99999 "Fernstadt"
    Then the checkout says nothing about delivery areas
    When I place the order
    Then my order is confirmed

  Scenario: The restaurant stops delivering there while the guest orders
    When I go to the checkout
    And I enter my details as a guest
    But the restaurant stops delivering to me the moment I order
    And I place the order
    Then I am told the restaurant does not deliver to "12345 Musterstadt"
    And no order is placed

  Scenario: The delivery fee changes while the guest orders
    When I go to the checkout
    And I enter my details as a guest
    Then the checkout shows the delivery costs "2,50 €"
    But the restaurant delivers to
      | area        | postal code | minimum | fee  |
      | Stadtgebiet | 12345       | 8.00    | 4.00 |
    When I place the order
    Then I am told the total has changed
    And the checkout shows the delivery costs "4,00 €"
    And no order is placed
    When I place the order
    Then my order is confirmed
    And the confirmation shows the delivery costs "4,00 €"

  Scenario: The new cart does not arrive after the guest changes to delivery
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

  Scenario: The restaurant switches its areas off
    Given the restaurant delivers everywhere
    When I go to the checkout
    Then the checkout shows the delivery costs "kostenlos"
    When I enter my details as a guest in 99999 "Fernstadt"
    Then the checkout says nothing about delivery areas
    When I place the order
    Then my order is confirmed

  # a storefront of its own (project bdd-switched-off) without the feature
  @switched-off
  Scenario: The storefront does not have the feature switched on
    Then my cart shows the delivery costs "kostenlos"
    And my cart says nothing about delivery areas
    When I go to the checkout
    Then the checkout says nothing about delivery areas
