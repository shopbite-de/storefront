import { runReservationContract } from "./reservation.contract";
import {
  memoryReservations,
  shopwareReservations,
} from "./reservationFixtures";

runReservationContract([memoryReservations, shopwareReservations]);
