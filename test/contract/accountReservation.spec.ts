import { runAccountReservationContract } from "./accountReservation.contract";
import {
  memoryReservations,
  shopwareReservations,
} from "./reservationFixtures";

runAccountReservationContract([memoryReservations, shopwareReservations]);
