import { describe, expect, it } from "vitest";

import { parsePosition } from "../src/lib/position";

const ARIANA = { lat: 36.8625, lng: 10.1956 };

describe("parsePosition", () => {
  it.each([
    "36.8625, 10.1956",
    "36.8625,10.1956",
    " 36.8625 10.1956 ",
    "36.8625; 10.1956",
    "36,8625 10,1956",
    "36,8625 ; 10,1956",
    "https://www.google.com/maps?q=36.8625,10.1956",
    "https://maps.google.com/?q=loc:36.8625,10.1956&z=17",
    "https://www.google.com/maps/search/?api=1&query=36.8625%2C10.1956",
    "https://www.google.com/maps/place/36.8625,10.1956",
    "https://www.google.com/maps/search/36.8625,+10.1956?entry=tts",
    "https://www.google.com/maps/@36.8625,10.1956,17z",
  ])("reads %s", (input) => {
    expect(parsePosition(input)).toEqual(ARIANA);
  });

  it("takes the place, not the middle of the screen it was copied from", () => {
    expect(
      parsePosition(
        "https://www.google.com/maps/place/Caf%C3%A9/@36.9,10.3,15z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d36.8625!4d10.1956",
      ),
    ).toEqual(ARIANA);
  });

  it.each([
    "",
    "Rue de la Liberté, Ariana",
    "36.8625",
    "99.1, 10.2",
    "36.8, 210",
    "https://maps.app.goo.gl/AbCdEf123",
    "36.8625, 10.1956, 17",
  ])("refuses %j rather than guessing", (input) => {
    expect(parsePosition(input)).toBeNull();
  });
});
