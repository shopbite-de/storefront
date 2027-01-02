/**
 * An iPhone, iPad or Mac, whose calendar opens a calendar file by itself
 * (#747). An iPad calls itself a Mac. Only a guess for what to offer first.
 */
export const isAppleDevice = (): boolean =>
  /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent);
