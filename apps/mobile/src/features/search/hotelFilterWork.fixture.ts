import type { HotelResult } from "../../api/travelApi";

/** Synthetic rate offers only; no supplier payload or customer data. */
export function hotelWorkFixture(count: number, distinct = false): HotelResult[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `rate-${index}`, provider: "fixture", name: ["City Hotel", "Quiet Apartment", "Family Resort", "City Inn"][index % 4],
    location: "Paris", neighbourhood: distinct ? `District ${index}, Paris` : index % 2 ? "Old Town" : "Central, Paris",
    roomType: distinct ? `Independent Room ${index}` : index % 2 ? "Deluxe king room, half board" : "Double room, queen bed, room only",
    cancellationInfo: index % 2 ? "Free cancellation" : "Flexible cancellation",
    amenities: ["Free Wi-Fi", "Wi-Fi", distinct ? `Terrace ${index}` : "Rooftop terrace", index % 2 ? "Pool" : "Parking"],
    classificationStars: index % 5 + 1, pricePerNight: 100, totalPrice: 400 + index % 17,
    currency: index % 2 ? "EUR" : "USD",
    ...(index % 4 === 0 ? { catalogueProfile: {
      propertyType: " hOtEl ", room: { name: " Double Room ", bedConfiguration: " Queen bed " }, amenities: [],
      travellerFeatures: [" FAMILY friendly ", "family friendly"], accessibilityFeatures: ["Step-free access"],
    } } : {}),
  } as HotelResult));
}
