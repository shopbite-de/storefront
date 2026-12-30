Feature: Customer account
  A guest registers, logs in and out, and gets back into an account whose
  password they forgot.

  Background:
    Given the restaurant is open

  Scenario: A guest registers an account
    When I register an account
    Then I am logged in

  Scenario: A customer logs in and out
    Given I have an account
    When I log in
    Then I am logged in
    When I log out
    Then I am logged out

  Scenario: A logout ends the login for a copy of the session too
    Given I am a logged-in customer
    And somebody has a copy of my session
    When I log out
    Then the copy of my session opens no account

  # Shopware ends a login after a while, but keeps it for months: whoever has
  # the old session could go on with it
  Scenario: A login that has ended is over for a copy of the session too
    Given I am a logged-in customer
    And somebody has a copy of my session
    When I do not visit the shop for a long time
    Then I am logged out
    And the copy of my session opens no account

  @keeps-logins
  Scenario: A customer who only looks at the start page stays logged in
    Given I am a logged-in customer
    When I do not visit the shop for 20 days
    And I only look at the start page
    And I do not visit the shop for 20 days
    Then I am logged in

  Scenario: A wrong password does not log in
    Given I have an account
    When I log in with a wrong password
    Then I am told the e-mail or password is wrong
    And I am logged out

  Scenario: A customer who forgot the password sets a new one
    Given I have an account
    When I ask for a new password
    Then I am told an e-mail is on its way
    And I receive an e-mail with a link to set a new password
    When I set a new password through that link
    Then I can log in with the new password

  # The page takes the link's secret off the address bar, so a reload (or a
  # tab the phone restores) opens it without one.
  Scenario: The page to set a new password still works after a reload
    Given I have an account
    When I ask for a new password
    Then I receive an e-mail with a link to set a new password
    When I open that link
    And I reload the page
    Then I am asked for a new password
    When I enter a new password
    Then I can log in with the new password

  Scenario: The page to set a new password opened without its link
    When I open the page to set a new password without a link
    Then I am told the link is incomplete or has expired
    And I can request a new link from there

  # Without its scripts (blocked, a failed hydration) only the server's page
  # is there: it must offer the way forward too.
  Scenario: The page to set a new password without its link and its scripts
    When I open the page to set a new password without a link or its scripts
    Then I can request a new link from there
