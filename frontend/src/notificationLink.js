export function notificationLink({ kind, booking_id, offer_id }) {
  if (kind === 'waitlist_offer' && offer_id) return '/book#waitlist'
  if (!booking_id) return null
  if (kind === 'booking_soon' || kind === 'checkin_closing') return '/book#booking-' + booking_id
  if (kind === 'machine_cancelled' || kind === 'cycle_done') return '/history?booking=' + booking_id
  return null
}
