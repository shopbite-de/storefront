# the ShopBite plugin's side of a table is not released yet
@memory-only @messages
Feature: Messages about a table on the guest's device
  A guest lets this device say how the table stands (#748). Only a press asks
  the browser's question, and the switch is there in both states of a table.
  A message leads back to the table without its code, and none comes for a
  table that has left the device.

  Background:
    Given guests can ask for tables of 2, 4 and 4 online
    And the restaurant sends messages about tables

  Scenario: The answer comes while the page is closed
    Given I have asked for a table for 2 tomorrow at "19:00"
    Then the device can notify me, and it has not asked for anything
    And I read what messages will come: "unsere Antwort, dazu Erinnerungen 24 und 2 Stunden vorher"
    When I switch the messages on with the keyboard
    Then the messages are on, and the switch keeps the focus
    And nothing moved on the page
    When I leave the page of my table
    And the restaurant answers my request with "confirmed"
    And its message "confirmed" arrives
    Then the device shows "Ihr Tisch ist bestätigt" for tomorrow at "19:00"
    When I tap the message
    Then the address holds no code, but I can copy the link
    And my table is "Ihr Tisch ist reserviert"
    And the messages are on

  Scenario: The restaurant confirms while I look at the page
    Given I have asked for a table for 2 tomorrow at "19:00"
    When I switch the messages on
    And the restaurant answers my request with "confirmed"
    And half a minute passes on the page
    Then my table is "Ihr Tisch ist reserviert"
    And the messages are on
    And I read what messages will come: "und wenn sich etwas ändert"
    And nothing moved on the page
    When its message "confirmed" arrives
    And I tap the message
    Then the page I have open comes to the front

  Scenario: I switch them off again
    Given I have asked for a table for 2 tomorrow at "19:00"
    And I switch the messages on
    When I switch the messages off
    And I load the page of my table once more
    Then the messages are off
    And no message reaches me any more

  Scenario: I do not allow it
    Given I have asked for a table for 2 tomorrow at "19:00"
    When I switch the messages on, and tell the browser no
    Then I read why there are no messages, and no switch is left
    And nothing moved on the page
    When I load the page of my table once more
    Then I read why there are no messages, and no switch is left

  Scenario: I do not decide
    Given I have asked for a table for 2 tomorrow at "19:00"
    When I switch the messages on, and close the browser's question
    Then the messages are off
    And the restaurant has no device of mine

  Scenario: The answer to the switch is lost
    Given I have asked for a table for 2 tomorrow at "19:00"
    When I switch the messages on, and no answer comes
    Then I am told that it did not work, and can try again
    And no message reaches me any more
    When I switch the messages on
    Then the messages are on

  Scenario: I log out, and the shop does not answer
    Given I am a logged-in customer
    And I have asked for a table for 2 tomorrow at "19:00"
    And I open my table in the account by its address
    And I switch the messages on
    And its message "confirmed" arrives
    When I log out, and the shop does not answer
    Then no message reaches me any more
    And the device shows no message

  Scenario: Somebody else logs in on this device
    Given I am a logged-in customer
    And I have asked for a table for 2 tomorrow at "19:00"
    And I open my table in the account by its address
    And I switch the messages on
    When my login ends, and another customer comes
    Then no message reaches me any more

  Scenario: I take the table off the device
    Given I have asked for a table for 2 tomorrow at "19:00"
    And I switch the messages on
    When I take the table off this device
    Then I read the heading "Nicht mehr auf diesem Gerät"
    And no message reaches me any more

  Scenario: A message about a table this device no longer knows
    Given I have asked for a table for 2 tomorrow at "19:00"
    And I switch the messages on
    And I take the table off this device
    When a message of before arrives late
    Then the device shows "Neuigkeiten zu Ihrem Tisch" and no day
    When I tap the message
    Then I read that this device shows no table for it

  Scenario: A message nobody can read
    Given I have asked for a table for 2 tomorrow at "19:00"
    And I switch the messages on
    When a message arrives that cannot be read
    Then the device shows "Neuigkeiten zu Ihrem Tisch" and no day

  Scenario: On an iPhone the way is the home screen
    Given I have an iPhone that has no messages in the browser
    And I have asked for a table for 2 tomorrow at "19:00"
    Then I read the two steps to the home screen, and that there is the calendar
    And nothing moved on the page

  Scenario: The restaurant switches them off
    Given I have asked for a table for 2 tomorrow at "19:00"
    And I switch the messages on
    When the restaurant sends no messages any more
    And I load the page of my table once more
    Then nothing offers messages

  Scenario: The shop does not offer them
    Given the shop offers no messages
    And what the page asks the shop is watched
    When I have asked for a table for 2 tomorrow at "19:00"
    Then nothing offers messages
    And nothing of it was loaded or asked

  Scenario: I leave the page before the switch is on, and log out
    Given I am a logged-in customer
    And I have asked for a table for 2 tomorrow at "19:00"
    And I open my table in the account by its address
    When I switch the messages on, and go to the start page before the browser is ready
    And I log out on my account page
    Then no message reaches me any more

  Scenario: I log out while the switch is still waiting
    Given I am a logged-in customer
    And I have asked for a table for 2 tomorrow at "19:00"
    And I open my table in the account by its address
    When I switch the messages on, and log out before the answer comes
    Then no message reaches me any more

  Scenario: The restaurant moves the table to a later day
    Given I have asked for a table for 2 tomorrow at "19:00"
    And I switch the messages on
    And I leave the page of my table
    When a message says that it is 3 days later
    Then this device keeps the table for 3 days more
    When I open the start page after the day it was first for
    Then messages still reach me

  Scenario: The restaurant moves the table while I look at it
    Given I have asked for a table for 2 tomorrow at "19:00"
    And the restaurant answers my request with "confirmed"
    And I load the page of my table once more
    And I switch the messages on
    When the restaurant moves it while I look at it
    And I tap the message
    Then my table is at "20:00"

  Scenario: My login has ended when I tap the message
    Given I am a logged-in customer
    And I have asked for a table for 2 tomorrow at "19:00"
    And I open my table in the account by its address
    And I switch the messages on
    And its message "confirmed" arrives
    When my login ends, and I log in from the message
    Then I am at my table in the account

  Scenario: The script of the switch does not load
    Given I have asked for a table for 2 tomorrow at "19:00"
    When I press the switch, and its script does not load
    Then I am told that it did not work, and can try again

  Scenario: A browser without a push service
    Given I have asked for a table for 2 tomorrow at "19:00"
    And my browser has no push service
    When I press the switch
    Then I read that this browser cannot, and that there is the calendar
    And nothing moved on the page

  Scenario: The restaurant cancels the table it has confirmed
    Given I have asked for a table for 2 tomorrow at "19:00"
    And the restaurant answers my request with "confirmed"
    And I load the page of my table once more
    And I switch the messages on
    And its message "confirmed" arrives
    And I leave the page of my table
    When the restaurant answers my request with "cancelled"
    And its message "cancelled" arrives
    Then the device says that the table for tomorrow at "19:00" is cancelled, and whom to ask
    When I tap the message
    Then my table is "Storniert"
