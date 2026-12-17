import { closingHours, openingHours } from './bookingTimes'

export default function HoursFields({ idPrefix, open, close, onOpen, onClose, problem, hint }) {
  return (
    <div className="manager-field inventory-hours-field">
      <span className="manager-field-label" id={idPrefix + '-label'}>Booking hours</span>
      <div className="manager-form-row" role="group" aria-labelledby={idPrefix + '-label'}>
        <div className="manager-field">
          <label htmlFor={idPrefix + '-open'}>Opens</label>
          <select id={idPrefix + '-open'} value={open} onChange={event => onOpen(Number(event.target.value))}>
            {openingHours.map(hour => <option key={hour.value} value={hour.value}>{hour.label}</option>)}
          </select>
        </div>
        <div className="manager-field">
          <label htmlFor={idPrefix + '-close'}>Closes</label>
          <select id={idPrefix + '-close'} value={close} onChange={event => onClose(Number(event.target.value))}>
            {closingHours.map(hour => <option key={hour.value} value={hour.value}>{hour.label}</option>)}
          </select>
        </div>
      </div>
      <p data-warning={Boolean(problem)} role={problem ? 'alert' : undefined}>
        {problem || hint}
      </p>
    </div>
  )
}
