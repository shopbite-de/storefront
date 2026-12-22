Feature: Forms before the page's scripts run
  The server renders the forms; until the scripts run (a slow connection, a
  failed download, JavaScript switched off) the browser would submit them
  itself. What a guest enters, a password above all, never ends up in the
  address (#586).

  Background:
    Given the restaurant is open

  Scenario Outline: The <form> form with JavaScript switched off
    When I fill in and send the <form> form with JavaScript switched off
    Then nothing I entered is in the address
    And I am told the form needs JavaScript
    And the form cannot be sent

    Examples:
      | form             |
      | login            |
      | registration     |
      | forgotten password |
      | new password     |
      | contact          |

  Scenario: The login form before its scripts have loaded
    When I fill in and send the login form before its scripts have loaded
    Then nothing I entered is in the address
    And the form cannot be sent
    When its scripts have loaded
    Then the form can be sent
