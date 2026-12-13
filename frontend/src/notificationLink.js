// A notification can replace an expired reminder without changing the count.
// IDs let us recognize new arrivals even when switching resident pages.
export function newestUnreadId(notifications) {
  return notifications.reduce((latest, item) =>
    item.read_at ? latest : Math.max(latest, item.notification_id), 0)
}

export function notificationLink({ kind, booking_id, offer_id, report_id }) {
  if (kind === 'problem_report') return '/manager/problems#report-' + report_id
  if (kind === 'waitlist_offer' && offer_id) return '/book#waitlist'
  if (kind === 'problem_resolved') return '/machines'
  if (!booking_id) return null
  if (kind === 'booking_soon' || kind === 'checkin_closing') return '/book#booking-' + booking_id
  if (kind === 'machine_cancelled' || kind === 'cycle_done') return '/history?booking=' + booking_id
  return null
}
