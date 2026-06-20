// Fixed, platform-wide guest packages for Invitation Events (weddings,
// walimah, graduations, family events, reunions). Same pricing for every
// organizer — not configurable per event, per your business decision.
//
// pricePerGuest is in KOBO (5000 kobo = ₦50).
//
// Each purchase also grants a free buffer of BUFFER_CAPACITY guests on top
// of the package size, handled at the Event schema level (invitation.bufferCapacity).
const INVITATION_PACKAGES = [
  { guests: 150, pricePerGuest: 5000 },
  { guests: 200, pricePerGuest: 5000 },
  { guests: 250, pricePerGuest: 5000 },
  { guests: 300, pricePerGuest: 5000 },
  { guests: 400, pricePerGuest: 5000 },
  { guests: 500, pricePerGuest: 5000 },
]

const BUFFER_CAPACITY = 10 // free extra guests granted per package purchase

/**
 * Looks up a package by guest count and returns its full cost in kobo.
 * Returns null if the requested guest count doesn't match any package —
 * organizers can only choose from the fixed list, no custom amounts.
 */
const getPackageByGuests = (guests) => {
  const pkg = INVITATION_PACKAGES.find((p) => p.guests === guests)
  if (!pkg) return null

  return {
    ...pkg,
    totalCostKobo: pkg.guests * pkg.pricePerGuest,
  }
}

module.exports = { INVITATION_PACKAGES, BUFFER_CAPACITY, getPackageByGuests }