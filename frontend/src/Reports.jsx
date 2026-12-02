
import ManagerLayout from './ManagerLayout'

// Sample report data from the approved mockup.
// Real reporting data will come from the backend later.

const machineBookings = [
  { label: 'W01', name: 'Washer 01', value: 48 },
  { label: 'W02', name: 'Washer 02', value: 56 },
  { label: 'D01', name: 'Dryer 01', value: 64 },
  { label: 'D02', name: 'Dryer 02', value: 40 },
]

const dailyRevenue = [
  { label: 'Mon', value: 60 },
  { label: 'Tue', value: 72 },
  { label: 'Wed', value: 78 },
  { label: 'Thu', value: 92 },
  { label: 'Fri', value: 84 },
  { label: 'Sat', value: 96 },
  { label: 'Sun', value: 90 },
]

// Reusable chart for the two report panels.
function ReportBarChart({ data, maxValue, ticks, currency = false }) {
  return (
    <div className="report-chart-graph">
      <div className="report-chart-y-axis">
        {ticks.map((tick) => (
          <span key={tick}>
            {currency ? `$${tick}` : tick}
          </span>
        ))}
      </div>

      <div className="report-chart-plot">
        <div className="report-chart-gridlines" aria-hidden="true">
          {ticks.map((tick) => (
            <div className="report-chart-gridline" key={tick} />
          ))}
        </div>

        <div className="report-chart-columns">
          {data.map((item) => {
            const percentage = (item.value / maxValue) * 100

            return (
              <div className="report-chart-column" key={item.label}>
                <span
                  className="report-chart-value"
                  style={{
                    bottom: `calc(${percentage}% + 9px)`,
                  }}
                >
                  {item.value}
                </span>

                <div
                  className="report-chart-bar"
                  style={{ height: `${percentage}%` }}
                  title={`${item.name || item.label}: ${item.value}`}
                />

                <span className="report-chart-x-label">
                  {item.label}
                </span>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

function Reports() {
  const totalBookings = machineBookings.reduce(
    (sum, machine) => sum + machine.value,
    0
  )

  const totalRevenue = dailyRevenue.reduce(
    (sum, day) => sum + day.value,
    0
  )

  const averageBooking = totalRevenue / totalBookings

  const busiestMachine = machineBookings.reduce(
    (busiest, machine) =>
      machine.value > busiest.value ? machine : busiest
  )

  function handleExport() {
    // Export the sample report only. No backend requests.
    const rows = [
      ['Tumble - Maple House Weekly Report'],
      ['Period', '9-15 November 2026'],
      [],
      ['Total bookings', totalBookings],
      ['Revenue', totalRevenue.toFixed(2)],
      ['Average per booking', averageBooking.toFixed(2)],
      [],
      ['Machine', 'Bookings'],
      ...machineBookings.map((machine) => [
        machine.name,
        machine.value,
      ]),
      [],
      ['Day', 'Revenue ($)'],
      ...dailyRevenue.map((day) => [
        day.label,
        day.value.toFixed(2),
      ]),
    ]

    const csv = rows.map((row) => row.join(',')).join('\n')

    const blob = new Blob([csv], {
      type: 'text/csv;charset=utf-8',
    })

    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')

    link.href = url
    link.download = 'tumble-weekly-report.csv'
    document.body.appendChild(link)
    link.click()
    link.remove()

    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return (
    <ManagerLayout section="Reports">
      <div className="manager-reports-heading">
        <section className="manager-page-heading">
          <h1>Reports</h1>
          <p>Maple House · Weekly laundry performance</p>
        </section>

        <div className="manager-report-actions">
          <button
            type="button"
            className="manager-primary-button report-export-button"
            onClick={handleExport}
          >
            Export report
          </button>

          <span className="report-period">
            9–15 Nov 2026
          </span>
        </div>
      </div>

      <section
        className="report-metrics"
        aria-label="Weekly performance summary"
      >
        <article className="report-metric-card">
          <h2>Total bookings</h2>
          <strong>{totalBookings}</strong>
          <p>Across 4 machines</p>
        </article>

        <article className="report-metric-card">
          <h2>Revenue</h2>
          <strong>${totalRevenue.toFixed(2)}</strong>
          <p>Paid laundry cycles</p>
        </article>

        <article className="report-metric-card">
          <h2>Average per booking</h2>
          <strong>${averageBooking.toFixed(2)}</strong>
          <p>Revenue ÷ bookings</p>
        </article>
      </section>

      <section className="report-charts" aria-label="Weekly charts">
        <article className="report-chart-card">
          <div className="report-chart-heading">
            <h2>Bookings per machine</h2>
            <p>{totalBookings} bookings · 9–15 Nov</p>
          </div>

          <ReportBarChart
            data={machineBookings}
            maxValue={80}
            ticks={[80, 60, 40, 20, 0]}
          />
        </article>

        <article className="report-chart-card">
          <div className="report-chart-heading">
            <h2>Revenue by day</h2>
            <p>
              ${totalRevenue.toFixed(2)} total · Paid cycles only
            </p>
          </div>

          <ReportBarChart
            data={dailyRevenue}
            maxValue={100}
            ticks={[100, 50, 0]}
            currency
          />
        </article>
      </section>

      <section className="report-insight">
        <p>
          {busiestMachine.name} was the busiest machine with{' '}
          {busiestMachine.value} bookings.
        </p>

        <span>W = washer · D = dryer</span>
      </section>
    </ManagerLayout>
  )
}

export default Reports
