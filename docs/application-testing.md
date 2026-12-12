# Application Testing - Issue #42

## Automated Testing

- Backend: 215 tests passed
- Frontend: 6 tests passed
- ESLint: Passed
- Production build: Passed
- Docker deployment: Passed

Total: 221 passed, 0 failed, 0 skipped.

## Manual Testing

- Resident registration and dashboard: Passed
- Invalid login rejection: Passed
- Machine listings: Passed
- Invalid card validation: Passed
- Declined test card: Passed
- Successful payment: Passed
- Booking confirmation: Passed
- Booking conflict prevention: Passed
- Manager registration: Passed
- Adding machines: Passed
- Editing machines: Passed
- Updating machine availability: Passed
- Machine data persistence: Passed
- Manager reports: Passed
- Report export: Passed
- Manager logout and login: Passed

## Issues Found

- cross-spawn 7.0.6 has a critical security vulnerability.
- minimatch 11.0.8 has a low-severity vulnerability.
- Both are development dependencies through ESLint.
- Production dependency audit found 0 vulnerabilities.
- ChunkoBold font files are missing.
- Manager dashboard displays "1 machines" and
  "1 washers" instead of singular wording.
- Existing demo resident login failed. Cause unconfirmed.
- The API accepts bookings at any time and date. The UI only offers 2-4 PM over the next 3 days, so this only affects direct API calls.
- Cancelling a booking with no JSON body returns 400, even for a booking that doesn't exist. The frontend always sends a body, so users don't see this.

## Conclusion

All 221 automated tests passed. The resident and manager
workflows tested manually worked as expected.

Booking conflicts were prevented and invalid or declined
test cards were rejected.

No application-breaking bugs were confirmed. The dependency
and UI issues should be addressed separately.

Card declines were tested through frontend validation.
Backend payment service failures were not manually tested.
No application source code or dependencies were changed.
