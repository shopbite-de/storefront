import {
  memoryReservations,
  shopwareReservations,
} from "./reservationFixtures";
import { runTableMessagesContract } from "./tableMessages.contract";

runTableMessagesContract([memoryReservations, shopwareReservations]);
