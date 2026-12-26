Feature: Contact details
  The restaurant maintains its address and telephone in its backend (#298);
  the shop shows them without a new deployment.

  Background:
    Given the restaurant is open

  Scenario: The restaurant's contact details in the shop
    Given the restaurant is at "Marktplatz 5, 54321 Neustadt" with the telephone "+49 987 654321"
    When I open the start page
    Then the footer shows "Marktplatz 5, 54321 Neustadt" and the telephone "+49 987 654321"
    And the header calls "+49 987 654321"
    And the start page shows the address "Marktplatz 5, 54321 Neustadt"
    And search engines read "Marktplatz 5, 54321 Neustadt" and the telephone "+49 987 654321"
    And AI assistants read "Marktplatz 5, 54321 Neustadt" and the telephone "+49 987 654321"

  Scenario: The restaurant changes its telephone
    Given the restaurant is at "Marktplatz 5, 54321 Neustadt" with the telephone "+49 987 654321"
    And I open the start page
    When the restaurant is at "Marktplatz 5, 54321 Neustadt" with the telephone "+49 987 111111"
    And I open the start page
    Then the footer shows "Marktplatz 5, 54321 Neustadt" and the telephone "+49 987 111111"
